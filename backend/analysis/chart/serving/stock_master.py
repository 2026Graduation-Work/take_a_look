"""종목 마스터(stocks)를 차트 서빙 universe 기준으로 넣고 고친다. 지우지 않는다.

관리종목 목록(KIND)을 재시도 뒤에도 받지 못하면 아무것도 쓰지 않고 경고만 남긴다. 직전 마스터가 그대로 남아
확인 안 된 종목이 관리종목 회피를 통과하지 않고, 게시가 끝난 서빙 실행도 실패로 표시되지 않는다.
"""

import argparse
import json
import re
import time
from datetime import UTC, date, datetime, timedelta

import numpy as np
import pandas as pd
from shared.data.metadata import (  # noqa: F401
    fetch_managed_names,
    fetch_security_listing,
    parse_managed_names,
)

from serving.internal.prices import PRICE_BASIS_INCONSISTENT, adjustment_tolerance
from serving.internal.progress import report
from serving.internal.storage import SupabaseStore

PENNY_CLOSE = 1_000  # 종가(원) 미만 → penny_stock
LIQUIDITY_DAYS = 20  # 평균 거래대금 기간(거래일)
LOW_LIQUIDITY_QUANTILE = 0.10
VOLATILITY_DAYS = 250  # 1년 변동성 기간(거래일). 데이터가 짧으면 있는 만큼
MIN_VOLATILITY_DAYS = 60
HIGH_VOLATILITY_QUANTILE = 0.90
# risk_grade(1 매우 위험 ~ 5 매우 안전): 연 변동성 절대 기준. 아래 임계값 미만이면 5·4·3·2, 그 이상은 1.
# 대형주(시가총액 상위 LARGE_CAP_RANK)는 한 단계 완화. 변동성 미확인·spac·managed_stock은 1.
GRADE_VOLATILITY_CUTS = (0.25, 0.40, 0.60, 0.90)  # → 5, 4, 3, 2
LARGE_CAP_RANK = 100  # KRX 대형주 기준(시가총액 상위 100)
KOSDAQ_CODES = {"247540"}
PREFERRED_NAME = re.compile(r"\d?우[B-C]?(\(전환\))?$")


def is_preferred(code, name):
    return code[-1] != "0" and bool(PREFERRED_NAME.search(name))


def grade_for(volatility, large_cap):
    if pd.isna(volatility):
        return 1
    grade = 1 + sum(bool(volatility < cut) for cut in GRADE_VOLATILITY_CUTS)
    return min(5, grade + 1) if large_cap else grade


def fetch_large_caps():
    """시가총액 상위 LARGE_CAP_RANK 종목 코드(KRX 상장 목록, 로그인 불필요)."""
    listing = fetch_security_listing("KRX")
    if listing.empty or "Marcap" not in listing:
        raise RuntimeError("KRX 상장 목록(시가총액)을 받지 못했습니다")
    return set(listing.nlargest(LARGE_CAP_RANK, "Marcap")["Code"].astype(str))


def classify(universe, prices, managed_names, large_caps=frozenset(), as_of=None):
    prices = prices.sort_values(["Code", "Date"]).reset_index(drop=True)
    by_code = prices.groupby("Code")
    close = by_code["Close"].last()
    liquidity = by_code["Amount"].apply(lambda s: s.tail(LIQUIDITY_DAYS).mean())
    returns = np.log(prices["Close"]).groupby(prices["Code"]).diff()
    sample = returns.groupby(prices["Code"]).tail(VOLATILITY_DAYS)
    tail = sample.groupby(prices["Code"])
    # 가격이 한 번도 안 움직였으면(거래정지 등) 변동성을 모르는 것으로 본다.
    volatility = (tail.std() * np.sqrt(252)).where((tail.count() >= MIN_VOLATILITY_DAYS) & (tail.std() > 0))

    tolerance = adjustment_tolerance(prices["Close"], by_code["Close"].shift())
    factor_step = prices["AdjustmentFactor"] / by_code["AdjustmentFactor"].shift() - 1
    raw_close = prices["RawClose"].where(prices["RawClose"].gt(0))
    raw_returns = np.log(raw_close).groupby(prices["Code"]).diff()
    suspect = factor_step.abs().gt(tolerance) & returns.abs().gt(raw_returns.abs() + np.log1p(tolerance))
    for code, affected in prices.loc[suspect & prices.index.isin(sample.index)].groupby("Code"):
        volatility.loc[code] = np.nan
        report("stock_master_volatility", code=code, status="unavailable", reason=PRICE_BASIS_INCONSISTENT,
               dates=pd.to_datetime(affected["Date"]).dt.strftime("%Y-%m-%d").tolist())

    liquidity_cut = liquidity.quantile(LOW_LIQUIDITY_QUANTILE)
    volatility_cut = volatility.quantile(HIGH_VOLATILITY_QUANTILE)
    volatility_rank = volatility.rank(pct=True)  # 화면 "가격 흔들림" 백분위(1 = 가장 큼)

    rows = []
    for code, name in zip(universe["Code"], universe["Name"], strict=True):
        flags = []
        if "스팩" in name:
            flags.append("spac")
        if name in managed_names:
            flags.append("managed_stock")
        if is_preferred(code, name):
            flags.append("preferred_stock")
        if close.get(code, np.nan) < PENNY_CLOSE:
            flags.append("penny_stock")
        if liquidity.get(code, np.nan) <= liquidity_cut:
            flags.append("low_liquidity")
        if volatility.get(code, np.nan) >= volatility_cut:
            flags.append("high_volatility")
        grade = grade_for(volatility.get(code, np.nan), code in large_caps)
        if {"spac", "managed_stock"} & set(flags):
            grade = 1
        annual, rank = volatility.get(code, np.nan), volatility_rank.get(code, np.nan)
        rows.append({"code": code, "name": name, "market": "KOSDAQ" if code in KOSDAQ_CODES else "KOSPI",
                     "risk_grade": grade, "risk_flags": flags, "is_active": True,
                     "volatility_annual": None if pd.isna(annual) else round(float(annual), 4),
                     "volatility_percentile": None if pd.isna(rank) else round(float(rank), 4),
                     "risk_as_of": as_of})
    return rows


def managed_names_or_none(attempts=3, wait=20):
    """KIND 관리종목 목록. 모두 실패하면 None(직전 마스터 유지)."""
    for attempt in range(1, attempts + 1):
        try:
            return fetch_managed_names()
        except Exception as error:  # 11/26~27 KIND 403(HTTPError), timeout
            print(f"KIND 관리종목 조회 실패 {attempt}/{attempts}: {error!r}")
            if attempt < attempts:
                time.sleep(wait)
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true", help="쓰지 않고 결과만 JSON으로 출력")
    args = parser.parse_args()

    managed = managed_names_or_none()
    if managed is None:
        print("::warning::KIND 관리종목 목록을 받지 못해 종목 마스터를 갱신하지 않았습니다(직전 마스터 유지)")
        return
    store = SupabaseStore()
    as_of = store._request("GET", "/rest/v1/chart_universe?select=as_of&order=as_of.desc&limit=1")[0]["as_of"]
    universe = store.load_universe(as_of)
    start = (date.fromisoformat(as_of) - timedelta(days=400)).isoformat()
    panel = store.load_price_panel(start, as_of)
    prices = pd.concat([frame.assign(Code=code) for code, frame in panel.items()], ignore_index=True)
    rows = classify(universe, prices, managed, fetch_large_caps(), as_of)
    matched = sum("managed_stock" in row["risk_flags"] for row in rows)
    print(json.dumps({"event": "stock_master", "as_of": as_of, "stocks": len(rows),
                      "managed_listed": len(managed), "managed_matched": matched}, ensure_ascii=False))
    if args.dry_run:
        print(json.dumps(rows, ensure_ascii=False))
        return
    now = datetime.now(UTC).isoformat()
    for offset in range(0, len(rows), 500):
        store._request("POST", "/rest/v1/stocks?on_conflict=code",
                       [dict(row, updated_at=now) for row in rows[offset:offset + 500]],
                       prefer="resolution=merge-duplicates,return=minimal")


if __name__ == "__main__":
    main()
