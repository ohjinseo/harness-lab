# Harness Lab

**하네스의 지침을 바꾸면 코딩 에이전트가 실제로 더 많은 과제를 해결할까요?**

Harness Lab은 두 하네스에 같은 과제와 시작 코드를 주고, 제출된 코드를 별도로 실행해 채점합니다. 과제 해결률과 함께 이전에 통과하던 검사가 깨졌는지, 실행 시간과 토큰 사용량이 얼마나 달라졌는지 확인할 수 있습니다.

GitHub 저장소의 과거 변경이나 독립적인 JavaScript 함수를 과제로 사용할 수 있습니다. 예를 들어 모델과 실행 명령은 그대로 두고 `AGENTS.md`에 경계값 검증 지침을 추가했을 때의 효과를 측정할 수 있습니다.

## 공개 스킬 12개를 비교한 사례

같은 모델에서 스킬 원문을 제공한 경우와 제공하지 않은 경우를 32회 비교했습니다. 구현과 디자인은 대조군도 모든 검사를 통과했습니다. 이번 과제에서는 점수 차이보다 토큰 사용량 차이가 컸습니다. [분야별 결과와 실험 한계](docs/famous-skills.md)에서 제출물과 채점 근거를 확인할 수 있습니다. `npm run benchmark:famous`로 모델 호출 없이 점수를 다시 집계할 수 있습니다.

## 순위만 필요할 때 실행 횟수 줄이기

`npm run rank`는 남은 과제를 한쪽이 모두 이겨도 순위가 달라지지 않으면 실행을 멈춥니다. 아래 예제는 외부 모델을 호출하지 않습니다.

```sh
npm ci
npm run rank -- examples/demo.json examples/tasks.json rank.json
```

Terminal-Bench 공개 실행 32,780건에서 2,485쌍을 재생했습니다. Harbor의 전체 평균으로 계산한 승패와 동률을 모두 유지하면서 예정 요청의 16.14%를 생략할 수 있었습니다. 모델명이 같은 쌍에서는 6.61%, 점수 차이가 2%p 이내인 접전에서는 0.81%였습니다.

예선에서 후보를 좁힐 때 쓰세요. 다음 실행의 승자나 회귀 여부를 확인하려면 전체 비교가 필요합니다. [실험 조건과 같은 예산의 대조 결과](docs/fixed-budget.md)를 참고하세요.

반복 비교에서 토큰 비용이 중요하면 설정에 `"rankOrder": "first-round-tokens"`를 추가할 수 있습니다. 첫 회차에 토큰이 적게 든 과제부터 다음 회차를 진행합니다. [실행 기록 1,344건을 재생한 비용 분석](docs/recorded-cost.md)에서 절감 폭과 오히려 더 쓴 경우를 확인하세요.

## 스킬을 제공했을 때의 효과 확인하기

[SkillsBench의 공개 실행 기록](https://huggingface.co/datasets/benchflow/skillsbench-leaderboard/tree/f104580363a9642563593c475620196ecd36687d/analysis/pr8_pr2_pr3_selected) 6,590건을 분석했습니다. 스킬 제공 여부에 따라 양쪽에서 같은 과제를 3회씩 실행한 기록을 비교했습니다. 22개 구성 중 5개에서 개선된 과제가 악화된 과제보다 유의하게 많았습니다. 누락된 실행을 모두 불리하게 가정해도 전체 통과율 차이가 양수인 구성은 2개였습니다.

```sh
npm run benchmark:skills
```

자체 기록은 `npm run skills -- trials.jsonl report.json --tasks 50 --repeats 3`으로 분석합니다. 과제 수와 반복 수는 실제 실험 계획에 맞추세요. [입력 예시와 모델별 결과](docs/skills.md)에서 완전 통과와 부분 점수, 시간 초과, 토큰 사용량을 구분하는 방법을 확인할 수 있습니다.

## 반복 실행 결과로 하네스 선택하기

이미 수집한 실행 기록이 있다면 모델을 다시 호출하지 않고 비교할 수 있습니다. 같은 과제 전체를 한 차례 실행한 결과를 한 표본으로 사용합니다. 실행 수가 적어 차이를 판정할 수 없거나, 누락된 과제 때문에 순위가 바뀔 수 있으면 경고합니다.

```sh
npm run analyze -- runs.csv decision.json
```

CSV의 열은 `agent,task,run,success`입니다. 구성 이름, 과제 ID, 실행 ID, 성공 여부(0 또는 1)를 한 줄씩 기록합니다. 모든 구성에 같은 과제와 실행 번호를 사용하세요.

[SWE-bench Verified 공개 기록](https://huggingface.co/datasets/ASSERT-KTH/agentic-evals-artifacts) 59,991건을 분석했습니다. 공통 이슈 491개에서 nano-agent를 R2E-Gym으로 바꾼 구성의 해결률 차이는 Qwen3-32B에서 +7.54%p, Devstral-2512에서 −28.59%p였습니다. 모델에 따라 유리한 하네스가 달랐습니다.

전체 66쌍의 순열 검정과 Holm 보정 결과가 SciPy 및 agentstats와 일치했습니다. 한 대의 Apple M1 Pro에서 CSV를 읽고 전체 비교를 마치기까지 중앙값은 49.76 ms였습니다. 이 수치는 저장된 결과를 분석하는 시간입니다. 모델 실행 시간과 제출물의 결함 탐지율은 따로 평가해야 합니다.

[비교 조건과 도입 한계](docs/commercial-review.md) · [사전 실험 계획](benchmark/scale/protocol.md) · [전체 판정과 측정값](benchmark/scale/results.json)

## 프로젝트에 맞는 후보 고르기

공개 제출물 175개를 대상으로 지난 실적이 다음 과제의 결과를 얼마나 잘 예측하는지 확인했습니다. 전체 해결률이 2%p 이내로 비슷한 후보끼리 비교하면 프로젝트 실적을 반영한 방식도 방향 적중률이 58.84%에 그쳤습니다. 여러 후보 중 하나를 고를 때는 세 평가 세트 모두 전체 해결률 순위의 평균 손실이 더 작았습니다.

`npm run target -- history.csv my-repo estimates.json`으로 전체 순위와 프로젝트별 순위가 다른지 확인할 수 있습니다. 입력 형식과 스킬 미사용 대조군을 두는 방법은 [프로젝트별 선택 실험과 스킬 평가 절차](docs/transfer.md)에 정리했습니다.

## Python과 Rust 프로젝트에서 재현하기

Django ORM과 clap 명령행 파서의 버그를 각각 두 하네스에 맡겼습니다. 원본에서 실패하는 공식 회귀 검사를 먼저 확인하고, 제출물이 기존 동작을 보존하는지 별도 검사로 확인합니다. 대상은 Django의 ORM 관련 9개 테스트 묶음과 clap의 builder 테스트입니다.

Git, Node.js 22.16 이상, npm, uv, Rust와 Cargo가 필요합니다. 다음 명령은 모델을 호출하지 않고 저장한 에이전트 패치를 깨끗한 원본에 적용해 재채점합니다. 처음에는 의존성과 저장소를 내려받습니다. 테스트와 빌드 스크립트가 로컬에서 실행되므로 신뢰할 수 있는 환경에서 사용하세요.

```sh
npm ci
npm run benchmark:native
```

[검증 범위와 한계](docs/native-study.md) · [과제 설정](examples/native.json) · [실행 결과](benchmark/native/results.json)

## JavaScript 프로젝트에서 확인한 사례

npm의 [node-semver](https://github.com/npm/node-semver)에서 과거 버그 두 건을 골라 기본 지침과 경계값 검증 지침을 비교했습니다. 과제마다 별도 에이전트 둘에게 저장소 원본을 제공했습니다. 네 제출물이 모두 프로젝트의 공식 테스트 파일 51개를 통과했습니다.

그런데 **공식 수정본과 두 하네스가 같은 동작을 놓친 사례**가 있었습니다. 버전 `1.2.3-beta.2`와 범위 `^1.2.3-beta.2`를 주면 `satisfies`는 참, `subset`은 거짓을 반환합니다. 독립적으로 정한 기대값과 기준 구현이 충돌하면 하네스 교체 판단을 보류합니다.

다음 명령은 저장된 제출물을 다시 채점합니다. Git과 Node.js 22.16 이상, npm이 필요합니다. 내려받은 프로젝트의 코드와 테스트가 로컬에서 실행됩니다.

```sh
npm ci
npm ci --ignore-scripts --prefix benchmark/semver
npm run benchmark:semver
npm run benchmark:invariant
```

[실제 과제와 결과](docs/field-study.md) · [검사별 기록](benchmark/semver/results.json) · [API 동작 대조](benchmark/semver/invariant.json)

## 공개 평가 기록 500건 분석

[PatchDiff의 공개 자료](https://doi.org/10.5281/zenodo.17074796)에서 12개 저장소의 SWE-bench Verified 이슈 500건을 세 도구별로 맞춰 비교했습니다. 해결로 기록된 패치 중 사람이 선별 검토한 77개에는 명백한 오답 22개와 정상 패치 4개가 함께 있었습니다. 나머지 51개는 판단이 불확실했습니다. 동작 차이만으로 결함을 확정하기 어려운 이유입니다.

`npm run benchmark:patchdiff`로 공개 기록을 다시 집계할 수 있습니다. uv가 필요하며 첫 실행에 연구 자료를 내려받습니다. [집계 기준과 불확실성](docs/field-study.md#공개-기록-재분석)을 함께 확인하세요.

## 소규모 GitHub 과제 13개 재현하기

Node.js 22.16 이상, Git, npm이 필요합니다. 공개 저장소 13개의 원본과 수정 커밋을 내려받습니다. 아래 명령은 저장된 에이전트 제출물을 다시 채점하며 모델을 호출하지 않습니다.

```sh
npm ci
npm run benchmark:github
```

[과제 목록](examples/github.json)에는 저장소, 원본과 수정 커밋, 편집 대상 파일, 요구사항과 검사 식이 있습니다. 검사만 먼저 확인하려면 `npm run preflight -- examples/github.json`을 실행하세요. 같은 입력에서 수정 전후의 결과가 달라지는 검사와 그대로 유지되는 검사가 모두 있어야 합니다.

### 경계값 검증 지침을 넣으면 더 나아질까?

실제 구현 에이전트 네 개가 두 조건으로 나뉘어 같은 과제 13개를 풀었습니다. 각 제출물에서 모든 검사 결과가 기준 구현과 일치한 경우만 해결로 집계했습니다.

| 실험 | 기본 지침 | 경계값 검증 지침 |
| --- | ---: | ---: |
| 첫 실행 | 12/13 | 12/13 |
| Node.js 버전을 통일한 재실험 | 12/13 | 11/13 |

**이번 표본에서는 어느 쪽의 우위도 확인하지 못했습니다.** 네 제출물 모두 하이픈을 기준 구현과 다른 문자열로 이스케이프했습니다. 추가 동작 검사에서는 네 구현 모두 통과했습니다. 기준 코드와 출력이 다르다는 사실만으로 오류를 확정할 수 없는 사례입니다.

[실험 절차와 오판 분석](docs/github-study.md) · [첫 실행](benchmark/github/results.json) · [재실험](benchmark/github/replication.json) · [연구 근거와 도구 비교](docs/evaluation-research.md)

## macOS에서 실행 범위 제한하기

`npm run benchmark:github -- --macos-offline`으로 공개 JavaScript 제출물을 재채점할 수 있습니다. 원본을 내려받는 Git은 네트워크를 사용합니다. 제출물 채점 프로세스의 네트워크 연결과 작업 폴더 쓰기는 차단합니다. 네트워크가 필요 없는 Node 편집기를 비교할 때는 `npm run compare:offline`을 사용하세요. [적용 범위와 검증 결과](docs/offline.md)를 먼저 확인하세요.

## 내 하네스 비교하기

1. [실험 설정](examples/codex-ab.json)의 두 실행 명령에 같은 모델과 추론 설정을 지정합니다. 기본 예제는 로컬 Codex 설정을 사용합니다. 비교할 지침만 `instructions`에 각각 작성합니다.
2. [GitHub 과제 파일](examples/github.json)을 복사해 실제 작업을 대표하는 과제를 작성합니다. 각 과제에 요구사항, 시작 커밋, 수정 커밋, 허용할 파일과 검사를 지정합니다. 지침을 다듬는 데 쓴 과제와 최종 평가 과제를 분리합니다.
3. 실험 전에 반복 횟수와 제한 시간을 정합니다. 다음 명령은 로그인된 Codex CLI를 사용하며 모델 사용량이 발생합니다. 아래 설정은 과제 13개를 하네스별로 3회씩 총 78회 실행합니다.

```sh
npm run compare -- examples/codex-ab.json examples/github.json result.json
```

다른 에이전트도 실행 명령을 지정할 수 있습니다. 표준 입력으로 과제를 받고 현재 폴더의 `AGENTS.md`를 읽은 뒤 지정된 파일을 수정하면 됩니다. 독립 함수 과제는 `solution.js`에 `solve(input)`을 작성합니다. [실행 규약과 결과 필드](docs/experiments.md)를 참고하세요.

## 결과 해석하기

- **해결률**은 기준 구현과 모든 검사 결과가 일치한 실행의 비율입니다. 별도 기대값을 둔 과제는 독립 검사 불일치 수도 함께 확인하세요. 검사 100개 중 99개를 통과해도 해당 실행은 미해결입니다.
- **신규 실패**는 A가 통과하고 B가 실패한 검사입니다. 원본에서 유지되던 동작이 깨진 경우는 별도로 표시합니다. 총점이 올라도 중요한 기능이 깨질 수 있으므로 과제별 결과를 함께 확인하세요.
- **승패**는 과제별로 반복 실행 중 성공한 횟수를 비교합니다. 같은 과제를 여러 번 실행해도 한 표만 반영합니다.
- **비용**은 실행 시간과 수집된 토큰 수로 비교합니다. 토큰 수가 없으면 미측정으로 표시합니다. 모델별 요금이나 캐시 할인은 계산하지 않습니다.

GitHub 모드는 루트 `index.js`가 있는 JavaScript 과제와 Django 및 clap의 지정된 테스트 구성을 지원합니다. 로컬에서 내려받은 코드와 설정의 명령을 실행합니다. 평가기는 기대값을 에이전트에게 전달하지 않습니다. 다만 로컬 명령은 사용자 권한으로 실행되므로 신뢰할 수 있는 설정만 사용하세요. 공개 예제나 같은 컴퓨터에 저장된 정답은 의도적으로 찾아볼 수 있습니다. 엄격한 블라인드 평가에서는 과제 배포와 채점을 서로 다른 환경에서 수행해야 합니다.

## 더 읽기

[실험 설계와 통계적 한계](docs/experiments.md) · [기존 테스트 우선순위 실험](docs/selection.md) · [Codex 제출물 분석](docs/agent-benchmark.md)
