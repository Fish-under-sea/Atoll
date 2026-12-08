import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installerScript, scriptSource, writeOwnershipManifest, findTool, stageMakensis, MIGRATE_HOME_FLAG } from './installer.mjs'
import fs from 'node:fs'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// require 不会触发 install-update.cjs 的 CLI 主分支（require.main !== module），
// 所以本机的 %LOCALAPPDATA% 与 %USERPROFILE% 在任何用例里都不会被读到、更不会被删。
const updater = createRequire(import.meta.url)('./install-update.cjs')
// 完整安装器会执行停进程逻辑，只能在专用隔离机器显式运行。
const nativeInstallerSkip = process.platform !== 'win32' || process.env.ATOLL_ISOLATED_INSTALL_TESTS !== '1'
  ? '真实升级测试仅限隔离机器，需显式设置 ATOLL_ISOLATED_INSTALL_TESTS=1'
  : false

// ── 应用数据目录迁移的临时夹具（%LOCALAPPDATA%\FISH Dock → %LOCALAPPDATA%\Atoll）──
function homeFixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'atoll-home-'))
  return { base, from: path.join(base, updater.HOME_FROM), to: path.join(base, updater.HOME_TO) }
}
// ── 统一数据根迁移的临时夹具（%USERPROFILE%\.fish-dock → %USERPROFILE%\.atoll）──
function dataRootFixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'atoll-data-root-'))
  return { base, from: path.join(base, updater.DATA_FROM), to: path.join(base, updater.DATA_TO) }
}
function seed(directory, rows) {
  for (const [name, text] of Object.entries(rows)) {
    const file = path.join(directory, ...name.split('/'))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
}
/// 一棵树的「相对路径 → 内容」快照，用来证明旧目录一个字节都没动。
function snapshot(directory) {
  const rows = {}
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name), name = path.relative(directory, full).split(path.sep).join('/')
      if (entry.isSymbolicLink()) { rows[name] = '<link>'; continue }
      if (entry.isDirectory()) walk(full)
      else rows[name] = fs.readFileSync(full, 'utf8')
    }
  }
  walk(directory)
  return rows
}
function withoutHomeMigration(source) {
  assert.ok(source.includes(MIGRATE_HOME_FLAG), '生产脚本必须带迁移参数，否则这里要跟着改')
  const stripped = source.replaceAll(` ${MIGRATE_HOME_FLAG}`, '')
  assert.ok(!stripped.includes(MIGRATE_HOME_FLAG), '迁移参数必须剥干净')
  return stripped
}
function withoutLegacyInstallDir(source) {
  const start = source.indexOf('Function .onInit')
  assert.ok(start > 0, '生产脚本必须有 .onInit 的升级回填')
  const end = source.indexOf('FunctionEnd', start)
  assert.ok(end > start, '.onInit 要有 FunctionEnd')
  const stripped = source.slice(0, start) + source.slice(end + 'FunctionEnd'.length)
  assert.ok(!stripped.includes('Function .onInit'), '.onInit 必须剥干净（否则会读本机真实注册表改 $INSTDIR）')
  return stripped
}

test('安装前置 PowerShell 脚本带单个 UTF-8 BOM，兼容 Windows PowerShell 5.1 真实 -File 执行', () => {
  const file = path.join(root, 'scripts/install-stop.ps1')
  const bytes = fs.readFileSync(file)
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf])
  assert.notDeepEqual([...bytes.subarray(3, 6)], [0xef, 0xbb, 0xbf], '禁止重复 UTF-8 BOM（PowerShell 5.1 会把第二个 BOM 当作命令字符而失败）')
  assert.ok(!bytes.subarray(3).toString('utf8').includes('\uFEFF'), '脚本正文不得包含任何 U+FEFF 字节序标记')
  if (process.platform === 'win32') {
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atoll-stop-ps51-'))
    try {
      const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file, '-InstallRoot', emptyDir], { encoding: 'utf8', windowsHide: true })
      assert.equal(result.status, 0, `Windows PowerShell 5.1 必须能直接 -File 执行安装脚本：${result.stderr || result.stdout}`)
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true })
    }
  }
})

test('覆盖安装先暂存完整发行资源，再事务更新受管文件并记录归属', () => {
  const source = installerScript({ version: '3.0.0', app: 'C:/build/Atoll.exe', resources: 'C:/build/resources', outFile: 'C:/build/setup.exe', files: ['manifest.json', 'node/node.exe'] })
  assert.match(source, /InitPluginsDir/, '覆盖当前安装前先解压到独立暂存目录')
  assert.ok(source.includes(String.raw`$PLUGINSDIR\bootstrap\node.exe`), 'Windows 路径不应被 JS 转义成换行')
  assert.ok(source.includes(String.raw`$StageDir\install-update.cjs`))
  assert.match(source, /install-update\.cjs/, '使用事务更新器校验新文件、备份旧文件、更新归属清单')
  assert.ok(source.indexOf('install-update.cjs') < source.indexOf('CreateShortCut'), '文件事务成功后才更新快捷方式')
  assert.doesNotMatch(source, /SetOutPath "\$INSTDIR\\resources"\s+File \/r/, '禁止直接将资源覆盖到运行中的安装树')
})

test('资源直接解压到目标卷隔离暂存，Node 引导程序单独运行并在完成后清理', () => {
  const source = installerScript({ version: '3.0.0', app: 'C:/build/Atoll.exe', resources: 'C:/build/resources', outFile: 'C:/build/setup.exe', files: ['manifest.json', 'node/node.exe'] })
  assert.match(source, /GetTempFileName \$StageSeed "\$INSTDIR"/)
  assert.match(source, /SetOutPath "\$StageDir\\resources"/)
  assert.match(source, /\$PLUGINSDIR\\bootstrap\\node\.exe/)
  assert.match(source, /install-update\.cjs" "\$StageDir" "\$INSTDIR"/)
  assert.match(source, /RMDir \/r "\$StageDir"/)
})

test('NSIS 通过真实 Node 和 PowerShell 5.1 完成中文路径安装与覆盖', { skip: nativeInstallerSkip, timeout: 120000 }, () => {
  const results = path.resolve(root, '../.test-results')
  fs.mkdirSync(results, { recursive: true })
  const fixture = fs.mkdtempSync(path.join(results, 'installer-runtime-'))
  const resources = path.join(fixture, 'resources'), target = path.join(fixture, '中文 安装目录')
  fs.mkdirSync(path.join(resources, 'node'), { recursive: true })
  fs.copyFileSync(process.execPath, path.join(resources, 'node/node.exe'))
  fs.writeFileSync(path.join(resources, 'manifest.json'), JSON.stringify({ schema: 2, product: 'Atoll', files: [] }))
  const app = path.join(fixture, 'Atoll.exe'), output = path.join(fixture, 'setup.exe')
  fs.writeFileSync(app, 'MZ synthetic application; never executed')
  const ownership = path.join(fixture, 'install-manifest.json')
  let source = withoutLegacyInstallDir(withoutHomeMigration(installerScript({ version: '3.0.0', app, resources, outFile: output, files: ['node/node.exe', 'manifest.json'], installManifest: ownership })))
  const stop = source.indexOf('  SetOutPath "$INSTDIR"\n')
  assert.ok(stop > 0)
  source = source.slice(0, stop) + '  SetOutPath "$INSTDIR"\n  RMDir /r "$StageDir"\nSectionEnd\n'
  source = source.replace('SetCompressor /SOLID lzma', 'SetCompressor zlib').replace('SetCompressorDictSize 32', '')
  source = source.replace(/^InstallDir .*$/m, `InstallDir "${target.replaceAll('/', '\\')}"`).replace(/^InstallDirRegKey .*\r?\n/m, '')
  const script = path.join(fixture, 'test.nsi')
  fs.writeFileSync(script, scriptSource(source))
  const makensis = stageMakensis(process.env.ATOLL_MAKENSIS || findTool('nsis-3.13/makensis.exe'))
  const noMigrate = { ...process.env, [updater.MIGRATE_SKIP]: '1' }
  const realHome = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, updater.HOME_TO) : null
  const realHomeBefore = realHome ? fs.existsSync(realHome) : true
  return writeOwnershipManifest(app, resources, ['node/node.exe', 'manifest.json'], ownership, '3.0.0').then(async () => {
    const built = spawnSync(makensis, ['/V2', script], { stdio: 'inherit', windowsHide: true, timeout: 60000 })
    assert.equal(built.status, 0)
    for (let attempt = 0; attempt < 2; attempt++) {
      const run = spawnSync(output, ['/S'], { stdio: 'inherit', windowsHide: true, timeout: 60000, env: noMigrate })
      assert.equal(run.status, 0, '真实安装调用链应成功退出')
      assert.equal(fs.readFileSync(path.join(target, 'Atoll.exe'), 'utf8'), 'MZ synthetic application; never executed')
      assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'install-manifest.json'), 'utf8')).version, '3.0.0')
      assert.deepEqual(fs.readFileSync(path.join(target, 'install-stop.ps1')), fs.readFileSync(path.join(root, 'scripts/install-stop.ps1')))
      if (!attempt) fs.writeFileSync(path.join(target, 'user-note.txt'), 'keep user data')
    }
    const runtimeBefore = fs.readFileSync(path.join(target, 'resources/node/node.exe'))
    fs.writeFileSync(app, 'MZ updated application; never executed')
    const delta = await writeOwnershipManifest(app, resources, ['node/node.exe', 'manifest.json'], ownership, '3.0.0')
    delta.payload = ['Atoll.exe', 'install-update.cjs', 'install-stop.ps1']
    fs.writeFileSync(ownership, JSON.stringify(delta))
    let deltaSource = withoutLegacyInstallDir(withoutHomeMigration(installerScript({ version: '3.0.0', app, resources, outFile: path.join(fixture, 'delta.exe'), files: ['node/node.exe', 'manifest.json'], installManifest: ownership, payloadFiles: [] })))
    deltaSource = deltaSource.slice(0, deltaSource.indexOf('  SetOutPath "$INSTDIR"\n')) + '  SetOutPath "$INSTDIR"\n  RMDir /r "$StageDir"\nSectionEnd\n'
    deltaSource = deltaSource.replace('SetCompressor /SOLID lzma', 'SetCompressor zlib').replace('SetCompressorDictSize 32', '').replace(/^InstallDir .*$/m, `InstallDir "${target}"`).replace(/^InstallDirRegKey .*\r?\n/m, '')
    assert.doesNotMatch(deltaSource, /File \/r/)
    fs.writeFileSync(script, scriptSource(deltaSource))
    assert.equal(spawnSync(makensis, ['/V2', script], { stdio: 'inherit', windowsHide: true, timeout: 60000 }).status, 0)
    assert.equal(spawnSync(path.join(fixture, 'delta.exe'), ['/S'], { stdio: 'inherit', windowsHide: true, timeout: 60000, env: noMigrate }).status, 0)
    assert.equal(fs.readFileSync(path.join(target, 'Atoll.exe'), 'utf8'), 'MZ updated application; never executed')
    assert.deepEqual(fs.readFileSync(path.join(target, 'resources/node/node.exe')), runtimeBefore)
    assert.equal(fs.readFileSync(path.join(target, 'user-note.txt'), 'utf8'), 'keep user data')
    if (realHome) assert.equal(fs.existsSync(realHome), realHomeBefore, '本用例不得在真实的 %LOCALAPPDATA% 下迁移用户数据')
  }).finally(() => fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
})

// ── 3.0.0 应用数据目录迁移：%LOCALAPPDATA%\FISH Dock → %LOCALAPPDATA%\Atoll ──
test('应用数据目录迁完静默清除：逐文件 SHA-256 核对一致后自动静默删除旧目录 FISH Dock', () => {
  const { base, from, to } = homeFixture()
  try {
    const rows = {
      'data/config.json': '{"dock":"settings"}',
      'state/verified': 'resource-digest',
      'webview/Default/Cookies': 'sqlite-cookies',
      'webview/EBWebView/Local State': '{"profile":true}',
    }
    seed(from, rows)
    const said = []
    const result = updater.migrateHome(from, to, fs, { report: text => said.push(text), log: () => {}, attempts: 1 })
    assert.equal(result.migrated, true)
    assert.equal(result.removed, true, '确认导入无误后必须自动静默删除旧目录')
    assert.equal(result.reason, 'removed')
    assert.equal(result.files, Object.keys(rows).length)
    assert.equal(fs.existsSync(from), false, '旧目录 FISH Dock 必须不存在')
    assert.deepEqual(snapshot(to), rows)
    assert.deepEqual(fs.readdirSync(base).sort(), [updater.HOME_TO])
    assert.ok(said.length >= 2, said.join(' | '))
    for (const line of said) assert.match(line, /^[\x20-\x7e]*$/, line)
    assert.ok(said.some(line => line.includes(`${Object.keys(rows).length} files verified`)), said.join(' | '))
  } finally { fs.rmSync(base, { recursive: true, force: true }) }
})

test('应用数据目录未迁完不删：目标已存在、复制中断、摘要不符、旧目录不在，旧目录毫发无损', () => {
  // 1) 目标已存在：跳过、不合并、不删除
  {
    const { base, from, to } = homeFixture()
    try {
      seed(from, { 'data/config.json': 'old-settings' })
      seed(to, { 'data/config.json': 'new-settings' })
      const said = []
      const result = updater.migrateHome(from, to, fs, { report: text => said.push(text), attempts: 1 })
      assert.deepEqual(result, { migrated: false, removed: false, reason: 'target-exists', files: 0 })
      assert.equal(fs.readFileSync(path.join(from, 'data/config.json'), 'utf8'), 'old-settings', '旧目录原样保留')
      assert.equal(fs.readFileSync(path.join(to, 'data/config.json'), 'utf8'), 'new-settings', '已有新目录不被覆盖')
      assert.ok(said.some(line => /left where it is/.test(line)), said.join(' | '))
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 2) 复制中断：删半成品新目录，旧目录原样保留
  {
    const { base, from, to } = homeFixture()
    try {
      const rows = { 'data/a.json': 'a', 'data/b.json': 'b', 'webview/c.bin': 'cccc' }
      seed(from, rows)
      const before = snapshot(from)
      let copies = 0
      const io = { ...fs, copyFileSync: (source, dest) => { if (++copies === 2) throw Object.assign(Error('模拟磁盘写满'), { code: 'ENOSPC' }); fs.copyFileSync(source, dest) } }
      assert.throws(() => updater.migrateHome(from, to, io, { attempts: 1 }), /模拟磁盘写满/)
      assert.equal(fs.existsSync(to), false, '半成品新目录要清掉')
      assert.deepEqual(snapshot(from), before, '旧目录原样保留')
      assert.deepEqual(fs.readdirSync(base).sort(), [updater.HOME_FROM])
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 3) 摘要不符：删半成品新目录，旧目录原样保留
  {
    const { base, from, to } = homeFixture()
    try {
      const rows = { 'data/a.json': 'a', 'webview/c.bin': 'cccc' }
      seed(from, rows)
      const before = snapshot(from)
      const io = { ...fs, copyFileSync: (source, dest) => fs.writeFileSync(dest, 'torn write on purpose') }
      assert.throws(() => updater.migrateHome(from, to, io, { attempts: 1 }), /摘要不一致|清单与旧目录不一致/)
      assert.equal(fs.existsSync(to), false)
      assert.deepEqual(snapshot(from), before, '旧目录原样保留')
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 4) 旧目录不存在与非法路径校验
  {
    const { base, from, to } = homeFixture()
    try {
      assert.deepEqual(updater.migrateHome(from, to, fs, { attempts: 1 }), { migrated: false, removed: false, reason: 'absent', files: 0 })
      assert.equal(fs.existsSync(to), false, '旧目录不在时不该建出新目录')
      assert.throws(() => updater.migrateHome(path.join(base, 'something-else'), to, fs, { attempts: 1 }), /目录名不对/)
      assert.throws(() => updater.migrateHome(from, path.join(base, 'elsewhere', updater.HOME_TO), fs, { attempts: 1 }), /同一个父目录/)
      assert.deepEqual(fs.readdirSync(base), [])
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
})

test('应用数据目录旧目录被写时重试：第一次核对不过，第二次迁完并静默删旧', () => {
  const { base, from, to } = homeFixture()
  try {
    const rows = { 'webview/Default/Cookies': 'sqlite-cookies', 'data/config.json': '{"dock":true}' }
    seed(from, rows)
    let copies = 0
    const io = {
      ...fs,
      copyFileSync: (source, dest) => {
        fs.copyFileSync(source, dest)
        if (++copies === 1) fs.appendFileSync(dest, 'torn write')
      },
    }
    const logged = []
    const result = updater.migrateHome(from, to, io, { attempts: 3, log: line => logged.push(line) })
    assert.equal(result.migrated, true)
    assert.equal(result.attempts, 2)
    assert.equal(result.removed, true)
    assert.equal(fs.existsSync(from), false)
    assert.deepEqual(snapshot(to), rows)
    assert.ok(logged.some(line => /第 1\/3 次未成功/.test(line)), logged.join(' | '))
  } finally { fs.rmSync(base, { recursive: true, force: true }) }
})

test('应用数据目录删旧失败不算迁移失败：数据已核对进新目录，旧目录留下并记日志', () => {
  const { base, from, to } = homeFixture()
  try {
    const rows = { 'data/config.json': '{"dock":true}', 'webview/Default/Cookies': 'cookies' }
    seed(from, rows)
    const logged = []
    const io = { ...fs, rmSync: (target, options) => { if (path.resolve(target) === path.resolve(from)) throw Object.assign(Error('模拟文件被占用'), { code: 'EBUSY' }); fs.rmSync(target, options) } }
    const result = updater.migrateHome(from, to, io, { attempts: 1, log: line => logged.push(line) })
    assert.equal(result.migrated, true)
    assert.equal(result.removed, false)
    assert.equal(result.reason, 'delete-failed')
    assert.deepEqual(snapshot(to), rows)
    assert.equal(fs.existsSync(from), true)
    assert.ok(logged.some(line => /删除失败/.test(line)), logged.join(' | '))
  } finally { fs.rmSync(base, { recursive: true, force: true }) }
})

test('应用数据目录含符号链接时拒绝迁移，旧目录与树外文件毫发无损', () => {
  const { base, from, to } = homeFixture()
  try {
    seed(from, { 'data/config.json': '{"dock":true}' })
    const outside = path.join(base, 'outside')
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'not part of the home')
    let linked = false
    try { fs.symlinkSync(outside, path.join(from, 'data', 'link'), 'junction'); linked = true } catch { /* 建不出链接就跳过 */ }
    if (linked) {
      const before = snapshot(from)
      assert.throws(() => updater.migrateHome(from, to, fs, { attempts: 1 }), /链接|非普通文件/)
      assert.equal(fs.existsSync(to), false)
      assert.equal(fs.existsSync(path.join(outside, 'secret.txt')), true)
      assert.deepEqual(snapshot(from), before)
    }
  } finally { fs.rmSync(base, { recursive: true, force: true }) }
})

// ── 3.0.0 统一数据根迁移：%USERPROFILE%\.fish-dock → %USERPROFILE%\.atoll ──
test('统一数据根迁完静默清除：三官方插件命名空间与 storage.json 无损转换，校验通过后自动删除旧 .fish-dock', () => {
  const { base, from, to } = dataRootFixture()
  try {
    const rows = {
      'host/storage.json': JSON.stringify({ pluginId: 'host', directory: 'host', pluginVersion: '2.4.2', dataSchema: 1 }),
      'host/config/config.json': '{"display":"island","autoUpdateCheck":true}',
      'host/config/plugins.json': JSON.stringify({
        active: ['fish.feishu', 'fish.clash', 'acme.weather'],
        dirs: { 'fish.feishu': '.fishplugin-feishu', 'fish.magpie': '.fishplugin-magpie' },
      }),
      'host/credentials/github.json': '{"token":"gh-secret"}',
      '.fishplugin-feishu/storage.json': JSON.stringify({ pluginId: 'fish.feishu', directory: '.fishplugin-feishu', pluginVersion: '2.2.0', dataSchema: 1 }),
      '.fishplugin-feishu/credentials/bot.json': '{"appSecret":"feishu-s"}',
      '.fishplugin-clash/storage.json': JSON.stringify({ pluginId: 'fish.clash', directory: '.fishplugin-clash', pluginVersion: '2.5.3', dataSchema: 1 }),
      '.fishplugin-clash/config/profiles.yaml': 'proxies:\n  - name: demo\n',
      '.fishplugin-magpie/storage.json': JSON.stringify({ pluginId: 'fish.magpie', directory: '.fishplugin-magpie', pluginVersion: '2.5.4', dataSchema: 1 }),
      '.fishplugin-magpie/config/library.json': '{"rules":["zh"]}',
      '.plugin.acme.weather/storage.json': JSON.stringify({ pluginId: 'acme.weather', directory: '.plugin.acme.weather', pluginVersion: '1.0.0', dataSchema: 1 }),
      '.plugin.acme.weather/config/city.json': '{"city":"Shanghai"}',
    }
    seed(from, rows)
    const said = []
    const result = updater.migrateDataRoot(from, to, fs, { report: text => said.push(text), log: () => {}, attempts: 1 })
    assert.equal(result.migrated, true)
    assert.equal(result.removed, true, '校验通过后必须自动静默清除旧 .fish-dock')
    assert.equal(result.reason, 'removed')
    assert.equal(result.files, Object.keys(rows).length)
    assert.equal(result.rewritten, 4, '3 个官方 storage.json + 1 个 host/config/plugins.json 应无损转换')
    assert.equal(fs.existsSync(from), false, '旧目录 .fish-dock 必须已自动静默删除')
    assert.deepEqual(fs.readdirSync(base).sort(), [updater.DATA_TO])

    // 验证官方插件目录与归属转换
    for (const key of ['feishu', 'clash', 'magpie']) {
      assert.equal(fs.existsSync(path.join(to, `.fishplugin-${key}`)), false, `旧插件目录名不应出现在新根：.fishplugin-${key}`)
      const st = JSON.parse(fs.readFileSync(path.join(to, `.atoll-plugin-${key}/storage.json`), 'utf8'))
      assert.equal(st.pluginId, `atoll.${key}`)
      assert.equal(st.directory, `.atoll-plugin-${key}`)
    }
    // 验证插件数据文件逐字节完整
    assert.equal(fs.readFileSync(path.join(to, '.atoll-plugin-feishu/credentials/bot.json'), 'utf8'), '{"appSecret":"feishu-s"}')
    assert.equal(fs.readFileSync(path.join(to, '.atoll-plugin-clash/config/profiles.yaml'), 'utf8'), 'proxies:\n  - name: demo\n')
    assert.equal(fs.readFileSync(path.join(to, '.atoll-plugin-magpie/config/library.json'), 'utf8'), '{"rules":["zh"]}')
    // 验证 host/config/plugins.json 无损转换
    const pluginsIdx = JSON.parse(fs.readFileSync(path.join(to, 'host/config/plugins.json'), 'utf8'))
    assert.deepEqual(pluginsIdx.active, ['atoll.feishu', 'atoll.clash', 'acme.weather'])
    assert.deepEqual(pluginsIdx.dirs, { 'atoll.feishu': '.atoll-plugin-feishu', 'atoll.magpie': '.atoll-plugin-magpie' })
    // 验证宿主与第三方插件数据原样保留
    assert.equal(fs.readFileSync(path.join(to, 'host/credentials/github.json'), 'utf8'), '{"token":"gh-secret"}')
    assert.equal(fs.readFileSync(path.join(to, '.plugin.acme.weather/config/city.json'), 'utf8'), '{"city":"Shanghai"}')
    const thirdStorage = JSON.parse(fs.readFileSync(path.join(to, '.plugin.acme.weather/storage.json'), 'utf8'))
    assert.equal(thirdStorage.pluginId, 'acme.weather')
    assert.equal(thirdStorage.directory, '.plugin.acme.weather')
    // 安装器日志保持纯 ASCII
    for (const line of said) assert.match(line, /^[\x20-\x7e]*$/, line)
    assert.ok(said.some(line => line.includes(`${Object.keys(rows).length} files verified`)), said.join(' | '))
  } finally { fs.rmSync(base, { recursive: true, force: true }) }
})

test('统一数据根校验失败或目标已存在时，旧 .fish-dock 毫发无损、不留半成品 .atoll', () => {
  // 1) 目标 .atoll 已存在：直接跳过，旧 .fish-dock 毫发无损，已有 .atoll 不被覆盖
  {
    const { base, from, to } = dataRootFixture()
    try {
      seed(from, { 'host/config/config.json': '{"old":true}', '.fishplugin-feishu/storage.json': '{"pluginId":"fish.feishu","directory":".fishplugin-feishu"}' })
      seed(to, { 'host/config/config.json': '{"new":true}' })
      const beforeFrom = snapshot(from)
      const beforeTo = snapshot(to)
      const result = updater.migrateDataRoot(from, to, fs, { attempts: 1 })
      assert.deepEqual(result, { migrated: false, removed: false, reason: 'target-exists', files: 0, rewritten: 0 })
      assert.deepEqual(snapshot(from), beforeFrom, '旧 .fish-dock 必须毫发无损')
      assert.deepEqual(snapshot(to), beforeTo, '已有 .atoll 不得被覆盖')
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 2) 非转换文件摘要校验失败：删半成品 .atoll，旧 .fish-dock 毫发无损
  {
    const { base, from, to } = dataRootFixture()
    try {
      seed(from, {
        'host/config/config.json': '{"display":"island"}',
        '.fishplugin-feishu/storage.json': JSON.stringify({ pluginId: 'fish.feishu', directory: '.fishplugin-feishu', pluginVersion: '2.2.0', dataSchema: 1 }),
        '.fishplugin-feishu/credentials/bot.json': '{"secret":"must-not-corrupt"}',
      })
      const before = snapshot(from)
      const io = { ...fs, copyFileSync: (source, dest) => fs.writeFileSync(dest, 'corrupted-bytes') }
      assert.throws(() => updater.migrateDataRoot(from, to, io, { attempts: 1 }), /摘要不一致/)
      assert.equal(fs.existsSync(to), false, '半成品 .atoll 必须被删除')
      assert.deepEqual(snapshot(from), before, '旧 .fish-dock 必须毫发无损')
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 3) 转换后 storage.json 落盘校验失败：删半成品 .atoll，旧 .fish-dock 毫发无损
  {
    const { base, from, to } = dataRootFixture()
    try {
      seed(from, {
        '.fishplugin-clash/storage.json': JSON.stringify({ pluginId: 'fish.clash', directory: '.fishplugin-clash', pluginVersion: '2.5.3', dataSchema: 1 }),
      })
      const before = snapshot(from)
      const io = { ...fs, writeFileSync: (dest, data) => fs.writeFileSync(dest, String(data) + 'tampered') }
      assert.throws(() => updater.migrateDataRoot(from, to, io, { attempts: 1 }), /转换文件校验不一致/)
      assert.equal(fs.existsSync(to), false, '半成品 .atoll 必须被删除')
      assert.deepEqual(snapshot(from), before, '旧 .fish-dock 必须毫发无损')
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 4) 路径映射碰撞（旧目录里同时混有 .fishplugin-feishu 与 .atoll-plugin-feishu）：拒绝迁移，旧目录完好
  {
    const { base, from, to } = dataRootFixture()
    try {
      seed(from, {
        '.fishplugin-feishu/config/a.json': '{"v":1}',
        '.atoll-plugin-feishu/config/a.json': '{"v":2}',
      })
      const before = snapshot(from)
      assert.throws(() => updater.migrateDataRoot(from, to, fs, { attempts: 1 }), /目标路径冲突/)
      assert.equal(fs.existsSync(to), false)
      assert.deepEqual(snapshot(from), before)
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 5) 符号链接拒绝迁移
  {
    const { base, from, to } = dataRootFixture()
    try {
      seed(from, { 'host/config/config.json': '{}' })
      const outside = path.join(base, 'outside')
      fs.mkdirSync(outside, { recursive: true })
      fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside')
      let linked = false
      try { fs.symlinkSync(outside, path.join(from, 'host', 'link'), 'junction'); linked = true } catch {}
      if (linked) {
        const before = snapshot(from)
        assert.throws(() => updater.migrateDataRoot(from, to, fs, { attempts: 1 }), /链接|非普通文件/)
        assert.equal(fs.existsSync(to), false)
        assert.deepEqual(snapshot(from), before)
      }
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 6) 删旧 .fish-dock 遇到占用锁：不视为失败，新 .atoll 完好保留，旧目录记日志
  {
    const { base, from, to } = dataRootFixture()
    try {
      seed(from, { '.fishplugin-magpie/storage.json': JSON.stringify({ pluginId: 'fish.magpie', directory: '.fishplugin-magpie', pluginVersion: '2.5.4', dataSchema: 1 }) })
      const logged = []
      const io = { ...fs, rmSync: (target, options) => { if (path.resolve(target) === path.resolve(from)) throw Object.assign(Error('模拟占用'), { code: 'EBUSY' }); fs.rmSync(target, options) } }
      const result = updater.migrateDataRoot(from, to, io, { attempts: 1, log: line => logged.push(line) })
      assert.equal(result.migrated, true)
      assert.equal(result.removed, false)
      assert.equal(result.reason, 'delete-failed')
      assert.equal(fs.existsSync(from), true)
      assert.equal(JSON.parse(fs.readFileSync(path.join(to, '.atoll-plugin-magpie/storage.json'), 'utf8')).pluginId, 'atoll.magpie')
      assert.ok(logged.some(line => /删除失败/.test(line)))
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
  // 7) 插件运行时目录（如 Magpie Bun 缓存与技能软链）跳过不跟进，普通文件全量核验迁移，树外文件毫发无损
  {
    const { base, from, to } = dataRootFixture()
    try {
      seed(from, {
        '.fishplugin-magpie/storage.json': JSON.stringify({ pluginId: 'fish.magpie', directory: '.fishplugin-magpie', pluginVersion: '2.5.4', dataSchema: 1 }),
        '.fishplugin-magpie/credentials/magpie-runtime/data/config.json': '{"ok":true}',
      })
      const outside = path.join(base, 'outside-skill')
      fs.mkdirSync(outside, { recursive: true })
      fs.writeFileSync(path.join(outside, 'SKILL.md'), 'keep-me-intact')
      const linkDir = path.join(from, '.fishplugin-magpie/credentials/magpie-runtime/data/library/skills')
      fs.mkdirSync(linkDir, { recursive: true })
      let linked = false
      try { fs.symlinkSync(outside, path.join(linkDir, 'ego-browser'), 'junction'); linked = true } catch {}
      if (linked) {
        const result = updater.migrateDataRoot(from, to, fs, { attempts: 1 })
        assert.equal(result.migrated, true)
        assert.equal(result.removed, true)
        assert.equal(fs.existsSync(from), false, '旧 .fish-dock 必须静默清除')
        assert.equal(fs.readFileSync(path.join(to, '.atoll-plugin-magpie/credentials/magpie-runtime/data/config.json'), 'utf8'), '{"ok":true}')
        assert.equal(fs.readFileSync(path.join(outside, 'SKILL.md'), 'utf8'), 'keep-me-intact', '树外技能目录绝不能被修改或删除')
      }
    } finally { fs.rmSync(base, { recursive: true, force: true }) }
  }
})

// ── 3.0.0 覆盖 2.x 升级：清理旧主程序与随包固定版 WebView2 ──────────────────
const WEBVIEW2_OLD_FILES = [
  'resources/webview2/msedgewebview2.exe',
  'resources/webview2/EBWebView/old.dll',
  'resources/licenses/WebView2-Fixed-Version.html',
]
const WEBVIEW2_OLD_CONTENT = {
  'resources/licenses/WebView2-Fixed-Version.html': '<html>fixed version terms</html>',
  'resources/webview2/msedgewebview2.exe': 'MZ fixed runtime 155.0.4283.62',
  'resources/webview2/EBWebView/old.dll': 'fixed runtime dll',
}
async function webviewUpgradeFixture({ ownership = true } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'atoll-webview-'))
  const installRoot = path.join(base, '安装 目录'), stage = path.join(base, 'stage')
  fs.mkdirSync(installRoot); fs.mkdirSync(stage)
  const oldResources = {
    'resources/node/node.exe': 'node-24',
    'resources/node/LICENSE': 'node terms',
    'resources/licenses/Wakuwaku.txt': 'wakuwaku terms',
    ...WEBVIEW2_OLD_CONTENT,
  }
  seed(installRoot, oldResources)
  seed(installRoot, {
    'resources/manifest.json': JSON.stringify({
      schema: 2, product: 'FISH Dock', version: '2.1.8', architecture: 'x86_64',
      node_version: '24.14.0', webview2_version: '155.0.4283.62',
      files: Object.entries(oldResources).map(([name, data]) => ({
        path: name.slice('resources/'.length), bytes: Buffer.byteLength(data), sha256: createHash('sha256').update(data).digest('hex'),
      })),
    }),
  })
  if (ownership) {
    seed(installRoot, { 'FISH-Dock.exe': 'MZ 2.1.8 program', 'install-update.cjs': 'old updater', 'install-stop.ps1': 'old stopper' })
    const owned = ['FISH-Dock.exe', 'install-update.cjs', 'install-stop.ps1', 'resources/manifest.json', ...Object.keys(oldResources)]
    const rows = owned.map(name => {
      const bytes = fs.readFileSync(path.join(installRoot, ...name.split('/')))
      return { path: name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    })
    seed(installRoot, { 'install-manifest.json': JSON.stringify({ schema: 1, product: 'FISH Dock', version: '2.1.8', files: rows }) })
  }
  seed(path.join(base, 'Atoll'), {
    'webview/Default/Cookies': 'sqlite-cookies',
    'webview/EBWebView/Local State': '{"profile":true}',
    'settings.json': '{"dock":"user-settings"}',
  })
  const newResources = {
    'node/node.exe': 'node-24',
    'node/LICENSE': 'node terms',
    'licenses/Wakuwaku.txt': 'wakuwaku terms',
    'licenses/NOTICE.txt': 'Atoll runtime resources',
    'licenses/runtime-sources.json': '{"schema":1,"node":{}}',
    'manifest.json': JSON.stringify({ schema: 2, product: 'Atoll', version: '3.0.0', architecture: 'x86_64', node_version: '24.14.0', files: [] }),
  }
  seed(path.join(stage, 'resources'), newResources)
  seed(stage, { 'Atoll.exe': 'MZ 3.0.0 program' })
  fs.copyFileSync(path.join(root, 'scripts/install-update.cjs'), path.join(stage, 'install-update.cjs'))
  fs.copyFileSync(path.join(root, 'scripts/install-stop.ps1'), path.join(stage, 'install-stop.ps1'))
  await writeOwnershipManifest(path.join(stage, 'Atoll.exe'), path.join(stage, 'resources'),
    Object.keys(newResources), path.join(stage, 'install-manifest.json'), '3.0.0')
  return { base, installRoot, stage }
}

test('3.0.0 Setup 覆盖 2.x：旧 FISH-Dock.exe 与 resources/webview2 经事务清理，用户数据原样保留', async () => {
  const f = await webviewUpgradeFixture()
  try {
    const userBefore = snapshot(path.join(f.base, 'Atoll'))
    const moved = []
    const io = {
      ...fs,
      renameSync(from, to) {
        if (String(to).includes(path.join('.atoll-install-transaction', 'old'))) {
          moved.push(path.relative(f.installRoot, from).split(path.sep).join('/'))
        }
        return fs.renameSync(from, to)
      },
    }
    const result = updater.update(f.stage, f.installRoot, io)
    for (const name of [...WEBVIEW2_OLD_FILES, 'FISH-Dock.exe']) {
      assert.equal(fs.existsSync(path.join(f.installRoot, ...name.split('/'))), false, `旧文件必须清掉：${name}`)
      assert.ok(moved.includes(name), `旧文件要先进事务暂存再丢弃：${name}`)
    }
    assert.equal(fs.readFileSync(path.join(f.installRoot, 'Atoll.exe'), 'utf8'), 'MZ 3.0.0 program')
    assert.equal(fs.existsSync(path.join(f.installRoot, 'resources/webview2')), false, '空出来的 webview2 目录一并回收')
    assert.equal(fs.existsSync(path.join(f.installRoot, '.atoll-install-transaction')), false, '事务目录随提交收回')
    assert.deepEqual(snapshot(path.join(f.base, 'Atoll')), userBefore)
    const after = JSON.parse(fs.readFileSync(path.join(f.installRoot, 'install-manifest.json'), 'utf8'))
    assert.equal(after.product, 'Atoll')
    assert.equal(after.version, '3.0.0')
    assert.equal(after.files.some(file => /webview2|WebView2-Fixed-Version/i.test(file.path)), false)
    assert.ok(result.removed >= WEBVIEW2_OLD_FILES.length + 1)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('3.0.0 Setup 覆盖无归属清单的 2.x：按旧 resources/manifest.json 清理随包 WebView2', async () => {
  const f = await webviewUpgradeFixture({ ownership: false })
  try {
    const userBefore = snapshot(path.join(f.base, 'Atoll'))
    const result = updater.update(f.stage, f.installRoot)
    for (const name of WEBVIEW2_OLD_FILES) {
      assert.equal(fs.existsSync(path.join(f.installRoot, ...name.split('/'))), false)
    }
    assert.equal(fs.existsSync(path.join(f.installRoot, 'resources/webview2')), false)
    assert.deepEqual(snapshot(path.join(f.base, 'Atoll')), userBefore)
    assert.ok(result.obsolete >= WEBVIEW2_OLD_FILES.length)
    assert.equal(fs.existsSync(path.join(f.installRoot, 'install-manifest.json')), true)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('3.0.0 Setup 覆盖 2.x：提交阶段锁定安装清单时整体回滚并报错，旧文件回到原位', async () => {
  const f = await webviewUpgradeFixture()
  try {
    const before = snapshot(f.installRoot)
    const userBefore = snapshot(path.join(f.base, 'Atoll'))
    const staging = path.join(f.installRoot, '.atoll-install-transaction', 'new')
    const locked = {
      ...fs,
      renameSync(from, to) {
        if (to === path.join(f.installRoot, 'install-manifest.json') && String(from).startsWith(staging + path.sep)) {
          throw Object.assign(Error('模拟安装清单被占用'), { code: 'EBUSY' })
        }
        return fs.renameSync(from, to)
      },
    }
    assert.throws(() => updater.update(f.stage, f.installRoot, locked), /模拟安装清单被占用/)
    assert.deepEqual(snapshot(f.installRoot), { ...before, [updater.FAILED]: 'rolled-back' })
    assert.deepEqual(snapshot(path.join(f.base, 'Atoll')), userBefore)
    assert.equal(fs.existsSync(path.join(f.installRoot, '.atoll-install-transaction')), false)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('3.0.0 Setup 覆盖 2.x：旧 resources/webview2 文件被占用时更新失败并整体回滚', async () => {
  const f = await webviewUpgradeFixture()
  try {
    const before = snapshot(f.installRoot)
    const userBefore = snapshot(path.join(f.base, 'Atoll'))
    const lockedFile = path.join(f.installRoot, 'resources', 'webview2', 'msedgewebview2.exe')
    const transaction = path.join(f.installRoot, '.atoll-install-transaction', 'old')
    let attempts = 0
    const io = {
      ...fs,
      renameSync(from, to) {
        if (path.resolve(from) === path.resolve(lockedFile) && String(to).startsWith(transaction + path.sep)) {
          attempts += 1
          throw Object.assign(Error('模拟旧 WebView2 运行时文件被占用'), { code: 'EBUSY' })
        }
        return fs.renameSync(from, to)
      },
    }
    let failure
    try { updater.update(f.stage, f.installRoot, io) } catch (error) { failure = error }
    assert.ok(failure)
    assert.match(failure.message, /模拟旧 WebView2 运行时文件被占用/)
    assert.equal(attempts, 1)
    assert.deepEqual(snapshot(f.installRoot), { ...before, [updater.FAILED]: 'rolled-back' })
    assert.equal(fs.readFileSync(lockedFile, 'utf8'), 'MZ fixed runtime 155.0.4283.62')
    assert.equal(fs.readFileSync(path.join(f.installRoot, 'FISH-Dock.exe'), 'utf8'), 'MZ 2.1.8 program')
    assert.deepEqual(snapshot(path.join(f.base, 'Atoll')), userBefore)
    assert.equal(fs.existsSync(path.join(f.installRoot, '.atoll-install-transaction')), false)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('3.0.0 统一数据根迁移：保留 Magpie 资源库外部技能联接并自动重指向 Agent 悬空技能与复制标记', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'atoll-magpie-links-'))
  try {
    const home = path.join(base, 'home')
    const externalSkill = path.join(base, 'external-ego-browser')
    const externalCache = path.join(base, 'external-bun-cache')
    const externalOwnSkill = path.join(base, 'user-own-skill')
    seed(externalSkill, { 'SKILL.md': '# ego-browser\nexternal skill' })
    seed(externalCache, { 'pkg.bin': 'cache-data' })
    seed(externalOwnSkill, { 'SKILL.md': '# user-own\nuntouched' })

    const legacy = path.join(home, '.fish-dock')
    const next = path.join(home, '.atoll')
    const oldLibSkills = path.join(legacy, '.fishplugin-magpie', 'credentials', 'magpie-runtime', 'data', 'library', 'skills')
    const oldCacheDir = path.join(legacy, '.fishplugin-magpie', 'credentials', 'magpie-runtime', 'data', 'cache')
    seed(legacy, {
      'host/config/settings.json': '{"theme":"glass"}',
      '.fishplugin-magpie/storage.json': JSON.stringify({
        pluginId: 'fish.magpie',
        directory: '.fishplugin-magpie',
        pluginVersion: '2.5.4',
        dataSchema: 1,
      }),
      '.fishplugin-magpie/credentials/magpie-runtime/data/library/skills/tdd/SKILL.md': '# tdd',
    })
    fs.mkdirSync(oldLibSkills, { recursive: true })
    fs.mkdirSync(oldCacheDir, { recursive: true })
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    // 外部技能目录联接：必须无损保留
    fs.symlinkSync(externalSkill, path.join(oldLibSkills, 'ego-browser'), linkType)
    // 运行时缓存目录联接：安全跳过且绝不破坏外部缓存
    fs.symlinkSync(externalCache, path.join(oldCacheDir, 'bun-link'), linkType)

    // 模拟各 Agent 指向旧 .fish-dock 的技能联接 + .magpie-library 复制标记 + 用户自有链接
    const claudeSkills = path.join(home, '.claude', 'skills')
    const dshSkills = path.join(home, '.dsh', 'skills')
    const geminiSkill = path.join(home, '.gemini', 'config', 'skills', 'tdd')
    fs.mkdirSync(claudeSkills, { recursive: true })
    fs.mkdirSync(dshSkills, { recursive: true })
    fs.symlinkSync(path.join(oldLibSkills, 'tdd'), path.join(claudeSkills, 'tdd'), linkType)
    fs.symlinkSync(path.join(oldLibSkills, 'ego-browser'), path.join(claudeSkills, 'ego-browser'), linkType)
    fs.symlinkSync(externalOwnSkill, path.join(claudeSkills, 'my-own'), linkType)
    fs.symlinkSync(path.join(oldLibSkills, 'tdd'), path.join(dshSkills, 'tdd'), linkType)
    seed(geminiSkill, {
      'SKILL.md': '# tdd',
      '.magpie-library': `copied from ${path.join(oldLibSkills, 'tdd')} by magpie, and copied again when it changes\nhash abcdef\n`,
    })

    const result = updater.migrateDataRoot(legacy, next)
    assert.equal(result.migrated, true)
    assert.equal(result.removed, true)
    assert.equal(result.preservedLinks, 1)
    assert.equal(result.repointedLinks, 3)
    assert.equal(result.updatedMarkers, 1)
    assert.equal(fs.existsSync(legacy), false)

    // 1. Magpie 资源库里的外部技能联接原样恢复，外部目录毫发无损
    const newEgoLink = path.join(next, '.atoll-plugin-magpie', 'credentials', 'magpie-runtime', 'data', 'library', 'skills', 'ego-browser')
    assert.equal(fs.lstatSync(newEgoLink).isSymbolicLink(), true)
    assert.equal(fs.readFileSync(path.join(newEgoLink, 'SKILL.md'), 'utf8'), '# ego-browser\nexternal skill')
    assert.equal(fs.readFileSync(path.join(externalSkill, 'SKILL.md'), 'utf8'), '# ego-browser\nexternal skill')
    // 2. 运行时缓存联接未复制进新目录，但外部缓存目录毫发无损
    assert.equal(fs.existsSync(path.join(next, '.atoll-plugin-magpie', 'credentials', 'magpie-runtime', 'data', 'cache', 'bun-link')), false)
    assert.equal(fs.readFileSync(path.join(externalCache, 'pkg.bin'), 'utf8'), 'cache-data')
    // 3. Agent 技能联接全部改指向新 .atoll 路径并可读
    const newLibSkills = path.join(next, '.atoll-plugin-magpie', 'credentials', 'magpie-runtime', 'data', 'library', 'skills')
    const norm = p => p.replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '').toLowerCase()
    assert.equal(norm(fs.readlinkSync(path.join(claudeSkills, 'tdd'))), norm(path.join(newLibSkills, 'tdd')))
    assert.equal(norm(fs.readlinkSync(path.join(claudeSkills, 'ego-browser'))), norm(path.join(newLibSkills, 'ego-browser')))
    assert.equal(norm(fs.readlinkSync(path.join(dshSkills, 'tdd'))), norm(path.join(newLibSkills, 'tdd')))
    assert.equal(fs.readFileSync(path.join(claudeSkills, 'ego-browser', 'SKILL.md'), 'utf8'), '# ego-browser\nexternal skill')
    // 4. 用户指向外部目录的自有链接绝不被误改
    assert.equal(norm(fs.readlinkSync(path.join(claudeSkills, 'my-own'))), norm(externalOwnSkill))
    // 5. .magpie-library 标记里的旧路径更新为新 .atoll 路径，且 hash 行保留
    const markerText = fs.readFileSync(path.join(geminiSkill, '.magpie-library'), 'utf8')
    assert.ok(markerText.includes(path.join(newLibSkills, 'tdd')))
    assert.ok(markerText.includes('hash abcdef'))
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})
