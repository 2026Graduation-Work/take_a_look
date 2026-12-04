"use client";

import { DISCLOSURE_KIND } from "@/lib/copy-glossary";
import { COMPANY_FINANCIAL_GROUPS, financialConclusion, financialMetricDisplay } from "@/lib/financial-groups";
import FINANCIAL_MEDIANS from "@/lib/financial-medians.json";
import { showLocalAsOf } from "@/lib/market-status";
import type { FinancialSnapshot, StockInsights } from "@/lib/providers";
import { Conclusion, Unavailable, Why } from "./insight-cards";
import MoreList from "./more-list";
import { Stat, StatRow } from "./stat";
import TermLabel from "./term-tip";

export const FINANCIAL_GROUPS = COMPANY_FINANCIAL_GROUPS.map(({ readingTarget, sections }) => ({
  readingTarget,
  keys: sections.flatMap<string>(({ keys }) => keys),
}));

export function FinancialPanel({ financial, marketAsOf, readingMetricKey }: { financial: FinancialSnapshot | null; marketAsOf: string; readingMetricKey?: string }) {
  if (!financial) return <Unavailable>이 종목은 아직 재무를 모으지 않아요. 로그인한 계정의 보유 종목이나 관심 종목에 넣으면 매주 월요일 오전에 최신 정기보고서로 채워요.</Unavailable>;

  const groups = COMPANY_FINANCIAL_GROUPS.map(({ readingTarget, sections }) => ({
    readingTarget,
    sections: sections.map((section) => ({
      ...section,
      metrics: section.keys.flatMap((key) => {
        const metric = financial.metrics.find((item) => item.key === key);
        return metric ? [{ ...metric, key }] : [];
      }),
    })).filter(({ metrics }) => metrics.length > 0),
  })).filter(({ sections }) => sections.length > 0);
  if (!groups.length) return <Unavailable>지금은 재무 지표를 확인하기 어려워요. 회사가 공개한 자료는 최근 공시에서 찾아볼 수 있어요.</Unavailable>;

  const priceDate = financial.valuationPriceAsOf;
  return (
    <>
      <div className="flex flex-col gap-6">
        {groups.map(({ readingTarget, sections }) => {
          const earnings = readingTarget === "company-earnings";
          return (
            <div key={readingTarget} data-reading-target={earnings ? readingTarget : undefined} className={earnings ? "grid items-start gap-x-4 gap-y-6 sm:grid-cols-2 max-sm:[@media(max-height:48rem)]:[&.driver-active-element]:grid-cols-2 max-sm:[@media(max-height:48rem)]:[&.driver-active-element_details]:hidden" : undefined}>
              {sections.map(({ id, title, metrics }) => (
                <section key={id} aria-labelledby={`financial-group-${id}`} className="flex min-w-0 flex-col gap-2">
                  <h3 id={`financial-group-${id}`} data-reading-target={earnings ? undefined : readingTarget} className="m-0 text-lg font-semibold">{title}</h3>
                  <Conclusion>{financialConclusion(id, metrics)}</Conclusion>
                  <StatRow>
                    {metrics.map((metric) => {
                      const { value, comparison } = financialMetricDisplay(metric);
                      return (
                        <div key={metric.key} data-reading-target={metric.key === readingMetricKey ? "company-metric" : undefined}>
                          <Stat
                            label={<TermLabel term={metric.key} />}
                            value={value}
                            comparison={value === null
                              ? metric.note === "negative_earnings" ? "적자라 계산하지 않아요." : "계산할 자료가 모자라요."
                              : comparison ?? undefined}
                          />
                        </div>
                      );
                    })}
                  </StatRow>
                  <details className="disclosure">
                    <summary>계산 근거</summary>
                    <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0 text-xs font-normal text-muted tabular-nums">
                      {metrics.map(({ key, label, basis }) => <li key={key}>{label} = {basis}</li>)}
                    </ul>
                    <p className="m-0 mt-3 text-2xs text-muted tabular-nums">DART 정기보고서, {financial.period}</p>
                    {id === "valuation" && priceDate && showLocalAsOf(priceDate, marketAsOf) && (
                      <p className="m-0 mt-2 text-2xs text-muted tabular-nums">PER/PBR 주가 {priceDate.replaceAll("-", ".")} 종가 기준</p>
                    )}
                    <p className="m-0 mt-2 text-2xs text-muted tabular-nums">
                      {FINANCIAL_MEDIANS.basis} {FINANCIAL_MEDIANS.companies}개사의 {FINANCIAL_MEDIANS.fiscal_year}년 사업보고서에서 지표별로 계산할 수 있는 값을 모아 중간값을 구했어요.
                      {id === "valuation" && ` 시가총액은 ${FINANCIAL_MEDIANS.as_of.replaceAll("-", ".")} 기준이에요.`}
                    </p>
                    {metrics.some(({ key, value }) => key === "roe" && value !== null) && (
                      <p className="m-0 mt-2 text-2xs text-muted">
                        코스피 중간값에 쓰는 자기자본 수익률은 전체 순이익 ÷ 평균 자본총계예요. 종목 값은 지배주주 기준이나 기말 자본을 쓸 수 있어 중간값 비교를 생략했어요.
                      </p>
                    )}
                  </details>
                </section>
              ))}
            </div>
          );
        })}
      </div>
      <Why>코스피 중간값으로 여러 업종의 회사들과 견줘 볼 수 있어요.</Why>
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
