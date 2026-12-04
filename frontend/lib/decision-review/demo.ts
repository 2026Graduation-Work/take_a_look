"use client";

import { AUTH_UPDATED_EVENT } from "@/lib/auth";
import { STOCK_NAMES } from "@/lib/mock-data";
import { STORAGE_KEYS } from "@/lib/storage-keys";
import { readDemoStockNote } from "@/lib/stock-marks";
import { getSupabaseClient } from "@/lib/supabase";
import {
  CHECKLIST_VERSION,
  DecisionError,
  NO_DEMO_PRICE,
  PAGE_SIZE,
  QUESTIONS,
  makeChecklist,
  userReviews,
  type CreateInput,
  type DecisionDetail,
  type DecisionSummary,
  type ReviewInput,
  type Source,
  type StockContext,
} from "./model";

const DATABASE = "takealook-decision-demo-v1";
const STORE = "decisions";
const ROW_KEY = "state";
const EXAMPLE_ID = "adde0000-0000-4000-a000-000000000001";

export const EXAMPLE_REPORTS = [
  { title: "2026년 2분기 보고서", quarter: "2분기", published: "8월 14일", revenueGrowth: 12, operatingMargin: 10 },
  { title: "2026년 3분기 보고서", quarter: "3분기", published: "11월 13일", revenueGrowth: 6, operatingMargin: 8 },
] as const;

function exampleEvidence(report: typeof EXAMPLE_REPORTS[number]): Source {
  const { title, published, revenueGrowth, operatingMargin } = report;
  return { origin: "user", title, note: `${published} 발표. 전년 같은 분기보다 매출이 ${revenueGrowth}% 늘었고, 영업이익률은 ${operatingMargin}%였어요.` };
}

type SavedDetail = DecisionDetail & { command: string; reviewCommands: Record<string, string>; legacyVersion?: string };
type DemoState = { generation: string; records: SavedDetail[]; deleted: string[] };
type DemoTransactionMode = "readonly" | "readwrite";

export function demoGeneration(): string | null {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEYS.demoSession) ?? "null");
    if (!value || typeof value !== "object" || !("signedInAt" in value) || typeof value.signedInAt !== "string") return null;
    return value.signedInAt;
  } catch {
    return null;
  }
}

function openDemo(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function access<T>(mode: DemoTransactionMode, apply: (state: DemoState | undefined, store: IDBObjectStore) => T): Promise<T> {
  const database = await openDemo();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const store = transaction.objectStore(STORE);
      const read = store.get(ROW_KEY);
      let result: T;
      let failure: unknown;
      read.onsuccess = () => {
        try {
          result = apply(read.result as DemoState | undefined, store);
        } catch (cause) {
          failure = cause;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure ?? transaction.error);
    });
  } finally {
    database.close();
  }
}

let watching = false;

export async function clearEndedDemoDecisions(): Promise<void> {
  if (typeof window.indexedDB.databases === "function") {
    const databases = await window.indexedDB.databases();
    if (!databases.some(({ name }) => name === DATABASE)) return;
  }
  await access("readwrite", (state, store) => {
    if (state && state.generation !== demoGeneration()) store.delete(ROW_KEY);
  });
}

export function watchDemoExit() {
  if (watching) return;
  watching = true;
  function purge() {
    void clearEndedDemoDecisions().catch(() => undefined);
  }
  window.addEventListener(AUTH_UPDATED_EVENT, purge);
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEYS.demoSession || event.key === null) purge();
  });
}

function withDemo<T>(generation: string, mode: DemoTransactionMode, apply: (state: DemoState, save: () => void) => T): Promise<T> {
  watchDemoExit();
  return access(mode, (stored, store) => {
    if (demoGeneration() !== generation) throw new DecisionError("session_changed");
    const state = stored?.generation === generation ? stored : { generation, records: [], deleted: [] };
    return apply(state, () => { store.put(state, ROW_KEY); });
  });
}

function findDecision(state: DemoState, id: string) {
  const detail = state.records.find(({ record }) => record.id === id);
  if (detail) return detail;
  throw new DecisionError(state.deleted.includes(id) ? "record_deleted" : "record_not_found");
}

export function demoList(generation: string, cursor?: DecisionSummary) {
  return withDemo(generation, "readonly", ({ records }) =>
    records
      .map(({ record, entries }): DecisionSummary => ({
        id: record.id,
        stock_code: record.stock_code,
        stock_name: record.stock_name,
        recorded_at: record.recorded_at,
        latest_reviewed_at: userReviews(entries).at(-1)?.reviewed_at ?? null,
      }))
      .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || b.id.localeCompare(a.id))
      .filter(({ recorded_at, id }) => !cursor || recorded_at < cursor.recorded_at || (recorded_at === cursor.recorded_at && id < cursor.id))
      .slice(0, PAGE_SIZE + 1),
  );
}

export function demoDetail(generation: string, id: string) {
  return withDemo(generation, "readonly", (state): DecisionDetail => {
    const { record, entries } = findDecision(state, id);
    return { record, entries };
  });
}

export async function demoStock(code: string): Promise<StockContext> {
  let name = STOCK_NAMES[code];
  if (!name) {
    const client = getSupabaseClient();
    if (!client) throw new DecisionError("stock_not_found");
    const { data, error } = await client.from("stocks").select("code,name").eq("code", code).eq("is_active", true).maybeSingle();
    if (error) throw new DecisionError("query_failed");
    if (!data) throw new DecisionError("stock_not_found");
    if (data.code !== code || typeof data.name !== "string" || !data.name.trim()) throw new DecisionError("invalid_response");
    name = data.name;
  }
  return { stock: { code, name }, legacy: readDemoStockNote(code), price: NO_DEMO_PRICE };
}

export function createDemoDecision(generation: string, id: string, input: CreateInput, stockName: string) {
  return withDemo(generation, "readwrite", (state, save) => {
    if (state.deleted.includes(id)) throw new DecisionError("record_deleted");
    const command = JSON.stringify(input);
    const existing = state.records.find(({ record }) => record.id === id);
    if (existing) {
      if (existing.command !== command) throw new DecisionError("command_conflict");
      return;
    }

    const source = input.legacy_source;
    const legacy = source ? readDemoStockNote(input.stock_code) : null;
    const expectation = source ? legacy?.text : input.expectation;
    if (expectation === undefined) throw new DecisionError("legacy_source_missing");
    if (source && legacy?.updatedAt !== source.expected_updated_at) throw new DecisionError("legacy_source_changed");
    const legacyVersion = source && `${input.stock_code}:${source.expected_updated_at}`;
    if (legacyVersion && state.records.some((detail) => detail.legacyVersion === legacyVersion)) {
      throw new DecisionError("legacy_source_duplicate");
    }

    state.records.push({
      record: {
        id,
        recorded_at: new Date().toISOString(),
        stock_code: input.stock_code,
        stock_name: stockName,
        schema_version: 1,
        checklist_version: CHECKLIST_VERSION,
        expectation,
        contrary: input.contrary ?? null,
        recheck: input.recheck,
        checklist: makeChecklist(QUESTIONS, input.self_report),
        evidence: input.evidence ?? null,
        price_snapshot: { status: "missing", reason: input.skip_price || source ? "user_skipped" : "no_rows" },
        legacy_note_updated_at: source?.expected_updated_at ?? null,
      },
      command,
      reviewCommands: {},
      legacyVersion,
      entries: [],
    });
    save();
  });
}

export function addDemoReview(generation: string, decisionId: string, id: string, latestId: string | null, input: ReviewInput) {
  return withDemo(generation, "readwrite", (state, save) => {
    const detail = findDecision(state, decisionId);
    const command = JSON.stringify({ input, latestId });
    if (detail.reviewCommands[id]) {
      if (detail.reviewCommands[id] !== command) throw new DecisionError("command_conflict");
      return;
    }
    const latest = detail.entries.at(-1);
    if ((latest?.id ?? null) !== latestId) throw new DecisionError("entry_conflict");
    const { record, entries } = detail;
    const samplePrice = record.example ? entries[0]?.price_result : undefined;
    const now = new Date().toISOString();
    entries.push({
      id,
      decision_id: decisionId,
      ordinal: (latest?.ordinal ?? 0) + 1,
      kind: "review",
      reviewed_at: now,
      current_thought: input.current_thought,
      checklist: makeChecklist(record.checklist, input.self_report),
      learning: input.learning ?? null,
      next_check: input.next_check,
      recheck_update: input.recheck_update,
      recheck: input.recheck ?? null,
      evidence: input.evidence ?? null,
      amends_target_kind: input.amends_target_kind,
      amends_id: input.amends_id,
      amend_reason: input.amend_reason,
      price_result: input.skip_price ? { status: "missing", reason: "user_skipped" } :
        samplePrice ?? { status: "missing", reason: "baseline_unavailable" },
    });
    detail.reviewCommands[id] = command;
    save();
  });
}

export function deleteDemoDecision(generation: string, id: string, latestId: string | null) {
  return withDemo(generation, "readwrite", (state, save) => {
    if (state.deleted.includes(id)) return;
    const detail = findDecision(state, id);
    if ((detail.entries.at(-1)?.id ?? null) !== latestId) throw new DecisionError("entry_conflict");
    state.records = state.records.filter(({ record }) => record.id !== id);
    state.deleted.push(id);
    save();
  });
}

export async function openExample(generation: string) {
  return withDemo(generation, "readwrite", (state, save) => {
    const existing = state.records.find(({ record }) => record.example);
    if (existing) return existing.record.id;
    const id = state.deleted.includes(EXAMPLE_ID) ? crypto.randomUUID() : EXAMPLE_ID;
    const base = { status: "available", batch_id: "example", source: "가상 자료", basis: "adjusted_close" } as const;
    state.records.push({
      record: {
        id,
        stock_code: "EXAM01",
        stock_name: "다온전자",
        recorded_at: "2026-10-30T06:30:00.000Z",
        schema_version: 1,
        checklist_version: 1,
        expectation: "제품 판매가 늘어 다음 실적에서도 매출이 커질 거라고 생각했어요.",
        contrary: "다음 실적의 매출 증가 폭이 줄면 처음 읽은 자료를 다시 볼 거예요.",
        recheck: { kind: "date", due_on: "2026-11-27" },
        checklist: makeChecklist(QUESTIONS, [
          { id: "purpose", answer: "checked" },
          { id: "source", answer: "checked" },
          { id: "contrary", answer: "not_checked" },
          { id: "risk", answer: "checked" },
        ]),
        evidence: exampleEvidence(EXAMPLE_REPORTS[0]),
        price_snapshot: { ...base, trade_date: "2026-10-30", close: 50000 },
        legacy_note_updated_at: null,
        example: true,
      },
      command: "example",
      reviewCommands: {},
      entries: [{
        id: "adde0000-0000-4000-a000-000000000002",
        decision_id: id,
        kind: "review",
        ordinal: 1,
        reviewed_at: "2026-11-27T07:00:00.000Z",
        current_thought: "매출은 늘었지만 증가 폭과 영업이익률은 줄었어요.",
        checklist: makeChecklist(QUESTIONS, [{ id: "source", answer: "checked" }, { id: "contrary", answer: "not_checked" }]),
        learning: "매출이 늘어도 이익 비율은 줄 수 있어요.",
        next_check: "다음 실적에서 매출과 영업이익을 함께 볼게요.",
        recheck_update: "keep",
        recheck: null,
        evidence: exampleEvidence(EXAMPLE_REPORTS[1]),
        price_result: {
          ...base,
          start_date: "2026-10-30",
          end_date: "2026-11-27",
          start_close: 50000,
          end_close: 52000,
          change_percent: (52000 / 50000 - 1) * 100,
          benchmark: { status: "available", start_value: 3000, end_value: 3180, change_percent: (3180 / 3000 - 1) * 100 },
          correction_status: "unknown",
        },
      }],
    });
    save();
    return id;
  });
}
