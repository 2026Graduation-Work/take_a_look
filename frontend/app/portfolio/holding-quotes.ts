import type { SupabaseClient } from "@supabase/supabase-js";
import { inferenceDirection } from "../../lib/chart-detail.ts";
import { isCalendarDate } from "../../lib/price-events.ts";
import type { SignalLight } from "../../lib/types.ts";

export type HoldingQuotes = Map<string, {
  close?: number;
  priceDate: string | null;
  signal?: SignalLight;
  signalDate?: string;
}>;

export type HoldingQuoteResult = { kind: "ready"; quotes: HoldingQuotes } | { kind: "failed" };

type QuoteRow = {
  stock_code: string;
  close: unknown;
  price_date: unknown;
  as_of: unknown;
  status: unknown;
  scores: { down: number; neutral: number; up: number } | null;
};

const LIGHT = { up: "positive", flat: "neutral", down: "negative" } as const;

export async function loadHoldingQuotes(client: Pick<SupabaseClient, "from"> | null, codes: string[]): Promise<HoldingQuoteResult> {
  const quotes: HoldingQuotes = new Map();
  const unique = [...new Set(codes.filter((code) => /^[0-9A-Z]{6}$/.test(code)))];
  if (!client || !unique.length) return { kind: "ready", quotes };

  const { data, error } = await client
    .from("latest_chart_signal_snapshots")
    .select("stock_code,close:payload->prices->history->-1->close,price_date:payload->prices->history->-1->>date,as_of:payload->>data_asof,status:payload->inference->>status,scores:payload->inference->scores")
    .eq("horizon", 20)
    .in("stock_code", unique)
    .overrideTypes<QuoteRow[], { merge: false }>();
  if (error) return { kind: "failed" };

  for (const row of data ?? []) {
    const close = typeof row.close === "number" && Number.isFinite(row.close) && row.close > 0 ? row.close : undefined;
    const { scores } = row;
    const direction = row.status === "available" && scores && [scores.down, scores.neutral, scores.up].every(Number.isFinite)
      ? inferenceDirection({ status: row.status, scores })
      : null;
    if (close === undefined && !direction) continue;

    quotes.set(row.stock_code, {
      close,
      priceDate: close !== undefined && isCalendarDate(row.price_date) ? row.price_date : null,
      signal: direction ? LIGHT[direction] : undefined,
      signalDate: direction && isCalendarDate(row.as_of) ? row.as_of : undefined,
    });
  }
  return { kind: "ready", quotes };
}
