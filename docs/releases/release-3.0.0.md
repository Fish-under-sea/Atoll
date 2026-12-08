# Atoll 3.0.0 发行说明

- 发布日期：2026-12-08
- 安装包：`Atoll-Setup-3.0.0.exe`（附 `Atoll-Setup-3.0.0.exe.sha256`）
- 配套官方插件仓：[Fish-under-sea/Atoll-Plugins](https://github.com/Fish-under-sea/Atoll-Plugins)（飞书 / Clash / Magpie 全部统一升级至 `3.0.0`）

## 核心变更

### 1. 全面重命名重构为 Atoll（环礁）
- 产品展示名、可执行文件、Cargo 包与 Tauri 标识统一升级为 `Atoll`、`Atoll.exe`、`atoll`、`com.fish.atoll`；应用图标文件同步迁移为 `Atoll-Windows.ico` / `atoll.png` / `atoll-portrait.png`（保留原始像素内容）。
- 仓库更新源、Gitee 镜像、商店目录与 About 页全部对齐 `Fish-under-sea/Atoll` 与 `Fish-under-sea/Atoll-Plugins`，npm 官方单包源同步升级为 `@fish-under-sea/atoll-plugin-*`。
- 彻底清理代码、配置与构建链中所有历史遗留命名（`Wakuwaku` / `WAKUWAKU_*` / `DSH-FISH` / `DSH_FISH_*` / `FISH Dock` / `FISH_DOCK_*` / 退役 OFM），完整保留开源法律版权归属与 DeepSeek Harness（`dsh`）Agent 集成功能。

### 2. 插件协议与 SDK 3.0.0 全面对齐 Atoll 体系
- 浏览器桥与 Node SDK 升级为 `window.Atoll`、`atoll:*` 消息类型、`_atoll_bridge.js` 与 `atoll-plugin` 自定义协议。
- 插件包后缀升级为 `.atoll-plugin`，官方插件 ID 升级为 `atoll.feishu` / `atoll.clash` / `atoll.magpie`，官方插件数据目录升级为 `.atoll-plugin-<key>`，环境变量统一为 `ATOLL_*` 与 `ATOLL_PLUGIN_*`。

### 3. 单层升级数据迁移与验证后自动静默清除
- 安装器与启动引导仅保留单层 `FISH Dock (2.x)` → `Atoll (3.0.0)` 迁移路径：覆盖 `%LOCALAPPDATA%\FISH Dock` → `%LOCALAPPDATA%\Atoll` 与 `%USERPROFILE%\.fish-dock` → `%USERPROFILE%\.atoll`（自动转换官方插件命名空间目录及 `storage.json` 归属记录），以及卸载表项、旧主程序与开机自启动 Run 项。
- 迁移严格执行「整树盘点（拒绝符号链接）→ 逐文件复制 → 逐文件 SHA-256 核验 → 整树清单一致」；**确认导入完整无误后自动静默清除旧数据目录**，任何校验失败均自动清理半成品新目录并保持旧数据毫发无损。

## 升级提示

- 本次 3.0.0 为大版本重构，请配套安装 [Atoll-Plugins v3.0.0](https://github.com/Fish-under-sea/Atoll-Plugins/releases/tag/v3.0.0) 的三款官方 `.atoll-plugin` 插件。
- 运行 `Atoll-Setup-3.0.0.exe` 前请先从托盘退出旧版程序。
