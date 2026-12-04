"use client";

import { PSYCHOLOGY_NOTE, SIGNAL_WORD, psychologyReason } from "@/lib/copy-glossary";
import { contributionPercent, contributionWord } from "@/lib/display";
import { featureDescription } from "@/lib/featureLabels";
import type { StockInsights } from "@/lib/providers";
import { PSYCHOLOGY_SCALE } from "@/lib/profiling/axis-scale";
import type { ChartSnapshot } from "@/lib/chart-public";
import type { PredictionReason } from "@/lib/types";
import { Conclusion, Unavailable, Why } from "./insight-cards";
import MarketDetail from "./market-detail";
import StageBar from "./stage-bar";

function copula(word: string): string {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 ? "이에요" : "예요";
}

export function contributionTargetWord(space: ChartSnapshot["inference"]["contribution_space"] | undefined) {
  const classes = {
    class_0_raw_margin: SIGNAL_WORD.down,
    class_1_raw_margin: SIGNAL_WORD.flat,
    class_2_raw_margin: SIGNAL_WORD.up,
  };
  return space ? classes[space] : null;
}

export function ContributionPanel({
  space,
  features,
  total,
  reasons,
}: {
  features?: ChartSnapshot["inference"]["features"];
  space?: ChartSnapshot["inference"]["contribution_space"];
  total?: number;
  reasons: PredictionReason[];
}) {
  const target = contributionTargetWord(space);
  if (!target || !features?.length) {
    if (!reasons.length) return <Unavailable>이 예측에 연결된 근거 데이터가 없어요.</Unavailable>;
    return (
      <>
        <Conclusion>
          모델이 가장 크게 본 근거는 &lsquo;{reasons[0].title}&rsquo;예요.
        </Conclusion>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {reasons.map((reason, index) => (
            <li key={`${reason.title}:${index}`} className="flex gap-3">
              <span className="flex-none text-sm text-muted tabular-nums">{index + 1}</span>
              <span className="flex flex-col gap-1">
                <span className="text-sm text-ink">{reason.title}</span>
                <span className="text-xs text-muted">
                  {reason.detail}, {reason.sourceLabel}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <Why>신호가 한 가지 근거에 쏠렸는지 보고, 그 근거가 내 판단과 맞는지 견줘 볼 수 있어요.</Why>
      </>
    );
  }
  const top = features[0];
  const shown = features.slice(0, 3);
  const max = Math.max(...shown.map(feature => Math.abs(feature.contribution))) || 1;

  return (
    <>
      <Conclusion>
        모델의{" "}
        <strong className="font-semibold" style={{ color: target === SIGNAL_WORD.down ? "var(--color-down)" : target === SIGNAL_WORD.up ? "var(--color-up)" : "var(--color-ink)" }}>
          {target}
        </strong>{" "}
        점수에 영향을 준 주요 항목은 &lsquo;{top.label_ko}&rsquo;{copula(top.label_ko)}.
      </Conclusion>
      <p className="m-0 text-xs text-muted">영향이 큰 항목 중 {shown.length}개를 보여줘요.</p>
      <ul data-reading-target="model-bars" className="m-0 flex list-none flex-col gap-4 p-0">
        {shown.map((feature) => {
          const up = feature.contribution > 0;
          const color = !up || target === SIGNAL_WORD.flat ? "var(--color-muted)" : target === SIGNAL_WORD.down ? "var(--color-down)" : "var(--color-up)";
          return (
            <li key={feature.name} className="flex flex-col gap-2" data-model-feature={feature.name}>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <MarketDetail
                  hover
                  title={`${feature.label_ko} 설명`}
                  className="-my-3 inline-flex flex-none"
                  label={<><span className="whitespace-nowrap text-left text-sm font-medium text-ink">{feature.label_ko}</span><span aria-hidden className="px-1 text-muted">ⓘ</span><span className="sr-only"> 설명 보기</span></>}
                >
                  <p className="m-0">{featureDescription(feature.name)}</p>
                </MarketDetail>
                <span className="ml-auto max-w-[55%] text-right text-xs text-body">{contributionWord(feature.contribution, target, total)}</span>
              </div>
              <div className="relative h-1.5 rounded-full bg-track" aria-hidden>
                <span className="absolute inset-y-[-3px] left-1/2 w-px bg-line" />
                <span
                  className="absolute inset-y-0 rounded-full"
                  style={{
                    [up ? "left" : "right"]: "50%",
                    width: `${Math.abs(feature.contribution) / max * 50}%`,
                    backgroundColor: color,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <Why>신호가 한 가지 근거에 쏠렸는지 보고, 그 근거가 내 판단과 맞는지 견줘 볼 수 있어요.</Why>
      <details className="disclosure">
        <summary>계산 근거</summary>
        <div className="flex flex-col gap-2">
        {!total && <p className="m-0 text-xs text-muted">전체 항목의 영향 크기 합이 없거나 0이라 비중은 미제공이에요.</p>}
        <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-sm">
          {features.map(feature => (
            <div key={feature.name} className="contents">
              <dt>{feature.label_ko}</dt>
              <dd className="m-0 text-right tabular-nums">{contributionPercent(feature.contribution, total)}</dd>
            </div>
          ))}
        </dl>
        <p className="m-0 whitespace-pre-line text-xs text-muted">{`숫자는 전체 항목에서 해당 항목이 차지하는 영향 비중이며, 확률이나 점수의 증감률은 아니에요.
전체 항목의 절댓값을 더하면 100%예요. 여기서는 일부만 보여 합이 100%가 아닐 수 있어요.
점수를 바꾼 항목은 비중의 크기가 10% 이상이면 ‘크게’, 그보다 작으면 ‘조금’이라고 써요. 막대 길이는 보이는 항목 중 가장 큰 값을 기준으로 비교해요.`}</p>
        </div>
      </details>
    </>
  );
}

export function PricePsychology({ psychology }: { psychology: NonNullable<StockInsights["psychology"]> }) {
  return (
    <section aria-labelledby="price-psychology" className="flex flex-col gap-3">
      <h2 id="price-psychology" className="text-xl font-semibold">{PSYCHOLOGY_SCALE.name}</h2>
      <div data-reading-target="model-price-mood" className="max-w-sm">
        <StageBar axis={PSYCHOLOGY_SCALE} value={psychology.axis} title="최근 가격 흐름" />
      </div>
      <p className="m-0 text-xs text-muted">{PSYCHOLOGY_NOTE}</p>
      <details className="disclosure">
        <summary>계산 근거</summary>
        <p className="m-0 mt-3 text-xs text-muted">{psychologyReason(psychology.axis)}</p>
      </details>
    </section>
  );
}
