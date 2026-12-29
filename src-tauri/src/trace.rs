use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Read};

const LIMIT: u64 = 32 * 1024 * 1024;
#[derive(Debug, Serialize)]
pub struct Event {
    kind: String,
    label: String,
    exit: Option<i64>,
    success: Option<bool>,
    line: usize,
}
#[derive(Debug, Serialize)]
pub struct Run {
    agent: String,
    format: String,
    name: String,
    events: Vec<Event>,
    tokens: Option<u64>,
    warnings: usize,
    turns: usize,
    failed: bool,
}

#[derive(Default)]
struct Claude {
    session: Option<String>,
    calls: std::collections::HashMap<String, usize>,
    completed: bool,
}

impl Claude {
    fn accept(&mut self, v: &Value, line: usize, run: &mut Run) -> Result<(), String> {
        if let Some(id) = v["session_id"].as_str().or(v["sessionId"].as_str()) {
            if self.session.as_deref().is_some_and(|s| s != id) {
                return Err("Claude 세션이 여러 개입니다.".into());
            }
            self.session = Some(id.to_string());
        }
        match v["type"].as_str() {
            Some("assistant" | "user") => {
                if self.completed {
                    return Err("종료 뒤에 추가 메시지가 있습니다.".into());
                }
                if let Some(blocks) = v["message"]["content"].as_array() {
                    for block in blocks {
                        match block["type"].as_str() {
                            Some("tool_use") => {
                                let id = block["id"].as_str().ok_or("도구 호출 ID가 없습니다.")?;
                                if self.calls.insert(id.into(), run.events.len()).is_some() {
                                    return Err("도구 호출 ID가 중복됩니다.".into());
                                }
                                let tool = block["name"].as_str().ok_or("도구 이름이 없습니다.")?;
                                let (kind, label) = if tool == "Bash" {
                                    (
                                        "command_execution",
                                        block["input"]["command"]
                                            .as_str()
                                            .ok_or("Bash 명령이 없습니다.")?,
                                    )
                                } else {
                                    ("claude_tool", tool)
                                };
                                run.push(kind, label, None, line)?;
                            }
                            Some("tool_result") => {
                                let Some(index) = block["tool_use_id"]
                                    .as_str()
                                    .and_then(|id| self.calls.get(id))
                                else {
                                    run.warnings += 1;
                                    continue;
                                };
                                let event = &mut run.events[*index];
                                if event.success.is_some() {
                                    return Err("도구 결과가 중복됩니다.".into());
                                }
                                event.success = Some(!block["is_error"].as_bool().unwrap_or(false));
                            }
                            _ => {}
                        }
                    }
                }
            }
            Some("result") => {
                if self.completed {
                    return Err("한 실행의 결과만 선택하세요.".into());
                }
                self.completed = true;
                run.failed =
                    v["is_error"] == true || v["subtype"].as_str().is_some_and(|s| s != "success");
                run.turns = v["num_turns"].as_u64().unwrap_or(0) as usize;
                let usage = &v["usage"];
                run.tokens = [
                    "input_tokens",
                    "output_tokens",
                    "cache_creation_input_tokens",
                    "cache_read_input_tokens",
                ]
                .into_iter()
                .try_fold(0u64, |sum, k| {
                    if k.starts_with("cache_") && usage.get(k).is_none() {
                        return Some(sum);
                    }
                    sum.checked_add(usage[k].as_u64()?)
                });
            }
            _ => {}
        }
        Ok(())
    }
}

impl Run {
    fn push(
        &mut self,
        kind: &str,
        label: &str,
        exit: Option<i64>,
        line: usize,
    ) -> Result<(), String> {
        if self.events.len() >= 4000 {
            return Err("호출 4,000건까지 지원합니다.".into());
        }
        self.events.push(Event {
            kind: kind.chars().take(64).collect(),
            label: label.chars().take(512).collect(),
            exit,
            line,
            success: None,
        });
        Ok(())
    }
}

pub fn parse(input: impl Read, name: String) -> Result<Run, String> {
    let mut run = Run {
        name,
        agent: "Codex".into(),
        format: "codex".into(),
        events: vec![],
        tokens: None,
        warnings: 0,
        turns: 0,
        failed: false,
    };
    let mut claude = Claude::default();
    let mut format = None;
    let mut summary = false;
    let mut total = Some(0u64);
    let mut threads = 0;
    let mut pending = 0usize;
    let mut reader = BufReader::new(input.take(LIMIT + 1));
    let mut raw = String::new();
    let mut bytes = 0;
    let mut line = 0;
    loop {
        raw.clear();
        let n = reader
            .read_line(&mut raw)
            .map_err(|_| "UTF-8 JSONL 파일을 읽을 수 없습니다.")?;
        if n == 0 {
            break;
        }
        bytes += n as u64;
        line += 1;
        if bytes > LIMIT {
            return Err("파일당 32 MiB까지 지원합니다.".into());
        }
        if raw.trim().is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')) else {
            run.warnings += 1;
            continue;
        };
        let tag = v["type"].as_str().unwrap_or_default();
        let detected = match tag {
            "harness.run" | "call" | "summary" => "generic",
            "assistant" | "user" | "result" | "system" | "stream_event" => "claude",
            "thread.started" | "turn.started" | "turn.failed" | "turn.completed"
            | "item.started" | "item.updated" | "item.completed" => "codex",
            "file-history-snapshot"
            | "queue-operation"
            | "progress"
            | "last-prompt"
            | "custom-title"
            | "attachment"
            | "permission-mode"
            | "agent-name"
            | "ai-title"
            | "pr-link"
            | "bridge-state"
            | "mode"
            | "attribution-snapshot" => continue,
            _ => format.unwrap_or(""),
        };
        if !detected.is_empty() && format.replace(detected).is_some_and(|f| f != detected) {
            return Err("여러 로그 형식이 섞여 있습니다.".into());
        }
        if detected == "claude" {
            run.agent = "Claude Code".into();
            run.format = "claude".into();
            claude.accept(&v, line, &mut run)?;
            continue;
        }
        if detected == "generic" {
            if summary {
                return Err("summary 이후에 추가 기록이 있습니다.".into());
            }
            match tag {
                "harness.run" if run.format != "generic" && v["version"] == 1 => {
                    run.agent = v["agent"]
                        .as_str()
                        .filter(|x| !x.trim().is_empty() && x.len() <= 128)
                        .ok_or("에이전트 이름을 확인하세요.")?
                        .into();
                    run.format = "generic".into();
                }
                "call" if run.format == "generic" => {
                    let exit = if v["exit"].is_null() {
                        None
                    } else {
                        Some(v["exit"].as_i64().ok_or("exit는 정수여야 합니다.")?)
                    };
                    run.push(
                        v["kind"].as_str().ok_or("kind 누락")?,
                        v["label"].as_str().ok_or("label 누락")?,
                        exit,
                        line,
                    )?;
                }
                "summary" if run.format == "generic" => {
                    summary = true;
                    run.turns = v["turns"].as_u64().ok_or("turns 누락")? as usize;
                    run.failed = v["failed"].as_bool().ok_or("failed 누락")?;
                    run.tokens = v["tokens"].as_u64();
                }
                _ => return Err("범용 JSONL v1 형식을 확인하세요.".into()),
            }
            continue;
        }
        match tag {
            "thread.started" => {
                threads += 1;
                if threads > 1 {
                    return Err("한 파일에 여러 세션이 있습니다.".into());
                }
            }
            "turn.started" => pending += 1,
            "turn.completed" => {
                pending = pending.saturating_sub(1);
                run.turns += 1;
                let u = &v["usage"];
                // Cached input is a subset of input. Missing usage invalidates the sum.
                total = total.and_then(|x| {
                    x.checked_add(u["input_tokens"].as_u64()?)?
                        .checked_add(u["output_tokens"].as_u64()?)
                });
            }
            "turn.failed" | "error" => run.failed = true,
            "item.completed" => {
                let item = &v["item"];
                let kind = item["type"].as_str().unwrap_or("unknown");
                if kind == "agent_message" || kind == "reasoning" {
                    continue;
                }
                let label = match kind {
                    "command_execution" => item["command"].as_str().unwrap_or("command"),
                    "mcp_tool_call" => item["tool"].as_str().unwrap_or("tool"),
                    "file_change" => "file change",
                    _ => kind,
                };
                run.push(kind, label, item["exit_code"].as_i64(), line)?;
            }
            "item.started" | "item.updated" => {}
            _ => run.warnings += 1,
        }
    }
    if run.format == "claude" && run.events.iter().any(|e| e.success.is_none()) {
        run.warnings += 1;
    }
    if run.format == "generic" && !summary {
        return Err("범용 로그의 summary가 없습니다.".into());
    }
    if run.turns == 0 && run.events.is_empty() && !run.failed {
        return Err("지원하는 JSONL 호출 또는 실행 결과가 없습니다.".into());
    }
    if pending > 0 {
        run.warnings += 1
    }
    if run.failed || run.warnings > 0 {
        run.tokens = None;
    } else if run.format == "codex" && run.turns > 0 {
        run.tokens = total
    }
    Ok(run)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn read(s: &str) -> Run {
        parse(s.as_bytes(), "test".into()).unwrap()
    }
    #[test]
    fn fixtures() {
        let a = read(include_str!("../../examples/baseline.jsonl"));
        let b = read(include_str!("../../examples/candidate.jsonl"));
        assert_eq!(a.tokens, Some(10000));
        assert_eq!(b.tokens, Some(7500));
        assert_eq!(a.events.len(), 3);
        assert_eq!(b.events.len(), 2);
    }
    #[test]
    fn missing() {
        assert_eq!(read(r#"{"type":"turn.completed"}"#).tokens, None)
    }
    #[test]
    fn partial() {
        let r = read(&format!(
            "{}bad",
            include_str!("../../examples/baseline.jsonl")
        ));
        assert_eq!(r.warnings, 1);
        assert_eq!(r.tokens, None);
    }
    #[test]
    fn invalid() {
        assert!(parse("{}".as_bytes(), "empty".into()).is_err())
    }
    #[test]
    fn failed() {
        let r = read(r#"{"type":"turn.failed"}"#);
        assert!(r.failed);
        assert_eq!(r.tokens, None)
    }
    #[test]
    fn multiple() {
        let a = include_str!("../../examples/baseline.jsonl");
        assert!(parse(format!("{a}{a}").as_bytes(), "".into()).is_err())
    }
    #[test]
    fn privacy() {
        let r = read(
            r#"{"type":"item.completed","item":{"type":"command_execution","command":"echo","exit_code":1,"aggregated_output":"hidden"}}"#,
        );
        assert_eq!(r.events[0].exit, Some(1));
        assert!(!serde_json::to_string(&r).unwrap().contains("hidden"))
    }

    #[test]
    fn cross_agent() {
        let a = read(include_str!("../../examples/claude.jsonl"));
        let b = read(include_str!("../../examples/generic.jsonl"));
        assert_eq!(a.events[0].label, b.events[0].label);
        assert_eq!(a.events[0].success, Some(true));
        assert_eq!(a.events[0].exit, None);
        assert_eq!(a.tokens, Some(650));
        assert_eq!(b.tokens, Some(800));
        assert_eq!(b.agent, "Local Agent");
    }
    #[test]
    fn session_results_by_id() {
        let r = read(
            r#"{"type":"assistant","sessionId":"a","message":{"content":[{"type":"tool_use","name":"Read","id":"1"},{"type":"tool_use","name":"Read","id":"2"}]}}
{"type":"user","sessionId":"a","message":{"content":[{"type":"tool_result","tool_use_id":"2","is_error":true,"content":"hidden"}]}}"#,
        );
        assert_eq!(r.events[0].success, None);
        assert_eq!(r.events[1].success, Some(false));
        assert_eq!(r.tokens, None);
        assert!(!serde_json::to_string(&r).unwrap().contains("hidden"));
    }
    #[test]
    fn reject_mixed_logs() {
        let a = include_str!("../../examples/claude.jsonl");
        let b = include_str!("../../examples/generic.jsonl");
        for bad in [
            format!("{a}{b}"),
            format!("{b}{b}"),
            b.replace("\"version\":1", "\"version\":2"),
            a.replace(
                "\"session_id\":\"example\",\"num_turns\"",
                "\"session_id\":\"other\",\"num_turns\"",
            ),
        ] {
            assert!(parse(bad.as_bytes(), "test".into()).is_err());
        }
    }
}
