"""1단계 arm 정의(docs/research/model-improvement-plan.md 6절, psych-candidates/stage2-plan.md 실험 목록).

arm마다 기준선과 다른 점 하나만 둔다.
- transform="rank": 모든 피처를 같은 날 종목 안 백분위 순위로(동점 평균, 결측 그대로)
- target="decile" | "zscore": 같은 날 미래 수익률 십분위(lambdarank) 또는 z-score(회귀)
- extra=함수(panel, context) -> [Date, Code, 더할 피처]: 기준(A)에 피처를 더한다. 값은 d까지의 자료만 쓴다
"""


from experiments.features.psychology.market_psychology import build_psychology_features


def _psychology(panel):
    """A/B 당시 market_psychology.py. Date는 계산일, AvailableDate는 다음 거래일."""
    columns = ["Date", "Code", "Close", "Volume", *(["SegmentId"] if "SegmentId" in panel else [])]
    features, _ = build_psychology_features(panel[columns])
    return features


def herding_disposition(panel, context):
    """③ psych_herding(20일), psych_disposition(60일). 계산일 다음 거래일 행부터 쓴다."""
    features = _psychology(panel)
    return (features.drop(columns="Date").rename(columns={"AvailableDate": "Date"})
            [["Date", "Code", "psych_herding", "psych_disposition"]])


def rank_by_date(frame, features):
    """① 같은 날 종목 안 백분위 순위(동점 평균, 결측 그대로). 그날 값만 쓴다."""
    return frame.groupby("Date")[features].rank(pct=True, method="average")


ARMS = {
    "0_baseline": {},
    "1_rank": {"transform": "rank"},
    "2_lambdarank": {"target": "decile"},
    "2p_zscore": {"target": "zscore"},
    "3_herding_disposition": {"extra": herding_disposition},
}
ORDER = list(ARMS)
