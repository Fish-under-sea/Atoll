# Atoll 3.0.5

2026 年 12 月 24 日 · Windows 10/11 x64

支持结构化问答的 Prismux 桥接插件现在可以把问题送到桌面岛。单选、多选、补充文字和多道题都能在同一张卡片里完成。长命令审批的正文上限从 500 字提高到 2000 字。

## 在桌面岛回答问题

在「设置 → Agent」中开启「其他程序的审批」与「允许本机程序接入审批」，再启用 Prismux 的 Atoll 桥接插件。卡片会标明「外部程序」和来源。你可以在岛上提交、拒绝，或点「交回」继续在原程序处理。

- 在原程序先答完时，桥接插件可撤回卡片。会话解除托管或租约到期后，旧卡片无法再提交。Atoll 不会向重试请求重放自填答案。
- 多选项和自填内容分开返回。当前 Prismux 桥接客户端最多接收 16 KiB 的完整响应，超长的多题回答可能需要回到原程序完成。

## 审批范围

旧版调用仍只提供本次允许和拒绝。接入程序可独立提供标题、正文、截断提示和风险说明。只有在有效会话内明确请求扩展选项时，卡片才会显示「本次会话允许」或指定命令前缀的按钮。快捷键仍只允许一次或拒绝。授权范围由调用方执行，Atoll 不保存规则。

接入程序可通过 `GET /v1/info` 探测 `interactions-v1`，使用 `POST /v1/interactions` 发起问答。详见 [#110](https://github.com/Fish-under-sea/Atoll/issues/110) 和[开发指南](https://github.com/Fish-under-sea/Atoll/blob/v3.0.5/docs/guides/DEVELOPMENT.md#结构化问答)。

## 安装与校验

首次安装和升级使用同一个安装包，内含 Node.js 24.14.0，需要系统已安装 Evergreen WebView2。安装包未做代码签名。

请从同一发行页下载 `Atoll-Setup-3.0.5.exe` 和 `Atoll-Setup-3.0.5.exe.sha256`。在下载目录中用 PowerShell 核对两行摘要，确认一致后再运行安装程序。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\Atoll-Setup-3.0.5.exe
Get-Content -LiteralPath .\Atoll-Setup-3.0.5.exe.sha256
```
