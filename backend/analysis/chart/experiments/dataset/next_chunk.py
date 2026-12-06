"""Collect the earliest unfinished one-year KOSPI chunk (2016~2025) into one shared source root.

Run the same command again after any interruption; the collector resumes from its checkpoints.
It does not start, and stops with SIGINT, near the daily serving runs that may share the KRX account.
"""
import argparse
import json
import shutil
import signal
import subprocess
import sys
import time
from datetime import datetime, timedelta
from datetime import time as clock
from zoneinfo import ZoneInfo

from experiments.config import chart_path

from .pipeline import _collection_complete

YEARS = range(2016, 2026)
KST = ZoneInfo("Asia/Seoul")
# (start, end, weekdays Mon=0): serving cron is 18:47 Mon-Fri and 06:17 Tue-Sat KST.
WINDOWS = ((clock(18, 30), clock(19, 30), range(0, 5)), (clock(6, 0), clock(6, 40), range(1, 6)))
MARGIN = timedelta(minutes=10)
POLL = 60
SERVING_CHECK = timedelta(minutes=5)
CHUNKS = "workspace/experiments/chunks"
SOURCE_ROOT = "workspace/experiments/sources/qlib_kospi_chunks"


def next_window(now):
    """Return (start, end) of the serving window containing now or the next one."""
    for offset in range(8):
        day = (now + timedelta(days=offset)).date()
        for start, end, weekdays in WINDOWS:
            if day.weekday() in weekdays:
                begin, finish = (datetime.combine(day, t, KST) for t in (start, end))
                if now < finish:
                    return begin, finish
    raise AssertionError("no serving window within a week")


def must_wait(now):
    """Return the time to retry from, or None when a chunk may start now."""
    begin, finish = next_window(now)
    return finish if now >= begin - MARGIN else None


def serving_active():
    """True if a Daily chart serving run is queued or running; None if gh is unavailable."""
    if not shutil.which("gh"):
        return None
    try:  # a hung or garbled gh must not kill this loop and leave the collector running unwatched
        out = subprocess.run(["gh", "run", "list", "--workflow", "Daily chart serving", "--limit", "5",
                              "--json", "status"], capture_output=True, text=True, timeout=60)
        runs = json.loads(out.stdout) if not out.returncode else None
    except (subprocess.TimeoutExpired, ValueError):
        return None
    return None if runs is None else any(run["status"] in {"queued", "in_progress", "waiting", "pending"} for run in runs)


def chunk_config(year, last=None):
    """One year's config, or with last the whole range collected again from the shared cache."""
    last = last or year
    name = f"{year}" if last == year else f"{year}_{last}"
    root = chart_path(CHUNKS)
    path = root / "configs" / f"kospi_{name}.yaml"
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        # JSON is valid YAML; the file is written once so the collection identity never changes.
        path.write_text(json.dumps({
            "contract_version": 3,
            "dataset_id": f"qlib_kospi_{name}",
            "root": f"{CHUNKS}/datasets/qlib_kospi_{name}",
            "collection": {"start_date": f"{year}-01-01", "end_date": f"{last}-12-31", "markets": ["KOSPI"],
                           "include_delisted": True, "investor_flows": True},
            "preprocessing": "qlib_alpha158",
        }, indent=2) + "\n")
    return path


def chunk_done(year, last=None):
    config = json.loads(chunk_config(year, last).read_text())
    manifest = chart_path(config["root"]) / "dataset_manifest.json"
    return bool(manifest.is_file() and _collection_complete(json.loads(manifest.read_text()), config["collection"]))


def run(year, kind_budget, last=None):
    config = chunk_config(year, last)
    command = [sys.executable, "-m", "experiments.dataset.collect", "--config", str(config),
               "--source-root", str(chart_path(SOURCE_ROOT)), "--kind-request-budget", str(kind_budget)]
    print(f"[{year}] 수집 시작 {datetime.now(KST):%H:%M}", flush=True)
    child = subprocess.Popen(command, cwd=chart_path("."))
    checked = datetime.now(KST)
    try:
        while child.poll() is None:
            time.sleep(POLL)
            now = datetime.now(KST)
            stop = must_wait(now) is not None
            if not stop and now - checked >= SERVING_CHECK:
                checked = now
                stop = serving_active() is True
            if stop:
                print(f"[{year}] 서빙 시간이라 멈춥니다. 같은 명령으로 이어집니다.", flush=True)
                child.send_signal(signal.SIGINT)
                child.wait()
                return 4
    except KeyboardInterrupt:
        child.send_signal(signal.SIGINT)  # a plain kill of this process does not reach the collector
        child.wait()
        print(f"[{year}] 중단했습니다. 같은 명령으로 이어집니다.", flush=True)
        return 130
    return child.returncode


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--year", type=int, choices=YEARS, help="Collect this year instead of the earliest unfinished one")
    # 250 requests take about 7 minutes and a year needs several hundred; 403 or 429 still stop the collector.
    parser.add_argument("--kind-request-budget", type=int, default=2000)
    parser.add_argument("--status", action="store_true", help="Only print finished and pending years")
    parser.add_argument("--final", action="store_true",
                        help="After every year: collect 2016~2025 as one dataset from the shared cache")
    args = parser.parse_args(argv)
    pending = [year for year in YEARS if not chunk_done(year)]
    print(f"끝난 해: {[y for y in YEARS if y not in pending]}  남은 해: {pending}")
    if args.status:
        return 0
    if args.final and pending:
        print("아직 남은 해가 있어 합치기를 시작하지 않습니다.")
        return 2
    final = (YEARS[0], YEARS[-1]) if args.final else None
    year = final[0] if final else args.year or (pending[0] if pending else None)
    if year is None:
        print("모든 조각이 끝났습니다. 다음은 --final 로 합친 데이터셋을 만듭니다.")
        return 0
    if final and chunk_done(*final):
        print(f"합친 데이터셋이 이미 끝났습니다: {chunk_config(*final)}")
        return 0
    if not final and year not in pending:
        print(f"[{year}] 이미 끝났습니다.")
        return 0
    now = datetime.now(KST)
    retry = must_wait(now)
    if retry is None and serving_active():
        retry = now + SERVING_CHECK
    if retry is not None:
        print(f"서빙 시간과 겹쳐 미룹니다. {retry:%m/%d %H:%M} 이후 다시 실행하세요.")
        return 3
    code = run(year, args.kind_request_budget, final and final[1])
    if final:
        print(f"합치기 종료 코드 {code}. 0이면 RESUME.md의 전처리와 백업으로 넘어갑니다. 설정: {chunk_config(*final)}")
    elif code == 0 and chunk_done(year):
        print(f"[{year}] 완료. 다음 실행은 {next((y for y in pending if y != year), '전처리')}.")
    elif code == 0:
        print(f"[{year}] 이번 실행 몫을 마쳤지만 아직 남았습니다. 같은 명령을 다시 실행하세요.")
    return code


if __name__ == "__main__":
    sys.exit(main())
