# Atoll 宿主仓 · Agent 必读

> 本文件仅载**跨机器口径**与「改这里一定会踩到的坑」。本机路径、工具链与凭据位置见 `docs/agents/local/<用户名>.md`；issue / PR 规范见 `.github/CONTRIBUTING.md`；完整文档目录见 [`docs/README.md`](docs/README.md)。

## 零、先读本机覆盖

- 开工前取 `$env:USERNAME` 规范化（小写、非 ASCII 与空白转 `-`），仅读取对应的 `docs/agents/local/<用户名>.md`（如 `Fish` → `docs/agents/local/fish.md`）；建档方法与模板见 [`docs/agents/README.md`](docs/agents/README.md)。
- **优先级**：路径、工具链、凭据与缓存位置以本机档案为准；规则、契约与发布口径以本文件为准。

## 一、仓库边界与模块位置

| 目录 | 是什么 |
| --- | --- |
| `app/src-tauri/` | Rust 宿主本体：窗口、桌面岛、运行时、插件管理、更新器、安装器运行时（`src/` 按关注点拆分为 `config.rs`、`updates.rs`、`sources.rs`、`plugin_store.rs`、`plugins.rs`、`crash.rs`、`mail/`、`plugins/` 等） |
| `app/src/pet/` | 前端（宠物与岛上的页面） |
| `app/scripts/` | 构建、安装、发布、渲染、校验脚本（`installer.mjs`、`prepare-installer.mjs`、`gitee-release.ps1`、`build-*.ps1`、`*.test.mjs`） |
| `docs/` | 开发指南、规格、计划、发行说明与本机档案（总索引见 [`docs/README.md`](docs/README.md)） |
| `sdk/` | 对外 SDK（`browser/`、`node/`、`examples/`） |
| `tools/docs/`、`tools/preview/`、`tools/misc/` | README 校验与渲染（`check-readme.mjs`、`render-readme.mjs`、`render-sections.mjs`）；前端预览截图；专项辅助工具 |
| `integrations/`、`examples/`、`pets/`、`art/`、`wallpapers/` | Agent / 邮件集成与示例（Rust 编译期嵌入）；默认宠物、素材与壁纸（素材许可独立于代码） |
| `relay/` | 独立崩溃报告中转代码（不在源码构建目录内） |

官方插件本体与商店目录不在本仓，在 `Fish-under-sea/Atoll-Plugins`。

## 二、常用文档直达

> 其余配置键、镜像矩阵、计划与发行记录索引统一见 [`docs/README.md`](docs/README.md)。

- 宿主架构、hook、更新、崩溃、桌面岛：[`docs/guides/DEVELOPMENT.md`](docs/guides/DEVELOPMENT.md)
- 安装器与出包：[`docs/guides/installer-build.md`](docs/guides/installer-build.md)、`app/scripts/installer.mjs`、`app/scripts/installer.test.mjs`
- 本机环境档案：[`docs/agents/README.md`](docs/agents/README.md)

## 三、摘要与清单权威来源

- **宿主自身**：Release 必须附 `<exe>.sha256`（应用内更新从它读 digest；只给 `SHA256SUMS.txt` 会拒绝应用内升级）。
- **资源清单** `resources/manifest.json` 统一由 `app/scripts/prepare-installer.mjs` 的 `writeManifest` 生成。新包固定 6 项（`schema` / `product` / `version` / `architecture` / `node_version` / `files`），与 `runtime.rs` 及 `installer.test.mjs` 一致。`product` 必须为 `Atoll`，`version` 等于 `app/src-tauri/tauri.conf.json` 的版本。自 2.1.9 起仅在读取旧包时兼容 `webview2_version`，新包不写入此键。
- **插件摘要**：以插件仓 `catalog/stable.json` 为准。

## 四、出包与发布

- 统一发布单包 Setup（`app/scripts/build-installer.ps1`）；资源由 `app/scripts/prepare-installer.mjs` 从锁定摘要的 Node 包准备，Setup 启动时检测系统 Evergreen WebView2。
- 从仓库根运行 `pwsh app/scripts/build-installer.ps1 -Resources <包含 resources/manifest.json 的上层目录>`。复用现有资源时先复制到 `.work/` 再改。
- 出包后用 7-Zip 验证完整性，抽取清单与 NOTICE 核对，并校验 `Atoll-Setup-<ver>.exe.sha256`。
- **同步官方插件到本仓 Packages 栏**：插件仓发版且 npm 源到位后，触发 `gh workflow run sync-plugin-packages.yml --repo Fish-under-sea/Atoll`（单包可加 `-f only=<feishu|clash|magpie>`）。

## 五、版本位与文档同步

- 版本唯一权威：`app/src-tauri/tauri.conf.json` 与 `app/src-tauri/Cargo.toml`（必须同版）。
- README 版本卡与头图由 `tools/docs/render-readme.mjs` 自动渲染，更新后用看图工具核对版本号。
- 发版同步更新 `README.md`、`README.en.md` 版本/包名/链接，并新增 `docs/releases/release-<ver>.md`。

## 六、环境坑（跨机器通用）

| 现象 | 真相 | 处置 |
| --- | --- | --- |
| `git push` 报 `TLS connect error: ... unexpected eof` | git 默认 TLS 通道在部分机器不稳 | 加 `-c http.sslBackend=openssl -c http.version=HTTP/1.1`，不用 `schannel` |
| `git push` 无法拉起 credential helper | 沙箱禁命名管道 | 用 `gh auth token` 拼临时 URL 推送后立即 `git fetch` 对齐，不写进 remote/config |
| 代理关闭后 `HTTP(S)_PROXY` 残留 | 内核停掉但环境变量未清 | 先 `Get-NetTCPConnection -State Listen` 确认端口在听再决定用或清 |
| `gh` 报 `fatal: not a git repository` | 未在仓库目录执行 | 一律显式 `--repo <owner>/<repo>` |
| 无头浏览器或 `node --test` 报权限/`EPERM` | 沙箱禁命名管道/管道 stdio | `node --test --test-isolation=none "<glob>"`；真实子进程或渲染脚本被拒后申请原命令单次授权重跑，不删断言 |
| HTTPS 报 `schannel: AcquireCredentialsHandle failed` | 本机 schannel 客户端凭证不可用 | 下载走 Node TLS（脚本位置见本机覆盖），大文件用断点续传 |

## 七、Gitee 通道与国内镜像

- Gitee 仓：`https://gitee.com/Fish-under-sea/Atoll`（国内入口；发行与 catalog 权威仍在 GitHub）。
- **Gitee tag 指向 Gitee 自有历史提交**：在 Gitee `main` 重放 GitHub 提交、核对两边树一致后再推 `main` 与 tag，不直接推 GitHub tag、不强推历史。
- `app/scripts/gitee-release.ps1` 默认指向 `Fish-under-sea/Atoll`（遇 `zhoupengjie/Wakuwaku` 抛错，除非显式 `-AllowUpstream`）；无 `GITEE_TOKEN` 时仅校验不写入，令牌不得入库。
- Gitee 返回 TLS `Authentication failed` 时，先用同一令牌经 Node TLS 复核，不直接判为令牌失效；探测发行状态用 Node TLS 请求 `https://gitee.com/api/v5/repos/<owner>/<repo>/releases`（按 id 升序，末条最新）。
- 更新器镜像「配了才启用」：`url.raw_mirror` / `ATOLL_RAW_MIRROR`、`url.gh_proxy` / `ATOLL_GH_PROXY`、`url.gitee_repo` / `ATOLL_GITEE_REPO`（默认启用主仓 Gitee，`off`/`none`/`0` 关闭）、`url.pet_mirror` / `ATOLL_PET_MIRROR`、`mirror.prefer` / `ATOLL_MIRROR_PREFER`（`auto`/`domestic`/`overseas`）。择源入口为 `sources::candidates(url)`，`plugin_store::download` 走 `sources::fetch_bytes_with`。

## 八、提交与交付

- 一个提交只做一件事（`chore(release): …` / `fix(plugin): …` / `docs(...): …`）。
- 仅提交源码与长期文档；`.work/`、`target/`、`dist/`、`*.exe` 不入库。
- 规则或环境档案改动随对应功能/环境更新提交一起入库。
