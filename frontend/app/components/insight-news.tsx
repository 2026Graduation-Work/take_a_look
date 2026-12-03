"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Line, LineChart, ReferenceArea, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CHART } from "@/lib/chart-colors";
import { CONTEXTUAL_LIVE_NEWS_CODES, DISCLOSURE_KIND, FEW_ARTICLES, LIVE_NEWS_SCOPE, TERM } from "@/lib/copy-glossary";
import { kstDay } from "@/lib/display";
import {
  aggregateSentimentPeriods,
  marketSentimentView,
  sentimentDaysIncludingLive,
  todayLiveSentimentView,
  type MarketSentimentView,
  type SentimentDay,
  type SentimentPeriod,
  type StockInsights,
} from "@/lib/providers";
import DotLegend from "./dot-legend";
import { Conclusion, Unavailable } from "./insight-cards";
import MoreList from "./more-list";

const TOOLTIP_STYLE = { border: `1px solid ${CHART.line}`, borderRadius: 8, fontSize: 12 };

const signed = (value: number, digits = 2) => `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
const sentimentDateLabel = (date: string) => date.replaceAll("-", ".");
const SENTIMENT_DAY_LIMIT = 365;
const SENTIMENT_POINT_PX = 28; // 날짜 글자는 겹치지 않게 Recharts가 건너뛴다
// 경계는 점수 분포가 아니라 읽기 쉬운 고정 구간이다.
function moodColor(score: number): string {
  return score >= 0.1 ? "var(--color-up)" : score <= -0.1 ? "var(--color-down)" : "var(--color-ink)";
}

const moodChartColor = (score: number) => (score >= 0.1 ? CHART.up : score <= -0.1 ? CHART.down : CHART.muted);

export function moodWord(score: number): string {
  if (score >= 0.3) return "긍정적인 편";
  if (score >= 0.1) return "조금 긍정적";
  if (score > -0.1) return "중립에 가까운 편";
  if (score > -0.3) return "조금 부정적";
  return "부정적인 편";
}

export function NewsSentimentPanel({
  insights,
  code,
  sentimentView = marketSentimentView(insights),
}: {
  insights: StockInsights;
  code: string;
  sentimentView?: MarketSentimentView | null;
}) {
  const { sentiment } = insights;
  const [selectedSentimentPeriod, setSelectedSentimentPeriod] = useState<SentimentPeriod>("day");
  const sentimentTimelineRef = useRef<HTMLDivElement | null>(null);
  const [tooltipHost, setTooltipHost] = useState<HTMLDivElement | null>(null);
  const sentimentTabRefs = useRef<Record<SentimentPeriod, HTMLButtonElement | null>>({
    day: null,
    month: null,
    year: null,
  });
  const contextualLive = sentimentView?.basis === "live" && Boolean(code && CONTEXTUAL_LIVE_NEWS_CODES.has(code));
  const todayLive = todayLiveSentimentView(insights);
  const chartLive = selectedSentimentPeriod === "day" ? todayLive : null;
  const sentimentTabs: SentimentPeriod[] = ["day", "month", "year"];
  const periodInput = sentimentDaysIncludingLive(insights)
    .filter(({ date }) => !chartLive || date !== kstDay(Date.parse(chartLive.asOf)));
  const periodDays = aggregateSentimentPeriods(periodInput, selectedSentimentPeriod);
  // ponytail: 점 하나당 SENTIMENT_POINT_PX 폭이라 일별 전체(10년, 약 3,700점)는 너무 넓다. 필요하면 가상 스크롤로.
  const chartDays = selectedSentimentPeriod === "day" ? periodDays.slice(-SENTIMENT_DAY_LIMIT) : periodDays;
  const chartPoints = chartDays.length + (chartLive ? 1 : 0);

  useEffect(() => {
    const timeline = sentimentTimelineRef.current;
    if (timeline) timeline.scrollLeft = timeline.scrollWidth;
  }, [selectedSentimentPeriod, chartPoints]);

  function onSentimentTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = sentimentTabs[
      (sentimentTabs.indexOf(selectedSentimentPeriod) + step + sentimentTabs.length) % sentimentTabs.length
    ];
    setSelectedSentimentPeriod(next);
    sentimentTabRefs.current[next]?.focus();
  }

  return (
    <>
      {sentimentView ? (
        <Conclusion readingTarget="news-summary">
          {sentimentView.basis === "live" ? "최근 24시간" : "과거"} {contextualLive ? TERM.relatedNewsSentiment : TERM.sentiment}는{" "}
          <strong className="font-semibold" style={{ color: moodColor(sentimentView.score) }}>{moodWord(sentimentView.score)}</strong>이에요.
        </Conclusion>
      ) : (
        <Unavailable>이 종목은 아직 뉴스를 모으지 않아요. 보유 종목이나 관심 종목에 넣으면 평일 오전 수집 대상에 들어가요.</Unavailable>
      )}
      {contextualLive && <p className="m-0 text-xs text-muted">{LIVE_NEWS_SCOPE}</p>}
      {(sentiment?.days.length || Boolean(todayLive)) ? (
        <>
          <div
            className="segmented self-start"
            role="tablist"
            aria-label="뉴스 분위기 기간"
            data-reading-target="news-periods"
            onKeyDown={onSentimentTabKeyDown}
          >
            {sentimentTabs.map((period) => {
              const label: Record<SentimentPeriod, string> = { day: "일별", month: "월별", year: "연별" };
              return (
                <button
                  key={period}
                  ref={(node) => {
                    sentimentTabRefs.current[period] = node;
                  }}
                  role="tab"
                  id={`sentiment-tab-${period}`}
                  aria-selected={selectedSentimentPeriod === period}
                  aria-controls="sentiment-panel"
                  tabIndex={selectedSentimentPeriod === period ? 0 : -1}
                  onClick={() => setSelectedSentimentPeriod(period)}
                >
                  {label[period]}
                </button>
              );
            })}
          </div>
          <p className="m-0 flex flex-wrap items-center gap-x-3 text-2xs text-muted tabular-nums">
            <DotLegend items={[["var(--color-up)", "긍정"], ["var(--color-muted)", "중립"], ["var(--color-down)", "부정"]]} />
          </p>
          <div
            role="tabpanel"
            id="sentiment-panel"
            data-reading-target="news-chart"
            ref={setTooltipHost}
            className="relative min-w-0"
            aria-labelledby={`sentiment-tab-${selectedSentimentPeriod}`}
          >
            <div
              ref={sentimentTimelineRef}
              className="overflow-x-auto pb-2 [scrollbar-width:thin]"
              aria-label="감성 시점 탐색"
              tabIndex={0}
            >
              <div style={{ width: `max(100%, ${chartPoints * SENTIMENT_POINT_PX}px)` }}>
                <SentimentChart
                  key={selectedSentimentPeriod}
                  days={chartDays}
                  connectLive={selectedSentimentPeriod === "day"}
                  live={chartLive}
                  tooltipHost={tooltipHost}
                />
              </div>
            </div>
            {selectedSentimentPeriod !== "day" && (
              <p className="mt-2 mb-0 text-2xs text-muted">
                월 평균과 연 평균은 과거 뉴스와 오늘 Live 기사를 기사 수에 따라 함께 반영해요.
              </p>
            )}
          </div>
        </>
      ) : null}
      {sentimentView?.headlines.length ? (
        <section aria-labelledby="headline-title" className="flex flex-col gap-2">
          <h3 id="headline-title" className="m-0 text-lg font-semibold text-ink">대표 기사</h3>
          <MoreList items={sentimentView.headlines} label="대표 기사" render={(headline) => (
              <li key={`${headline.date}:${headline.title}`} className="text-sm text-ink">
                {headline.url ? (
                  <a className="text-brand hover:underline" href={headline.url} target="_blank" rel="noreferrer">
                    {headline.title}
                  </a>
                ) : headline.title}
                <span className="ml-2 text-2xs text-muted">{headline.press}</span>
              </li>
          )} />
        </section>
      ) : null}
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

function SentimentChart({ days, live, connectLive, dateLabel = sentimentDateLabel, tooltipHost }: {
  tooltipHost: HTMLDivElement | null;
  days: SentimentDay[];
  live: ReturnType<typeof marketSentimentView>;
  connectLive: boolean;
  dateLabel?: (date: string) => string;
}) {
  const data = [
    ...days.map((day) => ({ ...day, label: dateLabel(day.date), liveScore: null as number | null })),
    ...(live ? [{ date: live.asOf, label: "오늘 Live", score: connectLive ? live.score : null, liveScore: live.score, articleCount: live.articleCount }] : []),
  ];
  const [tip, setTip] = useState(false);
  const chartRoot = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!tip) return;
    const outside = (event: PointerEvent) => !chartRoot.current?.contains(event.target as Node) && setTip(false);
    const escape = (event: globalThis.KeyboardEvent) => event.key === "Escape" && setTip(false);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [tip]);
  return (
    <div ref={chartRoot} className="h-[204px] min-w-0">
      <ResponsiveContainer width="100%" height="100%" minWidth={1} minHeight={1} initialDimension={{ width: 860, height: 180 }}>
        <LineChart
          onClick={() => setTip(true)}
          data={data}
          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
        >
          <XAxis
            dataKey="label"
            tick={{ fill: CHART.muted, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            height={24}
            interval="preserveStartEnd"
            minTickGap={24}
          />
          <YAxis
            domain={[-1, 1]}
            ticks={[-0.55, 0, 0.55]}
            tickFormatter={(value) => (value > 0 ? "긍정" : value < 0 ? "부정" : "중립")}
            tick={{ fill: CHART.muted, fontSize: 12 }}
            axisLine={false}
            tickLine={false}
            width={36}
            orientation="right"
          />
          <ReferenceArea y1={-0.1} y2={0.1} fill={CHART.track} fillOpacity={1} />
          <Tooltip
            trigger="click"
            active={tip ? undefined : false}
            portal={tooltipHost ?? undefined}
            wrapperStyle={{ position: "absolute", top: 8, left: 0, maxWidth: "100%", pointerEvents: "none", zIndex: 10 }}
            contentStyle={{ ...TOOLTIP_STYLE, whiteSpace: "normal", overflowWrap: "anywhere" }}
            formatter={(value, _name, item) => {
              const count = (item.payload as SentimentDay).articleCount;
              const text = `${moodWord(Number(value))} (점수 ${signed(Number(value))}, 범위 −1~+1)`;
              return count < FEW_ARTICLES ? (
                <>
                  {text}
                  <br />
                  기사 {count}건이라 참고만
                </>
              ) : text;
            }}
          />
          <Line
            dataKey="score"
            name={TERM.sentiment}
            stroke={CHART.priceLine}
            strokeWidth={2}
            dot={({ cx, cy, payload }) =>
              typeof payload.score !== "number" ? <g key={payload.label} /> : payload.articleCount < FEW_ARTICLES ? (
                <circle key={payload.label} data-sentiment-few="true" cx={cx} cy={cy} r={3} fill={CHART.page} stroke={moodChartColor(payload.score)} strokeWidth={1.5} />
              ) : (
                <circle key={payload.label} data-sentiment-mood={moodWord(payload.score)} cx={cx} cy={cy} r={3} fill={moodChartColor(payload.score)} stroke="none" />
              )
            }
            activeDot={false}
            isAnimationActive={false}
          />
          {live && (
            <Line
              dataKey="liveScore"
              name="오늘 Live"
              tooltipType={connectLive ? "none" : undefined}
              stroke="transparent"
              dot={({ cx, cy, payload }) =>
                typeof payload.liveScore === "number" ? (
                  <circle data-sentiment-live="today" cx={cx} cy={cy} r={5} fill={CHART.priceLine} stroke={CHART.priceLine} strokeWidth={2} />
                ) : <g />
              }
              activeDot={false}
              isAnimationActive={false}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
