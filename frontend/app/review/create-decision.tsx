"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { DecisionError, QUESTIONS, STOCK_CODE, type CreateInput, type Identity, type StockContext } from "@/lib/decision-review/model";
import { saveDecision, stockContext } from "@/lib/decision-review/repository";
import { DraftFields, useDraft } from "./review-drafts";
import {
  ChecklistFields, SaveNotice, SourceFields, TextField, checkedAnswers, dateText, errorText, fieldClass,
  formText, readSource, useCommand,
} from "./review-fields";
import { PricePreview } from "./review-price";

export default function CreateDecision({ identity, requestedStock }: {
  identity: Identity;
  requestedStock: string | null;
}) {
  const router = useRouter();
  const [context, setContext] = useState<StockContext | null>(null);
  const [lookup, setLookup] = useState({ count: 0, code: requestedStock ?? "" });
  const [loadError, setLoadError] = useState("");
  const [validation, setValidation] = useState("");
  const draft = useDraft("decision");
  const copying = draft.fields.copying === "true";
  const skip = draft.fields.skip === "true";
  const [loading, setLoading] = useState(Boolean(requestedStock));
  const command = useCommand();

  useEffect(() => {
    if (!lookup.code) return;
    let active = true;
    void stockContext(identity, lookup.code).then((next) => {
      if (active) setContext(next);
    }).catch((cause: unknown) => {
      if (active) setLoadError(errorText(cause));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [identity, lookup]);

  function load(code: string) {
    setLoading(true);
    setLoadError("");
    setLookup({ count: lookup.count + 1, code });
  }

  function chooseStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = formText(new FormData(event.currentTarget), "stock").toUpperCase();
    if (!STOCK_CODE.test(code)) {
      setLoadError(errorText(new DecisionError("stock_not_found")));
      return;
    }
    if (code === requestedStock) load(code);
    else router.push(`/review?stock=${code}`);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!context || loading) return;
    const data = new FormData(event.currentTarget);
    const expectation = copying ? context.legacy?.text : formText(data, "expectation");
    const dueOn = formText(data, "date");
    const condition = formText(data, "condition");
    if (!expectation) {
      setValidation("투자 전에 기대한 점을 적어 주세요.");
      return;
    }
    if (dueOn && condition) {
      setValidation("다시 볼 날짜와 조건 중 하나만 남겨 주세요.");
      return;
    }
    let evidence;
    try {
      evidence = readSource(data);
    } catch (cause) {
      setValidation(cause instanceof Error ? cause.message : errorText(cause));
      return;
    }
    const input: CreateInput = {
      stock_code: context.stock.code,
      schema_version: 1,
      checklist_version: 1,
      contrary: formText(data, "contrary") || undefined,
      recheck: dueOn ? { kind: "date", due_on: dueOn } : condition ? { kind: "manual", text: condition } : { kind: "none" },
      self_report: checkedAnswers(data, QUESTIONS),
      evidence,
      expected_batch_id: copying || skip ? null : context.price.batch_id ?? null,
      skip_price: copying || skip,
      ...(copying && context.legacy ?
        { legacy_source: { stock_code: lookup.code, expected_updated_at: context.legacy.updatedAt } } :
        { expectation }),
    };
    setValidation("");
    void command.run(input, async (id) => {
      await saveDecision(identity, id, input, context.stock.name);
      draft.clear();
    }, (savedId) => {
      router.replace(`/review?decision=${savedId}`);
    });
  }

  if (!context) return (
    <form onSubmit={chooseStock} className="surface grid gap-4 p-6">
      <h2 className="text-xl font-semibold">어떤 종목을 살펴봤나요?</h2>
      <label className="grid gap-2">
        종목 코드
        <input name="stock" defaultValue={lookup.code} className={fieldClass} maxLength={6} required />
      </label>
      {loading && <p role="status">종목을 확인하는 중이에요.</p>}
      {loadError && <p role="alert" className="text-sm text-danger">{loadError}</p>}
      <button className="btn-primary justify-self-start" disabled={loading}>종목 확인</button>
    </form>
  );

  return <DraftFields.Provider value={draft}>
    <form onSubmit={submit} className="surface grid min-w-0 gap-6 p-6">
      <header className="grid gap-2">
        <h2 className="text-xl font-semibold">{context.stock.name} 판단 기록</h2>
        <p className="text-sm text-body">기대와 다시 확인할 일을 남겨요. 돌아볼 때 이 기록을 함께 볼 수 있어요.</p>
      </header>
      <fieldset disabled={command.pending} className="grid min-w-0 gap-6">
        {context.legacy && (
          <div className="grid min-w-0 gap-2">
            <p className="text-sm text-muted">기존 메모, 마지막 수정 {dateText(context.legacy.updatedAt)}</p>
            <p className="whitespace-pre-wrap wrap-anywhere">{context.legacy.text}</p>
            <button type="button" className="btn-text justify-self-start" onClick={() => draft.set("copying", String(!copying))}>
              {copying ? "복사 취소" : "기존 메모 복사"}
            </button>
          </div>
        )}
        {copying && context.legacy ?
          <TextField key="copied" name="copied" label="투자 전에 기대한 점" readOnlyValue={context.legacy.text} /> :
          <TextField key="expectation" name="expectation" label="투자 전에 기대한 점" required maxLength={1000} />}
        <TextField name="contrary" label="기대와 다른 상황" />
        <p className="text-sm text-body">다시 볼 날짜나 조건을 하나 남길 수 있어요.</p>
        <TextField name="condition" label="다시 볼 조건" maxLength={240} />
        <label className="grid min-w-0 gap-2">
          다시 볼 날짜
          <input type="date" name="date" value={draft.fields.date ?? ""}
            onChange={(event) => draft.set("date", event.currentTarget.value)} className={fieldClass} />
        </label>
        <ChecklistFields questions={QUESTIONS} />
        <SourceFields />
        {identity.mode === "supabase" && !copying && (
          <PricePreview price={context.price} skip={skip} onSkip={(next) => draft.set("skip", String(next))} onReload={() => load(lookup.code)} />
        )}
      </fieldset>
      <SaveNotice message={validation || command.issue?.message || loadError}>
        {command.issue?.status === "source_changed" && (
          <button type="button" className="btn-text justify-self-start" disabled={loading} onClick={() => load(lookup.code)}>새 가격 자료 확인</button>
        )}
        {command.issue?.status?.startsWith("legacy_source_") && command.issue.status !== "legacy_source_duplicate" && (
          <button type="button" className="btn-text justify-self-start" disabled={loading} onClick={() => {
            draft.set("copying", "false");
            load(lookup.code);
          }}>기존 메모 다시 확인</button>
        )}
      </SaveNotice>
      <button type="submit" className="btn-primary justify-self-start" disabled={command.pending || loading}>
        {command.pending ? "저장 중" : "판단 기록 저장"}
      </button>
    </form>
  </DraftFields.Provider>;
}
