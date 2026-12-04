"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import DisclaimerFooter from "@/app/components/disclaimer-footer";
import { useOnboarding } from "@/app/components/onboarding-provider";
import SiteHeader from "@/app/components/site-header";
import { demoGeneration, openExample } from "@/lib/decision-review/demo";
import { DECISION_ID, PAGE_SIZE, type DecisionSummary, type Identity } from "@/lib/decision-review/model";
import { decisions } from "@/lib/decision-review/repository";
import type { InvestorProfileSummary, MarketStatus } from "@/lib/types";
import CreateDecision from "./create-decision";
import ReviewDetail from "./review-detail";
import { PageDrafts, useDraftProtection } from "./review-drafts";
import { dateText, errorText } from "./review-fields";

type RouteProps = { requestedStock: string | null; requestedDecision: string | null; newRecord: boolean };

export default function ReviewPage({ profile, marketStatus, ...route }: RouteProps & {
  profile: InvestorProfileSummary;
  marketStatus: MarketStatus;
}) {
  const { state } = useOnboarding();
  const generation = state.mode === "demo" ? demoGeneration() : null;
  const identity = useMemo((): Identity | null => {
    if (state.status !== "ready" || !state.userId) return null;
    if (state.mode === "supabase") return { mode: "supabase", uid: state.userId };
    return generation ? { mode: "demo", generation } : null;
  }, [state.status, state.mode, state.userId, generation]);
  const page = JSON.stringify([identity, route.requestedStock, route.requestedDecision, route.newRecord]);
  return (
    <>
      <SiteHeader profile={profile} marketStatus={marketStatus} />
      <ReviewMain key={page} {...route} identity={identity} page={page} />
      <DisclaimerFooter fixed={false} />
    </>
  );
}

function ReviewMain({ identity, page, ...route }: RouteProps & { identity: Identity | null; page: string }) {
  const drafts = useDraftProtection(page);

  return (
    <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="grid gap-2 px-1">
        <h1 className="text-2xl font-semibold text-ink">판단 기록과 돌아보기</h1>
        <p className="text-sm text-body">투자 전에 남긴 생각을 새로 확인한 자료와 나란히 살펴봐요.</p>
        {identity?.mode === "demo" && (
          <p className="text-xs text-muted">판단 기록은 이 브라우저에만 저장돼요. 로그아웃하면 지워요.</p>
        )}
        {(route.requestedDecision || route.requestedStock || route.newRecord) && (
          <Link className="btn-text justify-self-start" href="/review">기록 목록</Link>
        )}
      </header>
      {identity && <PageDrafts.Provider value={drafts}><ReviewContent {...route} identity={identity} /></PageDrafts.Provider>}
    </main>
  );
}

function ReviewContent({ identity, requestedStock, requestedDecision, newRecord }: RouteProps & { identity: Identity }) {
  if (requestedDecision) {
    if (!DECISION_ID.test(requestedDecision)) return <p role="alert" className="surface p-6 text-sm text-body">열 수 있는 판단 기록이 없어요.</p>;
    return <ReviewDetail identity={identity} decisionId={requestedDecision} />;
  }
  if (requestedStock !== null || newRecord) return <CreateDecision identity={identity} requestedStock={requestedStock} />;
  return <DecisionList identity={identity} />;
}

function DecisionList({ identity }: { identity: Identity }) {
  const router = useRouter();
  const active = useRef(false);
  const [rows, setRows] = useState<DecisionSummary[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [pending, setPending] = useState(true);
  const [examplePending, setExamplePending] = useState(false);
  const [issue, setIssue] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    active.current = true;
    void decisions(identity).then((page) => {
      if (!current) return;
      setRows(page.slice(0, PAGE_SIZE));
      setHasMore(page.length > PAGE_SIZE);
    }).catch((cause: unknown) => {
      if (current) setIssue(errorText(cause));
    }).finally(() => {
      if (current) setPending(false);
    });
    return () => { current = false; active.current = false; };
  }, [identity, attempt]);

  async function more() {
    setPending(true);
    setIssue("");
    try {
      const page = await decisions(identity, rows.at(-1));
      if (!active.current) return;
      setRows([...rows, ...page.slice(0, PAGE_SIZE)]);
      setHasMore(page.length > PAGE_SIZE);
    } catch (cause) {
      if (active.current) setIssue(errorText(cause));
    } finally {
      if (active.current) setPending(false);
    }
  }

  async function showExample() {
    if (identity.mode !== "demo" || examplePending) return;
    setIssue("");
    setExamplePending(true);
    try {
      const id = await openExample(identity.generation);
      if (active.current) router.push(`/review?decision=${id}`);
    } catch (cause) {
      if (active.current) {
        setIssue(errorText(cause));
        setExamplePending(false);
      }
    }
  }

  return (
    <section aria-labelledby="decision-list" className="surface grid gap-4 p-6">
      <h2 id="decision-list" className="text-xl font-semibold">내 판단 기록</h2>
      {!pending && !issue && rows.length === 0 && <p className="text-body">아직 판단 기록이 없어요.</p>}
      {rows.length > 0 && (
        <ul className="m-0 list-none divide-y divide-line p-0">
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={`/review?decision=${row.id}`} className="grid min-h-11 gap-1 py-3 text-ink hover:underline">
                <span className="font-medium">{row.stock_name}{row.stock_code === "EXAM01" && ", 예시"}</span>
                <span className="text-sm tabular-nums text-muted">
                  기록일 {dateText(row.recorded_at)}
                  {row.latest_reviewed_at && `, 최근 점검 ${dateText(row.latest_reviewed_at)}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pending && <p role="status" className="text-sm text-body">기록을 불러오는 중이에요.</p>}
      {issue && (
        <div className="grid gap-2">
          <p role="alert" className="text-sm text-danger">{issue}</p>
          <button type="button" className="btn-text justify-self-start" onClick={() => {
            setIssue("");
            setPending(true);
            setAttempt(attempt + 1);
          }}>기록 목록 다시 읽기</button>
        </div>
      )}
      {hasMore && <button className="btn-text justify-self-start" disabled={pending} onClick={() => void more()}>이전 판단 더 보기</button>}
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/review?new=1" className="btn-primary">새 판단 기록</Link>
        {identity.mode === "demo" && <button className="btn-secondary" type="button" disabled={examplePending} onClick={() => void showExample()}>예시 기록 보기</button>}
      </div>
    </section>
  );
}
