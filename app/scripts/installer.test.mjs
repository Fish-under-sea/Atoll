// 安装包脚本的生成规则：验证生成出来的 NSIS 脚本把「装什么、装到哪、怎么卸、
// 单层 2.x FISH Dock → 3.0.0 Atoll 迁移」说清楚，并且卸载只动安装器自己放下的文件。
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, writeFile, rm, readFile, stat } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  installerScript, resourceDirectories, resourceFiles, scriptSource, writeOwnershipManifest, REQUIRED, findTool, stageMakensis, buildInstaller,
  PRODUCT, INSTALL_ID, EXE_NAME, PUBLISHER, RUN_NAME, RUN_KEY, APPROVED_KEY, AT_LOGIN_ARGS, CLEANUP_FLAG,
  LEGACY_RUN_NAME, LEGACY_AT_LOGIN_ARGS, LEGACY_EXE_NAMES, LEGACY_INSTALL_IDS, LEGACY_DISPLAY_NAMES,
  LEGACY_HOME_DIRECTORY, HOME_DIRECTORY, LEGACY_DATA_DIRECTORY, DATA_DIRECTORY, MIGRATE_HOME_FLAG, payloadPaths,
  WEBVIEW2_RUNTIME_GUID, WEBVIEW2_UPDATE_KEY, WEBVIEW2_DOWNLOAD_PAGE,
} from './installer.mjs'

const updater = createRequire(import.meta.url)('./install-update.cjs')
const nativeInstallerSkip = process.platform !== 'win32' || process.env.ATOLL_ISOLATED_INSTALL_TESTS !== '1'
  ? '原生安装器测试仅限隔离机器，需显式设置 ATOLL_ISOLATED_INSTALL_TESTS=1'
  : false

import { REQUIRED as RUNTIME_REQUIRED, writeManifest } from './prepare-installer.mjs'

test('安装器与运行资源必需清单一致且不预装业务插件', () => {
  assert.deepEqual(REQUIRED, RUNTIME_REQUIRED)
  assert.equal(REQUIRED.some(name => name.startsWith('ofm/')), false)
  assert.equal(REQUIRED.some(name => name.startsWith('windhawk/')), false, 'REQUIRED 里不许再有 windhawk/*')
})

test('更新包基线校验：覆盖历史基线文件，增量载荷只含变更或新增文件', async () => {
  const baseline = JSON.parse(await readFile(new URL('./baselines/install-manifest-2.1.0.json', import.meta.url), 'utf8'))
  assert.equal(baseline.schema, 1)
  assert.ok([PRODUCT, LEGACY_RUN_NAME].includes(baseline.product))
  assert.equal(baseline.version, '2.1.0')
  assert.equal(baseline.files.some(f => f.path.startsWith('resources/windhawk/')), false)
  const legacy = baseline.files.find(f => f.path === 'resources/licenses/runtime-sources.json')
  assert.ok(legacy)
  const same = baseline.files.find(f => f.path === 'resources/node/node.exe')
  const current = [
    { path: 'Atoll.exe', bytes: 1, sha256: 'a' },
    { path: legacy.path, bytes: legacy.bytes, sha256: 'changed-in-3.0.0' },
    { path: same.path, bytes: same.bytes, sha256: same.sha256 },
  ]
  assert.deepEqual(payloadPaths(current, baseline.files).sort(), ['Atoll.exe', legacy.path].sort())
})

const makensisTool = () => stageMakensis(process.env.ATOLL_MAKENSIS || findTool('nsis-3.13/makensis.exe'))

const LISTED = [...REQUIRED, 'licenses/NOTICE.txt']
const EMPTY = 'node/node_modules/npm/tap-snapshots/workspaces/arborist'

function noise(bytes) {
  const buffer = Buffer.alloc(bytes)
  let state = 0x9e3779b9
  for (let i = 0; i < bytes; i += 1) {
    state = (state * 1664525 + 1013904223) >>> 0
    buffer[i] = state >>> 24
  }
  return buffer
}

async function fakeResources() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'atoll-nsi-'))
  const resources = path.join(dir, 'resources')
  for (const name of LISTED) {
    await mkdir(path.dirname(path.join(resources, name)), { recursive: true })
    await writeFile(path.join(resources, name), name === 'node/node.exe' ? noise(400_000) : `${name}\n`)
  }
  await mkdir(path.join(resources, EMPTY), { recursive: true })
  const files = LISTED.map(name => ({ path: name }))
  await writeFile(path.join(resources, 'manifest.json'), JSON.stringify({ schema: 2, files }, null, 2))
  const app = path.join(dir, 'Atoll.exe')
  await writeFile(app, 'MZ fake program')
  return { dir, resources, app, listed: [...LISTED, 'manifest.json'].sort() }
}

async function script(env, extra = {}) {
  const files = await resourceFiles(env.resources)
  const directories = await resourceDirectories(env.resources)
  await writeOwnershipManifest(env.app, env.resources, files, path.join(env.dir, 'install-manifest.json'), '3.0.0')
  return { files, directories, text: installerScript({ version: '3.0.0', app: env.app, resources: env.resources, outFile: path.join(env.dir, 'Setup.exe'), files, directories, ...extra }) }
}

test('资源清单里的每个文件都进安装包，安装到 $INSTDIR\\resources', async () => {
  const env = await fakeResources()
  try {
    const { files, text } = await script(env)
    assert.match(text, /^Unicode true$/m)
    assert.match(text, /SetOutPath "\$StageDir\\resources"/)
    assert.match(text, /install-update\.cjs/)
    assert.match(text, /File \/r "\$\{RESOURCES\}\\\*\.\*"/)
    assert.equal(files.length, env.listed.length)
    for (const name of env.listed) assert.ok(files.includes(name), name)
    assert.match(text, /File "\$\{APPFILE\}"/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('允许选安装位置，建立开始菜单与桌面快捷方式，并注册卸载入口', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    assert.match(text, /!define PRODUCT "Atoll"/)
    assert.match(text, /!define MUI_ICON ".*Atoll-Windows\.ico"/)
    assert.match(text, /!define MUI_UNICON ".*Atoll-Windows\.ico"/)
    assert.match(text, /!insertmacro MUI_PAGE_DIRECTORY/)
    assert.match(text, /InstallDir "\$LOCALAPPDATA\\Programs\\\$\{PRODUCT\}"/)
    assert.match(text, /InstallDirRegKey HKCU "\$\{UNINSTALL_KEY\}" "InstallLocation"/)
    assert.match(text, /CreateShortCut "\$SMPROGRAMS\\\$\{PRODUCT\}\\\$\{PRODUCT\}\.lnk" "\$INSTDIR\\Atoll\.exe"/)
    assert.match(text, /CreateShortCut "\$DESKTOP\\\$\{PRODUCT\}\.lnk" "\$INSTDIR\\Atoll\.exe"/)
    assert.match(text, /CreateShortCut "\$SMPROGRAMS\\\$\{PRODUCT\}\\卸载 \$\{PRODUCT\}\.lnk" "\$INSTDIR\\uninstall\.exe"/)
    assert.match(text, /WriteUninstaller "\$INSTDIR\\uninstall\.exe"/)
    assert.match(text, /Uninstall\\Atoll/)
    assert.match(text, /WriteRegStr HKCU "\$\{UNINSTALL_KEY\}" "UninstallString" '"\$INSTDIR\\uninstall\.exe"'/)
    assert.match(text, /WriteRegStr HKCU "\$\{UNINSTALL_KEY\}" "DisplayVersion" "\$\{VERSION\}"/)
    assert.match(text, /WriteRegStr HKCU "\$\{UNINSTALL_KEY\}" "InstallLocation" "\$INSTDIR"/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('卸载只删安装器放下的文件，绝不递归删除目录、绝不碰用户数据', async () => {
  const env = await fakeResources()
  try {
    const { files, text } = await script(env)
    const uninstall = text.slice(text.indexOf('Section "Uninstall"'))
    assert.doesNotMatch(uninstall, /RMDir \/r/i, '卸载不得递归删目录')
    assert.doesNotMatch(uninstall, /Atoll\\data|Atoll\\webview|mail-secrets|channel-credentials|channel-pack/, '账号、密钥与 WebView 数据不在安装目录里，卸载不得删除它们')
    const inner = [...uninstall.matchAll(/^\s*Delete "(\$INSTDIR\\[^"]+)"/gm)].map(m => m[1].replace(/^\$INSTDIR\\/, '').replace(/\\/g, '/'))
    const owned = new Set(['Atoll.exe', ...LEGACY_EXE_NAMES, 'uninstall.exe', 'install-manifest.json', 'install-state.json', 'install-update.cjs', 'install-stop.ps1', 'install.log', ...files.map(name => `resources/${name}`)])
    for (const name of inner) assert.ok(owned.has(name), `卸载删除了安装器没放下的文件：${name}`)
    for (const name of files) assert.ok(inner.includes(`resources/${name}`), `卸载漏掉了：${name}`)
    const outside = [...uninstall.matchAll(/^\s*(?:Delete|RMDir) "([^"]+)"/gm)].map(m => m[1]).filter(name => name !== '$INSTDIR' && !name.startsWith('$INSTDIR\\'))
    for (const name of outside) assert.match(name, /^\$(SMPROGRAMS|DESKTOP)\\\$\{PRODUCT\}(\.lnk|\\\$\{PRODUCT\}\.lnk|\\卸载 \$\{PRODUCT\}\.lnk)?$/, name)
    const removed = [...uninstall.matchAll(/^\s*RMDir "(.+)"$/gm)].map(m => m[1]).filter(name => name === '$INSTDIR' || name.startsWith('$INSTDIR\\'))
    for (const name of removed) assert.match(name, /^\$INSTDIR(\\resources(\\.+)?)?$/, name)
    assert.ok(removed.includes('$INSTDIR\\resources\\node\\node_modules\\npm\\tap-snapshots\\workspaces\\arborist'))
    assert.ok(!removed.includes('$INSTDIR\\resources\\node\\include'))
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('卸载前先让本安装的程序清掉属于自己的登录任务，且清理排在删除主程序之前', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    const uninstall = text.slice(text.indexOf('Section "Uninstall"'))
    const call = uninstall.indexOf(CLEANUP_FLAG)
    assert.ok(call > 0, `卸载段没有让程序清理登录任务（${CLEANUP_FLAG}）`)
    assert.match(uninstall, /nsExec::ExecToLog[^\n]*\$INSTDIR\\Atoll\.exe"/, '清理要用安装目录里的这个 exe 跑')
    const beforeProgram = uninstall.indexOf('Delete "$INSTDIR\\Atoll.exe"')
    assert.ok(beforeProgram > 0, '卸载段应当删除主程序')
    assert.ok(call < beforeProgram, '清理必须排在删除主程序之前')
    assert.match(uninstall, /ExecToLog[^\n]*\n\s*Pop \$0/)
    assert.doesNotMatch(uninstall, /schtasks/i)
    assert.doesNotMatch(text, /\/Delete\b/i)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('资源里的空目录也要清掉，否则卸载后留下一串空壳文件夹', async () => {
  const env = await fakeResources()
  try {
    const { directories, text } = await script(env)
    const expected = EMPTY.replace(/\//g, '\\')
    assert.ok(directories.includes(EMPTY))
    assert.match(text, new RegExp(`^  RMDir "\\$INSTDIR\\\\resources\\\\${expected.replace(/\\/g, '\\\\')}"$`, 'm'))
    const uninstall = text.slice(text.indexOf('Section "Uninstall"'))
    const removed = [...uninstall.matchAll(/^\s*RMDir "(.+)"$/gm)].map(m => m[1])
    const parts = expected.split('\\')
    for (let i = 1; i <= parts.length; i += 1) {
      assert.ok(removed.includes(`$INSTDIR\\resources\\${parts.slice(0, i).join('\\')}`), `缺少目录：${parts.slice(0, i).join('\\')}`)
    }
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('Setup 在开始安装前检测系统 Evergreen WebView2，缺了就提示官方下载页并中止', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    const init = text.slice(text.indexOf('Function .onInit'), text.indexOf('FunctionEnd', text.indexOf('Function .onInit')))
    assert.ok(init.length > 0)
    assert.equal(WEBVIEW2_RUNTIME_GUID, '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}')
    assert.equal(WEBVIEW2_UPDATE_KEY, `Software\\Microsoft\\EdgeUpdate\\Clients\\${WEBVIEW2_RUNTIME_GUID}`)
    assert.ok(init.includes(WEBVIEW2_RUNTIME_GUID))
    assert.match(init, /ReadRegStr \$3 HKCU "Software\\Microsoft\\EdgeUpdate\\Clients\\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5\}" "pv"/)
    assert.match(init, /SetRegView 64\r?\n\s*ReadRegStr \$3 HKLM/)
    assert.match(init, /SetRegView 32/)
    assert.equal((init.match(/ReadRegStr \$3 HKLM/g) || []).length, 2)
    assert.match(init, /\$3 != ""/)
    assert.match(init, /\$3 != "0\.0\.0\.0"/)
    assert.match(init, /\$\{FileExists\} "\$4\\\$3\\msedgewebview2\.exe"/)
    assert.match(init, /MessageBox MB_YESNO\|MB_ICONEXCLAMATION[^\n]*WebView2 运行时/)
    assert.match(init, /Atoll 要用它显示界面/)
    assert.ok(init.includes(WEBVIEW2_DOWNLOAD_PAGE))
    assert.match(init, /ExecShell "open" "https:\/\/developer\.microsoft\.com\/microsoft-edge\/webview2\/"/)
    assert.match(init, /SetErrorLevel 1\r?\n\s*Quit/)
    assert.doesNotMatch(init, /IfSilent/)
    assert.doesNotMatch(init, /MessageBox[^\n]*\/SD/)
    assert.ok(text.indexOf('Function .onInit') < text.indexOf('!insertmacro MUI_PAGE_WELCOME'))
    assert.ok(text.indexOf('Function .onInit') < text.indexOf('Section "${PRODUCT}" SecInstall'))
    assert.doesNotMatch(text, /icacls|webview-acl-needed|S-1-15-2-1/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('Update 包不检测、不提示、不安装 WebView2', async () => {
  const env = await fakeResources()
  try {
    const update = (await script(env, { payloadFiles: ['node/node.exe'] })).text
    for (const pattern of [/F3017226-FE2A-4295-8BDF-00C3A9A7E4C5/, /microsoft-edge\/webview2/i, /msedgewebview2/i, /icacls/i, /webview-acl-needed/i]) {
      assert.doesNotMatch(update, pattern, `更新包里不该有：${pattern}`)
    }
    assert.match(update, /SetOutPath "\$StageDir\\resources"/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('资源目录缺少清单或混入清单外文件时拒绝生成安装包', async () => {
  const env = await fakeResources()
  try {
    const manifest = await readFile(path.join(env.resources, 'manifest.json'), 'utf8')
    await rm(path.join(env.resources, 'manifest.json'))
    await assert.rejects(resourceFiles(env.resources), /manifest\.json/)
    await writeFile(path.join(env.resources, 'manifest.json'), manifest)
    await writeFile(path.join(env.resources, 'stranger.txt'), 'not in the manifest\n')
    await assert.rejects(resourceFiles(env.resources), /清单之外/)
    await rm(path.join(env.resources, 'stranger.txt'))
    await rm(path.join(env.resources, 'node/node.exe'))
    await assert.rejects(resourceFiles(env.resources), /node\/node\.exe/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('资源目录里还带着随包固定版 WebView2 时拒绝打包', async () => {
  const env = await fakeResources()
  try {
    await mkdir(path.join(env.resources, 'webview2'), { recursive: true })
    await writeFile(path.join(env.resources, 'webview2/msedgewebview2.exe'), 'MZ fixed runtime')
    await writeFile(path.join(env.resources, 'licenses/WebView2-Fixed-Version.html'), '<html>fixed terms</html>')
    const manifest = JSON.parse(await readFile(path.join(env.resources, 'manifest.json'), 'utf8'))
    manifest.files.push({ path: 'webview2/msedgewebview2.exe' }, { path: 'licenses/WebView2-Fixed-Version.html' })
    await writeFile(path.join(env.resources, 'manifest.json'), JSON.stringify(manifest))
    await assert.rejects(resourceFiles(env.resources), /不再随包固定版 WebView2/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('写给安装日志的输出只用 ASCII，中文细节另写一份 install.log', async () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'install-update.cjs')
  const text = await readFile(file, 'utf8')
  const shown = [...text.matchAll(/console\.(?:log|error)\(([^;\n]*)/g)].map(m => m[1])
  assert.deepEqual(shown.length, 4, '安装日志的输出点应当只有这些：停止旧进程、report 出口、结果 JSON、失败')
  for (const line of shown) assert.doesNotMatch(line, /[^\x00-\x7f]/, `安装日志里出现了非 ASCII：${line}`)
  assert.match(text, /const ascii = text/)
  for (const line of shown) assert.match(line, /^ascii\(/, `这条输出没过 ascii()：${line}`)
  const say = text.slice(text.indexOf('const SAY = {'), text.indexOf('// 细节日志'))
  assert.ok(say.length > 0)
  for (const str of say.match(/'[^'\n]*'|`[^`\n]*`/g) || []) assert.doesNotMatch(str, /[^\x00-\x7f]/, `SAY 里出现了非 ASCII：${str}`)
  const shape = /^SAY\.\w+\(.*\)$|^SAY\.\w+$/
  const counts = /^`\$\{label\} \$\{done\}\/\$\{total\} \(\$\{percent\}%\)`$/
  for (const call of text.matchAll(/report\(([^;\n]*)\)/g)) assert.ok(shape.test(call[1]) || counts.test(call[1]), `report 只许用 SAY：${call[1]}`)
  assert.match(text, /install\.log/)
  assert.match(text, /'\\ufeff'/)
  assert.match(text, /appendFileSync\(file, [^;]*?,\s*'utf8'\)/)
})

// ── 3.0.0 品牌与单层历史迁移（仅 FISH Dock 2.x → Atoll 3.0.0） ──────────────
test('3.0.0 新身份与单层迁移档：卸载键、主程序、Run 值、登录开关全面切为 Atoll，旧名仅保留 FISH Dock (2.x)', () => {
  assert.equal(PRODUCT, 'Atoll')
  assert.equal(PUBLISHER, 'Fish-under-sea')
  assert.equal(INSTALL_ID, 'Atoll')
  assert.equal(EXE_NAME, 'Atoll.exe')
  assert.equal(RUN_NAME, 'Atoll')
  assert.equal(AT_LOGIN_ARGS, '--atoll-at-login run')
  assert.equal(CLEANUP_FLAG, '--atoll-uninstall-cleanup')
  assert.equal(RUN_KEY, 'Software\\Microsoft\\Windows\\CurrentVersion\\Run')
  assert.equal(APPROVED_KEY, 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run')
  assert.equal(HOME_DIRECTORY, 'Atoll')
  assert.equal(DATA_DIRECTORY, '.atoll')
  // 单层历史迁移：只保留 2.x FISH Dock，彻底移除 0.x/1.x 旧名
  assert.equal(LEGACY_RUN_NAME, 'FISH Dock')
  assert.equal(LEGACY_AT_LOGIN_ARGS, '--fish-dock-at-login run')
  assert.deepEqual(LEGACY_EXE_NAMES, ['FISH-Dock.exe', 'FISH-Dock-sensors.exe'])
  assert.deepEqual(LEGACY_INSTALL_IDS, ['FISH Dock'])
  assert.deepEqual(LEGACY_DISPLAY_NAMES, ['FISH Dock'])
  assert.equal(LEGACY_HOME_DIRECTORY, 'FISH Dock')
  assert.equal(LEGACY_DATA_DIRECTORY, '.fish-dock')
})

test('3.0.0 两层数据迁移常量在宿主、安装器与更新器三处完全一致', () => {
  const runtime = readFileSync(new URL('../src-tauri/src/runtime.rs', import.meta.url), 'utf8')
  assert.match(runtime, /crate::config::HOME_NAME/, '宿主的数据根目录名要走 config 单一入口')
  const config = readFileSync(new URL('../src-tauri/src/config.rs', import.meta.url), 'utf8')
  assert.ok(config.includes(`pub const HOME_NAME: &str = "${HOME_DIRECTORY}";`), `config::HOME_NAME 必须是 ${HOME_DIRECTORY}`)
  assert.equal(updater.HOME_TO, HOME_DIRECTORY)
  assert.equal(updater.HOME_FROM, LEGACY_HOME_DIRECTORY)
  assert.equal(updater.DATA_TO, DATA_DIRECTORY)
  assert.equal(updater.DATA_FROM, LEGACY_DATA_DIRECTORY)
  assert.equal(updater.MIGRATE_FLAG, MIGRATE_HOME_FLAG)
  assert.deepEqual(updater.HOME_OVERRIDES, ['ATOLL_APP_HOME'])
  assert.deepEqual(updater.DATA_OVERRIDES, ['ATOLL_HOME'])
  assert.deepEqual(updater.OFFICIAL_PLUGIN_KEYS, ['feishu', 'clash', 'magpie'])
  assert.equal('staleWorker' in updater, false, '更早的 %LOCALAPPDATA%\\FISH\\worker.json 清理应已移除')
  const logon = readFileSync(new URL('../src-tauri/src/logon.rs', import.meta.url), 'utf8')
  const tested = logon.indexOf('\n#[cfg(test)]')
  const logonProduction = tested === -1 ? logon : logon.slice(0, tested)
  assert.ok(logonProduction.includes('<Author>Atoll</Author>'))
  assert.ok(logonProduction.includes('Starts Atoll as you log on'))
})

test('3.0.0 单层清理档：安装时删掉 2.x FISH-Dock.exe、指向旧 exe 的自启动值与旧卸载登记', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    const install = text.slice(text.indexOf('Section "${PRODUCT}" SecInstall'), text.indexOf('Section "Uninstall"'))
    for (const name of LEGACY_EXE_NAMES) assert.match(install, new RegExp(`^  Delete "\\$INSTDIR\\\\${name.replace('.', '\\.')}"$`, 'm'), name)
    assert.match(install, /ReadRegStr \$1 HKCU "\$\{RUN_KEY\}" "\$\{RUN_NAME\}"/)
    for (const name of LEGACY_EXE_NAMES) {
      assert.ok(install.includes(`$1 == '"$INSTDIR\\${name}"'`))
      assert.ok(install.includes(`$1 == '"$INSTDIR\\${name}" ${LEGACY_AT_LOGIN_ARGS}'`))
    }
    assert.ok(!install.includes(`$1 == '"$INSTDIR\\Atoll.exe"'`), '指向当前主程序的 Run 值属用户的选择，安装时不得删')
    assert.match(install, /DeleteRegValue HKCU "\$\{RUN_KEY\}" "\$\{RUN_NAME\}"\r?\n\s*DeleteRegValue HKCU "\$\{APPROVED_KEY\}" "\$\{RUN_NAME\}"/)
    for (const [index, id] of LEGACY_INSTALL_IDS.entries()) {
      assert.ok(text.includes(`!define LEGACY_UNINSTALL_${index + 1} "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${id}"`), id)
      assert.ok(install.includes(`ReadRegStr $1 HKCU "\${LEGACY_UNINSTALL_${index + 1}}" "InstallLocation"`), id)
      assert.ok(install.includes(`ReadRegStr $2 HKCU "\${LEGACY_UNINSTALL_${index + 1}}" "DisplayName"`), id)
      assert.ok(install.includes(`DeleteRegKey HKCU "\${LEGACY_UNINSTALL_${index + 1}}"`), id)
    }
    assert.match(install, /\$\{If\} \$1 == "\$INSTDIR"/)
    for (const name of LEGACY_DISPLAY_NAMES) assert.ok(install.includes(`\${OrIf} $2 == '${name}'`), name)
    assert.match(install, /DeleteRegValue HKCU "\$\{UNINSTALL_KEY\}" "ProductName"/)
    assert.match(install, /WriteRegStr HKCU "\$\{UNINSTALL_KEY\}" "InstallLocation" "\$INSTDIR"/)
    assert.doesNotMatch(install, /DeleteRegKey HKCU "\$\{UNINSTALL_KEY\}"/)
    // 不再含 0.x/1.x 历史残留
    assert.doesNotMatch(text, /DSH-FISH|wakuwaku-sensors|FISH-Dock-2\.0\.1-run/i)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('3.0.0 单层清理档：卸载段也兜一遍底，且不越出安装目录去删东西', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    const uninstall = text.slice(text.indexOf('Section "Uninstall"'))
    assert.match(uninstall, /\$\{If\} \$0 == '"\$INSTDIR\\Atoll\.exe" --atoll-at-login run'/)
    assert.match(uninstall, /\$\{OrIf\} \$0 == '"\$INSTDIR\\FISH-Dock\.exe" --fish-dock-at-login run'/)
    assert.match(uninstall, /DeleteRegValue HKCU "\$\{APPROVED_KEY\}" "\$\{RUN_NAME\}"/)
    assert.match(uninstall, /ReadRegStr \$2 HKCU "\$\{RUN_KEY\}" "\$\{LEGACY_RUN_NAME\}"/)
    assert.match(uninstall, /DeleteRegValue HKCU "\$\{APPROVED_KEY\}" "\$\{LEGACY_RUN_NAME\}"/)
    for (const name of LEGACY_EXE_NAMES) assert.match(uninstall, new RegExp(`^  Delete "\\$INSTDIR\\\\${name.replace('.', '\\.')}"$`, 'm'))
    assert.equal((uninstall.match(/DeleteRegKey HKCU "\$\{LEGACY_UNINSTALL_\d+\}"/g) || []).length, LEGACY_INSTALL_IDS.length)
    assert.doesNotMatch(uninstall, /schtasks/i)
    assert.match(uninstall, /DetailPrint "已保留用户数据：%LOCALAPPDATA%\\Atoll 与 %USERPROFILE%\\\.atoll"/)
    assert.doesNotMatch(uninstall, /RMDir \/r/i)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('3.0.0 两层迁移开关与环境变量门控：只有 --migrate-home 才动用户数据目录，ATOLL_* 覆盖生效', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    assert.match(text, /install-update\.cjs" "\$StageDir" "\$INSTDIR" --migrate-home'/)
    assert.match(text, /IfFileExists "\$StageDir\\home-migration-failed"/)
    assert.ok(text.indexOf('$HomeMigrationFailed 1') < text.indexOf('RMDir /r "$StageDir"'))
    assert.match(text, /MessageBox MB_OK\|MB_ICONEXCLAMATION "用户数据没能迁到新的目录，旧目录已原样保留/)
    assert.equal(updater.MIGRATE_SKIP, 'ATOLL_SKIP_HOME_MIGRATION')
    // 应用目录门控
    assert.equal(updater.homePaths({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }).from, 'C:\\Users\\me\\AppData\\Local\\FISH Dock')
    assert.equal(updater.homePaths({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }).to, 'C:\\Users\\me\\AppData\\Local\\Atoll')
    assert.equal(updater.homePaths({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', ATOLL_SKIP_HOME_MIGRATION: '1' }), null)
    assert.equal(updater.homePaths({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', ATOLL_APP_HOME: 'D:\\home' }), null)
    assert.equal(updater.homePaths({}), null)
    // 统一数据根门控
    assert.equal(updater.dataRootPaths({ USERPROFILE: 'C:\\Users\\me' }).from, 'C:\\Users\\me\\.fish-dock')
    assert.equal(updater.dataRootPaths({ USERPROFILE: 'C:\\Users\\me' }).to, 'C:\\Users\\me\\.atoll')
    assert.equal(updater.dataRootPaths({ USERPROFILE: 'C:\\Users\\me', ATOLL_SKIP_HOME_MIGRATION: '1' }), null)
    assert.equal(updater.dataRootPaths({ USERPROFILE: 'C:\\Users\\me', ATOLL_HOME: 'D:\\atoll-data' }), null)
    assert.equal(updater.dataRootPaths({}), null)
    assert.ok(updater.MIGRATE_ATTEMPTS >= 1)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('生成的脚本能被离线 makensis 真正编译出安装包', { skip: !existsSync(makensisTool()) && '缺少离线 NSIS（app/.tools 或 ATOLL_MAKENSIS），本机未准备工具树' }, async () => {
  const makensis = makensisTool()
  assert.ok(existsSync(makensis), `缺少离线 NSIS：${makensis}`)
  const env = await fakeResources()
  try {
    const outFile = path.join(env.dir, 'Atoll-Setup-3.0.0.exe')
    const { text } = await script(env, { outFile })
    const scriptPath = path.join(env.dir, 'installer.nsi')
    await writeFile(scriptPath, scriptSource(text), 'utf8')
    const result = spawnSync(makensis, ['/V2', scriptPath], { stdio: 'inherit' })
    assert.equal(result.error, undefined, String(result.error))
    assert.equal(result.status, 0)
    assert.ok((await stat(outFile)).size > 100_000, '安装包应当包含全部安装资源')
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('旧 Run 项 FISH Dock 指向本安装目录 → 安装时迁到 Atoll，指向别的程序则原样保留', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    const install = text.slice(text.indexOf('Section "${PRODUCT}" SecInstall'), text.indexOf('Section "Uninstall"'))
    assert.match(install, /ReadRegStr \$1 HKCU "\$\{RUN_KEY\}" "\$\{RUN_NAME\}"\r?\n\s*\$\{If\} \$1 == ""\r?\n\s*ReadRegStr \$1 HKCU "\$\{RUN_KEY\}" "\$\{LEGACY_RUN_NAME\}"/)
    const own = [`"$INSTDIR\\FISH-Dock.exe"`, `"$INSTDIR\\FISH-Dock.exe" --fish-dock-at-login run`]
    for (const form of own) assert.ok(install.includes(`$1 == '${form}'`), `该认这种写法：${form}`)
    assert.ok(install.includes(`WriteRegStr HKCU "\${RUN_KEY}" "\${RUN_NAME}" '"$INSTDIR\\Atoll.exe" --atoll-at-login run'`))
    assert.match(install, /DeleteRegValue HKCU "\$\{APPROVED_KEY\}" "\$\{LEGACY_RUN_NAME\}"/)
    assert.match(install, /DeleteRegValue HKCU "\$\{RUN_KEY\}" "\$\{LEGACY_RUN_NAME\}"/)
    assert.match(install, /开机自动启动已从旧名字 FISH Dock 迁到/)
    const elsewhere = install.indexOf('旧的 FISH Dock 自启动项指向别的程序，已原样保留')
    assert.ok(elsewhere > 0)
    const guard = install.lastIndexOf('${ElseIf} $1 != ""', elsewhere)
    assert.ok(guard > 0 && guard < elsewhere)
    assert.ok(!/WriteRegStr|DeleteRegValue/.test(install.slice(guard, elsewhere)))
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('卸载键从 Uninstall\\FISH Dock 搬到 Uninstall\\Atoll，应用列表只剩一项', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    const install = text.slice(text.indexOf('Section "${PRODUCT}" SecInstall'), text.indexOf('Section "Uninstall"'))
    assert.ok(text.includes('!define UNINSTALL_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Atoll"'))
    assert.ok(text.includes('!define LEGACY_UNINSTALL_1 "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\FISH Dock"'))
    const init = text.slice(text.indexOf('Function .onInit'), text.indexOf('FunctionEnd', text.indexOf('Function .onInit')))
    assert.match(init, /ReadRegStr \$1 HKCU "\$\{UNINSTALL_KEY\}" "InstallLocation"/)
    assert.match(init, /ReadRegStr \$1 HKCU "\$\{LEGACY_UNINSTALL_1\}" "InstallLocation"/)
    assert.match(init, /StrCpy \$INSTDIR \$1/)
    assert.ok(install.includes('DeleteRegKey HKCU "${LEGACY_UNINSTALL_1}"'))
    assert.match(install, /WriteRegStr HKCU "\$\{UNINSTALL_KEY\}" "DisplayName" "\$\{PRODUCT\}"/)
    assert.doesNotMatch(install, /DeleteRegKey HKCU "\$\{UNINSTALL_KEY\}"/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('资源清单的键集合固定，六项且 product 为 Atoll', async () => {
  const env = await fakeResources()
  try {
    await rm(path.join(env.resources, 'manifest.json'))
    const manifest = await writeManifest(env.resources, { version: '3.0.0', nodeVersion: '24.14.0' })
    const written = JSON.parse(await readFile(path.join(env.resources, 'manifest.json'), 'utf8'))
    assert.deepEqual(Object.keys(written).sort(), ['architecture', 'files', 'node_version', 'product', 'schema', 'version'])
    assert.equal(written.product, 'Atoll')
    assert.equal(written.version, '3.0.0')
    assert.equal(written.node_version, '24.14.0')
    assert.equal('webview2_version' in written, false)
    const runtime = readFileSync(new URL('../src-tauri/src/runtime.rs', import.meta.url), 'utf8')
    assert.match(runtime, /pub webview2_version: Option<String>/)
    assert.match(runtime, /#\[serde\(default[^\]]*\)\][\s\S]{0,200}pub webview2_version/)
    assert.equal(manifest.files.length, written.files.length)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('桌面快捷方式可选：安装包默认勾选、更新包默认不勾选，且创建落在独立 Section 里', async () => {
  const env = await fakeResources()
  try {
    const setup = (await script(env)).text
    assert.match(setup, /!insertmacro MUI_PAGE_COMPONENTS/)
    assert.match(setup, /^Section "桌面快捷方式" SecDesktop$/m)
    assert.doesNotMatch(setup, /^Section \/o "桌面快捷方式"/m)
    const install = setup.slice(setup.indexOf('Section "${PRODUCT}" SecInstall'), setup.indexOf('Section "Uninstall"'))
    const desktop = install.slice(install.search(/^Section "桌面快捷方式" SecDesktop$/m))
    assert.match(desktop, /CreateShortCut "\$DESKTOP\\\$\{PRODUCT\}\.lnk" "\$INSTDIR\\Atoll\.exe"/)
    assert.match(desktop, /WriteRegDWORD HKCU "\$\{UNINSTALL_KEY\}" "DesktopShortcut" 1/)
    const main = install.slice(0, install.search(/^Section "桌面快捷方式" SecDesktop$/m))
    assert.doesNotMatch(main, /CreateShortCut "\$DESKTOP/)
    assert.match(main, /WriteRegDWORD HKCU "\$\{UNINSTALL_KEY\}" "DesktopShortcut" 0/)
    const update = (await script(env, { payloadFiles: ['node/node.exe'] })).text
    assert.match(update, /^Section \/o "桌面快捷方式" SecDesktop$/m)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('两个包的「立即启动」都默认勾选，完成页文案区分安装与更新', async () => {
  const env = await fakeResources()
  try {
    const setup = (await script(env)).text
    const update = (await script(env, { payloadFiles: ['node/node.exe'] })).text
    for (const [kind, text] of [['安装', setup], ['更新', update]]) {
      assert.doesNotMatch(text, /^\s*!define MUI_FINISHPAGE_RUN_NOTCHECKED/m, `${kind}包的「启动」必须默认勾选`)
      assert.match(text, /!define MUI_FINISHPAGE_RUN "\$INSTDIR\\Atoll\.exe"/, kind)
      assert.match(text, /!define MUI_FINISHPAGE_RUN_TEXT "启动 \$\{PRODUCT\}"/, kind)
    }
    assert.match(setup, /!define MUI_FINISHPAGE_TITLE "已完成 \$\{PRODUCT\} 安装"/)
    assert.match(update, /!define MUI_FINISHPAGE_TITLE "已完成 \$\{PRODUCT\} 更新"/)
    assert.match(setup, /\$\{GetOptions\} \$R0 "\/RELAUNCH" \$R1[\s\S]*Exec '"\$INSTDIR\\Atoll\.exe"'/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('卸载按安装时的选择删桌面快捷方式，不碰用户自己建的那个', async () => {
  const env = await fakeResources()
  try {
    const { text } = await script(env)
    const uninstall = text.slice(text.indexOf('Section "Uninstall"'))
    assert.match(uninstall, /ReadRegDWORD \$3 HKCU "\$\{UNINSTALL_KEY\}" "DesktopShortcut"/)
    const guarded = uninstall.slice(uninstall.indexOf('"DesktopShortcut"'))
    assert.match(guarded, /Delete "\$DESKTOP\\\$\{PRODUCT\}\.lnk"/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('更新包不带下载 Setup 的兜底，失败只回滚并按实情明确报错', async () => {
  const env = await fakeResources()
  try {
    const fallback = { url: 'https://example.test/Atoll-Setup-3.0.0.exe', sha256: 'a'.repeat(64), bytes: 12345678, page: 'https://example.test/v3.0.0' }
    const update = (await script(env, { payloadFiles: ['node/node.exe'], fallback })).text
    assert.doesNotMatch(update, /update-fallback/i)
    assert.doesNotMatch(update, /SETUP_(URL|SHA256|BYTES|PAGE)/)
    assert.match(update, /中途失败会整体回滚，旧版本始终可以继续使用/)
    assert.match(update, /FileOpen \$1 "\$INSTDIR\\update-failed" r/)
    for (const state of ['not-written', 'rolled-back', 'rollback-failed']) assert.ok(update.includes(state))
    assert.match(update, /MessageBox MB_OK\|MB_ICONSTOP "\$3"\r?\n/)
    assert.doesNotMatch(update.slice(update.indexOf('atollUpdateFailedSay'), update.indexOf('SetErrorLevel 1')), /\/SD/)
    assert.match(update, /SetErrorLevel 1\r?\n\s*Abort/)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

test('增量 Update 包构建仍可用且包内无兜底脚本', { skip: !existsSync(makensisTool()) && '缺少离线 NSIS（app/.tools 或 ATOLL_MAKENSIS），本机未准备工具树' }, async () => {
  const makensis = makensisTool()
  assert.ok(existsSync(makensis))
  const env = await fakeResources()
  try {
    const baselineManifest = path.join(env.dir, 'baseline-3.0.0.json')
    await writeFile(baselineManifest, JSON.stringify({ schema: 1, product: PRODUCT, version: '3.0.0', files: [] }))
    const outFile = path.join(env.dir, 'Atoll-Update-3.0.0.exe')
    const result = await buildInstaller({
      version: '3.0.0', app: env.app, resources: env.resources, outFile, makensis,
      baselineManifest,
    })
    assert.ok((await stat(result.outFile)).size > 100_000)
    const generated = await readFile(result.scriptPath, 'utf8')
    assert.doesNotMatch(generated, /update-fallback/i)
    assert.match(generated, /FileOpen \$1 "\$INSTDIR\\update-failed" r/)
    const ownership = JSON.parse(await readFile(path.join(env.dir, 'install-manifest-3.0.0.json'), 'utf8'))
    assert.ok(Array.isArray(ownership.payload) && ownership.payload.length > 0)
  } finally { await rm(env.dir, { recursive: true, force: true }) }
})

const UIA_PROBE = `param([int]$TargetPid, [string]$OutFile)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -Namespace AtollNative -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam); [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hWnd, int id);'
$result = [ordered]@{ found = $false; title = ''; texts = @(); offscreen = $false; closed = $false; exited = $false; exitCode = $null }
$deadline = (Get-Date).AddSeconds(12)
while ((Get-Date) -lt $deadline) {
  $p = $null
  try { $p = [System.Diagnostics.Process]::GetProcessById($TargetPid) } catch {}
  if ($null -eq $p) { $result.exited = $true; break }
  $p.Refresh()
  if ($p.HasExited) { $result.exited = $true; $result.exitCode = $p.ExitCode; break }
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ProcessIdProperty, $TargetPid)
  $win = $root.FindFirst([System.Windows.Automation.TreeScope]::Children, $cond)
  if ($null -ne $win) {
    $result.found = $true
    $result.title = $win.Current.Name
    $result.offscreen = [bool]$win.Current.IsOffscreen
    $names = @()
    foreach ($e in $win.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($e.Current.Name) { $names += $e.Current.Name }
    }
    $result.texts = $names
    $hwnd = [IntPtr]$win.Current.NativeWindowHandle
    if (($names -join ' ') -match 'WebView2') {
      [AtollNative.User32]::PostMessage($hwnd, 0x0111, [IntPtr]7, [IntPtr]::Zero) | Out-Null
    } else {
      [AtollNative.User32]::PostMessage($hwnd, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    }
    $result.closed = $true
    if ($p.WaitForExit(8000)) { $result.exited = $true; $result.exitCode = $p.ExitCode } else { $result.exited = $false }
    break
  }
  Start-Sleep -Milliseconds 250
}
[IO.File]::WriteAllText($OutFile, ($result | ConvertTo-Json -Compress -Depth 4))
`
function spawnSetup(exe) { return spawn(exe, ['/S'], { stdio: 'ignore', windowsHide: false }) }
async function exitOf(child, ms = 20000) {
  if (child.exitCode !== null) return child.exitCode
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms)
    child.once('exit', code => { clearTimeout(timer); resolve(code) })
  })
}
function stopPid(pid) {
  const cmd = 'Stop-Process -Id ' + pid + ' -Force -ErrorAction SilentlyContinue'
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
}
async function visibleDialog(child, dir) {
  const scriptPath = path.join(dir, `uia-${child.pid}.ps1`)
  const outPath = path.join(dir, `uia-${child.pid}.json`)
  await writeFile(scriptPath, '\ufeff' + UIA_PROBE, 'utf8')
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-TargetPid', String(child.pid), '-OutFile', outPath], { stdio: 'inherit', windowsHide: true, timeout: 45000 })
  try { return JSON.parse(await readFile(outPath, 'utf8')) } catch { return { found: false, exited: false, note: `powershell exit=${run.status} ${run.error?.message ?? ''}` } }
}
function overrideInstallDir(text, target) {
  const dir = target.replaceAll('/', '\\')
  const out = text.replace(/^InstallDir .*$/m, `InstallDir "${dir}"`).replace(/^InstallDirRegKey .*\r?\n/m, '')
  assert.ok(out.includes(`InstallDir "${dir}"`))
  return out
}

test('静默事务失败：/S 下弹出可见错误并按实情措辞，安装目录未被改动', { skip: nativeInstallerSkip, timeout: 180000 }, async () => {
  const makensis = makensisTool()
  assert.ok(existsSync(makensis))
  const env = await fakeResources()
  const target = path.join(env.dir, '安装 目录')
  let child = null
  try {
    const outFile = path.join(env.dir, 'Atoll-Setup-3.0.0.exe')
    const { text } = await script(env, { outFile })
    await writeFile(path.join(env.resources, 'licenses/NOTICE.txt'), 'tampered after the ownership manifest was written')
    const nsi = path.join(env.dir, 'failure.nsi')
    await writeFile(nsi, scriptSource(overrideInstallDir(text, target)))
    assert.equal(spawnSync(makensis, ['/V2', nsi], { stdio: 'inherit', windowsHide: true }).status, 0)
    child = spawnSetup(outFile)
    const seen = await visibleDialog(child, env.dir)
    assert.equal(seen.found, true)
    assert.match(seen.title, /Atoll/)
    assert.equal(seen.offscreen, false)
    assert.match(seen.texts.join('\n'), /更新未开始/)
    assert.equal(await exitOf(child), 1)
    for (const name of ['Atoll.exe', 'install-manifest.json', 'install-state.json']) {
      assert.equal(existsSync(path.join(target, name)), false)
    }
  } finally {
    if (child && child.exitCode === null) stopPid(child.pid)
    await rm(env.dir, { recursive: true, force: true })
  }
})

test('缺系统 WebView2 时静默 Setup 也弹可见错误', { skip: nativeInstallerSkip, timeout: 180000 }, async () => {
  const makensis = makensisTool()
  assert.ok(existsSync(makensis))
  const env = await fakeResources()
  const target = path.join(env.dir, '缺运行时 目录')
  let child = null
  try {
    const outFile = path.join(env.dir, 'Atoll-Setup-3.0.0.exe')
    const { text } = await script(env, { outFile })
    const missing = text.replaceAll(WEBVIEW2_RUNTIME_GUID, '{00000000-0000-0000-0000-000000000000}')
    const nsi = path.join(env.dir, 'webview-missing.nsi')
    await writeFile(nsi, scriptSource(overrideInstallDir(missing, target)))
    assert.equal(spawnSync(makensis, ['/V2', nsi], { stdio: 'inherit', windowsHide: true }).status, 0)
    child = spawnSetup(outFile)
    const seen = await visibleDialog(child, env.dir)
    assert.equal(seen.found, true)
    assert.match(seen.texts.join('\n'), /WebView2/)
    assert.equal(await exitOf(child), 1)
    assert.equal(existsSync(path.join(target, 'Atoll.exe')), false)
  } finally {
    if (child && child.exitCode === null) stopPid(child.pid)
    await rm(env.dir, { recursive: true, force: true })
  }
})

test('正常静默安装全程无弹框且成功退出', { skip: nativeInstallerSkip, timeout: 180000 }, async () => {
  const makensis = makensisTool()
  assert.ok(existsSync(makensis))
  const env = await fakeResources()
  const target = path.join(env.dir, '成功 目录')
  let child = null
  try {
    const outFile = path.join(env.dir, 'Atoll-Setup-3.0.0.exe')
    const { text } = await script(env, { outFile })
    let source = overrideInstallDir(text, target).replace(/(\r?\n\s*)nsExec::ExecToLog '[^']*install-update\.cjs[^']*'\s*\r?\n\s*Pop \$0/, '$1StrCpy $0 0')
    const cut = source.indexOf('  SetOutPath "$INSTDIR"\n')
    source = `${source.slice(0, cut)}  SetOutPath "$INSTDIR"\r\n  RMDir /r "$StageDir"\r\nSectionEnd\r\n`
    const nsi = path.join(env.dir, 'success.nsi')
    await writeFile(nsi, scriptSource(source))
    assert.equal(spawnSync(makensis, ['/V2', nsi], { stdio: 'inherit', windowsHide: true }).status, 0)
    child = spawnSetup(outFile)
    const seen = await visibleDialog(child, env.dir)
    assert.equal(seen.found, false)
    assert.equal(await exitOf(child), 0)
    assert.equal(existsSync(path.join(target, 'update-failed')), false)
  } finally {
    if (child && child.exitCode === null) stopPid(child.pid)
    await rm(env.dir, { recursive: true, force: true })
  }
})
