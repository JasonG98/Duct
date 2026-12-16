# duct

macOS 上的极简 `mihomo` 本机代理控制台：约 2 MB 的 Rust 单二进制守护内核，内嵌三套风格鲜明的 Web 面板。仅提供本机 mixed 端口，不开 TUN、不修改系统代理。

![钴蓝主题概览：木刻刊头、实时命中电传单与四张扇形纸卡](docs/images/theme-cobalt.webp)

## 为什么选择 duct

- **轻量常驻**：Rust 单二进制内嵌全部页面与脚本，无 Electron、无前端构建链、无外部字体依赖；通过 Homebrew 自动携带 `mihomo`，由 `brew services` 统一启停。
- **边界清晰**：所有端口只监听 `127.0.0.1`，管理 API 使用独立 token，Clash secret 不进入前端，适合不想要系统级代理和重型 GUI 的单用户 Mac。
- **稳定省心**：内核异常退出按指数退避自动重启，退出时回收子进程；订阅直连失败自动经本地 mixed 端口重试，配置原子写入并热重载，失败时保留旧配置。
- **规则可控**：自定义 `rules.list` 支持逐条增删、批量追加、全量编辑、筛选、拖拽与键盘排序，可叠加订阅规则合并与订阅兜底出口。

## 三套主题，随心情切换

在面板「主题」页点击卡片即可切换，选择会记住在浏览器中。三套主题共用同一套交互逻辑与真实采样数据，只用原生 HTML、CSS 与 Canvas 实现：

- **钴蓝**：Riso 孔版印刷颗粒质感（见上方首图）。木刻巨字刊头可点击切换规则 / 直连模式，别针固定的电传单滚动显示实时命中，四张扇形纸卡汇总当前路由、流量账本、路由拓扑与订阅覆写。
- **纸面**：暖纸底色配克莱因蓝点缀，Canvas 绘制的像素云朵与点阵地球在衬线巨字后缓缓流动；右侧路由索引直接列出各策略组当前出口与延迟。

  ![纸面主题：暖纸底色、像素云朵与点阵地球](docs/images/theme-paper.webp)

- **简洁**：macOS 原生字体与圆角卡片，自动跟随系统浅色 / 深色外观，速率、连接数、订阅同步与当前出口一目了然。

  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/theme-classic-dark.webp">
    <img src="docs/images/theme-classic.webp" alt="简洁主题：自动适配浅色与深色的原生面板">
  </picture>

## 核心功能

### 订阅与规则

- 自定义订阅名称与手动 / 6h / 12h / 24h 更新周期；「仅保存」只写入设置，「保存并同步」立即拉取并热重载，修改周期无需重启。
- 策略组完全来自订阅，不预置业务分组；无订阅时自定义规则只保存在 `rules.list`，不注入空配置。
- 默认沿用订阅规则，也可组合「合并订阅规则（自定义优先）」与「未命中走订阅默认出口」。
- 「查看生效规则」只读展示运行中 `mihomo` 当前加载的规则与顺序。

![订阅设置与自定义规则表格](docs/images/rules.webp)

### 节点与策略组

- 实时上下行速率与活动连接数，支持规则 / 直连模式一键切换。
- 手动选择策略组稳定置前，支持全部展开、节点搜索、组内测速与全部测速（默认并发 4、超时 5 秒）。
- 延迟徽章按 `< 200ms`、`< 500ms`、其余及超时三档着色；`Selector` 点击切换，`URLTest` 支持固定节点与恢复自动。

![策略路由与节点延迟](docs/images/proxies.webp)

## 安装与上手

```bash
brew install JasonG98/tap/duct
brew services start duct
```

Homebrew 会自动安装 `mihomo` 并注册用户态 LaunchAgent，无需单独启动 mihomo 服务。

1. 打开面板 http://127.0.0.1:17891。
2. 进入「订阅与规则」，填写 Clash YAML 订阅地址（需包含 `proxies` 与 `proxy-groups`），点击「保存并同步」。
3. 在「策略路由」选择节点，并将本机应用代理指向 `127.0.0.1:7897`（设置页可一键复制代理环境变量命令）。

**使用边界与数据位置**：

- 仅限 Apple Silicon（M 系列）与 macOS 26+ 的本机单用户：不支持 Intel、TUN、修改系统代理、按进程路由、多用户或远程访问。完整设计见 [SPEC.md](SPEC.md)。
- 设置与自定义规则位于 `~/.config/duct/`，生成的内核配置与 Geo 数据位于 `~/.config/mihomo/`，运行日志位于 `~/Library/Logs/duct/`。
- GeoX 数据缺省使用 mihomo 官方示例的 jsDelivr 镜像，首次下载需要等待片刻；订阅中的自定义 `geox-url` 会被保留。

## 开发

```bash
cargo run -- --mihomo-bin /opt/homebrew/bin/mihomo --dev-web
# 打开 http://127.0.0.1:17891
```

- `--mihomo-bin PATH`：mihomo 二进制路径，默认从 `PATH` 查找
- `--config-dir DIR`：配置根目录，默认 `~/.config`，其下使用 `duct/` 与 `mihomo/`
- `--dev-web`：从磁盘读取 `web/` 下的六个页面与脚本文件，修改后刷新即可；正式运行使用 `include_str!` 内嵌资源

后端基于 `tiny_http` + `ureq`（rustls）+ `serde`，不引入异步运行时；前端为原生 Vanilla JS + JSDoc，主题在 `src/server.rs` 的 `THEMES` 注册表中声明，新增主题只需增加 HTML 和一项注册。

## 检查

```bash
node web/logic.test.js
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
cargo build --release
```

测试覆盖配置覆写、规则校验、文件权限、接口鉴权、Clash 转发、订阅代理回退和热重载重试，不需要外部网络。

## 发布

1. 首次发布前，在 `JasonG98/Duct` 的 **Settings → Secrets and variables → Actions** 添加 `HOMEBREW_TAP_TOKEN`（对 `JasonG98/homebrew-tap` 具有 Contents 读写权限的 Personal Access Token）。
2. 推送 `v*` 标签触发自动发布（标签去掉 `v` 后必须与 `Cargo.toml` 的 `version` 一致，否则编译前直接失败）：

   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

   GitHub Actions 会编译 Apple Silicon（`aarch64-apple-darwin`）二进制并上传到 GitHub Release，随后自动更新 `JasonG98/homebrew-tap` 中的 `Formula/duct.rb`（版本、下载地址与 SHA-256）。
