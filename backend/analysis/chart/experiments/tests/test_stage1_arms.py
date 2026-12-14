"""arm 피처가 d 이전(또는 계획서가 정한 같은 날) 자료만 쓰는지: d 뒤 자료를 바꿔도 d까지의 값이 같아야 한다."""

import numpy as np
import pandas as pd
import pandas.testing as pdt
from experiments.stage1 import arms

DAYS = pd.bdate_range("2019-01-01", periods=420)
CUTOFF = DAYS[300]


def panel(seed=0, codes=30):
    rng = np.random.default_rng(seed)
    frames = []
    for i in range(codes):
        close = 1000 * np.exp(np.cumsum(rng.normal(0, 0.02, len(DAYS))))
        frames.append(pd.DataFrame({"Date": DAYS, "Code": f"{i + 1:05d}0", "Close": close,
                                    "Volume": rng.integers(1_000, 100_000, len(DAYS)).astype(float)}))
    return pd.concat(frames, ignore_index=True)


def perturb(frame, after, columns, seed=1):
    """after 이후(포함) 행의 값을 무작위로 바꾼다."""
    rng = np.random.default_rng(seed)
    changed = frame.copy()
    mask = changed.Date >= after
    for column in columns:
        changed.loc[mask, column] *= rng.uniform(0.5, 2.0, mask.sum())
    return changed


def assert_same_until(a, b, last, columns):
    keys = ["Date", "Code"]
    left = a.loc[a.Date <= last].sort_values(keys).reset_index(drop=True)
    right = b.loc[b.Date <= last].sort_values(keys).reset_index(drop=True)
    assert len(left) and left[columns].notna().any().all()
    pdt.assert_frame_equal(left[keys + columns], right[keys + columns])


def test_rank_uses_only_the_same_day():
    frame = panel().assign(f=lambda f: f.Close.pct_change())
    ranked = frame.assign(f=arms.rank_by_date(frame, ["f"]))
    changed = perturb(frame, CUTOFF + pd.Timedelta(days=1), ["f"])
    assert_same_until(ranked, changed.assign(f=arms.rank_by_date(changed, ["f"])), CUTOFF, ["f"])
    day = ranked.loc[ranked.Date.eq(CUTOFF), "f"]
    assert day.between(0, 1).all() and day.max() == 1


def test_herding_disposition_uses_only_days_before():
    columns = ["psych_herding", "psych_disposition"]
    frame = panel()
    base = arms.herding_disposition(frame, {})
    # 기준일 당일 가격까지 바꿔도 그날 값은 같아야 한다(다음 거래일 행부터 쓴다)
    changed = arms.herding_disposition(perturb(frame, CUTOFF, ["Close", "Volume"]), {})
    assert_same_until(base, changed, CUTOFF, columns)
