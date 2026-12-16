# duct 需求规格说明书（SPEC）

面向 macOS 单用户的极简 `mihomo` 守护进程与内嵌 Web 管理面板，替代重型 GUI 客户端。

- **形态**：Rust 单二进制（内嵌静态面板），通过 Homebrew 分发并自动携带 `mihomo` 依赖
- **内存目标**：总常驻约 **60–65 MB**（`duct` 约 4–5 MB + `mihomo` 约 55–60 MB，对比 Clash Verge Rev 约 147 MB）

---

## 1. 目标与边界

### 核心目标
- **仅提供本机代理端口**：不开 TUN、不开系统代理，仅暴露本机 `mixed` 端口（默认 `127.0.0.1:7897`，可自定义）。
- **一键安装与托管**：`brew install <owner>/tap/duct` 自动安装 `mihomo`，`brew services start duct` 统一启停。

### 非目标（Non-Goals）
- 不支持 TUN、全局代理、按进程路由（`process_name`）或修改系统代理。
- 不做通用 Clash 配置编辑器，界面仅维护**订阅地址**与**自定义规则（`rules.list`）**。
- 仅限 macOS 本机单用户，不支持多用户、远程访问或跨平台。

---

## 2. 运行架构

由 Homebrew 自动生成并托管用户态 `LaunchAgent`（无 root 权限），`duct` 作为主进程统一守护 `mihomo` 子进程，**不单独启动 `mihomo` 的 brew service**。

| 组件 | 监听地址（默认，均可配） | 职责 |
|---|---|---|
| **duct**（Rust 单二进制） | `127.0.0.1:17891` | 托管面板、管理 API、转发 Clash API、同步订阅生成配置、拉起并守护 `mihomo` |
| **mihomo**（brew 依赖子进程） | `127.0.0.1:7897`（mixed）<br>`127.0.0.1:9097`（Clash API） | 核心流量代理与规则分流 |

**子进程启动命令**：
```bash
<mihomo-bin> -d ~/.config/mihomo -f ~/.config/mihomo/config.yaml
```
> Homebrew Formula 在 `service` 块中通过 `--mihomo-bin #{Formula["mihomo"].opt_bin}/mihomo` 显式传入内核路径，避免 `launchd` 默认 `PATH` 找不到二进制。

---

## 3. 技术栈（极简纯 Rust + 现代原生 Web）

不引入异步运行时与前端构建链，依赖控制在约 90 个 crate 内，Release 体积约 3.5 MB。

### 后端（Rust，同步多线程）
| 模块 | 选型 | 说明 |
|---|---|---|
| 并发与调度 | `std::thread` + `std::sync::mpsc` | 进程守护线程 + 24h 定时同步线程 + HTTP 请求处理 |
| HTTP 服务 | `tiny_http` | 本地轻量同步 HTTP 服务，处理协议边界与中文路径解码 |
| HTTP 客户端 | `ureq`（`rustls`） | 拉取 HTTPS 订阅（支持走本地 mixed 端口回退）及转发 `/api/clash/*` |
| 配置序列化 | `serde` + `serde_json` + `serde_yaml_ng` | 读写配置与处理 Clash YAML |
| 信号处理 | `ctrlc` | 捕获 `SIGINT`/`SIGTERM`，退出前先回收 `mihomo` 子进程 |
| CLI / 日志 | 自实现（标准库） | `std::env::args()` 解析 `--mihomo-bin` / `--config-dir` / `--dev-web`；轻量文件日志 |

### 前端（原生 Web，可扩展主题）
- **载体**：`web/index.html`（简洁主题）、`web/paper.html`（纸面主题）与 `web/cobalt.html`（钴蓝主题）只负责布局、样式与纯视觉效果；共享 `web/app.js` 提供状态与交互，`web/logic.js` 提供可独立测试的规则解析、排序与追加逻辑，`web/theme.js` 负责主题启动和切换。后端 `THEMES` 注册表统一声明主题 ID、名称、描述与文件，新增主题只需增加 HTML 和一项注册。
- **挂载接口**：主题通过 `[data-theme-gallery]`、`[data-subscription-editor]` 与 `[data-rule-editor]` 挂载共享主题画廊、订阅表单和规则编辑器；布局挂载点保持语义稳定，主题视觉通过 `duct:mode` 与 `duct:traffic` 事件及 `body[data-mode]` / `body[data-running]` 获取状态，不反向依赖 `app.js` 内部状态或其他主题的函数。
- **构建**：六个 Web 文件均通过 `include_str!` 编译进二进制；开发期 `--dev-web` 直读磁盘，刷新即可生效。
- **样式**：原生 CSS 与 CSS 变量；简洁主题使用 `color-scheme: light dark` / `light-dark()` 和 macOS 原生字体，纸面主题使用暖纸色、衬线巨字与 Canvas 点阵背景，钴蓝主题使用 Riso 印刷质感、木刻刊头（右侧实时命中电传单）与四张扇形纸卡（流量卡内嵌上下行/连接账本）。无外部字体或前端依赖。
- **脚本**：原生 Vanilla JS + JSDoc 类型标注，`fetch` + `AbortSignal.timeout(5000)`，内置轻量并发测速池（默认并发 4）；`?theme=<id>` 切换主题并写入 `localStorage`。

---

## 4. 目录与数据规范

| 路径 | 权限 | 说明 |
|---|---|---|
| `~/.config/duct/settings.json` | `600` | 订阅地址、订阅名称、端口（`mixed_port` / `admin_port` / `api_port`）、同步间隔（`0` 为手动）、mihomo secret、admin token、路径配置 |
| `~/.config/duct/rules.list` | 默认 | **用户自定义规则**，每行一条 Clash 规则，Web 界面编辑（不硬编码） |
| `~/.config/duct/status.json` | 默认 | 上次同步时间、同步结果/错误信息、节点数 |
| `~/.config/mihomo/config.yaml` | `600` | 动态生成的 mihomo 配置（含节点密码） |
| `~/.config/mihomo/` | 默认 | Geo 数据（`Country.mmdb` / `geoip.dat` / `geosite.dat` / `ASN.mmdb`） |
| `~/Library/Logs/duct/` | 默认 | 运行日志：`duct.log`、`mihomo.log` |

---

## 5. 核心功能需求

### 5.1 进程守护
- 启动时拉起 `mihomo` 子进程；异常退出自动重启（带退避避免死循环）。
- 收到 `SIGINT` / `SIGTERM` 时，先终止并等待回收 `mihomo` 子进程再退出自身。

### 5.2 订阅同步与配置生成
1. **拉取**：使用 `User-Agent: clash-verge/v2.0.0` 请求 Clash YAML；直连失败时自动回退经本地 `mixed_port` 重试。
2. **校验与初始配置**：必须包含 `proxies` 与 `proxy-groups` 列表；接受任意策略组名称，不预置或强制要求业务分组。无订阅时生成空的 `proxies`、`proxy-groups` 与 `rules`，清除旧版本可能遗留的预置分组；`rules.list` 原样保留但不注入，直至订阅同步。
3. **强制覆写**：
   ```yaml
   mode: rule
   mixed-port: <mixed_port>
   allow-lan: false
   log-level: warning
   ipv6: true
   unified-delay: true
   external-controller: 127.0.0.1:<api_port>
   secret: <mihomo_secret>
   tun:
     enable: false
   profile:
     store-selected: true
     store-fake-ip: true
   ```
4. **规则注入**：默认情况下，`rules.list` 非空时整体替换订阅自带 `rules`，为空时沿用订阅规则。勾选「合并订阅规则（自定义优先）」后，自定义规则置于订阅规则之前；「追加中国 IP 直连」与「未命中走订阅默认出口」可独立追加 `GEOIP,CN,DIRECT` 和订阅原 `MATCH` 出口。启用追加选项时，订阅原有的 `MATCH` 会移到末尾，确保规则按优先级执行。
5. **写入与重载**：
   - 临时文件 + `rename` 原子写入（保持 `600` 权限）；内容无变化则跳过重载；同步失败保留旧配置并记录错误。
   - 若 `mihomo` 正在运行，调用 Clash API 热重载；未运行则等待守护线程拉起生效。
6. **触发时机**：定时同步（默认 24h，可选 6h / 12h / 24h；`0` 表示仅手动，修改后无需重启）、启动时超时补同步、面板手动/变更触发。「仅保存」只写入名称、地址和周期，不发起同步；「保存并同步」立即拉取并热重载。

### 5.3 规则管理（`rules.list`）
- **默认沿用订阅**：首次启动只创建空 `rules.list`，不注入任何默认自定义规则。
- **覆盖与合并**：文件为空（或只有空行与注释）时完整保留订阅自带 `rules`；非空时默认整体替换。勾选「合并订阅规则（自定义优先）」后改为自定义规则在前、订阅规则在后；兜底出口取订阅最后的 `MATCH`，订阅没有 `MATCH` 时不能启用「未命中走订阅默认出口」。
- **校验与生效**：面板支持逐条添加/删除、批量追加、全量文本编辑与筛选；单条和批量新增默认追加到末尾。保存时忽略空行与 `#` 注释，校验每行至少包含 `类型,值` 两段，通过后保存并立即同步重载。清空全量文本后恢复订阅规则。
- **顺序调整**：表格拖拽手柄可拖拽排序，聚焦手柄后也可用上下方向键移动；筛选时暂停排序，移动成功后立即保存并热重载。

### 5.4 内嵌 Web 面板
- **状态栏**：`mihomo` 运行状态（已连接 / 未运行）、实时上下行速率（轮询 `/connections` 计算差值）、规则 / 直连模式切换（`PATCH /configs`；仅影响运行状态，同步或重启后恢复生成配置的 `rule` 模式）。
- **策略组卡片**：名称与候选节点完全来自订阅返回的 `proxy-groups`，不补充预置分组；`Selector` 稳定排在其他类型之前，其余保持订阅顺序。
  - 折叠/展开状态持久化到 `localStorage`；支持全部展开/收起、节点搜索，每组直接展示全部匹配节点。
  - 延迟徽章：`< 200ms` 绿、`< 500ms` 黄、其余及超时红。
  - 组内测速与全部测速（`gstatic 204`，超时 5s，并发 4）。
  - `Selector` 支持手动切换；`URLTest` 支持点击固定节点（`fixed`），展示「已固定」及「恢复自动」按钮（`DELETE` 解除固定）。
- **订阅卡片**：编辑订阅名称（最长 80 字，空名称回退为「未命名订阅」）和地址，选择手动 / 6h / 12h / 24h 更新周期，并配置规则合并与兜底选项；「仅保存」不触发网络同步，「保存并同步」「立即同步」立即执行，显示上次同步时间、节点数与结果。
- **规则卡片**：共享规则表格支持筛选、逐条增删、批量追加、全量编辑、拖拽与键盘排序，显示有效规则条数；表格限高并在框内滚动，表头吸顶。规则类型与目标策略使用主题下拉，目标策略候选来自当前策略组与节点，并保留 `DIRECT`、`REJECT`、`REJECT-DROP`。「查看生效规则」弹窗通过 `/api/clash/rules` 只读展示运行中 mihomo 当前加载的规则与顺序。
- **本机工具**：概览与设置页均可立即同步，设置页可复制 mixed 端口代理环境变量命令。
- **主题页**：独立「主题」tab 以卡片与内联 SVG 预览图展示各主题，点击切换并写入 `localStorage`。

---

## 6. HTTP API 与安全

所有端口仅绑定 `127.0.0.1`。除 `GET /` 外，其余接口均校验请求头 `X-Admin-Token`（由后端在渲染 HTML 时动态注入）；`mihomo` secret 仅存于后端，前端通过 `/api/clash/*` 代理访问。

| Method | Path | 说明 |
|---|---|---|
| `GET` | `/`、`/?theme=classic`、`/?theme=paper` | 返回指定主题的内嵌面板 HTML（注入 admin token 与共享脚本） |
| `GET` | `/api/status` | 运行状态、PID、端口配置、上次同步状态 |
| `GET` / `PUT` | `/api/subscription` | 读取/保存订阅名称、地址、同步周期与规则选项；PUT 的 `sync` 默认为 `true`，传 `false` 时仅保存不同步 |
| `POST` | `/api/sync` | 立即触发订阅同步 |
| `GET` / `PUT` | `/api/rules` | 读取/校验并保存 `rules.list`（保存后触发同步） |
| `ANY` | `/api/clash/*` | 转发至本地 `mihomo` Clash API（自动注入 secret），覆盖 `/rules`、`/proxies`、`/connections`、`/proxies/{name}`、`/proxies/{name}/delay` 等 |

---

## 7. CI/CD 与 Homebrew 发布

使用双仓库模式：`JasonG98/Duct`（源码）+ `JasonG98/homebrew-tap`（存放 `Formula/duct.rb`）。

1. **CI（Push / PR 触发）**：执行 `cargo fmt --check`、`cargo clippy -- -D warnings`、`cargo test`。
2. **CD（推送 `v*` tag 触发）**：
   - 在 `macos-14` runner 编译 `aarch64-apple-darwin` 与 `x86_64-apple-darwin` Release 二进制。
   - 打包 `.tar.gz`、计算 `sha256` 并创建 GitHub Release。
   - 通过源码仓库的 `HOMEBREW_TAP_TOKEN`（对 tap 仓库有 Contents 读写权限的 PAT）自动更新 `JasonG98/homebrew-tap` 的 `Formula/duct.rb` 中的版本号、URL 与 `sha256` 并推送。

**Formula 核心片段**：
```ruby
class Duct < Formula
  depends_on "mihomo"

  service do
    run [opt_bin/"duct", "--mihomo-bin", Formula["mihomo"].opt_bin/"mihomo"]
    keep_alive true
    log_path var/"log/duct.log"
    error_log_path var/"log/duct.log"
  end
end
```

---

## 8. 后续优化（Roadmap）

- `settings.json` 增加可选 `rules_path`，支持将 `rules.list` 指向本地 Git 仓库纳入版本管理。
- `URLTest` 策略组的候选节点、测速间隔与 `tolerance` 调优。
- 测速并发数与超时时间支持在配置中自定义。
- 长期稳定运行后彻底卸载 Clash Verge Rev 及清理其 root 服务。
