import { expect, test, type Locator } from "@playwright/test";
import { finishDemo } from "./demo-steps";

async function expectTwoIndices(bar: Locator, kospiValue: string, kosdaqValue: string) {
  const kospi = bar.getByText("KOSPI", { exact: true });
  const kosdaq = bar.getByText("KOSDAQ", { exact: true });
  for (const quote of [kospi, kosdaq, bar.getByText(kospiValue, { exact: true }), bar.getByText(kosdaqValue, { exact: true })]) {
    await expect(quote).toBeInViewport({ ratio: 1 });
  }
  expect((await kospi.boundingBox())?.y).toBe((await kosdaq.boundingBox())?.y);
  expect(await bar.evaluate(el => el.scrollWidth)).toBe(await bar.evaluate(el => el.clientWidth));
}

test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });

test("원/달러는 지수와 다른 기준일과 출처를 전용 설명에서 보여 준다", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2025-12-30T19:00:00+09:00"));
  await finishDemo(page);
  const bar = page.getByRole("region", { name: "시장 브리핑" });
  await expectTwoIndices(bar, "4,214.17", "925.47");

  const fx = bar.getByRole("button", { name: "원/달러 1,385.2원 설명 보기" });
  await expect(fx).toBeInViewport({ ratio: 1 });
  await expect(bar).not.toContainText("2025.12.29");
  await fx.focus();
  await page.keyboard.press("Enter");
  const fxDetail = page.getByRole("region", { name: "원/달러 설명" });
  await expect(fxDetail).toContainText("1달러당 원화");
  await expect(fxDetail).toContainText("2025.12.29");
  await expect(fxDetail).toContainText("한국은행 ECOS 매매기준율");
  await expect(fxDetail).not.toContainText("종가");
  await page.keyboard.press("Escape");
  await expect(fxDetail).toHaveCount(0);
  await expect(fx).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(fxDetail).toBeVisible();
  const index = bar.getByRole("button", { name: /시장 흔들림/ });
  await page.keyboard.press("Tab");
  await expect(index).toBeFocused();
  await page.keyboard.press("Enter");
  const indexDetail = page.getByRole("region", { name: "시장 흔들림 설명" });
  await expect(fxDetail).toHaveCount(0);
  await expect(fx).toHaveAttribute("aria-expanded", "false");
  await expect(index).toHaveAttribute("aria-expanded", "true");
  await expect(indexDetail).toContainText("지수 시세 2025.12.30 종가 기준");
  await expect(indexDetail).not.toContainText(/원\/달러|2025\.12\.29|ECOS/);
});

test("확대에 해당하는 작은 화면에서 원/달러 설명 전체를 바로 읽을 수 있다", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2025-12-30T19:00:00+09:00"));
  await finishDemo(page);
  await page.setViewportSize({ width: 195, height: 422 });
  const fx = page.getByRole("button", { name: "원/달러 1,385.2원 설명 보기" });
  await fx.press("Enter");

  const detail = page.getByRole("region", { name: "원/달러 설명" });
  await expect(detail).toBeInViewport({ ratio: 1 });
  await expect(detail.getByText("예시 기준일 2025.12.29")).toBeInViewport({ ratio: 1 });
  await expect(detail.getByText("가정한 출처 한국은행 ECOS 매매기준율")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(fx).toBeFocused();
});

test("환율만 누락되면 두 지수와 지수 기준일을 그대로 읽을 수 있다", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2025-12-31T19:00:00+09:00"));
  await page.route("**/rest/v1/market_status?**", route => route.fulfill({ headers: {
    "Access-Control-Allow-Origin": "*",
  }, json: [{
    status_date: "2025-12-31",
    condition: "caution",
    volatility_score: 65,
    volume_score: 77,
    index_quotes: [
      { symbol: "KOSPI", label: "KOSPI", value: 4235.24, change: 21.07, changePercent: 0.5 },
      { symbol: "KOSDAQ", label: "KOSDAQ", value: 936.82, change: 11.35, changePercent: 1.23 },
    ],
  }] }));
  await finishDemo(page);
  const bar = page.getByRole("region", { name: "시장 브리핑" });
  await expect(bar.getByText("원/달러 자료 없음")).toBeInViewport({ ratio: 1 });
  await expect(bar.getByRole("button", { name: /원\/달러/ })).toHaveCount(0);
  await expectTwoIndices(bar, "4,235.24", "936.82");
  await expect(bar.getByText("+0.50%", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(bar.getByText("+1.23%", { exact: true })).toBeInViewport({ ratio: 1 });

  await bar.getByRole("button", { name: /시장 흔들림/ }).click();
  const indexDetail = page.getByRole("region", { name: "시장 흔들림 설명" });
  await expect(indexDetail).toContainText("지수 시세 2025.12.31 종가 기준");
});
