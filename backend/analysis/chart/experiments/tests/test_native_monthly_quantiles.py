"""Rust 확장(#534)이 Python 계산과 같은 칸별 분위수를 내는지. 확장이 없으면 건너뛴다."""

import numpy as np
import pandas as pd
import pytest


def reference(window_start, window_end, return_day, cell, value, min_cell):
    """`e0_range.monthly_ranges` 안의 분위수 단계와 같은 계산(정수 날짜 버전)."""
    frame = pd.DataFrame({"return_day": return_day, "cell": cell, "value": value})
    rows = []
    for month, (start, end) in enumerate(zip(window_start, window_end)):
        past = frame.loc[(frame.return_day >= start) & (frame.return_day < end)].groupby("cell").value
        if not past.ngroups:
            continue
        q = past.quantile([0.1, 0.5, 0.9]).unstack().set_axis(["q10", "q50", "q90"], axis=1)
        q = q.assign(n=past.size()).loc[lambda t: t.n >= min_cell]
        rows.append(q.reset_index().assign(month=month))
    columns = ["month", "cell", "q10", "q50", "q90", "n"]
    return pd.concat(rows)[columns].reset_index(drop=True) if rows else pd.DataFrame(columns=columns)


def synthetic(seed=0, rows=20_000, months=24, cells=15):
    rng = np.random.default_rng(seed)
    starts = np.arange(months, dtype=np.int64) * 30
    # 같은 값이 많은 경우와 칸이 비는 달도 섞는다
    value = np.round(rng.normal(0, 0.05, rows), 3)
    return (starts - 360, starts, rng.integers(-400, months * 30, rows).astype(np.int64),
            rng.integers(0, cells, rows).astype(np.int64), value)


def test_reference_drops_small_cells():
    out = reference(*synthetic(), min_cell=200)
    assert (out.n >= 200).all() and out.q10.le(out.q50).all() and out.q50.le(out.q90).all()


@pytest.mark.parametrize("min_cell", [1, 200])
def test_native_matches_reference(min_cell):
    native = pytest.importorskip("takealook_native")
    data = synthetic()
    got = native.monthly_quantiles(*data, min_cell)
    expected = reference(*data, min_cell=min_cell)
    actual = pd.DataFrame(dict(zip(expected.columns, got)))
    pd.testing.assert_frame_equal(actual, expected, check_dtype=False, rtol=1e-12, atol=1e-12)


def test_native_matches_reference_with_nan():
    """표본 수는 NaN도 세고 분위수는 NaN을 뺀다(pandas size, quantile과 같게)."""
    native = pytest.importorskip("takealook_native")
    start, end, day, cell, value = synthetic(seed=1)
    value[::7] = np.nan
    value[cell == 3] = np.nan  # 한 칸은 전부 NaN
    got = native.monthly_quantiles(start, end, day, cell, value, 50)
    expected = reference(start, end, day, cell, value, min_cell=50)
    actual = pd.DataFrame(dict(zip(expected.columns, got)))
    pd.testing.assert_frame_equal(actual, expected, check_dtype=False, rtol=1e-12, atol=1e-12)


def test_native_rejects_length_mismatch():
    """행 배열 길이가 다르면 일부 행을 조용히 버리지 않고 거부한다."""
    native = pytest.importorskip("takealook_native")
    start, end, day, cell, value = synthetic()
    with pytest.raises(ValueError):
        native.monthly_quantiles(start, end, day, cell[:-1], value, 1)


def test_native_matches_reference_at_min_cell_boundaries():
    """199, 200, 201행 칸과 창 경계(시작일 포함, 달 첫날 제외), 결측 수익률이 섞인 경우(#534 진세 제안)."""
    native = pytest.importorskip("takealook_native")
    start, end = np.array([100], dtype=np.int64), np.array([200], dtype=np.int64)
    days, cells, values = [], [], []
    for cell, size in [(0, 199), (1, 200), (2, 201), (3, 199), (4, 199)]:
        days += list(np.linspace(101, 199, size).astype(np.int64))
        cells += [cell] * size
        values += [np.nan if i % 10 == 0 else i / 1000 for i in range(size)]
    days += [100, 200]  # 3번 칸에 시작일 관측(포함되어 200행), 4번 칸에 달 첫날 관측(빠져서 199행)
    cells += [3, 4]
    values += [np.nan, 0.5]
    data = (start, end, np.array(days, dtype=np.int64), np.array(cells, dtype=np.int64), np.array(values))
    got = native.monthly_quantiles(*data, 200)
    expected = reference(*data, min_cell=200)
    actual = pd.DataFrame(dict(zip(expected.columns, got)))
    pd.testing.assert_frame_equal(actual, expected, check_dtype=False, rtol=1e-12, atol=1e-12)
    assert actual.set_index("cell").n.to_dict() == {1: 200, 2: 201, 3: 200}


def frame_for_ranges(seed=2, rows=6_000):
    rng = np.random.default_rng(seed)
    date = pd.Timestamp("2019-01-02") + pd.to_timedelta(rng.integers(0, 5 * 365, rows), unit="D")
    frame = pd.DataFrame({
        "Date": date, "return_date": date + pd.Timedelta(days=28),
        "grade": rng.choice(["down", "neutral", "up"], rows), "vol_q": rng.integers(1, 6, rows),
        "forward_return": np.round(rng.normal(0, 0.05, rows), 3)})
    frame.loc[::13, "forward_return"] = np.nan
    frame.loc[::17, "return_date"] = pd.NaT
    return frame


def test_monthly_ranges_same_with_and_without_native(monkeypatch):
    """확장이 있으면 Rust, 없으면 pandas를 쓰고 두 경로의 결과 행과 분위수가 같다."""
    pytest.importorskip("takealook_native")
    from experiments import e0_range

    frame = frame_for_ranges()
    with_native = e0_range.monthly_ranges(frame, min_cell=30, lookback_months=12)
    monkeypatch.setattr(e0_range, "takealook_native", None)
    without = e0_range.monthly_ranges(frame, min_cell=30, lookback_months=12)
    assert len(with_native) > 1000
    pd.testing.assert_frame_equal(with_native, without, rtol=1e-12, atol=1e-12)
