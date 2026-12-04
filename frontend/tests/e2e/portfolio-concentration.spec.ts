import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { SavedHolding } from "../../lib/save-holdings";
import { finishDemo } from "./demo-steps";
import { mockSupabaseAuth } from "./supabase-mock";

const PROFILE = JSON.parse(readFileSync("../schema/profiling_output.v1_1.example.json", "utf8"));
const TITLE = "내 보유, 어디에 몰려 있나요";
const STOCKS = [
  { code: "005930", name: "삼성전자", market: "KOSPI", volatility_annual: 0.2 },
  { code: "247540", name: "에코프로비엠", market: "KOSDAQ", volatility_annual: 0.25 },
  { code: "068270", name: "셀트리온", market: "KOSPI", volatility_annual: 0.6 },
  { code: "086520", name: "에코프로", market: "KOSDAQ", volatility_annual: 0.59 },
  { code: "005380", name: "현대차", market: "KOSPI", volatility_annual: 0.24 },
];
const AS_OF = "2026-11-30";

const concentration = (page: Page) => page.getByRole("region", { name: TITLE });
const weights = (page: Page) => concentration(page).getByRole("list", { name: "종목별 비중" }).getByRole("listitem");

function filterCodes(query: URLSearchParams, column: string) {
  return query.get(column)?.match(/^in\.\((.*)\)$/)?.[1].split(",") ?? [];
}

async function mockMarketData(page: Page, pricedCodes: () => string[], withoutSignal?: string) {
  await page.route("**/rest/v1/stocks?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const columns = new Set(query.get("select")?.split(","));
    if (!["code", "market", "volatility_annual"].every((column) => columns.has(column))) return route.fallback();
    const codes = filterCodes(query, "code");
    return route.fulfill({ json: STOCKS.filter(({ code }) => codes.includes(code)) });
  });
  await page.route("**/rest/v1/latest_chart_signal_snapshots?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const select = query.get("select") ?? "";
    if (!select.includes("close:payload->")) return route.fallback();
    const priced = new Set(pricedCodes());
    const usesHistory = select.includes("close:payload->prices->history->-1->close");
    return route.fulfill({ json: filterCodes(query, "stock_code").map((code) => {
      const price = priced.has(code) ? { close: 100_000, date: code === withoutSignal ? "2026-11-27" : AS_OF } : null;
      const scores = price && code !== withoutSignal ? { up: 0.7, neutral: 0.2, down: 0.1 } : null;
      return {
        stock_code: code,
        close: usesHistory || scores ? price?.close ?? null : null,
        price_date: select.includes("price_date:payload->prices->history->-1->>date") ? price?.date ?? null : null,
        as_of: AS_OF,
        status: scores ? "available" : "unavailable",
        scores,
      };
    }) });
  });
}

function sampleHoldings(quantities: number[]): SavedHolding[] {
  return quantities.map((quantity, index) => {
    const { code, name } = STOCKS[index];
    return { code, name, quantity, avgBuyPrice: 400_000 };
  });
}

async function openDemoWithHoldings(page: Page, holdings: SavedHolding[], styleAxes = true) {
  const profile = styleAxes ? PROFILE : { ...PROFILE, style_axes: undefined };
  await page.addInitScript(({ holdings, profile }) => {
    window.localStorage.setItem("takealook.demo-session.v1", JSON.stringify({
      userId: "demo_concentration", displayName: "보유 비중 확인", signedInAt: new Date().toISOString(),
    }));
    window.localStorage.setItem("takealook.ips-profile.v1", JSON.stringify(profile));
    if (window.localStorage.getItem("takealook.holdings.v1") === null) {
      window.localStorage.setItem("takealook.holdings.v1", JSON.stringify(holdings));
    }
  }, { holdings, profile });
  await page.goto("/portfolio");
}

test("F1 로그인: 5종목의 평가금액 비중, 실질 종목 수, 시장·가격 흔들림 분포를 보여 준다", async ({ page }) => {
  const { tables } = await mockSupabaseAuth(page, { profile: PROFILE });
  await mockMarketData(page, () => STOCKS.map(({ code }) => code), STOCKS[1].code);
  await page.route("**/rest/v1/ips_profiles?*", (route) => {
    const columns = new URL(route.request().url()).searchParams.get("select")?.split(",");
    if (!columns?.includes("surveyed_at")) return route.fallback();
    return route.fulfill({
      json: [{
        user_id: "app-user-1",
        surveyed_at: `${AS_OF}T00:00:00Z`,
        profile_type: PROFILE.investor_profile.profile_type,
        max_risk_tier: 4,
        style_axes: PROFILE.style_axes,
      }],
    });
  });
  [40, 24, 16, 12, 8].forEach((quantity, index) => {
    const { code, name } = STOCKS[index];
    tables.portfolio_holdings.set(code, {
      user_id: "app-user-1", stock_code: code, stocks: { name }, quantity, avg_buy_price: 1, is_active: true,
    });
  });

  await page.goto("/login");
  await page.getByRole("button", { name: "이메일로 시작" }).click();
  await page.getByRole("tab", { name: "회원가입" }).click();
  await page.getByLabel("이름").fill("보유 비중 확인");
  await page.getByLabel("이메일").fill("concentration@example.com");
  await page.getByLabel("비밀번호").fill("secret123");
  for (const box of await page.getByRole("checkbox").all()) await box.check();
  await page.getByRole("button", { name: "가입하고 시작" }).click();
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "상위 2종목 비중 64%", exact: true }).click();
  await expect(page).toHaveURL("/portfolio#portfolio-concentration");
  await expect(concentration(page).getByRole("heading", { name: TITLE })).toBeInViewport();

  const map = page.getByRole("list", { name: "보유 종목별 오늘 모델 신호" });
  await expect(map.getByRole("listitem")).toHaveCount(4);
  await expect.poll(async () => (await map.boundingBox())!.y).toBeLessThan((await concentration(page).boundingBox())!.y);
  await expect(weights(page)).toHaveText([/삼성전자.*40%/, /에코프로비엠.*24%/, /셀트리온.*16%/, /에코프로.*12%/, /현대차.*8%/]);
  await expect(concentration(page)).toContainText(/상위 2종목 합\s*64%/);
  await expect(concentration(page)).toContainText(/실질 종목 수.*3\.8종목/);
  await expect(concentration(page)).toContainText(/코스피\s*64%.*코스닥\s*36%/);
  await expect(concentration(page)).toContainText(/25% 미만\s*48%.*25% 이상 60% 미만\s*36%.*60% 이상\s*16%/);
  await expect(concentration(page)).toContainText("종가 기준일 2026.11.27~2026.11.30");
  await expect(concentration(page)).toContainText("게시된 KRX 수정종가, 종목 마스터");
  await expect(concentration(page)).toContainText(/설문에서는 .*지금은 상위 2종목이 64%예요/);

  await concentration(page).getByRole("button", { name: "실질 종목 수 설명 보기" }).press("Enter");
  const definition = page.getByRole("region", { name: "실질 종목 수 설명", exact: true });
  await expect(definition).toContainText("종목마다 같은 금액");
  const explanation = await definition.locator("p").innerText();
  await page.keyboard.press("Escape");
  await expect(definition).toHaveCount(0);

  await page.goto("/glossary");
  const term = page.getByRole("term").filter({ hasText: /^실질 종목 수$/ });
  await expect(term).toBeVisible();
  await expect(term.locator("+ dd")).toHaveText(explanation);
});

test("390px 데모: 대시보드의 돌아보기·보유 비중과 종목 헤더의 판단 기록을 연다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMarketData(page, () => STOCKS.slice(0, 3).map(({ code }) => code));
  await openDemoWithHoldings(page, sampleHoldings([5, 3, 2, 19]));
  await page.goto("/");

  const summaryLink = page.getByRole("link", { name: "종가를 확인한 종목 중 상위 2종목 비중 80%", exact: true });
  await expect(summaryLink).toHaveCount(1);
  await summaryLink.click();
  await expect(page).toHaveURL("/portfolio#portfolio-concentration");
  await expect(concentration(page).getByRole("heading", { name: TITLE })).toBeInViewport();
  await expect(concentration(page)).toContainText("종가가 없는 1종목은 계산에서 뺐어요.");

  await page.goto("/");
  const reviewLink = page.getByRole("link", { name: "돌아보기", exact: true });
  await expect(reviewLink).toHaveCount(1);
  await reviewLink.click();
  await expect(page).toHaveURL("/review");
  await expect(page.getByRole("heading", { name: "내 판단 기록" })).toBeVisible();

  await page.goto("/stocks/005930");
  await page.getByRole("region", { name: "삼성전자", exact: true }).getByRole("link", { name: "판단 기록", exact: true }).click();
  await expect(page).toHaveURL("/review?stock=005930");
  await expect(page.getByRole("heading", { name: "삼성전자 판단 기록", exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "투자 전에 기대한 점", exact: true })).toBeVisible();
});

test("F2·F4 데모: 보유 한 종목의 실질 종목 수는 1이고 예전 설문 없이도 비중을 읽는다", async ({ page }) => {
  await mockMarketData(page, () => [STOCKS[0].code]);
  await openDemoWithHoldings(page, sampleHoldings([3]), false);
  await expect(concentration(page)).toContainText("한 종목만 있어요.");
  await expect(concentration(page)).toContainText(/실질 종목 수.*1종목/);
  await expect(weights(page)).toHaveText([/삼성전자.*100%/]);
  await expect(concentration(page).getByText(/설문에서는/)).toHaveCount(0);
});

test("F3·F4 데모: 종가가 없는 보유를 분모에서 빼고 설문 답이 없으면 비교만 숨긴다", async ({ page }) => {
  let pricedCodes = STOCKS.slice(0, 2).map(({ code }) => code);
  await mockMarketData(page, () => pricedCodes);
  await openDemoWithHoldings(page, sampleHoldings([6, 4, 25]), false);
  await expect(weights(page)).toHaveText([/삼성전자.*60%/, /에코프로비엠.*40%/]);
  await expect(concentration(page)).toContainText(/상위 2종목 합\s*100%/);
  await expect(concentration(page)).toContainText(/실질 종목 수.*1\.9종목/);
  await expect(concentration(page)).toContainText("종가가 없는 1종목은 계산에서 뺐어요.");
  await expect(concentration(page).getByText(/설문에서는/)).toHaveCount(0);
  await expect(page.getByLabel("셀트리온 수량", { exact: true })).toHaveValue("25");
  await concentration(page).getByText("계산 근거", { exact: true }).click();
  await expect(concentration(page).getByText(/종가를 확인한 종목의 평가금액 합/)).toBeVisible();

  pricedCodes = [];
  await page.reload();
  await expect(concentration(page)).toContainText("종가를 확인할 수 없어 보유 3종목의 비중을 계산할 수 없어요.");
  await expect(weights(page)).toHaveCount(0);
  await expect(concentration(page).getByText("실질 종목 수", { exact: true })).toHaveCount(0);
});

test("모델 신호가 없어도 게시된 종가와 날짜를 보유 비중에 반영한다", async ({ page }) => {
  const codes = STOCKS.slice(0, 2).map(({ code }) => code);
  await mockMarketData(page, () => codes, codes[1]);
  await openDemoWithHoldings(page, sampleHoldings([6, 4]));

  await expect(weights(page)).toHaveText([/삼성전자.*60%/, /에코프로비엠.*40%/]);
  await expect(concentration(page)).toContainText(/실질 종목 수.*1\.9종목/);
  await expect(concentration(page)).toContainText("종가 기준일 2026.11.27~2026.11.30");
  await expect(concentration(page).getByText(/종목은 계산에서 뺐어요/)).toHaveCount(0);
  const map = page.getByRole("region", { name: "신호 지도 (신호가 있는 종목만)" });
  await expect(map.getByRole("heading", { name: "신호 지도 (신호가 있는 종목만)" })).toBeVisible();
  await expect(map.getByText("평가금액 (신호가 있는 종목 중 비중)")).toBeVisible();
  const tiles = map.getByRole("list", { name: "보유 종목별 오늘 모델 신호" }).getByRole("link");
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toHaveAccessibleName(/삼성전자.*\(100%\)/);
});

test("시세 조회 실패를 알리고 다시 불러왔을 때 빈 응답과 유효한 종가를 구분한다", async ({ page }) => {
  const codes = STOCKS.slice(0, 2).map(({ code }) => code);
  await mockMarketData(page, () => codes);
  let response: "failure" | "priced" | "empty" = "failure";
  await page.route("**/rest/v1/latest_chart_signal_snapshots?*", (route) => {
    const select = new URL(route.request().url()).searchParams.get("select");
    if (!select?.includes("close:payload->") || response === "priced") return route.fallback();
    return response === "failure"
      ? route.fulfill({
        status: 503,
        headers: { "Retry-After": "0", "Access-Control-Expose-Headers": "Retry-After" },
        json: { message: "Service unavailable" },
      })
      : route.fulfill({ json: [] });
  });
  await openDemoWithHoldings(page, sampleHoldings([6, 4]));

  const summary = concentration(page);
  const retry = summary.getByRole("button", { name: "시세 다시 불러오기" });
  await expect(summary).toContainText("시세를 불러오지 못했어요.");
  await expect(weights(page)).toHaveCount(0);
  const quantity = page.getByLabel("삼성전자 수량", { exact: true });
  await quantity.fill("7");
  response = "priced";
  await retry.click();
  await expect(quantity).toHaveValue("7");
  await expect(weights(page)).toHaveText([/삼성전자.*60%/, /에코프로비엠.*40%/]);
  await page.getByRole("button", { name: "되돌리기" }).click();

  response = "empty";
  await page.reload();
  await expect(summary).toContainText("종가를 확인할 수 없어 보유 2종목의 비중을 계산할 수 없어요.");
  await expect(retry).toHaveCount(0);

  await page.goto("/");
  await expect(page.getByRole("link", { name: "보유 비중을 계산할 종가가 없어요." })).toBeVisible();
  response = "failure";
  await page.reload();
  await page.getByRole("link", { name: "시세를 불러오지 못했어요." }).click();
  await expect(page).toHaveURL("/portfolio#portfolio-concentration");
  await expect(retry).toBeVisible();
});

test("같은 코드로 저장된 두 행을 보존하고 사용자가 정리해 저장할 때까지 비중을 표시하지 않는다", async ({ page }) => {
  const [samsung, ecopro] = sampleHoldings([6, 4]);
  await mockMarketData(page, () => [samsung.code, ecopro.code]);
  await openDemoWithHoldings(page, [samsung, { ...samsung, quantity: 2, avgBuyPrice: 200_000 }, ecopro]);

  const rows = page.getByRole("list", { name: "넣은 종목" }).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0).getByLabel("삼성전자 수량")).toHaveValue("6");
  await expect(rows.nth(1).getByLabel("삼성전자 수량")).toHaveValue("2");
  await expect(rows.nth(1).getByLabel("삼성전자 평균 매입가")).toHaveValue("200,000");
  await expect(concentration(page)).toContainText("같은 종목이 여러 번 저장됐어요.");
  await expect(weights(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "보유 종목별 오늘 모델 신호" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "넣은 종목 2개" })).toBeVisible();

  await rows.nth(1).getByLabel("삼성전자 수량").fill("006");
  await expect(rows.nth(0).getByLabel("삼성전자 수량")).toHaveValue("6");
  await rows.nth(0).getByRole("button", { name: "삼성전자 삭제" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByLabel("삼성전자 수량")).toHaveValue("006");
  await expect(rows.nth(0).getByLabel("삼성전자 평균 매입가")).toHaveValue("200,000");
  await expect(weights(page)).toHaveCount(0);
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(weights(page)).toHaveText([/삼성전자.*60%/, /에코프로비엠.*40%/]);
  await page.reload();
  await expect(rows.nth(0).getByLabel("삼성전자 수량")).toHaveValue("6");
  await expect(weights(page)).toHaveText([/삼성전자.*60%/, /에코프로비엠.*40%/]);
});

test("데모: 이전에 저장한 0주가 섞여 있으면 비중을 안내하고 수량을 고쳐 저장할 수 있다", async ({ page }) => {
  await mockMarketData(page, () => STOCKS.slice(0, 2).map(({ code }) => code));
  await openDemoWithHoldings(page, sampleHoldings([0, 1]));
  await expect(concentration(page)).toContainText("저장된 보유 수량을 확인할 수 없어 비중을 계산할 수 없어요.");
  await expect(weights(page)).toHaveCount(0);
  await page.getByLabel("삼성전자 수량", { exact: true }).fill("1");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(weights(page)).toHaveText([/삼성전자.*50%/, /에코프로비엠.*50%/]);
});

test("데모 저장 이후 비중을 갱신하고 다시 방문해도 저장한 수량과 비중을 읽는다", async ({ page }) => {
  await mockMarketData(page, () => ["005930", "035720", "068270", "005380"]);
  await finishDemo(page);
  await page.locator("summary[aria-label$='계정 메뉴']").click();
  await page.getByRole("link", { name: "보유 종목", exact: true }).click();
  await expect(page).toHaveURL("/portfolio");
  const samsung = weights(page).filter({ hasText: "삼성전자" });
  await expect(samsung).toContainText("48.4%");

  await page.getByLabel("삼성전자 수량", { exact: true }).fill("2");
  await expect(samsung).toContainText("48.4%");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "저장했어요" })).toBeVisible();
  await expect(samsung).toContainText("11.1%");
  await page.goto("/stocks/005930");
  await expect(page.getByText("보유 2주", { exact: true })).toBeVisible();
  await page.goto("/portfolio");
  await expect(page.getByLabel("삼성전자 수량", { exact: true })).toHaveValue("2");
  await expect(samsung).toContainText("11.1%");
  await page.reload();
  await expect(samsung).toContainText("11.1%");
});
