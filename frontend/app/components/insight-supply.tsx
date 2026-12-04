"use client";

import { changeMeta, formatShares } from "@/lib/display";
import type { SupplyDemandDay } from "@/lib/providers";
import ChangeText from "./change-text";
import { Conclusion, Unavailable, Why } from "./insight-cards";
import { Stat } from "./stat";
import TermLabel from "./term-tip";

const SUPPLY_SERIES = [
  { key: "retail", label: "개인" },
  { key: "foreign", label: "외국인" },
  { key: "institution", label: "기관" },
] as const;

export function supplyTotals(supply: SupplyDemandDay[]) {
  const latest = supply.at(-1);
  return SUPPLY_SERIES.map((series) => ({
    ...series,
    total: supply.reduce((sum, day) => sum + day[series.key], 0),
    latest: latest?.[series.key] ?? 0,
  }));
}

export function SupplyPanel({ supply, volume }: { supply: SupplyDemandDay[] | null; volume: number | null }) {
  if (!supply?.length) return <Unavailable>이 종목은 사고판 기록이 아직 없어요. 코스피 종목은 평일 저녁 수집 뒤 보여요.</Unavailable>;
  const totals = supplyTotals(supply);
  const max = Math.max(...totals.map(({ total }) => Math.abs(total)), 1);
  const buyer = totals.reduce((top, item) => (item.total > top.total ? item : top));
  const seller = totals.reduce((low, item) => (item.total < low.total ? item : low));
  return (
    <>
      <Conclusion>
        {buyer.total > 0 && seller.total < 0 ? <>
          최근 {supply.length}영업일 동안 <strong className="font-semibold text-up">{buyer.label}</strong>이 가장 많이 샀고,{" "}
          {seller.label}이 가장 많이 팔았어요.
        </> : buyer.total > 0 ? <>
          최근 {supply.length}영업일 동안 {buyer.label}의 순매수 수량이 가장 많았어요.
        </> : seller.total < 0 ? <>
          최근 {supply.length}영업일 동안 {seller.label}의 순매도 수량이 가장 많았어요.
        </> : `최근 ${supply.length}영업일 동안 투자자별 순매수 수량의 합계가 모두 0이에요.`}
      </Conclusion>
      <ul className="m-0 flex list-none flex-col gap-4 p-0">
        {totals.map(({ key, label, total, latest }) => {
          const buy = total > 0;
          const { color } = changeMeta(total);
          return (
            <li key={key} className="grid grid-cols-[4rem_minmax(0,1fr)_auto] items-center gap-3">
              <span className="text-sm text-body">{label}</span>
              <div className="relative h-2 rounded-full bg-track" aria-hidden>
                <span className="absolute inset-y-[-4px] left-1/2 w-px bg-line" />
                <span
                  className="absolute inset-y-0 rounded-full"
                  style={{
                    [buy ? "left" : "right"]: "50%",
                    width: `${(Math.abs(total) / max) * 50}%`,
                    backgroundColor: color,
                  }}
                />
              </div>
              <span className="text-right text-sm font-semibold tabular-nums text-ink">
                <span className="block" data-reading-target={key === "institution" ? "trading-total" : undefined}>
                  <ChangeText value={total}>{formatShares(total)}</ChangeText>
                </span>
                <span className="block text-2xs font-normal text-muted" data-reading-target={key === "institution" ? "trading-latest" : undefined}>
                  {volume ? (
                    <span className="block whitespace-nowrap">
                      하루 평균 거래량의 {Math.round((Math.abs(total) / volume) * 100).toLocaleString("ko-KR")}%
                    </span>
                  ) : null}
                  <span className="block whitespace-nowrap">
                    <Stat label="마지막 날" value={<ChangeText value={latest}>{formatShares(latest)}</ChangeText>} inline />
                  </span>
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="text-2xs text-muted">
        <TermLabel term="net_buy" /> 수량(주), {supply[0].date.replaceAll("-", ".")} ~ {supply[supply.length - 1].date.replaceAll("-", ".")}
      </div>
      <Why>누가 사고팔았는지를 하루 거래량과 견줘 보면 움직임이 큰지 작은지 알 수 있어요.</Why>
      <details className="disclosure">
        <summary>계산 근거</summary>
        <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0 text-xs font-normal text-muted">
          <li>순매수 합계 = 최근 {supply.length}영업일 동안 투자자별로 산 주식 수 − 판 주식 수, 기타법인 제외</li>
          <li>{volume
            ? `하루 평균 거래량 대비 = |순매수 합계| ÷ 같은 기간 하루 평균 거래량(${formatShares(Math.round(volume)).replace(/^\+/, "")})`
            : "같은 기간 거래량 기록이 없어 거래량 대비 비율은 빼고 보여 줘요."}</li>
        </ul>
      </details>
    </>
  );
}
