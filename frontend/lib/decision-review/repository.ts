"use client";

import { isRecord } from "@/lib/profiling-rules";
import { getSupabaseClient } from "@/lib/supabase";
import { addDemoReview, createDemoDecision, deleteDemoDecision, demoDetail, demoList, demoStock } from "./demo";
import {
  ANSWERS, DECISION_ID, DecisionError, NO_DEMO_PRICE, PAGE_SIZE, STOCK_CODE, checkedRpcResult,
  type CorrectInput, type CreateInput, type Decision, type DecisionDetail, type DecisionSummary, type Entry,
  type Identity, type PriceResult, type PriceSnapshot, type ReviewInput, type StockContext,
} from "./model";

const SUMMARY = "id,recorded_at,stock_code,stock_name";
const RECORD = SUMMARY + ",schema_version,checklist_version,expectation,contrary,recheck,checklist,evidence,price_snapshot,legacy_note_updated_at";
const ENTRY = "id,decision_id,ordinal,kind,reviewed_at,current_thought,checklist,learning,next_check,recheck_update,recheck,evidence,price_result,corrects_id,corrected_at,correction_reason,amends_target_kind,amends_id,amend_reason";

const day = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const timestamp = (value: unknown) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const positive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0;
const textOrNull = (value: unknown) => typeof value === "string" || value === null;
const validId = (value: unknown) => typeof value === "string" && DECISION_ID.test(value);
const dataError = () => new DecisionError("invalid_response");

function price(value: unknown, snapshot: true): PriceSnapshot;
function price(value: unknown, snapshot: false): PriceResult;
function price(value: unknown, snapshot: boolean): PriceSnapshot | PriceResult {
  if (!isRecord(value)) throw dataError();
  if ((value.status === "missing" || value.status === "error") && typeof value.reason === "string") {
    if (value.batch_id !== undefined && typeof value.batch_id !== "string") throw dataError();
    return value as PriceSnapshot;
  }
  if (value.status !== "available" || typeof value.batch_id !== "string") throw dataError();
  if (snapshot) {
    if (!day(value.trade_date) || !positive(value.close)) throw dataError();
    return value as PriceSnapshot;
  }
  if (!day(value.start_date) || !day(value.end_date) || !positive(value.start_close) || !positive(value.end_close) ||
    typeof value.change_percent !== "number" || !Number.isFinite(value.change_percent) ||
    !isRecord(value.benchmark)) throw dataError();
  const { benchmark } = value;
  if (benchmark.status === "available") {
    if (!positive(benchmark.start_value) || !positive(benchmark.end_value) ||
      typeof benchmark.change_percent !== "number" || !Number.isFinite(benchmark.change_percent)) throw dataError();
  } else if ((benchmark.status !== "missing" && benchmark.status !== "error") || typeof benchmark.reason !== "string") {
    throw dataError();
  }
  return value as PriceResult;
}

function validSchedule(value: unknown): boolean {
  return isRecord(value) && (
    value.kind === "none" ||
    (value.kind === "date" && day(value.due_on)) ||
    (value.kind === "manual" && typeof value.text === "string")
  );
}

function validChecklist(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) => isRecord(item) && typeof item.id === "string" &&
    typeof item.question === "string" && typeof item.answer === "string" && Object.hasOwn(ANSWERS, item.answer));
}

function validEvidence(value: unknown): boolean {
  return value === null || (isRecord(value) && value.origin === "user" && typeof value.title === "string" &&
    (value.note === undefined || textOrNull(value.note)) &&
    (value.url === undefined || textOrNull(value.url)));
}

function summary(value: unknown): Omit<DecisionSummary, "latest_reviewed_at"> {
  if (!isRecord(value) || !validId(value.id) || typeof value.stock_name !== "string" ||
    typeof value.stock_code !== "string" || !STOCK_CODE.test(value.stock_code) || !timestamp(value.recorded_at)) throw dataError();
  return value as Omit<DecisionSummary, "latest_reviewed_at">;
}

function parseRecord(value: unknown): Decision {
  summary(value);
  if (!isRecord(value) || typeof value.schema_version !== "number" || typeof value.checklist_version !== "number" ||
    typeof value.expectation !== "string" || !textOrNull(value.contrary) || !validSchedule(value.recheck) ||
    !validChecklist(value.checklist) || !validEvidence(value.evidence) ||
    (value.legacy_note_updated_at !== null && !timestamp(value.legacy_note_updated_at))) throw dataError();
  price(value.price_snapshot, true);
  return value as Decision;
}

function parseEntry(value: unknown): Entry {
  if (!isRecord(value) || !validId(value.id) || !validId(value.decision_id) ||
    typeof value.ordinal !== "number" || !Number.isSafeInteger(value.ordinal) || value.ordinal < 1 || !timestamp(value.reviewed_at)) {
    throw dataError();
  }
  price(value.price_result, false);
  if (value.kind === "source_correction") {
    if (!validId(value.corrects_id) || !timestamp(value.corrected_at) || typeof value.correction_reason !== "string") throw dataError();
  } else if (value.kind !== "review" || typeof value.current_thought !== "string" || !validChecklist(value.checklist) ||
    !textOrNull(value.learning) || typeof value.next_check !== "string" || !validEvidence(value.evidence) ||
    (value.recheck_update !== "keep" && value.recheck_update !== "clear" && value.recheck_update !== "set") ||
    (value.recheck_update === "set" ? !validSchedule(value.recheck) : value.recheck !== null) ||
    (value.amend_reason !== undefined && !textOrNull(value.amend_reason))) throw dataError();
  return value as Entry;
}

async function account(uid: string) {
  const client = getSupabaseClient();
  if (!client) throw new DecisionError("not_enabled");
  const { data, error } = await client.auth.getSession();
  if (error || data.session?.user.id !== uid) throw new DecisionError("session_changed");
  return client;
}

async function read<T>(request: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await request;
  if (error) throw new DecisionError("query_failed");
  return data;
}

export async function decisions(identity: Identity, cursor?: DecisionSummary): Promise<DecisionSummary[]> {
  if (identity.mode === "demo") return demoList(identity.generation, cursor);
  const client = await account(identity.uid);
  let query = client.from("decision_records").select(SUMMARY).order("recorded_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE_SIZE + 1);
  if (cursor) {
    query = query.or(`recorded_at.lt.${cursor.recorded_at},and(recorded_at.eq.${cursor.recorded_at},id.lt.${cursor.id})`);
  }
  const rows = await read(query);
  if (!Array.isArray(rows)) throw dataError();
  const list = await Promise.all(rows.map(async (value): Promise<DecisionSummary> => {
    const row = summary(value);
    const last = await read(client.from("decision_reviews").select("reviewed_at")
      .eq("decision_id", row.id).eq("kind", "review").order("ordinal", { ascending: false }).limit(1).maybeSingle());
    if (last && !timestamp(last.reviewed_at)) throw dataError();
    return { ...row, latest_reviewed_at: last?.reviewed_at ?? null };
  }));
  await account(identity.uid);
  return list;
}

export async function decision(identity: Identity, id: string): Promise<DecisionDetail> {
  if (identity.mode === "demo") return demoDetail(identity.generation, id);
  const client = await account(identity.uid);
  const row = await read(client.from("decision_records").select(RECORD).eq("id", id).maybeSingle());
  if (!row) throw new DecisionError("record_not_found");
  const entries: Entry[] = [];
  const pageSize = 100;
  for (let after = 0;;) {
    const rows = await read(client.from("decision_reviews").select(ENTRY)
      .eq("decision_id", id).gt("ordinal", after).order("ordinal").limit(pageSize));
    if (!Array.isArray(rows)) throw dataError();
    const page = rows.map(parseEntry);
    for (const entry of page) {
      if (entry.decision_id !== id || entry.ordinal <= after) throw dataError();
      after = entry.ordinal;
      entries.push(entry);
    }
    if (page.length < pageSize) break;
  }
  await account(identity.uid);
  return { record: parseRecord(row), entries };
}

export async function previewPrice(identity: Identity, code: string): Promise<PriceSnapshot> {
  if (identity.mode === "demo") return NO_DEMO_PRICE;
  const client = await account(identity.uid);
  const { data, error } = await client.rpc("preview_decision_price", { p_stock_code: code });
  await account(identity.uid);
  if (error) return { status: "error", reason: "query_failed" };
  try {
    return price(data, true);
  } catch {
    return { status: "error", reason: "invalid_response" };
  }
}

export async function stockContext(identity: Identity, code: string): Promise<StockContext> {
  if (!STOCK_CODE.test(code)) throw new DecisionError("stock_not_found");
  if (identity.mode === "demo") return demoStock(code);
  const client = await account(identity.uid);
  const [row, note, price] = await Promise.all([
    read(client.from("stocks").select("code,name").eq("code", code).maybeSingle()),
    read(client.from("stock_notes").select("note,updated_at").eq("stock_code", code).maybeSingle()),
    previewPrice(identity, code),
  ]);
  await account(identity.uid);
  if (!row) throw new DecisionError("stock_not_found");
  if (row.code !== code || typeof row.name !== "string" ||
    (note && (typeof note.note !== "string" || !timestamp(note.updated_at)))) throw dataError();
  return { stock: row, legacy: note ? { text: note.note, updatedAt: note.updated_at } : null, price };
}

async function rpc(identity: Extract<Identity, { mode: "supabase" }>, name: string, args: Record<string, unknown>, expected: "saved" | "deleted") {
  const client = await account(identity.uid);
  const { data, error } = await client.rpc(name, { p_expected_auth_uid: identity.uid, ...args });
  await account(identity.uid);
  if (error) throw new DecisionError("write_failed", "저장 결과를 확인하지 못했어요. 입력을 그대로 두고 다시 시도해 주세요.");
  if (name === "correct_decision_price" && isRecord(data) && data.status === "no_change") return "no_change";
  checkedRpcResult(data, expected);
  return expected;
}

export async function saveDecision(identity: Identity, id: string, input: CreateInput, stockName: string) {
  if (identity.mode === "demo") return createDemoDecision(identity.generation, id, input, stockName);
  await rpc(identity, "create_decision_record", { p_id: id, p_input: input }, "saved");
}

export async function saveReview(identity: Identity, decisionId: string, id: string, latestId: string | null, input: ReviewInput) {
  if (identity.mode === "demo") return addDemoReview(identity.generation, decisionId, id, latestId, input);
  await rpc(identity, "add_decision_review", { p_decision_id: decisionId, p_id: id, p_expected_latest_id: latestId, p_input: input }, "saved");
}

export async function correctPrice(identity: Extract<Identity, { mode: "supabase" }>, decisionId: string, id: string, latestId: string, input: CorrectInput) {
  return rpc(identity, "correct_decision_price", { p_decision_id: decisionId, p_id: id, p_expected_latest_id: latestId, p_input: input }, "saved");
}

export async function deleteDecision(identity: Identity, decisionId: string, latestId: string | null) {
  if (identity.mode === "demo") return deleteDemoDecision(identity.generation, decisionId, latestId);
  await rpc(identity, "delete_decision_record", { p_decision_id: decisionId, p_expected_latest_id: latestId }, "deleted");
}
