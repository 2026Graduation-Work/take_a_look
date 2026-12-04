"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import Segmented from "./segmented";
import DisclaimerFooter from "./disclaimer-footer";
import { useOnboarding } from "./onboarding-provider";
import PortfolioHeatmap from "./portfolio-heatmap";
import SiteHeader from "./site-header";
import { useMarketStatus } from "./market-status-bar";
import { staleLabel } from "@/lib/market-status";
import { HORIZON_WHY, SIGNAL_WORD } from "@/lib/copy-glossary";
import MarketDetail from "./market-detail";
import { useSignalHorizon } from "@/lib/use-signal-horizon";
import StockRow from "./stock-card";
import { useStockSearch } from "./use-stock-search";
import { useStockMarks } from "./stock-marks";
import { loadHoldingQuotes, type HoldingQuoteResult } from "../portfolio/holding-quotes";
import {
  getAuthenticatedDashboardData,
  type DashboardData,
} from "@/lib/queries";
import { AVOIDED_ASSET_LABELS, summaryFromProfilingOutput } from "@/lib/profiling-rules";
import { loadLatestCloses, type LatestCloses } from "@/lib/latest-closes";
import { chartProvenance } from "@/lib/chart-detail";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { SIGNAL_META } from "@/lib/display";
import { dashboardSummary } from "@/lib/dashboard-summary";
import { costBasis, savedHoldingsIssue, type HoldingPosition } from "@/lib/holdings-rules";
import { stockDetails } from "@/lib/mock-data";
import { formatWeight, holdingClose, PORTFOLIO_CONCENTRATION_ID, summarizeConcentration, TOP_HOLDING_COUNT } from "@/lib/portfolio-concentration";
import { holdingAlertsOutside } from "@/lib/recommendation-filter";
import { loadStrongSignals, type StrongSignal } from "@/lib/strong-signals";
import { loadDailyChanges, type DailyChange } from "@/lib/daily-changes";
import type { RiskFlag } from "@/lib/types";
import {
  getSavedHoldingsSnapshot,
  getServerHoldingsSnapshot,
  parseSavedHoldings,
  subscribeToSavedHoldings,
} from "@/lib/save-holdings";
import {
  getSavedProfileSnapshot,
  getServerProfileSnapshot,
  parseSavedProfile,
  subscribeToSavedProfile,
} from "@/lib/save-profile";

function SectionHead({ title, control }: { title: string; control?: ReactNode }) {
  return (
    <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1">
      <h2 className="basis-full text-xl font-semibold sm:basis-auto">{title}</h2>
      {control && (
        <div className="flex min-w-0 flex-1 items-center justify-end gap-3 sm:flex-none">
          {control}
        </div>
      )}
    </div>
  );
}

function HoldingConcentrationLink({ positions }: { positions: HoldingPosition[] }) {
  const publicData = isSupabaseConfigured();
  const issue = savedHoldingsIssue(positions);
  const codeKey = publicData && !issue ? positions.map(({ code }) => code).join(",") : "";
  const [result, setResult] = useState<{ codeKey: string; value: HoldingQuoteResult } | null>(null);
  useEffect(() => {
    if (!codeKey) return;
    let active = true;
    void loadHoldingQuotes(getSupabaseClient(), codeKey.split(",")).then((value) => {
      if (active) setResult({ codeKey, value });
    });
    return () => { active = false; };
  }, [codeKey]);

  const quoteResult = result?.codeKey === codeKey ? result.value : null;
  if (codeKey && !quoteResult) return null;
  const summary = issue || quoteResult?.kind === "failed" ? null : summarizeConcentration(positions.map(({ code, quantity }) => {
    const quote = quoteResult?.quotes.get(code);
    const demo = publicData ? undefined : stockDetails[code];
    return {
      code,
      quantity,
      name: code,
      price: holdingClose(quantity, quote?.close ?? demo?.currentPrice, quote?.priceDate ?? demo?.priceProvenance?.asOf ?? null),
      market: null,
      volatilityBand: "unknown",
    };
  }), null);

  let label = quoteResult?.kind === "failed" ? "시세를 불러오지 못했어요." : "저장한 보유 종목 확인";
  if (summary?.kind === "unavailable") label = "보유 비중을 계산할 종가가 없어요.";
  if (summary?.kind === "available") {
    const scope = summary.excludedCount > 0 ? "종가를 확인한 종목 중 " : "";
    label = summary.weights.length >= TOP_HOLDING_COUNT
      ? `${scope}상위 ${TOP_HOLDING_COUNT}종목 비중 ${formatWeight(summary.topWeight)}`
      : summary.excludedCount > 0 ? "종가를 확인한 보유 종목은 1개예요." : "한 종목만 보유 중이에요.";
  }

  return (
    <Link href={`/portfolio#${PORTFOLIO_CONCENTRATION_ID}`} className="flex min-h-11 items-center gap-2 self-start px-1 text-sm text-body tabular-nums hover:underline">
      {label}<span aria-hidden>›</span>
    </Link>
  );
}

interface AuthenticatedDashboardResult {
  userId: string;
  data?: DashboardData;
  error?: string;
}

export default function Dashboard(initialData: DashboardData) {
  const { state: onboardingState } = useOnboarding();
  const [query, setQuery] = useState("");
  const [authenticatedResult, setAuthenticatedResult] =
    useState<AuthenticatedDashboardResult | null>(null);
  const [requestVersion, setRequestVersion] = useState(0);

  useEffect(() => {
    const userId = onboardingState.userId;
    if (onboardingState.mode !== "supabase" || !userId) return;

    let active = true;
    getAuthenticatedDashboardData()
      .then((data) => {
        if (!active) return;
        setAuthenticatedResult({ userId, data });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuthenticatedResult({
          userId,
          error:
            error instanceof Error
              ? error.message
              : "내 대시보드 데이터를 불러오지 못했어요.",
        });
      });

    return () => {
      active = false;
    };
  }, [onboardingState.mode, onboardingState.userId, requestVersion]);

  const currentAuthenticatedResult =
    authenticatedResult?.userId === onboardingState.userId
      ? authenticatedResult
      : null;
  const authenticatedData = currentAuthenticatedResult?.data ?? null;
  const dataError = currentAuthenticatedResult?.error ?? "";
  const currentData = authenticatedData ?? initialData;
  const {
    marketStatus,
    profile,
    stocks = [],
    holdingAlerts: rawHoldingAlerts = [],
    holdings = [],
    excludedStocks = [],
    avoidedLabels = [],
  } = currentData;
  const holdingAlerts = holdingAlertsOutside(rawHoldingAlerts, stocks);
  const { watchlist } = useStockMarks();
  const liveMarket = useMarketStatus(marketStatus);
  const loadingAuthenticatedData =
    onboardingState.mode === "supabase" && !authenticatedData && !dataError;
  const savedSnapshot = useSyncExternalStore(
    subscribeToSavedProfile,
    getSavedProfileSnapshot,
    getServerProfileSnapshot,
  );
  const savedProfile = parseSavedProfile(savedSnapshot);
  const savedHoldingsSnapshot = useSyncExternalStore(
    subscribeToSavedHoldings,
    getSavedHoldingsSnapshot,
    getServerHoldingsSnapshot,
  );
  const savedHoldings = parseSavedHoldings(savedHoldingsSnapshot);
  const holdingPositions = onboardingState.mode === "demo"
    ? savedHoldings ?? initialData.holdingPositions
    : authenticatedData?.holdingPositions ?? [];
  const savedCodes = [...(savedHoldings ?? holdings), ...watchlist, ...stocks].map(({ code }) => code).join(",");
  const [horizon, chooseHorizon] = useSignalHorizon();
  const publicData = isSupabaseConfigured();
  const closeKey = JSON.stringify([savedCodes, horizon, onboardingState.mode, onboardingState.userId, requestVersion]);
  const [closeResult, setCloseResult] = useState<{ key: string; closes: LatestCloses; error: string } | null>(null);
  const closes: LatestCloses = closeResult?.key === closeKey ? closeResult.closes : new Map();
  const closesError = closeResult?.key === closeKey ? closeResult.error : "";
  const loadingCloses = publicData && Boolean(savedCodes) && closeResult?.key !== closeKey;
  useEffect(() => {
    let active = true;
    void loadLatestCloses(getSupabaseClient(), savedCodes ? savedCodes.split(",") : [], horizon, { throwOnError: true })
      .then((next) => active && setCloseResult({ key: closeKey, closes: next, error: "" }))
      .catch(() => active && setCloseResult({ key: closeKey, closes: new Map(), error: "보유 종목 신호를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요." }));
    return () => {
      active = false;
    };
  }, [savedCodes, horizon, closeKey]);
  const signalByCode = new Map(
    [...holdings, ...stocks, ...rawHoldingAlerts].map((item) => [item.code, item]),
  );
  const lightFor = (code: string) => publicData ? closes.get(code)?.signal : signalByCode.get(code)?.signalLight;
  const displayHoldings = savedHoldings ?? (publicData ? holdings.map(row => ({ ...row, avgBuyPrice: null })) : null);
  const activeHoldings = displayHoldings
    ? displayHoldings.flatMap((saved) => {
        const source = signalByCode.get(saved.code);
        const latest = closes.get(saved.code);
        const signalLight = lightFor(saved.code);
        if (!signalLight) return [];
        const { price, basis } = costBasis(saved.avgBuyPrice, latest?.close);
        return [
          {
            code: saved.code,
            name: saved.name,
            signalLight,
            quantity: saved.quantity,
            avgBuyPrice: price,
            priceBasis: basis,
            ...(latest ? { priceAsOf: latest.asOf } : {}),
            provenance: latest?.signal ? chartProvenance(latest.asOf, horizon) : source!.provenance,
          },
        ];
      })
    : holdings;
  const changeKey = JSON.stringify([...new Map([...(savedHoldings ?? holdings), ...watchlist].map(({ code, name }) => [code, name]))]);
  const changeRequestKey = JSON.stringify([changeKey, horizon]);
  const [changeResult, setChangeResult] = useState<{ key: string; data: DailyChange[] | null } | null>(null);
  const changes = changeResult?.key === changeRequestKey ? changeResult.data : undefined;
  useEffect(() => {
    let active = true;
    const stocks = (JSON.parse(changeKey) as [string, string][]).map(([code, name]) => ({ code, name }));
    void loadDailyChanges(getSupabaseClient(), stocks, horizon).then((next) => active && setChangeResult({ key: changeRequestKey, data: next }));
    return () => {
      active = false;
    };
  }, [changeKey, horizon, changeRequestKey]);
  const holdingsWithoutSignal = displayHoldings
    ? displayHoldings.length - activeHoldings.length
    : 0;
  const activeProfile = savedProfile
    ? summaryFromProfilingOutput(savedProfile, profile)
    : profile;
  const activeAvoidedLabels = savedProfile
    ? savedProfile.constraints.avoided_assets
        .map((asset) => AVOIDED_ASSET_LABELS[asset])
        .filter((label): label is string => Boolean(label))
    : avoidedLabels;
  const avoidedKey = (Object.entries(AVOIDED_ASSET_LABELS) as [RiskFlag, string][])
    .filter(([, label]) => activeAvoidedLabels.includes(label)).map(([flag]) => flag).join(",");
  const strongKey = JSON.stringify([avoidedKey, horizon]);
  const [strongResult, setStrongResult] = useState<{ key: string; data: Awaited<ReturnType<typeof loadStrongSignals>> } | null>(null);
  const strong = strongResult?.key === strongKey ? strongResult.data : undefined;
  useEffect(() => {
    let active = true;
    void loadStrongSignals(getSupabaseClient(), { userMaxRiskTier: null, avoided: new Set(avoidedKey ? avoidedKey.split(",") : []) }, horizon)
      .then((next) => active && setStrongResult({ key: strongKey, data: next }));
    return () => {
      active = false;
    };
  }, [avoidedKey, horizon, strongKey]);
  const strongSignals = strong ? [...strong.up, ...strong.down] : [];
  const activeExcludedStocks = activeAvoidedLabels.length > 0 ? strong?.excluded ?? excludedStocks : [];
  const keyword = query.trim();
  const { target: searchTarget, matches: searchMatches } = useStockSearch(keyword);
  const normalized = keyword.toLowerCase();
  const matches = (stock: { name: string; code: string }) =>
    stock.name.toLowerCase().includes(normalized) ||
    stock.code.toLowerCase().includes(normalized);
  const visibleStrong = keyword ? strongSignals.filter(matches) : strongSignals;
  const visibleAlerts = keyword ? holdingAlerts.filter(matches) : [];
  const noResult = keyword && visibleStrong.length + visibleAlerts.length === 0;
  const holdingCount = displayHoldings?.length ?? activeHoldings.length;
  const summary = loadingCloses ? "보유 종목의 신호를 불러오는 중이에요." : closesError ? "보유 종목의 신호를 확인하지 못했어요." : holdingCount > 0 && activeHoldings.length === 0 ? "보유 종목의 게시된 신호가 아직 없어요." : dashboardSummary({
    holdings: activeHoldings.map(({ name, signalLight }) => ({ name, signal: signalLight })),
    holdingCount,
    strongCount: strongSignals.length,
  });
  const summaryAsOf = activeHoldings.map(({ priceAsOf }) => priceAsOf ?? "").sort().at(-1) || liveMarket.date;

  function retryAuthenticatedData() {
    setAuthenticatedResult(null);
    setRequestVersion((version) => version + 1);
  }

  return (
    <div className="w-full">
      <SiteHeader
        query={query}
        onQueryChange={setQuery}
        profile={activeProfile}
        marketStatus={marketStatus}
      />

      <div
        className="mx-auto box-border flex w-full max-w-[1200px] flex-col gap-6 px-4 pb-12 pt-6 sm:px-6 lg:px-8"
        aria-busy={loadingAuthenticatedData}
      >
        {dataError && (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-lg bg-field px-4 py-3 sm:flex-row sm:items-center"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium text-body">
                내 데이터를 불러오지 못해 샘플 데이터를 표시해요.
              </p>
              <p className="mt-1 break-words text-xs text-muted">{dataError}</p>
            </div>
            <button
              type="button"
              onClick={retryAuthenticatedData}
              className="h-11 flex-none surface px-4 text-xs font-medium text-body hover:bg-field sm:ml-auto"
            >
              다시 시도
            </button>
          </div>
        )}

        {loadingAuthenticatedData ? (
          <DashboardLoading />
        ) : (
          <>
            <section aria-labelledby="today-summary" className="flex flex-col gap-2 px-1">
              {staleLabel(summaryAsOf) && <span className="text-2xs text-muted tabular-nums">{summaryAsOf.replaceAll("-", ".")} 기준</span>}
              <h1 id="today-summary" className="text-3xl font-semibold">
                {summary}
              </h1>
              <Link
                href="/profile"
                aria-label={`내 투자 성향: ${activeProfile.profileTypeLabel}. 결과 보기`}
                className="flex min-h-11 items-center gap-2 text-base text-muted hover:text-body hover:no-underline"
              >
                <span className="min-w-0">
                  <span className="mr-2 font-semibold text-body">{activeProfile.profileTypeLabel}</span>
                  {activeProfile.blindSpot ?? activeProfile.personaLabel}
                </span>
                <span aria-hidden className="flex-none">›</span>
              </Link>
              <Link href="/review" className="flex min-h-11 items-center gap-2 self-start text-sm text-body hover:underline">
                돌아보기<span aria-hidden>›</span>
              </Link>
            </section>

            <div className="grid grid-cols-1 items-start gap-12 lg:grid-cols-12 lg:gap-6">
              <section aria-label="내 포트폴리오" className="flex flex-col gap-6 lg:col-span-8">
                <div className="flex flex-col gap-2">
                  <SectionHead
                    title="내 포트폴리오"
                    control={<>
                      <MarketDetail title="1주와 4주" className="inline-flex"
                        label={<><span aria-hidden className="px-1 text-muted">ⓘ</span><span className="sr-only">1주와 4주 설명 보기</span></>}>
                        <p className="m-0">{HORIZON_WHY}</p>
                      </MarketDetail>
                      <Segmented label="신호 기간" value={horizon} options={[[5, "1주"], [20, "4주"]]} onChange={chooseHorizon} />
                    </>}
                  />
                  {loadingCloses ? <div aria-label="보유 종목 신호 불러오는 중" className="surface h-[330px] animate-pulse" />
                    : closesError ? <div role="alert" className="surface flex flex-col gap-3 p-6">
                      <p className="text-sm text-body">{closesError}</p>
                      <button type="button" className="btn-secondary self-end" onClick={retryAuthenticatedData}>다시 시도</button>
                    </div>
                    : <PortfolioHeatmap holdings={activeHoldings} withoutSignalCount={holdingsWithoutSignal} horizon={horizon} />}
                  {holdingPositions.length > 0 && <HoldingConcentrationLink positions={holdingPositions} />}
                </div>
                {changes && changeKey !== "[]" && <DailyChanges changes={changes} />}
                {watchlist.length > 0 && (
                  <section aria-label="관심 종목" className="flex flex-col gap-2">
                    <h3 className="m-0 px-1 text-sm font-semibold">관심 종목</h3>
                    <ul className="group-list m-0 list-none p-0">
                      {watchlist.map(({ code, name }) => {
                        const light = lightFor(code);
                        return (
                          <li key={code}>
                            <Link
                              href={`/stocks/${code}`}
                              className="flex min-h-11 items-center gap-2 px-6 py-3 text-ink hover:bg-field hover:text-ink hover:no-underline"
                            >
                              <span className="min-w-0 truncate text-sm font-medium">{name}</span>
                              <span className="flex-1 text-2xs text-muted tabular-nums">{code}</span>
                              <span
                                className="flex-none text-sm font-semibold"
                                style={{ color: light ? SIGNAL_META[light].ink : "var(--color-muted)" }}
                              >
                                {loadingCloses ? "불러오는 중" : light ? SIGNAL_META[light].label : "오늘 신호 없음"}
                              </span>
                              <span className="size-2 flex-none rotate-45 border-r-[1.5px] border-t-[1.5px] border-ghost" aria-hidden />
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )}
              </section>

              <section aria-label="신호가 강한 종목" className="flex flex-col gap-2 lg:col-span-4">
                <SectionHead title="신호가 강한 종목" />
                {strong === undefined ? (
                  <div className="surface h-[330px] animate-pulse" aria-label="오늘 신호 불러오는 중" />
                ) : !keyword && strongSignals.length === 0 ? (
                  <div className="surface flex min-h-[160px] items-center justify-center px-6 text-center">
                    <p className="text-sm text-body">오늘 보여 줄 모델 신호가 아직 없어요.</p>
                  </div>
                ) : noResult ? (
                  <div className="surface flex flex-col items-center gap-4 px-6 py-8 text-center">
                    <p className="text-sm text-body">&lsquo;{keyword}&rsquo;은(는) 오늘 목록에 없어요.</p>
                    {searchTarget ? (
                      <Link href={`/stocks/${searchTarget.code}`} className="btn-secondary">
                        종목 정보 보기
                      </Link>
                    ) : (
                      <p className="text-sm text-muted">
                        {searchMatches.length > 1
                          ? "검색창에 표시된 후보에서 종목을 골라 주세요."
                          : "종목명이나 코드를 확인하고 다시 검색해 주세요."}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="group-list">
                    {[...visibleStrong.filter(({ direction }) => direction === "up"), ...visibleStrong.filter(({ direction }) => direction === "down")]
                      .map((signal) => <StrongRow key={signal.code} signal={signal} />)}
                    {visibleAlerts.map((stock) => <StockRow key={stock.code} stock={stock} horizon={horizon} />)}
                  </div>
                )}
                {!keyword && activeExcludedStocks.length > 0 && (
                  <details className="disclosure surface px-5">
                    <summary>
                      직접 고른 제외 항목
                      <span className="count">{activeExcludedStocks.length}개</span>
                    </summary>
                    <div className="flex flex-col gap-2 pb-4 text-xs text-body">
                      <p className="m-0 text-muted">{activeAvoidedLabels.join(", ")}을(를) 골라 목록에서 뺐어요.</p>
                      <ul className="m-0 flex list-none flex-col gap-2 p-0">
                        {activeExcludedStocks.map((stock) => (
                          <li key={stock.code} className="flex flex-wrap items-baseline gap-x-2 [word-break:keep-all]">
                            <span className="font-medium text-ink [overflow-wrap:anywhere]">{stock.name}</span>
                            <span className="text-muted tabular-nums">
                              {stock.code}, {stock.reason}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </details>
                )}
              </section>
            </div>

          </>
        )}
      </div>

      <DisclaimerFooter fixed={false} />
    </div>
  );
}

function DailyChanges({ changes }: { changes: DailyChange[] }) {
  return (
    <section aria-labelledby="daily-changes" className="flex flex-col gap-2">
      <h3 id="daily-changes" className="m-0 px-1 text-sm font-semibold">어제와 달라진 근거</h3>
      {changes.length ? (
        <ul className="group-list m-0 list-none p-0">
          {changes.map((change) => (
            <li key={change.code}>
              <Link
                href={`/stocks/${change.code}`}
                className="flex min-h-11 items-center gap-2 px-6 py-3 text-sm text-ink hover:bg-field hover:text-ink hover:no-underline"
              >
                <span className="flex-none font-medium">{change.name}</span>
                <span className="min-w-0 flex-1 truncate text-body">
                  {change.text}
                </span>
                <span className="size-2 flex-none rotate-45 border-r-[1.5px] border-t-[1.5px] border-ghost" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 px-1 text-sm text-body">어제와 달라진 근거가 없어요.</p>
      )}
    </section>
  );
}

function StrongRow({ signal }: { signal: StrongSignal }) {
  return (
    <Link
      href={`/stocks/${signal.code}`}
      data-stock-row={signal.code}
      className="flex min-h-11 items-center gap-2 px-6 py-3 text-ink transition-colors hover:bg-field hover:text-ink hover:no-underline"
    >
      <span className="min-w-0 truncate text-sm font-medium">{signal.name}</span>
      <span className="flex-1 text-2xs text-muted tabular-nums">{signal.code}</span>
      <span className="flex-none text-sm font-semibold" style={{ color: SIGNAL_META[signal.direction === "up" ? "positive" : "negative"].ink }}>
        {SIGNAL_WORD[signal.direction]}
      </span>
      <span className="size-2 flex-none rotate-45 border-r-[1.5px] border-t-[1.5px] border-ghost" aria-hidden />
    </Link>
  );
}

function DashboardLoading() {
  return (
    <div className="flex flex-col gap-8" aria-label="내 대시보드 불러오는 중">
      <div className="flex flex-col gap-2 px-1 pt-4">
        <div className="h-4 w-40 animate-pulse rounded bg-track" />
        <div className="h-8 w-80 max-w-full animate-pulse rounded bg-track" />
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="surface h-[330px] animate-pulse" />
        <div className="surface h-[330px] animate-pulse" />
      </div>
    </div>
  );
}
