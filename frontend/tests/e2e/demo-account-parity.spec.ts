import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { finishDemo } from "./demo-steps";
import { portfolioHoldings } from "../../lib/mock-data";
import { mockSupabaseAuth } from "./supabase-mock";

// 데모가 정본이다(12/06 사용자 결정). 같은 화면을 데모와 계정(가짜 DB)으로 그려 제목, 링크 밑줄과 색이 같은지 본다.
// 데이터에 따라 달라지는 것(종목 수, 신호, 이름)과 의도된 차이(데모 안내 띠, 계정 삭제, 저장 위치)는 비교하지 않는다.
const PROFILE = JSON.parse(readFileSync(path.resolve(process.cwd(), "../schema/profiling_output.v1_1.example.json"), "utf8"));
const ROUTES = ["/", "/portfolio", "/profile", "/performance", "/guide", "/tips", "/glossary"];

async function snapshot(page: Page) {
  const screens: Record<string, { headings: string[]; links: string[]; errors: string[] }> = {};
  for (const route of ROUTES) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: "다시 시도" })).toHaveCount(0);
    screens[route] = await page.evaluate(() => {
      const shown = (el: Element) => el.getBoundingClientRect().width > 0;
      const text = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
      return {
        headings: [...document.querySelectorAll("h1, h2")].filter(shown).map(text),
        // 링크 문구는 데이터에 따라 달라서 밑줄과 색의 조합만 모은다
        links: [...new Set([...document.querySelectorAll("a")].filter(shown).map((a) => {
          const style = getComputedStyle(a);
          return `${style.textDecorationLine} ${style.color}`;
        }))].sort(),
        errors: [...document.querySelectorAll("[role=alert]")].filter(shown).map(text),
      };
    });
  }
  return screens;
}

// 12/18: 종목 상세는 같은 컴포넌트라 데이터만 다르다. 탭마다 '계산 근거'가 맨 아래 하나이고 화살표가 글자 옆인지 두 쪽에서 본다
async function basisArrows(page: Page) {
  await page.goto(`/stocks/${portfolioHoldings[0].code}`);
  const arrows: Record<string, string[]> = {};
  const tabs = page.getByRole("tablist", { name: "종목 상세" }).getByRole("tab");
  await expect(tabs.first()).toBeVisible();
  for (const tab of await tabs.all()) {
    await tab.click();
    await page.waitForLoadState("networkidle");
    const name = (await tab.textContent())!.trim();
    arrows[name] = await page.getByRole("tabpanel", { name, exact: true }).locator("summary")
      .filter({ hasText: /^계산 근거$/ }).evaluateAll((list) => list.map((summary) => getComputedStyle(summary, "::after").marginLeft));
  }
  return arrows;
}

test("데모와 계정의 같은 화면은 제목, 링크 밑줄과 색이 같다", async ({ browser }) => {
  test.setTimeout(180_000);
  const demo = await browser.newPage();
  await finishDemo(demo);
  const demoScreens = await snapshot(demo);
  const demoArrows = await basisArrows(demo);

  const account = await browser.newPage();
  const { tables } = await mockSupabaseAuth(account, { profile: PROFILE });
  // 데모와 같은 보유 종목을 계정 DB에 넣어 둔다
  portfolioHoldings.forEach(({ code, quantity }, index) => tables.portfolio_holdings.set(code, {
    user_id: "app-user-1", stock_code: code, quantity, avg_buy_price: null, display_order: index, is_active: true,
  }));
  // 실제 DB는 보유 코드가 종목 마스터를 참조한다(외래 키). 가짜 마스터에도 데모 보유 종목을 넣는다
  await account.route("**/rest/v1/stocks?*", (route) => route.request().method() === "GET"
    ? route.fulfill({ json: portfolioHoldings.map(({ code, name }) => ({ code, name })) })
    : route.fallback());
  await account.goto("/login");
  await account.getByRole("button", { name: "이메일로 시작" }).click();
  await account.getByRole("tab", { name: "회원가입" }).click();
  await account.getByLabel("이름").fill("비교 사용자");
  await account.getByLabel("이메일").fill("parity@example.com");
  await account.getByLabel("비밀번호").fill("secret123");
  for (const box of await account.getByRole("checkbox").all()) await box.check();
  await account.getByRole("button", { name: "가입하고 시작" }).click();
  await expect(account).toHaveURL("/");
  const accountScreens = await snapshot(account);
  const accountArrows = await basisArrows(account);
  for (const arrows of [demoArrows, accountArrows]) {
    for (const [tab, list] of Object.entries(arrows)) expect.soft(list.length <= 1 && list.every((margin) => margin === "0px"), tab).toBe(true);
  }
  expect(Object.values(demoArrows).filter((list) => list.length === 1).length).toBeGreaterThan(0);
  expect.soft(Object.keys(accountArrows)).toEqual(Object.keys(demoArrows));

  for (const route of ROUTES) {
    expect.soft(accountScreens[route].errors, route).toEqual([]);
    expect.soft(accountScreens[route].headings, route).toEqual(demoScreens[route].headings);
    expect.soft(accountScreens[route].links, route).toEqual(demoScreens[route].links);
  }
});
