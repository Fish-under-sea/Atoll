//! 启动解析一次的数据上下文；插件只取得已绑定身份的命名空间。
use std::{collections::BTreeMap, fs, path::{Path, PathBuf}, sync::{Mutex, OnceLock}};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use crate::storage::{self, Source};

static CURRENT: OnceLock<Context> = OnceLock::new();
pub static EDIT: Mutex<()> = Mutex::new(());
pub const MAX_FILE: usize = 16 * 1024 * 1024;
const LEGACY_ROOT_NAME: &str = ".fish-dock";
const CURRENT_ROOT_NAME: &str = ".atoll";
const MIGRATE_SKIP_ENV: &str = "ATOLL_SKIP_HOME_MIGRATION";

#[derive(Clone, Debug)]
pub struct Context { pub root: PathBuf, pub host: Namespace }
#[derive(Clone, Debug)]
pub struct Namespace { pub(crate) root: PathBuf, pub(crate) identity: Identity }
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Identity { pub plugin_id: String, pub directory: String, pub plugin_version: String, pub data_schema: u32 }

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MigrationOutcome {
    pub migrated: bool,
    pub removed_legacy: bool,
    pub verified_files: usize,
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn map_legacy_namespace_dir(top: &str) -> Option<(&'static str, &'static str, &'static str)> {
    match top {
        ".fishplugin-feishu" => Some((".atoll-plugin-feishu", "fish.feishu", "atoll.feishu")),
        ".fishplugin-clash" => Some((".atoll-plugin-clash", "fish.clash", "atoll.clash")),
        ".fishplugin-magpie" => Some((".atoll-plugin-magpie", "fish.magpie", "atoll.magpie")),
        _ => None,
    }
}

fn transform_migrated_entry(rel: &str, bytes: Vec<u8>) -> (String, Vec<u8>) {
    if rel == "host/roster/mail-accounts.json" || rel == "host/config/identity-state.json" {
        if let Ok(mut parsed) = serde_json::from_slice::<serde_json::Value>(&bytes) {
            let pair = if rel == "host/roster/mail-accounts.json" {
                ("fish-dock/mail-accounts", "atoll/mail-accounts")
            } else {
                ("fish-dock/identity-state", "atoll/identity-state")
            };
            if parsed.get("format").and_then(|v| v.as_str()) == Some(pair.0) {
                parsed["format"] = serde_json::Value::String(pair.1.to_string());
                if let Ok(encoded) = serde_json::to_vec(&parsed) {
                    return (rel.to_string(), encoded);
                }
            }
        }
        return (rel.to_string(), bytes);
    }
    let mut parts = rel.splitn(2, '/');
    let top = parts.next().unwrap_or("");
    let rest = parts.next();
    let Some((new_dir, old_id, new_id)) = map_legacy_namespace_dir(top) else {
        return (rel.to_string(), bytes);
    };
    let mapped_rel = match rest {
        Some(tail) => format!("{new_dir}/{tail}"),
        None => new_dir.to_string(),
    };
    if rest == Some("storage.json") {
        if let Ok(mut identity) = serde_json::from_slice::<Identity>(&bytes) {
            if identity.plugin_id == old_id && identity.directory == top {
                identity.plugin_id = new_id.to_string();
                identity.directory = new_dir.to_string();
                if let Ok(encoded) = serde_json::to_vec_pretty(&identity) {
                    return (mapped_rel, encoded);
                }
            }
        }
    }
    (mapped_rel, bytes)
}

fn is_reparse_or_symlink(meta: &fs::Metadata) -> bool {
    let mut linked = meta.file_type().is_symlink();
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        linked |= meta.file_attributes() & 0x400 != 0;
    }
    linked
}

fn normalize_link_target(raw: &Path) -> PathBuf {
    let s = raw.to_string_lossy();
    let stripped = s.strip_prefix(r"\\?\").unwrap_or(&s).trim_end_matches(['\\', '/']);
    PathBuf::from(stripped)
}

fn is_plugin_runtime_rel(rel: &str) -> bool {
    (rel.starts_with(".fishplugin-") || rel.starts_with(".atoll-plugin-"))
        && rel.contains("/credentials/")
}

fn is_magpie_library_rel(rel: &str) -> bool {
    rel.starts_with(".fishplugin-magpie/credentials/magpie-runtime/data/library/")
}

fn create_dir_link(target: &Path, link: &Path) -> Result<(), String> {
    if let Some(parent) = link.parent() {
        fs::create_dir_all(parent).map_err(|_| "创建链接父目录失败".to_string())?;
    }
    #[cfg(windows)]
    {
        let win_target = target.to_string_lossy().replace('/', "\\");
        let win_link = link.to_string_lossy().replace('/', "\\");
        if std::os::windows::fs::symlink_dir(&win_target, &win_link).is_ok() {
            return Ok(());
        }
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let status = std::process::Command::new("cmd.exe")
            .args(["/D", "/C", "mklink", "/J"])
            .arg(&win_link)
            .arg(&win_target)
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map_err(|e| format!("创建目录联接失败：{e}"))?;
        if status.success() {
            return Ok(());
        }
        return Err(format!("创建目录联接返回错误码：{status}"));
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(target, link).map_err(|e| format!("创建目录软链失败：{e}"))
    }
}

fn unlink_entry(path: &Path) {
    let _ = fs::remove_file(path).or_else(|_| fs::remove_dir(path));
}

fn remove_tree_safe(root: &Path) -> Result<(), std::io::Error> {
    fn strip_links(dir: &Path) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else { continue };
            if is_reparse_or_symlink(&meta) {
                unlink_entry(&path);
                continue;
            }
            if meta.is_dir() {
                strip_links(&path);
            }
        }
    }
    if root.exists() {
        strip_links(root);
        fs::remove_dir_all(root)?;
    }
    Ok(())
}

fn collect_tree(
    root: &Path,
    current: &Path,
    out: &mut BTreeMap<String, Vec<u8>>,
    mut preserved_links: Option<&mut Vec<(String, PathBuf)>>,
) -> Result<(), String> {
    for entry in fs::read_dir(current).map_err(|_| "旧数据目录读取失败")? {
        let entry = entry.map_err(|_| "旧数据条目读取失败")?;
        let path = entry.path();
        let meta = fs::symlink_metadata(&path).map_err(|_| "旧数据元数据读取失败")?;
        if is_reparse_or_symlink(&meta) {
            let rel = path.strip_prefix(root).map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
            if !is_plugin_runtime_rel(&rel) {
                return Err("旧数据目录包含符号链接，已停止自动迁移".into());
            }
            if let Some(links) = preserved_links.as_deref_mut() {
                if is_magpie_library_rel(&rel) {
                    if let Ok(raw_target) = fs::read_link(&path) {
                        let clean = normalize_link_target(&raw_target);
                        let inside_legacy = clean.starts_with(root);
                        if !clean.as_os_str().is_empty() && !inside_legacy {
                            links.push((rel, clean));
                            continue;
                        }
                    }
                }
            }
            // 插件运行时缓存链接（如 Bun 缓存 junction）跳过不跟进树外内容，避免阻断其余用户数据迁移。
            continue;
        }
        if meta.is_dir() {
            collect_tree(root, &path, out, preserved_links.as_deref_mut())?;
        } else if meta.is_file() {
            let rel = path.strip_prefix(root).map_err(|_| "旧数据相对路径无效")?
                .to_string_lossy().replace('\\', "/");
            let bytes = fs::read(&path).map_err(|_| format!("读取旧数据文件失败：{rel}"))?;
            out.insert(rel, bytes);
        } else {
            return Err("旧数据目录包含非普通文件，已停止自动迁移".into());
        }
    }
    Ok(())
}

fn remap_legacy_plugin_target(raw: &Path, legacy: &Path, target: &Path) -> Option<PathBuf> {
    let clean = normalize_link_target(raw);
    let clean_str = clean.to_string_lossy().to_string();
    let pairs = [
        (".fishplugin-feishu", ".atoll-plugin-feishu"),
        (".fishplugin-clash", ".atoll-plugin-clash"),
        (".fishplugin-magpie", ".atoll-plugin-magpie"),
    ];
    for (old_ns, new_ns) in pairs {
        let old_dir = legacy.join(old_ns).to_string_lossy().to_string();
        let new_dir = target.join(new_ns).to_string_lossy().to_string();
        let sep = std::path::MAIN_SEPARATOR;
        let old_prefix = format!("{old_dir}{sep}");
        #[cfg(windows)]
        let matched = clean_str.to_ascii_lowercase().starts_with(&old_prefix.to_ascii_lowercase());
        #[cfg(not(windows))]
        let matched = clean_str.starts_with(&old_prefix);
        if matched {
            return Some(PathBuf::from(format!("{new_dir}{sep}{}", &clean_str[old_prefix.len()..])));
        }
    }
    None
}

fn repair_migrated_agent_links(home: &Path, legacy: &Path, target: &Path) {
    fn walk(dir: &Path, depth: usize, legacy: &Path, target: &Path, old_magpie: &str, new_magpie: &str) {
        if depth > 4 { return; }
        let Ok(entries) = fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if matches!(name_str.as_ref(), "AppData" | "node_modules" | ".git" | "cache" | LEGACY_ROOT_NAME | CURRENT_ROOT_NAME) {
                continue;
            }
            if depth == 0 && !name_str.starts_with('.') {
                continue;
            }
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else { continue };
            if is_reparse_or_symlink(&meta) {
                if let Ok(raw) = fs::read_link(&path) {
                    if let Some(next_target) = remap_legacy_plugin_target(&raw, legacy, target) {
                        if next_target.exists() {
                            unlink_entry(&path);
                            let _ = create_dir_link(&next_target, &path);
                        }
                    }
                }
                continue;
            }
            if meta.is_file() && name_str == ".magpie-library" && meta.len() <= 64 * 1024 {
                if let Ok(text) = fs::read_to_string(&path) {
                    #[cfg(windows)]
                    let changed = text.to_ascii_lowercase().contains(&old_magpie.to_ascii_lowercase());
                    #[cfg(not(windows))]
                    let changed = text.contains(old_magpie);
                    if changed {
                        let replaced = if cfg!(windows) {
                            let lower = text.to_ascii_lowercase();
                            let needle = old_magpie.to_ascii_lowercase();
                            let mut out = String::with_capacity(text.len());
                            let mut cursor = 0;
                            while let Some(pos) = lower[cursor..].find(&needle) {
                                let abs = cursor + pos;
                                out.push_str(&text[cursor..abs]);
                                out.push_str(new_magpie);
                                cursor = abs + old_magpie.len();
                            }
                            out.push_str(&text[cursor..]);
                            out
                        } else {
                            text.replace(old_magpie, new_magpie)
                        };
                        let _ = fs::write(&path, replaced);
                    }
                }
                continue;
            }
            if meta.is_dir() {
                walk(&path, depth + 1, legacy, target, old_magpie, new_magpie);
            }
        }
    }
    let old_magpie = legacy.join(".fishplugin-magpie").to_string_lossy().to_string();
    let new_magpie = target.join(".atoll-plugin-magpie").to_string_lossy().to_string();
    walk(home, 0, legacy, target, &old_magpie, &new_magpie);
}

/// 单层升级迁移：`%USERPROFILE%\.fish-dock` → `%USERPROFILE%\.atoll`。
/// 整树盘点（拒符号链接，保留 Magpie 资源库外部目录联接）→ 逐文件复制并转换官方插件命名空间 →
/// 逐文件 SHA-256 核对 → 清单完全对齐后自动静默清除旧目录并重指向悬空 Agent 技能链接；
/// 任一步失败立即安全删除半成品新目录并完整保留旧目录。
pub fn migrate_legacy_root_if_needed(home: &Path, target: &Path) -> Result<MigrationOutcome, String> {
    if target.file_name().and_then(|n| n.to_str()) != Some(CURRENT_ROOT_NAME) {
        return Ok(MigrationOutcome { migrated: false, removed_legacy: false, verified_files: 0 });
    }
    if target.parent() != Some(home) {
        return Ok(MigrationOutcome { migrated: false, removed_legacy: false, verified_files: 0 });
    }
    let legacy = home.join(LEGACY_ROOT_NAME);
    if !legacy.exists() || target.exists() {
        return Ok(MigrationOutcome { migrated: false, removed_legacy: false, verified_files: 0 });
    }
    storage::safe(&legacy)?;
    storage::safe(target)?;

    let mut source_files = BTreeMap::new();
    let mut preserved_links = Vec::new();
    collect_tree(&legacy, &legacy, &mut source_files, Some(&mut preserved_links))?;

    let mut expected: BTreeMap<String, (usize, String)> = BTreeMap::new();
    let copy_result: Result<(), String> = (|| {
        fs::create_dir_all(target).map_err(|_| "创建新数据目录失败")?;
        for (rel, bytes) in source_files {
            let (mapped_rel, payload) = transform_migrated_entry(&rel, bytes);
            let digest = sha256_hex(&payload);
            let len = payload.len();
            let dest = target.join(&mapped_rel);
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(|_| "创建新数据子目录失败")?;
            }
            fs::write(&dest, &payload).map_err(|_| format!("写入新数据文件失败：{mapped_rel}"))?;
            let written = fs::read(&dest).map_err(|_| format!("复读新数据文件失败：{mapped_rel}"))?;
            if written.len() != len || sha256_hex(&written) != digest {
                return Err(format!("迁移后文件摘要校验失败：{mapped_rel}"));
            }
            expected.insert(mapped_rel, (len, digest));
        }
        for (rel, link_target) in &preserved_links {
            let (mapped_rel, _) = transform_migrated_entry(rel, Vec::new());
            let dest = target.join(&mapped_rel);
            create_dir_link(link_target, &dest)?;
        }
        let mut actual_files = BTreeMap::new();
        collect_tree(target, target, &mut actual_files, None)?;
        if actual_files.len() != expected.len() {
            return Err("迁移后文件清单数量不一致".into());
        }
        for (rel, (exp_len, exp_sha)) in &expected {
            let Some(bytes) = actual_files.get(rel) else {
                return Err(format!("迁移后缺少文件：{rel}"));
            };
            if bytes.len() != *exp_len || sha256_hex(bytes) != *exp_sha {
                return Err(format!("迁移后整树核验摘要不一致：{rel}"));
            }
        }
        Ok(())
    })();

    if let Err(error) = copy_result {
        let _ = remove_tree_safe(target);
        return Err(error);
    }

    // 确认导入全部核对无误后，自动静默清除旧数据目录；删除受系统锁占时不视为迁移失败。
    let removed_legacy = remove_tree_safe(&legacy).is_ok() && !legacy.exists();
    repair_migrated_agent_links(home, &legacy, target);
    Ok(MigrationOutcome { migrated: true, removed_legacy, verified_files: expected.len() })
}

pub fn current() -> Option<&'static Context> { CURRENT.get() }
pub fn start(args: &[String]) -> Result<&'static Context, String> {
    if let Some(context) = CURRENT.get() { return Ok(context); }
    let home = storage::profile_directory()?;
    let environment = std::env::var_os("ATOLL_HOME").map(PathBuf::from);
    let root = storage::startup_root(&home, args, environment.as_deref())?;
    let skip_migration = std::env::var(MIGRATE_SKIP_ENV)
        .ok()
        .is_some_and(|v| {
            let s = v.trim().to_ascii_lowercase();
            !s.is_empty() && s != "0" && s != "false"
        });
    if !skip_migration && environment.is_none() && !args.iter().any(|a| a == "--data-root") {
        let _ = migrate_legacy_root_if_needed(&home, &root);
    }
    let context = Context::open(root, env!("CARGO_PKG_VERSION"))?;
    CURRENT.set(context).map_err(|_| "存储上下文已由另一个启动流程设置")?;
    CURRENT.get().ok_or("存储上下文未就绪".into())
}
impl Context {
    pub fn open(root: PathBuf, host_version: &str) -> Result<Self, String> {
        storage::resolve_root(&root, Some(&root), None)?;
        crate::identity::prepare(&crate::identity::Location { root: root.clone(), legacy: None, warning: None })?;
        storage::initialize_root(&root, host_version)?;
        crate::config_backup::recover(&root)?;
        let host_path = root.join("host");
        let host = match Namespace::existing(&host_path)? {
            Some(previous) => crate::storage_version::change(&previous, host_version, 1)?,
            None => Namespace::bind(host_path, Identity { plugin_id: "host".into(), directory: "host".into(), plugin_version: host_version.into(), data_schema: 1 })?,
        };
        Ok(Self { root, host })
    }
    pub fn plugin(&self, id: &str, directory: &str, source: Source, version: &str, schema: u32) -> Result<Namespace, String> {
        let path = storage::namespace(&self.root, id, directory, source)?;
        Namespace::bind(path, Identity { plugin_id: id.into(), directory: directory.into(), plugin_version: version.into(), data_schema: schema })
    }
}
impl Namespace {
    pub fn existing(root: &Path) -> Result<Option<Self>, String> {
        crate::storage_version::recover(root)?;
        Self::claimed(root)
    }
    // 路径归类只读取原子归属记录；启动和安装入口负责版本恢复。
    // 已持有 EDIT 的归档过程也会走到这里，不能再次进入版本恢复锁。
    pub(crate) fn claimed(root: &Path) -> Result<Option<Self>, String> {
        let Some(bytes) = crate::identity_store::read_optional(&root.join("storage.json"))? else { return Ok(None); };
        let identity: Identity = serde_json::from_slice(&bytes).map_err(|_| "存储归属记录损坏")?;
        if identity.plugin_version.is_empty() || identity.data_schema == 0 { return Err("存储版本记录无效".into()); }
        if identity.plugin_id == "host" {
            if identity.directory != "host" || root.file_name().and_then(|n| n.to_str()) != Some("host") { return Err("宿主存储目录归属不匹配".into()); }
        } else {
            let source = if identity.plugin_id.starts_with("atoll.") { Source::OfficialCatalog } else { Source::ThirdParty };
            let parent = root.parent().ok_or("插件目录缺少数据根")?;
            if storage::namespace(parent, &identity.plugin_id, &identity.directory, source)? != root { return Err("插件存储目录归属不匹配".into()); }
        }
        Ok(Some(Self { root: root.into(), identity }))
    }
    fn bind(root: PathBuf, identity: Identity) -> Result<Self, String> {
        let _lock = EDIT.lock().map_err(|_| "存储绑定锁不可用")?;
        let marker = root.join("storage.json");
        let previous = crate::identity_store::read_optional(&marker)?;
        if let Some(bytes) = &previous {
            let owner: Identity = serde_json::from_slice(bytes).map_err(|_| "存储归属记录损坏")?;
            if owner.plugin_id != identity.plugin_id || owner.directory != identity.directory || owner.data_schema != identity.data_schema {
                return Err("目录已属于其他插件或数据 schema 尚未迁移".into());
            }
            if owner.plugin_version != identity.plugin_version { return Err("插件版本变更必须通过安装更新事务，存储绑定不会自动升级".into()); }
        } else if root.exists() {
            // 无归属记录的非空目录只通过导入入口接收，避免接管其他资料。
            if fs::read_dir(&root).map_err(|_| "存储目录读取失败")?.next().is_some() { return Err("目标插件目录非空且缺少归属记录，请先导入或恢复".into()); }
        }
        crate::identity::prepare(&crate::identity::Location { root: root.clone(), legacy: None, warning: None })?;
        storage::initialize(&root, &identity.plugin_id, &identity.plugin_version, identity.data_schema)?;
        let namespace = Self { root, identity };
        if previous.is_none() { namespace.atomic(&marker, &serde_json::to_vec_pretty(&namespace.identity).map_err(|_| "存储归属记录编码失败")?)?; }
        Ok(namespace)
    }
    pub fn path(&self) -> &Path { &self.root }
    pub fn identity(&self) -> &Identity { &self.identity }
    pub fn file(&self, category: &str, name: &str) -> Result<PathBuf, String> { storage::category_file(&self.root, category, name) }
    pub fn read(&self, category: &str, name: &str) -> Result<Option<Vec<u8>>, String> {
        let _lock = EDIT.lock().map_err(|_| "存储读写锁不可用")?;
        crate::storage_transaction::recover_unlocked(self)?;
        crate::identity_store::read_optional(&self.file(category, name)?)
    }
    pub fn write(&self, category: &str, name: &str, bytes: &[u8]) -> Result<(), String> {
        let _lock = EDIT.lock().map_err(|_| "存储读写锁不可用")?;
        crate::storage_transaction::recover_unlocked(self)?;
        self.atomic(&self.file(category, name)?, bytes)
    }
    pub(crate) fn atomic(&self, path: &Path, bytes: &[u8]) -> Result<(), String> {
        if bytes.len() > MAX_FILE || !path.starts_with(&self.root) { return Err("存储文件超过限制或越过命名空间".into()); }
        storage::safe(path)?;
        let parent = path.parent().ok_or("存储文件缺少父目录")?;
        fs::create_dir_all(parent).map_err(|_| "存储子目录创建失败")?;
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let serial = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let temporary = self.root.join("tmp").join(format!("write-{}-{}-{serial}", std::process::id(), crate::now_ms()));
        // 数据根已由 Context::open 限定用户权限，文件继承它；不再次改写文件权限。
        use std::io::Write;
        let mut file = fs::OpenOptions::new().create_new(true).write(true).open(&temporary).map_err(|_| "存储暂存文件创建失败")?;
        file.write_all(bytes).and_then(|_| file.sync_all()).map_err(|_| "存储暂存文件写入失败")?;
        drop(file);
        if crate::identity_store::read_optional(&temporary)?.as_deref() != Some(bytes) { return Err("存储暂存文件校验失败".into()); }
        if let Err(error) = crate::storage::replace(&temporary, path) { return Err(format!("存储替换失败：{error}")); }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn root() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        std::env::temp_dir().join(format!("atoll-context-{}-{}-{}", std::process::id(), crate::now_ms(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed))).join("中文 路径/.atoll")
    }
    #[test]
    fn plugin_mount_generates_version_readmes_and_never_preinstalls_others() {
        let root = root();
        let context = Context::open(root.clone(), "3.0.0").unwrap();
        assert!(!root.join(".atoll-plugin-feishu").exists());
        let plugin = context.plugin("atoll.feishu", ".atoll-plugin-feishu", Source::OfficialCatalog, "3.0.0", 1).unwrap();
        plugin.write("credentials", "robot.json", b"synthetic-only").unwrap();
        assert_eq!(plugin.read("credentials", "robot.json").unwrap().unwrap(), b"synthetic-only");
        assert!(!context.host.path().join("credentials/robot.json").exists());
        assert!(fs::read_to_string(plugin.path().join("keys/README.md")).unwrap().contains("3.0.0"));
        assert!(!root.join(".atoll-plugin-magpie").exists());
        fs::remove_dir_all(root.ancestors().nth(2).unwrap()).unwrap();
    }
    #[test]
    fn an_unclaimed_or_different_owned_directory_is_never_adopted() {
        let root = root();
        let context = Context::open(root.clone(), "3.0.0").unwrap();
        let occupied = root.join(".plugin.acme.weather");
        fs::create_dir_all(&occupied).unwrap(); fs::write(occupied.join("mine"), b"kept").unwrap();
        assert!(context.plugin("acme.weather", ".plugin.acme.weather", Source::ThirdParty, "1.0.0", 1).is_err());
        assert_eq!(fs::read(occupied.join("mine")).unwrap(), b"kept");
        let plugin = context.plugin("atoll.magpie", ".atoll-plugin-magpie", Source::OfficialCatalog, "3.0.0", 1).unwrap();
        assert!(context.plugin("atoll.magpie", ".atoll-plugin-magpie", Source::OfficialCatalog, "3.0.1", 2).is_err());
        assert_eq!(plugin.identity().plugin_version, "3.0.0");
        fs::remove_dir_all(root.ancestors().nth(2).unwrap()).unwrap();
    }
    #[test]
    fn migrates_legacy_fish_dock_root_verifies_sha256_and_silently_removes_old() {
        let base = std::env::temp_dir().join(format!("atoll-migrate-ok-{}-{}", std::process::id(), crate::now_ms()));
        let legacy = base.join(".fish-dock");
        let target = base.join(".atoll");
        fs::create_dir_all(legacy.join("host/config")).unwrap();
        fs::write(legacy.join("host/config/settings.json"), b"{\"theme\":\"glass\"}").unwrap();
        fs::create_dir_all(legacy.join(".fishplugin-magpie/keys")).unwrap();
        fs::write(
            legacy.join(".fishplugin-magpie/storage.json"),
            serde_json::to_vec_pretty(&Identity {
                plugin_id: "fish.magpie".into(),
                directory: ".fishplugin-magpie".into(),
                plugin_version: "2.5.4".into(),
                data_schema: 1,
            }).unwrap(),
        ).unwrap();
        fs::write(legacy.join(".fishplugin-magpie/keys/token.json"), b"secret-token").unwrap();

        let outcome = migrate_legacy_root_if_needed(&base, &target).unwrap();
        assert!(outcome.migrated);
        assert!(outcome.removed_legacy, "确认导入无误后必须静默清除旧 .fish-dock");
        assert_eq!(outcome.verified_files, 3);
        assert!(!legacy.exists());
        assert_eq!(fs::read(target.join("host/config/settings.json")).unwrap(), b"{\"theme\":\"glass\"}");
        assert_eq!(fs::read(target.join(".atoll-plugin-magpie/keys/token.json")).unwrap(), b"secret-token");
        let migrated_id: Identity = serde_json::from_slice(&fs::read(target.join(".atoll-plugin-magpie/storage.json")).unwrap()).unwrap();
        assert_eq!(migrated_id.plugin_id, "atoll.magpie");
        assert_eq!(migrated_id.directory, ".atoll-plugin-magpie");
        fs::remove_dir_all(&base).unwrap();
    }
    #[test]
    fn migration_skips_when_target_already_exists_and_leaves_legacy_untouched() {
        let base = std::env::temp_dir().join(format!("atoll-migrate-skip-{}-{}", std::process::id(), crate::now_ms()));
        let legacy = base.join(".fish-dock");
        let target = base.join(".atoll");
        fs::create_dir_all(&legacy).unwrap();
        fs::write(legacy.join("old.txt"), b"old").unwrap();
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("new.txt"), b"new").unwrap();

        let outcome = migrate_legacy_root_if_needed(&base, &target).unwrap();
        assert!(!outcome.migrated);
        assert!(legacy.join("old.txt").exists(), "目标已存在时不覆盖也不删除旧目录");
        fs::remove_dir_all(&base).unwrap();
    }
    #[test]
    fn migration_preserves_magpie_library_link_and_repoints_agent_links() {
        let base = std::env::temp_dir().join(format!("atoll-migrate-links-{}-{}", std::process::id(), crate::now_ms()));
        let home = base.join("home");
        let external_skill = base.join("external-ego-browser");
        fs::create_dir_all(&external_skill).unwrap();
        fs::write(external_skill.join("SKILL.md"), b"# ego-browser").unwrap();

        let legacy = home.join(".fish-dock");
        let target = home.join(".atoll");
        let old_skills = legacy.join(".fishplugin-magpie/credentials/magpie-runtime/data/library/skills");
        fs::create_dir_all(old_skills.join("tdd")).unwrap();
        fs::write(old_skills.join("tdd/SKILL.md"), b"# tdd").unwrap();
        create_dir_link(&external_skill, &old_skills.join("ego-browser")).unwrap();

        let claude_skills = home.join(".claude/skills");
        create_dir_link(&old_skills.join("tdd"), &claude_skills.join("tdd")).unwrap();
        create_dir_link(&old_skills.join("ego-browser"), &claude_skills.join("ego-browser")).unwrap();

        let gemini_tdd = home.join(".gemini/config/skills/tdd");
        fs::create_dir_all(&gemini_tdd).unwrap();
        fs::write(
            gemini_tdd.join(".magpie-library"),
            format!("copied from {} by magpie\nhash 123\n", old_skills.join("tdd").display()),
        ).unwrap();

        let outcome = migrate_legacy_root_if_needed(&home, &target).unwrap();
        assert!(outcome.migrated);
        assert!(outcome.removed_legacy);
        assert!(!legacy.exists());

        let new_skills = target.join(".atoll-plugin-magpie/credentials/magpie-runtime/data/library/skills");
        assert_eq!(fs::read(new_skills.join("ego-browser/SKILL.md")).unwrap(), b"# ego-browser");
        assert_eq!(fs::read(external_skill.join("SKILL.md")).unwrap(), b"# ego-browser");
        assert_eq!(fs::read(claude_skills.join("tdd/SKILL.md")).unwrap(), b"# tdd");
        assert_eq!(fs::read(claude_skills.join("ego-browser/SKILL.md")).unwrap(), b"# ego-browser");
        let marker = fs::read_to_string(gemini_tdd.join(".magpie-library")).unwrap();
        assert!(marker.contains(&new_skills.join("tdd").to_string_lossy().to_string()));
        assert!(marker.contains("hash 123"));
        let _ = remove_tree_safe(&base);
    }
}
