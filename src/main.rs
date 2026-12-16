mod app;
mod config;
mod server;

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use tiny_http::Server;

use crate::app::Application;
use crate::config::{
    atomic_write, generate_config, set_private_permissions, Paths, Settings, SyncStatus,
    EMPTY_SUBSCRIPTION, LOOPBACK_HOST,
};

static SHUTDOWN: AtomicBool = AtomicBool::new(false);

struct Arguments {
    mihomo_binary: PathBuf,
    config_directory: PathBuf,
    log_directory: PathBuf,
    dev_web: bool,
}

fn main() {
    if let Err(error) = run() {
        eprintln!("duct: {error}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let arguments = parse_arguments()?;
    let paths = Paths::new(&arguments.config_directory, &arguments.log_directory);
    for directory in [
        &paths.duct_directory,
        &paths.mihomo_directory,
        &paths.log_directory,
    ] {
        fs::create_dir_all(directory)
            .map_err(|error| format!("无法创建 {}：{error}", directory.display()))?;
    }

    let settings = Settings::load(&paths)?;
    let rules_path = paths.rules_file();
    if !rules_path.exists() {
        atomic_write(&rules_path, b"")
            .map_err(|error| format!("无法创建空 rules.list：{error}"))?;
    }
    let rules =
        fs::read_to_string(&rules_path).map_err(|error| format!("无法读取 rules.list：{error}"))?;
    prepare_config(&paths, &settings, &rules)?;

    let address = format!("{LOOPBACK_HOST}:{}", settings.admin_port);
    let http_server =
        Server::http(&address).map_err(|error| format!("无法绑定管理地址 {address}：{error}"))?;
    ctrlc::set_handler(|| SHUTDOWN.store(true, Ordering::Release))
        .map_err(|error| format!("无法安装信号处理器：{error}"))?;

    let application = Arc::new(Application::new(paths, settings));
    application.log(&format!(
        "duct {} 启动，面板 http://{address}",
        env!("CARGO_PKG_VERSION")
    ));
    let supervisor = application.spawn_supervisor(&arguments.mihomo_binary);
    application.spawn_scheduler();
    let http = server::spawn_server(http_server, Arc::clone(&application), arguments.dev_web);

    while !SHUTDOWN.load(Ordering::Acquire) {
        thread::sleep(Duration::from_millis(200));
    }
    let results = [supervisor.join(), http.join()];
    if results.into_iter().any(|result| result.is_err()) {
        return Err("后台线程异常退出".to_string());
    }
    Ok(())
}

fn prepare_config(paths: &Paths, settings: &Settings, rules: &str) -> Result<(), String> {
    let config_path = paths.mihomo_config_file();
    if settings.subscription_url.is_empty() || !config_path.exists() {
        let (bootstrap, _) = generate_config(EMPTY_SUBSCRIPTION, "", settings)?;
        return atomic_write(&config_path, bootstrap.as_bytes())
            .map_err(|error| format!("无法创建初始 config.yaml：{error}"));
    }

    let existing = fs::read_to_string(&config_path)
        .map_err(|error| format!("无法读取现有 config.yaml：{error}"))?;
    match generate_config(&existing, rules, settings) {
        Ok((yaml, _)) if yaml != existing => atomic_write(&config_path, yaml.as_bytes())
            .map_err(|error| format!("无法协调 config.yaml 与 settings：{error}")),
        Ok(_) => set_private_permissions(&config_path)
            .map_err(|error| format!("无法保护 config.yaml：{error}")),
        Err(error) => {
            set_private_permissions(&config_path)
                .map_err(|permission_error| format!("无法保护 config.yaml：{permission_error}"))?;
            let mut status = SyncStatus::load(paths);
            status.last_sync_at = None;
            status.success = Some(false);
            status.message = format!("现有配置需要重新同步：{error}");
            status.save(paths)
        }
    }
}

fn parse_arguments() -> Result<Arguments, String> {
    let mut mihomo_binary = PathBuf::from("mihomo");
    let mut config_directory = None;
    let mut dev_web = false;
    let mut arguments = std::env::args().skip(1);
    while let Some(argument) = arguments.next() {
        match argument.as_str() {
            "--mihomo-bin" => {
                mihomo_binary = PathBuf::from(next_value(&argument, &mut arguments)?);
            }
            "--config-dir" => {
                config_directory = Some(PathBuf::from(next_value(&argument, &mut arguments)?));
            }
            "--dev-web" => dev_web = true,
            "-h" | "--help" => {
                println!("usage: duct [--mihomo-bin PATH] [--config-dir DIR] [--dev-web]");
                std::process::exit(0);
            }
            "-V" | "--version" => {
                println!("duct {}", env!("CARGO_PKG_VERSION"));
                std::process::exit(0);
            }
            _ => return Err(format!("未知参数：{argument}；使用 --help 查看帮助")),
        }
    }
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| "HOME 环境变量未设置".to_string())?;
    Ok(Arguments {
        mihomo_binary,
        config_directory: config_directory.unwrap_or_else(|| home.join(".config")),
        log_directory: home.join("Library/Logs/duct"),
        dev_web,
    })
}

fn next_value(flag: &str, arguments: &mut impl Iterator<Item = String>) -> Result<String, String> {
    arguments.next().ok_or_else(|| format!("{flag} 需要一个值"))
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use tiny_http::Server;

    use crate::config::Paths;

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    pub(crate) struct TestDirectory(pub(crate) PathBuf);

    impl TestDirectory {
        pub(crate) fn new(prefix: &str) -> (Self, Paths) {
            let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir()
                .join(format!("duct-{prefix}-{}-{sequence}", std::process::id()));
            let paths = Paths::new(&root, &root.join("logs"));
            fs::create_dir_all(&paths.duct_directory).unwrap();
            fs::create_dir_all(&paths.mihomo_directory).unwrap();
            fs::create_dir_all(&paths.log_directory).unwrap();
            (Self(root), paths)
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    pub(crate) fn server_port(server: &Server) -> u16 {
        server.server_addr().to_ip().unwrap().port()
    }
}

#[cfg(test)]
mod tests {
    use serde_yaml_ng::Value;

    use super::*;
    use crate::test_support::TestDirectory;

    #[test]
    fn startup_reconciles_config_and_clears_groups_without_subscription() {
        let (_directory, paths) = TestDirectory::new("prepare");
        let old = Settings {
            subscription_url: "http://127.0.0.1:9/sub".to_string(),
            admin_token: "a".repeat(64),
            mihomo_secret: "b".repeat(64),
            ..Settings::default()
        };
        let subscription = "proxies: []\nproxy-groups:\n  - {name: 默认出口, type: select, proxies: [DIRECT]}\n  - {name: 自动选择, type: select, proxies: [DIRECT]}\nrules: ['MATCH,DIRECT']\n";
        let (yaml, _) = generate_config(subscription, "MATCH,DIRECT\n", &old).unwrap();
        atomic_write(&paths.mihomo_config_file(), yaml.as_bytes()).unwrap();
        let current = Settings {
            mixed_port: 7898,
            admin_port: 17892,
            api_port: 9098,
            admin_token: "c".repeat(64),
            mihomo_secret: "d".repeat(64),
            ..old
        };
        prepare_config(&paths, &current, "MATCH,DIRECT\n").unwrap();
        let config: Value =
            serde_yaml_ng::from_str(&fs::read_to_string(paths.mihomo_config_file()).unwrap())
                .unwrap();
        assert_eq!(config.get(Value::from("mixed-port")).unwrap(), 7898);
        assert_eq!(
            config.get(Value::from("external-controller")).unwrap(),
            "127.0.0.1:9098"
        );
        assert_eq!(
            config.get(Value::from("secret")).unwrap(),
            &Value::from(current.mihomo_secret.clone())
        );

        fs::write(paths.mihomo_config_file(), "mode: rule\n").unwrap();
        let mut repair = current;
        repair.subscription_url = "http://127.0.0.1:9/sub".to_string();
        prepare_config(&paths, &repair, "MATCH,DIRECT\n").unwrap();
        let status = SyncStatus::load(&paths);
        assert_eq!(status.success, Some(false));
        assert_eq!(status.last_sync_at, None);

        fs::write(paths.mihomo_config_file(), &yaml).unwrap();
        repair.subscription_url.clear();
        prepare_config(&paths, &repair, "DOMAIN,example.com,不存在的分组\n").unwrap();
        let config: Value =
            serde_yaml_ng::from_str(&fs::read_to_string(paths.mihomo_config_file()).unwrap())
                .unwrap();
        assert!(config
            .get(Value::from("proxy-groups"))
            .and_then(Value::as_sequence)
            .unwrap()
            .is_empty());
        assert!(config
            .get(Value::from("rules"))
            .and_then(Value::as_sequence)
            .unwrap()
            .is_empty());
    }
}
