"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import PortfolioConcentration from "../components/portfolio-concentration";
import PortfolioHeatmap from "../components/portfolio-heatmap";
import { chartProvenance } from "@/lib/chart-detail";
import { costBasis } from "@/lib/holdings-rules";
import type { LatestCloses } from "@/lib/latest-closes";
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

export default function HoldingsOverview({ holdings, closes }: { holdings: SavedHolding[]; closes: LatestCloses | null }) {
  const publicData = isSupabaseConfigured();
  const codeKey = holdings.map(({ code }) => code).join(",");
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

  const source = publicData ? "게시된 모델 신호의 종가, 종목 마스터" : `${PRICE_PROVENANCE.source}, 데모 종목 정보`;
  if (holdings.some(({ quantity }) => !Number.isSafeInteger(quantity) || quantity < 1)) {
    return <PortfolioConcentration summary={{ kind: "invalid-holdings" }} source={source} />;
  }

  const summaryHoldings: ConcentrationHolding[] = [];
  const tiles: PortfolioHolding[] = [];
  for (const holding of holdings) {
    const detail = publicData ? undefined : stockDetails[holding.code];
    const latest = closes?.get(holding.code);
    const close = publicData ? latest?.close : detail?.currentPrice;
    const rawDate = publicData ? latest?.asOf : detail?.priceProvenance?.asOf;
    const asOf = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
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
        provenance: detail?.provenance ?? chartProvenance(asOf ?? undefined),
      });
    }
  }

  const loadingCloses = publicData && !closes;
  const summary = loadingCloses || metadata?.key !== codeKey
    ? { kind: "loading" as const }
    : summarizeConcentration(summaryHoldings, concentration && concentration.answered_count > 0 ? concentration.ratio : null);

  return (
    <>
      {loadingCloses ? <div aria-label="보유 종목 신호 불러오는 중" className="surface h-[330px] animate-pulse" /> : tiles.length > 0 && (
        <PortfolioHeatmap holdings={tiles} withoutSignalCount={holdings.length - tiles.length} />
      )}
      <PortfolioConcentration summary={summary} source={source} />
    </>
  );
}
