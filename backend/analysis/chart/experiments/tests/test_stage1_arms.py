"""arm 피처가 d 이전(또는 계획서가 정한 같은 날) 자료만 쓰는지: d 뒤 자료를 바꿔도 d까지의 값이 같아야 한다."""

import json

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


def kospi(root, seed=2):
    rng = np.random.default_rng(seed)
    (root / "benchmarks").mkdir(exist_ok=True)
    frame = pd.DataFrame({"Date": DAYS, "Close": 2000 * np.exp(np.cumsum(rng.normal(0, 0.01, len(DAYS))))})
    frame.to_parquet(root / "benchmarks/KOSPI.parquet")
    return frame


def test_market_vol_uses_only_days_up_to_d(tmp_path):
    columns = ["mkt_fear_greed_x_vol", "mkt_vol20_x_vol", "mkt_breadth_x_vol"]
    frame, index = panel(), kospi(tmp_path)
    base = arms.market_vol(frame, {"dataset_root": tmp_path})
    after = CUTOFF + pd.Timedelta(days=1)
    perturb(index, after, ["Close"]).to_parquet(tmp_path / "benchmarks/KOSPI.parquet")
    changed = arms.market_vol(perturb(frame, after, ["Close", "Volume"]), {"dataset_root": tmp_path})
    assert_same_until(base, changed, CUTOFF, columns)


def test_causal_z_ignores_the_current_value_in_its_baseline():
    series = pd.Series(np.arange(300, dtype=float))
    z = arms.causal_z(series)
    spiked = series.copy()
    spiked.iloc[200] = 1e6
    assert arms.causal_z(spiked).iloc[:200].equals(z.iloc[:200]) and arms.causal_z(spiked).iloc[200] > 1000


def freesis(root, credit):
    (root / "freesis").mkdir(exist_ok=True)
    rows = [{"TMPV1": d.strftime("%Y%m%d"), "TMPV3": float(v)} for d, v in zip(DAYS, credit)]
    (root / "freesis/STATSCU0100000070BO_2019.json").write_text(json.dumps({"ds1": rows[::-1]}))
    return root / "freesis"


def test_credit_uses_values_two_trading_days_before(tmp_path):
    rng = np.random.default_rng(3)
    credit = 1e7 * np.exp(np.cumsum(rng.normal(0, 0.01, len(DAYS))))
    frame = panel()
    base = arms.credit_vol(frame, {"freesis": freesis(tmp_path, credit)})
    spiked = credit.copy()
    spiked[DAYS.get_loc(CUTOFF) - 1:] *= 3  # d-1부터 바꿔도 d까지 값은 그대로(2거래일 시차)
    changed = arms.credit_vol(perturb(frame, CUTOFF + pd.Timedelta(days=1), ["Close"]),
                              {"freesis": freesis(tmp_path, spiked)})
    assert_same_until(base, changed, CUTOFF, ["credit_x_vol"])
    next_day = DAYS[DAYS.get_loc(CUTOFF) + 1]  # d+1은 d-1 값을 쓰므로 달라져야 한다
    assert not np.allclose(changed.loc[changed.Date.eq(next_day), "credit_x_vol"],
                           base.loc[base.Date.eq(next_day), "credit_x_vol"])
