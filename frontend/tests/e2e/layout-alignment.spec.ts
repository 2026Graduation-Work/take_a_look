import { expect, test, type Page } from "@playwright/test";
import { finishDemo } from "./demo-steps";

// DESIGN.md 정렬: 카드와 표 행은 컨테이너 폭을 그대로 쓰고, 제목은 로고와 같은 시작선, 표 머리글은 행의 칸과 같은 x(12/14 피드백)
export async function layout(page: Page) {
  return page.evaluate(() => {
    const container = document.querySelector("main .page, main.page") as HTMLElement;
    const box = container.getBoundingClientRect();
    const style = getComputedStyle(container);
    const left = box.left + parseFloat(style.paddingLeft);
    const right = box.right - parseFloat(style.paddingRight);
    const cards = [...document.querySelectorAll("main li.surface, main li > a.surface, main .surface")]
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0)
      .map((r) => [Math.round(r.left - left), Math.round(right - r.right)]);
    // 제목 글자가 실제로 시작하는 x(안쪽 여백 포함)
    const h1 = document.querySelector("main h1");
    const range = document.createRange();
    if (h1) range.selectNodeContents(h1);
    return { h1Left: h1 ? Math.round(range.getBoundingClientRect().left - left) : null, cards };
  });
}

test("팁 목록과 보유 표는 컨테이너 폭, 제목은 시작선에 맞는다", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await finishDemo(page);
  const starts: Record<string, number | null> = {};
  for (const route of ["/portfolio", "/guide", "/tips", "/glossary"]) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const { h1Left, cards } = await layout(page);
    starts[route] = h1Left;
    if (route === "/tips" || route === "/portfolio") {
      expect(cards.length, route).toBeGreaterThan(0);
      for (const edges of cards) expect(edges, route).toEqual([0, 0]);
    }
  }
  // 제목 시작선은 읽는 화면에서 같다(내 성향은 제목이 카드 안이라 뺀다)
  expect(new Set(Object.values(starts)).size, JSON.stringify(starts)).toBe(1);
  // 보유 표 머리글의 각 칸은 첫 행의 같은 칸과 같은 x에서 시작한다
  await page.goto("/portfolio");
  await page.waitForLoadState("networkidle");
  const offsets = await page.evaluate(() => {
    const header = [...document.querySelectorAll("[aria-hidden] > span")].filter((el) => el.textContent?.includes("수량(주)"))[0]
      ?.parentElement;
    const row = document.querySelector('ul[aria-label="넣은 종목"] > li');
    if (!header || !row) return null;
    const x = (el: Element) => Math.round(el.getBoundingClientRect().left);
    return [...header.children].slice(0, 3).map((cell, i) => x(cell) - x(row.children[i]));
  });
  expect(offsets).toEqual([0, 0, 0]);
});
