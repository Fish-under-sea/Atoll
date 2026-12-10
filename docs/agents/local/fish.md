# 本机环境档案 · Fish

> 机器：Fish（`$env:USERNAME`），用户目录 `C:\Users\Fish`。
> 通用工具链/缓存规则见全局约定，跨机器口径见仓库根 [AGENTS.md](../../../AGENTS.md)；本文件仅记 Atoll 本机专属路径与入口。

## 一、工作区与专属路径

| 项 | 值 |
| --- | --- |
| 本仓路径 | `D:\Harbor\01_Core\Atoll` |
| 同级插件仓路径 | `D:\Harbor\01_Core\Atoll-Plugins` |
| 复用编译缓存目录 | `D:\Harbor\01_Core\Atoll\.work\target`（通过 `CARGO_TARGET_DIR` 共享） |
| 离线安装资源复用源 | `C:\Users\Fish\AppData\Local\Programs\Atoll\resources`（先复制到 `.work\` 再更新 `manifest.json`） |
| 专属构建/发版脚本 | `D:\Harbor\03_Kits\Atoll\`（`gitee-publish.cjs`、`fetch-file.mjs`、`fetch-asset-resume.mjs`） |

## 二、本仓专用工具与环境变量

| 项 | 值 | 备注 |
| --- | --- | --- |
| Node | `C:\Program Files\nodejs\node.exe`（`v24.14.0`） | 默认脚本、测试与打包入口 |
| Rust / cargo | `D:\Harbor\04_Toolchain\runtimes\rust\1.99.1` | 需启用 `CARGO_NET_OFFLINE=true`，`$env:CARGO_HOME\bin` 前置入 `PATH` |
| NSIS | `C:\Users\Fish\AppData\Local\FishDockShip\nsis-3.13\makensis.exe` | 打包时通过 `build-installer.ps1 -Makensis` 传入 |
| 7-Zip | `C:\Program Files\7-Zip\7z.exe` | 安装包完整性校验与内容核对 |
| Chrome（渲染） | `C:/Program Files/Google/Chrome/Application/chrome.exe` | 设为 `EDGE_BINARY` 供 `tools/docs/render-readme.mjs` 使用 |

## 三、凭据位置（仅登记路径）

| 凭据 | 文件路径 | 用法 |
| --- | --- | --- |
| Gitee 令牌 | `C:\Users\Fish\.git-credentials`（`gitee.com` 条目） | 发版前读入 `$env:GITEE_TOKEN`，结束后清空 |
| GitHub 认证 | `gh` CLI（账号 `Fish-under-sea`） | 需令牌时用 `gh auth token` 现取，用完即弃 |

## 四、最近一次核对

- 日期：2026-12-10
- 核对人：Fish
