#!/usr/bin/env bash
# KOSPI 2016~2025 Qlib 전체 재학습.
# 1년 조각 수집(KRX 가격·수급, KIND 공시 판정) → 10년 합치기 → 전처리 → 가격 독립 검증
# → 수급 포함 H5/H20 피처·학습·평가·백테스트 → 결과 확인.
# 같은 명령을 다시 실행하면 검증된 캐시를 재사용해 이어서 진행한다.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

usage() {
    cat <<'EOF'
사용법: bash experiments/run_full_retrain.sh [--dry-run] [--skip-backtest] [--kind-request-budget N] [--max-collect-runs N]
                                             [--revision NAME --action-snapshot PATH]
  --dry-run                 실행할 명령만 출력
  --skip-backtest           학습·ML 평가까지만 실행. 백테스트는 나중에 run_backtest로 따로 실행
  --kind-request-budget N   수집 1회의 KIND 요청 상한 (기본 2000)
  --max-collect-runs N      수집 반복 최대 횟수 (기본 60, 서빙 대기는 세지 않음)
  --revision NAME           기업행위 판정을 다시 한 새 데이터셋(_NAME)으로 실행. 기존 데이터·결과는 그대로 둠
  --action-snapshot PATH    --revision의 판정 스냅샷 (experiments.dataset.rebuild_action_snapshot 결과)
  PYTHON                    Python 3.12 (기본: workspace/experiments/.venv312/bin/python)
종료 코드: 0 완료 · 75 사람 확인 필요(KIND 차단 등) · 130 사용자 중단 · 그 밖 실패
EOF
}

dry_run=0
skip_backtest=0
kind_budget=2000
max_collect_runs=60
revision=""
action_snapshot=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run) dry_run=1; shift ;;
        --skip-backtest) skip_backtest=1; shift ;;
        --kind-request-budget) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; kind_budget=$2; shift 2 ;;
        --max-collect-runs) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; max_collect_runs=$2; shift 2 ;;
        --revision) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; revision=$2; shift 2 ;;
        --action-snapshot) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; action_snapshot=$2; shift 2 ;;
        --help|-h) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
done

PY=${PYTHON:-workspace/experiments/.venv312/bin/python}
FINAL_CONFIG=workspace/experiments/chunks/configs/kospi_2016_2025.yaml
FINAL_ROOT=workspace/experiments/chunks/datasets/qlib_kospi_2016_2025
LOG_DIR=workspace/experiments/retraining/qlib_2016_2025
EXPERIMENTS=(experiments/configs/qlib_2016_2025_h5_flow.yaml experiments/configs/qlib_2016_2025_h20_flow.yaml)
if [[ -n $revision || -n $action_snapshot ]]; then
    [[ -n $revision && -f $action_snapshot ]] || { echo "--revision과 존재하는 --action-snapshot을 함께 주세요." >&2; exit 2; }
    FINAL_CONFIG=workspace/experiments/chunks/configs/kospi_2016_2025_${revision}.yaml
    FINAL_ROOT=workspace/experiments/chunks/datasets/qlib_kospi_2016_2025_${revision}
    LOG_DIR=workspace/experiments/retraining/qlib_2016_2025_${revision}
    EXPERIMENTS=(experiments/configs/qlib_2016_2025_${revision}_h5_flow.yaml
                 experiments/configs/qlib_2016_2025_${revision}_h20_flow.yaml)
    for file in "$FINAL_CONFIG" "${EXPERIMENTS[@]}"; do
        [[ -f $file ]] || { echo "설정 파일 없음: $file" >&2; exit 2; }
    done
fi

stage() { echo; echo "##### [$(date '+%m-%d %H:%M')] $* #####"; }
run() {
    printf '+ '; printf '%q ' "$@"; printf '\n'
    if [[ $dry_run -eq 0 ]]; then "$@"; fi
}
need_human() { echo "사람 확인 필요: $*" >&2; exit 75; }

if [[ $dry_run -eq 0 ]]; then
    [[ -x "$PY" ]] || { echo "Python 실행 파일 없음: $PY" >&2; exit 1; }
    "$PY" -c 'import sys; assert sys.version_info[:2] == (3, 12), sys.version' \
        || { echo "Python 3.12가 필요합니다: $PY" >&2; exit 1; }
    "$PY" -c 'import qlib, lightgbm, pyarrow, scipy, sklearn, matplotlib, plotly, vectorbt' \
        || { echo "의존성 누락. uv pip install --python $PY -r experiments/requirements.txt" >&2; exit 1; }
    mkdir -p "$LOG_DIR"
    lock="$LOG_DIR.lock"
    mkdir "$lock" 2>/dev/null || { echo "이미 실행 중이거나 잠금이 남아 있습니다: $lock" >&2; exit 1; }
    trap 'rmdir "$lock"' EXIT
    trap 'exit 130' INT
    trap 'exit 143' TERM
    exec > >(tee -a "$LOG_DIR/pipeline.log") 2>&1
    trap 'status=$?; echo "실패: ${BASH_COMMAND} (종료 코드 ${status}). 같은 명령으로 다시 실행하면 이어집니다." >&2' ERR
fi

# 모든 해(2016~2025) 또는 합친 데이터셋의 수집이 끝났는지 확인한다.
collected() {
    "$PY" - "$1" <<'EOF'
import sys
from experiments.dataset.next_chunk import YEARS, chunk_done
done = chunk_done(YEARS[0], YEARS[-1]) if sys.argv[1] == "final" else all(chunk_done(y) for y in YEARS)
sys.exit(0 if done else 1)
EOF
}

# next_chunk를 끝날 때까지 반복한다. 수집기는 같은 명령 재실행으로 이어지도록 설계되어 있다.
collect_until_done() {
    local what=$1 runs=0 net_failures=0 code out
    local cmd=("$PY" -u -m experiments.dataset.next_chunk --kind-request-budget "$kind_budget")
    [[ $what == final ]] && cmd+=(--final)
    if [[ $dry_run -eq 1 ]]; then run "${cmd[@]}"; echo "  (끝날 때까지 반복)"; return; fi
    out="$LOG_DIR/.collect-last.log"
    until collected "$what"; do
        runs=$((runs + 1))
        [[ $runs -le $max_collect_runs ]] || { echo "수집을 ${max_collect_runs}회 반복해도 끝나지 않았습니다." >&2; exit 1; }
        echo "--- 수집 $what 실행 $runs ---"
        set +e
        "${cmd[@]}" 2>&1 | tee "$out"
        code=${PIPESTATUS[0]}
        set -e
        case $code in
            0) net_failures=0 ;;
            3|4) runs=$((runs - 1)); echo "서빙 시간과 겹칩니다. 10분 뒤 이어서 수집합니다."; sleep 600 ;;
            130) exit 130 ;;
            *)
                if grep -qE 'KIND HTTP status (403|429)' "$out"; then
                    need_human "KIND가 요청을 막았습니다(403/429). 무료 운영 규칙에 따라 중단·점검 후 다시 실행하세요."
                elif grep -q 'budget exhausted' "$out"; then
                    echo "이번 실행의 KIND 요청 예산을 다 썼습니다. 1분 뒤 이어서 받습니다."; sleep 60
                elif grep -qE 'KIND network request failed|ConnectionError|ReadTimeout|ConnectTimeout|RemoteDisconnected' "$out"; then
                    net_failures=$((net_failures + 1))
                    [[ $net_failures -le 3 ]] || { echo "네트워크 오류가 4번 연속 났습니다." >&2; exit 1; }
                    echo "네트워크 오류. $((300 * net_failures))초 뒤 이어서 받습니다."; sleep $((300 * net_failures))
                elif grep -q 'KRX authentication failed\|KRX_ID and KRX_PW are required' "$out"; then
                    need_human "KRX 인증 실패. chart/.env의 KRX_ID·KRX_PW를 확인하세요."
                else
                    echo "수집 실패 (종료 코드 $code)" >&2; exit "$code"
                fi ;;
        esac
    done
    echo "수집 완료: $what"
}

stage "1/6 1년 조각 수집 2016~2025 (KRX 가격·수급, KIND 공시)"
collect_until_done chunks
if [[ -z $revision ]]; then
    stage "2/6 10년 데이터셋 합치기 (공용 캐시 재사용)"
    collect_until_done final
else
    stage "2/6 10년 데이터셋 ${revision} 만들기 (다시 판정한 기업행위 스냅샷, 공용 캐시 재사용)"
    run "$PY" -u -m experiments.dataset.collect --config "$FINAL_CONFIG" \
        --source-root workspace/experiments/sources/qlib_kospi_chunks \
        --action-snapshot "$action_snapshot" --kind-request-budget 0
fi
stage "3/6 전처리 (Qlib Alpha158)"
run "$PY" -u -m experiments.dataset.preprocess --config "$FINAL_CONFIG"
stage "4/6 원주가·공시로 학습 가격 독립 검증"
run env OMP_NUM_THREADS=1 "$PY" -u -m experiments.dataset.verify_training_prices --root "$FINAL_ROOT"
n=5
for config in "${EXPERIMENTS[@]}"; do
    if [[ $skip_backtest -eq 1 ]]; then
        stage "$n/6 $(basename "$config" .yaml): 피처 → 학습 → ML 평가 (백테스트 건너뜀)"
    else
        stage "$n/6 $(basename "$config" .yaml): 피처 → 학습 → 평가·백테스트"
    fi
    run "$PY" -u -m experiments.features.build_feature_panel --config "$config"
    run "$PY" -u -m experiments.train --config "$config"
    if [[ $skip_backtest -eq 1 ]]; then
        run "$PY" -u -m experiments.run_ml_evaluation --config "$config"
    else
        run "$PY" -u -m experiments.run_experiment_analysis --config "$config"
    fi
    n=6
done

stage "결과 확인"
if [[ $dry_run -eq 1 ]]; then
    echo "실행 계획만 출력했습니다."
    exit 0
fi
"$PY" - "$LOG_DIR/result.json" "$skip_backtest" "${EXPERIMENTS[@]}" <<'EOF'
import json, sys
from experiments.config import CHART_ROOT, load_experiment_config
from experiments.experiment_utils import result_path
from shared.io import atomic_json
skip_backtest = sys.argv[2] == "1"
runs = {}
for path in sys.argv[3:]:
    result = result_path(load_experiment_config(path), str(CHART_ROOT / "experiments/train.py"))
    names = ["run_manifest.json", "ml_metrics_summary.json"]
    if not skip_backtest:
        names += ["backtest_metrics.json", "trades.csv"]
    for name in names:
        if not (result / name).is_file():
            raise FileNotFoundError(result / name)
    if not skip_backtest and json.loads((result / "backtest_status.json").read_text())["status"] != "done":
        raise ValueError(f"Backtest incomplete: {result}")
    runs[path] = str(result)
    print(f"완료: {path} -> {result}")
status = "training_complete_backtest_pending" if skip_backtest else "research_complete"
atomic_json(sys.argv[1], {"status": status, "runs": runs})
EOF
if [[ $skip_backtest -eq 1 ]]; then
    echo "학습·ML 평가 완료(백테스트 건너뜀). 결과 목록: $LOG_DIR/result.json"
    echo "백테스트는 준비되면: $PY -m experiments.run_backtest --config <설정 파일>"
else
    echo "학습·평가 완료. 결과 목록: $LOG_DIR/result.json"
fi
