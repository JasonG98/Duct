use std::fs::{self, OpenOptions};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use ureq::{Agent, Proxy};

use crate::config::{
    atomic_write, generate_config, normalize_rules, Paths, RuleOptions, Settings, SyncStatus,
    LOOPBACK_HOST,
};

const SUBSCRIPTION_TIMEOUT: Duration = Duration::from_secs(15);
const RELOAD_TIMEOUT: Duration = Duration::from_secs(5);
pub(crate) const CLASH_TIMEOUT: Duration = Duration::from_secs(8);
const RELOAD_ATTEMPTS: usize = 5;
const RELOAD_RETRY_DELAY: Duration = Duration::from_millis(200);
const MAX_SUBSCRIPTION_BYTES: u64 = 16 * 1024 * 1024;
const INITIAL_RESTART_DELAY: Duration = Duration::from_secs(1);
const MAX_RESTART_DELAY: Duration = Duration::from_secs(30);
const STABLE_RUNTIME: Duration = Duration::from_secs(60);
const SYNC_FAILURE_RETRY: Duration = Duration::from_secs(15);
const PENDING_RELOAD_RETRY: Duration = Duration::from_secs(1);

pub struct Application {
    pub paths: Paths,
    pub(crate) settings: RwLock<Settings>,
    sync_status: Mutex<SyncStatus>,
    process_id: AtomicU32,
    syncing: AtomicBool,
    needs_reload: AtomicBool,
    sync_lock: Mutex<()>,
    pub(crate) clash_agent: Agent,
}

impl Application {
    pub fn new(paths: Paths, settings: Settings) -> Self {
        let sync_status = SyncStatus::load(&paths);
        Self {
            paths,
            settings: RwLock::new(settings),
            sync_status: Mutex::new(sync_status),
            process_id: AtomicU32::new(0),
            syncing: AtomicBool::new(false),
            needs_reload: AtomicBool::new(false),
            sync_lock: Mutex::new(()),
            clash_agent: http_agent(None, CLASH_TIMEOUT),
        }
    }

    pub fn settings(&self) -> Settings {
        self.settings.read().unwrap().clone()
    }

    pub fn sync_status(&self) -> SyncStatus {
        self.sync_status.lock().unwrap().clone()
    }

    pub fn is_running(&self) -> bool {
        self.process_id().is_some()
    }

    pub fn process_id(&self) -> Option<u32> {
        match self.process_id.load(Ordering::Acquire) {
            0 => None,
            process_id => Some(process_id),
        }
    }

    pub fn is_syncing(&self) -> bool {
        self.syncing.load(Ordering::Acquire)
    }

    pub fn status_json(&self) -> serde_json::Value {
        let (mixed_port, admin_port, api_port) = {
            let settings = self.settings.read().unwrap();
            (settings.mixed_port, settings.admin_port, settings.api_port)
        };
        serde_json::json!({
            "running": self.is_running(),
            "pid": self.process_id(),
            "syncing": self.is_syncing(),
            "mixed_port": mixed_port,
            "admin_port": admin_port,
            "api_port": api_port,
            "sync": self.sync_status(),
        })
    }

    pub fn subscription_url(&self) -> String {
        self.settings.read().unwrap().subscription_url.clone()
    }

    pub fn save_subscription(
        &self,
        url: &str,
        name: &str,
        sync_interval_hours: u64,
        rule_options: RuleOptions,
    ) -> Result<(), String> {
        let mut current = self.settings.write().unwrap();
        let mut updated = current.clone();
        updated.update_subscription(url, name, sync_interval_hours);
        updated.rule_options = rule_options;
        updated.save(&self.paths)?;
        *current = updated;
        Ok(())
    }

    pub fn read_rules(&self) -> Result<String, String> {
        fs::read_to_string(self.paths.rules_file())
            .map_err(|error| format!("无法读取 rules.list：{error}"))
    }

    pub fn save_rules(&self, rules: &str) -> Result<String, String> {
        let normalized = normalize_rules(rules)?;
        atomic_write(&self.paths.rules_file(), normalized.as_bytes())
            .map_err(|error| format!("无法保存 rules.list：{error}"))?;
        Ok(normalized)
    }

    pub fn sync(&self) -> Result<SyncStatus, String> {
        let _operation = self.sync_lock.lock().unwrap();
        self.syncing.store(true, Ordering::Release);
        let result = self.perform_sync();
        self.syncing.store(false, Ordering::Release);

        let (success, message, node_count) = match &result {
            Ok((message, node_count)) => (true, message.clone(), *node_count),
            Err(error) => (false, error.clone(), self.sync_status().node_count),
        };
        let status = SyncStatus {
            last_sync_at: Some(unix_timestamp()),
            success: Some(success),
            message,
            node_count,
        };
        *self.sync_status.lock().unwrap() = status.clone();
        status.save(&self.paths)?;
        result.map(|_| status)
    }

    fn perform_sync(&self) -> Result<(String, usize), String> {
        let settings = self.settings();
        if settings.subscription_url.is_empty() {
            return Err("请先填写订阅地址".to_string());
        }
        let subscription = fetch_subscription(&settings.subscription_url, settings.mixed_port)?;
        let rules = self.read_rules()?;
        let (yaml, node_count) = generate_config(&subscription, &rules, &settings)?;
        let config_path = self.paths.mihomo_config_file();
        let unchanged = fs::read(&config_path)
            .map(|old| old == yaml.as_bytes())
            .unwrap_or(false);
        let needs_reload = self.needs_reload.load(Ordering::Acquire);

        if unchanged && !needs_reload {
            return Ok((format!("配置已是最新，共 {node_count} 个节点"), node_count));
        }
        if !self.is_running() {
            if !unchanged {
                atomic_write(&config_path, yaml.as_bytes())
                    .map_err(|error| format!("配置写入失败，旧配置未受影响：{error}"))?;
            }
            self.needs_reload.store(true, Ordering::Release);
            return Ok((
                format!("配置已更新，共 {node_count} 个节点；等待 mihomo 启动"),
                node_count,
            ));
        }
        if unchanged {
            reload_mihomo(&settings, &config_path)
                .map_err(|error| format!("待生效配置热重载失败：{error}"))?;
        } else {
            let candidate_path = config_path.with_extension("yaml.candidate");
            atomic_write(&candidate_path, yaml.as_bytes())
                .map_err(|error| format!("候选配置写入失败，旧配置未受影响：{error}"))?;
            if let Err(error) = reload_mihomo(&settings, &candidate_path) {
                self.discard_candidate(&candidate_path);
                return Err(format!("热重载失败，旧配置仍保留：{error}"));
            }
            if let Err(error) = fs::rename(&candidate_path, &config_path) {
                let rollback = reload_mihomo(&settings, &config_path);
                self.discard_candidate(&candidate_path);
                return Err(match rollback {
                    Ok(()) => format!("新配置已加载，但提交失败；已恢复旧配置：{error}"),
                    Err(rollback_error) => {
                        format!("新配置提交失败，且恢复旧配置失败：{error}；{rollback_error}")
                    }
                });
            }
        }
        self.needs_reload.store(false, Ordering::Release);
        Ok((
            format!("同步并重载成功，共 {node_count} 个节点"),
            node_count,
        ))
    }

    fn apply_pending_reload(&self) -> Result<(), String> {
        let _operation = self.sync_lock.lock().unwrap();
        if !self.needs_reload.load(Ordering::Acquire) || !self.is_running() {
            return Ok(());
        }
        self.syncing.store(true, Ordering::Release);
        let result = reload_mihomo(&self.settings(), &self.paths.mihomo_config_file());
        self.syncing.store(false, Ordering::Release);
        result?;
        self.needs_reload.store(false, Ordering::Release);
        let mut status = self.sync_status();
        status.success = Some(true);
        status.message = format!("待生效配置已加载，共 {} 个节点", status.node_count);
        *self.sync_status.lock().unwrap() = status.clone();
        status.save(&self.paths)?;
        self.log(&status.message);
        Ok(())
    }

    fn discard_candidate(&self, candidate_path: &Path) {
        match fs::remove_file(candidate_path) {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                self.log(&format!("清理候选配置失败：{error}"));
            }
            _ => {}
        }
    }

    pub fn log(&self, message: &str) {
        let line = format!("[{}] {message}\n", unix_timestamp());
        eprint!("{line}");
        if let Err(error) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(self.paths.log_directory.join("duct.log"))
            .and_then(|mut file| std::io::Write::write_all(&mut file, line.as_bytes()))
        {
            eprintln!("无法写入 duct.log：{error}");
        }
    }

    pub fn spawn_supervisor(self: &Arc<Self>, binary: &Path) -> JoinHandle<()> {
        let application = Arc::clone(self);
        let binary = binary.to_path_buf();
        thread::spawn(move || application.supervise(&binary))
    }

    fn supervise(&self, binary: &Path) {
        let mut child: Option<Child> = None;
        let mut started_at = Instant::now();
        let mut restart_at = Instant::now();
        let mut restart_delay = INITIAL_RESTART_DELAY;
        loop {
            if crate::SHUTDOWN.load(Ordering::Acquire) {
                if let Some(mut process) = child.take() {
                    self.process_id.store(0, Ordering::Release);
                    match process.kill() {
                        Err(error) if error.kind() != std::io::ErrorKind::InvalidInput => {
                            self.log(&format!("终止 mihomo 失败：{error}"));
                        }
                        _ => {}
                    }
                    if let Err(error) = process.wait() {
                        self.log(&format!("回收 mihomo 失败：{error}"));
                    }
                }
                self.log("mihomo 已回收，duct 停止");
                return;
            }

            if let Some(process) = child.as_mut() {
                if started_at.elapsed() >= STABLE_RUNTIME {
                    restart_delay = INITIAL_RESTART_DELAY;
                }
                match process.try_wait() {
                    Ok(Some(status)) => {
                        self.log(&format!("mihomo 异常退出（{status}）"));
                        child = None;
                    }
                    Ok(None) => {}
                    Err(error) => {
                        self.log(&format!("无法读取 mihomo 状态：{error}；将重启"));
                        if let Err(error) = process.kill() {
                            self.log(&format!("终止状态异常的 mihomo 失败：{error}"));
                        }
                        if let Err(error) = process.wait() {
                            self.log(&format!("回收状态异常的 mihomo 失败：{error}"));
                        }
                        child = None;
                    }
                }
                if child.is_none() {
                    self.process_id.store(0, Ordering::Release);
                    restart_at = Instant::now() + restart_delay;
                    restart_delay = (restart_delay * 2).min(MAX_RESTART_DELAY);
                }
            } else if Instant::now() >= restart_at {
                match spawn_mihomo(self, binary) {
                    Ok(process) => {
                        self.process_id.store(process.id(), Ordering::Release);
                        self.log(&format!("mihomo 已启动，PID {}", process.id()));
                        started_at = Instant::now();
                        child = Some(process);
                    }
                    Err(error) => {
                        self.log(&format!(
                            "mihomo 启动失败：{error}；{} 秒后重试",
                            restart_delay.as_secs()
                        ));
                        restart_at = Instant::now() + restart_delay;
                        restart_delay = (restart_delay * 2).min(MAX_RESTART_DELAY);
                    }
                }
            }
            thread::sleep(Duration::from_millis(200));
        }
    }

    pub fn spawn_scheduler(self: &Arc<Self>) {
        let application = Arc::clone(self);
        // 网络同步不阻塞进程退出，线程随主进程结束。
        drop(thread::spawn(move || application.schedule_sync()));
    }

    fn schedule_sync(&self) {
        let mut previous_interval = None;
        let mut next_sync = Instant::now();
        let mut next_reload = Instant::now();

        while !crate::SHUTDOWN.load(Ordering::Acquire) {
            let now = Instant::now();
            if now >= next_reload && self.needs_reload.load(Ordering::Acquire) && self.is_running()
            {
                if let Err(error) = self.apply_pending_reload() {
                    self.log(&format!("等待 mihomo 接受配置：{error}"));
                }
                next_reload = Instant::now() + PENDING_RELOAD_RETRY;
            }

            let (sync_interval_hours, has_subscription) = {
                let settings = self.settings.read().unwrap();
                (
                    settings.sync_interval_hours,
                    !settings.subscription_url.is_empty(),
                )
            };
            if previous_interval != Some(sync_interval_hours) {
                previous_interval = Some(sync_interval_hours);
                let settings = self.settings.read().unwrap();
                if let Some(delay) = automatic_sync_delay(
                    &settings,
                    &self.sync_status(),
                    self.paths.mihomo_config_file().exists(),
                ) {
                    next_sync = Instant::now() + delay;
                }
            }

            if sync_interval_hours > 0 && Instant::now() >= next_sync {
                let interval = Duration::from_secs(sync_interval_hours.saturating_mul(3600));
                let delay = if has_subscription {
                    match self.sync() {
                        Ok(status) => {
                            self.log(&format!("定时同步：{}", status.message));
                            interval
                        }
                        Err(error) => {
                            self.log(&format!("同步失败：{error}"));
                            SYNC_FAILURE_RETRY
                        }
                    }
                } else {
                    interval
                };
                next_sync = Instant::now() + delay;
            }
            thread::sleep(Duration::from_millis(250));
        }
    }
}

fn automatic_sync_delay(
    settings: &Settings,
    status: &SyncStatus,
    config_exists: bool,
) -> Option<Duration> {
    if settings.sync_interval_hours == 0 {
        return None;
    }
    let interval = Duration::from_secs(settings.sync_interval_hours.saturating_mul(3600));
    let age = status
        .last_sync_at
        .map(|timestamp| unix_timestamp().saturating_sub(timestamp))
        .unwrap_or(u64::MAX);
    let fresh = status.success == Some(true) && age < interval.as_secs() && config_exists;
    Some(if fresh {
        Duration::from_secs(interval.as_secs() - age)
    } else {
        Duration::ZERO
    })
}

fn spawn_mihomo(application: &Application, binary: &Path) -> Result<Child, String> {
    let mut command = Command::new(binary);
    command
        .arg("-d")
        .arg(&application.paths.mihomo_directory)
        .arg("-f")
        .arg(application.paths.mihomo_config_file());
    match OpenOptions::new()
        .create(true)
        .append(true)
        .open(application.paths.log_directory.join("mihomo.log"))
    {
        Ok(file) => match file.try_clone() {
            Ok(stderr) => {
                command
                    .stdout(Stdio::from(file))
                    .stderr(Stdio::from(stderr));
            }
            Err(error) => {
                application.log(&format!("无法复制 mihomo 日志句柄：{error}"));
                command.stdout(Stdio::from(file)).stderr(Stdio::null());
            }
        },
        Err(error) => {
            application.log(&format!("无法打开 mihomo.log：{error}"));
            command.stdout(Stdio::null()).stderr(Stdio::null());
        }
    }
    command.spawn().map_err(|error| error.to_string())
}

pub(crate) fn http_agent(proxy: Option<Proxy>, timeout: Duration) -> Agent {
    Agent::config_builder()
        .timeout_global(Some(timeout))
        .http_status_as_error(false)
        .proxy(proxy)
        .build()
        .into()
}

fn fetch_subscription(url: &str, mixed_port: u16) -> Result<String, String> {
    let direct_error = match fetch_once(url, None) {
        Ok(contents) => return Ok(contents),
        Err(error) => error,
    };
    let proxy = Proxy::new(&format!("http://{LOOPBACK_HOST}:{mixed_port}"))
        .map_err(|error| format!("本地代理地址无效：{error}"))?;
    match fetch_once(url, Some(proxy)) {
        Ok(contents) => Ok(contents),
        Err(proxy_error) => Err(format!(
            "直连失败：{direct_error}；经本地代理重试失败：{proxy_error}"
        )),
    }
}

fn fetch_once(url: &str, proxy: Option<Proxy>) -> Result<String, String> {
    let mut response = http_agent(proxy, SUBSCRIPTION_TIMEOUT)
        .get(url)
        .header("User-Agent", "clash-verge/v2.0.0")
        .call()
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("订阅服务器返回 HTTP {}", response.status()));
    }
    response
        .body_mut()
        .with_config()
        .limit(MAX_SUBSCRIPTION_BYTES)
        .read_to_string()
        .map_err(|error| format!("读取订阅失败：{error}"))
}

fn reload_mihomo(settings: &Settings, config_path: &Path) -> Result<(), String> {
    let url = settings.clash_api_url("configs?force=true");
    let body = serde_json::json!({"path": config_path}).to_string();
    let agent = http_agent(None, RELOAD_TIMEOUT);
    let mut last_error = String::new();
    for attempt in 0..RELOAD_ATTEMPTS {
        let result = agent
            .put(&url)
            .header("Authorization", &settings.clash_authorization())
            .content_type("application/json")
            .send(body.clone());
        match result {
            Ok(response) if response.status().is_success() => return Ok(()),
            Ok(response) => {
                return Err(format!("Clash API 返回 HTTP {}", response.status()));
            }
            Err(error) => last_error = error.to_string(),
        }
        if attempt + 1 < RELOAD_ATTEMPTS {
            thread::sleep(RELOAD_RETRY_DELAY);
        }
    }
    Err(last_error)
}

fn unix_timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};

    use tiny_http::{Response, Server, StatusCode};

    use super::*;
    use crate::test_support::{server_port, TestDirectory};

    const SUBSCRIPTION: &str = "proxies:\n  - {name: 节点 A, type: ss, server: 127.0.0.1, port: 65000, cipher: aes-128-gcm, password: test}\nproxy-groups:\n  - {name: 默认出口, type: select, proxies: [节点 A]}\n  - {name: 自动选择, type: select, proxies: [节点 A]}\nrules: ['MATCH,默认出口']\n";

    fn read_head(stream: &mut TcpStream) -> String {
        let mut bytes = Vec::new();
        while !bytes.ends_with(b"\r\n\r\n") {
            let mut byte = [0_u8; 1];
            stream.read_exact(&mut byte).unwrap();
            bytes.push(byte[0]);
            assert!(bytes.len() < 16 * 1024);
        }
        String::from_utf8(bytes).unwrap()
    }

    fn read_request(stream: &mut TcpStream) -> String {
        let head = read_head(stream);
        let content_length = head
            .lines()
            .find_map(|line| {
                line.to_ascii_lowercase()
                    .strip_prefix("content-length:")
                    .and_then(|value| value.trim().parse::<usize>().ok())
            })
            .unwrap();
        let mut body = vec![0_u8; content_length];
        stream.read_exact(&mut body).unwrap();
        head
    }

    #[test]
    fn manual_interval_disables_automatic_sync() {
        let mut settings = Settings {
            sync_interval_hours: 0,
            ..Settings::default()
        };
        let status = SyncStatus {
            last_sync_at: Some(unix_timestamp()),
            success: Some(true),
            ..SyncStatus::default()
        };
        assert_eq!(automatic_sync_delay(&settings, &status, true), None);

        settings.sync_interval_hours = 6;
        assert!(automatic_sync_delay(&settings, &status, true).is_some());
    }

    #[test]
    fn subscription_falls_back_to_the_local_http_proxy() {
        let proxy = TcpListener::bind("127.0.0.1:0").unwrap();
        let proxy_port = proxy.local_addr().unwrap().port();
        let unavailable = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/sub", unavailable.local_addr().unwrap());
        drop(unavailable);
        let receiver = thread::spawn(move || {
            let (mut stream, _) = proxy.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let connect = read_head(&mut stream);
            assert!(connect.starts_with("CONNECT "));
            stream
                .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                .unwrap();
            let request = read_head(&mut stream);
            assert!(request.starts_with("GET "));
            assert!(request.contains("/sub "));
            assert!(
                request
                    .to_ascii_lowercase()
                    .contains("user-agent: clash-verge/v2.0.0\r\n"),
                "{request}"
            );
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                SUBSCRIPTION.len(),
                SUBSCRIPTION
            )
            .unwrap();
        });
        assert_eq!(fetch_subscription(&url, proxy_port).unwrap(), SUBSCRIPTION);
        receiver.join().unwrap();
    }

    #[test]
    fn failed_reload_preserves_old_config_and_success_is_atomic() {
        let subscription = Server::http("127.0.0.1:0").unwrap();
        let subscription_port = server_port(&subscription);
        let subscription_server = thread::spawn(move || {
            for _ in 0..3 {
                subscription
                    .recv()
                    .unwrap()
                    .respond(Response::from_string(SUBSCRIPTION))
                    .unwrap();
            }
        });
        let clash = Server::http("127.0.0.1:0").unwrap();
        let clash_port = server_port(&clash);
        let clash_server = thread::spawn(move || {
            for (index, mut request) in clash.incoming_requests().take(3).enumerate() {
                assert_eq!(request.url(), "/configs?force=true");
                let mut body = String::new();
                request.as_reader().read_to_string(&mut body).unwrap();
                assert!(body.contains("config.yaml"));
                request
                    .respond(
                        Response::from_string("").with_status_code(StatusCode(if index == 0 {
                            500
                        } else {
                            204
                        })),
                    )
                    .unwrap();
            }
        });

        let (_directory, paths) = TestDirectory::new("sync");
        fs::write(paths.rules_file(), "MATCH,默认出口\n").unwrap();
        fs::write(paths.mihomo_config_file(), "previous-good\n").unwrap();
        let settings = Settings {
            subscription_url: format!("http://127.0.0.1:{subscription_port}/sub"),
            api_port: clash_port,
            admin_token: "a".repeat(64),
            mihomo_secret: "b".repeat(64),
            ..Settings::default()
        };
        let application = Application::new(paths.clone(), settings);
        application
            .process_id
            .store(std::process::id(), Ordering::Release);

        assert!(application.sync().unwrap_err().contains("热重载失败"));
        assert_eq!(
            fs::read(application.paths.mihomo_config_file()).unwrap(),
            b"previous-good\n"
        );
        assert!(!application.needs_reload.load(Ordering::Acquire));
        assert_eq!(application.sync().unwrap().success, Some(true));
        assert_ne!(
            fs::read(application.paths.mihomo_config_file()).unwrap(),
            b"previous-good\n"
        );
        assert!(!application.needs_reload.load(Ordering::Acquire));
        assert!(application.sync().unwrap().message.contains("最新"));

        application.needs_reload.store(true, Ordering::Release);
        application.apply_pending_reload().unwrap();
        assert!(!application.needs_reload.load(Ordering::Acquire));

        subscription_server.join().unwrap();
        clash_server.join().unwrap();

        let config_path = application.paths.mihomo_config_file();
        let previous_config = fs::read(&config_path).unwrap();
        let unavailable = TcpListener::bind("127.0.0.1:0").unwrap();
        let unavailable_port = unavailable.local_addr().unwrap().port();
        drop(unavailable);
        application.settings.write().unwrap().mixed_port = unavailable_port;
        assert!(application.sync().unwrap_err().contains("直连失败"));
        assert_eq!(fs::read(config_path).unwrap(), previous_config);
    }

    #[test]
    fn hot_reload_retries_a_transient_startup_disconnect() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let settings = Settings {
            api_port: listener.local_addr().unwrap().port(),
            mihomo_secret: "c".repeat(64),
            admin_token: "d".repeat(64),
            ..Settings::default()
        };
        let server = thread::spawn(move || {
            for attempt in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let request = read_request(&mut stream);
                assert!(request.starts_with("PUT /configs?force=true "));
                assert!(request.to_ascii_lowercase().contains(
                    &format!("authorization: Bearer {}\r\n", "c".repeat(64)).to_ascii_lowercase()
                ));
                if attempt == 1 {
                    stream
                        .write_all(b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n")
                        .unwrap();
                }
            }
        });
        reload_mihomo(&settings, Path::new("config.yaml")).unwrap();
        server.join().unwrap();
    }
}
