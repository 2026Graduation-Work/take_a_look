"""1단계 arm 러너. 같은 명령을 다시 실행하면 끝나지 않은 arm 하나만 이어서 돌린다.

arm 정의와 판정 기준은 docs/research/model-improvement-plan.md(정본)와 psych-candidates/stage2-plan.md다.
fold마다 예측을 파일로 남기므로 중간에 끊겨도 같은 명령으로 끝난 fold를 건너뛰고 이어 간다.
결과는 <out>/<arm>/metrics.json(계획서 1~4절 지표)과 h5_oos.parquet, h20_oos.parquet이다.

    python -m experiments.stage1.next_arm --config 'experiments/configs/stage1_h{H}.yaml' --out <dir>
    python -m experiments.stage1.next_arm ... --status
"""

import argparse
import gc
import json
from functools import partial
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from experiments.e0_range import add_cells, grade_table, monthly_ranges, summarize, trailing_risk
from experiments.e0_safety import brier as brier_score
from experiments.e0_safety import (
    by_year,
    calibration_curve,
    expected_calibration_error,
    investable,
    isotonic_from_prior_years,
    top_excess,
)
from experiments.evaluation.metrics import (
    calculate_classification_metrics,
    compare_daily_ic,
    daily_rank_ic,
    summarize_daily_ic,
)
from experiments.experiment_utils import (
    find_processed_dir,
    label_params_from_config,
    load_universe_intervals,
    resolve_splits,
    resolve_tickers,
)
from experiments.export_oos import outcomes
from experiments.stage1.arms import ARMS, ORDER, rank_by_date
from experiments.train import _training_windows
from experiments.train_src.loaders import load_parquet_data
from shared.io import atomic_json, atomic_parquet
from sklearn.utils.class_weight import compute_sample_weight

HORIZONS = (5, 20)
PRICE_COLUMNS = ["Date", "Code", "Name", "High", "Close", "Volume", "Sigma", "Trading_Halt", "SegmentId", "SampleEligible"]


def load_config(template, horizon):
    from experiments.config import load_experiment_config
    from experiments.features.local_panel import prepare_local_panel

    config = load_experiment_config(template.format(H=horizon))
    if config["labels"]["horizon"] != horizon:
        raise ValueError(f"Config horizon differs from H{horizon}")
    prepare_local_panel(config)
    return config


def read_panel(processed_dir, labels, intervals):
    """종목 파일 전체(적격 여부와 무관)의 가격과, OOS 파일과 같은 정의의 라벨과 수익률."""
    prices, results = [], []
    for path in sorted(Path(processed_dir).glob("*.parquet")):
        if path.stem == "sample_keys":
            continue
        frame = pd.read_parquet(path)
        frame = frame[[c for c in PRICE_COLUMNS if c in frame]]
        if not frame.Code.eq(path.stem).all():
            raise ValueError(f"Price file/code mismatch: {path.name}")
        prices.append(frame)
        results.append(outcomes(frame, labels, universe_intervals=intervals).assign(Code=path.stem)
                       [["Date", "Code", "Y_Label", "return_date", "forward_return"]])
    return pd.concat(prices, ignore_index=True), pd.concat(results, ignore_index=True)


def lgb_params(config, target, seed, threads):
    """LGBMWrapper.fit과 같은 기본값. 목적 함수만 arm에 따라 바꾼다."""
    params = {"objective": "multiclass", "num_class": 3, "metric": "multi_logloss", "boosting_type": "gbdt",
              "verbose": -1, **config["model"]["params"]}
    params.pop("class_weight", None)
    params.update(random_state=seed, n_jobs=threads, deterministic=True, force_col_wise=True)
    if target != "class":
        params.pop("num_class")
        params.update({"decile": {"objective": "lambdarank", "metric": "ndcg"},
                       "zscore": {"objective": "regression", "metric": "l2"}}[target])
    return params


def return_target(rows, target):
    """같은 날 학습 행 안의 미래 수익률 십분위(0~9) 또는 z-score."""
    by_day = rows.groupby("Date").forward_return
    if target == "decile":
        rank = by_day.rank(method="first") - 1
        return np.floor(rank * 10 / by_day.transform("size")).astype(int)
    return (rows.forward_return - by_day.transform("mean")) / by_day.transform("std")


def train_rows(train, returns, target, observation_end):
    """수익률 라벨은 끝 날짜가 학습 라벨 관측 끝 이내인 행만 쓴다."""
    if target == "class":
        return train, train.Y_Label
    observed = returns.loc[returns.return_date.le(pd.Timestamp(observation_end)), ["Date", "Code", "forward_return"]]
    rows = train.merge(observed, on=["Date", "Code"], how="inner").sort_values(["Date", "Code"], kind="stable")
    y = return_target(rows, target)
    keep = y.notna()
    return rows.loc[keep].reset_index(drop=True), y.loc[keep].reset_index(drop=True)


def fit_predict(config, arm, train, y, test, features, seed, threads):
    target = arm.get("target", "class")
    params = lgb_params(config, target, seed, threads)
    rounds = params.pop("n_estimators", 1000)
    weight = compute_sample_weight(config["model"]["params"].get("class_weight"), y) if target == "class" else None
    dataset = lgb.Dataset(train[features], label=y, weight=weight, params={"max_bin": params.get("max_bin", 255)},
                          free_raw_data=False)
    if target == "decile":
        dataset.set_group(train.groupby("Date", sort=True).size().to_numpy())
    model = lgb.train(params, dataset, num_boost_round=rounds)
    out = test[["Date", "Code"]].copy()
    if target == "class":
        probs = model.predict(test[features])
        out[["prob_down", "prob_neutral", "prob_up"]] = probs
        out["score"] = probs[:, 2]
    else:
        out["score"] = model.predict(test[features])
    return out


def run_fold(config, arm, split, fold, extra, returns, seed, threads):
    loader = partial(load_parquet_data, feature_columns=config["feature_columns"], sample_only=True)
    processed_dir = find_processed_dir(config, __file__)
    tickers, intervals = resolve_tickers(config, __file__), load_universe_intervals(config)
    pure_end, observation_end, *_ = _training_windows(split, config["data"].get("embargo_days", 7), True)
    keys = ["Date", "Code", "Y_Label", *config["feature_columns"]]
    train = loader(processed_dir, split["train_start"], pure_end, tickers=tickers,
                   label_params=label_params_from_config(config), label_observation_end=observation_end,
                   training=False, universe_intervals=intervals)[keys]
    test = loader(processed_dir, split["test_start"], split["test_end"],
                  columns_only=[*config["feature_columns"], "Date", "Code"], tickers=tickers,
                  universe_intervals=intervals)
    for frame in (train, test):
        frame["Code"] = frame.Code.astype(str)
    features = list(config["feature_columns"])
    if extra is not None:
        added = [c for c in extra if c not in ("Date", "Code")]
        train, test = (frame.merge(extra, on=["Date", "Code"], how="left") for frame in (train, test))
        features += added
    if arm.get("transform") == "rank":
        train[features], test[features] = (rank_by_date(frame, features) for frame in (train, test))
    rows, y = train_rows(train, returns, arm.get("target", "class"), observation_end)
    del train
    gc.collect()
    return fit_predict(config, arm, rows, y, test, features, seed, threads).assign(fold_id=int(split.get("fold_id", fold)))


def attach(predictions, returns):
    oos = predictions.merge(returns, on=["Date", "Code"], how="left", validate="one_to_one")
    return oos.assign(label_observed=oos.Y_Label.notna(), return_observed=oos.forward_return.notna())


def ic_by_year(daily):
    return {int(year): float(value) for year, value in daily.groupby(daily.index.year).mean().items()}


def baseline_g0(frame, baseline):
    """점수만 내는 arm: 같은 날 기준선 G0 등급 비율대로 점수 순위를 나눠 위부터 상승, 중립, 하락(계획서 4절)."""
    base = baseline.assign(g=np.array(["down", "neutral", "up"])[
        baseline[["prob_down", "prob_neutral", "prob_up"]].to_numpy().argmax(1)])
    share = pd.crosstab(base.Date, base.g, normalize="index").reindex(columns=["down", "up"], fill_value=0)
    pct = frame.groupby("Date").score.rank(pct=True, method="first")
    up, down = frame.Date.map(share.up), frame.Date.map(share.down)
    return np.where(pct > 1 - up, "up", np.where(pct <= down, "down", "neutral"))


def evaluate(oos, horizon, prices, names, risk, baseline=None):
    oos = oos.assign(year=oos.Date.dt.year)
    classified = "prob_up" in oos and oos.prob_up.notna().all()
    labeled = oos.loc[oos.label_observed].copy()
    auc = [calculate_classification_metrics(part.Y_Label, part.score)["roc_auc"] for _, part in labeled.groupby("year")]
    returns = oos.loc[oos.return_observed]
    universe = investable(returns, prices, names)
    daily = daily_rank_ic(universe, "score", "forward_return")
    sample = daily_rank_ic(returns, "score", "forward_return")
    result = {"horizon": horizon, "rows": len(oos), "label_rows": len(labeled), "return_rows": len(returns),
              "investable_rows": len(universe),
              "ranking": {"auc_year_mean": float(np.mean(auc)), "ic_investable": summarize_daily_ic(daily),
                          "ic_sample": summarize_daily_ic(sample), "ic_investable_by_year": ic_by_year(daily)}}

    labeled["y_up"] = labeled.Y_Label.eq(2).astype(float)
    labeled["p_cal"] = isotonic_from_prior_years(labeled.year, labeled.score, labeled.y_up)
    later = labeled.dropna(subset=["p_cal"])
    reliability = {}
    if len(later):
        reliability.update(brier_cal_later=brier_score(later.y_up, later.p_cal),
                           ece_cal_later=expected_calibration_error(calibration_curve(later.y_up, later.p_cal)),
                           later_from_year=int(later.year.min()))
    if classified:
        reliability.update(brier_raw_all=brier_score(labeled.y_up, labeled.prob_up),
                           ece_raw_all=expected_calibration_error(calibration_curve(labeled.y_up, labeled.prob_up)))
    ranges = {}
    graded = returns if classified else returns.assign(prob_up=returns.score)
    for rule in ("G0", "G1"):
        if rule == "G0" and not classified and baseline is None:
            ranges[rule] = "baseline OOS needed for score-only G0"
            continue
        cells = add_cells(graded, risk, "G1" if rule == "G0" and not classified else rule)
        if rule == "G0" and not classified:
            cells["grade"] = baseline_g0(cells, baseline)
        yearly, warning = summarize(monthly_ranges(cells), horizon, rule)
        order = grade_table(cells)
        ranges[rule] = {"coverage": yearly.drop(columns=["horizon", "rule"]).to_dict("records"), "warning": warning,
                        "grade_rise": order.drop(columns=["ordered"]).to_dict("records"),
                        "grade_order_years": int(order.loc[order.year.ne("all")].drop_duplicates("year").ordered.sum())}
    result["reliability"] = {**reliability, "ranges": ranges}

    periods = top_excess(universe, "score", horizon)
    yearly = by_year(periods)
    result["usefulness"] = {"periods": len(periods), "gross_mean": float(periods.gross_excess.mean()),
                            "net_mean": float(periods.net_excess.mean()), "turnover": float(periods.turnover.mean()),
                            "net_by_year": dict(zip(yearly.year.astype(int), yearly.net_mean.astype(float))),
                            "positive_years": int((yearly.net_mean > 0).sum()), "years": len(yearly)}
    result["absolute"] = {"positive_years": result["usefulness"]["positive_years"],
                          "grade_order_years": {rule: value["grade_order_years"] for rule, value in ranges.items()
                                                if isinstance(value, dict)}}
    if baseline is not None:
        base_returns = baseline.loc[baseline.return_observed]
        base_daily = daily_rank_ic(investable(base_returns, prices, names), "score", "forward_return")
        base_years = ic_by_year(base_daily)
        base_auc = [calculate_classification_metrics(part.Y_Label, part.score)["roc_auc"]
                    for _, part in baseline.loc[baseline.label_observed].groupby(baseline.Date.dt.year)]
        result["vs_baseline"] = {**compare_daily_ic(base_daily, daily, n_boot=2000, seed=0),
                                 "years_above": sum(result["ranking"]["ic_investable_by_year"].get(y, -np.inf) > v
                                                    for y, v in base_years.items()),
                                 "auc_drop": float(np.mean(base_auc) - np.mean(auc))}
    return result


def status(out):
    done = [name for name in ORDER if (out / name / "metrics.json").is_file()]
    return done, [name for name in ORDER if name not in done]


def run_arm(name, args):
    arm, arm_dir = ARMS[name], args.out / name
    arm_dir.mkdir(parents=True, exist_ok=True)
    metrics = {"arm": name, "seed": args.seed, "threads": args.threads, "config": args.config, "horizons": {}}
    for horizon in args.horizons:
        config = load_config(args.config, horizon)
        processed_dir = find_processed_dir(config, __file__)
        panel, returns = read_panel(processed_dir, config["labels"], load_universe_intervals(config))
        context = {"dataset_root": Path(config["dataset"]["root"]), "freesis": args.freesis}
        extra = arm["extra"](panel, context) if "extra" in arm else None
        parts = []
        for fold, split in enumerate(resolve_splits(config)):
            path = arm_dir / f"h{horizon}_fold{fold}.parquet"
            if not path.is_file():
                print(json.dumps({"arm": name, "horizon": horizon, "fold": fold, "test_start": split["test_start"]}),
                      flush=True)
                atomic_parquet(path, run_fold(config, arm, split, fold, extra, returns,
                                              args.seed, args.threads))
                gc.collect()
            parts.append(pd.read_parquet(path))
        oos = attach(pd.concat(parts, ignore_index=True), returns)
        atomic_parquet(arm_dir / f"h{horizon}_oos.parquet", oos)
        baseline_path = args.out / ORDER[0] / f"h{horizon}_oos.parquet"
        baseline = pd.read_parquet(baseline_path) if name != ORDER[0] and baseline_path.is_file() else None
        prices = panel[["Date", "Code", "Close", "Volume"]]
        names = panel[["Code", "Name"]].drop_duplicates("Code", keep="last")
        metrics["horizons"][f"h{horizon}"] = evaluate(oos, horizon, prices, names, trailing_risk(prices), baseline)
    atomic_json(arm_dir / "metrics.json", metrics)
    return metrics


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--config", required=True, help="Experiment config path with {H} for the horizon")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--threads", type=int, default=16, help="계획서 공통 조건: 모든 실행에서 16")
    parser.add_argument("--freesis", type=Path, help="FreeSIS 원본 JSON 폴더(⑥ 신용융자)")
    parser.add_argument("--arm", choices=ORDER, help="이 arm만 돌린다(기본: 끝나지 않은 첫 arm)")
    parser.add_argument("--horizons", type=int, nargs="+", choices=HORIZONS, default=list(HORIZONS),
                        help="돌릴 기간(기본 5 20). 12/15 축소 실행은 20만(계획서 변경 기록)")
    parser.add_argument("--status", action="store_true")
    args = parser.parse_args(argv)
    if "{H}" not in args.config:
        parser.error("--config must contain {H}")
    done, left = status(args.out)
    if args.status:
        print(json.dumps({"done": done, "left": left}, ensure_ascii=False))
        return
    name = args.arm or (left[0] if left else None)
    if name is None:
        print("모든 arm이 끝났습니다.")
        return
    metrics = run_arm(name, args)
    print(json.dumps({"arm": name, "done": True, "metrics": str(args.out / name / "metrics.json"),
                      "left": status(args.out)[1]}, ensure_ascii=False))
    return metrics


if __name__ == "__main__":
    main()
