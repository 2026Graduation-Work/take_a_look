import type { HoldingsIssue } from "@/lib/holdings-rules";
import { formatWeight, PORTFOLIO_CONCENTRATION_ID, TOP_HOLDING_COUNT, type ConcentrationSummary } from "@/lib/portfolio-concentration";
import MarketDetail from "./market-detail";
import { Stat, StatRow } from "./stat";
import TermLabel from "./term-tip";

type SummaryState = ConcentrationSummary | { kind: "loading" } | { kind: "invalid-holdings"; issue: HoldingsIssue };

const MARKET_LABELS = { KOSPI: "코스피", KOSDAQ: "코스닥", unknown: "시장 확인 불가" } as const;
const VOLATILITY_LABELS = {
  below25: "25% 미만",
  from25To60: "25% 이상 60% 미만",
  atLeast60: "60% 이상",
  unknown: "가격 흔들림 확인 불가",
} as const;

function WeightStats<Key extends string>({ labels, weights }: { labels: Record<Key, string>; weights: Record<Key, number> }) {
  return (
    <StatRow>
      {(Object.keys(labels) as Key[])
        .filter((key) => key !== "unknown" || weights[key] > 0)
        .map((key) => <Stat key={key} label={labels[key]} value={formatWeight(weights[key])} />)}
    </StatRow>
  );
}

function closeDate(asOf: Extract<ConcentrationSummary, { kind: "available" }>["asOf"]): string {
  if (!asOf) return "종가 기준일 확인 불가";
  const from = asOf.from.replaceAll("-", ".");
  const to = asOf.to.replaceAll("-", ".");
  return `종가 기준일 ${from === to ? from : `${from}~${to}`}`;
}

function scrollToLinkedSection(section: HTMLElement | null) {
  if (section && window.location.hash === `#${PORTFOLIO_CONCENTRATION_ID}`) section.scrollIntoView();
}

export default function PortfolioConcentration({ summary, source }: { summary: SummaryState; source: string }) {
  if (summary.kind === "empty") return null;

  return (
    <section id={PORTFOLIO_CONCENTRATION_ID} ref={scrollToLinkedSection} aria-labelledby="portfolio-concentration-heading" className="surface flex scroll-mt-32 flex-col gap-6 p-6 sm:scroll-mt-20">
      <h2 id="portfolio-concentration-heading" className="m-0 text-xl font-semibold text-ink">
        내 보유, 어디에 몰려 있나요
      </h2>
      {summary.kind === "loading" ? (
        <p role="status" className="m-0 text-sm text-body">보유 종목 정보를 불러오는 중이에요.</p>
      ) : summary.kind === "invalid-holdings" ? (
        <p className="m-0 text-sm text-body">
          {summary.issue === "duplicate-code"
            ? "같은 종목이 여러 번 저장됐어요. 위 목록에서 수량을 확인하고 한 줄로 정리해 주세요."
            : "저장된 보유 수량을 확인할 수 없어 비중을 계산할 수 없어요."}
        </p>
      ) : <>
        {summary.holdingsCount === 1 && <p className="m-0 text-sm text-body">한 종목만 있어요.</p>}
        {summary.kind === "unavailable" ? (
          <p className="m-0 text-sm text-body">
            종가를 확인할 수 없어 보유 {summary.excludedCount}종목의 비중을 계산할 수 없어요.
          </p>
        ) : summary.kind === "available" && <>
          <div className="flex flex-col gap-2">
            <StatRow>
              {summary.weights.length >= TOP_HOLDING_COUNT && (
                <Stat label={`상위 ${TOP_HOLDING_COUNT}종목 합`} value={formatWeight(summary.topWeight)} />
              )}
              <Stat
                label={
                  <span className="inline-flex items-center">
                    실질 종목 수
                    <MarketDetail
                      title="실질 종목 수 설명"
                      className="-my-3 inline-flex"
                      label={<><span aria-hidden className="px-1">ⓘ</span><span className="sr-only">실질 종목 수 설명 보기</span></>}
                    >
                      <p className="m-0">지금과 같은 정도로 돈이 나뉘도록 종목마다 같은 금액을 넣는다면 몇 종목인지 보여 줘요. 한두 종목의 비중이 클수록 이 숫자는 줄어요.</p>
                    </MarketDetail>
                  </span>
                }
                value={`${summary.effectiveCount.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}종목`}
              />
            </StatRow>
            {summary.comparison && <p className="m-0 text-sm text-body">{summary.comparison}</p>}
            {summary.excludedCount > 0 && (
              <p className="m-0 text-sm text-body">종가가 없는 {summary.excludedCount}종목은 계산에서 뺐어요.</p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <h3 id="portfolio-weight-heading" className="m-0 text-base font-semibold text-ink">종목별 비중</h3>
            <ul aria-labelledby="portfolio-weight-heading" className="m-0 flex list-none flex-col gap-2 p-0">
              {summary.weights.map(({ code, name, weight }) => (
                <li key={code} className="flex flex-col gap-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm text-body">
                    <span className="min-w-0 break-words">{name}</span>
                    <Stat inline label={<span className="sr-only">비중</span>} value={formatWeight(weight)} />
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-track" aria-hidden="true">
                    <div className="h-full rounded-full bg-body" style={{ width: `${weight * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-base font-semibold text-ink">시장별 비중</h3>
            <WeightStats labels={MARKET_LABELS} weights={summary.marketWeights} />
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-base font-semibold text-ink"><TermLabel term="volatility" /> 구간별 비중</h3>
            <WeightStats labels={VOLATILITY_LABELS} weights={summary.volatilityWeights} />
          </div>

          <details className="disclosure">
            <summary>계산 근거</summary>
            <div className="flex flex-col gap-2 text-sm text-body">
              <p className="m-0">수량에 종가를 곱해 종목별 평가금액을 구했어요. 비중은 각 종목의 평가금액을 종가를 확인한 종목의 평가금액 합으로 나눈 값이에요.</p>
              <p className="m-0">실질 종목 수는 각 비중을 제곱해 더한 뒤, 1을 그 합으로 나눈 값이에요.</p>
            </div>
          </details>
          <p className="m-0 text-xs text-body">{closeDate(summary.asOf)}<br />출처 {source}</p>
        </>}
      </>}
    </section>
  );
}
