"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { formatKstDateTime } from "@/lib/display";
import {
  ANSWERS, DecisionError, safeSourceUrl,
  type Answer, type Check, type SelfReport, type Source,
} from "@/lib/decision-review/model";

export const fieldClass = "block min-h-11 w-full min-w-0 rounded-md border border-line bg-white px-3 py-2 text-base text-ink";

export const dateText = (iso: string) => iso.length === 10 ? iso.replaceAll("-", ".") : formatKstDateTime(iso).slice(0, 10);

const ERRORS: Record<string, string> = {
  stock_not_found: "종목을 찾지 못했어요. 종목 코드를 확인해 주세요.",
  record_not_found: "열 수 있는 판단 기록이 없어요.",
  record_deleted: "이미 지운 판단 기록이에요.",
  not_enabled: "계정에 판단 기록을 저장하는 기능은 준비 중이에요.",
  quota_exceeded: "저장할 수 있는 기록이나 내용의 한도에 닿았어요. 글을 줄이거나 지난 기록을 정리해 주세요.",
  lifetime_id_limit: "만들 수 있는 판단 기록 수의 한도에 닿았어요. 삭제한 기록도 이 한도에 포함돼요.",
  legacy_source_changed: "기존 메모가 바뀌었어요. 다시 확인한 뒤 복사해 주세요.",
  legacy_source_missing: "기존 메모를 찾지 못했어요. 다시 확인해 주세요.",
  legacy_source_duplicate: "이 버전의 메모는 이미 판단 기록에 복사했어요.",
  source_changed: "보는 동안 가격 자료가 바뀌었어요. 새 자료를 확인하고 다시 저장해 주세요.",
  entry_conflict: "보는 동안 새 점검이 저장됐어요. 최근 점검을 확인하고 다시 저장해 주세요.",
  conflict: "보는 동안 기록이 바뀌었어요. 다시 읽은 뒤 시도해 주세요.",
  command_conflict: "기록의 저장 상태가 바뀌었어요. 다시 읽은 뒤 시도해 주세요.",
  unsupported_version: "이 기록은 읽을 수 있어요. 새 점검을 저장하는 기능은 준비 중이에요.",
  invalid_input: "입력을 확인해 주세요. 글이 길면 줄인 뒤 다시 저장해 주세요.",
  session_changed: "로그인 상태가 바뀌었어요. 다시 로그인한 뒤 확인해 주세요.",
  unauthorized: "로그인 상태를 확인해 주세요.",
  correction_unavailable: "같은 기간의 가격을 새 자료에서 확인할 수 없어요.",
};

export function errorText(cause: unknown) {
  if (cause instanceof DecisionError) return ERRORS[cause.status] ?? cause.message;
  return "기록을 읽거나 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
}

export function useCommand() {
  const previous = useRef<{ key: string; id: string } | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState<{ message: string; status: string } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function run(input: unknown, save: (id: string) => Promise<void>, done: (id: string) => void) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setIssue(null);
    const key = JSON.stringify(input);
    if (previous.current?.key !== key) previous.current = { key, id: crypto.randomUUID() };
    try {
      await save(previous.current.id);
      const savedId = previous.current.id;
      previous.current = null;
      if (mounted.current) done(savedId);
    } catch (cause) {
      if (mounted.current) setIssue({
        message: errorText(cause),
        status: cause instanceof DecisionError ? cause.status : "unknown",
      });
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  return { run, pending, issue, clear: () => setIssue(null) };
}

export function useUnsavedDraft(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const confirmNavigation = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[href]");
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const { origin, pathname, search } = window.location;
      const destination = new URL(link.href);
      if (destination.origin !== origin || (destination.pathname === pathname && destination.search === search)) return;
      if (!window.confirm("저장하지 않은 내용이 지워져요. 다른 화면으로 이동할까요?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", confirmNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", confirmNavigation, true);
    };
  }, [enabled]);
}

export function TextField({
  name, label, required = false, maxLength = 600, value, readOnly = false, onChange,
}: {
  name: string;
  label: string;
  required?: boolean;
  maxLength?: number;
  value?: string;
  readOnly?: boolean;
  onChange?: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className="font-medium">{label}</label>
      <textarea id={id} name={name} required={required} maxLength={maxLength} rows={3} value={value} readOnly={readOnly}
        onChange={onChange ? (event) => onChange(event.currentTarget.value) : undefined} className={fieldClass} />
    </div>
  );
}

export function ChecklistFields({ questions, historical = false }: {
  questions: readonly ({ id: string; question: string } | Check)[];
  historical?: boolean;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 font-semibold">확인한 항목</legend>
      <p className="text-sm text-body">직접 확인한 상태를 남겨요. 답을 고르지 않아도 저장할 수 있어요.</p>
      {questions.map((item) => (
        <label key={item.id} className="grid min-w-0 gap-1">
          <span>{item.question}</span>
          {historical && "answer" in item && <span className="text-xs text-muted">당시 답, {ANSWERS[item.answer]}</span>}
          <select className={fieldClass} aria-label={item.question} name={`check-${item.id}`} defaultValue="not_answered">
            {Object.entries(ANSWERS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      ))}
    </fieldset>
  );
}

export const formText = (data: FormData, key: string) => String(data.get(key) ?? "").trim();

export function checkedAnswers(data: FormData, questions: readonly { id: string }[]): SelfReport[] {
  return questions.map(({ id }) => ({ id, answer: formText(data, `check-${id}`) as Answer }));
}

export function SourceFields() {
  return (
    <details className="disclosure">
      <summary>직접 확인한 자료</summary>
      <div className="grid min-w-0 gap-4 pt-2">
        <label className="grid min-w-0 gap-2">자료 이름<input className={fieldClass} name="source-title" maxLength={160} /></label>
        <label className="grid min-w-0 gap-2">자료 주소<input className={fieldClass} name="source-url" type="url" maxLength={500} /></label>
        <TextField label="자료에서 확인한 내용" name="source-note" />
      </div>
    </details>
  );
}

export function readSource(data: FormData): Source | undefined {
  const title = formText(data, "source-title");
  const address = formText(data, "source-url");
  const note = formText(data, "source-note");
  if (!title && !address && !note) return undefined;
  if (!title) throw new Error("직접 확인한 자료의 이름을 적어 주세요.");
  const url = safeSourceUrl(address);
  if (address && !url) throw new Error("자료 주소는 http 또는 https로 시작해야 해요.");
  return { origin: "user", title, url, note: note || null };
}

export function SaveNotice({ message, children }: { message?: string; children?: ReactNode }) {
  return message || children ? (
    <div className="grid gap-2">
      {message && <p role="alert" className="text-sm text-danger">{message}</p>}
      {children}
    </div>
  ) : null;
}
