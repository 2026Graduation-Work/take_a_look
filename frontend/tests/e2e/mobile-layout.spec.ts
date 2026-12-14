import { expect, test } from "@playwright/test";
import { finishDemo } from "./demo-steps";

// DESIGN.md 휴대폰 규칙(12/14 결정): 데모 띠 한 줄, 헤더와 시장 바만 고정(팁 띠는 스크롤로 사라짐),
// 넘치는 탭 줄은 오른쪽 끝 흐림 단서, 좁은 화면 비교 표는 행마다 카드
for (const width of [360, 390]) {
  test(`${width}px 휴대폰 첫 화면과 스크롤`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 844 });
    await finishDemo(page);

    const banner = page.getByRole("note").filter({ hasText: "데모 계정" });
    expect((await banner.boundingBox())!.height).toBeLessThanOrEqual(40);

    await page.evaluate(() => window.scrollTo(0, 800));
    const header = (await page.locator("header").first().boundingBox())!;
    const market = (await page.getByRole("region", { name: "시장 브리핑" }).boundingBox())!;
    expect(header.y).toBeCloseTo(0, 0);
    expect(market.y).toBeCloseTo(header.y + header.height, 0);
    const tip = await page.getByRole("region", { name: "알고 계셨나요?" }).boundingBox();
    expect(tip === null || tip.y + tip.height <= market.y + market.height).toBe(true);

    await page.goto("/stocks/005930");
    const tabs = page.getByRole("tablist", { name: "종목 상세" });
    // 예시 데이터 탭은 이 폭에 들어간다. 줄을 좁혀 넘치게 만든 뒤 단서가 생기고, 끝까지 밀면 사라지는지 본다
    await expect(tabs).not.toHaveAttribute("data-more");
    await tabs.evaluate((el) => { el.style.maxWidth = "160px"; });
    await expect(tabs).toHaveAttribute("data-more");
    await tabs.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect(tabs).not.toHaveAttribute("data-more");

    await page.goto("/performance");
    const table = page.locator("table.stack-table");
    await expect(table).toBeVisible();
    const fits = await table.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth);
    expect(fits).toBe(true);
    const label = await table.locator("td").first().evaluate((el) => getComputedStyle(el, "::before").content);
    expect(label).toBe('"A"');
  });
}

test("넓은 화면은 표 머리글과 긴 데모 띠를 그대로 쓴다", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await finishDemo(page);
  await expect(page.getByRole("note").filter({ hasText: "설문 결과, 보유 종목" })).toBeVisible();
  await page.goto("/performance");
  await expect(page.locator("table.stack-table thead")).toBeVisible();
  const label = await page.locator("table.stack-table td").first().evaluate((el) => getComputedStyle(el, "::before").content);
  expect(label).toBe("none");
});
