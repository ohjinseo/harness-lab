"""Render the measured tables in the Korean study note from the saved evidence."""

from report import ARMS, FILE, REVIEW, exact, read, solved, verify


def tables(doc):
    sums, reviews, _ = verify(doc)
    out = [
        "## 구현 결과",
        "",
        "| 조건 | 제한 내 해결 | 시간 초과 | 중단 시점 통과 | 대조군 대비 개선·악화 | 양측 p값 | 완료 세션 토큰 합계 |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    names = ["원문 미제공", "Superpowers TDD", "Matt Pocock TDD", "Karpathy Guidelines"]
    for a, label in zip(ARMS, names, strict=True):
        s = sums[a]
        total = f"{s['tokens']:,}" if s["tokens"] else "집계 불가"
        p = "—" if a == "control" else f"{exact(s['win'], s['loss']):.3f}"
        out.append(
            f"| {label} | {s['success']}/{len(doc)} | {s['timeout']} | {s['unfinishedPass']} | {s['win']}·{s['loss']} | {p} | {total} |"
        )
    out += [
        "",
        "중단 시점 통과는 시간 초과 중 코드가 검사를 통과한 건수다. 제한 내 해결에 합산하지 않았다. p값은 같은 이슈에서 결과가 달랐던 쌍에 대한 양측 정확 McNemar 검정이다. 세 비교에 대한 다중 검정 보정 전 수치다. 캐시 입력을 포함한 입력과 출력 합계에는 시간 초과로 사용량이 반환되지 않은 세션이 빠져 있다. 이 합계만으로 비용을 비교할 수 없다.",
        "",
        "| 이슈 | 공개 해결 수 / 175 | 미제공 | Superpowers | Matt Pocock | Karpathy |",
        "|---|---:|---|---|---|---|",
    ]
    hist = read(FILE.parent / "history.json")
    for r in doc.values():

        def mark(m, r=r):
            if m["timeout"]:
                return (
                    "초과(통과)"
                    if solved(m["interrupted"], r["reference"])
                    else "초과(실패)"
                )
            return "통과" if solved(m["test"], r["reference"]) else "실패"

        out.append(
            "| "
            + r["id"]
            + " | "
            + str(hist[r["id"]][1])
            + " | "
            + " | ".join(mark(r["runs"][a]) for a in ARMS)
            + " |"
        )
    out += [
        "",
        "## 익명 패치 리뷰 결과",
        "",
        "| 조건 | 맞힌 패치 | 실패 패치 승인 | 통과 패치 거절 |",
        "|---|---:|---:|---:|",
    ]
    for a in REVIEW:
        s = reviews[a]
        label = "원문 미제공" if a == "control" else a
        out.append(
            f"| {label} | {s['correct']}/{s['correct'] + s['wrong']} | {s['failAccept']}/{s['failReject'] + s['failAccept']} | {s['passReject']}/{s['passReject'] + s['passAccept']} |"
        )
    done = sum(x["legacyRuns"] for x in sums.values())
    old_pass = sum(x["legacyOK"] for x in sums.values())
    miss = sum(x["hiddenMiss"] for x in sums.values())
    both = old_pass - miss
    recovered = sum(x["success"] for x in sums.values()) - both
    out += [
        "",
        "## 기존 테스트만 사용했을 때",
        "",
        f"제한 안에 제출한 패치 {done}개에 대해 같은 모듈을 두 번 검사했다. 기존 테스트만 실행했을 때 통과한 {old_pass}개 중 {miss}개({100 * miss / old_pass:.1f}%)는 공식 수정에 포함된 테스트로 교체하면 실패했다. 반대로 기존 검사에서 실패한 {done - old_pass}개 중 {recovered}개는 교체 후 통과했다.",
        "",
        "| 검사 결과 | 공식 수정 후 통과 | 공식 수정 후 실패 |",
        "|---|---:|---:|",
        f"| 기존 테스트 통과 | {both} | {miss} |",
        f"| 기존 테스트 실패 | {recovered} | {done - old_pass - recovered} |",
        "",
        "같은 이슈에 제출한 여러 패치가 포함된 기술 통계다. 실제 서비스에서 발생할 결함의 비율로 일반화할 수 없다. 변경된 요구사항을 반영하는 과정에서 테스트 자체의 기대값도 달라질 수 있다.",
    ]
    return "\n".join(out)


if __name__ == "__main__":
    print(tables(read(FILE)))
