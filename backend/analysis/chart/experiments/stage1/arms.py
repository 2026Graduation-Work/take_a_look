"""1단계 arm 정의(docs/research/model-improvement-plan.md 6절, psych-candidates/stage2-plan.md 실험 목록).

arm마다 기준선과 다른 점 하나만 둔다.
- transform="rank": 모든 피처를 같은 날 종목 안 백분위 순위로(동점 평균, 결측 그대로)
- target="decile" | "zscore": 같은 날 미래 수익률 십분위(lambdarank) 또는 z-score(회귀)
- extra=함수(panel, context) -> [Date, Code, 더할 피처]: 기준(A)에 피처를 더한다. 값은 d까지의 자료만 쓴다
"""


import json
from pathlib import Path

import numpy as np
import pandas as pd
from experiments.features.psychology.market_psychology import build_psychology_features

CREDIT_LAG = 2  # 금투협 통계는 하루 이틀 뒤 공개된다. 2거래일 전 값만 쓴다(kofia_screen.py와 같음)
Z_WINDOW, Z_MIN = 250, 120  # 직전 250거래일(t-1까지). 최소 120일은 1차 선별(screen.py, kofia_screen.py)과 같다


def _keys(panel):
    return ["Code", "SegmentId"] if "SegmentId" in panel else ["Code"]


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


def causal_z(series, window=Z_WINDOW, min_periods=Z_MIN):
    """t의 값을 t-1까지 직전 window개 값의 평균과 표준편차로 표준화한다."""
    past = series.rolling(window, min_periods=min_periods)
    return (series - past.mean().shift(1)) / past.std().shift(1)


def vol60_percentile(panel):
    """같은 날 종목 안 60거래일 일간 로그수익률 표준편차의 백분위."""
    frame = panel.sort_values(["Code", "Date"], kind="stable")
    keys = [frame[k] for k in _keys(frame)]
    log_return = np.log(frame.Close / frame.groupby(keys).Close.shift(1))
    vol = log_return.groupby(keys).transform(lambda s: s.rolling(60, min_periods=60).std())
    frame = frame[["Date", "Code"]].assign(vol60=vol.to_numpy())
    return frame.assign(vol_pct=frame.groupby("Date").vol60.rank(pct=True)).drop(columns="vol60")


def market_vol(panel, context):
    """④ z(KOSPI 공포·탐욕 20일), z(KOSPI 20일 실현 변동성), z(확산) 각각 × 같은 날 60일 변동성 백분위."""
    kospi = pd.read_parquet(context["dataset_root"] / "benchmarks/KOSPI.parquet")
    close = kospi.assign(Date=pd.to_datetime(kospi.Date).dt.normalize()).set_index("Date").Close.sort_index()
    log_return = np.log(close / close.shift(1))
    breadth = _psychology(panel).groupby("Date").psych_fear_greed.mean()  # 같은 날(계산일) 종목 공포·탐욕 평균
    market = pd.DataFrame({
        "fear_greed": np.tanh(log_return.rolling(20).sum() / (log_return.rolling(20).std() * np.sqrt(20))),
        "vol20": log_return.rolling(20).std() * np.sqrt(252),
        "breadth": breadth.reindex(close.index),
    }).apply(causal_z)
    rows = vol60_percentile(panel)
    z, pct = market.reindex(rows.Date).to_numpy(), rows.vol_pct.to_numpy()
    return rows[["Date", "Code"]].assign(mkt_fear_greed_x_vol=z[:, 0] * pct, mkt_vol20_x_vol=z[:, 1] * pct,
                                         mkt_breadth_x_vol=z[:, 2] * pct)


def credit_series(folder):
    """FreeSIS 원본(STATSCU0100000070BO_<연도>.json)의 유가증권 신용융자(TMPV3)."""
    paths = sorted(Path(folder).glob("STATSCU0100000070BO_*.json"))
    if not paths:
        raise FileNotFoundError(f"FreeSIS 신용융자 원본이 없습니다: {folder}")
    rows = [row for path in paths for row in json.loads(path.read_text())["ds1"]]
    frame = pd.DataFrame({"Date": pd.to_datetime([r["TMPV1"] for r in rows], format="%Y%m%d"),
                          "credit": [float(r["TMPV3"]) for r in rows]})
    if frame.Date.duplicated().any():
        raise ValueError("FreeSIS 신용융자 날짜가 중복됩니다")
    return frame.set_index("Date").credit.sort_index()


def credit_vol(panel, context):
    """⑥ z(유가증권 신용융자 20일 변화율)의 2거래일 전 값 × 같은 날 60일 변동성 백분위."""
    if context.get("freesis") is None:
        raise ValueError("⑥에는 --freesis(FreeSIS 원본 폴더)가 필요합니다")
    z = causal_z(credit_series(context["freesis"]).pct_change(20, fill_method=None)).shift(CREDIT_LAG)
    rows = vol60_percentile(panel)
    days = pd.DatetimeIndex(sorted(rows.Date.unique()))
    lagged = z.reindex(z.index.union(days)).ffill().reindex(days)  # 그날까지 공개된 가장 최근 값
    return rows[["Date", "Code"]].assign(credit_x_vol=rows.Date.map(lagged).to_numpy() * rows.vol_pct.to_numpy())


def rank_by_date(frame, features):
    """① 같은 날 종목 안 백분위 순위(동점 평균, 결측 그대로). 그날 값만 쓴다."""
    return frame.groupby("Date")[features].rank(pct=True, method="average")


ARMS = {
    "0_baseline": {},
    "1_rank": {"transform": "rank"},
    "2_lambdarank": {"target": "decile"},
    "2p_zscore": {"target": "zscore"},
    "3_herding_disposition": {"extra": herding_disposition},
    "4_market_vol": {"extra": market_vol},
    "6_credit_vol": {"extra": credit_vol},
}
ORDER = list(ARMS)
