import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockSupabaseAuth } from "./supabase-mock";

const REVIEW = "/review";
const SAMSUNG_REVIEW = "/review?stock=005930";
const DECISION_URL = /\/review\?decision=[0-9a-f-]+$/;
const DECISION_REST = /\/rest\/v1\/(?:decision_records|decision_reviews|rpc\/(?:create_decision_record|add_decision_review|correct_decision_price|delete_decision_record|preview_decision_price))(?:\?|$)/;
const ORIGINAL = "실적이 나오면 비용 증가가 줄어드는지 살펴볼 거예요.";

async function startDemo(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: "데모로 둘러보기" }).click();
  await page.getByRole("button", { name: "시작하기" }).click();
  await page.getByRole("button", { name: /데모 응답/ }).click();
  await page.getByRole("button", { name: "완료" }).click();
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await page.getByRole("button", { name: "저장하고 시작" }).click();
  await expect(page).toHaveURL("/");
}

function hasSavedDemoDecisions(page: Page) {
  return page.evaluate(async () => {
    const name = "takealook-decision-demo-v1";
    if (!(await indexedDB.databases()).some((database) => database.name === name)) return false;

    return new Promise<boolean>((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("decisions");
        const request = tx.objectStore("decisions").get("state");
        tx.oncomplete = () => {
          db.close();
          resolve(request.result !== undefined);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  });
}

for (const route of ["/", "/profile"]) {
  test(`데모: ${route}를 직접 열어 로그아웃하면 로컬 판단 기록을 지운다`, async ({ page }) => {
    await startDemo(page);
    await page.goto(SAMSUNG_REVIEW);
    await page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true }).fill(ORIGINAL);
    await page.getByRole("button", { name: "판단 기록 저장", exact: true }).click();
    await expect(page).toHaveURL(DECISION_URL);
    expect(await hasSavedDemoDecisions(page)).toBe(true);

    await page.goto(route);
    await page.getByLabel("김민지 계정 메뉴").click();
    await page.getByRole("button", { name: "로그아웃", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("판단 기록(기대, 확인한 자료, 다시 볼 일정)은 이 브라우저에만 저장돼요.");
    await expect(dialog).toContainText("데모에서 로그아웃하면 데모에 저장한 정보를 이 브라우저에서 지워요.");
    await dialog.getByRole("button", { name: "로그아웃", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await hasSavedDemoDecisions(page)).toBe(false);
  });
}

test("데모: 종목 마스터에만 있는 종목도 상세에서 판단을 남길 수 있다", async ({ page }) => {
  await page.route("**/rest/v1/stocks?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("select") !== "code,name" || query.get("code") !== "eq.010130") return route.fallback();
    return route.fulfill({ json: [{ code: "010130", name: "로딩 확인 종목" }] });
  });
  await startDemo(page);
  await page.goto("/stocks/010130");
  await expect(page.getByRole("heading", { name: "로딩 확인 종목", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "판단 기록", exact: true }).click();
  await expect(page.getByRole("heading", { name: "로딩 확인 종목 판단 기록" })).toBeVisible();
  await page.getByRole("textbox", { name: "투자 전에 기대한 점" }).fill(ORIGINAL);
  await page.getByRole("button", { name: "판단 기록 저장", exact: true }).click();
  await expect(page).toHaveURL(DECISION_URL);
  await page.reload();
  await expect(page.getByRole("heading", { name: "로딩 확인 종목 돌아보기" })).toBeVisible();
  await expect(page.getByText(ORIGINAL, { exact: true })).toBeVisible();
});

async function signUp(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: "이메일로 시작" }).click();
  await page.getByRole("tab", { name: "회원가입" }).click();
  await page.getByLabel("이름").fill("돌아보기 사용자");
  await page.getByLabel("이메일").fill(email);
  await page.getByLabel("비밀번호").fill("secret123");
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "가입하고 시작" }).click();
  await expect(page).toHaveURL("/");
}

async function appendReview(page: Page, thought: string, learning: string, next: string, source?: string) {
  await page.getByRole("textbox", { name: "지금 생각 (필수)", exact: true }).fill(thought);
  await page.getByRole("textbox", { name: "알게 된 점 (선택)", exact: true }).fill(learning);
  const nextCheck = page.getByRole("textbox", { name: "다음에 확인할 점 (필수)", exact: true });
  await nextCheck.fill(next);
  if (source) {
    const form = page.locator("form").filter({ has: nextCheck });
    await form.getByText("직접 확인한 자료", { exact: true }).click();
    await form.getByLabel("자료 이름", { exact: true }).fill(source);
  }
  await page.getByRole("button", { name: "점검 저장", exact: true }).click();
  await expect(nextCheck).toHaveValue("");
  const notice = page.getByRole("status").filter({ hasText: "점검을 따로 저장했어요." });
  await expect(notice).toBeFocused();
  await expect(notice).toBeInViewport({ ratio: 1 });
}

test("데모: 판단 원본과 각 점검의 일정을 목록·새 탭에서 다시 읽는다", async ({ page, context }) => {
  const accountRequests: string[] = [];
  context.on("request", (request) => {
    if (DECISION_REST.test(request.url())) accountRequests.push(request.url());
  });
  await startDemo(page);
  await page.goto(SAMSUNG_REVIEW);
  await page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true }).fill(ORIGINAL);
  await page.getByRole("textbox", { name: "기대와 다른 상황", exact: true }).fill("비용 증가가 이어지는 경우");
  await page.getByLabel("다시 볼 날짜", { exact: true }).fill("2026-01-01");
  await page.getByLabel("회사에서 낸 자료를 직접 확인했나요?", { exact: true })
    .selectOption({ label: "아직 확인하지 않았어요" });
  await page.getByText("직접 확인한 자료", { exact: true }).click();
  await page.getByLabel("자료 이름", { exact: true }).fill("당시 읽은 실적 안내");
  await page.getByRole("button", { name: "판단 기록 저장", exact: true }).click();
  await expect(page).toHaveURL(DECISION_URL);
  await expect(page.getByRole("heading", { name: "당시 판단과 자료" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "지금 판단과 자료" })).toBeVisible();
  await expect(page.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(page.getByText("매도 지시가 아님", { exact: false })).toBeVisible();
  await expect(page.getByLabel("회사에서 낸 자료를 직접 확인했나요?", { exact: true })).toHaveValue("not_answered");
  await expect(page.getByText("다온전자", { exact: true })).toHaveCount(0);

  await expect(page.getByRole("radio", { name: "일정 유지", exact: true })).toHaveCSS("accent-color", "rgb(141, 198, 63)");
  const thought = page.getByRole("textbox", { name: "지금 생각 (필수)", exact: true });
  const nextCheck = page.getByRole("textbox", { name: "다음에 확인할 점 (필수)", exact: true });
  const saveReview = page.getByRole("button", { name: "점검 저장", exact: true });
  await expect(page.getByText("알게 된 점 (선택)", { exact: true })).toBeVisible();
  await saveReview.click();
  await expect(thought).toBeFocused();
  await thought.fill("비용은 한 번 더 확인할래요.");
  await saveReview.click();
  await expect(nextCheck).toBeFocused();

  await appendReview(page, "비용은 한 번 더 확인할래요.", "당시 읽지 않은 자료가 있었어요.", "다음 보고서에서 비용을 다시 볼래요.");
  await page.getByRole("radio", { name: "일정 바꾸기" }).check();
  await page.getByLabel("다시 볼 날짜", { exact: true }).fill("2027-02-12");
  await appendReview(page, "무료 자료에서 추세를 봤어요.", "기간에 따라 비교 값이 달랐어요.", "같은 분기끼리 비교할래요.", "새로 읽은 분기 보고서");
  await page.getByRole("radio", { name: "일정 바꾸기" }).check();
  await page.getByRole("checkbox", { name: "날짜 대신 조건 남기기" }).check();
  await page.getByRole("textbox", { name: "다시 볼 조건" }).fill("새 보고서가 나오면");
  await appendReview(page, "발표 일정을 기다려요.", "", "공시 일정을 봐요.");
  await page.getByRole("radio", { name: "일정 해제" }).check();
  await appendReview(page, "당분간 지켜봐요.", "", "다음에 같은 분기끼리 비교해요.");
  const savedUrl = page.url();
  await page.goto(REVIEW);
  await page.getByRole("link", { name: /삼성전자/, exact: false }).click();
  await expect(page).toHaveURL(savedUrl);
  await expect(page.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(page.getByText("당시 읽은 실적 안내", { exact: true }).first()).toBeVisible();
  const history = page.getByRole("region", { name: "저장한 점검" });
  await history.getByRole("button", { name: /이전 점검 더 보기/ }).click();
  for (const [ordinal, action, detail] of [
    [1, "일정 유지", "2026.01.01"],
    [2, "일정 변경", "2027.02.12"],
    [3, "일정 변경", "새 보고서가 나오면"],
    [4, "일정 해제", "정해 둔 일정이 없어요."],
  ] as const) {
    const summary = page.getByText(new RegExp(`^점검 ${ordinal},`));
    const entry = history.locator("details").filter({ has: summary });
    await summary.click();
    await expect(entry.getByText(action, { exact: true })).toBeVisible();
    await expect(entry.getByText(detail, { exact: false })).toBeVisible();
  }
  await expect(history.getByText("새로 읽은 분기 보고서", { exact: true })).toBeVisible();
  await expect(history.getByText("다음 보고서에서 비용을 다시 볼래요.", { exact: true })).toBeVisible();

  const secondTab = await context.newPage();
  await secondTab.goto(savedUrl);
  await expect(secondTab.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(secondTab.getByText("다음에 같은 분기끼리 비교해요.", { exact: true }).first()).toBeVisible();
  await secondTab.reload();
  await expect(secondTab.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(secondTab.getByRole("textbox", { name: "지금 생각 (필수)", exact: true })).toHaveValue("");
  await secondTab.close();

  await page.goto("/");
  await page.locator("header summary", { hasText: "김민지" }).click();
  await page.getByRole("button", { name: "로그아웃" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "로그아웃" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await startDemo(page);
  await page.goto(REVIEW);
  await expect(page.getByRole("link", { name: /삼성전자/ })).toHaveCount(0);
  expect(accountRequests).toEqual([]);
});

test("데모: 작성 중 기록 목록을 열 때 취소하면 초안을 보존한다", async ({ page }) => {
  await startDemo(page);
  await page.goto(SAMSUNG_REVIEW);
  const list = page.getByRole("link", { name: "기록 목록", exact: true });
  const expectation = page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true });
  await expectation.fill(ORIGINAL);
  const cancelCreate = page.waitForEvent("dialog").then((dialog) => dialog.dismiss());
  await Promise.all([cancelCreate, list.click()]);
  await expect(page).toHaveURL(SAMSUNG_REVIEW);
  await expect(expectation).toHaveValue(ORIGINAL);
  const discardCreate = page.waitForEvent("dialog").then((dialog) => dialog.accept());
  await Promise.all([discardCreate, list.click()]);
  await expect(page).toHaveURL(REVIEW);
  await page.goto(SAMSUNG_REVIEW);
  await expect(expectation).toHaveValue("");

  await expectation.fill(ORIGINAL);
  await page.getByRole("button", { name: "판단 기록 저장" }).click();
  await expect(page).toHaveURL(DECISION_URL);
  const savedUrl = page.url();
  const thought = page.getByRole("textbox", { name: "지금 생각 (필수)", exact: true });
  await thought.fill("다음 보고서에서 비용을 볼래요.");
  const cancelReview = page.waitForEvent("dialog").then((dialog) => dialog.dismiss());
  await Promise.all([cancelReview, list.click()]);
  await expect(page).toHaveURL(savedUrl);
  await expect(thought).toHaveValue("다음 보고서에서 비용을 볼래요.");
  const cancelDashboard = page.waitForEvent("dialog").then((dialog) => dialog.dismiss());
  await Promise.all([cancelDashboard, page.getByRole("link", { name: "대시보드", exact: true }).click()]);
  await expect(page).toHaveURL(savedUrl);
  await expect(thought).toHaveValue("다음 보고서에서 비용을 볼래요.");
  const discardReview = page.waitForEvent("dialog").then((dialog) => dialog.accept());
  await Promise.all([discardReview, list.click()]);
  await expect(page).toHaveURL(REVIEW);
  await page.getByRole("link", { name: /삼성전자/ }).click();
  await expect(thought).toHaveValue("");
});

test("데모: 브라우저 뒤로 가기 뒤 같은 기록의 점검 초안을 이어 쓴다", async ({ page }) => {
  await startDemo(page);
  await page.goto(REVIEW);
  await page.getByRole("button", { name: "예시 기록 보기" }).click();
  const thought = page.getByLabel("지금 생각 (필수)", { exact: true });
  const next = page.getByLabel("다음에 확인할 점 (필수)", { exact: true });
  const list = page.getByRole("link", { name: "기록 목록", exact: true });
  await thought.fill("다음 보고서를 기다리는 중");
  await next.fill("계속 관찰");
  await page.getByRole("radio", { name: "일정 바꾸기" }).check();
  await page.getByRole("checkbox", { name: "날짜 대신 조건 남기기" }).check();
  await page.getByRole("textbox", { name: "다시 볼 조건" }).fill("다음 보고서가 나오면");
  const cancel = page.waitForEvent("dialog").then((dialog) => dialog.dismiss());
  await Promise.all([list.click(), cancel]);
  await expect(thought).toHaveValue("다음 보고서를 기다리는 중");

  await page.goBack({ waitUntil: "commit" });
  await expect(page).toHaveURL(REVIEW);
  await page.getByRole("link", { name: /다온전자/ }).click();
  await expect(thought).toHaveValue("다음 보고서를 기다리는 중");
  await expect(next).toHaveValue("계속 관찰");
  await expect(page.getByRole("textbox", { name: "다시 볼 조건" })).toHaveValue("다음 보고서가 나오면");
  await page.getByRole("button", { name: "점검 저장", exact: true }).click();
  await expect(thought).toHaveValue("");

  await thought.fill("과거 점검 정정");
  await next.fill("새 발표일에 확인");
  await page.getByText("이전 기록 정정", { exact: true }).click();
  await page.getByLabel("정정할 기록").selectOption({ label: "점검 1" });
  await page.getByLabel("정정 이유").fill("발표일을 다시 봤어요");
  await page.getByRole("button", { name: "점검 저장", exact: true }).click();
  await expect(thought).toHaveValue("");
  await page.reload();
  const history = page.getByRole("region", { name: "저장한 점검" });
  const summary = history.getByText(/^점검 3,/);
  await summary.click();
  const amendment = history.locator("details").filter({ has: page.getByText(/^점검 3,/) });
  await expect(amendment.getByText("정정 대상", { exact: true })).toBeVisible();
  await expect(amendment.getByText("점검 1", { exact: true })).toBeVisible();
  await expect(amendment.getByText("발표일을 다시 봤어요", { exact: true })).toBeVisible();
});

test("데모: 저장소 쓰기가 차단돼도 목록과 상세에서 저장한 기록을 읽는다", async ({ page }) => {
  await startDemo(page);
  await page.goto(REVIEW);
  await page.getByRole("button", { name: "예시 기록 보기" }).click();
  await expect(page.getByRole("heading", { name: "다온전자 돌아보기" })).toBeVisible();

  await page.evaluate(() => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      if (this.name === "takealook-decision-demo-v1" && mode === "readwrite") {
        throw new DOMException("Test blocks writes to the demo database", "QuotaExceededError");
      }
      return transaction.call(this, stores, mode, options);
    };
  });
  await page.getByRole("link", { name: "기록 목록" }).click();
  await page.getByRole("link", { name: /다온전자/ }).click();
  await expect(page.getByRole("heading", { name: "다온전자 돌아보기" })).toBeVisible();
  await expect(page.getByRole("region", { name: "당시 판단과 자료" })).toContainText("제품 판매가 늘어");
});

test("데모: 본문·조건·자료 이름·주소 입력의 글자 수 경계를 지킨다", async ({ page }) => {
  await startDemo(page);
  await page.goto(SAMSUNG_REVIEW);
  await page.getByText("직접 확인한 자료", { exact: true }).click();
  for (const [label, value] of [
    ["기대와 다른 상황", "가".repeat(599) + "x"],
    ["다시 볼 조건", "가".repeat(239) + "x"],
    ["자료 이름", "가".repeat(159) + "x"],
    ["자료 주소", "https://example.com/".padEnd(499, "a") + "x"],
  ] as const) {
    const field = page.getByRole("textbox", { name: label, exact: true });
    const belowLimit = value.slice(0, -1);
    await field.fill(belowLimit);
    await expect(field).toHaveValue(belowLimit);
    await field.press("x");
    await expect(field).toHaveValue(value);
    await field.press("x");
    await expect(field).toHaveValue(value);
  }
});

test("로그인: 가격 정정과 점검을 함께 쓰면 각각의 초안을 보호한다", async ({ page }) => {
  const profile = JSON.parse(readFileSync(path.resolve(process.cwd(), "../schema/profiling_output.v1_1.example.json"), "utf8"));
  await mockSupabaseAuth(page, { profile });
  const id = "a0000000-0000-4000-a000-000000000001";
  const price = { status: "available", batch_id: "synthetic", source: "sample", basis: "adjusted_close" };
  const snapshot = { ...price, trade_date: "2026-10-23", close: 100 };
  const record = {
    id, stock_code: "005930", stock_name: "검증 종목", recorded_at: "2026-10-23T09:00:00Z", schema_version: 1,
    checklist_version: 1, expectation: "당시 자료를 보존", contrary: null, recheck: { kind: "none" }, checklist: [],
    evidence: null, price_snapshot: snapshot, legacy_note_updated_at: null,
  };
  const entry = {
    id: "b0000000-0000-4000-a000-000000000001", decision_id: id, kind: "review", ordinal: 1, reviewed_at: "2026-10-26T09:00:00Z",
    current_thought: "새 자료 확인", checklist: [], learning: null, next_check: "다음 발표 확인", recheck_update: "keep", recheck: null,
    evidence: null, price_result: { ...price, start_date: "2026-10-23", end_date: "2026-10-26", start_close: 100,
      end_close: 110, change_percent: 10, benchmark: { status: "missing", reason: "benchmark_contract_pending" }, correction_status: "unknown" },
  };
  const entries = [entry];
  const reasons: string[] = [];
  await page.route(/\/rest\/v1\/decision_records\?/, (route) => route.fulfill({
    json: route.request().headers().accept?.includes("object+json") ? record : [record],
  }));
  await page.route(/\/rest\/v1\/decision_reviews\?/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: query.get("limit") === "1" ? entries.slice(-1) : entries });
  });
  await page.route(/\/rpc\/preview_decision_price$/, (route) => route.fulfill({ json: snapshot }));
  await page.route(/\/rpc\/correct_decision_price$/, (route) => {
    reasons.push(route.request().postDataJSON().p_input.correction_reason);
    return route.fulfill({ json: { status: "no_change" } });
  });
  await page.route(/\/rpc\/add_decision_review$/, (route) => {
    const { p_id, p_input } = route.request().postDataJSON();
    entries.push({ ...entry, id: p_id, ordinal: entries.length + 1, current_thought: p_input.current_thought, next_check: p_input.next_check });
    return route.fulfill({ json: { status: "saved" } });
  });
  await signUp(page, "decision-review-price-draft@example.com");
  await page.goto(`/review?decision=${id}`);

  const priceSection = page.getByRole("button", { name: "가격 변화", exact: true });
  const reason = page.getByLabel("가격을 다시 확인하는 이유");
  const thought = page.getByLabel("지금 생각 (필수)", { exact: true });
  const list = page.getByRole("link", { name: "기록 목록", exact: true });
  const correction = "종가 정정 공시를 확인했어요";
  async function cancelLeaving() {
    const cancel = page.waitForEvent("dialog", { timeout: 3_000 }).then((dialog) => dialog.dismiss());
    await Promise.all([list.click(), cancel]);
    await expect(page).toHaveURL(`/review?decision=${id}`);
  }

  await priceSection.click();
  await reason.fill(correction);
  await cancelLeaving();
  await expect(reason).toHaveValue(correction);

  await appendReview(page, "새 점검 작성", "", "발표 확인");
  await expect(page.getByRole("region", { name: "지금 판단과 자료" })).toContainText("새 점검 작성");
  await cancelLeaving();
  await expect(reason).toHaveValue(correction);
  await thought.fill("아직 저장하지 않은 다음 점검");
  await page.getByRole("button", { name: "가격 다시 확인", exact: true }).click();
  await expect(reason).toHaveValue("");
  expect(reasons).toEqual([correction]);
  await cancelLeaving();
  await expect(thought).toHaveValue("아직 저장하지 않은 다음 점검");

  await reason.fill(correction);
  const discard = page.waitForEvent("dialog").then((dialog) => dialog.accept());
  await Promise.all([list.click(), discard]);
  await page.getByRole("link", { name: /검증 종목/ }).click();
  await priceSection.click();
  await expect(thought).toHaveValue("");
  await expect(reason).toHaveValue("");
});

test("데모: 기존 메모는 사용자가 복사하고 저장할 때만 판단 기록에 남는다", async ({ page }) => {
  const note = "기존 메모의 실적 확인 조건";
  await startDemo(page);
  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "판단 메모 쓰기" }).click();
  await page.getByRole("textbox", { name: "내 판단 메모" }).fill(note);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("button", { name: "판단 메모 보기" })).toBeVisible();

  await page.goto(REVIEW);
  await expect(page.getByRole("link", { name: /삼성전자/ })).toHaveCount(0);
  await page.goto(SAMSUNG_REVIEW);
  const expectation = page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true });
  await expect(expectation).toHaveValue("");
  await page.getByRole("button", { name: "기존 메모 복사", exact: true }).click();
  await expect(expectation).toHaveValue(note);
  await page.getByRole("button", { name: "판단 기록 저장", exact: true }).click();
  await expect(page).toHaveURL(DECISION_URL);
  const savedUrl = page.url();

  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await page.getByRole("button", { name: "고치기" }).click();
  await page.getByRole("textbox", { name: "내 판단 메모" }).fill("나중에 고친 기존 메모");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "판단 메모", exact: true })).toBeHidden();
  await page.goto(savedUrl);
  await expect(page.getByText(note, { exact: true })).toBeVisible();
  await expect(page.getByText("나중에 고친 기존 메모", { exact: true })).toHaveCount(0);
});

test("데모: 저장한 계정을 확인할 수 없는 브라우저 메모는 복사할 수 없다", async ({ page }) => {
  const oldNote = "계정을 확인할 수 없는 예전 메모";
  await startDemo(page);
  await page.evaluate((text) => {
    localStorage.setItem("takealook.stock-notes.v1", JSON.stringify({
      "005930": { text, updatedAt: "2026-11-25T00:00:00.000Z" },
    }));
  }, oldNote);
  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await expect(page.getByText(oldNote, { exact: true })).toBeVisible();

  await page.goto(SAMSUNG_REVIEW);
  await expect(page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true })).toHaveValue("");
  await expect(page.getByRole("button", { name: "기존 메모 복사", exact: true })).toHaveCount(0);
  await expect(page.getByText(oldNote, { exact: true })).toHaveCount(0);
});

test("데모: 휴대전화에서도 보고서 수치를 한 행에서 비교하고 가격은 따로 읽는다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startDemo(page);
  await page.goto(REVIEW);
  await page.getByRole("button", { name: "예시 기록 보기", exact: true }).click();
  await expect(page.getByRole("heading", { name: "다온전자 돌아보기" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "당시 판단과 자료" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "지금 판단과 자료" })).toBeVisible();
  await expect(page.getByRole("region", { name: "당시 판단과 자료" })
    .getByText("2026년 2분기 보고서", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "지금 판단과 자료" })
    .getByText("2026년 3분기 보고서", { exact: true })).toBeVisible();
  const comparison = page.getByRole("table", { name: "가상 보고서 비교" });
  for (const [label, past, now] of [
    ["매출 증가율", "12%", "6%"],
    ["영업이익률", "10%", "8%"],
  ] as const) {
    const row = comparison.getByRole("row").filter({ hasText: label });
    const pastCell = row.getByRole("cell", { name: past, exact: true });
    const nowCell = row.getByRole("cell", { name: now, exact: true });
    await expect(pastCell).toBeVisible();
    await expect(nowCell).toBeVisible();
    const [pastBox, nowBox] = await Promise.all([pastCell.boundingBox(), nowCell.boundingBox()]);
    assert(pastBox && nowBox, "비교 수치 두 칸에 표시 영역이 있어야 해요.");
    expect(pastBox.y).toBe(nowBox.y);
    expect(pastBox.x + pastBox.width).toBeLessThanOrEqual(nowBox.x);
  }
  const comparisonBox = await comparison.boundingBox();
  const editorBox = await page.getByRole("heading", { name: "이번 점검 남기기" }).boundingBox();
  assert(comparisonBox && editorBox, "비교 표와 점검 작성란에 표시 영역이 있어야 해요.");
  expect(comparisonBox.y + comparisonBox.height).toBeLessThan(editorBox.y);
  await expect(page.getByText("+4.0%", { exact: true })).not.toBeVisible();
  await page.getByRole("button", { name: "가격 변화", exact: true }).click();
  await expect(page.getByText("+4.0%", { exact: true })).toBeVisible();
  await expect(page.getByText("+6.0%", { exact: true })).toBeVisible();
  await expect(page.getByText(/계좌 수익률/)).toBeVisible();
  await expect(page.getByText("계산 근거", { exact: true })).toBeVisible();
  await expect(page.getByText(/50,000원과 끝 종가 52,000원을/)).toBeVisible();

  await appendReview(page, "처음 보던 지표를 계속 확인할래요.", "가격과 자료를 따로 살펴봤어요.", "다음 분기 매출을 볼래요.", "내가 읽은 공시");
  const current = page.getByRole("region", { name: "지금 판단과 자료" });
  await expect(current.getByText("내가 읽은 공시", { exact: true })).toBeVisible();
  await expect(current.getByText("직접 남긴 자료", { exact: true })).toBeVisible();
  await expect(current.getByText("가상 보고서", { exact: true })).toHaveCount(0);
  const history = page.getByRole("region", { name: "저장한 점검" });
  await history.getByText(/^점검 2,/).click();
  await expect(history.getByText("직접 남긴 자료", { exact: true })).toBeVisible();
  await history.getByText(/^점검 1,/).click();
  await expect(history.getByText("가상 보고서", { exact: true })).toBeVisible();
  await expect(history.getByText("+4.0%", { exact: true })).toBeVisible();
  await expect(history.getByText("+6.0%", { exact: true })).toBeVisible();
});

test("로그인: 같은 종목을 다시 확인하고 누적 판단 기록 한도 안내를 읽는다", async ({ page }) => {
  const profile = JSON.parse(readFileSync(path.resolve(process.cwd(), "../schema/profiling_output.v1_1.example.json"), "utf8"));
  await mockSupabaseAuth(page, { profile });
  let stockAvailable = false;
  await page.route(/\/rest\/v1\/stocks\?.*code=eq\.005930/, (route) => stockAvailable ?
    route.fulfill({ json: [{ code: "005930", name: "삼성전자" }] }) :
    route.fulfill({ status: 503, json: { message: "e2e stock unavailable" } }),
  );
  await page.route(/\/rest\/v1\/rpc\/create_decision_record$/, (route) =>
    route.fulfill({ json: { status: "lifetime_id_limit" } }),
  );

  await signUp(page, "decision-review-limit@example.com");
  await page.goto(SAMSUNG_REVIEW);
  await expect(page.getByRole("alert").filter({ hasText: "잠시 뒤 다시 시도해 주세요" })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("textbox", { name: "종목 코드" })).toHaveValue("005930");
  stockAvailable = true;
  await page.getByRole("button", { name: "종목 확인" }).click();
  await expect(page.getByRole("heading", { name: "삼성전자 판단 기록" })).toBeVisible();
  await expect(page).toHaveURL(SAMSUNG_REVIEW);

  const expectation = page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true });
  await expectation.fill(ORIGINAL);
  await page.getByRole("button", { name: "판단 기록 저장" }).click();
  const quotaNotice = page.getByRole("alert").filter({ hasText: "만들 수 있는 판단 기록 수의 한도에 닿았어요" });
  await expect(quotaNotice).toContainText("삭제한 기록도 이 한도에 포함돼요.");
  await expect(expectation).toHaveValue(ORIGINAL);
});

test("로그인: 판단 기록 저장 실패 시 입력을 보존하고 서버 재시도 뒤 다시 읽는다", async ({ page }) => {
  const profile = JSON.parse(readFileSync(path.resolve(process.cwd(), "../schema/profiling_output.v1_1.example.json"), "utf8"));
  await mockSupabaseAuth(page, { profile });
  const namespace = randomUUID();
  const attempts: { id: string; sourceUrl: string }[] = [];
  let available = false;
  await page.route(DECISION_REST, async (route) => {
    const request = route.request();
    if (request.url().endsWith("/rpc/create_decision_record") && request.method() === "POST") {
      const { p_id, p_input } = request.postDataJSON();
      attempts.push({ id: p_id, sourceUrl: p_input.evidence.url });
      if (!available) {
        return route.fulfill({ status: 503, json: { message: "e2e write unavailable" } });
      }
    }
    const response = await route.fetch({ headers: { ...request.headers(), "x-e2e-decision-namespace": namespace } });
    return route.fulfill({ response });
  });
  await page.route(/\/rest\/v1\/stocks\?.*code=eq\.005930/, (route) =>
    route.fulfill({ json: [{ code: "005930", name: "삼성전자" }] }),
  );
  await signUp(page, "decision-review@example.com");
  await page.goto(SAMSUNG_REVIEW);
  const expectation = page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true });
  const save = page.getByRole("button", { name: "판단 기록 저장", exact: true });
  await expectation.fill(ORIGINAL);
  await page.getByText("직접 확인한 자료", { exact: true }).click();
  await page.getByRole("textbox", { name: "자료 이름", exact: true }).fill("실적 공시");
  await page.getByRole("textbox", { name: "자료 주소", exact: true }).fill("HTTPS://EXAMPLE.COM/");
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "저장 결과를 확인하지 못했어요" })).toBeVisible();
  await expect(page).toHaveURL(SAMSUNG_REVIEW);
  await expect(expectation).toHaveValue(ORIGINAL);

  available = true;
  await save.click();
  await expect(page).toHaveURL(DECISION_URL);
  expect(attempts.length).toBeGreaterThanOrEqual(2);
  expect(attempts[0].id).toMatch(/^[0-9a-f-]{36}$/);
  expect(new Set(attempts.map(({ id }) => id)).size).toBe(1);
  expect(new Set(attempts.map(({ sourceUrl }) => sourceUrl))).toEqual(new Set(["https://example.com/"]));
  await expect(page.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "원자료 열기" })).toHaveAttribute("href", "https://example.com/");
  await appendReview(page, "비용 자료를 더 보려고 해요.", "분기마다 다르게 보였어요.", "다음 분기 같은 지표를 확인할래요.");
  const savedUrl = page.url();
  await page.reload();
  await expect(page.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(page.getByText("다음 분기 같은 지표를 확인할래요.", { exact: true }).first()).toBeVisible();
  await page.goto(REVIEW);
  const record = page.getByRole("link", { name: /삼성전자/ });
  await expect(record).toHaveCount(1);
  await record.click();
  await expect(page).toHaveURL(savedUrl);
});
