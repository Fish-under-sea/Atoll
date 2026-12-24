<div align="center">

<p>
  <a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-zh-zh-dark-v306.png"><img src="assets/readme/key-zh-zh-light-v306.png" alt="中文" height="40"></picture></a>
  <a href="README.en.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-en-zh-dark-v306.png"><img src="assets/readme/key-en-zh-light-v306.png" alt="English" height="40"></picture></a>
  <a href="#get-started"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-start-zh-dark-v306.png"><img src="assets/readme/key-start-zh-light-v306.png" alt="入门指南" height="40"></picture></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/hero-zh-dark-v306.png">
  <img src="assets/readme/hero-zh-light-v306.png" alt="Atoll：桌面环礁与模型插件工作台" width="1448">
</picture>

<p>
  <a href="https://github.com/Fish-under-sea/Atoll/releases/tag/v3.0.6"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-version-zh-dark-v306.png"><img src="assets/readme/stat-version-zh-light-v306.png" alt="VERSION：当前版本 3.0.6" width="23%"></picture></a>
  <a href="#features"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-desktop-zh-dark-v306.png"><img src="assets/readme/stat-desktop-zh-light-v306.png" alt="DESKTOP：桌面岛与工作台" width="23%"></picture></a>
  <a href="#workspace"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-mail-zh-dark-v306.png"><img src="assets/readme/stat-mail-zh-light-v306.png" alt="WORKSPACE：邮件与模型工作区" width="23%"></picture></a>
  <a href="https://github.com/Fish-under-sea/Atoll-Plugins"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/stat-channels-zh-dark-v306.png"><img src="assets/readme/stat-channels-zh-light-v306.png" alt="PLUGINS：三个官方插件" width="23%"></picture></a>
</p>

<p><img src="https://img.shields.io/badge/Windows-10%2F11%20x64-8fd6a0?style=flat-square&amp;logo=windows&amp;logoColor=white&amp;labelColor=5a544a" alt="Windows x64"> <img src="https://img.shields.io/badge/Rust-Tauri-8fd6a0?style=flat-square&amp;logo=rust&amp;logoColor=white&amp;labelColor=5a544a" alt="Rust Tauri"> <img src="https://img.shields.io/badge/Node.js-24.14%2B-8fd6a0?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white&amp;labelColor=5a544a" alt="Node.js"> <img src="https://img.shields.io/badge/License-MIT-8fd6a0?style=flat-square&amp;labelColor=5a544a" alt="MIT License"> <img src="https://img.shields.io/badge/Official%20Plugins-3-ffd84a?style=flat-square&amp;labelColor=5a544a" alt="Three official plugins"></p>
<p><strong>Everything is a Plugin · 一切皆插件</strong><br>一个安静的桌面环礁宿主，把会话、模型和工具收进同一个工作台。</p>

<p>
  <a href="#get-started"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-download-zh-dark-v306.png"><img src="assets/readme/key-download-zh-light-v306.png" alt="下载 / Releases" height="40"></picture></a>
  <a href="docs/releases/release-3.0.6.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-release-zh-dark-v306.png"><img src="assets/readme/key-release-zh-light-v306.png" alt="更新记录" height="40"></picture></a>
  <a href="https://github.com/Fish-under-sea/Atoll/issues"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/key-issues-zh-dark-v306.png"><img src="assets/readme/key-issues-zh-light-v306.png" alt="反馈 / Issues" height="40"></picture></a>
</p>

</div>

<h2 id="intro"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-intro-dark-v3.png"><img src="assets/readme/section-intro-light-v3.png" alt="INTRO · 简介" width="100%"></picture></h2>

<table>
<tr>
<td>
<p>Atoll（环礁）是 Windows 桌面上的会话与模型工作台。它负责窗口、桌面岛、运行时生命周期、插件页面和本地数据边界；具体业务以插件形式装载，让宿主保持清晰、可替换、可恢复。</p>
<p>桌面岛负责展示会话与审批状态，工作台承载邮件和插件页面。通知、代理、模型网关与模型渠道由独立插件按需提供；安装、启停和卸载都由宿主统一管理。</p>
</td>
<td width="232" align="center" valign="middle">
<picture>
<source media="(prefers-color-scheme: dark)" srcset="assets/readme/join-qq-dark.jpg">
<img src="assets/readme/join-qq-light.jpg" alt="Atoll 内测群二维码，QQ 群号 945310176" width="210">
</picture>
<p><sub>扫码进内测群 · QQ 群号 945310176</sub></p>
</td>
</tr>
</table>

<h2 id="features"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-features-dark-v3.png"><img src="assets/readme/section-features-light-v3.png" alt="FEATURES · 能做什么" width="100%"></picture></h2>

宿主自身提供的能力，业务侧内容（模型、通知、代理）以插件装载，入口与操作见下一节「工作区」。

| 能力 | 说明 |
| --- | --- |
| 设置页 | 按规格重排为 5 页（通用 / Agent / 外观 / 邮件 / 插件），各页分节顺序固定；回归测试直接读规格文件比对。 |
| 插件安装与更新 | 校验来源、平台与资源摘要；官方插件优先 npm（`@fish-under-sea/atoll-plugin-*`）→ npmmirror 镜像 → GitHub Release；安装/更新为带 journal 的事务（中断可续做、不可验证则回滚），更新后只保留当前版本。插件卡上统一三态自启动按钮：已开「关闭自启动」、已关「随 Atoll 启动」、无自启动能力「无需自启动」（纯展示）；卡内唯一实心按钮是「更新」，卸载与「打开插件日志」收进「更多」。 |
| 关于与公告 | 关于页品牌图首位居中、可点击进官网（地址在 `url.official_site` 可覆盖）；更新公告只显示最新版本与新特性要点，完整说明折叠；公告源 GitHub → Gitee → 本地缓存，未配置 Gitee 时明确跳过；内置更新全程在应用内完成。 |
| 全局快捷键 | 设置页可录制组合键；被其他程序占用时给出提示，30 秒内未录到可用组合就放弃。 |
| 主题与可读性 | 暗色白字、浅色黑字；对比度审计（`app/scripts/check-contrast.mjs`）违规 0。 |
| 网络与缓存 | 图库/下载走统一出口（尊重代理设置，失败回落直连）；超时分层可配；图库 LRU 缓存离线可用；邮件重连为指数退避 + 熔断 + 状态持久化。 |
| 内存 | 隐藏即休（页面隐藏则 `IsVisible=false` 并把内存目标降到 Low）；`check_quiet` 不再把隐藏页抬回 normal；插件页 iframe park 后 5 分钟整页退场。 |

<h2 id="workspace"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-workspace-dark-v3.png"><img src="assets/readme/section-workspace-light-v3.png" alt="WORKSPACE · 工作区" width="100%"></picture></h2>

这一节只讲入口与操作，能力细节见上一节。

| 页面 | 从哪进 | 能做什么 |
| --- | --- | --- |
| 桌面岛 | 任务栏家或悬浮岛家；右键菜单切换停靠方式 | 看会话与审批状态、点开最近任务、拖到别处停靠、收起回托盘 |
| 邮件 | 工作台左侧「邮件」页 | 聚合收件、筛选、快捷操作、单双栏布局切换 |
| 模型工作台 | 装好模型插件后出现的独立页 | 在插件自己的界面里配渠道账号、模型目录与 API |
| 插件中心 | 设置 → 插件页 | 登录 GitHub 并核对 Star 后安装/启用/停用/卸载，卡上拨三态自启动 |

<h2 id="changelog"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-changelog-dark-v3.png"><img src="assets/readme/section-changelog-light-v3.png" alt="CHANGELOG · 更新记录" width="100%"></picture></h2>

业务源码、插件包和商店目录由 [Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins) 维护。本仓负责桌面宿主、SDK、安装器与插件管理。

- **3.0.6**　所有 Agent 和外部程序的问答、审批卡统一使用玻璃主题。多选显示勾选标记，长选项列表可滚动。[完整说明](docs/releases/release-3.0.6.md)。
- **3.0.5**　支持在桌面岛回答 Prismux 的单选、多选和多题询问，审批正文上限提高到 2000 字，新增按会话和命令前缀授权的可选按钮。[完整说明](docs/releases/release-3.0.5.md)。
- **3.0.4**　恢复桌面主岛的液态玻璃透光，修复悬停在读数边缘时反复开合、收起闪黑和慢帧背板错位，减少壁纸重绘。[完整说明](docs/releases/release-3.0.4.md)。
- **3.0.3**　新增原生 Pi 接入和 Prismux 按会话托管审批的 Atoll 端支持，修复 OLED 位移时插件错位，减少主岛刷新和玻璃重复模糊。[完整说明](docs/releases/release-3.0.3.md)。
- **3.0.2**：外部原生插件窗口支持下发与实时广播 `atoll:theme`（#102），子灵动岛/浮窗可规范跟随主岛液态玻璃与透明外观；修复应用内静默更新后不自动重启主程序与多源校验回落问题；兼容 2.x 迁入的 `fish-dock/*` 邮件账号与备份格式标识，解决「邮件账号文件版本无效」及备份卡片对齐问题。[完整说明](docs/releases/release-3.0.2.md)。
- **3.0.1**：全链路下载切换至多源并发测速/TTFB 延迟/Range 吞吐权重排序，并用单包读停滞保护取代 30s 硬超时避免慢速网络被误杀；液态玻璃精简收敛为「主面与卡片 / 浮层与弹窗 / 控件与胶囊」三大区域且默认折叠细节滑条，优化「全透微模糊（`0% + 8px`）」默认清晰字色并同步给插件页；合并 3.0.0 安装升级与数据迁移链接热修复。[完整说明](docs/releases/release-3.0.1.md)。
- **3.0.0**：全面重命名重构为 **Atoll（环礁）** 品牌体系（`Atoll.exe`、`com.fish.atoll`、`ATOLL_*`、`window.Atoll`、`.atoll-plugin`、`atoll.*` 官方插件与 `@fish-under-sea/atoll-plugin-*` npm 单包），彻底清理所有历史旧名；提供从 2.x FISH Dock 到 Atoll 3.0.0 的单层数据自动迁移。[完整说明](docs/releases/release-3.0.0.md)。

更早版本（2.4.2 及以前）见 [历史发行说明](docs/releases) 或 [GitHub Releases](https://github.com/Fish-under-sea/Atoll/releases)。

<h2 id="get-started"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-install-dark-v3.png"><img src="assets/readme/section-install-light-v3.png" alt="INSTALL · 安装" width="100%"></picture></h2>

**Atoll 3.0.6** 统一提供完整安装包 Setup。下载及校验文件见 [v3.0.6 Release](https://github.com/Fish-under-sea/Atoll/releases/tag/v3.0.6)。

| 安装包 | 使用场景 |
| --- | --- |
| `Atoll-Setup-3.0.6.exe` | 首次安装、修复安装、应用内更新及从 2.x 升级迁移，含 Node.js；**需系统已安装 Evergreen WebView2**，缺失时提示官方下载页并退出，不自动安装依赖。 |

1. 从 [Releases](https://github.com/Fish-under-sea/Atoll/releases/tag/v3.0.6) 下载安装包，并用同版本 `Atoll-Setup-3.0.6.exe.sha256` 核对摘要。
2. 安装后从桌面或开始菜单打开 Atoll；若检测到 2.x 遗留数据目录，安装器与启动引导将在逐文件 SHA-256 核验无误后自动迁移至新目录并静默清除旧数据。
3. 打开「插件」页，点击「GitHub 登录」。弹窗显示验证码及实际复制结果；在系统浏览器中粘贴并确认，Atoll 自动检查授权。
4. 为 [Atoll 主仓](https://github.com/Fish-under-sea/Atoll) 点 Star，再点击「检查登录与 Star」。登录和 Star 均验证通过后，官方插件安装入口及对应功能页才会显示。
5. 点击「检查更新」读取官方目录，按需安装 [Atoll Official Plugins](https://github.com/Fish-under-sea/Atoll-Plugins)（全部配套 `3.0.1`）。
6. 官方商店提供**三个插件**：**飞书**、**Clash**、**Magpie**（要求宿主 ≥ 3.0.0）。

安装包包含 Node.js 24.14.0，使用系统 Evergreen WebView2。安装包当前未做 Authenticode 签名。正式安装版在「关于」和「软件更新」均可检查官方新版本，并在启动后及每天自动检查，全程在应用内校验并完成升级。

<h2 id="data"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-data-dark-v3.png"><img src="assets/readme/section-data-light-v3.png" alt="DATA · 数据边界" width="100%"></picture></h2>

启动时解析完整数据根：`--data-root` → `ATOLL_HOME` → 当前用户目录下 `.atoll`。宿主、插件和凭据都在这个根目录下按命名空间分开保存。

| 归属 | 根内目录 |
| --- | --- |
| 宿主 | `host` |
| 官方插件 | `.atoll-plugin-<name>` |
| 第三方插件 | `.plugin.<publisher>.<name>` |

每个命名空间继续按 `credentials`、`roster`、`keys`、`config`、`exports`、`backups`、`tmp` 分类。「通用 → Atoll 配置与备份」可导出宿主设置、布局、插件注册及各插件的持久配置与凭据，默认保存在 `host/exports`。导入先预览并保留恢复前副本，失败按事务回滚；缓存、临时文件、程序包及历史备份不重复打包。普通 ZIP 含明文凭据，请妥善保存。

<h2 id="development"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-develop-dark-v3.png"><img src="assets/readme/section-develop-light-v3.png" alt="DEVELOP · 开发构建" width="100%"></picture></h2>

需要 Rust MSVC 工具链、Windows SDK 和 Node.js 24。开发版可以通过 `ATOLL_DEV_NODE`、`ATOLL_DEV_PLUGINS` 指定运行时，发行版使用安装资源与插件目录。所有目录/端口/URL/超时/间隔集中在单一入口 `app/src-tauri/src/config.rs`（全部支持 `ATOLL_*` 覆盖）；硬编码与对比度自查脚本为 `app/scripts/check-hardcoded.mjs`、`app/scripts/check-contrast.mjs`，均已接入测试。

```powershell
cargo run --locked --no-default-features --manifest-path app/src-tauri/Cargo.toml
node --test --test-isolation=none 'sdk/node/*.test.mjs' 'app/test/*.test.js' 'app/test/*.test.mjs' 'app/scripts/*.test.mjs'
cargo test --locked --no-default-features --manifest-path app/src-tauri/Cargo.toml -- --test-threads=1
```

插件业务源码、打包与商店目录维护在 [官方插件仓](https://github.com/Fish-under-sea/Atoll-Plugins)。开发插件与所有 Hook 接口（自启动、外部原生窗口、液态玻璃与主题联动）统一维护在插件仓：先读 [开发者指南](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/README.md)，外部原生窗口接入见 [原生窗口 Hook](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/native-window-hook.md) 与 [完整协议示例](sdk/examples/window-file-drop/README.md)，液态玻璃与主题联动见 [液态玻璃 Hook](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/liquid-glass-hooks.md)。SDK 运行时由本仓提供，业务界面与插件接口文档由插件仓维护。

构建输入固定在 `app/scripts/runtime-sources.json`；资源目录由 `prepare-installer.mjs` 准备，再用 `build-installer.ps1` 与 NSIS 打包。

<h2 id="contributors"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-contributors-dark-v3.png"><img src="assets/readme/section-contributors-light-v3.png" alt="CONTRIBUTORS · 贡献者" width="100%"></picture></h2>

**如何贡献**：桌面宿主、SDK 与安装器相关的问题和改动提到本仓 [GitHub Issues](https://github.com/Fish-under-sea/Atoll/issues) 与 PR；插件、插件包与商店目录的改动提到 [Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins)，插件相关改动提在插件仓，不要提到宿主仓。

**贡献者**：桌面宿主基于 **Pengjie Zhou（zhoupengjie）** 的 [Wakuwaku](https://github.com/zhoupengjie/Wakuwaku)；插件、插件包与商店目录由 **[Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins) 的贡献者**维护；Atoll 由 **Fish-under-sea** 维护。

<h2 id="source"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/readme/section-acknowledgements-dark-v3.png"><img src="assets/readme/section-acknowledgements-light-v3.png" alt="致谢 · ACKNOWLEDGEMENTS" width="100%"></picture></h2>

上游代码的版权与 [MIT 许可](LICENSE) 保留（Wakuwaku，Copyright 2026 Pengjie Zhou）；模型能力由 Magpie 插件提供。Node.js 的原文许可随运行资源交付；WebView2 由系统 Evergreen 提供。原始品牌素材的来源与授权边界见 [素材记录](assets/readme/SOURCES.md)：宠物精灵图与应用图标遵循各自素材授权，不因代码开源而自动获得再分发许可。人员与仓库归属见上一节「贡献者」。

<p align="center"><sub>Atoll · Desktop Island + Plugin Workspace · Windows x64</sub></p>

维护入口：[文档索引](docs/README.md) · [仓库工具](tools/README.md) · [Agent 约定](AGENTS.md)。
