use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};

pub const LOOPBACK_HOST: &str = "127.0.0.1";
pub const DEFAULT_MIXED_PORT: u16 = 7897;
pub const DEFAULT_ADMIN_PORT: u16 = 17891;
pub const DEFAULT_API_PORT: u16 = 9097;
pub const DEFAULT_SUBSCRIPTION_NAME: &str = "未命名订阅";
const DEFAULT_GEOX_URLS: [(&str, &str); 3] = [
    (
        "geoip",
        "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.dat",
    ),
    (
        "geosite",
        "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geosite.dat",
    ),
    (
        "mmdb",
        "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.metadb",
    ),
];
static TEMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone)]
pub struct Paths {
    pub duct_directory: PathBuf,
    pub mihomo_directory: PathBuf,
    pub log_directory: PathBuf,
}

impl Paths {
    pub fn new(config_directory: &Path, log_directory: &Path) -> Self {
        Self {
            duct_directory: config_directory.join("duct"),
            mihomo_directory: config_directory.join("mihomo"),
            log_directory: log_directory.to_path_buf(),
        }
    }

    pub fn settings_file(&self) -> PathBuf {
        self.duct_directory.join("settings.json")
    }

    pub fn rules_file(&self) -> PathBuf {
        self.duct_directory.join("rules.list")
    }

    pub fn status_file(&self) -> PathBuf {
        self.duct_directory.join("status.json")
    }

    pub fn mihomo_config_file(&self) -> PathBuf {
        self.mihomo_directory.join("config.yaml")
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct RuleOptions {
    pub merge_subscription_rules: bool,
    pub direct_cn_ip: bool,
    pub use_subscription_fallback: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub subscription_url: String,
    pub subscription_name: String,
    pub mixed_port: u16,
    pub admin_port: u16,
    pub api_port: u16,
    pub sync_interval_hours: u64,
    pub mihomo_secret: String,
    pub admin_token: String,
    pub rule_options: RuleOptions,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            subscription_url: String::new(),
            subscription_name: DEFAULT_SUBSCRIPTION_NAME.to_string(),
            mixed_port: DEFAULT_MIXED_PORT,
            admin_port: DEFAULT_ADMIN_PORT,
            api_port: DEFAULT_API_PORT,
            sync_interval_hours: 24,
            mihomo_secret: String::new(),
            admin_token: String::new(),
            rule_options: RuleOptions::default(),
        }
    }
}

impl Settings {
    pub fn load(paths: &Paths) -> Result<Self, String> {
        let path = paths.settings_file();
        let mut settings = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<Self>(&bytes)
                .map_err(|error| format!("settings.json 格式错误：{error}"))?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Self::default(),
            Err(error) => return Err(format!("无法读取 settings.json：{error}")),
        };

        let mut changed = !path.exists();
        if settings.normalize_subscription() {
            changed = true;
        }
        if settings.mihomo_secret.len() < 32 {
            settings.mihomo_secret = random_token()?;
            changed = true;
        }
        if settings.admin_token.len() < 32 {
            settings.admin_token = random_token()?;
            changed = true;
        }
        if changed {
            settings.save(paths)?;
        } else {
            settings.validate()?;
            set_private_permissions(&path)
                .map_err(|error| format!("无法保护 settings.json：{error}"))?;
        }
        Ok(settings)
    }

    pub fn save(&self, paths: &Paths) -> Result<(), String> {
        self.validate()?;
        let json = serde_json::to_vec_pretty(self).map_err(|error| error.to_string())?;
        atomic_write(&paths.settings_file(), &json)
            .map_err(|error| format!("无法保存 settings.json：{error}"))
    }

    pub fn update_subscription(&mut self, url: &str, name: &str, sync_interval_hours: u64) {
        self.subscription_url = url.to_string();
        self.subscription_name = name.to_string();
        self.sync_interval_hours = sync_interval_hours;
        self.normalize_subscription();
    }

    pub fn clash_api_url(&self, path: &str) -> String {
        format!("http://{LOOPBACK_HOST}:{}/{path}", self.api_port)
    }

    pub fn clash_authorization(&self) -> String {
        format!("Bearer {}", self.mihomo_secret)
    }

    pub(crate) fn normalize_subscription(&mut self) -> bool {
        let url = self.subscription_url.trim().to_string();
        let trimmed_name = self.subscription_name.trim();
        let name = if trimmed_name.is_empty() {
            DEFAULT_SUBSCRIPTION_NAME
        } else {
            trimmed_name
        };
        let changed = self.subscription_url != url || self.subscription_name != name;
        self.subscription_url = url;
        self.subscription_name = name.to_string();
        changed
    }

    fn validate(&self) -> Result<(), String> {
        let ports = [self.mixed_port, self.admin_port, self.api_port];
        if ports.contains(&0) {
            return Err("端口不能为 0".to_string());
        }
        if self.mixed_port == self.admin_port
            || self.mixed_port == self.api_port
            || self.admin_port == self.api_port
        {
            return Err("mixed、管理与 Clash API 端口必须不同".to_string());
        }
        if self.subscription_name.chars().count() > 80
            || self.subscription_name.chars().any(char::is_control)
        {
            return Err("订阅名称不能超过 80 个字符或包含控制字符".to_string());
        }
        validate_subscription_url(&self.subscription_url)
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct SyncStatus {
    pub last_sync_at: Option<u64>,
    pub success: Option<bool>,
    pub message: String,
    pub node_count: usize,
}

impl SyncStatus {
    pub fn load(paths: &Paths) -> Self {
        fs::read(paths.status_file())
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, paths: &Paths) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(self).map_err(|error| error.to_string())?;
        atomic_write(&paths.status_file(), &json)
            .map_err(|error| format!("无法保存同步状态：{error}"))
    }
}

pub fn validate_subscription_url(url: &str) -> Result<(), String> {
    if url.is_empty() {
        return Ok(());
    }
    if url.len() > 8192 || url.chars().any(char::is_whitespace) {
        return Err("订阅地址过长或包含空白字符".to_string());
    }
    let uri = url
        .parse::<ureq::http::Uri>()
        .map_err(|_| "订阅地址不是有效 URL".to_string())?;
    if !matches!(uri.scheme_str(), Some("http" | "https")) || uri.authority().is_none() {
        return Err("订阅地址仅支持完整的 http:// 或 https:// URL".to_string());
    }
    Ok(())
}

fn rule_lines(input: &str) -> impl Iterator<Item = &str> {
    input
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
}

pub fn normalize_rules(input: &str) -> Result<String, String> {
    let mut normalized = String::new();
    for (index, line) in rule_lines(input).enumerate() {
        let mut fields = line.split(',').map(str::trim);
        if fields.next().unwrap_or_default().is_empty()
            || fields.next().unwrap_or_default().is_empty()
        {
            return Err(format!("第 {} 行至少需要“类型,值”两段", index + 1));
        }
        normalized.push_str(line);
        normalized.push('\n');
    }
    Ok(normalized)
}

pub fn effective_rule_count(input: &str) -> usize {
    rule_lines(input).count()
}

pub fn generate_config(
    subscription: &str,
    rules: &str,
    settings: &Settings,
) -> Result<(String, usize), String> {
    let mut config: Value = serde_yaml_ng::from_str(subscription)
        .map_err(|error| format!("订阅不是有效的 Clash YAML：{error}"))?;
    let root = config
        .as_mapping_mut()
        .ok_or_else(|| "订阅顶层必须是 YAML 对象".to_string())?;
    let proxies = root
        .get(Value::from("proxies"))
        .and_then(Value::as_sequence)
        .ok_or_else(|| "订阅缺少 proxies 列表".to_string())?;
    let node_count = proxies.len();
    root.get(Value::from("proxy-groups"))
        .and_then(Value::as_sequence)
        .ok_or_else(|| "订阅缺少 proxy-groups 列表".to_string())?;
    apply_overrides(root, rules, settings)?;
    let yaml =
        serde_yaml_ng::to_string(&config).map_err(|error| format!("无法序列化配置：{error}"))?;
    Ok((yaml, node_count))
}

pub const EMPTY_SUBSCRIPTION: &str = "proxies: []\nproxy-groups: []\nrules: []\n";

fn apply_overrides(root: &mut Mapping, rules: &str, settings: &Settings) -> Result<(), String> {
    for (key, value) in [
        ("mode", Value::from("rule")),
        ("mixed-port", Value::from(settings.mixed_port)),
        ("allow-lan", Value::from(false)),
        ("log-level", Value::from("warning")),
        ("ipv6", Value::from(true)),
        ("unified-delay", Value::from(true)),
        (
            "external-controller",
            Value::from(format!("{LOOPBACK_HOST}:{}", settings.api_port)),
        ),
        ("secret", Value::from(settings.mihomo_secret.as_str())),
    ] {
        root.insert(Value::from(key), value);
    }
    set_nested_flag(root, "tun", "enable", false);
    set_nested_flag(root, "profile", "store-selected", true);
    set_nested_flag(root, "profile", "store-fake-ip", true);

    for (key, url) in DEFAULT_GEOX_URLS {
        sub_mapping(root, "geox-url")
            .entry(Value::from(key))
            .or_insert_with(|| Value::from(url));
    }

    let normalized = normalize_rules(rules)?;
    let options = settings.rule_options;
    if normalized.is_empty() && !options.direct_cn_ip && !options.use_subscription_fallback {
        return Ok(());
    }

    let subscription_rules = root
        .get(Value::from("rules"))
        .and_then(Value::as_sequence)
        .cloned()
        .unwrap_or_default();
    let include_subscription = normalized.is_empty() || options.merge_subscription_rules;
    let modify_fallback = options.direct_cn_ip || options.use_subscription_fallback;
    let fallback_policy = subscription_rules.iter().rev().find_map(match_policy);
    let mut combined = normalized.lines().map(Value::from).collect::<Vec<Value>>();
    if include_subscription {
        if modify_fallback {
            combined.extend(
                subscription_rules
                    .iter()
                    .filter(|rule| match_policy(rule).is_none())
                    .cloned(),
            );
        } else {
            combined.extend(subscription_rules.clone());
        }
    }
    if options.direct_cn_ip {
        combined.push(Value::from("GEOIP,CN,DIRECT"));
    }
    if options.use_subscription_fallback {
        let policy = fallback_policy
            .ok_or_else(|| "订阅没有 MATCH 兜底规则，无法确定兜底出口".to_string())?;
        combined.push(Value::from(format!("MATCH,{policy}")));
    } else if modify_fallback && include_subscription {
        if let Some(policy) = fallback_policy {
            combined.push(Value::from(format!("MATCH,{policy}")));
        }
    }
    root.insert(Value::from("rules"), Value::from(combined));
    Ok(())
}

fn match_policy(rule: &Value) -> Option<&str> {
    let mut fields = rule.as_str()?.split(',').map(str::trim);
    if !fields.next()?.eq_ignore_ascii_case("MATCH") {
        return None;
    }
    let policy = fields.next()?;
    (!policy.is_empty()).then_some(policy)
}

fn sub_mapping<'a>(root: &'a mut Mapping, key: &str) -> &'a mut Mapping {
    let value = root
        .entry(Value::from(key))
        .or_insert_with(|| Value::Mapping(Mapping::new()));
    if !value.is_mapping() {
        *value = Value::Mapping(Mapping::new());
    }
    value.as_mapping_mut().unwrap()
}

fn set_nested_flag(root: &mut Mapping, section: &str, key: &str, enabled: bool) {
    sub_mapping(root, section).insert(Value::from(key), Value::from(enabled));
}

pub fn atomic_write(path: &Path, contents: &[u8]) -> io::Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent)?;
    let file_name = path.file_name().unwrap_or_default().to_string_lossy();
    let sequence = TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    let temporary = parent.join(format!(
        ".{file_name}.{}.{}.tmp",
        std::process::id(),
        sequence
    ));
    let result = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true).mode(0o600);
        let mut file = options.open(&temporary)?;
        file.write_all(contents)?;
        file.sync_all()?;
        fs::rename(&temporary, path)?;
        set_private_permissions(path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

pub fn set_private_permissions(path: &Path) -> io::Result<()> {
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
}

fn random_token() -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    fs::File::open("/dev/urandom")
        .and_then(|mut file| file.read_exact(&mut bytes))
        .map_err(|error| format!("无法读取系统随机源：{error}"))?;
    let mut token = String::with_capacity(64);
    for byte in bytes {
        use std::fmt::Write as _;
        write!(token, "{byte:02x}").unwrap();
    }
    Ok(token)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Settings {
        Settings {
            mihomo_secret: "a".repeat(64),
            admin_token: "b".repeat(64),
            ..Settings::default()
        }
    }

    fn subscription() -> &'static str {
        "proxies:\n  - {name: 香港 01, type: ss, server: example.com}\nproxy-groups:\n  - {name: 默认出口, type: select, proxies: [香港 01]}\n  - {name: 自动选择, type: url-test, proxies: [香港 01]}\nrules: ['MATCH,订阅规则']\nmode: global\nmixed-port: 1\nallow-lan: true\ntun:\n  enable: true\n  stack: system\n"
    }

    #[test]
    fn generated_config_enforces_local_safe_overrides() {
        let rules = normalize_rules("# comment\nDOMAIN,example.com,DIRECT\n").unwrap();
        let (yaml, count) = generate_config(subscription(), &rules, &settings()).unwrap();
        let config: Value = serde_yaml_ng::from_str(&yaml).unwrap();
        let root = config.as_mapping().unwrap();
        assert_eq!(count, 1);
        assert_eq!(root.get(Value::from("mode")).unwrap(), "rule");
        assert_eq!(root.get(Value::from("mixed-port")).unwrap(), 7897);
        assert_eq!(
            root.get(Value::from("allow-lan")).unwrap(),
            &Value::from(false)
        );
        assert_eq!(
            root.get(Value::from("external-controller")).unwrap(),
            "127.0.0.1:9097"
        );
        assert_eq!(
            root.get(Value::from("geox-url"))
                .unwrap()
                .get(Value::from("mmdb"))
                .unwrap(),
            "https://fastly.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@release/geoip.metadb"
        );
        assert_eq!(
            root.get(Value::from("tun"))
                .unwrap()
                .get(Value::from("enable"))
                .unwrap(),
            &Value::from(false)
        );
        assert_eq!(
            root.get(Value::from("tun"))
                .unwrap()
                .get(Value::from("stack"))
                .unwrap(),
            "system"
        );
        assert_eq!(
            root.get(Value::from("rules")).unwrap(),
            &Value::from(vec![Value::from("DOMAIN,example.com,DIRECT")])
        );
    }

    #[test]
    fn empty_custom_rules_preserve_subscription_rules() {
        let (yaml, _) = generate_config(subscription(), "\n# none\n", &settings()).unwrap();
        let config: Value = serde_yaml_ng::from_str(&yaml).unwrap();
        assert_eq!(
            config.get(Value::from("rules")).unwrap(),
            &Value::from(vec![Value::from("MATCH,订阅规则")])
        );
    }

    #[test]
    fn rule_options_merge_custom_subscription_and_fallback_rules() {
        let mut current = settings();
        current.rule_options = RuleOptions {
            merge_subscription_rules: true,
            direct_cn_ip: true,
            use_subscription_fallback: true,
        };
        let subscription = "proxies: []\nproxy-groups: [{name: 默认出口, type: select, proxies: [DIRECT]}]\nrules: ['DOMAIN-SUFFIX,subscription.example,默认出口', 'MATCH,默认出口']\n";
        let (yaml, _) =
            generate_config(subscription, "DOMAIN,custom.example,DIRECT\n", &current).unwrap();
        let config: Value = serde_yaml_ng::from_str(&yaml).unwrap();
        let rules = config
            .get(Value::from("rules"))
            .and_then(Value::as_sequence)
            .unwrap()
            .iter()
            .map(|rule| rule.as_str().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(
            rules,
            [
                "DOMAIN,custom.example,DIRECT",
                "DOMAIN-SUFFIX,subscription.example,默认出口",
                "GEOIP,CN,DIRECT",
                "MATCH,默认出口",
            ]
        );

        let without_match =
            "proxies: []\nproxy-groups: []\nrules: ['DOMAIN-SUFFIX,subscription.example,默认出口']\n";
        assert!(
            generate_config(without_match, "DOMAIN,custom.example,DIRECT\n", &current)
                .unwrap_err()
                .contains("MATCH")
        );
    }

    #[test]
    fn subscription_groups_are_not_preset() {
        let arbitrary =
            "proxies: []\nproxy-groups: [{name: 任意分组, type: select, proxies: [DIRECT]}]\n";
        let (yaml, _) = generate_config(arbitrary, "", &settings()).unwrap();
        let config: Value = serde_yaml_ng::from_str(&yaml).unwrap();
        let groups = config
            .get(Value::from("proxy-groups"))
            .and_then(Value::as_sequence)
            .unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].get(Value::from("name")).unwrap(), "任意分组");

        let (bootstrap, _) = generate_config(EMPTY_SUBSCRIPTION, "", &settings()).unwrap();
        let config: Value = serde_yaml_ng::from_str(&bootstrap).unwrap();
        assert!(config
            .get(Value::from("proxy-groups"))
            .and_then(Value::as_sequence)
            .unwrap()
            .is_empty());
        assert!(generate_config("mode: rule\n", "", &settings())
            .unwrap_err()
            .contains("proxies"));
    }

    #[test]
    fn rules_reject_incomplete_lines_and_ignore_comments() {
        assert_eq!(
            normalize_rules("\n # comment\nMATCH,DIRECT\n").unwrap(),
            "MATCH,DIRECT\n"
        );
        assert!(normalize_rules("MATCH,DIRECT\nGEOIP\n")
            .unwrap_err()
            .contains("第 2 行"));
        assert!(normalize_rules(",DIRECT").is_err());
    }

    #[test]
    fn subscription_urls_require_an_http_origin() {
        for valid in [
            "",
            "https://example.com/sub?token=abc",
            "http://127.0.0.1:8000/sub",
        ] {
            validate_subscription_url(valid).unwrap();
        }
        for invalid in [
            "example.com",
            "file:///tmp/sub",
            "https://",
            "https://a b.com",
        ] {
            assert!(validate_subscription_url(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn subscription_settings_support_manual_mode_and_safe_defaults() {
        let settings = Settings {
            sync_interval_hours: 0,
            ..Settings::default()
        };
        settings.validate().unwrap();
        assert_eq!(settings.subscription_name, DEFAULT_SUBSCRIPTION_NAME);

        let legacy: Settings = serde_json::from_str("{}").unwrap();
        assert_eq!(legacy.subscription_name, DEFAULT_SUBSCRIPTION_NAME);
        assert_eq!(legacy.rule_options, RuleOptions::default());

        let invalid = Settings {
            subscription_name: "x".repeat(81),
            ..Settings::default()
        };
        assert!(invalid.validate().is_err());
    }

    #[test]
    fn atomic_write_replaces_contents_with_private_permissions() {
        let (_directory, paths) = crate::test_support::TestDirectory::new("config");
        let path = paths.settings_file();
        atomic_write(&path, b"first").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
        atomic_write(&path, b"second").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
}
