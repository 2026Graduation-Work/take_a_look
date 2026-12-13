import { expect, test, type Page } from "@playwright/test";

// 누르는 것은 가로, 세로 모두 44px 이상. 세그먼트 탭은 높이 36px. 문장 안 글자 링크는 뺀다.
async function smallTargets(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("a, button, summary, input, select, textarea")]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        // 소수점 반올림(43.99px)은 44px로 본다
        const minHeight = el.closest(".segmented") ? 35.5 : 43.5;
        if (!box.width || !box.height || (box.height >= minHeight && box.width >= 43.5)) return false;
        if (el instanceof HTMLInputElement && ["radio", "checkbox"].includes(el.type)) return false;
        return !(el.tagName === "A" && getComputedStyle(el).display === "inline" && el.closest("p"));
      })
      .map((el) => `${(el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 20)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}px`),
  );
}

// 휴대폰과 태블릿(터치)으로 잰다. 마우스 화면의 팁 띠 ×(32px)는 DESIGN.md 팁 띠 규칙의 예외다
test.use({ isMobile: true, hasTouch: true });

for (const width of [360, 390, 768]) test(`모든 화면의 누르는 것이 44px 이상이다(${width} 폭)`, async ({ page }) => {
  await page.setViewportSize({ width, height: width === 768 ? 1024 : 844 });
  const found: Record<string, string[]> = {};
  const check = async (name: string) => {
    await page.waitForLoadState("networkidle");
    const small = await smallTargets(page);
    if (small.length) found[name] = small;
  };

  await page.goto("/login");
  await check("login");
  await page.getByRole("button", { name: "데모로 둘러보기" }).click();
  await check("survey-welcome");
  await page.getByRole("button", { name: "시작하기" }).click();
  await check("survey-question");
  await page.getByRole("button", { name: /데모 응답/ }).click();
  await page.getByRole("button", { name: "완료" }).click();
  await check("survey-result");
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await check("holdings");
  await page.getByRole("button", { name: "저장하고 시작" }).click();
  await expect(page).toHaveURL("/");
  await check("dashboard");
  for (const path of ["/portfolio", "/profile", "/performance", "/stocks/005930", "/guide", "/glossary", "/tips"]) {
    await page.goto(path);
    await check(path);
  }
  expect(found).toEqual({});
});
