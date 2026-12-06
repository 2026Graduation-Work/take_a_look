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
// 알려진 차이(#608): 계정은 신호 없는 보유 종목을 빼서 대시보드 요약 제목이 다르다. 고치면 지운다
const KNOWN_GAPS = new Set(["보유 종목의 게시된 신호가 아직 없어요.", "오늘 모델 신호가 강한 종목은 0개예요."]);
const comparable = (headings: string[]) => headings.filter((heading) => !KNOWN_GAPS.has(heading));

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

test("데모와 계정의 같은 화면은 제목, 링크 밑줄과 색이 같다", async ({ browser }) => {
  test.setTimeout(180_000);
  const demo = await browser.newPage();
  await finishDemo(demo);
  const demoScreens = await snapshot(demo);

  const account = await browser.newPage();
  const { tables } = await mockSupabaseAuth(account, { profile: PROFILE });
  // 데모와 같은 보유 종목을 계정 DB에 넣어 둔다
  portfolioHoldings.forEach(({ code, quantity }, index) => tables.portfolio_holdings.set(code, {
    user_id: "app-user-1", stock_code: code, quantity, avg_buy_price: null, display_order: index, is_active: true,
  }));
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

  for (const route of ROUTES) {
    expect.soft(accountScreens[route].errors, route).toEqual([]);
    expect.soft(comparable(accountScreens[route].headings), route).toEqual(comparable(demoScreens[route].headings));
    expect.soft(accountScreens[route].links, route).toEqual(demoScreens[route].links);
  }
});
