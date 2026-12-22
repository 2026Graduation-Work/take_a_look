#!/usr/bin/env bash
# run_full_retrain.sh 감독 실행. 실패하면 Claude Code가 원인을 고치고 같은 명령으로 이어서 실행한다.
# 고친 코드는 커밋하지 않는다. 끝난 뒤 사람이 diff를 검토한다.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

usage() {
    cat <<'EOF'
사용법: bash experiments/run_full_retrain_autofix.sh [옵션]
  --max-fixes N      코드 자동 수정 최대 횟수 (기본 3)
  --max-retries N    일시 오류의 단순 재시도 최대 횟수 (기본 3)
  --no-fix           자동 수정 없이 실패 기록만 남기고 멈춤
  --skip-backtest    학습·ML 평가까지만 실행 (run_full_retrain.sh에 그대로 전달)
  --revision NAME --action-snapshot PATH  다시 판정한 기업행위로 새 데이터셋 실행 (그대로 전달)
  PYTHON             Python 3.12 (기본: workspace/experiments/.venv312/bin/python)
  AUTOFIX_MODEL      수정에 쓸 Claude 모델 (기본: opus)
기록: workspace/experiments/retraining/qlib_2016_2025/autofix/
EOF
}

max_fixes=3
max_retries=3
fix_enabled=1
pipeline_args=()
revision=""
while [[ $# -gt 0 ]]; do
    case "$1" in
        --max-fixes) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; max_fixes=$2; shift 2 ;;
        --max-retries) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; max_retries=$2; shift 2 ;;
        --no-fix) fix_enabled=0; shift ;;
        --skip-backtest) pipeline_args+=(--skip-backtest); shift ;;
        --revision|--action-snapshot)
            [[ $# -ge 2 ]] || { usage >&2; exit 2; }
            [[ $1 == --revision ]] && revision=$2
            pipeline_args+=("$1" "$2"); shift 2 ;;
        --help|-h) usage; exit 0 ;;
        *) usage >&2; exit 2 ;;
    esac
done

# 장시간 실행 중 Mac이 잠들지 않게 한다 (덮개를 닫으면 전원 연결 시에만 유지).
if [[ -z "${AUTOFIX_AWAKE:-}" ]] && command -v caffeinate >/dev/null; then
    extra=(${pipeline_args[@]+"${pipeline_args[@]}"}); [[ $fix_enabled -eq 0 ]] && extra+=(--no-fix)
    AUTOFIX_AWAKE=1 exec caffeinate -ims bash "${BASH_SOURCE[0]}" \
        --max-fixes "$max_fixes" --max-retries "$max_retries" ${extra[@]+"${extra[@]}"}
fi

export PYTHON=${PYTHON:-workspace/experiments/.venv312/bin/python}
model=${AUTOFIX_MODEL:-opus}
run_dir="workspace/experiments/retraining/qlib_2016_2025${revision:+_$revision}"
log_dir="$run_dir/autofix"
summary="$log_dir/summary.md"
mkdir -p "$log_dir"
[[ -f "$summary" ]] || printf '# 2016~2025 재학습 자동 수정 기록\n\n| 시각 | 시도 | 결과 | 비고 |\n|---|---|---|---|\n' > "$summary"

if [[ $fix_enabled -eq 1 ]] && ! command -v claude >/dev/null; then
    echo "claude CLI가 없어 자동 수정을 끕니다." >&2
    fix_enabled=0
fi

note() { printf '| %s | %s | %s | %s |\n' "$(date '+%m-%d %H:%M')" "$1" "$2" "$3" >> "$summary"; }
alert() {
    printf '\a'
    osascript -e "display notification \"$1\" with title \"2016~2025 재학습\"" >/dev/null 2>&1 || true
}
# 자동 수정 전후 비교용. 추적 안 된 새 파일도 잡도록 git diff 대신 사본과 비교한다.
snapshot() {
    rm -rf "$1"; mkdir -p "$1"
    rsync -a --prune-empty-dirs --exclude='__pycache__/' --include='*/' --include='*.py' --include='*.sh' \
        --exclude='*' experiments shared "$1/"
}
patch_since() {
    local snap=$1 f
    while IFS= read -r f; do
        [[ -n "$f" ]] && { diff -uN "$snap/$f" "$f" | sed "s#$snap/##"; }
    done < <(find experiments shared \( -name '*.py' -o -name '*.sh' \) -not -path '*/__pycache__/*' -newer "$snap/.stamp" | sort)
    true
}
# 실패 서명: 같은 오류가 수정 뒤에도 반복되는지 판단한다.
signature() {
    { grep -E '^[A-Za-z_.]*(Error|Exception|Unavailable)\b|^실패: ' "$1" || true; } | tail -n 2 | tr -s ' ' | cut -c1-300
}

fixes=0
retries=0
attempt=0
last_sig=""
same_sig=0
while true; do
    attempt=$((attempt + 1))
    log="$log_dir/attempt-$attempt.log"
    echo "=== 시도 $attempt ($(date '+%F %T')) ==="
    bash experiments/run_full_retrain.sh ${pipeline_args[@]+"${pipeline_args[@]}"} 2>&1 | tee "$log"
    status=${PIPESTATUS[0]}

    if [[ $status -eq 0 ]]; then
        note "$attempt" "성공" "코드 수정 ${fixes}회, 재시도 ${retries}회"
        alert "학습·평가 완료"
        echo "완료. 결과: $run_dir/result.json · 기록: $summary"
        [[ $fixes -gt 0 ]] && echo "자동 수정한 코드는 커밋되지 않았습니다. $log_dir/fix-*.patch 를 검토하세요."
        exit 0
    fi
    if [[ $status -eq 130 || $status -eq 143 ]]; then
        note "$attempt" "중단" "사용자 중단 (종료 코드 $status)"
        echo "사용자가 중단했습니다. 같은 명령으로 다시 실행하면 이어서 진행합니다."
        exit "$status"
    fi
    if [[ $status -eq 75 ]]; then
        reason=$(grep '사람 확인 필요' "$log" | tail -n 1)
        note "$attempt" "멈춤" "${reason:-사람 확인 필요}"
        alert "사람 확인이 필요해 멈췄습니다"
        exit 75
    fi

    sig=$(signature "$log")
    if [[ -n "$sig" && "$sig" == "$last_sig" ]]; then same_sig=$((same_sig + 1)); else same_sig=0; fi
    last_sig=$sig
    if [[ $same_sig -ge 2 ]]; then
        note "$attempt" "멈춤" "같은 오류 3회 연속: ${sig//|//}"
        alert "같은 오류가 반복되어 멈췄습니다"
        echo "같은 오류가 3번 연속 났습니다. $log 를 확인하세요." >&2
        exit 1
    fi
    if [[ $fix_enabled -eq 0 || $fixes -ge $max_fixes ]]; then
        note "$attempt" "멈춤" "자동 수정 한도 도달 또는 꺼짐: ${sig//|//}"
        alert "실패 후 멈췄습니다"
        echo "자동 수정 없이 멈춥니다. 로그: $log" >&2
        exit 1
    fi

    echo "=== 실패(종료 코드 $status). Claude에게 원인 진단·수정을 맡깁니다 ==="
    alert "실패 감지, 자동 진단 시작"
    report="$log_dir/fix-$attempt.md"
    prompt=$(cat <<EOF
Take a Look 차트 모델 2016~2025 전체 재학습이 실패했다. 작업 위치는 backend/analysis/chart/ 이다.
파이프라인(experiments/run_full_retrain.sh): next_chunk로 1년 조각 수집(KRX 가격·수급, KIND 공시 판정)
→ next_chunk --final로 합치기 → dataset.preprocess → dataset.verify_training_prices
→ (qlib_2016_2025_h5_flow, h20_flow 각각) features.build_feature_panel → train → run_experiment_analysis.
수집·전처리 절차는 experiments/LOCAL_REPRODUCTION.md 와 experiments/README.md 가 정본이다.
Python: $PYTHON. 전체 로그: $log . 누적 로그: $run_dir/pipeline.log

로그 마지막 부분:
\`\`\`
$(tail -n 150 "$log")
\`\`\`

할 일: 근본 원인을 찾고 판단한다.
1. 코드 결함이면 최소한으로 고친다. 고친 뒤 관련 테스트를 돌린다:
   $PYTHON -m pytest <관련 테스트 경로> -q, 그리고 $PYTHON -m ruff check <고친 파일>.
2. 네트워크 끊김·타임아웃처럼 다시 돌리면 될 오류면 코드를 고치지 않는다.
3. 다음은 사람이 정해야 하므로 고치지 않고 멈춘다: KRX 인증 실패, KIND 403·429 차단, 디스크·메모리 부족,
   원천 데이터 자체의 불완전·불일치(가격 검증 실패, 공시 판정 불가 등), 연구 설계를 바꿔야 하는 경우.

금지 (어기면 연구 결과가 무효가 된다):
- 실패를 숨기는 수정: 검증·완전성·출처 검사 완화, 예외 삼키기, --allow-partial 사용, 결측 허용 확대,
  권리 이벤트(공시) 판정 규칙 완화, 종목·구간 임의 제외, 테스트 삭제·skip.
- 라벨·피처·학습 기간·하이퍼파라미터·평가 지표·KIND 요청 간격과 예산 변경, experiments/configs/ 와 schema/ 수정.
- workspace/ 아래 데이터·설정·캐시 수정 또는 삭제, .env 읽기, 패키지 설치, git commit·push·checkout·stash.

답의 마지막 줄은 정확히 다음 중 하나로 끝낸다 (그 위에 원인·수정 내용·테스트 결과를 한국어로 짧게 쓴다):
VERDICT: FIXED
VERDICT: RETRY
VERDICT: STOP
EOF
)
    snap="$log_dir/.snapshot"
    snapshot "$snap"; touch "$snap/.stamp"; sleep 1
    claude -p "$prompt" --model "$model" --permission-mode acceptEdits --max-turns 60 \
        --allowedTools Read Grep Glob Edit \
            "Bash($PYTHON -m pytest:*)" "Bash($PYTHON -m ruff:*)" \
            "Bash(git diff:*)" "Bash(git status:*)" "Bash(git log:*)" \
            "Bash(tail:*)" "Bash(head:*)" "Bash(ls:*)" "Bash(grep:*)" "Bash(wc:*)" \
        --disallowedTools Write "Edit(./workspace/**)" "Edit(./experiments/configs/**)" "Read(**/.env)" \
            "Bash(git commit:*)" "Bash(git push:*)" "Bash(git checkout:*)" "Bash(git stash:*)" \
            "Bash(rm:*)" "Bash(pip:*)" "Bash(uv:*)" \
        > "$report" 2>&1
    verdict=$(grep -Eo 'VERDICT: (FIXED|RETRY|STOP)' "$report" | tail -n 1 | cut -d' ' -f2)
    patch_since "$snap" > "$log_dir/fix-$attempt.patch"
    echo "--- Claude 판단: ${verdict:-없음} (보고서: $report) ---"
    tail -n 15 "$report"

    case "$verdict" in
        FIXED)
            if [[ ! -s "$log_dir/fix-$attempt.patch" ]]; then
                note "$attempt" "수정 실패" "FIXED라고 했지만 코드 변화 없음"
                alert "자동 수정이 코드를 바꾸지 않아 멈췄습니다"
                exit 1
            fi
            fixes=$((fixes + 1))
            note "$attempt" "코드 수정 $fixes" "[보고서](fix-$attempt.md) · [diff](fix-$attempt.patch)"
            ;;
        RETRY)
            if [[ $retries -ge $max_retries ]]; then
                note "$attempt" "멈춤" "재시도 한도 도달"
                alert "재시도 한도에 도달해 멈췄습니다"
                exit 1
            fi
            retries=$((retries + 1))
            wait_s=$((300 * retries))
            note "$attempt" "재시도 $retries" "${wait_s}초 뒤 재개 · [보고서](fix-$attempt.md)"
            echo "일시 오류로 판단. ${wait_s}초 뒤 재개합니다."
            sleep "$wait_s"
            ;;
        *)
            note "$attempt" "멈춤" "사람 판단 필요 · [보고서](fix-$attempt.md)"
            alert "사람 판단이 필요해 멈췄습니다"
            echo "자동으로 고칠 수 없는 오류입니다. $report 를 확인하세요." >&2
            exit 1
            ;;
    esac
done
