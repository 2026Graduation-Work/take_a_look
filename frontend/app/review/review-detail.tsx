"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import ConfirmButton from "@/app/components/confirm-button";
import { EXAMPLE_REPORTS } from "@/lib/decision-review/demo";
import {
  ANSWERS, NO_DEMO_PRICE, currentCorrection, koreaToday, reviewSchedules, safeSourceUrl, userReviews,
  type DecisionDetail, type Identity, type PriceSnapshot, type Review, type Schedule, type Source,
} from "@/lib/decision-review/model";
import { correctPrice, decision, deleteDecision, previewPrice } from "@/lib/decision-review/repository";
import AddReview from "./add-review";
import { DraftFields, useDraft } from "./review-drafts";
import { PriceMovement } from "./review-price";
import { SaveNotice, TextField, dateText, errorText, formText, useCommand } from "./review-fields";

export default function ReviewDetail({ identity, decisionId }: {
  identity: Identity;
  decisionId: string;
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<DecisionDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  const [refetch, setRefetch] = useState(0);
  const [price, setPrice] = useState<PriceSnapshot>(NO_DEMO_PRICE);
  const [priceReload, setPriceReload] = useState(0);
  const [notice, setNotice] = useState<{ text: string; focus?: true } | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [more, setMore] = useState(false);
  const removal = useCommand();
  const correctionCommand = useCommand();
  const correctionDraft = useDraft("price");
  const stockCode = detail?.record.stock_code;
  const load = () => {
    setLoadError("");
    setRefetch((version) => version + 1);
  };
  const reloadPrice = () => setPriceReload((version) => version + 1);

  useEffect(() => {
    let active = true;
    void decision(identity, decisionId).then((result) => {
      if (!active) return;
      setDetail(result);
    }).catch((cause: unknown) => {
      if (active) setLoadError(errorText(cause));
    });
    return () => { active = false; };
  }, [identity, decisionId, refetch]);

  useEffect(() => {
    if (!stockCode || identity.mode === "demo") return;
    let active = true;
    void previewPrice(identity, stockCode).then((result) => {
      if (active) setPrice(result);
    }).catch(() => {
      if (active) setPrice({ status: "error", reason: "query_failed" });
    });
    return () => { active = false; };
  }, [identity, stockCode, priceReload]);

  useEffect(() => {
    const message = noticeRef.current;
    if (!notice?.focus || !message) return;
    message.focus({ preventScroll: true });
    message.scrollIntoView({ block: "center" });
  }, [notice]);

  if (!detail) return (
    <div className="surface grid gap-2 p-6">
      {!loadError ? <p role="status">판단 기록을 불러오는 중이에요.</p> :
        <>
          <SaveNotice message={loadError} />
          <button type="button" className="btn-text justify-self-start" onClick={load}>기록 다시 읽기</button>
        </>}
    </div>
  );

  const { record, entries } = detail;
  const history = reviewSchedules(record.recheck, userReviews(entries));
  const reviewOrdinals = new Map(history.map(({ review }) => [review.id, review.ordinal]));
  const latest = history.at(-1)?.review;
  const latestEntryId = entries.at(-1)?.id ?? null;
  const schedule = history.at(-1)?.schedule ?? record.recheck;
  const effectiveCorrection = latest ? currentCorrection(entries, latest) : undefined;
  const priceTarget = effectiveCorrection ?? latest;

  function correct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (identity.mode !== "supabase" || price.status !== "available" || !priceTarget || !latestEntryId) return;
    const reason = formText(new FormData(event.currentTarget), "reason");
    if (!reason) return;
    const input = { corrects_id: priceTarget.id, expected_batch_id: price.batch_id, correction_reason: reason };
    let unchanged = false;
    void correctionCommand.run({ input, latestEntryId }, async (id) => {
      unchanged = await correctPrice(identity, decisionId, id, latestEntryId, input) === "no_change";
      correctionDraft.clear();
    }, () => {
      setNotice({ text: unchanged ? "비교에 쓴 가격 자료가 같아요." : "가격 정정을 따로 저장했어요." });
      load();
    });
  }

  return (
    <>
      <header className="grid gap-2 px-1">
        <h2 className="text-xl font-semibold">{record.stock_name} 돌아보기</h2>
        <p className="text-sm tabular-nums text-body">기록일 {dateText(record.recorded_at)}{record.example && ", 가상 종목과 자료를 쓴 예시 기록"}</p>
        {schedule.kind === "date" && <p className="text-sm text-body">
          다시 볼 날짜 {dateText(schedule.due_on)}
          {koreaToday() >= schedule.due_on && <>, 직접 정한 날짜에 닿았어요. <strong className="font-semibold">매도 지시가 아님</strong></>}
        </p>}
        {schedule.kind === "manual" && <p className="text-sm text-body wrap-anywhere">다시 볼 조건, {schedule.text}</p>}
      </header>
      {loadError && <SaveNotice message={loadError} />}
      {notice && <p ref={noticeRef} role="status" tabIndex={notice.focus ? -1 : undefined} className="px-1 text-sm font-medium">
        {notice.text}
      </p>}
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-6">
          {record.example && <ExampleComparison />}
          <div className="grid min-w-0 gap-6 lg:grid-cols-2">
            <section aria-labelledby="then-title" className="surface grid min-w-0 content-start gap-4 p-6">
              <h3 id="then-title" className="text-xl font-semibold">당시 판단과 자료</h3>
              <dl className="grid gap-4">
                <div><dt className="text-sm text-muted">투자 전에 기대한 점</dt><dd className="whitespace-pre-wrap wrap-anywhere">{record.expectation}</dd></div>
                {record.contrary && <div><dt className="text-sm text-muted">기대와 다른 상황</dt><dd className="whitespace-pre-wrap wrap-anywhere">{record.contrary}</dd></div>}
                {record.recheck.kind !== "none" && (
                  <div>
                    <dt className="text-sm text-muted">{record.recheck.kind === "date" ? "당시 정한 다시 볼 날짜" : "당시 정한 다시 볼 조건"}</dt>
                    <dd className="whitespace-pre-wrap wrap-anywhere">{record.recheck.kind === "date" ? dateText(record.recheck.due_on) : record.recheck.text}</dd>
                  </div>
                )}
              </dl>
              {record.legacy_note_updated_at && <p className="text-sm text-muted">기존 메모, 마지막 수정 {dateText(record.legacy_note_updated_at)}</p>}
              <Evidence source={record.evidence} example={record.example} />
              <details className="disclosure">
                <summary>당시 확인한 항목</summary>
                <dl className="grid gap-3 pt-2">
                  {record.checklist.map((item) => <div key={item.id}><dt>{item.question}</dt><dd className="text-sm text-muted">{ANSWERS[item.answer]}</dd></div>)}
                </dl>
              </details>
            </section>
            <section aria-labelledby="now-title" className="surface grid min-w-0 content-start gap-4 p-6">
              <h3 id="now-title" className="text-xl font-semibold">지금 판단과 자료</h3>
              {latest ?
                <>
                  <p className="text-sm text-muted">최근 점검 {dateText(latest.reviewed_at)}</p>
                  <ReviewBody review={latest} reviewOrdinals={reviewOrdinals} exampleRecord={record.example} />
                </> : <p className="text-sm text-body">아직 남긴 점검이 없어요. 새 자료를 확인하면 이번 생각을 점검에 남길 수 있어요.</p>}
            </section>
          </div>

          <PriceMovement result={latest?.price_result ?? null} original={record.price_snapshot}
            correction={effectiveCorrection} stockName={record.stock_name}>
            {identity.mode === "supabase" && priceTarget?.price_result.status === "available" && (
              <form onSubmit={correct} className="grid gap-3">
                <p className="font-medium">같은 기간의 가격 다시 확인</p>
                {price.status === "available" ?
                  <p className="text-sm text-body">현재 가격 자료에서 같은 두 거래일을 확인해요.</p> :
                  <button className="btn-text justify-self-start" type="button" onClick={reloadPrice}>새 가격 자료 확인</button>}
                <DraftFields.Provider value={correctionDraft}>
                  <TextField name="reason" label="가격을 다시 확인하는 이유" required maxLength={240} />
                </DraftFields.Provider>
                <SaveNotice message={correctionCommand.issue?.message}>
                  {correctionCommand.issue?.status === "source_changed" && <button type="button" className="btn-text justify-self-start" onClick={reloadPrice}>새 가격 자료 확인</button>}
                  {correctionCommand.issue?.status === "entry_conflict" && <button type="button" className="btn-text justify-self-start" onClick={load}>최근 점검 다시 읽기</button>}
                </SaveNotice>
                <button className="btn-secondary justify-self-start" disabled={correctionCommand.pending || price.status !== "available"}>가격 다시 확인</button>
              </form>
            )}
          </PriceMovement>
        </div>
        <AddReview detail={detail} identity={identity} price={price} refresh={load} reloadPrice={reloadPrice} onSaved={() => {
          setNotice({ text: "점검을 따로 저장했어요.", focus: true });
          load();
        }} />
      </div>

      {history.length > 0 && (
        <section aria-labelledby="history-title" className="surface grid gap-4 p-6">
          <h3 id="history-title" className="text-xl font-semibold">저장한 점검</h3>
          {history.slice(more ? 0 : -3).reverse().map(({ review, schedule }) => (
            <details key={review.id} className="disclosure">
              <summary>점검 {review.ordinal}, {dateText(review.reviewed_at)}</summary>
              <div className="grid gap-3 pt-3">
                <ReviewBody review={review} reviewOrdinals={reviewOrdinals} exampleRecord={record.example} />
                <SavedSchedule action={review.recheck_update} schedule={schedule} />
                <dl className="grid gap-2">
                  {review.checklist.map((item) => <div key={item.id}><dt>{item.question}</dt><dd className="text-sm text-muted">{ANSWERS[item.answer]}</dd></div>)}
                </dl>
                {review.id !== latest?.id && <PriceMovement
                  result={review.price_result} original={record.price_snapshot}
                  correction={currentCorrection(entries, review)} stockName={record.stock_name} embedded
                />}
              </div>
            </details>
          ))}
          {history.length > 3 && !more && <button type="button" className="btn-text justify-self-start" onClick={() => setMore(true)}>이전 점검 더 보기 ({history.length - 3})</button>}
        </section>
      )}

      <div className="grid gap-2 px-1">
        <SaveNotice message={removal.issue?.message}>
          {removal.issue?.status === "entry_conflict" && <button type="button" className="btn-text justify-self-start" onClick={load}>최근 점검 다시 읽기</button>}
        </SaveNotice>
        <ConfirmButton className="btn-text justify-self-start" title="이 판단 기록을 지울까요?"
          message="당시 판단과 여기에 남긴 모든 점검을 지워요." confirmLabel="판단 기록 지우기"
          disabled={removal.pending} onConfirm={() => {
            void removal.run(latestEntryId, async () => {
              await deleteDecision(identity, decisionId, latestEntryId);
              correctionDraft.discardPage();
            }, () => router.replace("/review"));
          }}>
          판단 기록 지우기
        </ConfirmButton>
      </div>
    </>
  );
}

function ExampleComparison() {
  return (
    <section className="surface p-6">
      <h3 id="example-comparison" className="text-xl font-semibold">가상 보고서 비교</h3>
      <table aria-labelledby="example-comparison" className="mt-4 w-full table-fixed text-left tabular-nums">
        <thead>
          <tr>
            <td className="w-2/5" />
            {EXAMPLE_REPORTS.map(({ quarter, published }, index) => (
              <th key={quarter} scope="col" className="pb-2 text-sm font-medium text-body">
                {index === 0 ? "당시" : "지금"} {quarter}
                <span className="block text-xs font-normal">{published} 발표</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {([
            ["매출 증가율", "revenueGrowth"],
            ["영업이익률", "operatingMargin"],
          ] as const).map(([label, metric]) => (
            <tr key={metric} className="border-t border-line">
              <th scope="row" className="py-2 pr-2 font-medium">{label}</th>
              {EXAMPLE_REPORTS.map((report) => <td key={report.quarter}>{report[metric]}%</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-body">매출 증가율은 전년 같은 분기 대비예요.</p>
    </section>
  );
}

const SCHEDULE_ACTION = { keep: "일정 유지", clear: "일정 해제", set: "일정 변경" };

function SavedSchedule({ action, schedule }: { action: Review["recheck_update"]; schedule: Schedule }) {
  return (
    <dl>
      <dt className="text-sm text-muted">{SCHEDULE_ACTION[action]}</dt>
      <dd className="wrap-anywhere">
        {schedule.kind === "date" ? <>다시 볼 날짜 {dateText(schedule.due_on)}</> :
          schedule.kind === "manual" ? <>다시 볼 조건, {schedule.text}</> : "정해 둔 일정이 없어요."}
      </dd>
    </dl>
  );
}

function Evidence({ source, example }: { source: Source | null; example?: boolean }) {
  if (!source) return <p className="text-sm text-muted">직접 남긴 자료가 없어요.</p>;
  const url = safeSourceUrl(source.url);
  return (
    <div className="grid gap-1 wrap-anywhere">
      <p className="text-sm text-muted">{example ? "가상 보고서" : "직접 남긴 자료"}</p>
      <p className="font-medium">{source.title}</p>
      {source.note && <p className="whitespace-pre-wrap">{source.note}</p>}
      {url && <a href={url} className="btn-text justify-self-start" rel="noreferrer" target="_blank">원자료 열기</a>}
    </div>
  );
}

function ReviewBody({ review, reviewOrdinals, exampleRecord }: {
  review: Review;
  reviewOrdinals: ReadonlyMap<string, number>;
  exampleRecord?: boolean;
}) {
  const amendedOrdinal = review.amends_id ? reviewOrdinals.get(review.amends_id) : undefined;
  return (
    <>
      <dl className="grid gap-3">
        <div><dt className="text-sm text-muted">지금 생각</dt><dd className="whitespace-pre-wrap wrap-anywhere">{review.current_thought}</dd></div>
        {review.learning && <div><dt className="text-sm text-muted">알게 된 점</dt><dd className="whitespace-pre-wrap wrap-anywhere">{review.learning}</dd></div>}
        <div><dt className="text-sm text-muted">다음에 확인할 점</dt><dd className="whitespace-pre-wrap wrap-anywhere">{review.next_check}</dd></div>
        {review.amend_reason && <>
          <div>
            <dt className="text-sm text-muted">정정 대상</dt>
            <dd>{review.amends_target_kind === "record" ? "처음 남긴 판단" : amendedOrdinal ? `점검 ${amendedOrdinal}` : "이전 점검"}</dd>
          </div>
          <div><dt className="text-sm text-muted">정정 이유</dt><dd className="whitespace-pre-wrap wrap-anywhere">{review.amend_reason}</dd></div>
        </>}
      </dl>
      <Evidence source={review.evidence} example={exampleRecord && review.ordinal === 1} />
    </>
  );
}
