# Atoll 3.0.3

2026 年 12 月 22 日 · Windows 10/11 x64

本版新增原生 Pi 接入和按会话交接工具审批的能力，修复 OLED 位移时插件窗口与主岛错位的问题，并减少主岛重复刷新和玻璃叠层。

## 连接 Pi

1. 打开「设置 → Agent」，选择 Pi 并连接。新开会话，或在已有会话中执行 `/reload`。
2. 默认只跟踪会话状态。需要在岛上确认工具调用时，打开「独立 Pi 的工具审批」。从下一轮开始，`bash`、`write` 和 `edit` 会请求单次授权。文件操作只展示目标路径。
3. 遇到敏感命令或连接中断时，Pi 会使用原生确认。没有可用的确认界面时，工具调用会被阻止。

## 让 Prismux 管理选中会话的审批

本版包含 Atoll 端支持。联动还需要包含 [Prismux #73](https://github.com/Fish-under-sea/Prismux/pull/73) 的配套版本和桥接插件，单独升级 Atoll 不会启用联动。

- 在 Atoll 的「设置 → Agent」中同时开启「其他程序的审批」和「允许本机程序接入审批」。后一个开关默认关闭。
- 在配套的 Prismux 中启用 Atoll 桥接插件。双方核验本机服务身份后，选中会话的工具审批由 Prismux 权限规则处理，需要确认的请求再送到岛上。同一 Agent 的其他会话、提问、计划和统计不受影响。
- 取消托管时主动释放会话。意外断开后，托管登记在最后一次续期后最多保留 30 秒。Prismux 已注入权限扩展的 Pi 会话中，Atoll 的 Pi 扩展只跟踪状态，避免重复审批。

详见 [Atoll #104](https://github.com/Fish-under-sea/Atoll/pull/104)。

## 主岛、插件与玻璃外观

- 开启「OLED 防烧屏位移」时，跟随胶囊停靠的插件窗口与主岛同步移动。按屏幕或整窗定位的插件保持原位。修复了 [#103](https://github.com/Fish-under-sea/Atoll/issues/103) 反馈的错位。
- 主岛收起时减少隐藏内容的刷新。更新文字或读数时复用卡片和滚动容器，保留滚动位置。
- 玻璃模式复用 Windows 原生背板，减少重复模糊，调整圆角、高光和浅色背景上的文字对比度。保留自定义壁纸、全透明预设和系统辅助配色。

详见 [Atoll #105](https://github.com/Fish-under-sea/Atoll/pull/105)。

## 安装与校验

下载同一发行页的 `Atoll-Setup-3.0.3.exe` 与 `Atoll-Setup-3.0.3.exe.sha256`。安装包内含 Node.js 24.14.0，需系统已安装 Evergreen WebView2。首次安装和升级使用同一个安装包。

在下载目录打开 PowerShell，运行以下命令核对摘要。两者一致后再运行安装包。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Atoll-Setup-3.0.3.exe
Get-Content -LiteralPath .\Atoll-Setup-3.0.3.exe.sha256
```
