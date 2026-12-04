"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import PortfolioConcentration, { type HoldingsIssue } from "../components/portfolio-concentration";
import PortfolioHeatmap from "../components/portfolio-heatmap";
import type { HoldingQuoteResult } from "./holding-quotes";
import { chartProvenance } from "@/lib/chart-detail";
import { costBasis } from "@/lib/holdings-rules";
import { stockDetails } from "@/lib/mock-data";
import { summarizeConcentration, volatilityBand, type ConcentrationHolding } from "@/lib/portfolio-concentration";
import { holdingValue } from "@/lib/portfolio-value";
import { PRICE_PROVENANCE } from "@/lib/providers/demo-snapshot";
import type { SavedHolding } from "@/lib/save-holdings";
import {
  getSavedProfileSnapshot,
  getServerProfileSnapshot,
  parseSavedProfile,
  subscribeToSavedProfile,
} from "@/lib/save-profile";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import type { PortfolioHolding } from "@/lib/types";

type StockMetadata = Pick<ConcentrationHolding, "market" | "volatilityBand">;

function marketOf(market: unknown): StockMetadata["market"] {
  return market === "KOSPI" || market === "KOSDAQ" ? market : null;
}

async function loadStockMetadata(codes: string[]): Promise<Map<string, StockMetadata>> {
  const client = getSupabaseClient();
  if (!client) {
    return new Map(codes.flatMap((code) => {
      const detail = stockDetails[code];
      return detail ? [[code, {
        market: marketOf(detail.market),
        volatilityBand: volatilityBand(detail.volatilityAnnual ?? null),
      }]] : [];
    }));
  }

  const { data, error } = await client.from("stocks").select("code,market,volatility_annual").in("code", codes);
  if (error) return new Map();
  return new Map((data ?? []).map(({ code, market, volatility_annual }) => {
    const annual: unknown = volatility_annual;
    return [code, {
      market: marketOf(market),
      volatilityBand: volatilityBand(typeof annual === "number" && Number.isFinite(annual) && annual >= 0 ? annual : null),
    }];
  }));
}

export default function HoldingsOverview({ holdings, quoteResult, onRetryQuotes, issue }: {
  holdings: SavedHolding[];
  quoteResult: HoldingQuoteResult | null;
  onRetryQuotes: () => void;
  issue: HoldingsIssue | null;
}) {
  const publicData = isSupabaseConfigured();
  const codeKey = issue ? "" : holdings.map(({ code }) => code).join(",");
  const [metadata, setMetadata] = useState<{ key: string; stocks: Map<string, StockMetadata> } | null>(null);
  useEffect(() => {
    if (!codeKey) return;
    let active = true;
    void loadStockMetadata(codeKey.split(",")).then((stocks) => {
      if (active) setMetadata({ key: codeKey, stocks });
    });
    return () => { active = false; };
  }, [codeKey]);

  const profile = parseSavedProfile(
    useSyncExternalStore(subscribeToSavedProfile, getSavedProfileSnapshot, getServerProfileSnapshot),
  );
  const concentration = profile?.style_axes?.axes.find(({ axis_id }) => axis_id === "concentration");
  if (holdings.length === 0) return null;

  const source = publicData ? "게시된 KRX 수정종가, 종목 마스터" : `${PRICE_PROVENANCE.source}, 데모 종목 정보`;
  if (issue) return <PortfolioConcentration summary={{ kind: "invalid-holdings", issue }} source={source} />;
  if (publicData && quoteResult?.kind === "failed") {
    return <PortfolioConcentration summary={{ kind: "quote-error", retry: onRetryQuotes }} source={source} />;
  }

  const quotes = quoteResult?.kind === "ready" ? quoteResult.quotes : null;
  const summaryHoldings: ConcentrationHolding[] = [];
  const tiles: PortfolioHolding[] = [];
  for (const holding of holdings) {
    const detail = publicData ? undefined : stockDetails[holding.code];
    const latest = quotes?.get(holding.code);
    const close = publicData ? latest?.close : detail?.currentPrice;
    const asOf = (publicData ? latest?.priceDate : detail?.priceProvenance?.asOf) ?? null;
    const price: ConcentrationHolding["price"] = close !== undefined && holdingValue({ quantity: holding.quantity, avgBuyPrice: close }) !== null
      ? { kind: "available", value: close, asOf }
      : { kind: "missing" };
    const stock = metadata?.key === codeKey ? metadata.stocks.get(holding.code) : undefined;
    summaryHoldings.push({
      code: holding.code,
      name: holding.name,
      quantity: holding.quantity,
      price,
      market: stock?.market ?? null,
      volatilityBand: stock?.volatilityBand ?? "unknown",
    });

    const signalLight = publicData ? latest?.signal : detail?.signalLight;
    if (signalLight) {
      const { price: amountPrice, basis } = costBasis(holding.avgBuyPrice, price.kind === "available" ? price.value : undefined);
      tiles.push({
        ...holding,
        signalLight,
        avgBuyPrice: amountPrice,
        priceBasis: basis,
        priceAsOf: asOf ?? undefined,
        provenance: detail?.provenance ?? chartProvenance(latest?.signalDate),
      });
    }
  }

  const loadingCloses = publicData && !quotes;
  const summary = loadingCloses || metadata?.key !== codeKey
    ? { kind: "loading" as const }
    : summarizeConcentration(summaryHoldings, concentration && concentration.answered_count > 0 ? concentration.ratio : null);

  return (
    <>
      {loadingCloses ? <div aria-label="보유 종목 신호 불러오는 중" className="surface h-[330px] animate-pulse" /> : tiles.length > 0 && (
        <section aria-labelledby="portfolio-signal-map-heading" className="flex flex-col gap-3">
          <h2 id="portfolio-signal-map-heading" className="m-0 px-1 text-xl font-semibold text-ink">
            신호 지도 (신호가 있는 종목만)
          </h2>
          <PortfolioHeatmap holdings={tiles} withoutSignalCount={holdings.length - tiles.length} />
        </section>
      )}
      <PortfolioConcentration summary={summary} source={source} />
    </>
  );
}
