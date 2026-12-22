//! 托管方只接手已连接会话的工具审批。只在内存里保留短租约，不更改 Agent 配置。
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};

const TTL_MS: u64 = 30_000;
const MAX_SESSIONS: usize = 128;
const MAX_OWNERS: usize = 8;
const MAX_HISTORY: usize = 64;
const MAX_REVISION: u64 = (1 << 53) - 1;

#[derive(Debug, Clone, Deserialize, PartialEq, Eq, Hash)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Session {
    agent: String,
    session_key: String,
}

fn valid_key(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn valid_owner(s: &str, revision: u64) -> bool {
    (16..=64).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
        && (1..=MAX_REVISION).contains(&revision)
}

impl Session {
    fn valid(&self) -> bool {
        matches!(
            self.agent.as_str(),
            "claude" | "codex" | "agy" | "opencode" | "dsh" | "zcode" | "pi" | "omp"
        ) && valid_key(&self.session_key)
    }

    fn from_hook(e: &Value) -> Option<Self> {
        let agent = e["agent"]
            .as_str()
            .filter(|id| !id.is_empty())
            .unwrap_or("claude");
        let session_key = if agent == "pi" {
            // Pi 的原生引用是文件路径。扩展在本地统一分隔符、计算摘要后才发给宿主。
            e["session_key"].as_str()?.to_owned()
        } else {
            let id = e[if agent == "agy" {
                "conversationId"
            } else {
                "session_id"
            }]
            .as_str()?;
            if id.is_empty() || id.len() > 4096 {
                return None;
            }
            format!("{:x}", Sha256::digest(id.as_bytes()))
        };
        let session = Self {
            agent: agent.to_owned(),
            session_key,
        };
        session.valid().then_some(session)
    }
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Binding {
    owner: String,
    revision: u64,
    agent: String,
    session_key: String,
}

impl Binding {
    fn session(&self) -> Session {
        Session {
            agent: self.agent.clone(),
            session_key: self.session_key.clone(),
        }
    }

    pub fn parse(v: &Value) -> Result<Self, String> {
        let binding: Self = serde_json::from_value(v.clone()).map_err(|_| "bad claim")?;
        if !valid_owner(&binding.owner, binding.revision) || !binding.session().valid() {
            return Err("bad claim".into());
        }
        Ok(binding)
    }

    pub fn fingerprint(&self, hash: &mut Sha256) {
        hash.update(self.owner.as_bytes());
        hash.update([0]);
        hash.update(self.revision.to_be_bytes());
        hash.update(self.agent.as_bytes());
        hash.update(self.session_key.as_bytes());
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    owner: String,
    revision: u64,
    sessions: Vec<Session>,
}

struct Lease {
    owner: String,
    revision: u64,
    until: u64,
    // 会话连续受托期间的首个修订号，防止释放又重连后复用旧回复。
    sessions: HashMap<Session, u64>,
}

impl Lease {
    fn live(&self, now: u64) -> bool {
        self.until > now && self.until - now <= TTL_MS && !self.sessions.is_empty()
    }
}

pub struct Claims(Vec<Lease>);

impl Claims {
    pub const fn new() -> Self {
        Self(Vec::new())
    }

    pub fn counts(&self, now: u64) -> Value {
        let mut counts = HashMap::new();
        for lease in self.0.iter().filter(|l| l.live(now)) {
            for session in lease.sessions.keys() {
                *counts.entry(&session.agent).or_insert(0usize) += 1;
            }
        }
        json!(counts)
    }

    pub fn expire(&mut self, now: u64) -> bool {
        let mut changed = false;
        for lease in &mut self.0 {
            if !lease.sessions.is_empty() && !lease.live(now) {
                lease.sessions.clear();
                changed = true;
            }
        }
        self.0.retain(|l| {
            l.until.saturating_add(TTL_MS) > now && l.until <= now.saturating_add(TTL_MS)
        });
        changed
    }

    pub fn accepts(&self, binding: Option<&Binding>, now: u64) -> bool {
        let Some(b) = binding else { return true };
        self.0.iter().any(|l| {
            l.owner == b.owner
                && l.live(now)
                && b.revision <= l.revision
                && l.sessions
                    .get(&b.session())
                    .is_some_and(|first| *first <= b.revision)
        })
    }

    pub fn handed_to_owner(&self, e: &Value, now: u64) -> Option<Value> {
        if self.0.is_empty() {
            return None;
        }
        let agy = e["agent"] == "agy";
        if agy && e["hook_event_name"] == "PreToolUse" {
            if crate::events_agy::is_question(e) {
                return None;
            }
        } else if e["hook_event_name"] != "PermissionRequest"
            || matches!(
                e["tool_name"].as_str(),
                None | Some(
                    "" | "AskUserQuestion"
                        | "EnterPlanMode"
                        | "enter_plan_mode"
                        | "ExitPlanMode"
                        | "ask_user_question"
                        | "exit_plan_mode"
                )
            )
        {
            return None;
        }
        let session = Session::from_hook(e)?;
        if !self
            .0
            .iter()
            .any(|l| l.live(now) && l.sessions.contains_key(&session))
        {
            return None;
        }
        // 只交还权限控制，绝不替用户允许。Pi 在 RPC 下通过原生 confirm 交给宿主。
        Some(match session.agent.as_str() {
            "agy" => json!({"agyDecision":"ask"}),
            "pi" => json!({"delegated":true}),
            _ => json!({}),
        })
    }

    pub fn replace(&mut self, body: &Value, now: u64) -> Result<Value, (u16, &'static str)> {
        let update: Update =
            serde_json::from_value(body.clone()).map_err(|_| (400, "bad registration"))?;
        let Update {
            owner,
            revision,
            sessions,
        } = update;
        let mut requested = HashSet::new();
        if !valid_owner(&owner, revision)
            || sessions.len() > MAX_SESSIONS
            || !sessions.iter().all(|s| s.valid() && requested.insert(s))
        {
            return Err((400, "bad registration"));
        }
        // 撤销后的修订号短暂保留，迟到的心跳不能恢复已撤销的托管。
        self.expire(now);
        let previous = self.0.iter().find(|l| l.owner == owner);
        if previous.is_some_and(|l| l.revision >= revision) {
            return Err((409, "stale revision"));
        }
        let mut others = 0;
        for lease in &self.0 {
            if lease.owner != owner && lease.live(now) {
                if requested.iter().any(|s| lease.sessions.contains_key(*s)) {
                    return Err((409, "session already managed"));
                }
                others += 1;
            }
        }
        if (!sessions.is_empty() && others >= MAX_OWNERS)
            || (previous.is_none() && self.0.len() >= MAX_HISTORY)
        {
            return Err((429, "too many registrations"));
        }
        let count = sessions.len();
        let sessions = sessions
            .into_iter()
            .map(|s| {
                let first = previous
                    .filter(|l| l.live(now))
                    .and_then(|l| l.sessions.get(&s))
                    .copied()
                    .unwrap_or(revision);
                (s, first)
            })
            .collect();
        self.0.retain(|l| l.owner != owner);
        self.0.push(Lease {
            owner,
            revision,
            until: now.saturating_add(TTL_MS),
            sessions,
        });
        Ok(json!({ "ok": true, "revision": revision, "count": count, "ttlMs": TTL_MS }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn session(agent: &str, id: &str) -> Value {
        json!({"agent":agent, "sessionKey":format!("{:x}",Sha256::digest(id.as_bytes()))})
    }

    fn update(revision: u64, sessions: Value) -> Value {
        json!({"owner":"owner-0123456789", "revision":revision, "sessions":sessions})
    }

    #[test]
    fn leases_are_atomic_bounded_and_resist_reordering() {
        let mut state = Claims::new();
        let key = session("codex", "abc");
        let start = update(1, json!([key]));
        assert_eq!(state.replace(&start, 100).unwrap()["count"], 1);
        let mut contender = start.clone();
        contender["owner"] = json!("owner-9876543210");
        assert_eq!(state.replace(&contender, 120).unwrap_err().0, 409);
        assert_eq!(state.replace(&start, 120).unwrap_err().0, 409);
        assert_eq!(
            state
                .replace(&update(2, json!([key, key])), 120)
                .unwrap_err()
                .0,
            400
        );
        assert_eq!(
            state
                .replace(&update(2, json!([{"agent":"*","sessionKey":"abc"}])), 120)
                .unwrap_err()
                .0,
            400
        );
        assert_eq!(
            state
                .replace(&update(2, json!([session("other", "abc")])), 120)
                .unwrap_err()
                .0,
            400
        );
        assert!(state.replace(&update(2, json!([])), 200).is_ok());
        assert_eq!(state.replace(&start, 201).unwrap_err().0, 409);
        assert!(state.replace(&contender, 201).is_ok());
    }

    #[test]
    fn the_ui_sees_only_active_totals_and_expires_once() {
        let mut state = Claims::new();
        state
            .replace(
                &update(
                    1,
                    json!([
                        session("pi", "p"),
                        session("codex", "c1"),
                        session("codex", "c2")
                    ]),
                ),
                10,
            )
            .unwrap();
        assert_eq!(state.counts(11), json!({"pi":1,"codex":2}));
        assert_eq!(state.counts(30_010), json!({}));
        assert!(state.expire(30_010));
        assert!(!state.expire(30_011));
        assert!(state.replace(&update(1, json!([])), 30_012).is_err());
    }

    #[test]
    fn only_this_agents_tool_prompts_are_handed_back_while_live() {
        let mut state = Claims::new();
        let keys = json!([
            session("codex", "s"),
            session("pi", "D:/pi/log"),
            session("agy", "id")
        ]);
        state.replace(&update(1, keys), 10).unwrap();
        let mut event = json!({"agent":"codex","hook_event_name":"PermissionRequest","tool_name":"Bash","session_id":"s"});
        assert_eq!(state.handed_to_owner(&event, 11), Some(json!({})));
        assert_eq!(state.handed_to_owner(&event, 30_010), None);
        event["session_id"] = json!("other");
        assert_eq!(state.handed_to_owner(&event, 11), None);
        event["session_id"] = json!("s");
        event["agent"] = json!("claude");
        assert_eq!(state.handed_to_owner(&event, 11), None);
        event["agent"] = json!("pi");
        event["session_key"] = session("pi", "D:/pi/log")["sessionKey"].clone();
        assert_eq!(
            state.handed_to_owner(&event, 11),
            Some(json!({"delegated":true}))
        );
        for tool in [
            "AskUserQuestion",
            "EnterPlanMode",
            "enter_plan_mode",
            "ExitPlanMode",
            "ask_user_question",
            "exit_plan_mode",
        ] {
            event["tool_name"] = json!(tool);
            assert_eq!(state.handed_to_owner(&event, 11), None);
        }
        let question = json!({"agent":"agy","hook_event_name":"PreToolUse","toolCall":{"name":"ask_question"},"conversationId":"id"});
        assert_eq!(state.handed_to_owner(&question, 11), None);
        let agy = json!({"agent":"agy","hook_event_name":"PreToolUse","toolCall":{"name":"run_command"},"conversationId":"id"});
        let converted = crate::events_agy::for_ask(&agy);
        assert_eq!(state.handed_to_owner(&converted, 11), Some(json!({"agyDecision":"ask"})));
        assert_eq!(
            state.handed_to_owner(&agy, 11),
            Some(json!({"agyDecision":"ask"}))
        );
    }
}
