"use client";

import { useId, useState } from "react";
import ChangeText from "@/app/components/change-text";
import { Stat, StatRow } from "@/app/components/stat";
import { formatSignedPercent } from "@/lib/display";
import type { Correction, PriceResult, PriceSnapshot } from "@/lib/decision-review/model";
import { dateText } from "./review-fields";

const PRICE_REASONS: Record<string, string> = {
  no_rows: "연결할 가격 자료가 아직 없어요.",
  no_new_observation: "기록 이후 새 종가가 아직 없어요.",
  baseline_unavailable: "기록할 때 저장한 종가가 없어 가격 변화를 비교할 수 없어요.",
  outside_coverage: "현재 자료가 당시 거래일까지 포함하지 않아 비교할 수 없어요.",
  missing_observation: "같은 기간의 종가를 모두 확인할 수 없어요.",
  no_trade_observation: "비교할 날짜의 실제 거래가 확인되지 않아요.",
  invalid_range: "기록 이후의 거래일을 확인할 수 없어요.",
  user_skipped: "이번 기록에는 가격 자료를 연결하지 않았어요.",
  benchmark_contract_pending: "같은 기간의 코스피 자료는 준비 중이에요.",
};

function priceIssue(price: { status: "missing" | "error"; reason: string }) {
  return price.status === "error" ? "가격 자료를 읽지 못했어요." : PRICE_REASONS[price.reason] ?? "비교할 가격 자료가 아직 없어요.";
}

const formatWon = (value: number) => `${value.toLocaleString("ko-KR")}원`;

export function PricePreview({ price, skip, onSkip, onReload }: {
  price: PriceSnapshot;
  skip: boolean;
  onSkip: (skip: boolean) => void;
  onReload: () => void;
}) {
  return (
    <details className="disclosure">
      <summary>저장할 가격 자료</summary>
      <div className="grid gap-2 pt-2">
        {price.status === "available" ?
          <p className="text-sm text-body">{dateText(price.trade_date)} 수정종가 {formatWon(price.close)}</p> :
          <p className="text-sm text-body">{priceIssue(price)}</p>}
        {price.status === "error" && <button type="button" className="btn-text justify-self-start" onClick={onReload}>가격 자료 다시 확인</button>}
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={skip} onChange={(event) => onSkip(event.currentTarget.checked)} />
          이번에는 가격 자료 빼기
        </label>
      </div>
    </details>
  );
}

export function PriceMovement({ result, original, correction, stockName, embedded = false, children }: {
  result: PriceResult | null;
  original: PriceSnapshot;
  correction?: Correction;
  stockName: string;
  embedded?: boolean;
  children?: React.ReactNode;
}) {
  const contentId = useId();
  const [expanded, setExpanded] = useState(false);
  const effective = correction?.price_result ?? result;
  const calculation = effective?.status === "available" && (
    <div className="grid gap-2 pt-2">
      <p className="text-sm text-body">
        같은 가격 자료에서 시작 종가 {formatWon(effective.start_close)}와 끝 종가 {formatWon(effective.end_close)}를 비교해요.
        (끝 종가 ÷ 시작 종가 − 1) × 100으로 계산하고 소수 첫째 자리까지 표시해요.
      </p>
      {effective.benchmark.status === "available" && <p className="text-sm text-body">
        코스피도 같은 두 거래일의 종가를 사용해요. 차이는 반올림하기 전 두 변화율을 빼서 구해요.
      </p>}
      <p className="text-xs text-muted">{effective.source === "가상 자료" ? "출처, 비교형 예시 자료" : "출처, Take a Look 게시 수정종가"}</p>
      {effective.published_at && <p className="text-xs text-muted">자료 게시일, {dateText(effective.published_at)}</p>}
    </div>
  );
  return (
    <section className={embedded ? "grid" : "surface p-6"}>
      {embedded ? <h4 className="font-semibold">가격 변화</h4> : (
        <button type="button" className="flex min-h-11 w-full items-center justify-between gap-2 text-left text-xl font-semibold"
          aria-controls={contentId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          가격 변화
          <span aria-hidden="true" className={`size-2 rotate-45 border-muted ${expanded ? "border-t border-l" : "border-r border-b"}`} />
        </button>
      )}
      <div id={contentId} hidden={!embedded && !expanded}>
        <div className="grid gap-4 pt-3">
          <p className="text-sm text-body">종가의 변화만 비교해요. 계좌 수익률, 매매 성적 또는 판단 점수로 쓰지 않아요.</p>
          {original.status === "available" && <p className="text-sm text-body">
            기록 당시 {dateText(original.trade_date)} 수정종가 {formatWon(original.close)}
          </p>}
          {effective?.status === "available" ? (
            <>
              <p className="text-sm tabular-nums text-body">{dateText(effective.start_date)} ~ {dateText(effective.end_date)} 종가 기준</p>
              <StatRow>
                <Stat label={`${stockName} 가격 변화`} value={<ChangeText value={effective.change_percent} precision={1}><span>{formatSignedPercent(effective.change_percent)}</span></ChangeText>} />
                {effective.benchmark.status === "available" && (
                  <>
                    <Stat label="코스피 가격 변화" value={<ChangeText value={effective.benchmark.change_percent} precision={1}><span>{formatSignedPercent(effective.benchmark.change_percent)}</span></ChangeText>} />
                    <Stat label="코스피와 차이" value={`${displayChange(effective.change_percent - effective.benchmark.change_percent).toFixed(1)}%p`} />
                  </>
                )}
              </StatRow>
              {effective.benchmark.status !== "available" && <p className="text-sm text-body">{priceIssue(effective.benchmark)}</p>}
              {embedded ? (
                <div>
                  <p className="font-medium">계산 근거</p>
                  {calculation}
                </div>
              ) : (
                <details className="disclosure">
                  <summary>계산 근거</summary>
                  {calculation}
                </details>
              )}
            </>
          ) : <p className="text-sm text-body">{effective ? priceIssue(effective) : "점검을 저장하면 비교할 가격 자료를 확인할 수 있어요."}</p>}
          {correction && (
            <div className="grid gap-2">
              <p className="font-medium">가격 정정 내역</p>
              <p className="text-sm text-body">{dateText(correction.corrected_at)}, {correction.correction_reason}</p>
              {result?.status === "available" && <p className="text-sm text-body">
                처음 비교에 쓴 종가는 {formatWon(result.start_close)}와 {formatWon(result.end_close)}였어요.
              </p>}
            </div>
          )}
          {children}
        </div>
      </div>
    </section>
  );
}

const displayChange = (value: number) => Number(value.toFixed(1)) || 0;
