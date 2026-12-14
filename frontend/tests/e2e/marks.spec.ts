import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mockSupabaseAuth } from "./supabase-mock";

const EXAMPLE_PROFILE = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "../schema/profiling_output.v1_1.example.json"), "utf8"),
);

async function demoReady(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: "데모로 둘러보기" }).click();
  await page.getByRole("button", { name: "시작하기" }).click();
  await page.getByRole("button", { name: /데모 응답/ }).click();
  await page.getByRole("button", { name: "완료" }).click();
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await page.getByRole("button", { name: "저장하고 시작" }).click();
  await expect(page).toHaveURL("/");
}

async function watchAndNote(page: Page) {
  await expect(page.getByRole("region", { name: "관심 종목" })).toHaveCount(0);
  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "관심 종목에 두기" }).click();
  await expect(page.getByRole("button", { name: "관심 종목에서 빼기" })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "판단 메모 쓰기" }).click();
  await page.getByRole("textbox", { name: "내 판단 메모" }).fill("실적 발표 뒤에 다시 보기");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await expect(page.getByText(/지난 메모, \d{4}\.\d{2}\.\d{2}/)).toBeVisible();

  await page.goto("/");
  const watched = page.getByRole("region", { name: "관심 종목" });
  await expect(watched.getByRole("link", { name: /삼성전자/ })).toBeVisible();

  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await expect(page.getByText("실적 발표 뒤에 다시 보기")).toBeVisible();
  await page.getByRole("button", { name: "고치기" }).click();
  await page.getByRole("textbox", { name: "내 판단 메모" }).fill("10월 말 실적 발표 뒤에 다시 보기");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await expect(page.getByText("10월 말 실적 발표 뒤에 다시 보기")).toBeVisible();
  await page.getByRole("button", { name: "지우기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "메모 지우기" }).click();
  await expect(page.getByText(/지난 메모/)).toHaveCount(0);

  await page.goto("/portfolio");
  await page.getByRole("button", { name: "삼성전자 관심 종목에서 삭제" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "관심 종목에서 삭제" }).click();
  await page.goto("/");
  await expect(page.getByRole("region", { name: "관심 종목" })).toHaveCount(0);
}

test("데모: 관심 종목·판단 메모가 브라우저에 남고 다시 읽힌다", async ({ page }) => {
  await demoReady(page);
  await watchAndNote(page);
});

test("로그인: 관심 종목·판단 메모가 Supabase에 저장되고 다시 읽힌다", async ({ page }) => {
  const { tables } = await mockSupabaseAuth(page, { profile: EXAMPLE_PROFILE });
  await page.goto("/login");
  await page.getByRole("button", { name: "이메일로 시작" }).click();
  await page.getByRole("tab", { name: "회원가입" }).click();
  await page.getByLabel("이름").fill("메모 사용자");
  await page.getByLabel("이메일").fill("marks@example.com");
  await page.getByLabel("비밀번호").fill("secret123");
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "가입하고 시작" }).click();
  await expect(page).toHaveURL("/");

  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "관심 종목에 두기" }).click();
  await expect.poll(() => tables.watchlist.get("005930")?.is_active).toBe(true);
  await page.getByRole("button", { name: "판단 메모 쓰기" }).click();
  const dialog = page.getByRole("dialog", { name: "판단 메모", exact: true });
  await dialog.getByRole("textbox", { name: "내 판단 메모" }).fill("DB에 남는 메모");
  let releaseWrite!: () => void;
  const writeGate = new Promise<void>(resolve => { releaseWrite = resolve; });
  await page.route(/\/rest\/v1\/stock_notes(?:\?|$)/, async (route) => {
    if (route.request().method() === "POST") await writeGate;
    await route.fallback();
  });
  try {
    await dialog.getByRole("button", { name: "저장", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "닫기" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("textbox")).toHaveValue("DB에 남는 메모");
  } finally {
    releaseWrite();
  }
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "판단 메모 보기" })).toBeFocused();
  await expect.poll(() => tables.stock_notes.get("005930")?.note).toBe("DB에 남는 메모");

  await page.evaluate(() => {
    localStorage.removeItem("takealook.watchlist.v1");
    localStorage.removeItem("takealook.stock-notes.v1");
  });
  // 계정 DB에는 코드만 있다. 예시 이름 목록에 없는 종목도 실제 종목 목록의 이름으로 보여야 한다
  tables.watchlist.set("005935", { ...tables.watchlist.get("005930"), stock_code: "005935", display_order: 2 });
  const stockQueries: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/rest/v1/stocks?")) stockQueries.push(decodeURIComponent(request.url())); });
  await page.goto("/");
  const watched = page.getByRole("region", { name: "관심 종목" });
  await expect(watched.getByRole("link", { name: /^삼성전자 005930/ })).toBeVisible();
  await expect(watched.getByRole("link", { name: /^삼성전자우 005935/ })).toBeVisible();
  // 전체 종목 목록 대신 관심 종목 코드만 묻는다
  expect(stockQueries.some((url) => url.includes("code=in.(005930,005935)"))).toBe(true);
  expect(stockQueries.some((url) => url.includes("is_active=eq.true"))).toBe(false);
  tables.watchlist.delete("005935");
  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await expect(page.getByText("DB에 남는 메모")).toBeVisible();

  await page.getByRole("button", { name: "지우기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "메모 지우기" }).click();
  await expect.poll(() => tables.stock_notes.has("005930")).toBe(false);
  await page.getByRole("button", { name: "관심 종목에서 빼기" }).click();
  await expect.poll(() => tables.watchlist.get("005930")?.is_active).toBe(false);
  await page.goto("/");
  await expect(page.getByRole("region", { name: "관심 종목" })).toHaveCount(0);
});

test("로그인 + stock_notes 테이블 적용 전: 메모는 브라우저에 저장되고 다시 읽힌다", async ({ page }) => {
  await mockSupabaseAuth(page, { profile: EXAMPLE_PROFILE, notesTableMissing: true });
  await page.goto("/login");
  await page.getByRole("button", { name: "이메일로 시작" }).click();
  await page.getByRole("tab", { name: "회원가입" }).click();
  await page.getByLabel("이름").fill("메모 사용자");
  await page.getByLabel("이메일").fill("fallback@example.com");
  await page.getByLabel("비밀번호").fill("secret123");
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "가입하고 시작" }).click();
  await expect(page).toHaveURL("/");

  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "판단 메모 쓰기" }).click();
  await page.getByRole("textbox", { name: "내 판단 메모" }).fill("테이블 없어도 남는 메모");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await expect(page.getByText(/지난 메모/)).toBeVisible();
  await expect(page.locator("p[role=alert]")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "판단 메모 보기" }).click();
  await expect(page.getByText("테이블 없어도 남는 메모")).toBeVisible();
});

test("데모: 로그아웃하면 보유 종목도 지워져 다음 데모는 예시부터 시작한다", async ({ page }) => {
  await demoReady(page);
  const holdings = () => page.evaluate(() => localStorage.getItem("takealook.holdings.v1"));
  expect(await holdings()).not.toBeNull();

  await page.locator("header summary", { hasText: "김민지" }).click();
  await page.getByRole("button", { name: "로그아웃" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "로그아웃" }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await holdings()).toBeNull();

  await page.getByRole("button", { name: "데모로 둘러보기" }).click();
  await page.getByRole("button", { name: "시작하기" }).click();
  await page.getByRole("button", { name: /데모 응답/ }).click();
  await page.getByRole("button", { name: "완료" }).click();
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await expect(page.getByText("예시로 넣어 뒀어요, 바꿔도 돼요.")).toBeVisible();
});

test("QA #278: 보유 수량과 평단 입력 및 검색 Esc 뒤 재입력", async ({ page }) => {
  await demoReady(page);
  await page.goto("/portfolio");
  const quantity = page.getByLabel("카카오 수량");
  await quantity.fill("");
  await expect(quantity).toHaveValue("");
  await quantity.pressSequentially("12");
  await expect(quantity).toHaveValue("12");
  const price = page.getByLabel("카카오 평균 매입가");
  await price.fill("");
  await price.pressSequentially("1".repeat(25));
  await expect.poll(async () => (await price.inputValue()).replaceAll(",", "")).toBe("1".repeat(25));
  await price.pressSequentially("9");
  await expect.poll(async () => (await price.inputValue()).replaceAll(",", "")).toBe("1".repeat(25) + "9");
  await page.getByRole("button", { name: /^저장/ }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: "카카오의 평균 매입가는" })).toBeVisible();
  await quantity.fill("");
  await page.getByRole("button", { name: /^저장/ }).first().click();
  await expect(page.getByText("카카오의 수량을 1 이상으로 적어 주세요.", { exact: false })).toBeVisible();

  await quantity.pressSequentially("10abc");
  await expect(quantity).toHaveValue("10abc");
  await page.getByRole("button", { name: /^저장/ }).first().click();
  await expect(page.getByRole("alert").filter({ hasText: "카카오의 수량은" })).toBeVisible();

  // e2e 스텁은 코드 조회만 답하므로 검색 목록을 여기서 준다
  await page.route(/\/rest\/v1\/stocks\?.*is_active/, (route) =>
    route.fulfill({ json: [{ code: "005930", name: "삼성전자" }, { code: "028260", name: "삼성물산" }] }),
  );
  await page.goto("/");
  const search = page.getByRole("searchbox", { name: "종목 검색", exact: true });
  await search.fill("삼성");
  await expect(page.getByRole("list", { name: "종목 검색 결과" })).toBeVisible();
  await search.press("Escape");
  await expect(page.getByRole("list", { name: "종목 검색 결과" })).toHaveCount(0);
  await search.pressSequentially("전");
  await expect(page.getByRole("list", { name: "종목 검색 결과" })).toBeVisible();
});

test("QA #278: 보유 맵과 관심 종목의 신호가 같다", async ({ page }) => {
  await page.route(/\/rest\/v1\/latest_chart_signal_snapshots/, (route) =>
    route.fulfill({
      json: [{ stock_code: "005930", close: 70_000, as_of: "2026-10-08", status: "available", scores: { down: 0.6, neutral: 0.2, up: 0.2 } }],
    }),
  );
  await demoReady(page);
  await page.goto("/stocks/005930");
  await page.getByRole("button", { name: "관심 종목에 두기" }).click();
  await page.goto("/");
  const tile = page.getByRole("list", { name: "보유 종목별 오늘 모델 신호" }).getByRole("listitem", { name: /삼성전자/ });
  await expect(tile).toHaveAccessibleName(/하락 신호/);
  await expect(page.getByRole("region", { name: "관심 종목" }).getByRole("link", { name: /삼성전자/ })).toContainText("하락");
});
