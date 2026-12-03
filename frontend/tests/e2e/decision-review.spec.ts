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
  await page.getByRole("textbox", { name: "지금 생각", exact: true }).fill(thought);
  await page.getByRole("textbox", { name: "알게 된 점", exact: true }).fill(learning);
  const nextCheck = page.getByRole("textbox", { name: "다음에 확인할 점", exact: true });
  await nextCheck.fill(next);
  if (source) {
    const form = page.locator("form").filter({ has: nextCheck });
    await form.getByText("직접 확인한 자료", { exact: true }).click();
    await form.getByLabel("자료 이름", { exact: true }).fill(source);
  }
  await page.getByRole("button", { name: "점검 저장", exact: true }).click();
  await expect(nextCheck).toHaveValue("");
}

test("데모: 판단 원본을 보존하고 두 점검을 목록·새 탭에서 다시 읽는다", async ({ page, context }) => {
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

  await appendReview(page, "비용은 한 번 더 확인할래요.", "당시 읽지 않은 자료가 있었어요.", "다음 보고서에서 비용을 다시 볼래요.");
  await appendReview(page, "무료 자료에서 추세를 봤어요.", "기간에 따라 비교 값이 달랐어요.", "같은 분기끼리 비교할래요.", "새로 읽은 분기 보고서");
  const savedUrl = page.url();
  await page.goto(REVIEW);
  await page.getByRole("link", { name: /삼성전자/, exact: false }).click();
  await expect(page).toHaveURL(savedUrl);
  await expect(page.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(page.getByText("당시 읽은 실적 안내", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("새로 읽은 분기 보고서", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("같은 분기끼리 비교할래요.", { exact: true }).first()).toBeVisible();
  await page.getByRole("region", { name: "저장한 점검" }).getByText(/^점검 1,/).click();
  await expect(page.getByText("다음 보고서에서 비용을 다시 볼래요.", { exact: true })).toBeVisible();

  const secondTab = await context.newPage();
  await secondTab.goto(savedUrl);
  await expect(secondTab.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(secondTab.getByText("같은 분기끼리 비교할래요.", { exact: true }).first()).toBeVisible();
  await secondTab.reload();
  await expect(secondTab.getByText(ORIGINAL, { exact: true })).toBeVisible();
  await expect(secondTab.getByRole("textbox", { name: "지금 생각", exact: true })).toHaveValue("");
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

test("데모: 비교형 예시는 당시 자료·지금 자료와 가격 변화를 따로 보여 준다", async ({ page }) => {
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
  await expect(page.getByText("+4.0%", { exact: true })).not.toBeVisible();
  await page.getByRole("button", { name: "가격 변화", exact: true }).click();
  await expect(page.getByText("+4.0%", { exact: true })).toBeVisible();
  await expect(page.getByText("+6.0%", { exact: true })).toBeVisible();
  await expect(page.getByText(/계좌 수익률/)).toBeVisible();

  await appendReview(page, "처음 보던 지표를 계속 확인할래요.", "가격과 자료를 따로 살펴봤어요.", "다음 분기 매출을 볼래요.");
  const history = page.getByRole("region", { name: "저장한 점검" });
  await expect(history.getByText(/^점검 2,/)).toBeVisible();
  await history.getByText(/^점검 1,/).click();
  await expect(history.getByText("+4.0%", { exact: true })).toBeVisible();
  await expect(history.getByText("+6.0%", { exact: true })).toBeVisible();
});

test("로그인: 판단 기록 저장 실패 시 입력을 보존하고 서버 재시도 뒤 다시 읽는다", async ({ page }) => {
  const profile = JSON.parse(readFileSync(path.resolve(process.cwd(), "../schema/profiling_output.v1_1.example.json"), "utf8"));
  await mockSupabaseAuth(page, { profile });
  const namespace = randomUUID();
  const attempts: string[] = [];
  let available = false;
  await page.route(DECISION_REST, async (route) => {
    const request = route.request();
    if (request.url().endsWith("/rpc/create_decision_record") && request.method() === "POST") {
      attempts.push(request.postDataJSON().p_id);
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
  await save.click();
  await expect(page.getByRole("alert").filter({ hasText: "저장 결과를 확인하지 못했어요" })).toBeVisible();
  await expect(page).toHaveURL(SAMSUNG_REVIEW);
  await expect(expectation).toHaveValue(ORIGINAL);

  available = true;
  await save.click();
  await expect(page).toHaveURL(DECISION_URL);
  expect(attempts.length).toBeGreaterThanOrEqual(2);
  expect(attempts[0]).toMatch(/^[0-9a-f-]{36}$/);
  expect(new Set(attempts).size).toBe(1);
  await expect(page.getByText(ORIGINAL, { exact: true })).toBeVisible();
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
