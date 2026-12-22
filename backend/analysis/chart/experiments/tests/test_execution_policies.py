"""Hand-computed execution scenarios. Each row is one rule in backtest/EXECUTION_SPEC.md.

Signal day 0 closes at 100 with Sigma 0.1, so every position entered on day 1 has
profit line 110 (up 1.0), soft stop 90 (down 1.0) and hard stop 85 (hard 1.5).
Cash 3000 with top_n 1 and a 3-session horizon gives each signal a 1000 slot:
9 shares at open 101.
"""
import pandas as pd
import pytest
from backtest_harness import DAYS, bars, check_ledger, config, signals
from experiments.backtest.local_execution import save_execution, simulate

SIGNAL = (100, 100, 100, 100)
FLAT = (101, 101, 101, 101)
HALT = {"O": 101, "H": 101, "L": 101, "C": 101, "halt": 1}

SCENARIOS = {
    # name: (path from day 0, backtest overrides, [(entry, exit, exit price, reason, sessions)])
    "expiry_sells_at_close_of_last_session": (
        [SIGNAL, FLAT, FLAT, FLAT, FLAT], {}, [(1, 3, 101, "holding_expiry", 3)]),
    "high_exactly_at_the_profit_line_takes_profit": (
        [SIGNAL, (100, 110, 100, 100), FLAT, FLAT], {}, [(1, 1, 110, "intraday_profit", 1)]),
    "high_just_below_the_profit_line_does_not": (
        [SIGNAL, (100, 109.99, 100, 100), FLAT, FLAT, FLAT], {}, [(1, 3, 101, "holding_expiry", 3)]),
    "intraday_profit_fills_at_line": (
        [SIGNAL, FLAT, (101, 112, 100, 105), FLAT], {}, [(1, 2, 110, "intraday_profit", 2)]),
    "dual_touch_takes_the_stop": (
        [SIGNAL, FLAT, (101, 112, 80, 100), FLAT], {}, [(1, 2, 85, "intraday_stop", 2)]),
    "close_below_soft_stop_sells_next_open": (
        [SIGNAL, FLAT, (101, 101, 89, 89), (95, 96, 94, 95), FLAT], {},
        [(1, 3, 95, "close_stop_next_open", 2)]),
    "gap_below_hard_stop_sells_at_open": (
        [SIGNAL, FLAT, (80, 81, 79, 80), FLAT], {}, [(1, 2, 80, "stop_gap", 1)]),
    "gap_above_profit_sells_at_open": (
        [SIGNAL, FLAT, (115, 116, 114, 115), FLAT], {}, [(1, 2, 115, "profit_gap", 1)]),
    "halted_session_does_not_count": (
        [SIGNAL, FLAT, HALT, FLAT, FLAT, FLAT], {}, [(1, 4, 101, "holding_expiry", 3)]),
    "expiry_wins_over_soft_stop_on_last_session": (
        [SIGNAL, FLAT, FLAT, (101, 101, 89, 89), FLAT], {}, [(1, 3, 89, "holding_expiry", 3)]),
    "period_end_liquidates_at_final_close": (
        [SIGNAL, FLAT, FLAT], {"max_holding_days": 10}, [(1, 2, 101, "period_end", 2)]),
    "open_beyond_profit_line_skips_entry": (
        [SIGNAL, (111, 112, 110, 111), FLAT], {}, []),
    "upper_limit_open_is_not_filled": (
        [SIGNAL, (130, 130, 130, 130), FLAT], {"up_mult": None}, []),
    "locked_lower_limit_defers_the_stop_to_next_open": (
        [SIGNAL, FLAT, (70.7, 70.7, 70.7, 70.7), (72, 75, 70, 74), FLAT], {},
        [(1, 3, 72, "limit_down_locked", 2)]),
    "open_at_lower_limit_defers_the_opening_sell_even_if_it_unlocks": (
        [SIGNAL, FLAT, (70.7, 71.5, 70.7, 70.7), FLAT], {}, [(1, 3, 101, "limit_down_locked", 2)]),
    "unlocked_lower_limit_day_still_sells": (
        [SIGNAL, FLAT, (75, 76, 70.7, 70.7), FLAT], {}, [(1, 2, 75, "stop_gap", 1)]),
}


def run(path, entry_days=((1, "000001"),), **backtest):
    prices = bars(path)
    cfg = config(**backtest)
    result = simulate(cfg, signals(prices, entry_days), prices)
    check_ledger(result, cfg, prices)
    return result


def as_rows(trades):
    return [(DAYS.get_loc(t.entry_date), DAYS.get_loc(t.exit_date), round(t.exit_price, 9), t.exit_reason,
             t.holding_sessions) for t in trades.itertuples()]


@pytest.mark.parametrize("name", SCENARIOS)
def test_execution_scenario(name):
    path, backtest, expected = SCENARIOS[name]
    assert as_rows(run(path, **backtest).trades) == expected


def test_forced_exit_then_same_open_reentry_uses_new_signal_anchor():
    # Day 3 sells the soft stop at the open and re-enters on day 2's signal: anchor 89,
    # profit line 97.9. Day 4 opens at 101, above that line, so it sells at the open.
    path = [SIGNAL, FLAT, (101, 101, 89, 89), (95, 96, 94, 95), FLAT, FLAT]
    result = run(path, ((1, "000001"), (3, "000001")))
    assert as_rows(result.trades) == [
        (1, 3, 95, "close_stop_next_open", 2), (3, 4, 101, "profit_gap", 1)]


def test_fees_charge_both_sides_and_size_includes_entry_fee():
    result = run([SIGNAL, FLAT, FLAT, FLAT, FLAT], fee=0.01)
    assert result.trades.quantity.tolist() == [9]
    assert result.value().iloc[-1] == pytest.approx(3000 - 9 * 101 * 1.01 + 9 * 101 * 0.99)


def test_slippage_worsens_both_fills_and_sizes_on_the_slipped_price():
    result = run([SIGNAL, FLAT, FLAT, FLAT, FLAT], slippage_bps=10)
    buy, sell = 101 * 1.001, 101 * 0.999
    assert result.trades.quantity.tolist() == [9]
    assert result.trades.entry_price.iloc[0] == pytest.approx(buy)
    assert result.trades.exit_price.iloc[0] == pytest.approx(sell)
    assert result.value().iloc[-1] == pytest.approx(3000 - 9 * buy + 9 * sell)


@pytest.mark.parametrize("final_bar", [(70.7, 70.7, 70.7, 70.7), (70.7, 75.0, 70.7, 74.0)])
def test_sale_blocked_at_the_final_open_leaves_the_position_open(final_bar):
    result = run([SIGNAL, FLAT, final_bar], max_holding_days=10)
    assert result.events.side.tolist() == ["buy"]
    assert result.trades.empty
    position, = result.open_positions
    assert position["code"] == "000001"
    assert position["pending"] == "limit_down_locked"
    assert position["valuation_price"] == final_bar[3]
    assert result.value().iloc[-1] == pytest.approx(3000 - 2 * 101 + 2 * final_bar[3])


def test_order_is_capped_at_share_of_prior_average_traded_value():
    # 1% of the prior average traded value 50,000 is 500 won: 4 shares at 101.
    path = [{"O": 100, "H": 100, "L": 100, "C": 100, "amount": 50_000}] + [
        {"O": 101, "H": 101, "L": 101, "C": 101, "amount": 50_000}] * 3
    result = run(path, max_participation=0.01)
    assert result.trades.quantity.tolist() == [4]
    assert result.exclusions == [{"date": "2024-01-03", "code": "000001", "reason": "liquidity_capped"}]


def test_every_signal_gets_an_equal_slot_of_equity_while_earlier_ones_are_held():
    # Signals on days 1-3 overlap within the 3-session horizon. Each gets equity / (1 × 3),
    # so the third buy is as large as the first instead of whatever cash is left.
    path = [SIGNAL, FLAT, FLAT, FLAT, FLAT, FLAT, FLAT]
    prices = pd.concat([bars(path, code) for code in ("000001", "000002", "000003")])
    cfg = config()
    entries = signals(prices, [(1, "000001"), (2, "000002"), (3, "000003")])
    result = simulate(cfg, entries, prices)
    check_ledger(result, cfg, prices)
    buys = result.events.loc[result.events.side.eq("buy")]
    assert buys.quantity.tolist() == [9, 9, 9]


def test_opening_decision_does_not_depend_on_the_rest_of_the_day():
    # Same open (at the lower limit) and low; only the day's high differs. Nothing may sell at 09:00.
    for high in (70.7, 71.5):
        result = run([SIGNAL, FLAT, (70.7, high, 70.7, 70.7), FLAT])
        opening = result.events.loc[pd.to_datetime(result.events.date).eq(DAYS[2] + pd.Timedelta(hours=9))]
        assert opening.empty


def test_a_sale_deferred_at_the_open_waits_for_the_next_open():
    # Day 2 opens at the lower limit (gap stop blocked). It later trades above the profit line,
    # but the deferred sale is not re-judged intraday: it sells at day 3's open.
    path = [SIGNAL, FLAT, (70.7, 111, 70.7, 100), (98, 99, 97, 98), FLAT]
    assert as_rows(run(path).trades) == [(1, 3, 98, "limit_down_locked", 2)]


def test_cap_uses_prior_traded_value_not_the_same_day():
    # Prior value 4,000 × 2.5% = 100 won: 1 share at 100, although today's value is 400,000.
    path = [{"O": 100, "H": 100, "L": 100, "C": 100, "amount": 4_000},
            {"O": 100, "H": 100, "L": 100, "C": 100, "amount": 400_000}, FLAT]
    result = run(path, max_participation=0.025)
    assert result.trades.quantity.tolist() == [1]


def test_unknown_traded_value_blocks_entry_when_the_cap_is_on():
    path = [{"O": 100, "H": 100, "L": 100, "C": 100, "amount": float("nan")}] + [
        {"O": 101, "H": 101, "L": 101, "C": 101, "amount": float("nan")}] * 3
    result = run(path, max_participation=0.025)
    assert result.events.empty
    assert result.exclusions[0]["reason"] == "liquidity_unknown"


def test_turnover_is_half_traded_notional_over_mean_equity_annualized():
    result = run([SIGNAL, FLAT, FLAT, FLAT, FLAT])
    assert result.turnover() == pytest.approx((9 * 101 * 2 / 2) / 3000 * 252 / 5)


@pytest.mark.parametrize("cash", [100, 2.3283064365386963e-10])
def test_unaffordable_order_is_skipped(cash):
    result = run([SIGNAL, FLAT, FLAT], initial_cash=cash)
    assert result.events.empty
    assert result.value().iloc[-1] == pytest.approx(cash)
    assert result.exclusions[0]["reason"] == "insufficient_cash"


def delisted_inputs(tmp_path, delisting_day):
    prices = bars([SIGNAL, FLAT, FLAT, FLAT])
    prices = prices.loc[prices.Date.ne(DAYS[3])]
    pd.DataFrame({"Code": ["000001"], "DelistingDate": [delisting_day]}).to_csv(
        tmp_path / "ticker_metadata.csv", index=False)
    cfg = config(fee=0.01)
    cfg["dataset"] = {"root": str(tmp_path)}
    entries = signals(bars([SIGNAL, FLAT, FLAT, FLAT]), [(1, "000001")])
    return cfg, entries, prices


def test_confirmed_delisting_writes_off_without_cash_or_fake_sale(tmp_path):
    cfg, entries, prices = delisted_inputs(tmp_path, DAYS[3])
    result = simulate(cfg, entries, prices)
    check_ledger(result, cfg, prices)
    cost = 9 * 101 * 1.01
    assert result.value().tolist() == pytest.approx([3000, 3000 - cost + 909, 3000 - cost + 909, 3000 - cost])
    assert result.events.side.tolist() == ["buy", "writeoff"]
    trade = result.trades.iloc[0]
    assert trade.exit_reason == "delisting_zero_recovery"
    assert trade.exit_price == 0
    assert trade.pnl == pytest.approx(-cost)
    assert trade["return"] == pytest.approx(-1.0)  # Every won spent, entry fee included.
    (tmp_path / "output").mkdir()
    save_execution(result, tmp_path / "output")
    assert pd.read_csv(tmp_path / "output/trades.csv").iloc[0].pnl == pytest.approx(-cost)


def test_ordinary_missing_price_is_still_an_error():
    prices = bars([SIGNAL, FLAT, FLAT])
    entries = signals(bars([SIGNAL, FLAT, FLAT, FLAT]), [(1, "000001")])
    with pytest.raises(ValueError, match="lost valuation"):
        simulate(config(), entries, prices)


def test_confirmed_delisting_is_not_applied_before_its_date(tmp_path):
    cfg, entries, prices = delisted_inputs(tmp_path, DAYS[3] + pd.Timedelta(days=1))
    with pytest.raises(ValueError, match="lost valuation"):
        simulate(cfg, entries, prices)


def test_signal_whose_label_window_reaches_a_segment_end_is_not_traded():
    # Training labels are computed per segment, so signal day 0 has no label when its 2-session
    # window reaches the break on day 2. The backtest trades only the samples the model was judged on.
    prices = bars([SIGNAL, FLAT, FLAT], code="000700")
    prices["SegmentId"] = ["first", "first", "second"]
    entries = signals(prices, [(1, "000700")])
    result = simulate(config(max_holding_days=2), entries, prices)
    assert result.events.empty
    assert result.exclusions == [{"date": "2024-01-03", "code": "000700",
                                  "reason": "label_window_crosses_segment"}]
    # A one-session window ends inside the first segment, so the same signal trades and exits in time.
    result = simulate(config(max_holding_days=1), entries, prices)
    assert result.events.side.tolist() == ["buy", "sell"]
    assert result.events.iloc[-1].date.normalize() == prices.Date.iloc[1]


def test_signal_before_a_long_halt_into_a_segment_end_is_not_traded():
    # Five halted sessions exhaust the 2.5 × H search window, so day 0 has no label in either
    # basis; the break after the halt still ends the segment, so the entry is skipped.
    prices = bars([SIGNAL, FLAT, *[HALT] * 5, FLAT], code="005420")
    prices["SegmentId"] = ["first"] * 7 + ["second"]
    entries = signals(prices, [(1, "005420")])
    result = simulate(config(max_holding_days=2), entries, prices)
    assert result.events.empty
    assert [row["reason"] for row in result.exclusions] == ["label_window_crosses_segment"]


def test_held_position_that_still_crosses_a_segment_blocks_the_report(tmp_path, monkeypatch):
    import json
    from types import SimpleNamespace

    from experiments import run_backtest
    from experiments.backtest.local_execution import PositionCrossesTrainingSegment

    # The label window (days 1-2) ends inside the first segment, but the stop is locked at the
    # lower limit on day 2, so the sale is deferred and the position meets the break on day 3.
    cfg = config(max_holding_days=2)
    prices = bars([SIGNAL, FLAT, (70.7, 70.7, 70.7, 70.7), FLAT], code="000700")
    prices["SegmentId"] = ["first", "first", "first", "second"]
    entries = signals(prices, [(1, "000700")])
    predictions = prices[["Date", "Code"]].copy()
    monkeypatch.setattr(run_backtest, "SwingStrategy", lambda config: SimpleNamespace(
        generate_signals=lambda *_: entries))
    with pytest.raises(PositionCrossesTrainingSegment, match="000700 2024-01-05: held position"):
        run_backtest._run_local_period(cfg, predictions, prices, tmp_path)
    error = json.loads((tmp_path / "execution_error.json").read_text())
    assert (error["entry_segment"], error["new_segment"]) == ("first", "second")
    assert error["reason"] == "held_position_crosses_training_segment"
    assert not (tmp_path / "backtest_metrics.json").exists()
    assert not (tmp_path / "trades.csv").exists()


def test_lagged_signal_uses_its_own_price_basis():
    from experiments.train_src.swing_strategy import SwingStrategy

    prices = bars([SIGNAL, FLAT, FLAT])
    prediction = prices[["Date", "Code"]].assign(Prob=[.95, .1, .1])
    prices["SegmentId"] = ["old", "new", "new"]
    strategy = SwingStrategy(config())
    assert not strategy.generate_signals(prediction, prices).iloc[1, 0]
    prices["SegmentId"] = "old"
    assert strategy.generate_signals(prediction, prices).iloc[1, 0]
