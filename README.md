# assay

活体 macOS 好软件发现站——用自动化安装包 X-Ray 与沙盒实测替你验货，5 秒选出同类最轻、最干净、最好用的工具，一键拿走。

在线站：[assay.flowsrun.com](https://assay.flowsrun.com)

## 测什么
- **体格与血统**：真实磁盘体积、文件数、架构（`arm64` / `universal` / `x86_64`）、原生（Swift/AppKit/Rust）还是 Electron / Chromium / Qt 套壳。
- **遥测透视**：静态扫描包内嵌入的分析与追踪 SDK（Sentry / PostHog / Amplitude / Mixpanel 等，与 Sparkle/Squirrel 自动更新器严格区分），VM 模式下追加静置外联域名审计。
- **运行税（VM 隔离）**：冷启动耗时、静置物理内存 `phys_footprint`、后台唤醒。
- **能力矩阵与帕累托前沿**：每个品类 1–2 个决定胜负的专属硬指标 + 客观能力清单（有/无），不打主观星级。

## 怎么用

```bash
bun install

# 对本机任意 .app 做只读 X-Ray 透视
bun run assay inspect "/Applications/Screen Studio.app"

# 校验品类与软件 YAML 清单
bun run assay validate

# 对当前品类已安装软件执行只读静态实测
bun run assay run screen-capture --local-static

# 生成静态榜单页（可直接部署到 Cloudflare Pages）
bun run assay build-site
```

## 边界
- 本机模式（`--local-static`）完全只读，不启动也不影响宿主机正在运行的软件。
- 实测结果全部保留原始 JSON（`results/`），未实测项标为 `null`，不编造数据。
- 完整运行态测试（`--vm`）仅在用完即毁的 Tart macOS 快照虚拟机内执行。
