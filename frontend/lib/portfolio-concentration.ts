import { stageIndex } from "./profiling/axis-scale.ts";
import { holdingValue } from "./portfolio-value.ts";

export const TOP_HOLDING_COUNT = 2;
export const PORTFOLIO_CONCENTRATION_ID = "portfolio-concentration";

export type HoldingClose =
  | { kind: "missing" }
  | { kind: "available"; value: number; asOf: string | null };

export function holdingClose(quantity: number, close: number | undefined, asOf: string | null): HoldingClose {
  return close !== undefined && holdingValue({ quantity, avgBuyPrice: close }) !== null
    ? { kind: "available", value: close, asOf }
    : { kind: "missing" };
}

type Market = "KOSPI" | "KOSDAQ";
type VolatilityBand = "below25" | "from25To60" | "atLeast60" | "unknown";

export type ConcentrationHolding = {
  code: string;
  name: string;
  quantity: number;
  price: HoldingClose;
  market: Market | null;
  volatilityBand: VolatilityBand;
};

export type ConcentrationSummary = { holdingsCount: number; excludedCount: number } & (
  | { kind: "empty" }
  | { kind: "unavailable" }
  | {
      kind: "available";
      weights: { code: string; name: string; weight: number }[];
      topWeight: number;
      effectiveCount: number;
      marketWeights: Record<Market | "unknown", number>;
      volatilityWeights: Record<VolatilityBand, number>;
      asOf: { from: string; to: string } | null;
      comparison: string | null;
    }
);

export function volatilityBand(annual: number | null): VolatilityBand {
  if (annual === null) return "unknown";
  if (annual < 0.25) return "below25";
  if (annual < 0.6) return "from25To60";
  return "atLeast60";
}

const percent = new Intl.NumberFormat("ko-KR", { style: "percent", maximumFractionDigits: 1 });
const WEIGHT_BOUNDARY_SCALE = 1e12;

export function formatWeight(weight: number): string {
  const scaledWeight = Math.round(weight * WEIGHT_BOUNDARY_SCALE);
  if (weight > 0 && scaledWeight < 0.001 * WEIGHT_BOUNDARY_SCALE) return "0.1% 미만";
  if (scaledWeight > 0.999 * WEIGHT_BOUNDARY_SCALE && weight < 1) return "99.9% 초과";
  return percent.format(weight);
}

function surveyAnswer(ratio: number): string {
  const stage = stageIndex(ratio);
  if (stage < 2) return "폭넓게 나누는 쪽을 골랐고";
  if (stage > 2) return "소수 종목에 모으는 쪽을 골랐고";
  return "나눠 담기와 모아 담기 사이로 답했고";
}

export function summarizeConcentration(
  holdings: readonly ConcentrationHolding[],
  concentrationRatio: number | null,
): ConcentrationSummary {
  const priced = holdings.flatMap(({ price, quantity, ...holding }) =>
    price.kind === "available" ? [{ ...holding, amount: quantity * price.value, asOf: price.asOf }] : [],
  ).sort((a, b) => b.amount - a.amount || a.code.localeCompare(b.code));
  const holdingsCount = holdings.length;
  const excludedCount = holdingsCount - priced.length;
  if (!holdingsCount) return { kind: "empty", holdingsCount, excludedCount };
  if (!priced.length) return { kind: "unavailable", holdingsCount, excludedCount };

  const total = priced.reduce((sum, { amount }) => sum + amount, 0);
  const marketAmounts = { KOSPI: 0, KOSDAQ: 0, unknown: 0 };
  const volatilityAmounts = { below25: 0, from25To60: 0, atLeast60: 0, unknown: 0 };
  const weights = priced.map(({ code, name, amount, market, volatilityBand }) => {
    marketAmounts[market ?? "unknown"] += amount;
    volatilityAmounts[volatilityBand] += amount;
    return { code, name, weight: amount / total };
  });
  const topWeight = priced.slice(0, TOP_HOLDING_COUNT).reduce((sum, { amount }) => sum + amount, 0) / total;
  const sumOfSquaredWeights = weights.reduce((sum, { weight }) => sum + weight ** 2, 0);
  const dates = priced.flatMap(({ asOf }) => asOf === null ? [] : [asOf]).sort();
  const comparisonScope = excludedCount > 0 ? "종가를 확인한 종목 중" : "지금은";

  return {
    kind: "available",
    holdingsCount,
    excludedCount,
    weights,
    topWeight,
    effectiveCount: 1 / sumOfSquaredWeights,
    marketWeights: {
      KOSPI: marketAmounts.KOSPI / total,
      KOSDAQ: marketAmounts.KOSDAQ / total,
      unknown: marketAmounts.unknown / total,
    },
    volatilityWeights: {
      below25: volatilityAmounts.below25 / total,
      from25To60: volatilityAmounts.from25To60 / total,
      atLeast60: volatilityAmounts.atLeast60 / total,
      unknown: volatilityAmounts.unknown / total,
    },
    asOf: dates.length === priced.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
    comparison: concentrationRatio !== null && priced.length >= TOP_HOLDING_COUNT
      ? `설문에서는 ${surveyAnswer(concentrationRatio)}, ${comparisonScope} 상위 ${TOP_HOLDING_COUNT}종목이 ${formatWeight(topWeight)}예요.`
      : null,
  };
}
