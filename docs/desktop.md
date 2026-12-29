# 데스크톱 앱 사용법

![합성 예제로 실행한 비교 화면](desktop.png)

## 시작하기

macOS에서 Node.js 24, npm, Rust 1.96 및 Xcode Command Line Tools가 있는 환경으로 검증했습니다.

```sh
npm ci
npm test
npm run tauri dev
```

앱 번들을 만들려면 `npm run tauri build -- --debug --bundles app`을 실행하세요. 결과는 `src-tauri/target/debug/bundle/macos/Harness Lab.app`에 생성됩니다. 브라우저 개발 모드에서는 예제만 사용할 수 있습니다.

## 첫 비교

1. **새 비교**에서 [기준](../examples/baseline.jsonl)과 [후보](../examples/candidate.jsonl)를 선택합니다. 두 파일 모두 합성 데이터입니다.
2. **실행 경로**에서 **호출 차이만**을 켜면 후보에 없는 회귀 검사 명령이 남습니다. 두 실행의 토큰 합계는 각각 10,000과 7,500입니다.
3. 행을 선택해 원본 줄 번호와 명령 종료 상태를 확인합니다. ⌘K 또는 Ctrl+K로 이 창에서 연 비교를 검색합니다.

## 외부 테스트 결과 비교

**검사 결과 → JUnit 연결**에서 [기준 XML](../examples/baseline.xml)과 [후보 XML](../examples/candidate.xml)을 선택하고 **보고서 적용**을 누릅니다. 예제 후보의 명령은 모두 정상 종료됐지만, 외부 검사에서는 ‘취소 후 재실행’이 실패하고 ‘기본값 표시’가 빠졌습니다. 회귀 1건과 비교 불가 1건으로 표시됩니다.

- UTF-8 JUnit XML의 각 testcase를 상위 testsuite 이름, classname, name으로 연결합니다. 같은 키가 중복되면 보고서를 거부합니다. 파일당 8 MiB, 테스트 4,000건까지 지원합니다.
- 기준 PASS에서 후보 FAIL 또는 ERROR로 바뀐 경우만 회귀로 집계합니다. SKIP과 한쪽에만 있는 결과(—)는 비교 불가입니다. 양쪽 모두에 없는 테스트는 감지할 수 없습니다.
- 테스트 실행과 보고서 생성은 별도입니다. 각 실행의 결과물에 동일한 외부 테스트를 실행하고, 에이전트가 수정할 수 없는 곳에 보고서를 보관하세요. 앱은 보고서의 진위나 로그와의 대응을 확인하지 않습니다. 실패 메시지와 출력 본문은 화면으로 전달하지 않습니다.

## 에이전트 간 비교

A와 B는 서로 다른 형식이어도 됩니다. 파일마다 한 실행을 넣으세요. [Claude 예제](../examples/claude.jsonl)와 [범용 예제](../examples/generic.jsonl)를 열면 같은 명령이 한 줄에 연결됩니다. 포함된 예제는 모두 합성했습니다.

| 형식 | 읽는 내용 | 토큰 집계 |
|---|---|---|
| Codex `codex exec --json` | 완료된 명령, 파일 변경, MCP 도구 등 | 완료 턴별 입력 + 출력. 입력에 포함된 캐시 토큰은 다시 더하지 않음 |
| Claude Code [stream-json](https://code.claude.com/docs/en/headless) | assistant의 tool_use와 user의 tool_result를 ID로 연결 | 최종 result.usage의 입력 + 출력 + 캐시 생성 + 캐시 읽기. 중간 메시지는 합산하지 않음 |
| Claude Code 세션 JSONL | 위와 같은 메시지 블록이 있는 기록의 도구 호출 | 최종 result가 없으면 토큰과 턴은 미측정 |
| 범용 JSONL v1 | 다른 도구에서 아래 규격으로 내보낸 호출 | 작성자가 제공한 전체 합계 |

```jsonl
{"type":"harness.run","version":1,"agent":"Local Agent"}
{"type":"call","kind":"command_execution","label":"npm run test:unit","exit":0}
{"type":"summary","turns":1,"tokens":800,"failed":false}
```

첫 줄은 실행 정보, 중간은 호출마다 한 줄, 마지막은 요약입니다. 종료 코드를 모르면 exit에 null을 쓰고 토큰을 모르면 tokens에 null을 씁니다. failed는 실행 자체의 실패입니다. 에이전트가 오류를 복구하면 개별 명령의 실패와 전체 실행 상태가 다를 수 있습니다.

- Claude Bash와 다른 에이전트의 command_execution은 같은 종류로 취급합니다. Claude의 도구 성공과 종료 코드 0은 같은 성공 상태로 보되, 실제 종료 코드를 추정하지 않습니다. 결과가 없는 호출은 ‘기록’으로 남습니다.
- 종류와 표시 이름을 기준으로 등장 순서대로 연결합니다. 순서만 뒤바뀌면 차이로 세지 않습니다. 이름은 앞 512자만 사용합니다. 파일 변경 경로나 같은 이름의 도구 인자는 구분하지 못할 수 있습니다. 셸 래퍼가 다른 같은 명령도 별개로 보일 수 있습니다.
- 토크나이저, 캐시 요금, 턴 정의가 달라 에이전트 간 숫자의 단순 비율로 비용이나 품질을 판정하기 어렵습니다. 실패 또는 파싱 경고가 있는 실행의 토큰은 미측정입니다.
- 로그당 32 MiB, 호출 4,000건을 지원합니다. 명령을 실행하거나 원본 출력을 저장하지 않습니다. 명령 인자와 테스트 이름은 화면에 표시되므로 공유 전 확인하세요. 가져온 비교는 창을 닫으면 사라집니다.

## 하네스 실험 열기

`npm run compare`로 만든 JSON을 왼쪽의 **실험 결과 열기**에서 선택한다. 검사 결과에서 차이가 난 항목을 선택하고 실행 경로로 이동하면 해당 과제의 반복 번호, 실행 시간, 토큰 수를 확인할 수 있다. 실행 오류로 채점하지 못한 검사는 SKIP으로 표시한다. 앱은 파일의 요약값을 그대로 사용하지 않고 실행별 기록에서 다시 계산한다.
