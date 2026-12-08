import assert from 'node:assert/strict'
import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const require=createRequire(import.meta.url)
const load=()=>require('./install-update.cjs')
const sha=b=>createHash('sha256').update(b).digest('hex')
function fixture(){const base=fs.mkdtempSync(path.join(os.tmpdir(),'atoll-update-中文 ')),root=path.join(base,'安装 目录'),stage=path.join(base,'stage');fs.mkdirSync(root);fs.mkdirSync(stage);return {base,root,stage}}
function put(root,name,data){fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});fs.writeFileSync(path.join(root,name),data)}
function release(stage,files,version='3.0.0',product='Atoll'){for(const [p,b]of Object.entries(files))put(stage,p,b);const owned=Object.entries(files).map(([p,b])=>({path:p,bytes:Buffer.byteLength(b),sha256:sha(b)}));put(stage,'install-manifest.json',JSON.stringify({schema:1,product,version,files:owned}));}

test('覆盖更新仅清理受管旧文件，保留无归属文件与用户插件资料',()=>{const f=fixture();try{release(f.stage,{'Atoll.exe':'new','resources/node/node.exe':'node24'});put(f.root,'Atoll.exe','old');put(f.root,'resources/obsolete.js','oldjs');put(f.root,'resources/user.txt','mine');put(f.root,'data/plugins/config.json','secret');put(f.root,'install-manifest.json',JSON.stringify({schema:1,product:'Atoll',version:'3.0.0',files:[{path:'Atoll.exe',sha256:sha('old'),bytes:3},{path:'resources/obsolete.js',sha256:sha('oldjs'),bytes:5}]}));load().update(f.stage,f.root);assert.equal(fs.readFileSync(path.join(f.root,'Atoll.exe'),'utf8'),'new');assert.equal(fs.existsSync(path.join(f.root,'resources/obsolete.js')),false);assert.equal(fs.readFileSync(path.join(f.root,'resources/user.txt'),'utf8'),'mine');assert.equal(fs.readFileSync(path.join(f.root,'data/plugins/config.json'),'utf8'),'secret');assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'install-manifest.json'))).version,'3.0.0');load().update(f.stage,f.root)}finally{fs.rmSync(f.base,{recursive:true,force:true})}})

test('摘要错误或越界归属清单在更新前停止，不触碰旧版本',()=>{const f=fixture();try{release(f.stage,{'Atoll.exe':'new'});put(f.root,'Atoll.exe','old');put(f.stage,'Atoll.exe','bad');assert.throws(()=>load().update(f.stage,f.root),/校验/);assert.equal(fs.readFileSync(path.join(f.root,'Atoll.exe'),'utf8'),'old');release(f.stage,{'../escape':'x'});assert.throws(()=>load().update(f.stage,f.root),/路径/)}finally{fs.rmSync(f.base,{recursive:true,force:true})}})

test('更新中途文件替换失败会恢复旧文件和归属清单',()=>{const f=fixture();try{release(f.stage,{'Atoll.exe':'new','resources/new.txt':'new'});put(f.root,'Atoll.exe','old');const io={...fs,renameSync(from,to){if(to===path.join(f.root,'resources/new.txt'))throw Error('模拟文件占用');return fs.renameSync(from,to)}};assert.throws(()=>load().update(f.stage,f.root,io),/模拟文件占用/);assert.equal(fs.readFileSync(path.join(f.root,'Atoll.exe'),'utf8'),'old');assert.equal(fs.existsSync(path.join(f.root,'resources/new.txt')),false);assert.equal(fs.existsSync(path.join(f.root,'install-manifest.json')),false)}finally{fs.rmSync(f.base,{recursive:true,force:true})}})

test('命令行输出走安装器日志时是纯 ASCII，中文细节写进带 BOM 的 install.log', () => {
  const f = fixture()
  const out = path.join(f.base, 'stdio.txt'), err = path.join(f.base, 'stderr.txt')
  try {
    release(f.stage, { 'Atoll.exe': 'new', 'resources/runtime.bin': 'runtime' })
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'install-update.cjs')
    const ofd = fs.openSync(out, 'w'), efd = fs.openSync(err, 'w')
    let status
    try {
      status = spawnSync(process.execPath, [script, f.stage, f.root], { stdio: ['ignore', ofd, efd], windowsHide: true, timeout: 60000 }).status
    } finally { fs.closeSync(ofd); fs.closeSync(efd) }
    assert.equal(status, 0)
    const shown = fs.readFileSync(out)
    const text = shown.toString('utf8')
    assert.ok(text.includes('Installation complete'), `安装器那一屏该说结果：${text}`)
    for (const byte of shown) assert.ok(byte < 0x80, '安装器日志的字节只能是 ASCII（nsExec 按 OEM 代码页解释）')
    assert.equal(fs.readFileSync(err).length, 0, '成功安装不该往 stderr 写东西')
    assert.match(text.trimEnd(), /\{"version":"[^"]+","replaced":\d+.*\}$/, '最后一行仍是给安装器读的结果 JSON')
    const log = fs.readFileSync(path.join(f.root, 'install.log'))
    assert.deepEqual([...log.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'install.log 要带 BOM，记事本才认得出 UTF-8')
    const detail = log.subarray(3).toString('utf8')
    assert.ok(detail.includes('Atoll 安装详情'), `细节里应包含 Atoll 安装标题：${detail}`)
    assert.ok(detail.includes('安装完成'), `细节里该有用中文写的这一句：${detail}`)
    assert.match(detail, /\r\n/, '一句一行，记事本能正常换行')
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('装不成的报错也不把中文漏到安装器日志：路径换成问号，细节留在 install.log', () => {
  const f = fixture()
  const out = path.join(f.base, 'stdio.txt'), err = path.join(f.base, 'stderr.txt')
  try {
    put(f.stage, 'Atoll.exe', 'new')
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'install-update.cjs')
    const ofd = fs.openSync(out, 'w'), efd = fs.openSync(err, 'w')
    let status
    try {
      status = spawnSync(process.execPath, [script, f.stage, f.root], { stdio: ['ignore', ofd, efd], windowsHide: true, timeout: 60000 }).status
    } finally { fs.closeSync(ofd); fs.closeSync(efd) }
    assert.equal(status, 1, '装不成要给安装器一个失败码')
    const said = fs.readFileSync(err)
    for (const byte of said) assert.ok(byte < 0x80, 'stderr 也只能是 ASCII')
    assert.match(said.toString('utf8'), /^Installation update failed: /)
    for (const byte of fs.readFileSync(out)) assert.ok(byte < 0x80, 'stdout 也只能是 ASCII')
    const detail = fs.readFileSync(path.join(f.root, 'install.log')).subarray(3).toString('utf8')
    assert.match(detail, /安装更新失败：.*归属清单/, `install.log 里该有中文原因：${detail}`)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

function treeFiles(directory) {
  const rows = []
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      rows.push(path.relative(directory, full).split(path.sep).join('/'))
    }
  }
  walk(directory)
  return rows.sort()
}
function releaseBytes(root, names) {
  return names.reduce((sum, name) => {
    const file = path.join(root, ...name.split('/'))
    return sum + (fs.existsSync(file) ? fs.statSync(file).size : 0)
  }, 0)
}

test('升级清理彻底性：2.x 旧清单 20 个 → 3.0.0 新清单 12 个，更新后受管文件恰好 12 个、旧的 8 个不剩、用户文件还在', () => {
  const f = fixture()
  try {
    const shared = {
      'Atoll.exe': 'old-exe',
      'resources/manifest.json': '{"schema":2,"product":"FISH Dock","files":[]}',
      'resources/node/node.exe': 'node-20',
      'resources/node/LICENSE': 'node-license-20',
      'resources/webview2/msedgewebview2.exe': 'webview2-20',
      'resources/windhawk/windhawk.exe': 'windhawk-20',
      'resources/windhawk/Engine/64/windhawk.dll': 'windhawk-engine-20',
      'resources/licenses/Wakuwaku.txt': 'license-20',
      'resources/locale/zh-CN.pak': 'locale-20',
      'resources/theme/dark.css': 'theme-20',
      'resources/app/dispatcher.js': 'dispatcher-20',
      'resources/plugin-host.js': 'plugin-host-20',
    }
    const obsolete = {
      'resources/runtime-2.4/runtime.bin': 'runtime-24',
      'resources/runtime-2.4/deep/leaf.bin': 'leaf-24',
      'resources/node/node_modules/npm/bin/npm-cli.js': 'npm-24',
      'resources/windhawk/Compiler/bin/clang++.exe': 'clang-24',
      'resources/licenses/old-only-notice.txt': 'notice-24',
      'resources/webview2/EBWebView/old.dll': 'webview2-24',
      'resources/theme/light-old.css': 'theme-light-24',
      'resources/onedir-only/placeholder.txt': 'placeholder-24',
    }
    assert.equal(Object.keys(shared).length + Object.keys(obsolete).length, 20, '旧清单要有 20 条')
    for (const [name, data] of Object.entries({ ...shared, ...obsolete })) put(f.root, name, data)
    const drifted = { path: 'resources/windhawk/Compiler/bin/clang++.exe', bytes: 8, sha256: sha('clang-24') }
    put(f.root, drifted.path, 'clang-24-interrupted-rewrite')
    put(f.root, 'install-manifest.json', JSON.stringify({
      schema: 1, product: 'FISH Dock', version: '2.4.2',
      files: [...Object.entries({ ...shared, ...obsolete }).map(([p, b]) => ({ path: p, bytes: Buffer.byteLength(b), sha256: sha(b) }))
        .filter(row => row.path !== drifted.path), drifted],
    }))
    put(f.root, 'resources/user-notes.txt', 'mine')
    fs.mkdirSync(path.join(f.root, 'resources/node/tap-snapshots'), { recursive: true })
    put(f.base, 'Atoll/settings.json', '{"dock":"user-settings"}')
    put(f.base, '.atoll/state.json', '{"state":"user"}')
    const userDataBefore = { 'Atoll/settings.json': '{"dock":"user-settings"}', '.atoll/state.json': '{"state":"user"}' }

    const next = Object.fromEntries(Object.entries(shared).map(([name, data]) => [name, data.replace(/-20$/, '-30')]))
    release(f.stage, next, '3.0.0')
    assert.equal(Object.keys(next).length, 12, '新清单要有 12 条')

    const releaseNames = Object.keys(next), staleNames = Object.keys(obsolete)
    const beforeReleaseBytes = releaseBytes(f.root, [...releaseNames, ...staleNames])
    const log = []
    const result = load().update(f.stage, f.root, fs, { log: line => log.push(line) })
    const after = treeFiles(f.root)
    const afterReleaseBytes = releaseBytes(f.root, releaseNames)

    const managed = new Set([...Object.keys(shared), ...Object.keys(obsolete), 'install-manifest.json', 'install-state.json'])
    const stillManaged = after.filter(name => managed.has(name))
    const expected = [...new Set(['install-manifest.json', 'install-state.json', ...Object.keys(next)])]
    assert.deepEqual(stillManaged, [...expected].sort())
    assert.equal(stillManaged.filter(name => Object.keys(next).includes(name)).length, 12)
    assert.deepEqual(Object.keys(obsolete).filter(name => after.includes(name)), [])
    assert.equal(result.removed, 8)
    assert.equal(result.obsolete, 8)
    assert.equal(fs.readFileSync(path.join(f.root, 'resources/user-notes.txt'), 'utf8'), 'mine')
    for (const [name, text] of Object.entries(userDataBefore)) assert.equal(fs.readFileSync(path.join(f.base, ...name.split('/')), 'utf8'), text)
    for (const dir of ['resources/runtime-2.4', 'resources/node/node_modules', 'resources/windhawk/Compiler', 'resources/webview2/EBWebView', 'resources/onedir-only', 'resources/node/tap-snapshots']) {
      assert.equal(fs.existsSync(path.join(f.root, ...dir.split('/'))), false, `空目录要顺带清掉：${dir}`)
    }
    const emptyDirs = []
    const walkDirs = dir => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const full = path.join(dir, entry.name)
        if (fs.readdirSync(full).length === 0) emptyDirs.push(path.relative(f.root, full).split(path.sep).join('/'))
        walkDirs(full)
      }
    }
    walkDirs(f.root)
    assert.deepEqual(emptyDirs, [], '安装目录里不该留下任何空目录')
    for (const dir of ['resources', 'resources/node', 'resources/windhawk/Engine/64', 'resources/licenses', 'resources/theme']) {
      assert.equal(fs.existsSync(path.join(f.root, ...dir.split('/'))), true)
    }
    const detail = log.join('\n')
    assert.match(detail, /清理 8 个旧文件/)
    assert.match(detail, /回收 \d+ 个空目录/)
    assert.equal(fs.existsSync(path.join(f.root, '.atoll-install-transaction')), false, '事务目录必须随提交收回')
    const residue = after.filter(name => name.startsWith('.atoll-') || name.includes('journal.json') || name.startsWith('new/'))
    assert.deepEqual(residue, [], `安装目录里不许留下任何事务或暂存残骸：${JSON.stringify(residue)}`)
    assert.equal(releaseBytes(f.root, staleNames), 0)
    assert.ok(afterReleaseBytes > 0)
    assert.ok(afterReleaseBytes < beforeReleaseBytes)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('清理可回滚：提交中途失败时，已移走的旧受管文件与主程序原样恢复', () => {
  const f = fixture()
  try {
    const shared = { 'FISH-Dock.exe': 'old-exe', 'resources/keep.bin': 'keep-old' }
    const obsolete = { 'resources/gone.bin': 'gone-old', 'resources/old-dir/gone2.bin': 'gone2-old' }
    for (const [name, data] of Object.entries({ ...shared, ...obsolete })) put(f.root, name, data)
    put(f.root, 'install-manifest.json', JSON.stringify({
      schema: 1, product: 'FISH Dock', version: '2.4.2',
      files: Object.entries({ ...shared, ...obsolete }).map(([p, b]) => ({ path: p, bytes: Buffer.byteLength(b), sha256: sha(b) })),
    }))
    release(f.stage, { 'Atoll.exe': 'new-exe', 'resources/keep.bin': 'keep-new' }, '3.0.0')
    const before = treeFiles(f.root)
    const staging = path.join(f.root, '.atoll-install-transaction', 'new')
    const failing = {
      ...fs,
      renameSync(from, to) {
        if (to === path.join(f.root, 'install-manifest.json') && from.startsWith(staging + path.sep)) throw Object.assign(Error('模拟提交中断'), { code: 'EBUSY' })
        return fs.renameSync(from, to)
      },
    }
    assert.throws(() => load().update(f.stage, f.root, failing), /模拟提交中断/)
    assert.equal(fs.readFileSync(path.join(f.root, load().FAILED), 'utf8'), 'rolled-back')
    assert.deepEqual(treeFiles(f.root), [...before, load().FAILED].sort())
    assert.equal(fs.readFileSync(path.join(f.root, 'FISH-Dock.exe'), 'utf8'), 'old-exe')
    assert.equal(fs.readFileSync(path.join(f.root, 'resources/gone.bin'), 'utf8'), 'gone-old')
    assert.equal(fs.readFileSync(path.join(f.root, 'resources/old-dir/gone2.bin'), 'utf8'), 'gone2-old')
    assert.equal(fs.existsSync(path.join(f.root, '.atoll-install-transaction')), false)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('单层升级 2.x → 3.0.0：有旧清单时收走 FISH-Dock.exe 与 FISH-Dock-sensors.exe，无归属文件不动', () => {
  const f = fixture()
  try {
    const owned = { 'FISH-Dock.exe': 'MZ 2.4.2 program', 'resources/file.bin': 'runtime' }
    for (const [name, data] of Object.entries(owned)) put(f.root, name, data)
    put(f.root, 'FISH-Dock-sensors.exe', 'MZ 2.x sensors helper')
    put(f.root, 'keep-me.txt', 'not ours')
    put(f.root, 'install-manifest.json', JSON.stringify({
      schema: 1, product: 'FISH Dock', version: '2.4.2',
      files: Object.entries(owned).map(([p, b]) => ({ path: p, bytes: Buffer.byteLength(b), sha256: sha(b) })),
    }))
    release(f.stage, { 'Atoll.exe': 'MZ 3.0.0 program', 'resources/file.bin': 'runtime' }, '3.0.0')
    const result = load().update(f.stage, f.root)
    assert.equal(fs.existsSync(path.join(f.root, 'FISH-Dock.exe')), false, '2.x 主程序必须被收走')
    assert.equal(fs.existsSync(path.join(f.root, 'FISH-Dock-sensors.exe')), false, '2.x 传感器助手同样要收走')
    assert.equal(fs.readFileSync(path.join(f.root, 'keep-me.txt'), 'utf8'), 'not ours', '无归属文件一个都不能少')
    assert.equal(fs.readFileSync(path.join(f.root, 'Atoll.exe'), 'utf8'), 'MZ 3.0.0 program')
    assert.ok(result.removed >= 2, `清理计数要含这两份旧 exe：${JSON.stringify(result)}`)
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('已提交事务清理失败保留新版本且不写未开始标记，下次可继续清理', () => {
  const f = fixture()
  try {
    release(f.stage, { 'Atoll.exe': 'new' })
    put(f.root, 'Atoll.exe', 'old')
    const tx = path.join(f.root, '.atoll-install-transaction')
    const io = { ...fs, rmSync(target, options) {
      if (target === tx) throw Error('模拟事务目录被占用')
      return fs.rmSync(target, options)
    } }
    const logs = []
    const result = load().update(f.stage, f.root, io, {log: text => logs.push(text)})
    assert.equal(result.version, '3.0.0')
    assert.equal(fs.readFileSync(path.join(f.root, 'Atoll.exe'), 'utf8'), 'new')
    assert.equal(fs.existsSync(path.join(f.root, load().FAILED)), false)
    assert.equal(JSON.parse(fs.readFileSync(path.join(tx, 'journal.json'))).committed, true)
    assert.ok(logs.some(line => line.includes('清理未完成')))
    load().recover(f.root)
    assert.equal(fs.existsSync(tx), false)
    assert.equal(fs.readFileSync(path.join(f.root, 'Atoll.exe'), 'utf8'), 'new')
  } finally { fs.rmSync(f.base, {recursive:true, force:true}) }
})

test('成功安装不留失败标记，旧标记也会被清掉', () => {
  const f = fixture()
  try {
    release(f.stage, { 'Atoll.exe': 'new' })
    put(f.root, 'Atoll.exe', 'old')
    put(f.root, load().FAILED, 'rolled-back')
    load().update(f.stage, f.root)
    assert.equal(fs.existsSync(path.join(f.root, load().FAILED)), false, '成功之后不许留失败标记')
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('事务开始前失败写 not-written：文件没动过，不许说成已恢复', () => {
  const f = fixture()
  try {
    release(f.stage, { 'Atoll.exe': 'new' })
    put(f.root, 'Atoll.exe', 'old')
    put(f.stage, 'Atoll.exe', 'tampered')
    assert.throws(() => load().update(f.stage, f.root), /校验/)
    assert.equal(fs.readFileSync(path.join(f.root, load().FAILED), 'utf8'), 'not-written')
    assert.equal(fs.readFileSync(path.join(f.root, 'Atoll.exe'), 'utf8'), 'old')
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('提交阶段失败且回滚成功写 rolled-back：旧文件真的回到原位', () => {
  const f = fixture()
  try {
    release(f.stage, { 'Atoll.exe': 'new', 'resources/new.txt': 'new' })
    put(f.root, 'Atoll.exe', 'old')
    const io = { ...fs, renameSync(from, to) { if (to === path.join(f.root, 'resources/new.txt')) throw Error('模拟文件占用'); return fs.renameSync(from, to) } }
    assert.throws(() => load().update(f.stage, f.root, io), /模拟文件占用/)
    assert.equal(fs.readFileSync(path.join(f.root, load().FAILED), 'utf8'), 'rolled-back')
    assert.equal(fs.readFileSync(path.join(f.root, 'Atoll.exe'), 'utf8'), 'old', '回滚成功要真的恢复旧文件')
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

test('回滚本身也失败写 rollback-failed：安装器会要求保留现场', () => {
  const f = fixture()
  try {
    release(f.stage, { 'Atoll.exe': 'new', 'resources/new.txt': 'new' })
    put(f.root, 'Atoll.exe', 'old')
    let failing = false
    const io = { ...fs, renameSync(from, to) {
      if (!failing && to === path.join(f.root, 'resources/new.txt')) { failing = true; throw Error('模拟提交失败') }
      if (failing) throw Error('模拟回滚失败')
      return fs.renameSync(from, to)
    } }
    assert.throws(() => load().update(f.stage, f.root, io), /安装恢复尚未完成/)
    assert.equal(fs.readFileSync(path.join(f.root, load().FAILED), 'utf8'), 'rollback-failed')
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})

// ── 3.0.0 CLI 端到端两层迁移回归测试 ────────────────────────────────────
test('CLI 带 --migrate-home：同时迁移 %LOCALAPPDATA%\\FISH Dock 与 %USERPROFILE%\\.fish-dock，校验无误后自动静默清除两个旧目录', () => {
  const f = fixture()
  const out = path.join(f.base, 'stdio.txt'), err = path.join(f.base, 'stderr.txt')
  const fakeLocal = path.join(f.base, 'fake-local')
  const fakeProfile = path.join(f.base, 'fake-profile')
  try {
    release(f.stage, { 'Atoll.exe': 'MZ 3.0.0', 'resources/runtime.bin': 'runtime' }, '3.0.0')
    // 准备 2.x 两层旧数据
    put(fakeLocal, 'FISH Dock/state/verified', '{"schema":1}')
    put(fakeLocal, 'FISH Dock/webview/Default/Cookies', 'sqlite-cookies-data')
    put(fakeProfile, '.fish-dock/host/storage.json', JSON.stringify({ pluginId: 'host', directory: 'host', pluginVersion: '2.4.2', dataSchema: 1 }))
    put(fakeProfile, '.fish-dock/host/config/config.json', '{"display":"island","theme":"dark"}')
    put(fakeProfile, '.fish-dock/.fishplugin-feishu/storage.json', JSON.stringify({ pluginId: 'fish.feishu', directory: '.fishplugin-feishu', pluginVersion: '2.2.0', dataSchema: 1 }))
    put(fakeProfile, '.fish-dock/.fishplugin-feishu/credentials/token.json', '{"secret":"feishu-token"}')
    put(fakeProfile, '.fish-dock/.fishplugin-clash/storage.json', JSON.stringify({ pluginId: 'fish.clash', directory: '.fishplugin-clash', pluginVersion: '2.5.3', dataSchema: 1 }))
    put(fakeProfile, '.fish-dock/.fishplugin-magpie/storage.json', JSON.stringify({ pluginId: 'fish.magpie', directory: '.fishplugin-magpie', pluginVersion: '2.5.4', dataSchema: 1 }))
    put(fakeProfile, '.fish-dock/.plugin.acme.weather/storage.json', JSON.stringify({ pluginId: 'acme.weather', directory: '.plugin.acme.weather', pluginVersion: '1.0.0', dataSchema: 1 }))

    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'install-update.cjs')
    const ofd = fs.openSync(out, 'w'), efd = fs.openSync(err, 'w')
    let status
    try {
      const env = { ...process.env, LOCALAPPDATA: fakeLocal, USERPROFILE: fakeProfile, HOME: fakeProfile }
      delete env.ATOLL_APP_HOME
      delete env.ATOLL_HOME
      delete env.ATOLL_SKIP_HOME_MIGRATION
      status = spawnSync(process.execPath, [script, f.stage, f.root, '--migrate-home'], { env, stdio: ['ignore', ofd, efd], windowsHide: true, timeout: 60000 }).status
    } finally { fs.closeSync(ofd); fs.closeSync(efd) }
    assert.equal(status, 0, '安装 + 两层迁移应成功退出')
    assert.equal(fs.existsSync(path.join(f.stage, 'home-migration-failed')), false, '不该落迁移失败标记')
    // stdout 纯 ASCII
    const shown = fs.readFileSync(out)
    for (const byte of shown) assert.ok(byte < 0x80, '安装器日志必须保持纯 ASCII')
    const lines = shown.toString('utf8').trim().split(/\r?\n/)
    const parsed = JSON.parse(lines[lines.length - 1])
    assert.equal(parsed.home.migrated, true)
    assert.equal(parsed.home.removed, true)
    assert.equal(parsed.dataRoot.migrated, true)
    assert.equal(parsed.dataRoot.removed, true)
    assert.equal(parsed.dataRoot.rewritten, 3, '三个官方插件的 storage.json 应完成转换')

    // 旧目录均已自动静默清除
    assert.equal(fs.existsSync(path.join(fakeLocal, 'FISH Dock')), false, '旧 %LOCALAPPDATA%\\FISH Dock 应已静默清除')
    assert.equal(fs.existsSync(path.join(fakeProfile, '.fish-dock')), false, '旧 %USERPROFILE%\\.fish-dock 应已静默清除')
    // 新目录数据与归属完全准确
    assert.equal(fs.readFileSync(path.join(fakeLocal, 'Atoll/webview/Default/Cookies'), 'utf8'), 'sqlite-cookies-data')
    assert.equal(fs.readFileSync(path.join(fakeProfile, '.atoll/host/config/config.json'), 'utf8'), '{"display":"island","theme":"dark"}')
    assert.equal(fs.readFileSync(path.join(fakeProfile, '.atoll/.atoll-plugin-feishu/credentials/token.json'), 'utf8'), '{"secret":"feishu-token"}')
    for (const key of ['feishu', 'clash', 'magpie']) {
      const st = JSON.parse(fs.readFileSync(path.join(fakeProfile, `.atoll/.atoll-plugin-${key}/storage.json`), 'utf8'))
      assert.equal(st.pluginId, `atoll.${key}`)
      assert.equal(st.directory, `.atoll-plugin-${key}`)
    }
    const third = JSON.parse(fs.readFileSync(path.join(fakeProfile, '.atoll/.plugin.acme.weather/storage.json'), 'utf8'))
    assert.equal(third.pluginId, 'acme.weather', '第三方插件归属不得被误改')
    assert.equal(third.directory, '.plugin.acme.weather')
  } finally { fs.rmSync(f.base, { recursive: true, force: true }) }
})
