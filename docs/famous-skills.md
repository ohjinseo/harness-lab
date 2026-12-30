# 공개 스킬 12개를 같은 모델에서 비교한 결과

2026년 12월 30일, Codex CLI 0.177.4에서 `gpt-6.2-sol`의 추론 강도를 low로 고정했다. 스킬 원문을 추가한 12개 조건 중 같은 분야의 대조군보다 두 회차 합산 점수가 높은 조건은 없었다. 구현과 디자인은 대조군부터 만점이라 개선 여지를 측정하기 어려웠다. 이 실험만으로 스킬 도입 여부를 결정하기에는 과제의 난도와 종류가 부족하다.

[실행 전 고정한 계획](../benchmark/famous/protocol.md) · [원문 버전과 SHA-256](../benchmark/famous/sources.json) · [제출물](../benchmark/famous/submissions.json) · [회차별 판정과 사용량](../benchmark/famous/results.json)

## 무엇을 비교했나

분야별로 같은 과제를 새 세션에 주고 SKILL.md 전문만 바꿨다. 대조군에는 스킬 본문을 넣지 않았다. 세 세션씩 병렬 실행하고 두 번째 회차에는 작업을 큐에 넣는 순서를 뒤집었다. 32회 모두 정상 종료했다. 구현에만 작업 디렉터리에서 파일 편집과 로컬 실행을 허용했다. 나머지 24회는 자료를 프롬프트에 포함했고 도구 호출 기록이 없었다.

아래 점수는 두 회차 합계다. 분야마다 분모가 다르다. 토큰은 CLI가 보고한 입력과 출력의 합이고 캐시 입력은 그중 일부다. 도구를 여러 번 호출하면 이전 문맥도 다시 집계된다. 전체 1,727,703토큰 중 1,391,239토큰이 캐시 입력이었다. 이 수치에 단일 요금을 곱해 비용으로 해석하면 안 된다. 채점용 모델 사용량은 제외했다.

| 분야 | 원문 | 1회 | 2회 | 합계 | 총 토큰 | 캐시 입력 |
|---|---|---:|---:|---:|---:|---:|
| 구현 | 미제공 | 2 | 2 | 4/4 | 215,384 | 191,543 |
| 구현 | Superpowers TDD | 2 | 2 | 4/4 | 356,941 | 321,537 |
| 구현 | Matt Pocock TDD | 2 | 2 | 4/4 | 372,003 | 339,620 |
| 구현 | Karpathy Guidelines | 2 | 2 | 4/4 | 274,263 | 245,163 |
| 요구사항 | 미제공 | 5 | 5 | 10/16 | 36,477 | 22,528 |
| 요구사항 | grill-me | 4 | 5 | 9/16 | 36,782 | 26,368 |
| 요구사항 | deep-interview | 5 | 5 | 10/16 | 59,855 | 26,368 |
| 요구사항 | brainstorming | 4 | 4 | 8/16 | 44,661 | 22,528 |
| 리뷰 | 미제공 | 2 | 2 | 4/4 | 36,459 | 22,528 |
| 리뷰 | code-review | 2 | 2 | 4/4 | 39,460 | 26,368 |
| 리뷰 | systematic-debugging | 2 | 2 | 4/4 | 40,824 | 26,368 |
| 리뷰 | diagnosing-bugs | 2 | 1 | 3/4 | 40,483 | 26,368 |
| 디자인 | 미제공 | 40 | 40 | 80/80 | 39,515 | 22,528 |
| 디자인 | impeccable | 40 | 40 | 80/80 | 42,944 | 26,368 |
| 디자인 | ui-ux-pro-max | 40 | 40 | 80/80 | 48,561 | 22,528 |
| 디자인 | frontend-design | 40 | 40 | 80/80 | 43,091 | 22,528 |

## 점수 해석

- **구현**에서는 decamelize의 구분자 치환과 pretty-bytes의 반올림 후 단위 변경을 요청했다. 제출한 두 파일을 분리해 각각 15개와 18개 입력을 실행했다. 고정한 수정본과 출력이 모두 같은 프로젝트에 1점을 줬다. 여덟 세션에서 264개 검사가 모두 통과했다. 두 TDD 조건의 총 토큰은 대조군보다 약 66%, 73% 많았다. 캐시 입력을 빼면 대조군 23,841개, Superpowers 35,404개, Matt Pocock 32,383개로 순서가 달라진다. 전체 프로젝트 테스트와 장기 유지보수 효과는 측정하지 않았다.
- **요구사항**에서는 TodoMVC 일괄 삭제 취소와 오프라인 동기화에 대한 첫 질문만 평가했다. 별도 세션의 AI 평가자 두 명에게 이름을 가린 질문을 제시했다. 핵심 정책, 두 가지 이상의 구체적 선택지, 근거를 갖춘 권고, 한 결정에 집중했는지를 각 1점으로 매겨 평균을 냈다. 64개 이진 판정은 모두 일치했다. 같은 계열 모델이 공유하는 편향은 남는다. 예를 들어 Grill Me는 삭제 직후 10초를 권했고 Deep Interview는 새로고침 후에도 복구할지 물었다. 선택지를 먼저 제시하지 않는 인터뷰 방식은 이 기준에서 불리하다. 사용자 답변을 반영한 최종 명세 품질은 알 수 없다.
- **리뷰**에서는 ms와 indent-string의 과거 결함을 재현한 건마다 1점을 줬다. 원본이 기대값과 다르고 수정본이 기대값과 일치해야 한다. diagnosing-bugs 두 번째 답은 `+1.5s`의 기대값을 1500으로 제시했지만 양쪽 모두 undefined를 반환했다. 명세에 대한 타당한 의견일 수 있어도 해당 수정의 증거로 인정할 수 없다. 수정된 array-move를 지적한 세션은 8개 중 0개였다. 정상 사례 한 개로 오탐률을 추정하기 어렵다.
- **디자인**에서는 TodoMVC에 생성한 CSS를 적용했다. Chrome 159에서 320·390·768·1440px마다 10개 조건을 확인했다. 긴 제목은 W 120자, 삭제 아이콘은 가상 요소의 content 선언, 포커스는 입력란의 스타일 변화로 검사했다. 실제 가독성, 모든 키보드 동작, 미감은 보장하지 않는다. 같은 CSS의 네 화면 폭은 서로 독립된 과제가 아니다.

[Superpowers](https://github.com/obra/superpowers), [Matt Pocock Skills](https://github.com/mattpocock/skills), [Karpathy Guidelines](https://github.com/forrestchang/andrej-karpathy-skills), [Anthropic Skills](https://github.com/anthropics/skills)의 원문을 사용했다. Grill Me는 해당 이름으로 배포된 과거 버전을 고정했다. Deep Interview, Impeccable, UI UX Pro Max는 로컬 설치본을 사용했다. 자동 호출, 보조 자료 검색, 외부 도구, 추가 에이전트와 후속 대화를 제외했으므로 설치형 워크플로 전체에 대한 순위는 매길 수 없다.

## 재검증

저장소 루트에서 실행한다. 첫 명령은 저장된 판정을 검산한다. 두 번째 명령은 고정한 GitHub 소스와 공개 제출물을 임시 폴더에서 조합해 구현·리뷰·디자인 24건을 다시 채점한다. 요구사항은 질문과 기록된 두 평가 결과를 확인한다. 새 평가자를 호출하지 않는다. Node 24, Python 3.13, uv, Chrome을 사용했다. Chrome 경로가 다르면 CHROME 환경 변수를 지정한다. 외부 코드를 실행하므로 격리된 환경을 권장한다.

```sh
npm run benchmark:famous
uv run --no-project --with playwright==1.66.1 python benchmark/famous/replay.py
```

새 실험에는 Codex 인증과 모델 사용량이 필요하다. 세 로컬 원문이 ~/.codex/skills 아래에서 고정한 해시와 일치해야 한다. 새 작업 디렉터리를 지정해 이전 제출물이 섞이지 않게 한다.

```sh
export HL_FAMOUS_DIR="$(mktemp -d)"
python3 -B benchmark/famous/run.py --live
node benchmark/famous/grade.mjs
uv run --no-project --with playwright==1.66.1 python benchmark/famous/design.py
python3 -B benchmark/famous/blind.py
```

두 평가자에게 각각 blind.json과 위 요구사항 기준만 전달한다. 같은 폴더에 judge1.json과 judge2.json을 저장한다. 각 파일은 질문 쌍 ID를 키로 하고 값은 `{"A":[1,0,0,1],"B":[1,0,0,1]}`처럼 기준 순서대로 기록한다. 이후 `python3 -B benchmark/famous/report.py --package`로 집계한다. 새 결과는 지정한 실험 폴더에 남는다.

공개 제출물에 포함된 decamelize와 pretty-bytes의 원본 코드에는 각각 [decamelize 라이선스](../benchmark/famous/decamelize-LICENSE.txt)와 [pretty-bytes 라이선스](../benchmark/famous/pretty-bytes-LICENSE.txt)가 적용된다.
