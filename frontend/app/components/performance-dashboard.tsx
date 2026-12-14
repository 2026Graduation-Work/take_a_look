"use client";

import { useState } from "react";
import DisclaimerFooter from "./disclaimer-footer";
import LabelRows from "./label-rows";
import MarketDetail from "./market-detail";
import Segmented from "./segmented";
import AccountControls from "./account-controls";
import BrandHeader from "./brand-header";
import {
  METRICS,
  AUC_ABILITY,
  AUC_DEFINITION,
  aucPairs,
  PROFILE_LABEL,
  deltaOutcome,
  formatAucDelta,
  formatDeltaValue,
  formatMetricValue,
  type DeltaOutcome,
  type MetricDefinition,
} from "@/lib/performance-display";
// 11/25 #447 수익률 기준 비교(B − A), 정본 docs/research/e0-baseline/ic_comparison.csv. 같은 OOS 예측이라 이 JSON과 기간이 같다
const RANK_IC_DELTA = "4주 +0.0003, 1주 -0.0006";
const RANK_IC_DEFINITION = "같은 날 종목들을 모델 점수 순서와 실제 수익률 순서로 줄 세웠을 때 얼마나 비슷한지예요. 두 기간 모두 차이가 우연히 생길 수 있는 범위 안이라(월 단위 부트스트랩 t 0.93, -1.96, 채택 기준 t 2 이상) 개선으로 보지 않았어요.";
import type { ComparisonDeltaRow, ComparisonProfile, ComparisonResults, ComparisonSample } from "@/lib/performance-types";
import type { InvestorProfileSummary } from "@/lib/types";

interface PerformanceDashboardProps {
  data: ComparisonResults;
  isSample: boolean;
  conclusion: string;
  profile: InvestorProfileSummary;
}

const plain = (text: string) => text.replaceAll(" \u00b7 ", ", ").replaceAll("\u00b7", ", ");

const SAMPLE_LABEL: Record<ComparisonSample, string> = {
  all: "전체 테스트 구간",
  volatile_top_20pct: "고변동일 상위 20%",
};

const RETURN_METRIC = METRICS.find((metric) => metric.key === "cumulative_return")!;

const GROUPS: { title: string; keys: MetricDefinition["key"][] }[] = [
  { title: "분류 성능", keys: ["auc"] },
  { title: "확률 보정", keys: ["calibration_brier", "calibration_ece"] },
  { title: "백테스트", keys: ["sharpe", "mdd", "cumulative_return", "trade_count"] },
];

const OUTCOME_WORD: Record<DeltaOutcome, string> = {
  improved: "개선",
  worsened: "저하",
  unchanged: "동일",
  neutral: "",
  unavailable: "미산출",
};

const DESIGN: [string, string][] = [
  ["모델", "LightGBM 분류 모델이 하락, 중립, 상승 중 하나를 골라요. A/B 모두 설정이 같아요."],
  ["정답(라벨)", "4주 모델은 20거래일, 1주 모델은 5거래일 안에 위아래 기준선 중 어느 쪽에 먼저 닿는지예요."],
  ["A (기준)", "가격과 거래량 지표 161개, 투자자별 매매(수급) 9개로 모두 170개를 넣어요."],
  ["B (비교)", "A에 시장 분위기(심리) 지표 4개를 더해 174개예요. 뉴스 분위기와 설문 점수는 넣지 않았어요."],
  ["같게 둔 것", "종목, 기간 나누기, 무작위 시드, 평가 방법이 모두 같고 바뀐 것은 지표 묶음뿐이에요."],
  ["고변동일", "시장이 크게 흔들린 상위 20% 날만 따로 다시 평가해요."],
];

const SOURCES: [string, string][] = [
  ["시장 지수와 흔들림", "KRX 지수(pykrx), 영업일마다"],
  ["모델 신호와 종가", "LightGBM 게시 배치(앞으로 4주, 1주)"],
  ["누가 사고팔았나", "KRX 투자자별 순매수"],
  ["뉴스 분위기", "NewsAPI.ai 기사를 KR-FinBERT로 하루 단위 분석"],
  ["공시와 재무 상태", "DART 공시와 정기보고서"],
];

export default function PerformanceDashboard({
  data,
  isSample,
  conclusion,
  profile,
}: PerformanceDashboardProps) {
  const [runProfile, setRunProfile] = useState<ComparisonProfile>("stable");
  const [sample, setSample] = useState<ComparisonSample>("all");

  const rows = sample === "all" ? data.four_run_metrics : data.volatile_subsample_metrics;
  const a = rows.find((row) => row.profile === runProfile && row.variant === "A");
  const b = rows.find((row) => row.profile === runProfile && row.variant === "B");
  const delta = data.comparison_deltas.find((row) => row.profile === runProfile && row.sample === sample);
  const both = (format: (row: ComparisonDeltaRow) => string) =>
    (["stable", "aggressive"] as const)
      .map((id) => {
        const row = data.comparison_deltas.find((candidate) => candidate.profile === id && candidate.sample === "all");
        return `${PROFILE_LABEL[id]} ${row ? format(row) : "미산출"}`;
      })
      .join(", ");

  return (
    <div className="min-h-screen w-full">
      {/* 과거 연구 결과라 오늘 시세(시장 바)와 팁 띠는 두지 않는다. 이용 안내, 처리방침과 같은 읽는 화면 */}
      <BrandHeader>
        <AccountControls profile={profile} />
      </BrandHeader>

      <main className="page pb-12 pt-6">
      <div className="page-narrow flex flex-col gap-12">
        <section aria-labelledby="scorecard-title" className="flex flex-col gap-2 px-1">
          <span className="eyebrow">모델 성적표</span>
          <h1 id="scorecard-title" className="text-3xl font-semibold">
            시장 분위기 지표를 더하면 예측이 나아질까요?
          </h1>
          <p className="m-0 text-sm text-body">
            A는 지금 운영 모델과 같은 지표로, B는 여기에 시장 분위기(심리) 지표 4개를 더해 학습했어요. 과거 연도마다 따로 학습해 비교한 연구 결과라, 지금 운영 중인 모델의 성적은 아니에요.
          </p>
          {isSample && (
            <p role="note" className="-mx-1 m-0 mt-2 rounded-md bg-field px-5 py-3 text-sm text-body">
              <strong className="mr-2 font-semibold text-ink">예시 데이터</strong>{conclusion}
            </p>
          )}
          {!isSample && (
            <div className="mt-4 flex flex-col gap-2">
              <p className="m-0 text-xl font-semibold text-ink">{conclusion}</p>
              <LabelRows
                className="tabular-nums"
                rows={[
                  [
                    <span key="auc" className="inline-flex items-center gap-1">
                      {AUC_ABILITY}(AUC)
                      <MarketDetail
                        title="AUC 설명"
                        className="-my-3 inline-flex"
                        label={<><span aria-hidden className="px-1 text-muted">ⓘ</span><span className="sr-only">AUC 설명 보기</span></>}
                      >
                        <p className="m-0">{AUC_DEFINITION}</p>
                      </MarketDetail>
                    </span>,
                    both((row) => formatAucDelta(row.delta_B_minus_A_auc)),
                  ],
                  [
                    <span key="ic" className="inline-flex items-center gap-1">
                      실제 수익률 순서(Rank IC)
                      <MarketDetail
                        title="Rank IC 설명"
                        className="-my-3 inline-flex"
                        label={<><span aria-hidden className="px-1 text-muted">ⓘ</span><span className="sr-only">Rank IC 설명 보기</span></>}
                      >
                        <p className="m-0">{RANK_IC_DEFINITION}</p>
                      </MarketDetail>
                    </span>,
                    RANK_IC_DELTA,
                  ],
                  ["모의 투자 연수익률", both((row) => formatDeltaValue(row.delta_B_minus_A_cumulative_return, RETURN_METRIC))],
                ]}
              />
            </div>
          )}
          {data.experiment && (
            <p className="m-0 text-xs text-muted tabular-nums">
              {data.experiment.start.replaceAll("-", ".")}~{data.experiment.end.replaceAll("-", ".")}, {data.experiment.years.length}개 연도를 해마다 직전 3년 자료로 학습
            </p>
          )}
        </section>

        <section aria-labelledby="compare-title" className="flex flex-col gap-3">
          <h2 id="compare-title" className="px-1 text-xl font-semibold">
            A/B 비교
          </h2>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Segmented
              label="모델"
              value={runProfile}
              options={(["stable", "aggressive"] as const).map((id) => [id, `${PROFILE_LABEL[id]} 모델`])}
              onChange={setRunProfile}
              className="grid flex-1 grid-cols-2"
            />
            <Segmented
              label="표본"
              value={sample}
              options={(["all", "volatile_top_20pct"] as const).map((id) => [id, SAMPLE_LABEL[id]])}
              onChange={setSample}
              className="grid flex-1 grid-cols-2"
            />
          </div>

          <div className="surface overflow-x-auto">
            {/* 좁은 화면은 행마다 카드처럼 쌓는다(.stack-table). display가 바뀌어도 표로 읽히게 역할을 적는다 */}
            <table role="table" className="stack-table w-full border-collapse text-sm tabular-nums sm:min-w-[340px]">
              <thead>
                <tr className="text-xs text-muted">
                  <th className="px-4 py-3 text-left font-medium">지표</th>
                  <th className="px-3 py-3 text-right font-medium">
                    A<span className="block text-2xs font-normal">지표 {a?.feature_count ?? "-"}개</span>
                  </th>
                  <th className="px-3 py-3 text-right font-medium">
                    B<span className="block text-2xs font-normal">지표 {b?.feature_count ?? "-"}개</span>
                  </th>
                  <th className="px-4 py-3 text-right font-medium">B − A</th>
                </tr>
              </thead>
              {GROUPS.map((group) => (
                <tbody key={group.title}>
                  <tr>
                    <th colSpan={4} className="px-4 pb-1 pt-6 text-left text-2xs font-semibold text-muted">
                      {group.title}
                    </th>
                  </tr>
                  {group.keys.map((key) => {
                    const metric = METRICS.find((candidate) => candidate.key === key)!;
                    const value = delta?.[metric.deltaKey] ?? null;
                    const outcome = deltaOutcome(value, metric);
                    return (
                      <tr key={key} role="row">
                        <th role="rowheader" className="px-4 py-3 text-left font-medium text-ink">
                          {metric.label}
                          <span className="block text-2xs font-normal text-muted">
                            {metric.direction === "higher" ? "↑ 높을수록 좋음" : metric.direction === "lower" ? "↓ 낮을수록 좋음" : "참고"}
                          </span>
                        </th>
                        <td role="cell" data-label="A" className="whitespace-nowrap py-3 pl-4 pr-1 text-left text-body sm:px-3 sm:text-right">
                          {a ? formatMetricValue(a[key], metric) : "-"}
                          {key === "auc" && a && <span className="block text-2xs text-muted">{aucPairs(a.auc)}</span>}
                        </td>
                        <td role="cell" data-label="B" className="whitespace-nowrap py-3 pl-4 pr-1 text-left font-medium text-ink sm:px-3 sm:text-right">
                          {b ? formatMetricValue(b[key], metric) : "-"}
                          {key === "auc" && b && <span className="block text-2xs font-normal text-muted">{aucPairs(b.auc)}</span>}
                        </td>
                        <td role="cell" data-label="B − A" className={`whitespace-nowrap py-3 pl-4 pr-1 text-left sm:px-4 sm:text-right ${outcome === "improved" ? "font-semibold text-ink" : "text-muted"}`}>
                          {formatDeltaValue(value, metric)}
                          {OUTCOME_WORD[outcome] && <span className="block text-2xs font-normal">{OUTCOME_WORD[outcome]}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
          {b && (
            <p className="m-0 px-1 text-xs text-muted tabular-nums">
              {SAMPLE_LABEL[sample]}: 관측치 {b.sample_rows.toLocaleString("ko-KR")}건, 거래일 {b.sample_dates.toLocaleString("ko-KR")}일, 실제 상승 비율{" "}
              {(b.positive_rate * 100).toFixed(1)}%
            </p>
          )}
          {data.experiment && <p className="m-0 px-1 text-xs text-muted">
            지표와 상승 비율은 연도별 평균, 관측치, 거래일, 거래 수는 합계예요.
            {sample !== "all" && " 고변동일은 맞히는 능력과 확률만 다시 평가해서 모의 투자 결과는 별도 백테스트 미산출이에요."}
          </p>}
        </section>

        <section aria-labelledby="design-title" className="flex flex-col gap-3">
          <h2 id="design-title" className="px-1 text-xl font-semibold">
            실험 설계
          </h2>
          <Definitions items={data.experiment ? [...DESIGN.filter(([term]) => term !== "고변동일"),
            ["고변동일", plain(data.experiment.volatile_definition)], ["모의 투자 규칙", "상승 점수(0~1) 0.65 이상인 종목을 하루 최대 5개, 다음 날 시가에 사고팔아요. 사고팔 때마다 비용 0.105%를 빼요."],
            ["집계", plain(data.experiment.backtest_scope)], ["한계", plain(data.experiment.limitations)], ["출처", plain(data.experiment.source)]] : DESIGN} />
        </section>

        <section aria-labelledby="metrics-title" className="flex flex-col gap-3">
          <h2 id="metrics-title" className="px-1 text-xl font-semibold">
            지표 정의
          </h2>
          <Definitions
            items={METRICS.filter((metric) => metric.description).map((metric) => [metric.label, metric.description!])}
          />
        </section>
        <section aria-labelledby="sources-title" className="flex flex-col gap-3">
          <h2 id="sources-title" className="px-1 text-xl font-semibold">
            데이터 출처
          </h2>
          <Definitions items={SOURCES} />
        </section>
      </div>
      </main>

      <DisclaimerFooter fixed={false} />
    </div>
  );
}

function Definitions({ items }: { items: [string, string][] }) {
  return (
    <dl className="surface m-0 grid grid-cols-1 gap-x-6 gap-y-2 p-6 sm:grid-cols-[132px_1fr] sm:gap-y-4">
      {items.map(([term, description]) => (
        <div key={term} className="contents">
          <dt className="text-sm font-medium text-ink">{term}</dt>
          <dd className="m-0 pb-2 text-sm text-body sm:pb-0">{description}</dd>
        </div>
      ))}
    </dl>
  );
}
