// DEC-7（上游 v0.4.3 #149 `POST /ask` 的等价实现，安全默认）：让外部程序经本机
// loopback 请求一次人工审批，把结果只回给发起连接。
//
// 安全默认（与 decisions-captain.md 一致，不得为过测试而放宽）：
//   - 仅 loopback：绑定/校验都按 127.0.0.1/localhost/[::1] 与端口（复用 agent_hub 的
//     host_ok / origin_ok / bearer_ok，与 `/v1` 同一套）；
//   - 默认关闭：只有 ATOLL_ASK=1（或设置 askApi 为 true）才开；关时一律 404「未开启」；
//   - Bearer + Host/Origin 校验：缺 token、错 token、坏 Host、坏 Origin 都拒；
//   - 每请求弹一次原生确认（含调用方路径与用途）：同一请求不重复弹（按 request id 去重）；
//   - 超时自动拒绝：等多久由调用方给（有上限），超时按「拒绝」结束；
//   - 审计日志：每个请求记一行（来方、用途、结论），不记 token；
//   - 拒绝与超时可区分：body 里 decision=allow|deny|timeout。
//
// 本模块只放**纯逻辑**（便于单测）：开启判定、参数校验、审计行、结论归类。真正的
// 原生确认走宿主既有的 asks 队列（server.rs 里用 Responder 回写，与 hook 审批同一条路）。

use crate::app_asks::{MOST_APP, MOST_TEXT, MOST_TITLE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// 仅展示和回传调用方明确请求的范围，宿主自身不存储授权规则。
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct ApprovalOptions {
    pub actions: Vec<String>,
    pub prefix_label: Option<String>,
    pub risk_label: Option<String>,
    pub truncated: bool,
}

impl ApprovalOptions {
    pub fn offers(&self, action: &str) -> bool {
        self.actions.iter().any(|a| a == action)
    }

    fn parse(body: &Value) -> Result<Self, String> {
        let options: Self = serde_json::from_value(body.clone()).map_err(|_| "bad approval options")?;
        if body.get("actions").is_some() && (!options.offers("allow") || !options.offers("deny")
            || options.actions.iter().enumerate().any(|(i, name)| {
                !matches!(name.as_str(), "allow" | "deny" | "allow_prefix" | "allow_session")
                    || options.actions[..i].contains(name)
            }))
        {
            return Err("bad actions".into());
        }
        if options.offers("allow_prefix") != options.prefix_label.is_some()
            || options.prefix_label.as_deref().is_some_and(|s| !valid_line(s, MOST_TITLE))
            || options.risk_label.as_deref().is_some_and(|s| !valid_line(s, MOST_TITLE))
        {
            return Err("bad approval label".into());
        }
        Ok(options)
    }
}

fn valid_line(text: &str, limit: usize) -> bool {
    !text.trim().is_empty() && text.chars().count() <= limit && crate::asks::valid_external_text(text)
        && !text.chars().any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
}

/// 一次 /ask 请求解析出的、要交给宿主确认的东西。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AskRequest {
    /// 调用方给的一次性 id（用于去重，不重复弹窗）。
    pub request_id: String,
    /// 谁在问（可执行文件路径或名字），给确认面板显示。
    pub caller: String,
    /// 原始正文保留到计算重试摘要，避免显示时整理空白引起歧义。
    pub purpose: String,
    pub title: Option<String>,
    pub options: ApprovalOptions,
    /// 等多久（毫秒），已按上限裁剪。
    pub wait_ms: u64,
}

/// 一次 /ask 的结论。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Decision {
    Allow,
    AllowPrefix,
    AllowSession,
    Deny,
    Timeout,
}

impl Decision {
    pub fn as_str(self) -> &'static str {
        match self {
            Decision::Allow => "allow",
            Decision::AllowPrefix => "allow_prefix",
            Decision::AllowSession => "allow_session",
            Decision::Deny => "deny",
            Decision::Timeout => "timeout",
        }
    }
}

/// 从一次审批的选择（宿主 Asks 回给的结果）归类成 Decision：选 allow/approve 类为 Allow，
/// 明确 deny/reject 类为 Deny，没回（None，含超时）为 Timeout。拒绝与超时因此可区分。
pub fn classify(outcome: Option<&Value>) -> Decision {
    match outcome {
        None => Decision::Timeout,
        Some(v) => {
            if let Some(decision) = v.get("decision") {
                return match decision.as_str() {
                    Some("allow") => Decision::Allow,
                    Some("allow_prefix") => Decision::AllowPrefix,
                    Some("allow_session") => Decision::AllowSession,
                    None if decision.is_null() => Decision::Timeout,
                    _ => Decision::Deny,
                };
            }
            let s = v.as_str().map(str::to_string).or_else(|| v.get("action").and_then(|a| a.as_str()).map(str::to_string)).unwrap_or_default();
            let s = s.to_ascii_lowercase();
            if s == "allow" || s == "approve" || s == "yes" || v.get("allow").and_then(|b| b.as_bool()) == Some(true) {
                Decision::Allow
            } else {
                Decision::Deny
            }
        }
    }
}

/// 是否开启（默认关）。环境变量 ATOLL_ASK 为 1/true 才开；设置里的 askApi 为 true 也开。
pub fn enabled_from(env: Option<&str>, setting: Option<bool>) -> bool {
    if let Some(raw) = env {
        let v = raw.trim();
        if v == "1" || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("yes") {
            return true;
        }
    }
    setting == Some(true)
}

/// 反复弹窗的上限：同一个 caller+purpose 在短时间内不重复弹（由宿主侧按 request_id 去重；
/// 这里只校验 request_id 合法）。request_id 只允许可见 ASCII，长度 1..=64。
pub fn valid_request_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_graphic())
}

/// 审批和问答共用请求标识、调用方与等待时限。
pub fn identity(body: &Value) -> Result<(&str, &str, u64), String> {
    let id = body["id"].as_str().unwrap_or("");
    if !valid_request_id(id) {
        return Err("bad id".into());
    }
    let caller = body.get("caller").map_or(Some("an external program"), Value::as_str).ok_or("bad caller")?;
    if !valid_line(caller, 200) {
        return Err("bad caller".into());
    }
    // 等多久：默认 30 秒，夹在 1 秒到 10 分钟之间。
    let wait_ms = body.get("wait_ms").and_then(|v| v.as_u64()).unwrap_or(30_000).clamp(1_000, 600_000);
    Ok((id, caller, wait_ms))
}

pub fn parse(body: &Value) -> Result<AskRequest, String> {
    let (id, caller, wait_ms) = identity(body)?;
    if body.get("kind").is_some_and(|kind| kind != "approval") || body.get("questions").is_some() {
        return Err("expected approval".into());
    }
    let title = body.get("title").map(|v| v.as_str().filter(|s| valid_line(s, MOST_TITLE)).ok_or("bad title")).transpose()?;
    let purpose = match (body.get("purpose"), body.get("text")) {
        (Some(Value::String(text)), None) | (None, Some(Value::String(text))) => text.as_str(),
        (None, None) if title.is_some() => "",
        _ => return Err("expected purpose or text".into()),
    };
    if (title.is_none() && purpose.trim().is_empty()) || purpose.chars().count() > MOST_TEXT || !crate::asks::valid_external_text(purpose) {
        return Err("bad approval body".into());
    }
    Ok(AskRequest {
        request_id: id.to_owned(), caller: caller.to_owned(), purpose: purpose.to_owned(),
        title: title.map(str::to_owned), options: ApprovalOptions::parse(body)?, wait_ms,
    })
}

/// 只投影到外部程序面板，避免与 Agent 原生审批混用会话标识或长期授权选项。
pub fn event_for(req: &AskRequest) -> Value {
    let app = req.caller.trim().chars().take(MOST_APP).collect::<String>();
    let purpose = req.purpose.as_str();
    let (first, rest) = purpose.split_once('\n').unwrap_or((purpose, ""));
    // 面板会同时展示标题和正文。只在换行处分段，不能把命令截成两段或重复展示。
    let (title, text) = if let Some(title) = &req.title {
        (title.as_str(), purpose)
    } else if first.trim().is_empty() || first.chars().count() > MOST_TITLE || first.trim() == app.trim() || rest.trim() != rest {
        (app.as_str(), purpose)
    } else {
        (first, rest)
    };
    json!({
        "id": req.request_id,
        "app": app,
        "fullCaller": (app != req.caller).then_some(&req.caller),
        "title": title,
        "text": text,
        "wait_ms": req.wait_ms,
    })
}

/// 审计日志的一行（不记 token）：时间由调用方补，这里只拼「谁、为何、结果」。
pub fn audit_line(req: &AskRequest, decision: Decision) -> String {
    format!("ask {} from {} ({} chars): {}", req.request_id, req.caller, req.purpose.chars().count(), decision.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_off() {
        assert!(!enabled_from(None, None));
        assert!(!enabled_from(Some("0"), None));
        assert!(!enabled_from(Some("false"), None));
        assert!(enabled_from(Some("1"), None));
        assert!(enabled_from(Some("true"), None));
        assert!(enabled_from(None, Some(true)));
        assert!(!enabled_from(None, Some(false)));
    }

    #[test]
    fn parse_requires_a_purpose_and_a_sane_id() {
        assert!(parse(&json!({})).is_err());
        assert!(parse(&json!({ "id": "x", "purpose": "" })).is_err());
        assert!(parse(&json!({ "id": "", "purpose": "do" })).is_err());
        // 不可见字符的 id 也拒。
        assert!(parse(&json!({ "id": "a\tb", "purpose": "do" })).is_err());
        let ok = parse(&json!({ "id": "req-1", "purpose": "install a plugin", "caller": "setup.exe" })).unwrap();
        assert_eq!(ok.request_id, "req-1");
        assert_eq!(ok.caller, "setup.exe");
        assert_eq!(ok.purpose, "install a plugin");
        assert_eq!(ok.wait_ms, 30_000, "默认 30 秒");
        // wait 上限裁剪。
        let capped = parse(&json!({ "id": "r", "purpose": "p", "wait_ms": 9_999_999 })).unwrap();
        assert_eq!(capped.wait_ms, 600_000);
        let floored = parse(&json!({ "id": "r", "purpose": "p", "wait_ms": 1 })).unwrap();
        assert_eq!(floored.wait_ms, 1_000);
    }

    #[test]
    fn reject_and_timeout_are_distinct() {
        assert_eq!(classify(None), Decision::Timeout);
        assert_eq!(classify(Some(&json!({ "action": "allow" }))), Decision::Allow);
        assert_eq!(classify(Some(&json!("approve"))), Decision::Allow);
        assert_eq!(classify(Some(&json!({ "allow": true }))), Decision::Allow);
        assert_eq!(classify(Some(&json!({ "action": "deny" }))), Decision::Deny);
        assert_eq!(classify(Some(&json!("reject"))), Decision::Deny);
        assert_eq!(classify(Some(&json!({}))), Decision::Deny);
        // 三种结论文本各不相同。
        assert_ne!(Decision::Deny.as_str(), Decision::Timeout.as_str());
        assert_ne!(Decision::Allow.as_str(), Decision::Timeout.as_str());
    }

    #[test]
    fn audit_never_carries_a_token() {
        let req = parse(&json!({ "id": "r9", "purpose": "read inbox", "caller": "curl" })).unwrap();
        let line = audit_line(&req, Decision::Allow);
        assert!(line.contains("r9") && line.contains("curl") && line.contains("allow"));
        assert!(!line.contains("read inbox"));
        assert!(!line.to_ascii_lowercase().contains("bearer"));
        assert!(!line.contains("Authorization"));
    }

    #[test]
    fn multiline_approval_shows_the_command_only_once() {
        let req = parse(&json!({
            "id": "pi", "caller": "Prismux · Pi", "purpose": "仅限本次 · 终端命令审批\n运行命令\nprintf hello"
        })).unwrap();
        let view = event_for(&req);
        assert_eq!(view["title"], "仅限本次 · 终端命令审批");
        assert_eq!(view["text"], "运行命令\nprintf hello");
        assert_eq!(view["app"], req.caller);
    }

    #[test]
    fn long_and_structured_approvals_keep_their_entire_body() {
        for caller in ["Prismux".to_string(), "猫".repeat(200)] {
            let command = "🐈".repeat(2000);
            for body in [
                json!({"id":"long","caller":caller,"purpose":command}),
                json!({"id":"long","caller":caller,"title":"运行","text":command,"truncated":true}),
            ] {
                let ask = parse(&body).unwrap();
                let view = crate::app_asks::asked_for(&ask, None).unwrap();
                assert_eq!(view.text, command);
                if body.get("title").is_some() { assert_eq!(view.title, "运行"); }
            }
        }
        for bad in [
            json!({"purpose":"字".repeat(2001)}), json!({"text":"字".repeat(2001)}),
            json!({"title":"字".repeat(121),"text":"ls"}), json!({"purpose":"ls","text":"pwd"}),
            json!({"purpose":"ls","actions":["allow","deny","always"]}),
            json!({"purpose":"ls","actions":["allow","deny","allow_prefix"]}),
            json!({"purpose":"ls","actions":["allow","deny","allow_prefix"],"prefixLabel":"\u{200b}"}),
            json!({"purpose":"cmd\u{202e}exe"}),
            json!({"purpose":"ls","actions":["allow","allow","deny"]}),
            json!({"purpose":"ls","prefixLabel":"ls"}), json!({"purpose":"ls","truncated":1}),
        ] {
            let mut body = bad;
            body["id"] = json!("bad");
            assert!(parse(&body).is_err());
        }
    }

    #[test]
    fn long_single_line_keeps_the_entire_command_in_the_body() {
        let command = "命令".repeat(175);
        let req = parse(&json!({ "id": "r", "caller": "Prismux · Pi", "purpose": command })).unwrap();
        let view = event_for(&req);
        assert_eq!(view["text"], command);
        assert!(!view["title"].as_str().unwrap().contains("命令"));
        let caller = "程序".repeat(95);
        let req = parse(&json!({ "id": "r", "caller": caller, "purpose": command })).unwrap();
        let view = event_for(&req);
        assert_eq!(view["fullCaller"], caller);
        assert_eq!(view["text"], command);
        assert!(crate::app_asks::asked_of(&view).is_ok());
    }

    #[test]
    fn event_shows_caller_and_purpose() {
        let req = parse(&json!({ "id": "r9", "purpose": "wipe data", "caller": "evil.exe" })).unwrap();
        let e = event_for(&req);
        assert_eq!(e["app"], "evil.exe");
        assert_eq!(e["title"], "wipe data");
        assert_eq!(e["id"], "r9");
    }
}
