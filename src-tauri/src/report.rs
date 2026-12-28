use serde::Serialize;
use std::{collections::HashSet, io::Read};

#[derive(Serialize)]
pub struct Report {
    name: String,
    cases: Vec<Case>,
}

#[derive(Serialize)]
struct Case {
    suite: String,
    class: String,
    name: String,
    status: &'static str,
}

pub fn parse(file: impl Read, name: String) -> Result<Report, String> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let mut xml = String::new();
    file.take(LIMIT + 1)
        .read_to_string(&mut xml)
        .map_err(|_| "UTF-8 XML 파일을 선택하세요.")?;
    if xml.len() as u64 > LIMIT {
        return Err("보고서는 8 MiB까지 지원합니다.".into());
    }
    let doc = roxmltree::Document::parse_with_options(
        &xml,
        roxmltree::ParsingOptions {
            allow_dtd: false,
            nodes_limit: 100_000,
            ..Default::default()
        },
    )
    .map_err(|_| "XML 형식 또는 보고서 크기를 확인하세요.")?;
    let root = doc.root_element();
    if !matches!(root.tag_name().name(), "testsuites" | "testsuite") {
        return Err("JUnit XML 보고서를 선택하세요.".into());
    }
    let mut cases = Vec::new();
    let mut keys = HashSet::new();
    for test in root.descendants().filter(|n| n.has_tag_name("testcase")) {
        let parent = test
            .parent_element()
            .filter(|p| p.has_tag_name("testsuite"))
            .ok_or("testcase에 testsuite가 없습니다.")?;
        let suite = parent.attribute("name").unwrap_or("");
        let class = test.attribute("classname").unwrap_or("");
        let label = test
            .attribute("name")
            .filter(|s| !s.trim().is_empty())
            .ok_or("이름이 없는 테스트가 있습니다.")?;
        if cases.len() >= 4000 || suite.len() + class.len() + label.len() > 2048 {
            return Err("테스트 4,000건, 이름 합계는 건당 2,048바이트까지 지원합니다.".into());
        }
        if !keys.insert((suite, class, label)) {
            return Err("중복된 테스트가 있어 비교할 수 없습니다.".into());
        }
        let status = if test.children().any(|n| n.has_tag_name("error")) {
            "ERROR"
        } else if test.children().any(|n| n.has_tag_name("failure")) {
            "FAIL"
        } else if test.children().any(|n| n.has_tag_name("skipped")) {
            "SKIP"
        } else {
            match test.attribute("status") {
                None | Some("run" | "passed" | "pass" | "success") => "PASS",
                Some("notrun" | "disabled" | "skipped") => "SKIP",
                _ => return Err("지원하지 않는 testcase 상태입니다.".into()),
            }
        };
        cases.push(Case {
            suite: suite.into(),
            class: class.into(),
            name: label.into(),
            status,
        });
    }
    if cases.is_empty() {
        return Err("보고서에 테스트가 없습니다.".into());
    }
    Ok(Report { name, cases })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_results_without_logs() {
        let xml = r#"<testsuites><testsuite name="s"><testcase name="a"/><testcase name="b"><failure>private</failure></testcase><testcase name="c"><error/></testcase><testcase name="d"><skipped/></testcase></testsuite></testsuites>"#;
        let report = parse(xml.as_bytes(), "x".into()).unwrap();
        assert_eq!(
            report.cases.iter().map(|x| x.status).collect::<Vec<_>>(),
            ["PASS", "FAIL", "ERROR", "SKIP"]
        );
        assert!(!serde_json::to_string(&report).unwrap().contains("private"));
    }
    #[test]
    fn rejects_ambiguous_or_invalid_input() {
        for xml in [
            "<testsuite/>",
            "<testsuite>",
            r#"<testsuite><testcase name="a"/><testcase name="a"/></testsuite>"#,
            r#"<!DOCTYPE testsuite [<!ENTITY x "x">]><testsuite><testcase name="&x;"/></testsuite>"#,
        ] {
            assert!(parse(xml.as_bytes(), String::new()).is_err());
        }
    }
}
