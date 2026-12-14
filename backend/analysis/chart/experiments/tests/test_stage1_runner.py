import numpy as np
import pandas as pd
import pytest
from experiments.stage1 import next_arm


def _rows():
    dates = pd.to_datetime(["2020-01-02"] * 12 + ["2020-01-03"] * 12)
    return pd.DataFrame({"Date": dates, "Code": [f"{i:06d}" for i in range(12)] * 2,
                         "forward_return": np.r_[np.linspace(-0.1, 0.1, 12), np.linspace(0.2, -0.2, 12)]})


def test_decile_target_is_0_to_9_within_each_day():
    rows = _rows()
    decile = next_arm.return_target(rows, "decile")
    assert decile.groupby(rows.Date).agg(["min", "max"]).to_numpy().tolist() == [[0, 9], [0, 9]]
    assert decile.iloc[11] == 9 and decile.iloc[12] == 9  # 같은 날 수익률이 가장 큰 행


def test_zscore_target_is_centered_within_each_day():
    rows = _rows()
    z = next_arm.return_target(rows, "zscore")
    assert np.allclose(z.groupby(rows.Date).mean(), 0) and np.allclose(z.groupby(rows.Date).std(), 1)


def test_return_rows_end_inside_label_observation_window():
    train = pd.DataFrame({"Date": pd.to_datetime(["2020-12-01", "2020-12-28"]), "Code": ["000010", "000010"],
                          "Y_Label": [2, 0], "f": [1.0, 2.0]})
    returns = train[["Date", "Code"]].assign(forward_return=[0.1, 0.2],
                                             return_date=pd.to_datetime(["2020-12-08", "2021-01-05"]))
    rows, _ = next_arm.train_rows(train, returns, "decile", "2020-12-31")
    assert rows.Date.tolist() == [pd.Timestamp("2020-12-01")]
    rows, y = next_arm.train_rows(train, returns, "class", "2020-12-31")
    assert len(rows) == 2 and y.tolist() == [2, 0]


def test_runner_picks_first_unfinished_arm_and_resumes(tmp_path, monkeypatch):
    ran = []
    monkeypatch.setattr(next_arm, "ORDER", ["a", "b"])
    monkeypatch.setattr(next_arm, "run_arm", lambda name, args: ran.append(name) or (args.out / name).mkdir()
                        or (args.out / name / "metrics.json").write_text("{}"))
    args = ["--config", "x_h{H}.yaml", "--out", str(tmp_path)]
    next_arm.main(args)
    next_arm.main(args)
    next_arm.main(args)
    assert ran == ["a", "b"]


def test_config_template_needs_horizon_placeholder(tmp_path):
    with pytest.raises(SystemExit):
        next_arm.main(["--config", "x.yaml", "--out", str(tmp_path)])


def test_lambdarank_groups_follow_sorted_dates():
    rows = _rows().sample(frac=1, random_state=0)
    train, y = next_arm.train_rows(rows.drop(columns="forward_return").assign(Y_Label=1, f=1.0),
                                   rows.assign(return_date=rows.Date), "decile", "2020-01-31")
    assert train.Date.is_monotonic_increasing and y.groupby(train.Date).max().tolist() == [9, 9]
    params = next_arm.lgb_params({"model": {"params": {"class_weight": "balanced", "n_estimators": 5}}},
                                 "decile", 42, 2)
    assert params["objective"] == "lambdarank" and "num_class" not in params and "class_weight" not in params


def test_zscore_regression_params():
    params = next_arm.lgb_params({"model": {"params": {"class_weight": "balanced"}}}, "zscore", 43, 16)
    assert (params["objective"], params["random_state"], params["n_jobs"]) == ("regression", 43, 16)
    assert "num_class" not in params and "class_weight" not in params
