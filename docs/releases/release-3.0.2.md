# Atoll 3.0.2 发行说明

- 发布日期：2026-12-16
- 安装包：`Atoll-Setup-3.0.2.exe`（附 `Atoll-Setup-3.0.2.exe.sha256`）
- 受理 Issue：[#102](https://github.com/Fish-under-sea/Atoll/issues/102)

## 核心变更

### 1. 外部原生插件窗口支持转发 `atoll:theme`（#102）
- **首次就绪即下发主题快照**：在 [plugin_window.rs](../../app/src-tauri/src/plugin_window.rs) 新增只读主题快照构造 `build_theme_snapshot`，随 `plugin_window_attach` 与 `plugin_window_ready` 一并下发；[window.js](../../app/src/window/window.js) 在收到沙箱 iframe 的 `atoll:ready` 后立即向子页面派发 `atoll:theme` 并同步 `colorScheme`。
- **外观修改与滑条拖动实时联动**：在 [main.rs](../../app/src-tauri/src/main.rs)、[settings.rs](../../app/src-tauri/src/settings.rs) 与 [settings.js](../../app/src/pet/settings.js) 接入 `plugin:theme-changed` 广播与仅限设置窗口的 `plugin_window_preview_theme` 实时预览通道，切换深浅/液态玻璃模式、调整透明度与模糊度滑条或修改主岛胶囊外观时，所有已打开的外部原生插件子岛/浮窗实时跟随更新，同时严格保留隔离边界（不暴露宿主配置路径或凭据）。

### 2. 修复软件内更新静默安装不重启与多源校验问题
- **更新后自动拉起新版主程序**：安装脚本 [installer.mjs](../../app/scripts/installer.mjs) 新增 `/RELAUNCH` 参数支持，[updates.rs](../../app/src-tauri/src/updates.rs) 的 `run_installer` 改为以 `/S /RELAUNCH` 启动安装包，交接退出改用 `Quit::Wakeable`（不再写入 `quit-by-choice` 阻断后续唤醒），解决应用内更新完成后程序静默退出却不自动重启的问题。
- **完善多源摘要复用与冲突拦截**：`install_installer` 支持在侧挂 `.sha256` 探测超时时安全复用已获取的官方发行 `r.digest` 并核对一致性；`view()` 在双端摘要冲突时正确禁用 `canInstall`；`download()` 切换「Gitee 附件」通道时同步刷新进度来源标识。

### 3. 修复 2.x 迁入后「邮件账号文件版本无效」及备份卡片对齐问题
- **单层兼容 `fish-dock/*` 邮件与备份格式**：在 [mail_identity.rs](../../app/src-tauri/src/mail_identity.rs)、[identity_archive.rs](../../app/src-tauri/src/identity_archive.rs)、[storage_archive.rs](../../app/src-tauri/src/storage_archive.rs)、[config_backup.rs](../../app/src-tauri/src/config_backup.rs)、[legacy_ofm.rs](../../app/src-tauri/src/legacy_ofm.rs) 读取端兼容 2.x 迁移遗留的 `fish-dock/mail-accounts`、`fish-dock/*-backup` 标识（写入一律升级为 `atoll/*`），同时在 [install-update.cjs](../../app/scripts/install-update.cjs) 与 [storage_context.rs](../../app/src-tauri/src/storage_context.rs) 迁移阶段自动升级格式标识，彻底解决设置页「Atoll 配置与备份」卡片底部报 `邮件账号文件版本无效` 且阻断导出与邮件同步的问题。
- **对齐备份面板文案与边界**：修正 [settings.css](../../app/src/pet/settings.css) 中 `.identity-panel .note` 重复左内缩与卡片溢出边界。
