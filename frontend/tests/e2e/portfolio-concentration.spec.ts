import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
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

async function mockMarketData(page: Page, codes: () => string[]) {
  await page.route("**/rest/v1/stocks?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (query.get("select") === "code,market,volatility_annual") return route.fulfill({ json: STOCKS });
    return route.fallback();
  });
  await page.route("**/rest/v1/latest_chart_signal_snapshots?*", (route) => {
    const query = new URL(route.request().url()).searchParams;
    if (!query.get("select")?.includes("close:payload->inference->close")) return route.fallback();
    return route.fulfill({ json: codes().map((code) => ({
      stock_code: code, close: 100_000, as_of: AS_OF, status: "available",
      scores: { up: 0.7, neutral: 0.2, down: 0.1 },
    })) });
  });
}

async function openDemoWithHoldings(page: Page, quantities: number[], styleAxes = true) {
  const holdings = quantities.map((quantity, index) => {
    const { code, name } = STOCKS[index];
    return { code, name, quantity, avgBuyPrice: 400_000 };
  });
  const profile = styleAxes ? PROFILE : { ...PROFILE, style_axes: undefined };
  await page.addInitScript(({ holdings, profile }) => {
    window.localStorage.setItem("takealook.demo-session.v1", JSON.stringify({
      userId: "demo_concentration", displayName: "보유 비중 확인", signedInAt: new Date().toISOString(),
    }));
    window.localStorage.setItem("takealook.ips-profile.v1", JSON.stringify(profile));
    window.localStorage.setItem("takealook.holdings.v1", JSON.stringify(holdings));
  }, { holdings, profile });
  await page.goto("/portfolio");
}

test("F1 로그인: 5종목의 평가금액 비중, 실질 종목 수, 시장·가격 흔들림 분포를 보여 준다", async ({ page }) => {
  const { tables } = await mockSupabaseAuth(page, { profile: PROFILE });
  await mockMarketData(page, () => STOCKS.map(({ code }) => code));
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
  await page.locator("summary[aria-label$='계정 메뉴']").click();
  await page.getByRole("link", { name: "보유 종목", exact: true }).click();
  await expect(page).toHaveURL("/portfolio");

  const map = page.getByRole("list", { name: "보유 종목별 오늘 모델 신호" });
  await expect(map.getByRole("listitem")).toHaveCount(5);
  await expect.poll(async () => (await map.boundingBox())!.y).toBeLessThan((await concentration(page).boundingBox())!.y);
  await expect(weights(page)).toHaveText([/삼성전자.*40%/, /에코프로비엠.*24%/, /셀트리온.*16%/, /에코프로.*12%/, /현대차.*8%/]);
  await expect(concentration(page)).toContainText(/상위 2종목 합\s*64%/);
  await expect(concentration(page)).toContainText(/실질 종목 수.*3\.8종목/);
  await expect(concentration(page)).toContainText(/코스피\s*64%.*코스닥\s*36%/);
  await expect(concentration(page)).toContainText(/25% 미만\s*48%.*25% 이상 60% 미만\s*36%.*60% 이상\s*16%/);
  await expect(concentration(page)).toContainText("종가 기준일 2026.11.30");
  await expect(concentration(page)).toContainText("게시된 모델 신호의 종가, 종목 마스터");
  await expect(concentration(page)).toContainText(/설문에서는 .*지금은 상위 2종목이 64%예요/);

  await concentration(page).getByRole("button", { name: "실질 종목 수 설명 보기" }).press("Enter");
  const definition = page.getByRole("region", { name: "실질 종목 수 설명", exact: true });
  await expect(definition).toContainText("종목마다 같은 금액");
  await page.keyboard.press("Escape");
  await expect(definition).toHaveCount(0);
});

test("F2·F4 데모: 보유 한 종목의 실질 종목 수는 1이고 예전 설문 없이도 비중을 읽는다", async ({ page }) => {
  await mockMarketData(page, () => [STOCKS[0].code]);
  await openDemoWithHoldings(page, [3], false);
  await expect(concentration(page)).toContainText("한 종목만 있어요.");
  await expect(concentration(page)).toContainText(/실질 종목 수.*1종목/);
  await expect(weights(page)).toHaveText([/삼성전자.*100%/]);
  await expect(concentration(page).getByText(/설문에서는/)).toHaveCount(0);
});

test("F3·F4 데모: 종가가 없는 보유를 분모에서 빼고 설문 답이 없으면 비교만 숨긴다", async ({ page }) => {
  let pricedCodes = STOCKS.slice(0, 2).map(({ code }) => code);
  await mockMarketData(page, () => pricedCodes);
  await openDemoWithHoldings(page, [6, 4, 25], false);
  await expect(weights(page)).toHaveText([/삼성전자.*60%/, /에코프로비엠.*40%/]);
  await expect(concentration(page)).toContainText(/상위 2종목 합\s*100%/);
  await expect(concentration(page)).toContainText(/실질 종목 수.*1\.9종목/);
  await expect(concentration(page)).toContainText("종가가 없는 1종목은 계산에서 뺐어요.");
  await expect(concentration(page).getByText(/설문에서는/)).toHaveCount(0);
  await expect(page.getByLabel("셀트리온 수량", { exact: true })).toHaveValue("25");

  pricedCodes = [];
  await page.reload();
  await expect(concentration(page)).toContainText("종가를 확인할 수 없어 보유 3종목의 비중을 계산할 수 없어요.");
  await expect(weights(page)).toHaveCount(0);
  await expect(concentration(page).getByText("실질 종목 수", { exact: true })).toHaveCount(0);
});

test("데모: 이전에 저장한 0주가 섞여 있으면 비중을 안내하고 수량을 고쳐 저장할 수 있다", async ({ page }) => {
  await mockMarketData(page, () => STOCKS.slice(0, 2).map(({ code }) => code));
  await openDemoWithHoldings(page, [0, 1]);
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
