# Atoll 文档索引

产品介绍、下载与当前版本以 [中文 README](../README.md) / [English README](../README.en.md) 为准；仓内规则与模块边界见 [AGENTS.md](../AGENTS.md)。

## 按任务查找

| 任务 | 入口 |
| --- | --- |
| 开发与架构 | [开发说明](guides/DEVELOPMENT.md) |
| 安装、验包与构建 | [安装版构建](guides/installer-build.md) |
| 已安装版本的运行、迁移与排障 | [运维说明](guides/operations.md) |
| 配置与环境变量 | [配置键](guides/config-keys.md) |
| 插件开发与 Hook 接口 | [插件仓开发者指南](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/README.md)、[原生窗口 Hook](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/native-window-hook.md)、[液态玻璃 Hook](https://github.com/Fish-under-sea/Atoll-Plugins/blob/main/docs/developers/liquid-glass-hooks.md) |
| 国内网络来源 | [镜像实测矩阵](guides/domestic-mirror-matrix-2026-11-04.md) |
| 本机环境档案规范 | [Agent 档案指南](agents/README.md) |
| 样式与视觉预览 | [设计说明](design/style.md)、[当前场景预览](design/previews/README.md)、[预览工具](../tools/preview/README.md) |

## 目录边界

- `releases/`：已发布版本历史说明，保留当时事实不回改。
- `plans/`：历史决策与审计证据，旧路径仅代表当时上下文。
- `specs/`：规格；`design/`：设计说明（`prototypes/` 原型、`screenshots/` 历史实图、`previews/` 当前场景预览）。
- `agents/local/`：按用户名存放的本机环境档案（仅路径与环境，严禁写入密钥正文）。

## 文档与预览校验命令

```powershell
node tools/docs/check-readme.mjs
node tools/docs/render-readme.mjs
node tools/docs/render-sections.mjs
node tools/preview/publish.js build .work/preview
& ./tools/preview/render.ps1 -Out .work/preview-shots -Only scene-* -Modes dark,light
```

README 图由模板渲染，不手改 PNG；预览工具详情见 [预览说明](../tools/preview/README.md)。
