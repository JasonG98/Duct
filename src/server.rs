use std::io::Read;
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use serde::Deserialize;
use tiny_http::{Header, Method, Request, Response, ResponseBox, Server, StatusCode};

use crate::app::Application;
use crate::config::{effective_rule_count, RuleOptions};

struct ThemeDefinition {
    id: &'static str,
    label: &'static str,
    description: &'static str,
    embedded: &'static str,
    path: &'static str,
}

const THEMES: &[ThemeDefinition] = &[
    ThemeDefinition {
        id: "classic",
        label: "简洁",
        description: "原生圆角面板，支持浅色与深色自适应，信息一目了然。",
        embedded: include_str!("../web/index.html"),
        path: "web/index.html",
    },
    ThemeDefinition {
        id: "paper",
        label: "纸面",
        description: "暖纸底色与衬线巨字，像素云朵和点阵地球缓缓流动。",
        embedded: include_str!("../web/paper.html"),
        path: "web/paper.html",
    },
    ThemeDefinition {
        id: "cobalt",
        label: "钴蓝",
        description: "Riso 孔版印刷颗粒，木刻刊头与四张扇形实时纸卡。",
        embedded: include_str!("../web/cobalt.html"),
        path: "web/cobalt.html",
    },
];
const APP_SCRIPT: &str = include_str!("../web/app.js");
const LOGIC_SCRIPT: &str = include_str!("../web/logic.js");
const THEME_BOOTSTRAP: &str = include_str!("../web/theme.js");
const MAX_ADMIN_BODY: u64 = 1024 * 1024;
const MAX_CLASH_BODY: u64 = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct SubscriptionInput {
    url: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    sync_interval_hours: Option<u64>,
    #[serde(default)]
    sync: Option<bool>,
    #[serde(default)]
    rule_options: Option<RuleOptions>,
}

#[derive(Deserialize)]
struct RulesInput {
    rules: String,
}

pub fn spawn_server(
    server: Server,
    application: Arc<Application>,
    dev_web: bool,
) -> JoinHandle<()> {
    thread::spawn(move || {
        while !crate::SHUTDOWN.load(std::sync::atomic::Ordering::Acquire) {
            match server.recv_timeout(Duration::from_millis(250)) {
                Ok(Some(request)) => {
                    let application = Arc::clone(&application);
                    thread::spawn(move || {
                        let mut request = request;
                        let response = route(&mut request, &application, dev_web);
                        if let Err(error) = request.respond(response) {
                            application.log(&format!("HTTP 响应失败：{error}"));
                        }
                    });
                }
                Ok(None) => {}
                Err(error) => application.log(&format!("HTTP 接收失败：{error}")),
            }
        }
    })
}

fn route(request: &mut Request, application: &Application, dev_web: bool) -> ResponseBox {
    if request
        .remote_addr()
        .is_some_and(|address| !address.ip().is_loopback())
        || !local_host(request)
    {
        return json_response(403, serde_json::json!({"error": "仅允许本机访问"}));
    }
    if request.method() == &Method::Get {
        if let Some(theme) = theme_for_url(request.url()) {
            return match render_index(application, dev_web, theme) {
                Ok(html) => response(200, html, "text/html; charset=utf-8"),
                Err(error) => json_response(500, serde_json::json!({"error": error})),
            };
        }
    }
    if !authorized(request, &application.settings.read().unwrap().admin_token) {
        return json_response(
            401,
            serde_json::json!({"error": "无效或缺失 X-Admin-Token"}),
        );
    }

    match (request.method(), request.url()) {
        (&Method::Get, "/api/status") => json_response(200, application.status_json()),
        (&Method::Get, "/api/subscription") => {
            let settings = application.settings();
            json_response(
                200,
                serde_json::json!({
                    "url": settings.subscription_url,
                    "name": settings.subscription_name,
                    "sync_interval_hours": settings.sync_interval_hours,
                    "rule_options": settings.rule_options,
                }),
            )
        }
        (&Method::Put, "/api/subscription") => {
            match read_json::<SubscriptionInput>(request, MAX_ADMIN_BODY) {
                Ok(input) => {
                    let current = application.settings();
                    let name = input.name.unwrap_or(current.subscription_name);
                    let interval = input
                        .sync_interval_hours
                        .unwrap_or(current.sync_interval_hours);
                    let sync = input.sync.unwrap_or(true);
                    let rule_options = input.rule_options.unwrap_or(current.rule_options);
                    match application.save_subscription(&input.url, &name, interval, rule_options) {
                        Ok(()) if sync => sync_after_save(application, "subscription_url"),
                        Ok(()) => json_response(
                            200,
                            serde_json::json!({"ok": true, "saved": "subscription_url", "sync": null}),
                        ),
                        Err(error) => json_response(400, serde_json::json!({"error": error})),
                    }
                }
                Err(response) => response,
            }
        }
        (&Method::Post, "/api/sync") => match application.sync() {
            Ok(sync) => json_response(200, serde_json::json!({"ok": true, "sync": sync})),
            Err(error) => json_response(502, serde_json::json!({"ok": false, "error": error})),
        },
        (&Method::Get, "/api/rules") => match application.read_rules() {
            Ok(rules) => json_response(
                200,
                serde_json::json!({
                    "rules": rules,
                    "count": effective_rule_count(&rules),
                }),
            ),
            Err(error) => json_response(500, serde_json::json!({"error": error})),
        },
        (&Method::Put, "/api/rules") => match read_json::<RulesInput>(request, MAX_ADMIN_BODY) {
            Ok(input) => match application.save_rules(&input.rules) {
                Ok(_) => sync_after_save(application, "rules"),
                Err(error) => json_response(400, serde_json::json!({"error": error})),
            },
            Err(response) => response,
        },
        (_, url) if url.starts_with("/api/clash/") => proxy_clash(request, application),
        _ => json_response(404, serde_json::json!({"error": "接口不存在"})),
    }
}

fn sync_after_save(application: &Application, saved: &str) -> ResponseBox {
    if application.subscription_url().is_empty() {
        return json_response(
            200,
            serde_json::json!({"ok": true, "saved": saved, "sync": null}),
        );
    }
    match application.sync() {
        Ok(sync) => json_response(
            200,
            serde_json::json!({"ok": true, "saved": saved, "sync": sync}),
        ),
        Err(error) => json_response(
            502,
            serde_json::json!({
                "ok": false,
                "saved": saved,
                "error": format!("内容已保存，但{error}"),
                "sync": application.sync_status(),
            }),
        ),
    }
}

fn read_json<T: for<'de> Deserialize<'de>>(
    request: &mut Request,
    maximum_size: u64,
) -> Result<T, ResponseBox> {
    let body = read_body(request, maximum_size)?;
    serde_json::from_slice(&body).map_err(|error| {
        json_response(
            400,
            serde_json::json!({"error": format!("JSON 请求格式错误：{error}")}),
        )
    })
}

fn read_body(request: &mut Request, maximum_size: u64) -> Result<Vec<u8>, ResponseBox> {
    if request
        .body_length()
        .is_some_and(|length| length as u64 > maximum_size)
    {
        return Err(json_response(
            413,
            serde_json::json!({"error": "请求体过大"}),
        ));
    }
    let mut body = Vec::new();
    if let Err(error) = request
        .as_reader()
        .take(maximum_size + 1)
        .read_to_end(&mut body)
    {
        return Err(json_response(
            400,
            serde_json::json!({"error": format!("读取请求体失败：{error}")}),
        ));
    }
    if body.len() as u64 > maximum_size {
        return Err(json_response(
            413,
            serde_json::json!({"error": "请求体过大"}),
        ));
    }
    Ok(body)
}

fn proxy_clash(request: &mut Request, application: &Application) -> ResponseBox {
    let suffix = request.url()["/api/clash/".len()..].to_string();
    if suffix.is_empty() {
        return json_response(404, serde_json::json!({"error": "缺少 Clash API 路径"}));
    }
    let body = match read_body(request, MAX_CLASH_BODY) {
        Ok(body) => body,
        Err(response) => return response,
    };
    let (url, authorization) = {
        let settings = application.settings.read().unwrap();
        (
            settings.clash_api_url(&suffix),
            settings.clash_authorization(),
        )
    };
    let mut upstream = ureq::http::Request::builder()
        .method(request.method().as_str())
        .uri(url.as_str())
        .header("Authorization", authorization);
    for name in ["Accept", "Content-Type"] {
        if let Some(value) = request_header(request, name) {
            upstream = upstream.header(name, value);
        }
    }
    let upstream = match upstream.body(body) {
        Ok(request) => request,
        Err(error) => {
            return json_response(
                400,
                serde_json::json!({"error": format!("Clash 请求无效：{error}")}),
            );
        }
    };
    match application.clash_agent.run(upstream) {
        Ok(upstream_response) => {
            let (parts, body) = upstream_response.into_parts();
            let length = parts
                .headers
                .get(ureq::http::header::CONTENT_LENGTH)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<usize>().ok());
            let mut headers = Vec::new();
            let content_type = parts
                .headers
                .get(ureq::http::header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| Header::from_bytes("Content-Type", value).ok());
            headers.extend(content_type);
            headers.extend(security_headers());
            Response::new(
                StatusCode(parts.status.as_u16()),
                headers,
                Box::new(body.into_reader()),
                length,
                None,
            )
        }
        Err(error) => json_response(
            502,
            serde_json::json!({"error": format!("Clash API 不可用：{error}")}),
        ),
    }
}

fn authorized(request: &Request, expected: &str) -> bool {
    let Some(actual) = request_header(request, "X-Admin-Token") else {
        return false;
    };
    let expected = expected.as_bytes();
    let actual = actual.as_bytes();
    expected.len() == actual.len()
        && expected
            .iter()
            .zip(actual)
            .fold(0_u8, |difference, (left, right)| {
                difference | (left ^ right)
            })
            == 0
}

fn local_host(request: &Request) -> bool {
    let Some(host) = request_header(request, "Host") else {
        return true;
    };
    let Ok(authority) = host.parse::<ureq::http::uri::Authority>() else {
        return false;
    };
    matches!(authority.host(), "127.0.0.1" | "localhost" | "[::1]")
}

fn request_header<'a>(request: &'a Request, name: &'static str) -> Option<&'a str> {
    request
        .headers()
        .iter()
        .find(|header| header.field.equiv(name))
        .map(|header| header.value.as_str())
}

fn theme_for_url(url: &str) -> Option<&'static ThemeDefinition> {
    if url == "/" {
        return THEMES.first();
    }
    let theme_id = url.strip_prefix("/?theme=")?;
    THEMES.iter().find(|theme| theme.id == theme_id)
}

fn render_index(
    application: &Application,
    dev_web: bool,
    theme: &ThemeDefinition,
) -> Result<String, String> {
    let load = |path: &str, embedded: &str| {
        if dev_web {
            std::fs::read_to_string(path).map_err(|error| format!("无法读取 {path}：{error}"))
        } else {
            Ok(embedded.to_string())
        }
    };
    let html = load(theme.path, theme.embedded)?;
    let script = format!(
        "{}\n{}",
        load("web/logic.js", LOGIC_SCRIPT)?,
        load("web/app.js", APP_SCRIPT)?
    );
    let bootstrap = load("web/theme.js", THEME_BOOTSTRAP)?;
    let theme_config = serde_json::json!({
        "current": theme.id,
        "themes": THEMES.iter().map(|theme| serde_json::json!({
            "id": theme.id,
            "label": theme.label,
            "description": theme.description,
        })).collect::<Vec<_>>(),
    })
    .to_string();
    Ok(html
        .replace("__THEME_BOOTSTRAP__", &bootstrap)
        .replace("__APP_SCRIPT__", &script)
        .replace("__THEME_CONFIG__", &theme_config)
        .replace(
            "__ADMIN_TOKEN__",
            &application.settings.read().unwrap().admin_token,
        ))
}

fn json_response(status: u16, value: serde_json::Value) -> ResponseBox {
    response(status, value.to_string(), "application/json; charset=utf-8")
}

fn response(status: u16, body: String, content_type: &str) -> ResponseBox {
    let mut response = Response::from_string(body)
        .with_status_code(StatusCode(status))
        .with_header(Header::from_bytes("Content-Type", content_type).unwrap());
    for header in security_headers() {
        response = response.with_header(header);
    }
    response.boxed()
}

fn security_headers() -> Vec<Header> {
    [
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
        ("Referrer-Policy", "no-referrer"),
        ("X-Frame-Options", "DENY"),
        (
            "Content-Security-Policy",
            "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        ),
    ]
    .into_iter()
    .map(|(name, value)| Header::from_bytes(name, value).unwrap())
    .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tiny_http::{Response, TestRequest};

    use super::*;
    use crate::config::Settings;
    use crate::test_support::{server_port, TestDirectory};

    const ADMIN_TOKEN: &str = "test-admin-token-that-is-long-enough";
    const MIHOMO_SECRET: &str = "test-mihomo-secret-that-is-long-enough";

    fn application() -> (TestDirectory, Arc<Application>) {
        let (directory, paths) = TestDirectory::new("server");
        fs::write(paths.rules_file(), "MATCH,DIRECT\n").unwrap();
        let settings = Settings {
            admin_token: ADMIN_TOKEN.to_string(),
            mihomo_secret: MIHOMO_SECRET.to_string(),
            ..Settings::default()
        };
        (directory, Arc::new(Application::new(paths, settings)))
    }

    fn token_header() -> Header {
        Header::from_bytes("X-Admin-Token", ADMIN_TOKEN).unwrap()
    }

    fn response_body(response: ResponseBox) -> String {
        let mut body = String::new();
        response.into_reader().read_to_string(&mut body).unwrap();
        body
    }

    #[test]
    fn every_api_requires_the_admin_token() {
        let (_directory, application) = application();
        let mut request = TestRequest::new().with_path("/api/status").into();
        let response = route(&mut request, &application, false);
        assert_eq!(response.status_code(), StatusCode(401));

        let mut request = TestRequest::new()
            .with_path("/api/status")
            .with_header(token_header())
            .into();
        let response = route(&mut request, &application, false);
        assert_eq!(response.status_code(), StatusCode(200));
        let body = response_body(response);
        assert!(!body.contains("test-admin-token"));
        assert!(!body.contains("test-mihomo-secret"));
    }

    #[test]
    fn every_theme_injects_token_and_shared_scripts_without_leaking_placeholders() {
        let (_directory, application) = application();
        for (path, theme_id, marker) in [
            ("/", "classic", "mountThemeGallery"),
            ("/?theme=classic", "classic", "mountThemeGallery"),
            ("/?theme=paper", "paper", "data-theme=\"paper\""),
            ("/?theme=cobalt", "cobalt", "paper-sheet sheet-4"),
        ] {
            let mut request = TestRequest::new().with_path(path).into();
            let response = route(&mut request, &application, false);
            assert_eq!(response.status_code(), StatusCode(200), "{path}");
            let body = response_body(response);
            assert!(body.contains(ADMIN_TOKEN), "{path}");
            assert!(
                body.contains(&format!("\"current\":\"{theme_id}\"")),
                "{path}"
            );
            assert!(body.contains("\"label\":\"简洁\""), "{path}");
            assert!(body.contains("\"description\":"), "{path}");
            assert!(body.contains(marker), "{path}");
            assert!(body.contains("const ADMIN_TOKEN"), "{path}");
            assert!(body.contains("selectorFirst"), "{path}");
            assert!(body.contains("data-subscription-editor"), "{path}");
            for placeholder in [
                "__ADMIN_TOKEN__",
                "__APP_SCRIPT__",
                "__THEME_BOOTSTRAP__",
                "__THEME_CONFIG__",
            ] {
                assert!(!body.contains(placeholder), "{path} leaked {placeholder}");
            }
        }
    }

    #[test]
    fn subscription_can_be_saved_without_syncing() {
        let (_directory, application) = application();
        let body = Box::leak(
            serde_json::to_string(&serde_json::json!({
                "url": "",
                "name": "测试订阅",
                "sync_interval_hours": 0,
                "sync": false,
                "rule_options": {
                    "merge_subscription_rules": true,
                    "direct_cn_ip": true,
                    "use_subscription_fallback": false,
                },
            }))
            .unwrap()
            .into_boxed_str(),
        );
        let mut request = TestRequest::new()
            .with_method(Method::Put)
            .with_path("/api/subscription")
            .with_header(token_header())
            .with_body(body)
            .into();
        let response = route(&mut request, &application, false);
        assert_eq!(response.status_code(), StatusCode(200));
        assert!(response_body(response).contains("\"sync\":null"));
        let settings = application.settings();
        assert_eq!(settings.subscription_name, "测试订阅");
        assert_eq!(settings.sync_interval_hours, 0);
        assert!(settings.rule_options.merge_subscription_rules);
        assert!(settings.rule_options.direct_cn_ip);
        assert!(!settings.rule_options.use_subscription_fallback);
        assert_eq!(application.sync_status().last_sync_at, None);
    }

    #[test]
    fn rules_are_normalized_before_persistence() {
        let (_directory, application) = application();
        let original = application.read_rules().unwrap();
        let invalid = Box::leak(
            serde_json::to_string(&serde_json::json!({"rules": "GEOIP\n"}))
                .unwrap()
                .into_boxed_str(),
        );
        let mut request = TestRequest::new()
            .with_method(Method::Put)
            .with_path("/api/rules")
            .with_header(token_header())
            .with_body(invalid)
            .into();
        assert_eq!(
            route(&mut request, &application, false).status_code(),
            StatusCode(400)
        );
        assert_eq!(application.read_rules().unwrap(), original);

        let body = Box::leak(
            serde_json::to_string(&serde_json::json!({"rules": "# c\nMATCH,DIRECT\n"}))
                .unwrap()
                .into_boxed_str(),
        );
        let mut request = TestRequest::new()
            .with_method(Method::Put)
            .with_path("/api/rules")
            .with_header(token_header())
            .with_body(body)
            .into();
        let response = route(&mut request, &application, false);
        assert_eq!(response.status_code(), StatusCode(200));
        assert_eq!(application.read_rules().unwrap(), "MATCH,DIRECT\n");
    }

    #[test]
    fn clash_proxy_preserves_encoded_paths_and_injects_secret() {
        let (_directory, application) = application();
        let upstream = Server::http("127.0.0.1:0").unwrap();
        let port = server_port(&upstream);
        application.settings.write().unwrap().api_port = port;
        let receiver =
            thread::spawn(move || {
                let mut request = upstream.recv().unwrap();
                assert_eq!(request.method(), &Method::Put);
                assert_eq!(request.url(), "/proxies/AI%E4%B8%93%E7%94%A8?force=true");
                assert_eq!(
                    request_header(&request, "Authorization"),
                    Some("Bearer test-mihomo-secret-that-is-long-enough")
                );
                let mut body = String::new();
                request.as_reader().read_to_string(&mut body).unwrap();
                assert_eq!(body, "{\"name\":\"香港 01\"}");
                request
                    .respond(Response::from_string("{\"ok\":true}").with_header(
                        Header::from_bytes("Content-Type", "application/json").unwrap(),
                    ))
                    .unwrap();
            });

        let mut request = TestRequest::new()
            .with_method(Method::Put)
            .with_path("/api/clash/proxies/AI%E4%B8%93%E7%94%A8?force=true")
            .with_header(token_header())
            .with_body("{\"name\":\"香港 01\"}")
            .into();
        let response = route(&mut request, &application, false);
        let status = response.status_code();
        let body = response_body(response);
        assert_eq!(status, StatusCode(200), "{body}");
        assert_eq!(body, "{\"ok\":true}");
        receiver.join().unwrap();
    }

    #[test]
    fn oversized_bodies_are_rejected_before_reading() {
        let (_directory, application) = application();
        let oversized = "x".repeat(MAX_ADMIN_BODY as usize + 1);
        let body = Box::leak(
            serde_json::to_string(&serde_json::json!({"rules": oversized}))
                .unwrap()
                .into_boxed_str(),
        );
        let mut request = TestRequest::new()
            .with_method(Method::Put)
            .with_path("/api/rules")
            .with_header(token_header())
            .with_body(body)
            .into();
        let response = route(&mut request, &application, false);
        assert_eq!(response.status_code(), StatusCode(413));
    }

    #[test]
    fn remote_clients_and_rebinding_hosts_are_rejected() {
        let (_directory, application) = application();
        for host in ["127.0.0.1:17891", "localhost:17891", "[::1]:17891"] {
            let mut request = TestRequest::new()
                .with_path("/api/status")
                .with_header(Header::from_bytes("Host", host).unwrap())
                .into();
            assert_eq!(
                route(&mut request, &application, false).status_code(),
                StatusCode(401),
                "{host}"
            );
        }
        let mut request = TestRequest::new()
            .with_header(Header::from_bytes("Host", "attacker.example").unwrap())
            .into();
        assert_eq!(
            route(&mut request, &application, false).status_code(),
            StatusCode(403)
        );
        let mut request = TestRequest::new()
            .with_remote_addr("192.0.2.1:1234".parse().unwrap())
            .into();
        assert_eq!(
            route(&mut request, &application, false).status_code(),
            StatusCode(403)
        );
    }
}
