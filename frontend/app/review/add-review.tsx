"use client";

import { useState, type FormEvent } from "react";
import {
  CHECKLIST_VERSION, type Amend, type DecisionDetail, type Identity, type PriceSnapshot,
  type ReviewInput, type ScheduleUpdate,
} from "@/lib/decision-review/model";
import { saveReview } from "@/lib/decision-review/repository";
import { DraftFields, useDraft } from "./review-drafts";
import {
  ChecklistFields, SaveNotice, SourceFields, TextField, checkedAnswers, errorText, fieldClass,
  formText, readSource, useCommand,
} from "./review-fields";
import { PricePreview } from "./review-price";

export default function AddReview({ detail, identity, price, refresh, reloadPrice, onSaved }: {
  detail: DecisionDetail;
  identity: Identity;
  price: PriceSnapshot;
  refresh: () => void;
  reloadPrice: () => void;
  onSaved: () => void;
}) {
  const [draftVersion, setDraftVersion] = useState(0);
  const [validation, setValidation] = useState("");
  const draft = useDraft("review");
  const schedule = draft.fields.schedule === "set" || draft.fields.schedule === "clear" ? draft.fields.schedule : "keep";
  const manual = draft.fields.manual === "true";
  const amend = draft.fields.amend ?? "";
  const skip = draft.fields.skip === "true";
  const command = useCommand();
  const { record, entries } = detail;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const currentThought = formText(data, "current");
    const nextCheck = formText(data, "next");
    if (!currentThought || !nextCheck) {
      setValidation("지금 생각과 다음에 확인할 점을 적어 주세요.");
      return;
    }
    let recheckUpdate: ScheduleUpdate;
    if (schedule === "set") {
      const value = formText(data, manual ? "condition" : "date");
      if (!value) {
        setValidation("다시 볼 날짜나 조건을 적어 주세요.");
        return;
      }
      recheckUpdate = { recheck_update: "set", recheck: manual ? { kind: "manual", text: value } : { kind: "date", due_on: value } };
    } else {
      recheckUpdate = { recheck_update: schedule };
    }
    let evidence;
    try {
      evidence = readSource(data);
    } catch (cause) {
      setValidation(cause instanceof Error ? cause.message : errorText(cause));
      return;
    }
    const reason = formText(data, "amend-reason");
    if (amend && !reason) {
      setValidation("정정하는 이유를 적어 주세요.");
      return;
    }
    const amendment: Amend | undefined = amend ? {
      amends_target_kind: amend === "record" ? "record" : "entry",
      amends_id: amend === "record" ? record.id : amend,
      amend_reason: reason,
    } : undefined;
    const input: ReviewInput = {
      checklist_version: CHECKLIST_VERSION,
      current_thought: currentThought,
      next_check: nextCheck,
      learning: formText(data, "learning") || undefined,
      self_report: checkedAnswers(data, record.checklist),
      expected_batch_id: skip ? null : price.batch_id ?? null,
      skip_price: skip,
      evidence,
      ...recheckUpdate,
      ...amendment,
    };
    const latest = entries.at(-1)?.id ?? null;
    setValidation("");
    void command.run({ input, latest }, async (id) => {
      await saveReview(identity, record.id, id, latest, input);
      draft.clear();
    }, () => {
      setDraftVersion((version) => version + 1);
      onSaved();
    });
  }

  if (record.schema_version !== 1 || record.checklist_version !== CHECKLIST_VERSION) {
    return <p className="surface p-6 text-sm text-body">이 기록은 읽을 수 있어요. 새 점검을 저장하는 기능은 준비 중이에요.</p>;
  }

  return <DraftFields.Provider value={draft}>
    <form key={draftVersion} onSubmit={submit} className="surface grid min-w-0 gap-6 p-6">
      <h2 className="text-xl font-semibold">이번 점검 남기기</h2>
      <fieldset disabled={command.pending} className="grid min-w-0 gap-6">
        <TextField name="current" label="지금 생각 (필수)" required />
        <ChecklistFields questions={record.checklist} historical />
        <TextField name="learning" label="알게 된 점 (선택)" />
        <TextField name="next" label="다음에 확인할 점 (필수)" required maxLength={240} />
        <SourceFields />
        <fieldset className="grid gap-2">
          <legend className="mb-2 font-semibold">다시 볼 일정</legend>
          {([
            ["keep", "일정 유지"], ["clear", "일정 해제"], ["set", "일정 바꾸기"],
          ] as const).map(([value, label]) => (
            <label key={value} className="flex min-h-11 items-center gap-2">
              <input type="radio" name="schedule" className="accent-brand-accent"
                checked={schedule === value} onChange={() => draft.set("schedule", value)} />{label}
            </label>
          ))}
          {schedule === "set" && (
            <>
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={manual} onChange={(event) => draft.set("manual", String(event.currentTarget.checked))} />
                날짜 대신 조건 남기기
              </label>
              {manual ? <TextField name="condition" label="다시 볼 조건" required maxLength={240} /> :
                <label className="grid min-w-0 gap-2">다시 볼 날짜<input type="date" name="date" value={draft.fields.date ?? ""}
                  onChange={(event) => draft.set("date", event.currentTarget.value)} className={fieldClass} required /></label>}
            </>
          )}
        </fieldset>
        <details className="disclosure">
          <summary>이전 기록 정정</summary>
          <div className="grid gap-4 pt-2">
            <label className="grid gap-2">
              정정할 기록
              <select className={fieldClass} value={amend} onChange={(event) => draft.set("amend", event.currentTarget.value)}>
                <option value="">정정할 내용 없음</option>
                <option value="record">처음 남긴 판단</option>
                {entries.filter((entry) => entry.kind === "review").map((entry) =>
                  <option key={entry.id} value={entry.id}>점검 {entry.ordinal}</option>
                )}
              </select>
            </label>
            {amend && <TextField name="amend-reason" label="정정 이유" required />}
          </div>
        </details>
        {identity.mode === "supabase" && <PricePreview price={price} skip={skip} onSkip={(next) => draft.set("skip", String(next))} onReload={reloadPrice} />}
      </fieldset>
      <SaveNotice message={validation || command.issue?.message}>
        {command.issue?.status === "source_changed" && <button type="button" className="btn-text justify-self-start" onClick={reloadPrice}>새 가격 자료 확인</button>}
        {command.issue?.status === "entry_conflict" &&
          <button type="button" className="btn-text justify-self-start" onClick={refresh}>최근 점검 다시 읽기</button>}
      </SaveNotice>
      <button type="submit" className="btn-primary justify-self-start" disabled={command.pending}>
        {command.pending ? "저장 중" : "점검 저장"}
      </button>
    </form>
  </DraftFields.Provider>;
}
