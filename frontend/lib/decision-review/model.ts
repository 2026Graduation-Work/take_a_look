import { isRecord } from "@/lib/profiling-rules";
import { kstDay } from "@/lib/display";

export const CHECKLIST_VERSION = 1;
export const QUESTIONS = [
  { id: "purpose", question: "돈을 쓸 시기와 투자 기간을 생각했나요?" },
  { id: "source", question: "회사에서 낸 자료를 직접 확인했나요?" },
  { id: "contrary", question: "기대와 다른 자료도 찾아봤나요?" },
  { id: "risk", question: "가격이 내려갈 때 감당할 범위를 정했나요?" },
  { id: "recheck", question: "언제, 무엇을 다시 볼지 정했나요?" },
];

export const ANSWERS = {
  not_answered: "답하지 않았어요",
  checked: "확인했어요",
  not_checked: "아직 확인하지 않았어요",
  not_applicable: "이번에는 해당 없어요",
} as const;

export type Answer = keyof typeof ANSWERS;
export type SelfReport = { id: string; answer: Answer };
export type Check = SelfReport & { question: string };
export type Source = { origin: "user"; title: string; url?: string | null; note?: string | null };
export type Schedule =
  | { kind: "none" }
  | { kind: "date"; due_on: string }
  | { kind: "manual"; text: string };
export type ScheduleUpdate =
  | { recheck_update: "keep" | "clear"; recheck?: never }
  | { recheck_update: "set"; recheck: Exclude<Schedule, { kind: "none" }> };
export type LegacySource = { stock_code: string; expected_updated_at: string };

type MissingPrice = { status: "missing" | "error"; reason: string; batch_id?: string };
type PriceProvenance = {
  batch_id: string;
  source: string;
  basis: string;
  published_at?: string;
  read_at?: string;
  release_id?: string;
  pack_id?: string | null;
  payload_sha256?: string;
};

export type PriceSnapshot = MissingPrice | (PriceProvenance & {
  status: "available";
  trade_date: string;
  close: number;
});
export type PriceResult = MissingPrice | (PriceProvenance & {
  status: "available";
  start_date: string;
  end_date: string;
  start_close: number;
  end_close: number;
  change_percent: number;
  benchmark: MissingPrice | { status: "available"; start_value: number; end_value: number; change_percent: number };
  correction_status: "unknown";
});

export type DecisionSummary = {
  id: string;
  stock_code: string;
  stock_name: string;
  recorded_at: string;
  latest_reviewed_at: string | null;
};
export type Decision = Omit<DecisionSummary, "latest_reviewed_at"> & {
  schema_version: number;
  checklist_version: number;
  expectation: string;
  contrary: string | null;
  recheck: Schedule;
  checklist: Check[];
  evidence: Source | null;
  price_snapshot: PriceSnapshot;
  legacy_note_updated_at: string | null;
  example?: boolean;
};
type EntryBase = {
  id: string;
  decision_id: string;
  ordinal: number;
  reviewed_at: string;
  price_result: PriceResult;
};
export type Review = EntryBase & {
  kind: "review";
  current_thought: string;
  checklist: Check[];
  learning: string | null;
  next_check: string;
  recheck_update: "keep" | "clear" | "set";
  recheck: Schedule | null;
  evidence: Source | null;
  amends_target_kind?: "record" | "entry" | null;
  amends_id?: string | null;
  amend_reason?: string | null;
};
export type Correction = EntryBase & {
  kind: "source_correction";
  corrects_id: string;
  corrected_at: string;
  correction_reason: string;
};
export type Entry = Review | Correction;
export type DecisionDetail = { record: Decision; entries: Entry[] };

type SourceInput = {
  self_report: SelfReport[];
  evidence?: Source;
  expected_batch_id: string | null;
  skip_price: boolean;
};
export type CreateInput = SourceInput & {
  stock_code: string;
  schema_version: 1;
  checklist_version: 1;
  contrary?: string;
  recheck: Schedule;
} & (
  | { expectation: string; legacy_source?: never }
  | { legacy_source: LegacySource; expectation?: never }
);
export type Amend = { amends_target_kind: "record" | "entry"; amends_id: string; amend_reason: string };
export type ReviewInput = SourceInput & ScheduleUpdate & Partial<Amend> & {
  checklist_version: 1;
  current_thought: string;
  learning?: string;
  next_check: string;
};
export type CorrectInput = {
  corrects_id: string;
  correction_reason: string;
  expected_batch_id: string;
};

export type LegacyNote = { text: string; updatedAt: string };
export type Stock = { code: string; name: string };
export type StockContext = { stock: Stock; legacy: LegacyNote | null; price: PriceSnapshot };
export type Identity = { mode: "demo"; generation: string } | { mode: "supabase"; uid: string };

export const STOCK_CODE = /^[0-9A-Z]{6}$/;
export const DECISION_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const PAGE_SIZE = 3;
export const NO_DEMO_PRICE: MissingPrice = { status: "missing", reason: "no_rows" };

export function makeChecklist(questions: readonly { id: string; question: string }[], answers: SelfReport[]): Check[] {
  const byId = new Map(answers.map(({ id, answer }) => [id, answer]));
  return questions.map(({ id, question }) => ({ id, question, answer: byId.get(id) ?? "not_answered" }));
}

export function userReviews(entries: Entry[]): Review[] {
  return entries.filter((entry): entry is Review => entry.kind === "review");
}

export function reviewSchedules(initial: Schedule, reviews: Review[]) {
  let schedule = initial;
  return reviews.map((review) => {
    if (review.recheck_update === "clear") schedule = { kind: "none" };
    if (review.recheck_update === "set" && review.recheck) schedule = review.recheck;
    return { review, schedule };
  });
}

export function currentCorrection(entries: Entry[], review: Review): Correction | undefined {
  let latest: Correction | undefined;
  for (const entry of entries) {
    if (entry.kind === "source_correction" && entry.corrects_id === (latest?.id ?? review.id)) latest = entry;
  }
  return latest;
}

export function koreaToday(): string {
  return kstDay(Date.now());
}

export function safeSourceUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username && !parsed.password ? parsed.href : null;
  } catch {
    return null;
  }
}

export class DecisionError extends Error {
  constructor(readonly status: string, message = "기록을 읽거나 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.") {
    super(message);
  }
}

export function checkedRpcResult(value: unknown, expected: "saved" | "deleted" | "no_change") {
  if (!isRecord(value) || typeof value.status !== "string") throw new DecisionError("invalid_response");
  if (value.status !== expected) throw new DecisionError(value.status);
}
