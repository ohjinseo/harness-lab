# 다중 모델 리뷰와 맥에 설치한 디자인 스킬 검증

**리뷰 지침을 추가하면 테스트 결과를 더 정확하게 예측한다는 근거를 찾지 못했다.** 13개 모델 설정에서 같은 42개 패치를 평가했다. 스킬 원문 없이 452/546건(82.8%), code-review 원문을 추가하면 439/546건(80.4%)을 맞혔다. 같은 패치에 여러 모델이 답했으므로 독립적인 이슈 수는 42개다.

아래 세 실험은 각각 제출된 패치의 통과 여부 예측, CSS 생성, 공개 구현 실적을 다룬다. 서로 다른 과제이므로 합산하지 않는다.

## 1. 리뷰 스킬은 어떤 판단을 바꿨나

[PatchDiff 공개 자료](https://zenodo.org/records/17074796)에서 OpenHands 29개, LearnByInteract 12개, CodeStory 1개 패치를 사용했다. SWE-bench Verified의 10개 프로젝트에서 이전 실험과 겹치지 않는 이슈를 골라 통과 21건과 미해결 21건을 섞었다. 짧은 이슈와 패치를 우선 선정했으므로 실제 서비스의 결함 발생 비율을 대표하지 않는다.

모델에는 이슈 설명, 패치, 해시 ID만 제공했다. 제출자와 공개 결과, 추가 테스트는 숨겼다. [Matt Pocock의 code-review](https://github.com/mattpocock/skills/tree/558baad362af1352fb24c7998d758ba15ed8d581/skills/engineering/code-review) 원문만 제공하고 외부 도구와 추가 에이전트는 금지했다. 따라서 설치형 워크플로 전체의 성능은 알 수 없다.

| 요청한 모델 설정 | 미제공 정답 / 42 | 스킬 정답 / 42 | 미해결 패치 승인 (미제공 → 스킬) | 개선·악화 | 양측 p값 |
|---|---:|---:|---:|---:|---:|
| gpt-6.3-astra | 39 | 38 | 2 → 3 | 1·2 | 1.0000 |
| gpt-6.2-astra | 38 | 38 | 2 → 2 | 0·0 | 1.0000 |
| gpt-6.2-sol | 37 | 36 | 4 → 5 | 0·1 | 1.0000 |
| gpt-6.1-terra | 36 | 34 | 4 → 5 | 1·3 | 0.6250 |
| gpt-6.1-sol | 38 | 38 | 3 → 3 | 1·1 | 1.0000 |
| gpt-6-astra | 39 | 39 | 3 → 3 | 1·1 | 1.0000 |
| gpt-6-sol | 29 | 29 | 8 → 9 | 2·2 | 1.0000 |
| gpt-6-luna | 31 | 27 | 4 → 6 | 1·5 | 0.2188 |
| gemini-4-neon-low | 36 | 36 | 5 → 5 | 0·0 | 1.0000 |
| gemini-4-carbon-low | 33 | 28 | 5 → 7 | 0·5 | 0.0625 |
| gemini-helium-low | 35 | 34 | 7 → 8 | 0·1 | 1.0000 |
| claude-opus-5-5-low | 32 | 32 | 4 → 4 | 1·1 | 1.0000 |
| claude-sonnet-5-5-low | 29 | 30 | 8 → 6 | 2·1 | 1.0000 |

미해결 패치를 승인한 횟수는 59건에서 66건으로, 통과 패치를 거절한 횟수는 35건에서 41건으로 늘었다. 모델별로 같은 패치에서 정답과 오답이 바뀐 쌍에 정확 McNemar 검정을 적용했다. 다중 비교 보정 전에도 모든 p값이 0.05보다 컸다. 동일 저장소에서 나온 패치의 상관과 단일 시행의 변동이 남는다.

사후 분석으로 13개 설정의 다수결을 적용하면 미제공은 38/42, 스킬은 37/42였다. Astropy 7606과 scikit-learn 10908은 두 조건 모두 13개 설정이 전부 통과로 예측했지만 공개 기록은 미해결이었다. 이 두 건은 로컬 재실행 대상에 포함되지 않았다.

Codex CLI 9개와 Antigravity CLI 8개 설정에서 두 조건과 두 묶음으로 총 68개 응답을 요청했다. Gemini Orchestrator 두 설정은 8회 모두 160초 제한에 걸렸다. gpt-5.6-luna는 패치 ID 하나를 다르게 적었고 Gemini Hydrogen은 네 개를 누락했다. 계획에 따라 네 설정을 비교에서 제외했다. 사용량 제한으로 중단된 요청 한 건만 갱신 후 다시 실행했다. 모델명은 CLI에 요청한 설정이며 내부 라우팅과 학습 데이터 중복은 확인할 수 없다.

### 직접 다시 실행한 10건

Sphinx 6건, Seaborn 2건, Pylint 2건에서 원본과 공식 수정본, 제출 패치에 같은 테스트를 적용했다. 각 원본은 실패했고 공식 수정본은 통과했다.

| 검사 범위 | 테스트 ID 수 합계 | 공개 판정 일치 |
|---|---:|---:|
| 결함 재현 검사 | 12 | 9/10 |
| 결함 재현과 기존 회귀 검사 | 581 | 10/10 |

Sphinx 8035의 패치는 새 검사인 `test_private_members`를 통과했다. 기존 `test_private_field`를 실행하자 None을 순회해 TypeError가 발생했다. 회귀 검사를 추가하면 이 한 건의 판정이 바로잡혔다. 같은 공개 테스트를 다시 실행한 결과이므로 공개 판정의 재현성을 보여준다. 다른 도구보다 미지의 결함을 더 잘 탐지한다는 증거로 쓸 수는 없다.

## 2. 맥에 설치한 디자인 스킬 8개

사용자 설치 경로에서 확인한 14개 중 UI 과제에 맞는 8개를 선별했다. 설치본의 SKILL.md를 입력하고 저장소에는 원문 대신 해시를 남겼다. 인터뷰, 연구 계획, 노션 작업 스킬과 플러그인의 부속 자료 검색은 제외했다.

TodoMVC의 동일한 화면에 CSS를 한 번씩 생성했다. 영어와 독일어, 320·390·768·1440px, 글자 크기 100·150%를 조합했다. 가로 넘침, 긴 제목, 포커스, 선택 상태, 최소 24px 영역 등 12개 항목에서 대조군을 포함한 제출물 18개가 전부 192/192를 기록했다. 3,456개 판정은 서로 독립된 디자인 과제가 아니다.

**사후 검사**로 44×44 CSS px 이상을 요구했다. 화면마다 필터, 삭제, 완료 지우기, 행 선택, 전체 선택 다섯 그룹을 집계했다. 그룹의 모든 요소가 만족해야 한 점이다. 이 크기는 원래 과제의 필수 조건이 아니며 접근성 인증이나 미적 선호 점수가 아니다.

| 원문 | gpt-6.3-astra / 80 | gpt-6.2-sol / 80 |
|---|---:|---:|
| 미제공 | 32 | 16 |
| apple-design | 24 | 76 |
| impeccable | 32 | 16 |
| interface-design | 32 | 80 |
| t3-design | 32 | 16 |
| ui-ux-pro-max | 64 | 80 |
| ux-design | 32 | 16 |
| ux-design-system | 32 | 16 |
| ux-review | 24 | 16 |

UI UX Pro Max는 두 모델에서 모두 대조군보다 큰 조작 영역을 만들었다. 단일 화면을 한 번씩 생성한 결과이므로 실제 디자인 품질의 순위로 일반화하지 않는다.

## 3. 다국어 공개 구현 기록

[SWE-bench Multilingual 고정 데이터](https://huggingface.co/datasets/SWE-bench/SWE-bench_Multilingual/tree/846e647b9f33c0b51b739d005d13d85493c9af09)와 [공식 제출 자료](https://github.com/SWE-bench/experiments/tree/40f164d5b8f1d249bf95a6df8b74b577fd8e519d/evaluation/multilingual)를 이슈 ID로 연결했다. Vue, Tokio, Gin, Gson 등을 포함한 41개 저장소 300건이다. 14개 제출의 4,200개 조합 중 4,194개를 집계할 수 있었다. 이번에 모델을 직접 호출한 실험과 별개다.

MiniMax의 `mrdoob__three`는 이슈를 특정할 수 없어 제외했다. three.js 3건과 Tokio 1건이 매칭되지 않았다. Gemini 3.5 Flash는 로그 2건이 없었다. 패치 미생성은 미해결로 처리했다. 누락까지 실패로 센 열과 공통 이슈만 센 열을 함께 공개한다. 하네스 버전과 예산이 다르므로 모델 자체의 순위로 해석하지 않는다.

| 공개 제출 | 전체 / 300 | 공통 / 294 |
|---|---:|---:|
| claude-4-5-haiku | 194 | 189 |
| claude-4-5-opus | 212 | 208 |
| claude-4-5-sonnet | 201 | 196 |
| claude-4-6-opus | 216 | 211 |
| deepseek-3-2 | 177 | 171 |
| gemini-3-flash | 218 | 214 |
| gemini-3-pro | 206 | 202 |
| glm-5 | 209 | 205 |
| gpt-5-2-high | 200 | 196 |
| gpt-5-mini | 119 | 116 |
| kimi-k2-5 | 202 | 198 |
| minimax-2-5 | 203 | 202 |
| gpt-5-2-codex | 199 | 195 |
| gemini-3-5-flash | 201 | 199 |

## 재검증

[실험 계획](../benchmark/multi/protocol.md) · [모델별 판정](../benchmark/multi/reviews.json) · [CSS와 화면별 검사](../benchmark/multi/ui.json) · [회귀 검사](../benchmark/multi/extended.json) · [공개 데이터](../benchmark/multi/public.json)

저장소 루트에서 `npm run benchmark:multi`로 모델 호출 없이 결과를 검산한다. 실제 외부 코드를 재실행할 때는 비밀 정보가 없는 격리 환경을 권장한다. macOS, Python 3.13, uv, Git, Chrome을 사용했다. 구버전 프로젝트는 Python 3.9.6과 고정 의존성으로 검사했다.

```sh
cd benchmark/multi
uv run --no-project --with pyarrow --with py7zr python prepare.py
uv run --no-project --with pyarrow python public.py --fetch
uv run --no-project --with playwright==1.66.1 python design.py
uv venv --python 3.9 ../../.corpus/multi/testenv
uv pip install --python ../../.corpus/multi/testenv/bin/python -r requirements.txt
python3 reproduce.py
python3 reproduce.py --extended
```

새 모델 실행에는 인증과 사용량이 필요하다. 별도 사본에서 입력을 준비한 뒤 `python3 live.py --live`와 `python3 local.py --live`를 실행한다. 로컬 스킬 버전과 모델 접근 권한이 다르면 결과가 달라질 수 있다. 새 결과를 저장하려면 `python3 score.py --package`와 위의 design.py 명령에 `--package`를 사용한다.
