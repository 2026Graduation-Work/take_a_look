import { compareLine } from "./copy-glossary.ts";
import type { CompanyReadingGroup } from "./evidence-reading.ts";
import FINANCIAL_MEDIANS from "./financial-medians.json" with { type: "json" };
import type { FinancialMetric } from "./providers/index.ts";

export const COMPANY_FINANCIAL_GROUPS = [
  { id: "profitability", title: "수익성", keys: ["operating_margin", "roe"], readingTarget: "company-earnings" },
  { id: "stability", title: "안정성", keys: ["debt_ratio"], readingTarget: "company-debt" },
  { id: "growth", title: "성장성", keys: ["revenue_growth"], readingTarget: undefined },
  { id: "valuation", title: "가치", keys: ["per", "pbr"], readingTarget: "company-valuation" },
] as const satisfies readonly {
  id: string;
  title: string;
  keys: readonly (keyof typeof FINANCIAL_MEDIANS.metrics)[];
  readingTarget: CompanyReadingGroup | undefined;
}[];

type FinancialGroupId = (typeof COMPANY_FINANCIAL_GROUPS)[number]["id"];
type FinancialMetricKey = (typeof COMPANY_FINANCIAL_GROUPS)[number]["keys"][number];

const NO_CHANGE = 0;
const DEBT_EQUALS_EQUITY = 100;
const PRICE_EQUALS_BOOK = 1;
const MEDIANS: Partial<Record<string, { median: number }>> = FINANCIAL_MEDIANS.metrics;
const DISPLAY_NUMBER = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 1, signDisplay: "negative" });

export const oneDecimal = (value: number) => DISPLAY_NUMBER.format(value);

export function financialComparison({ key, value, unit }: FinancialMetric): string | null {
  const median = MEDIANS[key]?.median;
  return value === null || median === undefined ? null : compareLine(value, median, FINANCIAL_MEDIANS.basis, unit);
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
      if (margin != null) return compareDisplayed(margin, NO_CHANGE, {
        below: "본업의 이익률이 0%보다 낮아요.",
        equal: "표시한 영업이익률은 0%예요.",
        above: "본업의 이익률이 0%보다 높아요.",
      });
      const roe = metric("roe")?.value;
      if (roe != null) return compareDisplayed(roe, NO_CHANGE, {
        below: "자기자본 수익률이 0%보다 낮아요.",
        equal: "표시한 자기자본 수익률은 0%예요.",
        above: "자기자본 수익률이 0%보다 높아요.",
      });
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
        const comparison = financialComparison(per);
        if (comparison) return `이익 대비 주가는 ${comparison}`;
        if (per.note === "negative_earnings") return "적자라 이익 대비 주가를 계산할 수 없어요.";
      }
      return "주가를 이익이나 순자산과 비교할 자료가 없어요.";
    }
  }
}
