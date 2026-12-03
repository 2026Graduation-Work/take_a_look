"use client";

import { DISCLOSURE_KIND, TERM_INFO, compareLine } from "@/lib/copy-glossary";
import type { FinancialMetric, FinancialSnapshot, StockInsights } from "@/lib/providers";
import { showLocalAsOf } from "@/lib/market-status";
import FINANCIAL_MEDIANS from "@/lib/financial-medians.json";
import { Conclusion, Unavailable, Why } from "./insight-cards";
import MoreList from "./more-list";
import TermLabel from "./term-tip";

export const oneDecimal = (value: number) => value.toLocaleString("ko-KR", { maximumFractionDigits: 1 });

// DB에 업종 분류가 없어 코스피 중간값과 비교한다(backend value_pipeline/kospi_medians.py가 미리 계산한 JSON).
const MEDIANS: Partial<Record<string, { median: number; count: number }>> = FINANCIAL_MEDIANS.metrics;

export function financialComparison({ key, value, unit }: FinancialMetric): string | null {
  const median = MEDIANS[key]?.median;
  return value === null || median === undefined ? null : compareLine(value, median, FINANCIAL_MEDIANS.basis, unit);
}

export const FINANCIAL_GROUPS = [
  { title: "매출과 이익", readingTarget: "company-earnings" as const, keys: ["revenue_growth", "operating_margin", "roe"] },
  { title: "자산과 빚", readingTarget: "company-debt" as const, keys: ["debt_ratio"] },
  { title: "주가와 비교", readingTarget: "company-valuation" as const, keys: ["per", "pbr"] },
];

export function FinancialPanel({ financial, marketAsOf, readingMetricKey }: { financial: FinancialSnapshot | null; marketAsOf: string; readingMetricKey?: string }) {
  if (!financial) return <Unavailable>이 종목은 아직 재무를 모으지 않아요. 로그인한 계정의 보유 종목이나 관심 종목에 넣으면 매주 월요일 오전에 최신 정기보고서로 채워요.</Unavailable>;
  const value = (key: string) => financial.metrics.find((metric) => metric.key === key)?.value;
  const roe = value("roe");
  const debt = value("debt_ratio");
  const groups = FINANCIAL_GROUPS.map(({ title, readingTarget, keys }) => ({
    title,
    readingTarget,
    metrics: financial.metrics.filter(({ key }) => keys.includes(key)),
  }));
  const otherMetrics = financial.metrics.filter(({ key }) => !FINANCIAL_GROUPS.some(({ keys }) => keys.includes(key)));
  const visibleGroups = otherMetrics.length ? [...groups, { title: "기타 재무 지표", readingTarget: undefined, metrics: otherMetrics }] : groups;
  return (
    <>
      {roe != null && debt != null && (
        <Conclusion>
          자기 돈 대비 1년에 <strong className="font-semibold">{oneDecimal(Math.abs(roe))}%</strong>를 {roe < 0 ? "잃었고" : "벌었고"}, 빚은
          자기 돈의{" "}
          <strong className="font-semibold">{oneDecimal(debt)}%</strong> 수준이에요.
        </Conclusion>
      )}
      {visibleGroups.filter(({ metrics }) => metrics.length > 0).map(({ title, readingTarget, metrics }, index) => (
        <section key={title} aria-labelledby={`financial-group-${index}`} className="flex flex-col gap-3">
          <h3 id={`financial-group-${index}`} data-reading-target={readingTarget} className="text-lg font-semibold">{title}</h3>
          <dl className="m-0 grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
            {metrics.map((metric) => (
              <div key={metric.key} data-reading-target={metric.key === readingMetricKey ? "company-metric" : undefined} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1">
                <dt className="text-sm text-body">{metric.key in TERM_INFO ? <TermLabel term={metric.key as keyof typeof TERM_INFO} /> : metric.label}</dt>
                <dd className="m-0 text-right text-sm font-semibold tabular-nums text-ink">
                  {metric.value === null ? "확인 불가" : <>{oneDecimal(metric.value)}{metric.unit}</>}
                </dd>
                <dd className="col-span-2 m-0 text-2xs text-muted tabular-nums">
                  {metric.value === null
                    ? metric.note === "negative_earnings" ? "적자라 계산하지 않아요." : "계산할 자료가 모자라요."
                    : financialComparison(metric)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <Why>가격과 별개로 회사의 기초 체력을 코스피 다른 회사들과 견줘 볼 수 있어요.</Why>
      <details className="disclosure">
        <summary>계산 근거</summary>
        <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0 text-xs font-normal text-muted">
          {financial.metrics.map((metric) => (
            <li key={metric.key}>
              <span>{metric.label}</span> = {metric.basis}
            </li>
          ))}
        </ul>
        <p className="m-0 mt-3 text-2xs text-muted">
          재무 {financial.period}{financial.valuationPriceAsOf && showLocalAsOf(financial.valuationPriceAsOf, marketAsOf) && `, PER/PBR 주가 ${financial.valuationPriceAsOf.replaceAll("-", ".")} 종가 기준`}
        </p>
        <p className="m-0 mt-2 text-2xs text-muted tabular-nums">
          비교 기준은 {FINANCIAL_MEDIANS.basis} {FINANCIAL_MEDIANS.companies}개사의 {FINANCIAL_MEDIANS.fiscal_year}년 사업보고서로 계산한 중간값이에요({FINANCIAL_MEDIANS.as_of.replaceAll("-", ".")} 시가총액 기준). 업종 분류가 없어 업종 대신 코스피 전체와 견줘요.
        </p>
      </details>
    </>
  );
}

export function DisclosureList({ disclosures }: { disclosures: StockInsights["disclosures"] }) {
  return (
    <section aria-labelledby="disclosure-title" className="flex flex-col gap-2">
      <h2 id="disclosure-title" className="m-0 text-sm font-medium text-ink">최근 공시</h2>
      {disclosures.length ? (
        <MoreList items={disclosures} label="최근 공시" render={(item) => (
          <li key={item.rceptNo} className="flex flex-col">
            <a
              href={`https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${item.rceptNo}`}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-11 items-center text-sm text-ink hover:underline"
            >
              {item.title}
            </a>
            <span className="text-2xs text-muted tabular-nums">
              {item.filedOn.replaceAll("-", ".")}<span className="ml-3">{(DISCLOSURE_KIND[item.kind] ?? DISCLOSURE_KIND.other).label}</span>
            </span>
          </li>
        )} />
      ) : (
        <p className="m-0 text-sm text-muted">최근 90일 안에 올라온 공시가 없어요.</p>
      )}
    </section>
  );
}
