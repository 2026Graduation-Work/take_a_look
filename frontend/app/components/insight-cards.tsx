"use client";

import type { ReactNode } from "react";
import { checkpointReason, TERM } from "@/lib/copy-glossary";
import type { classifyBit } from "@/lib/profiling/bit";
import { checkpointItems, selectNudges } from "@/lib/profiling/nudges";
import { combinedProvenance, toNudgeMarket, type HoldingWeight, type StockInsights } from "@/lib/providers";
import type { DataProvenance, StockDetail } from "@/lib/types";
import MarketDetail from "./market-detail";
import { SourceTable } from "./source-line";

export function Why({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 text-xs text-muted">
      <span>왜 봐야 하나요? </span>
      {children}
    </p>
  );
}

export function Unavailable({ children }: { children: ReactNode }) {
  return <p className="m-0 text-sm text-muted">{children}</p>;
}

export function Checkpoints({
  bit,
  detail,
  insights,
  holdings,
  extra,
}: {
  bit: ReturnType<typeof classifyBit> | null;
  detail: StockDetail;
  insights: StockInsights;
  holdings: HoldingWeight[];
  extra: { text: string; reason: string } | null;
}) {
  const market = toNudgeMarket(detail, insights, holdings);
  const nudges = bit && market ? selectNudges(bit, market) : [];
  const items = checkpointItems(nudges, extra?.text ?? null);
  const reasonOf = (key: string) => {
    if (key === "risk") return extra?.reason;
    const nudge = nudges.find(({ id }) => id === key);
    return nudge && market ? checkpointReason(nudge, market) : undefined;
  };

  // 결론 한 줄씩만 보이고, 왜 표시했는지는 ⓘ 안에 둔다(11/27 사용자 피드백: 내용 단순화)
  return (
    <section aria-labelledby="checkpoint-title" className="surface flex min-w-0 flex-col gap-3 p-4 sm:p-6">
      <h2
        id="checkpoint-title"
        data-bit-type={bit ? (bit.lowConfidence ? "low_confidence" : bit.type) : undefined}
        className="text-xl font-semibold"
      >
        나에게 해당하는 확인 사항
      </h2>
      {!bit && <Unavailable>성향을 진단하면 나에게 맞춘 확인 사항을 볼 수 있어요.</Unavailable>}
      {bit?.lowConfidence && <Unavailable>설문 응답이 서로 엇갈려 참고로만 봐 주세요.</Unavailable>}
      {items.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {items.map((item) => {
            const reason = reasonOf(item.key);
            return (
              <li key={item.key} data-nudge={item.key} className="text-base text-ink">
                {item.text}
                {reason && (
                  <MarketDetail title="표시한 이유" className="inline-flex align-middle"
                    label={<><span aria-hidden className="px-2 text-muted">ⓘ</span><span className="sr-only">표시한 이유 보기</span></>}>
                    <p className="m-0">{reason}</p>
                  </MarketDetail>
                )}
                {item.key === "N05" && <span className="block text-xs text-muted">매도 지시가 아님</span>}
              </li>
            );
          })}
        </ul>
      ) : bit && (
        <Unavailable>{market
          ? "지금 이 종목에서 따로 확인할 점은 없어요."
          : "이 종목은 확인 사항을 고르는 데 필요한 데이터가 아직 없어요."}</Unavailable>
      )}
    </section>
  );
}

export function Conclusion({ children, readingTarget }: { children: ReactNode; readingTarget?: "news-summary" }) {
  return <p data-reading-target={readingTarget} className="m-0 text-base text-ink">{children}</p>;
}

export function SourceList({ detail, insights }: { detail: StockDetail; insights: StockInsights }) {
  const { provenance: p } = insights;
  const shown = (data: unknown, provenance: DataProvenance) => (data ? provenance : null);
  const rows: [string, DataProvenance | null][] = [
    ["주가", detail.priceProvenance ?? detail.provenance],
    ["모델 신호와 근거", detail.provenance],
    [TERM.sentiment, shown(insights.sentiment, p.sentiment)],
    ["최근 24시간 뉴스", shown(insights.liveSentiment, p.liveSentiment)],
    [TERM.supply, shown(insights.supply, p.supply)],
    [TERM.financial, shown(insights.financial, p.financial && insights.financial?.filing
      ? { ...p.financial, source: `${p.financial.source}, ${insights.financial.filing}` } : p.financial)],
    ["최근 공시", insights.disclosures.length
      ? { kind: "real", source: "DART 전자공시(제목과 날짜만 저장, 유형은 제목 규칙으로 분류)", asOf: insights.disclosures[0].filedOn }
      : null],
    [TERM.contribution, p.contributions],
    ...(insights.psychology
      ? ([["가격 흐름으로 본 분위기", insights.psychology.provenance]] as [string, DataProvenance][])
      : []),
    [
      "확인할 것",
      combinedProvenance(
        detail.provenance,
        ...[shown(insights.supply, p.supply), shown(insights.sentiment, p.sentiment)].filter((item) => item !== null),
      ),
    ],
  ];
  return (
    <SourceTable rows={rows}>
      {detail.priceProvenance?.source.includes("수정주가") && (
        <p className="col-span-2 m-0 mt-1 text-xs text-muted">
          주가는 수정주가예요. 그 뒤에 있었던 배당과 주식 나눔을 반영해 과거 가격을 다시 계산한 값이라, 그날 실제로 거래된
          가격과 조금 다를 수 있어요. 가격 흐름과 등락률을 비교하기에는 이 방식이 정확해요.
        </p>
      )}
    </SourceTable>
  );
}
