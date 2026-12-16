// 安装器专用：按摘要归属更新，校验一次后同卷移动，失败恢复旧版本；
// 带 --migrate-home 时在文件事务提交后执行单层 2.x → 3.0.0 两层用户数据自动迁移，
// 整树核对 SHA-256 完全一致后自动静默清除旧目录，失败则删半成品、旧目录毫发无损。
// 日志分两路：安装器用 nsExec::ExecToLog 转发本程序的输出，而 nsExec
// 按 ANSI/OEM 代码页解释这些字节，Node 写的是 UTF-8 —— 中文进「显示详细信息」
// 就是乱码。所以走安装器日志的每一句都只用 ASCII（英文），给用户看细节的中文
// 写进目标目录下的 install.log（UTF-8，带 BOM，记事本直接能读）。
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const MANIFEST = 'install-manifest.json', STATE = 'install-state.json', TX = '.atoll-install-transaction', LOG = 'install.log';
/// 一次失败到底改没改到文件、回滚成没成，安装器要按实情说，不能一律
/// 宣称「旧版本已恢复」。这个文件写在安装根里，由 NSIS 的失败分支读取后删掉：
///   not-written    —— 还没进入提交阶段，安装目录里的文件没有被改动；
///   rolled-back    —— 提交阶段失败，事务回滚已经完成，旧文件回到原位；
///   rollback-failed —— 回滚本身也没做完，必须请用户保留现场并运行完整安装包。
const FAILED = 'update-failed';
function markFailure(io, root, state) {
  try { io.writeFileSync(path.join(root, FAILED), state, 'utf8'); } catch { /* 标记写不进去也拦不住安装器失败退出 */ }
}
// 安装器日志里只出现 ASCII：这段文字经 nsExec 按 OEM 代码页转出来。
const SAY = {
  stop: 'Stopping the running copy of this installation...',
  verify: 'Checking the installed files',
  prepare: 'Preparing the changed files',
  commit: 'Committing the installation',
  done: (replaced, reused, secs) => `Installation complete: ${replaced} replaced, ${reused} reused, ${secs} s`,
  failed: message => 'Installation update failed: ' + message,
  migrate: 'Moving your app data to its new home',
  migrated: (files, secs) => `App data moved to its new home: ${files} files verified, ${secs} s`,
  kept: 'App data left where it is: its new home already exists or was not asked for',
  migrateFailed: message => 'App data was NOT moved, and the old directory is untouched: ' + message,
  migrateData: 'Moving your unified data root to its new home',
  migratedData: (files, secs) => `Unified data root moved to its new home: ${files} files verified, ${secs} s`,
  keptData: 'Unified data root left where it is: its new home already exists or was not asked for',
  migrateDataFailed: message => 'Unified data root was NOT moved, and the old directory is untouched: ' + message,
};
/// 3.0.0 单层迁移（一）：应用数据目录从 2.x 旧名迁到 3.0.0 新名（都在 %LOCALAPPDATA% 下）。
/// HOME_TO 必须与 src-tauri/src/config.rs 的 HOME_NAME、scripts/installer.mjs 的 HOME_DIRECTORY 一致。
const HOME_FROM = 'FISH Dock', HOME_TO = 'Atoll';
/// 3.0.0 单层迁移（二）：统一数据根从 2.x 旧名迁到 3.0.0 新名（都在 %USERPROFILE% 下）。
const DATA_FROM = '.fish-dock', DATA_TO = '.atoll';
/// 受管官方插件短名：统一数据根迁移时将 .fishplugin-<key> 映射为 .atoll-plugin-<key>
/// 并同步转换 storage.json 中的 pluginId（fish.<key> → atoll.<key>）与 directory。
const OFFICIAL_PLUGIN_KEYS = ['feishu', 'clash', 'magpie'];
/// 显式指定过对应目录时（用户自己选的家），安装器一律不碰该层目录。
const HOME_OVERRIDES = ['ATOLL_APP_HOME'];
const DATA_OVERRIDES = ['ATOLL_HOME'];
/// 迁移只在安装器显式要求时发生：默认不动手，跑测试或手工调用都不会迁。
const MIGRATE_FLAG = '--migrate-home', MIGRATE_SKIP = 'ATOLL_SKIP_HOME_MIGRATION';
/// WebView2 或后台进程可能还在往旧目录里写，复制期间摘要对不上时整体清半成品后重试。
const MIGRATE_ATTEMPTS = 3;
// 细节日志：UTF-8 带 BOM，换行用 CRLF，一句一行；写不进去也不影响安装。
// BOM 只写一次：记事本靠它认出 UTF-8，Windows PowerShell 5.1 的 Get-Content 也一样。
function detail(root) {
  let file = null;
  return function write(line) {
    try {
      if (!file) file = path.join(root, LOG);
      const first = !fs.existsSync(file);
      fs.appendFileSync(file, (first ? '\ufeff' : '') + line.replace(/\r?\n/g, ' ') + '\r\n', 'utf8');
    } catch { file = null; }
  };
}
// 出去的字一个都不能不过这里：报错信息里常有中文路径（安装目录可以是中文），
// 在安装日志里只会变成乱码。装不成的那句话只说是什么错、错了哪个文件，中文
// 细节和完整路径都在 install.log 里；ASCII 之外的字符换成问号。
const ascii = text => String(text).replace(/[^\x20-\x7e]+/g, '?');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const canonical = name => process.platform === 'win32' ? path.resolve(name).toLowerCase() : path.resolve(name);
/// 安装根下的受管主程序名：3.0.0 为 Atoll.exe，同时保留 2.x 旧名以便单层升级时
/// 读懂旧归属清单并彻底收走旧 exe。
const EXE_NAMES = ['Atoll.exe', 'FISH-Dock.exe', 'FISH-Dock-sensors.exe'];
/// 归属清单与资源清单可识别的产品名（3.0.0 新名 + 2.x 单层升级旧名）。
const PRODUCTS = ['Atoll', 'FISH Dock'];
function relative(name) {
  if (typeof name !== 'string' || name.includes('\\') || name.includes(':') || name.split('/').some(p => !p || p === '.' || p === '..' || /[<>"|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) throw Error('安装清单路径无效');
  if (![...EXE_NAMES, 'install-update.cjs', 'install-stop.ps1'].includes(name) && !name.startsWith('resources/')) throw Error('安装清单路径不属于发行资源');
  return name;
}
// 一次安装内父目录只检查一次；缓存不跨安装，文件自身始终重新检查。
function resolver(root, io) {
  const checked = new Set();
  function directory(folder) {
    if (checked.has(folder)) return;
    const parent = path.dirname(folder); if (parent !== folder) directory(parent);
    try { const s = io.lstatSync(folder); if (s.isSymbolicLink() || !s.isDirectory()) throw Error('安装路径包含链接或非目录，已停止更新'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    checked.add(folder);
  }
  directory(root);
  return name => {
    const full = path.join(root, ...name.split('/')); directory(path.dirname(full));
    try { const s = io.lstatSync(full); if (s.isSymbolicLink() || !s.isFile()) throw Error('安装文件路径不是普通文件'); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    return full;
  };
}
function stat(io, file) { try { return io.lstatSync(file, { bigint: true }); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } }
const fingerprint = s => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs, s.birthtimeNs].map(String).join(':');
function hashFile(io, file, metrics) {
  const before = stat(io, file); if (!before || !before.isFile() || before.isSymbolicLink()) throw Error('校验文件缺失或类型无效');
  const hash = crypto.createHash('sha256'), buffer = Buffer.allocUnsafe(256 * 1024), fd = io.openSync(file, 'r');
  let bytes = 0;
  try { let n; while ((n = io.readSync(fd, buffer, 0, buffer.length, null)) > 0) { hash.update(buffer.subarray(0, n)); bytes += n; } }
  finally { io.closeSync(fd); }
  const after = stat(io, file);
  if (!after || fingerprint(before) !== fingerprint(after) || BigInt(bytes) !== after.size) throw Error('校验期间文件发生变化，请重新安装');
  if (metrics) { metrics.hashedBytes += bytes; metrics.hashedFiles++; }
  return { bytes, sha256: hash.digest('hex'), stamp: fingerprint(after) };
}
function manifest(root, io = fs, resolve = resolver(root, io)) {
  const file = resolve(MANIFEST); if (!io.existsSync(file)) return null;
  if (io.statSync(file).size > 16 * 1024 * 1024) throw Error('安装归属清单超过限制');
  const raw = io.readFileSync(file), m = JSON.parse(raw.toString('utf8'));
  if (m.schema !== 1 || !PRODUCTS.includes(m.product) || !Array.isArray(m.files) || m.files.length > 50000) throw Error('安装归属清单无效');
  const seen = new Set();
  for (const f of m.files) { relative(f.path); const key = f.path.toLowerCase(); if (seen.has(key) || !/^[a-f0-9]{64}$/.test(f.sha256) || !Number.isSafeInteger(f.bytes) || f.bytes < 0) throw Error('安装归属清单文件记录无效'); seen.add(key); }
  if (m.payload !== undefined && (!Array.isArray(m.payload) || new Set(m.payload).size !== m.payload.length || m.payload.some(p => !m.files.some(f => f.path === p)))) throw Error('精简更新包载荷清单无效');
  return { ...m, raw, hash: digest(raw) };
}
function recover(root, io = fs) {
  const target = resolver(root, io), dir = path.join(root, TX), log = path.join(dir, 'journal.json');
  if (!io.existsSync(dir)) return;
  const privatePath = resolver(dir, io);
  if (!io.existsSync(privatePath('journal.json'))) throw Error('检测到未完成安装暂存，请保留目录并运行修复安装');
  const journal = JSON.parse(io.readFileSync(log, 'utf8'));
  if (journal.schema !== 1 || !Array.isArray(journal.entries) || journal.entries.length > 50002) throw Error('安装恢复日志无效');
  const seen = new Set();
  for (const e of journal.entries) {
    if (![MANIFEST, STATE].includes(e.path)) relative(e.path);
    if (seen.has(e.path.toLowerCase()) || typeof e.existed !== 'boolean') throw Error('安装恢复日志包含重复或无效记录');
    seen.add(e.path.toLowerCase()); target(e.path); privatePath('old/' + e.path);
  }
  if (!journal.committed && journal.phase !== 'preparing') {
    for (const e of [...journal.entries].reverse()) {
      const dest = target(e.path), backup = privatePath('old/' + e.path);
      if (io.existsSync(backup)) { if (io.existsSync(dest)) io.unlinkSync(dest); io.mkdirSync(path.dirname(dest), { recursive: true }); io.renameSync(backup, dest); }
      else if (!e.existed && io.existsSync(dest)) io.unlinkSync(dest);
    }
  }
  // 仅删除本安装器的已验证事务目录；不遍历用户资料。
  io.rmSync(dir, { recursive: true, force: true });
}
function legacy(root, io, target, metrics) {
  const file = target('resources/manifest.json'); if (!io.existsSync(file)) return [];
  const m = JSON.parse(io.readFileSync(file, 'utf8'));
  if (m.schema !== 2 || !PRODUCTS.includes(m.product) || !Array.isArray(m.files)) throw Error('旧运行资源清单无效，请先修复旧安装');
  const rows = m.files.map(f => ({ ...f, path: relative('resources/' + f.path) }));
  for (const f of rows) if (!/^[a-f0-9]{64}$/.test(f.sha256) || !Number.isSafeInteger(f.bytes)) throw Error('旧运行资源清单摘要无效');
  rows.push({ path: 'resources/manifest.json', ...hashFile(io, file, metrics) });
  for (const name of EXE_NAMES) {
    const p = target(name); if (!io.existsSync(p)) continue;
    const fd = io.openSync(p, 'r'), head = Buffer.alloc(2); try { io.readSync(fd, head, 0, 2, 0); } finally { io.closeSync(fd); }
    if (head[0] === 77 && head[1] === 90) rows.push({ path: name, ...hashFile(io, p, metrics) });
  }
  return rows;
}
function loadState(root, old, io, target) {
  if (!old) return null;
  try {
    const file = target(STATE); if (io.statSync(file).size > 16 * 1024 * 1024) return null;
    const record = JSON.parse(io.readFileSync(file, 'utf8'));
    return record.schema === 1 && record.root === canonical(root) && record.manifest === old.hash && record.files && typeof record.files === 'object' ? record : null;
  } catch { return null; }
}
/// 更新之后 `resources/` 下不该留下任何空目录：判据只有「空」，`resources/` 顶层不删；
/// 链接一律跳过；目录被占用时删不掉则跳过，留给下一次更新收。
function pruneEmpty(root, io) {
  const resources = path.join(root, 'resources');
  let rootMeta; try { rootMeta = io.lstatSync(resources); } catch { return []; }
  if (!rootMeta.isDirectory() || rootMeta.isSymbolicLink()) return [];
  const dirs = [];
  (function walk(dir, depth) {
    for (const entry of io.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      dirs.push({ full, depth: depth + 1, name: path.relative(root, full).split(path.sep).join('/') });
      walk(full, depth + 1);
    }
  })(resources, 0);
  // 最深的先收：父目录只有等子目录删完才可能变空。
  dirs.sort((a, b) => b.depth - a.depth || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const pruned = [];
  for (const { full, name } of dirs) {
    let meta; try { meta = io.lstatSync(full); } catch { continue; }
    if (!meta.isDirectory() || meta.isSymbolicLink()) continue;
    let entries; try { entries = io.readdirSync(full); } catch { continue; }
    if (entries.length) continue;
    try { io.rmdirSync(full); pruned.push(name); } catch { continue; }
  }
  return pruned;
}
function update(stage, root, io = fs, options = {}) {
  const start = Date.now(), metrics = { hashedBytes: 0, hashedFiles: 0, cachedFiles: 0, movedFiles: 0, copiedFiles: 0 };
  stage = path.resolve(stage); root = path.resolve(root);
  const stageInsideRoot = canonical(stage).startsWith(canonical(root) + path.sep);
  const ownedStage = stageInsideRoot && canonical(path.dirname(stage)) === canonical(root) && path.basename(stage).toLowerCase().startsWith('.atoll-stage-');
  if (canonical(stage) === canonical(root) || canonical(root).startsWith(canonical(stage) + path.sep) || (stageInsideRoot && !ownedStage)) throw Error('安装暂存路径必须位于目标目录外，或为该安装器创建的直接隐藏 stage');
  if (ownedStage && !io.existsSync(stage)) throw Error('目标卷隔离暂存目录缺失');
  const source = resolver(stage, io), next = manifest(stage, io, source); if (!next) throw Error('缺少安装归属清单');
  const report = typeof options.report === 'function' ? options.report : () => {};
  // 细节进 install.log；日志里写的是 ASCII 的进度与结果，细节留中文。
  const log = options.log || (() => {});
  let lastPercent = -1, lastReport = 0;
  const progress = (label, done, total, force = false) => {
    const percent = Math.floor(done * 100 / Math.max(1, total));
    if (force || percent >= lastPercent + 10 || Date.now() - lastReport >= 1000) { report(`${label} ${done}/${total} (${percent}%)`); lastPercent = percent; lastReport = Date.now(); }
  };
  // 上一次失败留下的标记不能带到这一次：本次的结果由本次重新写。
  try { io.rmSync(path.join(root, FAILED), { force: true }); } catch {}
  try {
  io.mkdirSync(root, { recursive: true }); const target = resolver(root, io); recover(root, io);
  const old = manifest(root, io, target), previous = old ? old.files.slice() : legacy(root, io, target, metrics), receipt = loadState(root, old, io, target);
  const names = new Set(next.files.map(f => f.path.toLowerCase()));
  // 2.x 旧发行名（FISH-Dock.exe / FISH-Dock-sensors.exe）无条件并进受管清单，
  // 让「旧清单有、新清单无」规则在事务内彻底收走它们，升级后不留双 exe。
  const known = new Set(previous.map(f => f.path.toLowerCase()));
  for (const name of EXE_NAMES) {
    const key = name.toLowerCase();
    if (names.has(key) || known.has(key)) continue;
    let full; try { full = target(name); } catch { continue; }
    if (stat(io, full)) { previous.push({ path: name }); known.add(key); }
  }
  const prior = new Map(previous.map(f => [f.path.toLowerCase(), f])), good = new Map(), changed = [];
  function matches(file, f, allowCache) {
    const meta = stat(io, file); if (!meta || !meta.isFile() || meta.size !== BigInt(f.bytes)) return false;
    const cached = allowCache && receipt?.files[f.path];
    if (cached && cached.sha256 === f.sha256 && cached.stamp === fingerprint(meta) && prior.get(f.path.toLowerCase())?.sha256 === f.sha256) { metrics.cachedFiles++; return true; }
    return hashFile(io, file, metrics).sha256 === f.sha256;
  }
  progress(SAY.verify, 0, next.files.length, true);
  const payload = next.payload ? new Set(next.payload) : null;
  for (const [index, f] of next.files.entries()) {
    const dest = target(f.path);
    if (matches(dest, f, true)) good.set(f.path, f);
    else {
      if (payload && !payload.has(f.path)) throw Error('精简更新包所需基础资源缺失或损坏，请下载完整安装包：' + f.path);
      const incoming = source(f.path);
      if (!io.existsSync(incoming)) throw Error('发行文件缺失，请重新下载完整安装包：' + f.path);
      if (!matches(incoming, f, false)) throw Error('发行文件校验失败：' + f.path);
      changed.push(f);
    }
    progress(SAY.verify, index + 1, next.files.length);
  }
  // 受管旧文件：旧归属清单里有、新清单里没有 → 一律清掉（非普通文件跳过并记账）。
  const obsolete = previous.filter(f => !names.has(f.path.toLowerCase()));
  const stale = [], occupied = [], presentBefore = new Set();
  for (const f of obsolete) {
    let full;
    try { full = target(f.path); } catch { occupied.push(f); continue; }
    const meta = stat(io, full);
    if (meta && (!meta.isFile() || meta.isSymbolicLink())) { occupied.push(f); continue; }
    if (meta) presentBefore.add(f.path);
    stale.push(f);
  }
  const entries = [...changed, ...stale, { path: MANIFEST }, { path: STATE }].map(f => ({ path: f.path, existed: io.existsSync(target(f.path)) }));
  const dir = path.join(root, TX), staging = path.join(dir, 'new');
  io.mkdirSync(path.join(dir, 'old'), { recursive: true }); io.mkdirSync(staging, { recursive: true });
  const journal = { schema: 1, committed: false, phase: 'preparing', entries };
  const save = () => { io.writeFileSync(path.join(dir, 'journal.json.tmp'), JSON.stringify(journal)); io.renameSync(path.join(dir, 'journal.json.tmp'), path.join(dir, 'journal.json')); };
  const put = e => {
    const dest = target(e.path), backup = path.join(dir, 'old', e.path), replacement = path.join(staging, e.path);
    if (e.existed) { io.mkdirSync(path.dirname(backup), { recursive: true }); io.renameSync(dest, backup); }
    if (io.existsSync(replacement)) { io.mkdirSync(path.dirname(dest), { recursive: true }); io.renameSync(replacement, dest); }
  };
  try {
    save(); lastPercent = -1;
    for (const [index, f] of changed.entries()) {
      const from = source(f.path), to = path.join(staging, f.path); io.mkdirSync(path.dirname(to), { recursive: true });
      // 正在执行的引导 Node 保留在临时目录，其他已校验文件优先同卷移动。
      let copied = canonical(from) === canonical(process.execPath);
      if (!copied) {
        try { io.renameSync(from, to); metrics.movedFiles++; }
        catch (e) { if (!['EXDEV', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; copied = true; }
      }
      if (copied) { io.copyFileSync(from, to); metrics.copiedFiles++; const checked = hashFile(io, to, metrics); if (checked.bytes !== f.bytes || checked.sha256 !== f.sha256) throw Error('安装暂存校验失败：' + f.path); }
      progress(SAY.prepare, index + 1, changed.length);
    }
    io.writeFileSync(path.join(staging, MANIFEST), next.raw);
    journal.phase = 'applying'; save(); lastPercent = -1;
    for (const [index, e] of entries.entries()) {
      if (e.path === STATE) continue;
      put(e); progress(SAY.commit, index + 1, entries.length);
    }
    const files = Object.create(null);
    for (const f of next.files) {
      const meta = stat(io, target(f.path)); if (!meta || meta.size !== BigInt(f.bytes)) throw Error('安装提交后资源缺失：' + f.path);
      files[f.path] = { sha256: f.sha256, stamp: fingerprint(meta) };
    }
    io.writeFileSync(path.join(staging, STATE), JSON.stringify({ schema: 1, root: canonical(root), manifest: next.hash, files }));
    put(entries[entries.length - 1]); journal.committed = true; save();
  } catch (error) {
    let state = 'not-written';
    try { if (JSON.parse(io.readFileSync(path.join(dir, 'journal.json'), 'utf8')).phase === 'applying') state = 'rolled-back'; } catch { /* 读不到 journal 就当还没动文件 */ }
    try { recover(root, io); } catch (restore) {
      markFailure(io, root, 'rollback-failed');
      throw Error(error.message + '；安装恢复尚未完成，请保留 ' + dir + ' 后重试修复：' + restore.message);
    }
    markFailure(io, root, state);
    throw error;
  }
  try { recover(root, io); }
  catch (error) { log('安装已提交，事务目录清理未完成，下次更新将继续清理：' + error.message); }
  if (ownedStage && options.cleanupStage !== false) {
    try { resolver(stage, io); io.rmSync(stage, { recursive: true, force: true }); }
    catch (error) { log('安装已提交，临时载荷清理未完成：' + error.message); }
  }
  let cleaned = 0, pruned = [];
  try {
    cleaned = stale.filter(f => presentBefore.has(f.path) && !io.existsSync(target(f.path))).length;
    pruned = pruneEmpty(root, io);
  } catch { /* 收尾失败不影响已提交的安装，下一次更新会接着收 */ }
  log(`清理 ${cleaned} 个旧文件（旧归属清单里 ${obsolete.length} 个不再随新版本发行${occupied.length ? `，其中 ${occupied.length} 个路径已被目录或链接占据、按无归属内容保留` : ''}）`);
  if (pruned.length) log(`回收 ${pruned.length} 个空目录：${pruned.join('、')}`);
  if (occupied.length) log('这些路径现在不是普通文件，未删除：' + occupied.map(f => f.path).join('、'));
  const result = { version: next.version, replaced: changed.length, removed: cleaned, obsolete: obsolete.length, prunedDirs: pruned.length, occupied: occupied.length, ...metrics, elapsedMs: Date.now() - start };
  report(SAY.done(result.replaced, metrics.cachedFiles, (result.elapsedMs / 1000).toFixed(1)));
  log(`安装完成：替换 ${result.replaced} 个文件，复用 ${metrics.cachedFiles} 个，耗时 ${(result.elapsedMs / 1000).toFixed(1)} 秒`);
  return result;
  } catch (error) {
    try { if (!io.existsSync(path.join(root, FAILED))) markFailure(io, root, 'not-written'); } catch { /* 标记写不进去也要返回失败码 */ }
    throw error;
  }
}
/// 一棵目录树里的全部普通文件：相对路径（用 `/` 分隔）、字节数与 SHA-256，按路径排序。
/// 迁移前后各盘一次，两份清单必须逐条对上，才敢静默清除旧目录。
/// 默认拒绝任何链接（含 Windows 的 junction）与非普通文件；
/// 仅当 `skipPluginRuntimeSymlinks: true`（用于统一数据根，因为 Magpie 运行时会在
/// `.fishplugin-<key>/credentials/` 下创建 Bun 缓存 junction 与外部技能链接）时，
/// 对该路径下的符号链接按「不跟进目标、不读树外内容」安全处理：
///   - 若位于 Magpie 资源库（`.../magpie-runtime/data/library/...`）且提供 `preservedLinks`，
///     记录原目标以便迁移后在 `.atoll` 内原样重建目录联接（如外部技能 `ego-browser`）；
///   - 其余插件运行时缓存链接仅跳过记账，其余位置一律拒绝。
function normalizeLinkTarget(raw) {
  return String(raw || '').replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '');
}
function isPluginRuntimeRel(name) {
  return /^\.(?:fishplugin|atoll-plugin)-[^/]+\/credentials\//.test(name);
}
function isMagpieLibraryRel(name) {
  return /^\.fishplugin-magpie\/credentials\/magpie-runtime\/data\/library\//.test(name);
}
function inventoryTree(root, io = fs, options = {}) {
  const skipPluginRuntimeSymlinks = Boolean(options.skipPluginRuntimeSymlinks);
  const skippedLinks = Array.isArray(options.skippedLinks) ? options.skippedLinks : null;
  const preservedLinks = Array.isArray(options.preservedLinks) ? options.preservedLinks : null;
  const rootCanon = canonical(root);
  const rows = [];
  (function walk(dir) {
    for (const entry of io.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name), name = path.relative(root, full).split(path.sep).join('/');
      if (entry.isSymbolicLink()) {
        if (skipPluginRuntimeSymlinks && isPluginRuntimeRel(name)) {
          if (preservedLinks && isMagpieLibraryRel(name)) {
            try {
              const target = normalizeLinkTarget(io.readlinkSync(full));
              const targetCanon = canonical(path.resolve(path.dirname(full), target));
              const insideLegacy = targetCanon === rootCanon || targetCanon.startsWith(rootCanon + path.sep);
              if (target && !insideLegacy) {
                preservedLinks.push({ path: name, target });
                continue;
              }
            } catch { /* 读取目标失败时回退跳过，不阻断迁移 */ }
          }
          if (skippedLinks) skippedLinks.push(name);
          continue;
        }
        throw Error('用户数据目录里有链接，已停止迁移：' + name);
      }
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile()) throw Error('用户数据目录里有非普通文件，已停止迁移：' + name);
      const { bytes, sha256 } = hashFile(io, full);
      rows.push({ path: name, bytes, sha256 });
    }
  })(root);
  return rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
/// 删除包含符号链接/Windows junction 的旧目录：先只拆除链接点本身（绝不跟进目标目录），再递归删除剩余空树。
function removeTreeSafe(root, io = fs) {
  (function unlinkLinks(dir) {
    let entries;
    try { entries = io.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        try { io.unlinkSync(full); } catch { try { io.rmdirSync(full); } catch {} }
        continue;
      }
      if (entry.isDirectory()) unlinkLinks(full);
    }
  })(root);
  io.rmSync(root, { recursive: true, force: true });
}
const sameInventory = (a, b) => a.length === b.length && a.every((f, i) => f.path === b[i].path && f.bytes === b[i].bytes && f.sha256 === b[i].sha256);
function isMigrationSkipped(env = process.env) {
  const off = String(env[MIGRATE_SKIP] ?? '').trim().toLowerCase();
  return Boolean(off && off !== '0' && off !== 'false');
}
/// 应用数据目录迁移对（%LOCALAPPDATA%\FISH Dock → %LOCALAPPDATA%\Atoll）。
/// 返回 null 表示不动任何目录：显式指定了 ATOLL_APP_HOME、被跳过开关关闭、或读不到 LOCALAPPDATA。
function homePaths(env = process.env) {
  if (isMigrationSkipped(env)) return null;
  if (HOME_OVERRIDES.some(name => env[name] && String(env[name]).length)) return null;
  const local = env.LOCALAPPDATA;
  if (!local) return null;
  const from = path.join(local, HOME_FROM), to = path.join(local, HOME_TO);
  if (canonical(from) === canonical(to)) return null;
  return { from, to };
}
/// 统一数据根迁移对（%USERPROFILE%\.fish-dock → %USERPROFILE%\.atoll）。
/// 返回 null 表示不动任何目录：显式指定了 ATOLL_HOME、被跳过开关关闭、或读不到用户主目录。
function dataRootPaths(env = process.env) {
  if (isMigrationSkipped(env)) return null;
  if (DATA_OVERRIDES.some(name => env[name] && String(env[name]).length)) return null;
  const profile = env.USERPROFILE || env.HOME;
  if (!profile) return null;
  const from = path.join(profile, DATA_FROM), to = path.join(profile, DATA_TO);
  if (canonical(from) === canonical(to)) return null;
  return { from, to };
}
/// 应用数据目录单层迁移：整树盘点 → 逐文件复制 → 逐文件 SHA-256 校验 → 清单一致 → 确认后自动静默清除旧目录。
/// 任一步失败删掉半成品新目录，旧目录一个字节不删；删旧目录本身遇锁占不视为迁移失败。
function migrateHome(from, to, io = fs, options = {}) {
  const report = typeof options.report === 'function' ? options.report : () => {};
  const log = options.log || (() => {});
  const attempts = Math.max(1, options.attempts ?? MIGRATE_ATTEMPTS);
  if (path.basename(from) !== HOME_FROM || path.basename(to) !== HOME_TO) throw Error('用户数据迁移的目录名不对：' + from + ' → ' + to);
  if (canonical(path.dirname(from)) !== canonical(path.dirname(to))) throw Error('用户数据迁移要求两个目录在同一个父目录下');
  if (!io.existsSync(from)) return { migrated: false, removed: false, reason: 'absent', files: 0 };
  if (io.existsSync(to)) { report(SAY.kept); return { migrated: false, removed: false, reason: 'target-exists', files: 0 }; }
  const start = Date.now();
  report(SAY.migrate);
  let last = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const before = inventoryTree(from, io);
      io.mkdirSync(to, { recursive: true });
      try {
        for (const f of before) {
          const parts = f.path.split('/'), source = path.join(from, ...parts), dest = path.join(to, ...parts);
          io.mkdirSync(path.dirname(dest), { recursive: true });
          io.copyFileSync(source, dest);
          const { bytes, sha256 } = hashFile(io, dest);
          if (bytes !== f.bytes || sha256 !== f.sha256) throw Error('用户数据迁移后摘要不一致：' + f.path);
        }
        if (!sameInventory(before, inventoryTree(to, io))) throw Error('用户数据迁移后的清单与旧目录不一致');
      } catch (error) {
        try { io.rmSync(to, { recursive: true, force: true }); } catch { /* 旧目录完好，残骸留待下次重试 */ }
        throw error;
      }
      let removed = false;
      try { io.rmSync(from, { recursive: true, force: true }); removed = !io.existsSync(from); }
      catch (error) { log('旧应用数据目录删除失败（数据已迁到新目录并核对过，可稍后手动删除）：' + error.message); }
      if (!removed) log('旧应用数据目录仍在（可能有文件被占用）：' + from);
      report(SAY.migrated(before.length, ((Date.now() - start) / 1000).toFixed(1)));
      return { migrated: true, removed, reason: removed ? 'removed' : 'delete-failed', files: before.length, from, to, attempts: attempt };
    } catch (error) {
      last = error;
      log(`应用数据目录迁移第 ${attempt}/${attempts} 次未成功：${error.message}`);
    }
  }
  report(SAY.migrateFailed(last.message));
  throw last;
}
/// 将统一数据根内 2.x 官方插件顶层目录 `.fishplugin-<key>` 映射为 `.atoll-plugin-<key>`；
/// 其余路径（如 `host/...`、第三方插件 `.plugin.<publisher>.<name>/...`）保持原样。
function mapDataRelativePath(relPath) {
  const m = relPath.match(/^\.fishplugin-([^/]+)(\/.*)?$/);
  if (!m) return relPath;
  return `.atoll-plugin-${m[1]}${m[2] ?? ''}`;
}
function remapPluginIndexValue(value) {
  if (typeof value === 'string') {
    for (const key of OFFICIAL_PLUGIN_KEYS) {
      if (value === `fish.${key}`) return `atoll.${key}`;
      if (value === `.fishplugin-${key}`) return `.atoll-plugin-${key}`;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(remapPluginIndexValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      let nextKey = k;
      for (const key of OFFICIAL_PLUGIN_KEYS) {
        if (k === `fish.${key}`) { nextKey = `atoll.${key}`; break; }
        if (k === `.fishplugin-${key}`) { nextKey = `.atoll-plugin-${key}`; break; }
      }
      out[nextKey] = remapPluginIndexValue(v);
    }
    return out;
  }
  return value;
}
/// 统一数据根内的无损结构化转换：
///   1) `.fishplugin-<key>/storage.json`：更新 `directory` 与官方插件 `pluginId`（`fish.<key>` → `atoll.<key>`）；
///   2) `host/config/plugins.json`（若存在）：无损映射官方插件 ID 与目录引用。
/// 返回 `{ transformed: false }` 时按原字节复制并做逐字节 SHA-256 校验。
function transformDataFile(relPath, sourceBytes) {
  const storageMatch = relPath.match(/^\.fishplugin-([^/]+)\/storage\.json$/);
  if (storageMatch) {
    const key = storageMatch[1];
    let parsed;
    try { parsed = JSON.parse(sourceBytes.toString('utf8')); } catch { return { transformed: false }; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { transformed: false };
    let changed = false;
    const next = { ...parsed };
    if (OFFICIAL_PLUGIN_KEYS.includes(key) && next.pluginId === `fish.${key}`) {
      next.pluginId = `atoll.${key}`;
      changed = true;
    }
    if (next.directory === `.fishplugin-${key}`) {
      next.directory = `.atoll-plugin-${key}`;
      changed = true;
    }
    if (!changed) return { transformed: false };
    return { transformed: true, bytes: Buffer.from(JSON.stringify(next, null, 2) + '\n', 'utf8') };
  }
  if (relPath === 'host/config/plugins.json') {
    let parsed;
    try { parsed = JSON.parse(sourceBytes.toString('utf8')); } catch { return { transformed: false }; }
    const converted = remapPluginIndexValue(parsed);
    if (JSON.stringify(converted) === JSON.stringify(parsed)) return { transformed: false };
    return { transformed: true, bytes: Buffer.from(JSON.stringify(converted, null, 2) + '\n', 'utf8') };
  }
  if (relPath === 'host/config/installed-plugins.json') {
    let parsed;
    try { parsed = JSON.parse(sourceBytes.toString('utf8')); } catch { return { transformed: false }; }
    if (!parsed || typeof parsed !== 'object' || !parsed.entries || typeof parsed.entries !== 'object') return { transformed: false };
    let changed = false;
    const entries = { ...parsed.entries };
    for (const key of OFFICIAL_PLUGIN_KEYS) {
      const legacyId = `fish.${key}`;
      if (entries[legacyId]?.official === true) {
        delete entries[legacyId];
        changed = true;
      }
    }
    if (!changed) return { transformed: false };
    return { transformed: true, bytes: Buffer.from(JSON.stringify({ ...parsed, entries }, null, 2) + '\n', 'utf8') };
  }
  if (relPath === 'host/roster/mail-accounts.json' || relPath === 'host/config/identity-state.json') {
    let parsed;
    try { parsed = JSON.parse(sourceBytes.toString('utf8')); } catch { return { transformed: false }; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { transformed: false };
    const want = relPath === 'host/roster/mail-accounts.json'
      ? ['fish-dock/mail-accounts', 'atoll/mail-accounts']
      : ['fish-dock/identity-state', 'atoll/identity-state'];
    if (parsed.format !== want[0]) return { transformed: false };
    return { transformed: true, bytes: Buffer.from(JSON.stringify({ ...parsed, format: want[1] }, null, 2) + '\n', 'utf8') };
  }
  return { transformed: false };
}
/// 统一数据根迁完后，修复用户主目录下各 Agent 配置目录里指向旧 `.fish-dock\.fishplugin-<key>\`
/// 的符号链接/junction（以及 Magpie 技能复制标记 `.magpie-library` 中的旧路径），
/// 避免升级后 Claude Code / Codex / DSH / Antigravity 报悬空链接或「已有同名技能，与资源库中的不同」。
/// 只动目标精确落在旧 `.fish-dock\.fishplugin-<key>\` 且新目标存在的链接与标记，绝不触碰其他文件或目录。
function repairMigratedAgentLinks(homeDir, fromRoot, toRoot, io = fs, log = () => {}) {
  const result = { repointedLinks: 0, updatedMarkers: 0 };
  if (!homeDir || !io.existsSync(homeDir)) return result;
  const prefixPairs = OFFICIAL_PLUGIN_KEYS.map(key => ({
    oldDir: path.join(fromRoot, `.fishplugin-${key}`),
    newDir: path.join(toRoot, `.atoll-plugin-${key}`),
  }));
  const magpieOldDir = path.join(fromRoot, '.fishplugin-magpie');
  const magpieNewDir = path.join(toRoot, '.atoll-plugin-magpie');
  const skipNames = new Set(['AppData', 'node_modules', '.git', 'cache', DATA_FROM, DATA_TO]);
  const remapTarget = raw => {
    const clean = normalizeLinkTarget(raw);
    const cleanLower = process.platform === 'win32' ? clean.toLowerCase() : clean;
    for (const { oldDir, newDir } of prefixPairs) {
      const oldPrefix = oldDir + path.sep;
      const oldCmp = process.platform === 'win32' ? oldPrefix.toLowerCase() : oldPrefix;
      if (cleanLower.startsWith(oldCmp)) {
        return newDir + path.sep + clean.slice(oldPrefix.length);
      }
      const oldExact = process.platform === 'win32' ? oldDir.toLowerCase() : oldDir;
      if (cleanLower === oldExact) return newDir;
    }
    return null;
  };
  (function walk(dir, depth) {
    if (depth > 4) return;
    let entries;
    try { entries = io.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (skipNames.has(entry.name)) continue;
      if (depth === 0 && !entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        let rawTarget;
        try { rawTarget = io.readlinkSync(full); } catch { continue; }
        const nextTarget = remapTarget(rawTarget);
        if (!nextTarget || !io.existsSync(nextTarget)) continue;
        let linkType = process.platform === 'win32' ? 'junction' : 'dir';
        try {
          if (io.statSync(nextTarget).isFile()) linkType = 'file';
        } catch {}
        try {
          try { io.unlinkSync(full); } catch { io.rmdirSync(full); }
          io.symlinkSync(nextTarget, full, linkType);
          result.repointedLinks++;
        } catch (err) {
          log(`修复旧技能链接失败（已跳过）：${full} -> ${err.message}`);
        }
        continue;
      }
      if (entry.isFile() && entry.name === '.magpie-library') {
        try {
          const meta = io.lstatSync(full);
          if (meta.size > 64 * 1024) continue;
          const text = io.readFileSync(full, 'utf8');
          const escaped = magpieOldDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const pattern = new RegExp(escaped, process.platform === 'win32' ? 'gi' : 'g');
          if (pattern.test(text)) {
            io.writeFileSync(full, text.replace(pattern, magpieNewDir), 'utf8');
            result.updatedMarkers++;
          }
        } catch {}
        continue;
      }
      if (entry.isDirectory()) walk(full, depth + 1);
    }
  })(homeDir, 0);
  if (result.repointedLinks || result.updatedMarkers) {
    log(`已重指向 ${result.repointedLinks} 个旧 Agent 技能链接，更新 ${result.updatedMarkers} 个技能复制标记`);
  }
  return result;
}
/// 统一数据根单层迁移（%USERPROFILE%\.fish-dock → %USERPROFILE%\.atoll）：
/// 整树盘点（拒符号链接，插件运行时缓存跳过、Magpie 资源库外部目录联接原样保留）→
/// 逐文件复制/受管归属转换 → 逐文件 SHA-256 校验 → 整树清单一致 →
/// 确认导入完全无误后自动静默清除旧 `.fish-dock` 并修复各 Agent 指向旧路径的悬空技能链接；
/// 任一步失败删除半成品 `.atoll`，旧目录毫发无损。
function migrateDataRoot(from, to, io = fs, options = {}) {
  const report = typeof options.report === 'function' ? options.report : () => {};
  const log = options.log || (() => {});
  const attempts = Math.max(1, options.attempts ?? MIGRATE_ATTEMPTS);
  if (path.basename(from) !== DATA_FROM || path.basename(to) !== DATA_TO) throw Error('统一数据根迁移的目录名不对：' + from + ' → ' + to);
  if (canonical(path.dirname(from)) !== canonical(path.dirname(to))) throw Error('统一数据根迁移要求两个目录在同一个父目录下');
  if (!io.existsSync(from)) return { migrated: false, removed: false, reason: 'absent', files: 0, rewritten: 0 };
  if (io.existsSync(to)) { report(SAY.keptData); return { migrated: false, removed: false, reason: 'target-exists', files: 0, rewritten: 0 }; }
  const start = Date.now();
  report(SAY.migrateData);
  let last = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const skippedLinks = [];
      const preservedLinks = [];
      const before = inventoryTree(from, io, { skipPluginRuntimeSymlinks: true, skippedLinks, preservedLinks });
      if (skippedLinks.length) {
        log(`统一数据根迁移跳过 ${skippedLinks.length} 个插件运行时符号链接（不触碰链接目标）`);
      }
      if (preservedLinks.length) {
        log(`统一数据根迁移将原样保留 ${preservedLinks.length} 个 Magpie 资源库外部目录联接`);
      }
      // 预检目标路径是否有重名碰撞（例如旧目录里同时混有 .fishplugin-feishu 与 .atoll-plugin-feishu）。
      const mapped = [];
      const seenTargets = new Set();
      for (const f of before) {
        const targetRel = mapDataRelativePath(f.path);
        const key = targetRel.toLowerCase();
        if (seenTargets.has(key)) throw Error('统一数据根迁移存在目标路径冲突：' + targetRel);
        seenTargets.add(key);
        mapped.push({ source: f, targetRel });
      }
      let rewritten = 0;
      const expected = [];
      io.mkdirSync(to, { recursive: true });
      try {
        for (const { source: f, targetRel } of mapped) {
          const srcFile = path.join(from, ...f.path.split('/'));
          const dstFile = path.join(to, ...targetRel.split('/'));
          io.mkdirSync(path.dirname(dstFile), { recursive: true });
          const needsTransformCheck = /^\.fishplugin-[^/]+\/storage\.json$/.test(f.path) || f.path === 'host/config/plugins.json' || f.path === 'host/config/installed-plugins.json' || f.path === 'host/roster/mail-accounts.json' || f.path === 'host/config/identity-state.json';
          let converted = { transformed: false };
          if (needsTransformCheck) {
            const raw = io.readFileSync(srcFile);
            if (raw.length !== f.bytes || digest(raw) !== f.sha256) throw Error('统一数据根迁移期间源文件发生变化：' + f.path);
            converted = transformDataFile(f.path, raw);
          }
          if (converted.transformed) {
            io.writeFileSync(dstFile, converted.bytes);
            const expectedSha = digest(converted.bytes);
            const { bytes, sha256 } = hashFile(io, dstFile);
            if (bytes !== converted.bytes.length || sha256 !== expectedSha) throw Error('统一数据根转换文件校验不一致：' + targetRel);
            expected.push({ path: targetRel, bytes, sha256 });
            rewritten++;
          } else {
            io.copyFileSync(srcFile, dstFile);
            const { bytes, sha256 } = hashFile(io, dstFile);
            if (bytes !== f.bytes || sha256 !== f.sha256) throw Error('统一数据根迁移后摘要不一致：' + targetRel);
            expected.push({ path: targetRel, bytes, sha256 });
          }
        }
        let recreatedLinks = 0;
        for (const link of preservedLinks) {
          const targetRel = mapDataRelativePath(link.path);
          const dstLink = path.join(to, ...targetRel.split('/'));
          io.mkdirSync(path.dirname(dstLink), { recursive: true });
          const linkType = process.platform === 'win32' ? 'junction' : 'dir';
          io.symlinkSync(link.target, dstLink, linkType);
          const actualTarget = normalizeLinkTarget(io.readlinkSync(dstLink));
          if (canonical(actualTarget) !== canonical(link.target)) {
            throw Error('统一数据根资源库联接重建校验不一致：' + targetRel);
          }
          recreatedLinks++;
        }
        expected.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        if (!sameInventory(expected, inventoryTree(to, io, { skipPluginRuntimeSymlinks: true }))) throw Error('统一数据根迁移后的清单与预期不一致');
        if (recreatedLinks !== preservedLinks.length) throw Error('统一数据根资源库联接数量不一致');
      } catch (error) {
        try { removeTreeSafe(to, io); } catch { /* 旧目录完好，半成品残骸留待下次重试 */ }
        throw error;
      }
      let removed = false;
      try { removeTreeSafe(from, io); removed = !io.existsSync(from); }
      catch (error) { log('旧统一数据根删除失败（数据已迁到新目录并核对过，可稍后手动删除）：' + error.message); }
      if (!removed) log('旧统一数据根仍在（可能有文件被占用）：' + from);
      const repair = options.repairAgentLinks === false
        ? { repointedLinks: 0, updatedMarkers: 0 }
        : repairMigratedAgentLinks(path.dirname(from), from, to, io, log);
      report(SAY.migratedData(before.length, ((Date.now() - start) / 1000).toFixed(1)));
      return {
        migrated: true,
        removed,
        reason: removed ? 'removed' : 'delete-failed',
        files: before.length,
        rewritten,
        preservedLinks: preservedLinks.length,
        repointedLinks: repair.repointedLinks,
        updatedMarkers: repair.updatedMarkers,
        from,
        to,
        attempts: attempt,
      };
    } catch (error) {
      last = error;
      log(`统一数据根迁移第 ${attempt}/${attempts} 次未成功：${error.message}`);
    }
  }
  report(SAY.migrateDataFailed(last.message));
  throw last;
}
/// 安全清理 2.x 默认旧安装目录（如 %LOCALAPPDATA%\Programs\FISH Dock）：
/// 仅逐个删除旧归属清单 / 旧资源清单登记的受管文件与安装器产物，再收空 resources 与旧目录本身，
/// 绝不递归删除目录、绝不触碰用户放进去的无归属文件。
function cleanupLegacyInstallDir(legacyDir, io = fs, log = () => {}) {
  if (!legacyDir || !io.existsSync(legacyDir)) return { cleaned: 0, removedDir: false };
  const root = path.resolve(legacyDir);
  const target = resolver(root, io);
  const old = manifest(root, io, target);
  const owned = new Set([
    ...EXE_NAMES,
    'uninstall.exe',
    MANIFEST,
    STATE,
    'install-update.cjs',
    'install-stop.ps1',
    LOG,
    FAILED,
  ]);
  for (const f of (old ? old.files : legacy(root, io, target))) owned.add(f.path);
  let cleaned = 0;
  for (const rel of owned) {
    let full;
    try { full = target(rel); } catch { continue; }
    const meta = stat(io, full);
    if (!meta || !meta.isFile() || meta.isSymbolicLink()) continue;
    try { io.unlinkSync(full); cleaned++; } catch {}
  }
  pruneEmptyResourceDirs(root, io);
  try { io.rmdirSync(path.join(root, 'resources')); } catch {}
  let removedDir = false;
  try { io.rmdirSync(root); removedDir = !io.existsSync(root); } catch {}
  log(`清理旧默认安装目录 ${root}：删除 ${cleaned} 个受管文件，目录${removedDir ? '已清空移除' : '保留（含非受管文件或被占用）'}`);
  return { cleaned, removedDir };
}
module.exports = {
  update, recover, migrateHome, migrateDataRoot, repairMigratedAgentLinks, cleanupLegacyInstallDir, homePaths, dataRootPaths, inventoryTree, mapDataRelativePath,
  HOME_FROM, HOME_TO, DATA_FROM, DATA_TO, HOME_OVERRIDES, DATA_OVERRIDES, OFFICIAL_PLUGIN_KEYS,
  MIGRATE_FLAG, MIGRATE_SKIP, MIGRATE_ATTEMPTS, FAILED,
};
if (require.main === module) {
  if (process.argv[2] === '--cleanup-legacy-dir') {
    const dir = process.argv[3];
    if (dir) {
      try { cleanupLegacyInstallDir(path.resolve(dir), fs, () => {}); } catch {}
    }
    process.exit(0);
  }
  // 安装器日志（nsExec 转出去的那一屏）只用 ASCII；细节写进 install.log。
  // 出口都过 ascii()：连报错里带的中文路径也不会漏到那一屏上。
  let log = () => {};
  try {
    if (!process.argv[2] || !process.argv[3]) throw Error('缺少安装暂存和目标路径');
    const stage = path.resolve(process.argv[2]), root = path.resolve(process.argv[3]);
    fs.mkdirSync(root, { recursive: true }); process.chdir(root);
    // 每次安装一份新的详情日志：上次留下的不该和这一次混在一起。
    try { fs.rmSync(path.join(root, LOG), { force: true }); } catch {}
    try { fs.rmSync(path.join(root, FAILED), { force: true }); } catch {}
    log = detail(root);
    log(`Atoll 安装详情 ${new Date().toISOString()}（安装暂存：${stage}，安装目录：${root}）`);
    const stop = path.join(stage, 'install-stop.ps1');
    if (process.platform === 'win32' && fs.existsSync(stop)) {
      console.log(ascii(SAY.stop));
      log('正在结束本安装的旧进程…');
      require('node:child_process').execFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', stop, '-InstallRoot', root], { stdio: 'inherit', windowsHide: true });
    }
    // 安装器那一屏只有这一个出口：进度、迁移与结果都从这里出去，全都过 ascii()。
    const report = text => console.log(ascii(text));
    const result = update(stage, root, fs, { report, log, cleanupStage: false });
    // 文件事务提交之后才执行两层用户数据迁移，且只有安装器显式传了 --migrate-home 才动手。
    // 迁移失败不回滚已经装好的程序：旧目录原样保留，落一个标记文件让安装器把话说清楚，
    // 退出码仍是 0（重跑一次安装程序就能补上）。
    if (process.argv.includes(MIGRATE_FLAG)) {
      let anyMigrationFailed = false;
      const home = homePaths();
      if (!home) {
        result.home = { migrated: false, removed: false, reason: 'skipped', files: 0 };
        log('未迁移应用数据目录：显式指定了 ATOLL_APP_HOME、被 ATOLL_SKIP_HOME_MIGRATION 关掉，或读不到 LOCALAPPDATA。');
      } else {
        try {
          result.home = migrateHome(home.from, home.to, fs, { report, log });
          log(`应用数据目录迁移完成：${home.from} → ${home.to}（${result.home.files} 个文件已核对，旧目录${result.home.removed ? '已自动静默清除' : '仍在，可稍后手动删除'}）`);
        } catch (e) {
          anyMigrationFailed = true;
          result.home = { migrated: false, removed: false, reason: 'failed', files: 0, from: home.from, to: home.to };
          log('应用数据目录迁移未完成，旧目录已原样保留：' + e.message);
        }
      }
      const dataRoot = dataRootPaths();
      if (!dataRoot) {
        result.dataRoot = { migrated: false, removed: false, reason: 'skipped', files: 0, rewritten: 0 };
        log('未迁移统一数据根：显式指定了 ATOLL_HOME、被 ATOLL_SKIP_HOME_MIGRATION 关掉，或读不到 USERPROFILE。');
      } else {
        try {
          result.dataRoot = migrateDataRoot(dataRoot.from, dataRoot.to, fs, { report, log });
          log(`统一数据根迁移完成：${dataRoot.from} → ${dataRoot.to}（${result.dataRoot.files} 个文件已核对，转换 ${result.dataRoot.rewritten} 个受管归属文件，旧目录${result.dataRoot.removed ? '已自动静默清除' : '仍在，可稍后手动删除'}）`);
        } catch (e) {
          anyMigrationFailed = true;
          result.dataRoot = { migrated: false, removed: false, reason: 'failed', files: 0, rewritten: 0, from: dataRoot.from, to: dataRoot.to };
          log('统一数据根迁移未完成，旧目录已原样保留：' + e.message);
        }
      }
      if (anyMigrationFailed) {
        try { fs.writeFileSync(path.join(stage, 'home-migration-failed'), '1'); } catch {}
      }
    }
    console.log(ascii(JSON.stringify(result)));
  } catch (e) {
    // 在 update() 之前就停下（例如结束旧进程失败）：文件一个都还没动。
    try {
      const root = process.argv[3] ? path.resolve(process.argv[3]) : null;
      if (root && !fs.existsSync(path.join(root, FAILED))) fs.writeFileSync(path.join(root, FAILED), 'not-written', 'utf8');
    } catch { /* 标记只是给安装器措辞用，写不进去也要返回失败码 */ }
    console.error(ascii(SAY.failed(e.message)));
    log('安装更新失败：' + e.message);
    process.exitCode = 1;
  }
}
