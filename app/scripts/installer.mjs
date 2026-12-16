// 生成 Atoll 的 Windows 安装包脚本（NSIS 3）：安装时把主程序与运行资源
// 一次展开到安装目录，日常启动直接使用这些文件。WebView2 改用系统 Evergreen
// 运行时、不再随包：Setup 在开始安装之前检测它，Update 包不检测、不安装。
// 卸载只删除安装器自己放下的文件与快捷方式，绝不递归删目录、绝不碰用户数据
// （%LOCALAPPDATA%\Atoll 与 %USERPROFILE%\.atoll 里的账号、设置、插件与 WebView 配置）。
import fs from 'node:fs/promises'
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const PRODUCT = 'Atoll'
export const INSTALL_ID = 'Atoll'
export const EXE_NAME = 'Atoll.exe'
export const PUBLISHER = 'Fish-under-sea'
// ── 系统 Evergreen WebView2 的前置检测 ──────────────────
// 不再随包携带固定版 WebView2，Setup 在 .onInit（开始安装之前）检查系统运行时；
// 缺了就指向官方下载页并中止本次安装，Update 包不检测、不提示、不安装。
// EdgeUpdate 客户端里 pv 是版本、location 是安装根；目录存在不等于能用，判据是
// location/<pv>/msedgewebview2.exe 真的在。登记可能在三个位置：按用户安装（HKCU）、
// 64 位 HKLM 与 32 位 HKLM（x64 上通常落在后者）。
export const WEBVIEW2_RUNTIME_GUID = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
export const WEBVIEW2_UPDATE_KEY = `Software\\Microsoft\\EdgeUpdate\\Clients\\${WEBVIEW2_RUNTIME_GUID}`
export const WEBVIEW2_DOWNLOAD_PAGE = 'https://developer.microsoft.com/microsoft-edge/webview2/'
/// 程序启动必需的文件；与 src-tauri/src/runtime.rs 的 REQUIRED 保持一致。
export { REQUIRED } from './prepare-installer.mjs'
import { REQUIRED } from './prepare-installer.mjs'

// ── 3.0.0 单层升级迁移：仅衔接 FISH Dock (2.x) → Atoll (3.0.0) ──────────────
// 【3.0.0 新身份】
//   INSTALL_ID = 'Atoll' → 卸载表登记名 Uninstall\Atoll；
//   EXE_NAME = 'Atoll.exe' → 主程序名；
//   RUN_NAME = 'Atoll'、AT_LOGIN_ARGS = '--atoll-at-login run'
//     → 开机自动启动的 Run 值名与参数；
//   CLEANUP_FLAG = '--atoll-uninstall-cleanup'；
//   HOME_DIRECTORY = 'Atoll'（%LOCALAPPDATA%\Atoll）；
//   DATA_DIRECTORY = '.atoll'（%USERPROFILE%\.atoll）。
//
// 【单层历史衔接（2.x → 3.0.0）】
//   LEGACY_INSTALL_IDS = ['FISH Dock'] —— 2.x 卸载表登记项：升级时沿用 InstallLocation，
//     完成后删除旧键，应用列表里只剩 Atoll 一项；
//   LEGACY_EXE_NAMES = ['FISH-Dock.exe', 'FISH-Dock-sensors.exe'] —— 删旧建新；
//   LEGACY_RUN_NAME = 'FISH Dock'、LEGACY_AT_LOGIN_ARGS = '--fish-dock-at-login run' ——
//     只把指向本安装目录的自启动项迁到新名下，指向别的程序的原样保留并提示；
//   LEGACY_HOME_DIRECTORY → HOME_DIRECTORY（%LOCALAPPDATA%\FISH Dock → %LOCALAPPDATA%\Atoll）；
//   LEGACY_DATA_DIRECTORY → DATA_DIRECTORY（%USERPROFILE%\.fish-dock → %USERPROFILE%\.atoll）。
export const RUN_NAME = 'Atoll'
export const RUN_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
export const APPROVED_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
export const AT_LOGIN_ARGS = '--atoll-at-login run'
/// 2.x 写进 Run 值的旧参数：认出来才能迁走或清掉。
export const LEGACY_AT_LOGIN_ARGS = '--fish-dock-at-login run'
export const LEGACY_RUN_NAME = 'FISH Dock'
export const LEGACY_EXE_NAMES = ['FISH-Dock.exe', 'FISH-Dock-sensors.exe']
export const LEGACY_INSTALL_IDS = ['FISH Dock']
/// 旧卸载表登记项里出现过的 DisplayName；只有它对上，或 InstallLocation 就是本
/// 安装目录，才认定那条登记属于本产品，别的程序的同名登记一律不碰。
export const LEGACY_DISPLAY_NAMES = ['FISH Dock']
/// %LOCALAPPDATA% 下的应用数据目录，旧名与新名。
/// HOME_DIRECTORY 的字面量必须与 src-tauri/src/config.rs 的 HOME_NAME、
/// scripts/install-update.cjs 的 HOME_TO 完全一致（installer.test.mjs 有断言盯着）。
export const LEGACY_HOME_DIRECTORY = 'FISH Dock'
export const HOME_DIRECTORY = 'Atoll'
/// %USERPROFILE% 下的统一数据根，旧名与新名。
/// 迁移动作在 install-update.cjs 里做（整树复制 + SHA-256 校验 + 插件命名空间重写 + 校验后静默清除）。
export const LEGACY_DATA_DIRECTORY = '.fish-dock'
export const DATA_DIRECTORY = '.atoll'
/// 交给 install-update.cjs 的迁移开关：不带它，谁都不会动用户数据目录。
export const MIGRATE_HOME_FLAG = '--migrate-home'

/// 卸载时让程序自己收掉「开机自动启动」的计划任务。
/// 任务名带用户 SID，卸载器拼不出来；程序侧才知道名字，也能先确认任务指向的
/// 正是本安装目录里的这个 exe，才动手删（别的安装、别的程序的任务不碰）。
/// 与 src-tauri/src/main.rs 的 `--atoll-uninstall-cleanup` 分支一致。
export const CLEANUP_FLAG = '--atoll-uninstall-cleanup'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SAFE = /^[^/\\:*?"<>|]+(\/[^/\\:*?"<>|]+)*$/

function windowsPath(target) {
  return path.resolve(target).replace(/\//g, '\\')
}

/// 安装资源目录里的全部文件（含清单自身）：清单给出要校验的文件表，
/// 清单自己也要装、也要卸。清单之外的文件一律拒绝，安装目录与清单一一对应。
export async function resourceFiles(resources) {
  const manifestPath = path.join(resources, 'manifest.json')
  let manifest
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(`安装资源缺少可用的 manifest.json：${manifestPath}（${error.code ?? error.message}）`)
  }
  if (manifest.schema !== 2) throw new Error(`安装资源清单 schema 不是 2：${manifest.schema}`)
  const listed = (manifest.files ?? []).map(file => file.path)
  const missing = REQUIRED.filter(name => !listed.includes(name))
  if (missing.length) throw new Error(`安装资源清单缺少必需文件：${missing.join(', ')}`)
  // 固定版 WebView2 与它的许可原文不再随包（Setup 改检测系统 Evergreen 运行时）。
  const retiredWebview = listed.filter(name => name.startsWith('webview2/') ||
    name.toLowerCase() === 'licenses/webview2-fixed-version.html')
  if (retiredWebview.length) {
    throw new Error(`不再随包固定版 WebView2（${retiredWebview.length} 个，例如 ${retiredWebview.slice(0, 3).join(', ')}）：` +
      '请用 prepare-installer.mjs 重新准备资源目录（或删掉 resources/webview2 与固定版许可后重算清单）再打包')
  }
  const files = [...listed, 'manifest.json'].sort()
  for (const name of files) {
    if (!SAFE.test(name) || name.split('/').includes('..')) throw new Error(`安装资源里有不安全的相对路径：${name}`)
    const stat = await fs.stat(path.join(resources, name)).catch(() => undefined)
    if (!stat?.isFile()) throw new Error(`安装资源缺少文件：${name}`)
  }
  const onDisk = []
  async function walk(relative) {
    for (const entry of await fs.readdir(path.join(resources, relative), { withFileTypes: true })) {
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (entry.isDirectory()) await walk(name)
      else if (entry.isFile()) onDisk.push(name)
      else throw new Error(`安装资源里有非普通文件：${name}`)
    }
  }
  await walk('')
  const unlisted = onDisk.filter(name => !files.includes(name))
  if (unlisted.length) throw new Error(`安装资源里有清单之外的文件：${unlisted.slice(0, 5).join(', ')}`)
  return files
}

/// 资源目录里的全部子目录（相对路径，最深的在前）。
/// 不能只看清单里的文件路径：真实的 Node 发行包里有只有目录、没有文件的层级
/// （node/node_modules/npm/tap-snapshots/…），漏掉它们，卸载后会在安装目录里
/// 留下一串空壳文件夹。这里走真实目录树，跟安装时 `File /r` 放下的东西一一对应。
export async function resourceDirectories(resources) {
  const dirs = []
  async function walk(relative) {
    for (const entry of await fs.readdir(path.join(resources, relative), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const name = relative ? `${relative}/${entry.name}` : entry.name
      if (!SAFE.test(name) || name.split('/').includes('..')) throw new Error(`安装资源里有不安全的相对路径：${name}`)
      dirs.push(name)
      await walk(name)
    }
  }
  await walk('')
  return dirs.sort((a, b) => b.split('/').length - a.split('/').length || (a < b ? -1 : 1))
}

/// 清单里出现过的目录，最深的在前（卸载时先清空子目录，再清父目录）。
function directoriesOf(files) {
  const dirs = new Set()
  for (const file of files) {
    const parts = file.split('/')
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'))
  }
  return [...dirs].sort((a, b) => b.split('/').length - a.split('/').length || (a < b ? -1 : 1))
}

/// 卸载要删的目录：真实目录树 ∪ 清单推导出的目录（后者兜底，防止目录清单缺失时漏删）。
function unmountDirectories(files, directories) {
  const set = new Set(directories ?? [])
  for (const name of directoriesOf(files)) set.add(name)
  return [...set].sort((a, b) => b.split('/').length - a.split('/').length || (a < b ? -1 : 1))
}

function quote(text) {
  return `"${text}"`
}

/// makensis 默认按系统代码页读脚本；脚本里有中文提示，所以落盘时带 UTF-8 BOM，
/// 让它按 UTF-8 解析（NSIS 3 见到 BOM 就切到 UTF-8）。
export function scriptSource(text) {
  return `\ufeff${text}`
}

/// 生成 NSIS 脚本。`outFile` 是安装包，`app` 是编译好的主程序，`resources` 是解好的资源目录。
export function installerScript({ version, app, resources, outFile, files, directories, product = PRODUCT, publisher = PUBLISHER, icon = path.join(root, 'src-tauri/icons/Atoll-Windows.ico'), estimatedBytes = 0, payloadFiles = null, installManifest = path.join(path.dirname(resources), 'install-manifest.json') }) {
  if (!version) throw new Error('安装包需要产品版本')
  if (!files?.length) throw new Error('安装包需要资源文件清单（resourceFiles）')
  const fileName = path.basename(app)
  const uninstall = files.map(name => name.replace(/\//g, '\\'))
  const deleteLines = uninstall.map(name => `  Delete "$INSTDIR\\resources\\${name}"`).join('\n')
  const directoryLines = unmountDirectories(files, directories)
    .map(name => `  RMDir "$INSTDIR\\resources\\${name.replace(/\//g, '\\')}"`)
    .join('\n')
  const payloadLines = payloadFiles === null ? '  File /r "\${RESOURCES}\\*.*"' : payloadFiles.map(name => {
    if (!SAFE.test(name) || name.split('/').includes('..')) throw Error('精简载荷路径无效')
    const folder = path.posix.dirname(name)
    return '  SetOutPath "$StageDir\\resources' + (folder === '.' ? '' : '\\' + folder.replaceAll('/', '\\')) + '"\n  File "\${RESOURCES}\\' + name.replaceAll('/', '\\') + '"'
  }).join('\n')
  const kilobytes = Math.max(1, Math.round(estimatedBytes / 1024))
  // 精简载荷（payloadFiles 非 null）就是「更新包」，与安装包的区别只有两处：
  // 桌面快捷方式默认不选（老用户桌面上通常已经有了）、完成页文案写「更新」。
  const updating = payloadFiles !== null
  // ── 系统 Evergreen WebView2 前置检测 ────────────────
  // 只进完整安装包的 .onInit（欢迎页之前）：缺运行时就不许往下走，也不留半套安装。
  // Update 包不放这一段——增量更新只换受管文件，系统运行时的有无不该挡住一次已经
  // 装好的产品更新，它也不再安装 WebView2（资源里已经没有 webview2/ 了）。
  // 探测三个登记位置：HKCU（按用户安装）、HKLM 64 位视图、HKLM 32 位视图（x64 上
  // WebView2 通常登记在 WOW6432Node，由 32 位视图命中）。pv 为空、为 "0.0.0.0"
  // （卸载残留），或 location/<pv>/msedgewebview2.exe 不存在，都不算装好；同时补读
  // ClientState/EBWebView 加载器登记，要求实际 x64 客户端与 exe 均在。
  const clientStateCheck = ['HKCU', 'HKLM'].map(hive => `  \${If} $2 == 0
    ReadRegStr $4 ${hive} "Software\\Microsoft\\EdgeUpdate\\ClientState\\${WEBVIEW2_RUNTIME_GUID}" "EBWebView"
    \${If} $4 != ""
    \${AndIf} \${FileExists} "$4\\msedgewebview2.exe"
    \${AndIf} \${FileExists} "$4\\EBWebView\\x64\\EmbeddedBrowserWebView.dll"
      StrCpy $2 1
    \${EndIf}
  \${EndIf}
`).join('')
  const webviewCheck = updating ? '' : `  ; 不再随包携带固定版 WebView2：要先有系统 Evergreen 运行时。
  StrCpy $2 0
  ReadRegStr $3 HKCU "${WEBVIEW2_UPDATE_KEY}" "pv"
  ReadRegStr $4 HKCU "${WEBVIEW2_UPDATE_KEY}" "location"
  \${If} $4 == ""
    StrCpy $4 "$LOCALAPPDATA\\Microsoft\\EdgeWebView\\Application"
  \${EndIf}
  \${If} $3 != ""
  \${AndIf} $3 != "0.0.0.0"
  \${AndIf} \${FileExists} "$4\\$3\\msedgewebview2.exe"
    StrCpy $2 1
  \${EndIf}
  \${If} $2 == 0
    SetRegView 64
    ReadRegStr $3 HKLM "${WEBVIEW2_UPDATE_KEY}" "pv"
    ReadRegStr $4 HKLM "${WEBVIEW2_UPDATE_KEY}" "location"
    SetRegView 32
    \${If} $4 == ""
      StrCpy $4 "$PROGRAMFILES64\\Microsoft\\EdgeWebView\\Application"
    \${EndIf}
    \${If} $3 != ""
    \${AndIf} $3 != "0.0.0.0"
    \${AndIf} \${FileExists} "$4\\$3\\msedgewebview2.exe"
      StrCpy $2 1
    \${EndIf}
  \${EndIf}
  \${If} $2 == 0
    ReadRegStr $3 HKLM "${WEBVIEW2_UPDATE_KEY}" "pv"
    ReadRegStr $4 HKLM "${WEBVIEW2_UPDATE_KEY}" "location"
    \${If} $4 == ""
      StrCpy $4 "$PROGRAMFILES32\\Microsoft\\EdgeWebView\\Application"
    \${EndIf}
    \${If} $3 != ""
    \${AndIf} $3 != "0.0.0.0"
    \${AndIf} \${FileExists} "$4\\$3\\msedgewebview2.exe"
      StrCpy $2 1
    \${EndIf}
  \${EndIf}
${clientStateCheck}  \${If} $2 == 0
    ; 静默安装同样必须把「缺运行时」说给人听。/S 下没有页面也没有
    ; 详情窗，这里**不能**用 /SD（它会让消息框在静默模式被直接吞掉）；
    ; 成功路径不会走到这里，因此正常静默安装仍然无人打扰。
    MessageBox MB_YESNO|MB_ICONEXCLAMATION "这台电脑还没有 Microsoft Edge WebView2 运行时（系统 Evergreen 版），${product} 要用它显示界面。$\\r$\\n$\\r$\\n请先安装它，再运行本安装程序：$\\r$\\n${WEBVIEW2_DOWNLOAD_PAGE}$\\r$\\n$\\r$\\n是：现在打开官方下载页；否：退出本次安装。" IDNO atollWebViewMissing
      ExecShell "open" "${WEBVIEW2_DOWNLOAD_PAGE}"
    atollWebViewMissing:
    SetErrorLevel 1
    Quit
  \${EndIf}
`
  // ── 3.0.0 单层迁移要生成的 NSIS 行（仅 2.x FISH Dock → 3.0.0 Atoll） ────
  const legacyKeyDefines = LEGACY_INSTALL_IDS
    .map((id, index) => `!define LEGACY_UNINSTALL_${index + 1} "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${id}"`)
    .join('\n')
  // 旧主程序对应的 Run 值文本：只认「本安装目录 + 我们自己的 2.x 旧文件名」这几种写法，
  // 精确匹配，绝不做子串搜索 —— 免得删掉别的程序写的同名值。
  const legacyRunForms = LEGACY_EXE_NAMES.flatMap(name => [
    `"$INSTDIR\\${name}"`,
    `"$INSTDIR\\${name}" ${LEGACY_AT_LOGIN_ARGS}`,
    `"$INSTDIR\\${name}" ${AT_LOGIN_ARGS}`,
  ])
  const legacyRunLines = legacyRunForms.map((form, index) => `  ${index ? '${OrIf}' : '${If}'} $1 == '${form}'`).join('\n')
  const legacyRunLines2 = legacyRunForms.map((form, index) => `  ${index ? '${OrIf}' : '${If}'} $2 == '${form}'`).join('\n')
  const legacyKeyLines = LEGACY_INSTALL_IDS.map((id, index) => [
    `  ; 旧卸载表登记项「${id}」：只有它登记的安装位置就是本目录，或显示名是 2.x`,
    '  ; 用过的旧名，才认定属于本产品；别的程序、别的目录的同名登记一概不动。',
    `  ReadRegStr $1 HKCU "\${LEGACY_UNINSTALL_${index + 1}}" "InstallLocation"`,
    `  ReadRegStr $2 HKCU "\${LEGACY_UNINSTALL_${index + 1}}" "DisplayName"`,
    '  ${If} $1 == "$INSTDIR"',
    ...LEGACY_DISPLAY_NAMES.map(name => `  \${OrIf} $2 == '${name}'`),
    `    DeleteRegKey HKCU "\${LEGACY_UNINSTALL_${index + 1}}"`,
    '  ${EndIf}',
  ].join('\n')).join('\n')
  // 卸载段：Run 值指向本安装目录里的哪一个 exe 都算我们的（当前名 + 2.x 旧名）。
  const ownedRunForms = [`"$INSTDIR\\${fileName}" ${AT_LOGIN_ARGS}`, ...legacyRunForms]
  const ownedRunLines = ownedRunForms.map((form, index) => `  ${index ? '${OrIf}' : '${If}'} $0 == '${form}'`).join('\n')
  const legacyExeDeleteLines = LEGACY_EXE_NAMES.map(name => `  Delete "$INSTDIR\\${name}"`).join('\n')
  // 2.x 旧名字的快捷方式：按旧显示名精确删，删完顺手收掉空文件夹。
  const legacyShortcutLines = LEGACY_DISPLAY_NAMES.map(name => [
    `  Delete "$SMPROGRAMS\\${name}\\${name}.lnk"`,
    `  Delete "$SMPROGRAMS\\${name}\\卸载 ${name}.lnk"`,
    `  Delete "$SMPROGRAMS\\${name}.lnk"`,
    `  RMDir "$SMPROGRAMS\\${name}"`,
    `  Delete "$DESKTOP\\${name}.lnk"`,
  ].join('\n')).join('\n')
  // 升级时沿用旧卸载表登记的安装位置：新登记名（Atoll）在第一次用 3.0.0 装过之前
  // 并不存在，InstallDirRegKey 读不到，会装出第二份。这里补读 2.x 旧键。
  const legacyInstallDirLines = [
    `  ReadRegStr $1 HKCU "\${LEGACY_UNINSTALL_1}" "InstallLocation"`,
    ...LEGACY_INSTALL_IDS.slice(1).map((id, index) => `  \${If} $1 == ""\n    ReadRegStr $1 HKCU "\${LEGACY_UNINSTALL_${index + 2}}" "InstallLocation"\n  \${EndIf}`),
  ].join('\n')
  const runMigrationLines = legacyRunForms.map((form, index) => `      ${index ? '${OrIf}' : '${If}'} $1 == '${form}'`).join('\n')
  // ── 更新包失败不再下载 Setup 兜底，但失败必须让人看见 ──
  const failureBranch = `    RMDir /r "$StageDir"
    StrCpy $3 "更新未开始：安装程序在改动文件前就停下了。请重试；若反复失败，请运行完整安装包修复。"
    ClearErrors
    FileOpen $1 "$INSTDIR\\update-failed" r
    IfErrors atollUpdateFailedSay
    FileRead $1 $2
    FileClose $1
    Delete "$INSTDIR\\update-failed"
    \${If} $2 == "rolled-back"
      StrCpy $3 "更新未完成：本次改动已回滚，旧版本文件已恢复。请重试；若仍失败，请运行完整安装包修复。"
    \${ElseIf} $2 == "rollback-failed"
      StrCpy $3 "更新未完成，且自动回滚尚未成功。请不要删除安装目录，直接运行完整安装包修复（会沿用原安装位置）。详情见安装目录里的 install.log。"
    \${ElseIf} $2 == "not-written"
      StrCpy $3 "更新未开始：安装目录里的文件没有被改动。请重试；若反复失败，请运行完整安装包修复。"
    \${EndIf}
    atollUpdateFailedSay:
    MessageBox MB_OK|MB_ICONSTOP "$3"
    SetErrorLevel 1
    Abort`
  const welcomeTitle = updating ? `欢迎更新 ${product}` : `欢迎安装 ${product}`
  const paragraph = lines => lines.join('$\\r$\\n$\\r$\\n')
  const welcomeText = updating
    ? paragraph([`这次装的是增量更新包：只包含相对 ${version} 之前版本的变更，体积小、装得快。`,
      '点「下一步」开始；中途失败会整体回滚，旧版本始终可以继续使用。'])
    : paragraph([`把 ${product} ${version} 装到这台电脑上。`,
      '她是一个常驻桌面的小助手：随时在、不打断，账号与设置在安装后自己配。'])
  const finishText = updating
    ? '更新完成。你原来的账号、设置、插件与数据都还在原处。'
    : '装好了。她会在桌面右下角开始工作；要开机自动启动，在设置里打开「登录时启动」。'
  const confirmText = `卸载会删掉程序与运行资源，但保留 %LOCALAPPDATA%\\${HOME_DIRECTORY} 与 %USERPROFILE%\\${DATA_DIRECTORY} 里的账号、设置、插件与数据；重新安装后会继续沿用。`
  return `; 由 scripts/installer.mjs 生成，请勿手改。
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!define PRODUCT ${quote(product)}
!define VERSION ${quote(version)}
!define PUBLISHER ${quote(publisher)}
!define APPFILE ${quote(windowsPath(app))}
!define RESOURCES ${quote(windowsPath(resources))}
!define OWNERSHIP ${quote(windowsPath(installManifest))}
!define UPDATER ${quote(windowsPath(path.join(root, 'scripts/install-update.cjs')))}
!define STOPPER ${quote(windowsPath(path.join(root, 'scripts/install-stop.ps1')))}
!define UNINSTALL_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${INSTALL_ID}"
!define RUN_KEY "${RUN_KEY}"
!define APPROVED_KEY "${APPROVED_KEY}"
!define RUN_NAME "${RUN_NAME}"
!define LEGACY_RUN_NAME "${LEGACY_RUN_NAME}"
${legacyKeyDefines}

Name "\${PRODUCT}"
OutFile ${quote(windowsPath(outFile))}
InstallDir "$LOCALAPPDATA\\Programs\\\${PRODUCT}"
InstallDirRegKey HKCU "\${UNINSTALL_KEY}" "InstallLocation"
RequestExecutionLevel user
Var StageSeed
Var StageName
Var StageDir
Var HomeMigrationFailed
Var LegacyDefaultDir
SetCompressor /SOLID lzma
SetCompressorDictSize 32
ShowInstDetails show
ShowUninstDetails show
BrandingText "\${PRODUCT} \${VERSION}"

; 升级时读取 2.x 旧卸载表登记的安装位置（Uninstall\\FISH Dock）：
; - 若旧位置是 2.x 默认目录（$LOCALAPPDATA\\Programs\\FISH Dock），3.0.0 改用新默认目录
;   $LOCALAPPDATA\\Programs\\Atoll，并记住旧路径，安装完成后自动收尾清理旧目录；
; - 若旧位置是用户自定义路径，继续原地覆盖升级。
Function .onInit
  StrCpy $LegacyDefaultDir ""
  ReadRegStr $1 HKCU "\${UNINSTALL_KEY}" "InstallLocation"
  \${If} $1 == ""
${legacyInstallDirLines}
    \${If} $1 != ""
    \${AndIf} \${FileExists} "$1\\*.*"
      \${If} $1 == "$LOCALAPPDATA\\Programs\\${LEGACY_RUN_NAME}"
        StrCpy $LegacyDefaultDir $1
      \${Else}
        StrCpy $INSTDIR $1
      \${EndIf}
    \${EndIf}
  \${EndIf}
${webviewCheck}FunctionEnd

VIProductVersion "\${VERSION}.0"
VIAddVersionKey "ProductName" "\${PRODUCT}"
VIAddVersionKey "ProductVersion" "\${VERSION}"
; 少写 FileVersion 时 makensis 会对每个语言报 9100 警告，读文件属性的工具也拿不到版本号。
VIAddVersionKey "FileVersion" "\${VERSION}"
VIAddVersionKey "CompanyName" "\${PUBLISHER}"
VIAddVersionKey "FileDescription" "\${PRODUCT} 安装程序"
VIAddVersionKey "LegalCopyright" "\${PUBLISHER}"

!define MUI_ICON ${quote(windowsPath(icon))}
!define MUI_UNICON ${quote(windowsPath(icon))}
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\\${fileName}"
!define MUI_FINISHPAGE_RUN_TEXT "启动 \${PRODUCT}"
!define MUI_FINISHPAGE_TITLE "已完成 \${PRODUCT} ${updating ? '更新' : '安装'}"
!define MUI_FINISHPAGE_TEXT "${finishText}"
!define MUI_WELCOMEPAGE_TITLE "${welcomeTitle}"
!define MUI_WELCOMEPAGE_TEXT "${welcomeText}"
!define MUI_UNCONFIRMPAGE_TEXT_TOP "${confirmText}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Section "\${PRODUCT}" SecInstall
  SectionIn RO
  InitPluginsDir
  SetOutPath "$PLUGINSDIR\\bootstrap"
  File /oname=node.exe "\${RESOURCES}\\node\\node.exe"
  CreateDirectory "$INSTDIR"
  GetTempFileName $StageSeed "$INSTDIR"
  Delete "$StageSeed"
  \${GetFileName} "$StageSeed" $StageName
  StrCpy $StageDir "$INSTDIR\\.atoll-stage-$StageName"
  CreateDirectory "$StageDir"
  SetOutPath "$StageDir"
  File "\${APPFILE}"
  File /oname=install-manifest.json "\${OWNERSHIP}"
  File /oname=install-update.cjs "\${UPDATER}"
  File /oname=install-stop.ps1 "\${STOPPER}"
  SetOutPath "$StageDir\\resources"
${payloadLines}
  DetailPrint "校验发行文件并事务更新本安装..."
  ; 上一次失败留下的标记不能带进这一次；本次的结果由本次重新写。
  Delete "$INSTDIR\\update-failed"
  ; 带上 ${MIGRATE_HOME_FLAG}，install-update.cjs 才会在文件事务提交之后执行单层用户数据迁移：
  ;   1) %LOCALAPPDATA%\\${LEGACY_HOME_DIRECTORY} → %LOCALAPPDATA%\\${HOME_DIRECTORY}
  ;   2) %USERPROFILE%\\${LEGACY_DATA_DIRECTORY} → %USERPROFILE%\\${DATA_DIRECTORY}（含官方插件目录与归属转换）
  ; 整树盘点 → 复制/转换 → 逐文件 SHA-256 核对 → 清单对齐 → 确认无误后自动静默清除旧目录。
  nsExec::ExecToLog '"$PLUGINSDIR\\bootstrap\\node.exe" "$StageDir\\install-update.cjs" "$StageDir" "$INSTDIR" ${MIGRATE_HOME_FLAG}'
  Pop $0
  ; 这个标记要在暂存目录被删掉之前读出来：更新失败那条分支同样会把暂存目录整份
  ; 删掉，读晚了（或者等失败分支走完再读）就什么也读不到。
  StrCpy $HomeMigrationFailed 0
  IfFileExists "$StageDir\\home-migration-failed" 0 +2
    StrCpy $HomeMigrationFailed 1
  \${If} $0 != 0
${failureBranch}
  \${EndIf}
  SetOutPath "$INSTDIR"
  RMDir /r "$StageDir"

  ; 用户数据迁移没做成，不回滚已经装好的程序：旧目录一个字节都没动，账号与设置都还在。
  ; 只把话说清楚 —— 完全退出程序后重跑一次安装程序就能补上。
  \${If} $HomeMigrationFailed == 1
    DetailPrint "用户数据迁移未完成：旧目录已原样保留，细节见安装目录里的 install.log"
    MessageBox MB_OK|MB_ICONEXCLAMATION "用户数据没能迁到新的目录，旧目录已原样保留（账号、设置、插件与 WebView 数据都还在）。请从托盘完全退出 \${PRODUCT}，再重新运行一次安装程序。" /SD IDOK
  \${EndIf}

  ; ── 3.0.0 单层清理档：2.x FISH Dock 留下的东西 ───────────────────────────
  ; 新版本已经事务提交，旧 exe 一律不留（删旧建新）。
  DetailPrint "清理旧版本留下的文件与登记..."
${legacyExeDeleteLines}
${legacyShortcutLines}

  ; 指向旧 exe 的「开机自动启动」值已经启动不了任何东西：连它在任务管理器
  ; 「启动应用」里的同名标记一起清掉。只按精确值匹配本安装目录里的旧主程序，
  ; 别的安装、别的程序写的值一概不动；指向当前主程序的那条值是用户的选择，保留。
  ReadRegStr $1 HKCU "\${RUN_KEY}" "\${RUN_NAME}"
${legacyRunLines}
    DeleteRegValue HKCU "\${RUN_KEY}" "\${RUN_NAME}"
    DeleteRegValue HKCU "\${APPROVED_KEY}" "\${RUN_NAME}"
  \${EndIf}

  ; 2.x 旧发行名 ${LEGACY_RUN_NAME} 的「开机自动启动」项。只有它指向本安装目录里的旧
  ; 主程序时才搬到新名下（连 StartupApproved 的旧标记一起清，否则新名会被它
  ; “看起来关着”）；指向别的程序原样保留，只在这里说一句。
  ReadRegStr $1 HKCU "\${RUN_KEY}" "\${RUN_NAME}"
  \${If} $1 == ""
    ReadRegStr $1 HKCU "\${RUN_KEY}" "\${LEGACY_RUN_NAME}"
${runMigrationLines}
      WriteRegStr HKCU "\${RUN_KEY}" "\${RUN_NAME}" '"$INSTDIR\\${fileName}" ${AT_LOGIN_ARGS}'
      DeleteRegValue HKCU "\${APPROVED_KEY}" "\${LEGACY_RUN_NAME}"
      DeleteRegValue HKCU "\${RUN_KEY}" "\${LEGACY_RUN_NAME}"
      DetailPrint "开机自动启动已从旧名字 ${LEGACY_RUN_NAME} 迁到 \${RUN_NAME}"
    \${ElseIf} $1 != ""
      DetailPrint "旧的 ${LEGACY_RUN_NAME} 自启动项指向别的程序，已原样保留"
    \${EndIf}
  \${EndIf}

${legacyKeyLines}

  ; 若从 2.x 默认安装目录（Programs\\FISH Dock）迁到新默认目录（Programs\\Atoll），
  ; 在新目录安装成功后自动停掉旧目录进程，并按旧归属清单白名单清理受管文件与空目录。
  \${If} $LegacyDefaultDir != ""
  \${AndIf} $LegacyDefaultDir != $INSTDIR
    nsExec::ExecToLog '"$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\\install-stop.ps1" -InstallRoot "$LegacyDefaultDir"'
    Pop $0
    nsExec::ExecToLog '"$PLUGINSDIR\\bootstrap\\node.exe" "$INSTDIR\\install-update.cjs" --cleanup-legacy-dir "$LegacyDefaultDir"'
    Pop $0
  \${EndIf}

  ; 清理可能残留的 ProductName 键，只用 DisplayName + DisplayVersion。
  DeleteRegValue HKCU "\${UNINSTALL_KEY}" "ProductName"

  CreateDirectory "$SMPROGRAMS\\\${PRODUCT}"
  CreateShortCut "$SMPROGRAMS\\\${PRODUCT}\\\${PRODUCT}.lnk" "$INSTDIR\\${fileName}" "" "$INSTDIR\\${fileName}" 0
  CreateShortCut "$SMPROGRAMS\\\${PRODUCT}\\卸载 \${PRODUCT}.lnk" "$INSTDIR\\uninstall.exe"
  ; 桌面快捷方式改成可选段（见下面的 Section "桌面快捷方式"），这里只先写「没建」，
  ; 勾了的话由那个段把记录改回 1；卸载按这条记录决定删不删。
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "DesktopShortcut" 0

  WriteUninstaller "$INSTDIR\\uninstall.exe"

  ; 卸载入口：Windows「设置 → 应用」里能看到，安装位置也记在这里。
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayName" "\${PRODUCT}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayVersion" "\${VERSION}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "Publisher" "\${PUBLISHER}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\\${fileName}"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\\uninstall.exe"'
  WriteRegStr HKCU "\${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\\uninstall.exe" /S'
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "EstimatedSize" ${kilobytes}

  ; 应用内静默更新带 /RELAUNCH 参数时，提交与登记完成后自动拉起新版主程序；
  ; 纯 /S 静默部署不带 /RELAUNCH 时保持静默退出。
  \${GetParameters} $R0
  ClearErrors
  \${GetOptions} $R0 "/RELAUNCH" $R1
  \${IfNot} \${Errors}
    Exec '"$INSTDIR\\${fileName}"'
  \${EndIf}
SectionEnd

; 桌面快捷方式可选。安装包默认勾选；更新包默认不勾（老用户桌面通常已有，
; 不重复建、也不覆盖用户自己换过图标的那个）。/o = 默认不选，静默安装同样不建。
${updating ? 'Section /o "桌面快捷方式" SecDesktop' : 'Section "桌面快捷方式" SecDesktop'}
  CreateShortCut "$DESKTOP\\\${PRODUCT}.lnk" "$INSTDIR\\${fileName}" "" "$INSTDIR\\${fileName}" 0
  WriteRegDWORD HKCU "\${UNINSTALL_KEY}" "DesktopShortcut" 1
SectionEnd

Section "Uninstall"
  ; 只删安装器放下的东西：快捷方式、资源文件、主程序、卸载器。
  Delete "$SMPROGRAMS\\\${PRODUCT}\\\${PRODUCT}.lnk"
  Delete "$SMPROGRAMS\\\${PRODUCT}\\卸载 \${PRODUCT}.lnk"
  RMDir "$SMPROGRAMS\\\${PRODUCT}"
  ; 桌面快捷方式只有安装时真的建过才删——用户自己建的同名快捷方式不碰。
  ReadRegDWORD $3 HKCU "\${UNINSTALL_KEY}" "DesktopShortcut"
  \${If} $3 == "1"
    Delete "$DESKTOP\\\${PRODUCT}.lnk"
  \${EndIf}

  ; 指向本安装的「开机自动启动」值一并清掉，免得登录时去启动一个已删除的程序。
  ; 值名是新的 ${RUN_NAME}，同时兜 2.x 旧名 ${LEGACY_RUN_NAME}，匹配的写法覆盖当前主程序名与旧主程序名；
  ; 连任务管理器「启动应用」里的同名标记一起删，不留一条指不到程序的记录。
  ; 别的安装、别的程序写的同名值一概不碰（精确匹配整个值文本）。
  ReadRegStr $0 HKCU "\${RUN_KEY}" "\${RUN_NAME}"
${ownedRunLines}
    DeleteRegValue HKCU "\${RUN_KEY}" "\${RUN_NAME}"
    DeleteRegValue HKCU "\${APPROVED_KEY}" "\${RUN_NAME}"
  \${EndIf}

  ReadRegStr $2 HKCU "\${RUN_KEY}" "\${LEGACY_RUN_NAME}"
${legacyRunLines2}
    DeleteRegValue HKCU "\${RUN_KEY}" "\${LEGACY_RUN_NAME}"
    DeleteRegValue HKCU "\${APPROVED_KEY}" "\${LEGACY_RUN_NAME}"
  \${EndIf}

  ; 计划任务的名字里带着用户 SID，卸载器拼不出来：让本安装的程序自己去比对
  ; 「Atoll at logon-<SID>」与 2.x 的「FISH Dock at logon-<SID>」指向的是不是
  ; 这个安装目录里的 exe，是才删。别的安装、别的程序的任务一律不碰。
  ; 必须排在删除主程序之前——删了就问不了了。
  ; 清理失败也不中断卸载：那条任务由程序下次启动时按现状自愈。
  DetailPrint "清理本安装的「开机自动启动」任务..."
  nsExec::ExecToLog '"$INSTDIR\\${fileName}" ${CLEANUP_FLAG}'
  Pop $0
  \${If} $0 != 0
    DetailPrint "登录任务清理未成功（$0）：安装目录删除后它不会再启动任何程序"
  \${EndIf}

${deleteLines}
${directoryLines}
  RMDir "$INSTDIR\\resources"
  Delete "$INSTDIR\\${fileName}"
  ; 2.x 旧主程序兜底清理 —— 卸载后安装目录里不该留下任何一个能启动的主程序。
${legacyExeDeleteLines}
  Delete "$INSTDIR\\uninstall.exe"
  Delete "$INSTDIR\\install-manifest.json"
  Delete "$INSTDIR\\install-state.json"
  Delete "$INSTDIR\\install-update.cjs"
  Delete "$INSTDIR\\install-stop.ps1"
  ; 更新器写在安装目录里的详情日志（install-update.cjs，UTF-8）：不留下一份。
  Delete "$INSTDIR\\install.log"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "\${UNINSTALL_KEY}"
  ; 卸载表里的旧登记项：安装时按归属清过一遍，卸载再兜一次底。
${legacyKeyLines}

  ; 账号、密钥、用量、设置、插件与 WebView 用户数据在 %LOCALAPPDATA%\\${HOME_DIRECTORY} 与 %USERPROFILE%\\${DATA_DIRECTORY}：
  ; 默认卸载不删除它们，重新安装后仍沿用原来的位置。
  DetailPrint "已保留用户数据：%LOCALAPPDATA%\\${HOME_DIRECTORY} 与 %USERPROFILE%\\${DATA_DIRECTORY}"
SectionEnd

; 组件页的说明文字（勾选项右侧的次级色小字）。
!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT \${SecInstall} "${product} 本体、运行资源与卸载入口，必需。"
  !insertmacro MUI_DESCRIPTION_TEXT \${SecDesktop} "在桌面放一个 ${product} 快捷方式；取消就不建，开始菜单里照样能启动。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END
`
}

export async function writeOwnershipManifest(app, resources, files, output, version) {
  const inputs = [[path.basename(app), app], ...files.map(name => ['resources/' + name, path.join(resources, name)]),
    ['install-update.cjs', path.join(root, 'scripts/install-update.cjs')], ['install-stop.ps1', path.join(root, 'scripts/install-stop.ps1')]]
  const records = []
  for (const [name, source] of inputs) { const bytes = await fs.readFile(source); records.push({path:name, bytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex')}) }
  const manifest = {schema:1, product:PRODUCT, version, files:records}
  await fs.writeFile(output, JSON.stringify(manifest, null, 2))
  return manifest
}

/// 一次构建：读资源清单、生成 .nsi、调用 makensis。
/// 更新包的载荷 = 相对基线「新增或内容变了」的文件。
export function payloadPaths(files, baselineFiles) {
  const previous = new Map(baselineFiles.map(f => [f.path, f]))
  return files.filter(f => { const old = previous.get(f.path); return !old || old.bytes !== f.bytes || old.sha256 !== f.sha256 }).map(f => f.path)
}
export async function buildInstaller({ version, app, resources, outFile, makensis, product, publisher, baselineManifest }) {
  if (!makensis) throw new Error('需要 makensis（NSIS 3）的路径')
  makensis = stageMakensis(makensis)
  const files = await resourceFiles(resources)
  const directories = await resourceDirectories(resources)
  const total = (await Promise.all(files.map(name => fs.stat(path.join(resources, name))))).reduce((n, s) => n + s.size, 0)
  const appStat = await fs.stat(app)
  const target = path.resolve(outFile)
  await fs.mkdir(path.dirname(target), { recursive: true })
  const installManifest = path.join(path.dirname(target), `install-manifest-${version}.json`)
  const ownership = await writeOwnershipManifest(app, resources, files, installManifest, version)
  let payloadFiles = null
  if (baselineManifest) {
    const baseline = JSON.parse(await fs.readFile(baselineManifest, 'utf8'))
    if (baseline.schema !== 1 || ![PRODUCT, LEGACY_RUN_NAME].includes(baseline.product) || !Array.isArray(baseline.files)) throw Error('精简更新的基础清单无效')
    ownership.payload = payloadPaths(ownership.files, baseline.files)
    payloadFiles = ownership.payload.filter(p => p.startsWith('resources/')).map(p => p.slice(10))
    await fs.writeFile(installManifest, JSON.stringify(ownership, null, 2))
  }
  const script = installerScript({
    version, app: path.resolve(app), resources: path.resolve(resources), outFile: target,
    files, directories, product, publisher, payloadFiles, estimatedBytes: total + appStat.size, installManifest,
  })
  await fs.mkdir(path.dirname(target), { recursive: true })
  const scriptPath = path.join(path.dirname(target), `${path.basename(target, '.exe')}.nsi`)
  await fs.writeFile(scriptPath, scriptSource(script))
  const result = spawnSync(makensis, ['/V2', scriptPath], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`makensis 失败（${result.status}）：脚本 ${scriptPath}`)
  const built = await fs.stat(target)
  return { outFile: target, scriptPath, bytes: built.size, files: files.length }
}

/// 找离线工具（如 NSIS）。**可配优先**：ATOLL_TOOL_DIR（工具根）> 已知 Medium IL 位置
/// > 逐级向上的 .tools 兜底。
export function findTool(relative) {
  const envDir = process.env.ATOLL_TOOL_DIR
  if (envDir) {
    const candidate = path.join(envDir, relative)
    if (existsSync(candidate)) return candidate
  }
  if (/makensis/i.test(relative)) {
    const candidates = [
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'AtollShip', 'nsis-3.13', 'makensis.exe') : '',
      'C:\\Program Files (x86)\\NSIS\\makensis.exe',
      'C:\\Program Files\\NSIS\\makensis.exe',
    ]
    for (const known of candidates) {
      if (known && existsSync(known)) return known
    }
  }
  let directory = root
  for (;;) {
    const candidate = path.join(directory, '.tools', relative)
    if (existsSync(candidate)) return candidate
    const parent = path.dirname(directory)
    if (parent === directory) return path.join(root, '.tools', relative)
    directory = parent
  }
}

/// 只要 makensis 自己躺在含非 ASCII 字符的路径里，它最后一步写出安装包时必然失败
/// （`Can't open output file`，退出码 1）。这里把整棵 NSIS 工具树
/// 暂存到纯 ASCII 的临时目录再用；工具本来就在 ASCII 路径上时原样返回。
const ASCII_PATH = /^[\x20-\x7e]+$/

export function stageMakensis(tool, temporary = os.tmpdir()) {
  if (!tool) throw new Error('需要 makensis（NSIS 3）的路径')
  if (ASCII_PATH.test(tool) && ASCII_PATH.test(temporary)) return tool
  const parent = path.dirname(tool)
  const source = path.basename(parent).toLowerCase() === 'bin' ? path.dirname(parent) : parent
  const staged = path.join(temporary, `atoll-nsis-${createHash('sha1').update(source).digest('hex').slice(0, 12)}`, path.basename(source))
  const stagedTool = path.join(staged, path.relative(source, tool))
  if (!ASCII_PATH.test(stagedTool)) return tool
  if (!existsSync(stagedTool)) copyTree(source, staged)
  return stagedTool
}

/// 逐层复制一棵目录树。不用 fs.cpSync：源路径带中文时在 Windows 上可能异常。
function copyTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name)
    if (entry.isDirectory()) copyTree(source, target)
    else if (entry.isFile()) copyFileSync(source, target)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = name => args[args.indexOf(`--${name}`) + 1]
  const needed = ['app', 'resources', 'version', 'out'].filter(name => !args.includes(`--${name}`))
  if (needed.length) throw new Error(`缺少参数：${needed.map(n => `--${n}`).join(', ')}；用法：node scripts/installer.mjs --app <Atoll.exe> --resources <resources> --version <version> --out <setup.exe> [--makensis <makensis.exe>]`)
  const makensisTool = option('makensis') ?? process.env.ATOLL_MAKENSIS ?? findTool('nsis-3.13/makensis.exe')
  if (!existsSync(makensisTool)) throw new Error(`找不到 makensis：${makensisTool}；设 ATOLL_MAKENSIS 或把 NSIS 复制到 %LOCALAPPDATA%\\AtollShip\\nsis-3.13`)
  const makensis = stageMakensis(makensisTool)
  const result = await buildInstaller({
    version: option('version'),
    app: path.resolve(option('app')),
    resources: path.resolve(option('resources')),
    outFile: path.resolve(option('out')),
    makensis,
    baselineManifest: args.includes('--baseline') ? path.resolve(option('baseline')) : undefined,
  })
  console.log(JSON.stringify(result, null, 2))
}
