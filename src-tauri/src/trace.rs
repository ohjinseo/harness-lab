use serde::Serialize;
use serde_json::Value;
use std::io::{BufRead, BufReader, Read};

const LIMIT: u64 = 32 * 1024 * 1024;
#[derive(Debug, Serialize)]
pub struct Event {
    kind: String,
    label: String,
    exit: Option<i64>,
    line: usize,
}
#[derive(Debug, Serialize)]
pub struct Run {
    name: String,
    events: Vec<Event>,
    tokens: Option<u64>,
    warnings: usize,
    turns: usize,
    failed: bool,
}

pub fn parse(input: impl Read, name: String) -> Result<Run, String> {
    let mut run = Run {
        name,
        events: vec![],
        tokens: None,
        warnings: 0,
        turns: 0,
        failed: false,
    };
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
        match v["type"].as_str().unwrap_or_default() {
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
                if run.events.len() >= 4000 {
                    return Err("완료 이벤트 4,000건 이하의 로그를 선택하세요.".into());
                }
                let label = match kind {
                    "command_execution" => item["command"].as_str().unwrap_or("command"),
                    "mcp_tool_call" => item["tool"].as_str().unwrap_or("tool"),
                    "file_change" => "file change",
                    _ => kind,
                };
                run.events.push(Event {
                    kind: kind.chars().take(64).collect(),
                    label: label.chars().take(512).collect(),
                    exit: item["exit_code"].as_i64(),
                    line,
                })
            }
            "item.started" | "item.updated" => {}
            _ => run.warnings += 1,
        }
    }
    if run.turns == 0 && run.events.is_empty() && !run.failed {
        return Err("Codex exec JSONL 완료 이벤트가 없습니다.".into());
    }
    if pending > 0 {
        run.warnings += 1
    }
    if run.turns > 0 && !run.failed && run.warnings == 0 {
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
}
