# Atoll 3.0.1 发行说明

- 发布日期：2026-12-10
- 安装包：`Atoll-Setup-3.0.1.exe`（附 `Atoll-Setup-3.0.1.exe.sha256`）
- 配套官方插件仓：[Fish-under-sea/Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins)（飞书 / Clash / Magpie 全部升级至 `3.0.1`）

## 核心变更

### 1. 多源并发测速权重选路与停滞保护流式下载
- **解决慢速网络被 30 秒硬超时拦截的问题**：在 [proxy.rs](../../app/src-tauri/src/proxy.rs) 新增基于自定义 `StallConnector` / `StallTransport` 的 `Way::stream_agent_with`，仅将单次读取静默停滞钳制在 `timeout.download_stall_secs`（默认 `25s`），总上限放宽至 `timeout.download_max_secs`（默认 `900s`），持续传输字节不再被中途强行切断。
- **并发测速与按权重择优下载**：在 [sources.rs](../../app/src-tauri/src/sources.rs)、[plugin_store.rs](../../app/src-tauri/src/plugin_store.rs)、[plugin_thirdparty.rs](../../app/src-tauri/src/plugin_thirdparty.rs) 与 [updates.rs](../../app/src-tauri/src/updates.rs) 统一接入 `rank_endpoints`，在下载官方/第三方插件与宿主安装包前并发探测各候选节点（`npm` / `npmmirror` / `GitHub` / `Gitee` / 加速镜像）的可达性、TTFB 延迟与 Range 采样速率，按综合权重优先调度最快端点并在故障时自动顺位切换。

### 2. 三区液态玻璃精简设置与「全透微模糊」出厂最优字体
- **简化三大逻辑玻璃分区**：将设定页液态玻璃收口为「**主面与卡片** / **浮层与弹窗** / **控件与胶囊**」三组调节（同步兼容已有 `cardOp`/`cardBlur` 配置与插件跟随接口），并将区域细调滑条默认收入「微调各区」折叠区域，常用只需一键点选预设。
- **全透微模糊预设与高对比清晰字色**：调整 `clear` 预设为主面 `0%` 填充 + `8px` 微模糊（控件 `14% / 6px`，浮层高隔离 `84% / 24px`）；未设置自定义字体色时自动启用为全透场景调校的中性高可读默认配色与轻微文字阴影，并完整通过页桥同步给子插件界面。

### 3. 安装器升级稳定性与跨代迁移链接修复（随 3.0.0 热修复合并发行）
- 合并发版后全部升级修复：正确默认 2.x 升级迁入 `Programs\Atoll` 并安全跳过 Magpie 运行时符号链接；迁移后自动保留 Magpie 资源库联接并重指向本地 Agent 目录；自动退场 2.x 旧官方插件登记条目解除 Star/商店拦截。

## 升级提示

- 可直接在已安装的 Atoll 3.0.0 内通过「软件更新」自动下载 `Atoll-Setup-3.0.1.exe` 并校验升级，或手动从 GitHub Releases 下载安装包覆盖安装。
- 建议同步在插件中心升级至 **Atoll-Plugins 3.0.1**，体验完整修复后的 Magpie 模型设置玻璃隔离与三区同步预设。
