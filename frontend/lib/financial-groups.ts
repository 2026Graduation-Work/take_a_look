import type { CompanyReadingGroup } from "./evidence-reading.ts";
import FINANCIAL_MEDIANS from "./financial-medians.json" with { type: "json" };
import type { FinancialMetric } from "./providers/index.ts";

export const COMPANY_FINANCIAL_GROUPS = [
  {
    readingTarget: "company-earnings",
    sections: [
      { id: "profitability", title: "수익성", keys: ["operating_margin", "roe"] },
      { id: "growth", title: "성장성", keys: ["revenue_growth"] },
    ],
  },
  {
    readingTarget: "company-debt",
    sections: [{ id: "stability", title: "안정성", keys: ["debt_ratio"] }],
  },
  {
    readingTarget: "company-valuation",
    sections: [{ id: "valuation", title: "가치", keys: ["per", "pbr"] }],
  },
] as const satisfies readonly {
  readingTarget: CompanyReadingGroup;
  sections: readonly {
    id: string;
    title: string;
    keys: readonly (keyof typeof FINANCIAL_MEDIANS.metrics)[];
  }[];
}[];

type FinancialSection = (typeof COMPANY_FINANCIAL_GROUPS)[number]["sections"][number];
type FinancialGroupId = FinancialSection["id"];
type FinancialMetricKey = FinancialSection["keys"][number];

const NO_CHANGE = 0;
const DEBT_EQUALS_EQUITY = 100;
const PRICE_EQUALS_BOOK = 1;
const STORED_METRIC_FRACTION_DIGITS = 4;
const STORED_METRIC_SCALE = 10 ** STORED_METRIC_FRACTION_DIGITS;
const MEDIAN_TOLERANCE_PERCENT = 10;
const MEDIANS: Partial<Record<string, { median: number }>> = FINANCIAL_MEDIANS.metrics;
const DISPLAY_NUMBER = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1, signDisplay: "negative" });

const oneDecimal = (value: number) => DISPLAY_NUMBER.format(value);

export function financialMetricDisplay({ key, value, unit }: FinancialMetric): { value: string | null; comparison: string | null } {
  if (value === null) return { value: null, comparison: null };

  let shownValue = oneDecimal(value);
  const median = MEDIANS[key]?.median;
  if (key === "roe" || median === undefined) return { value: `${shownValue}${unit}`, comparison: null };
  if (key === "debt_ratio" && value < NO_CHANGE) {
    return {
      value: `${shownValue}${unit}`,
      comparison: `${FINANCIAL_MEDIANS.basis} 중간값을 구할 때는 자기 돈이 0보다 큰 회사만 넣어서 이 부채비율과 비교하기 어려워요.`,
    };
  }

  const scaledValue = Math.round(value * STORED_METRIC_SCALE);
  const scaledMedian = Math.round(median * STORED_METRIC_SCALE);
  let shownMedian = oneDecimal(median);
  if (scaledValue !== scaledMedian) {
    for (let digits = 2; digits <= STORED_METRIC_FRACTION_DIGITS && shownValue === shownMedian; digits++) {
      const formatter = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: digits, signDisplay: "negative" });
      shownValue = formatter.format(value);
      shownMedian = formatter.format(median);
    }
  }

  const reference = `${FINANCIAL_MEDIANS.basis} 중간값 ${shownMedian}${unit}`;
  const similar = Math.abs(scaledValue - scaledMedian) * 100 <= Math.abs(scaledMedian) * MEDIAN_TOLERANCE_PERCENT;
  const comparison = similar
    ? `${reference}와 비슷해요.`
    : `${reference}보다 ${scaledValue > scaledMedian ? "높아요" : "낮아요"}.`;
  return { value: `${shownValue}${unit}`, comparison };
}

function compareDisplayed(value: number, boundary: number, copy: { below: string; equal: string; above: string }): string {
  if (oneDecimal(value) === oneDecimal(boundary)) return copy.equal;
  return value < boundary ? copy.below : copy.above;
}

export function financialConclusion(groupId: FinancialGroupId, metrics: readonly FinancialMetric[]): string {
  const metric = (key: FinancialMetricKey) => metrics.find((item) => item.key === key);

  switch (groupId) {
    case "profitability": {
      const margin = metric("operating_margin")?.value;
      if (margin != null) {
        const amount = oneDecimal(Math.abs(margin));
        if (amount === oneDecimal(NO_CHANGE)) return "표시한 영업이익률은 0%예요.";
        return margin < NO_CHANGE
          ? `매출 100원당 본업에서 약 ${amount}원의 손실이 났어요.`
          : `매출 100원당 본업에서 약 ${amount}원의 이익을 남겼어요.`;
      }
      const roe = metric("roe")?.value;
      if (roe != null) return "영업이익률 자료가 없어 자기자본 수익률만 확인할 수 있어요.";
      return "영업이익률과 자기자본 수익률을 확인할 수 없어요.";
    }
    case "stability": {
      const debt = metric("debt_ratio")?.value;
      if (debt == null) return "빚과 자기 돈의 크기를 비교할 자료가 없어요.";
      if (debt < NO_CHANGE) return "이 부채비율로는 빚과 자기 돈의 크기를 비교하기 어려워요.";
      return compareDisplayed(debt, DEBT_EQUALS_EQUITY, {
        below: "빚이 자기 돈보다 적어요.",
        equal: "빚이 자기 돈과 비슷한 규모예요.",
        above: "빚이 자기 돈보다 많아요.",
      });
    }
    case "growth": {
      const growth = metric("revenue_growth")?.value;
      if (growth == null) return "지난해 같은 기간의 매출과 비교할 자료가 없어요.";
      return compareDisplayed(growth, NO_CHANGE, {
        below: "매출이 지난해 같은 기간보다 줄었어요.",
        equal: "표시한 매출 증가율은 0%예요.",
        above: "매출이 지난해 같은 기간보다 늘었어요.",
      });
    }
    case "valuation": {
      const pbr = metric("pbr")?.value;
      if (pbr != null) return compareDisplayed(pbr, PRICE_EQUALS_BOOK, {
        below: "주가가 주당 순자산보다 낮아요.",
        equal: "주가가 주당 순자산과 비슷해요.",
        above: "주가가 주당 순자산보다 높아요.",
      });
      const per = metric("per");
      if (per) {
        const { comparison } = financialMetricDisplay(per);
        if (comparison) return `이익 대비 주가는 ${comparison}`;
        if (per.note === "negative_earnings") return "적자라 이익 대비 주가를 계산할 수 없어요.";
      }
      return "주가를 이익이나 순자산과 비교할 자료가 없어요.";
    }
  }
}
