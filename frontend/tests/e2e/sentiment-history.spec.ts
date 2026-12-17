import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const PROFILE = JSON.parse(readFileSync(path.resolve(process.cwd(), "../schema/profiling_output.v1_1.example.json"), "utf8"));

test("전체 일·월·연 기간 탐색과 오늘 Live 선 연결", async ({ page }) => {
  test.skip(process.env.TAL_SENTIMENT_E2E !== "1", "run with TAL_SENTIMENT_E2E=1");
  await page.addInitScript((profile) => {
    localStorage.setItem("takealook.demo-session.v1", JSON.stringify({ userId: "demo_minji", displayName: "김민지", signedInAt: new Date().toISOString() }));
    localStorage.setItem("takealook.ips-profile.v1", JSON.stringify(profile));
  }, PROFILE);
  await page.goto("/stocks/035420");
  await page.getByRole("tab", { name: "시장 분위기", exact: true }).click();
  const panel = page.locator("#sentiment-panel");
  const timeline = page.getByLabel("감성 시점 탐색");
  const tabs = page.getByRole("tablist", { name: "뉴스 분위기 기간" });
  const tick = (text: string) => panel.locator(".recharts-cartesian-axis-tick-value", { hasText: new RegExp(`^${text}$`) });
  await expect(tick("2025.10.05")).toHaveCount(1);
  await expect(tick("오늘 Live")).toHaveCount(1);
  await expect(panel.locator('[data-sentiment-live="today"]')).toHaveCount(1);
  const marker = panel.locator('[data-sentiment-live="today"]');
  expect(await marker.getAttribute("fill")).toEqual(await marker.getAttribute("stroke"));
  const curve = (await panel.locator(".recharts-line-curve").first().getAttribute("d"))!;
  const points = curve.split(/[ML]/).filter(Boolean);
  expect(points).toHaveLength(366);
  const endpoint = points.at(-1)!.split(",").map(Number);
  expect(endpoint[0]).toBeCloseTo(Number(await marker.getAttribute("cx")), 5);
  expect(endpoint[1]).toBeCloseTo(Number(await marker.getAttribute("cy")), 5);
  expect(await timeline.evaluate((element) => element.scrollWidth - element.clientWidth - element.scrollLeft)).toBeLessThan(2);
  await expect(page.getByRole("button", { name: "2026.10.04", exact: true })).toHaveCount(0);

  await tabs.getByRole("tab", { name: "월별", exact: true }).click();
  const currentMonth = new Intl.DateTimeFormat("sv-SE", { year: "numeric", month: "2-digit", timeZone: "Asia/Seoul" })
    .format(new Date()).replace("-", ".");
  await expect(tick(currentMonth)).toHaveCount(1);
  await expect(panel.locator('[data-sentiment-live="today"]')).toHaveCount(0);
  await expect(page.getByText("월 평균과 연 평균은 과거 뉴스와 오늘 Live 기사를 기사 수에 따라 함께 반영해요.")).toBeVisible();
  await tabs.getByRole("tab", { name: "연별", exact: true }).click();
  await expect(tick("2016")).toHaveCount(1);
  // 12/18: 1주/4주와 같이 고른 칸에 흰 면이 있다(빠지면 선택 표시가 사라진다)
  const thumb = tabs.locator(".segmented-thumb");
  const selected = tabs.getByRole("tab", { name: "연별", exact: true });
  await expect.poll(async () => {
    const [a, b] = await Promise.all([thumb.boundingBox(), selected.boundingBox()]);
    return Math.round(a!.x + a!.width / 2 - (b!.x + b!.width / 2));
  }).toBe(0);
  await expect(tick(currentMonth.slice(0, 4))).toHaveCount(1);
  await expect(panel.locator('[data-sentiment-live="today"]')).toHaveCount(0);
  await tabs.getByRole("tab", { name: "연별", exact: true }).press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "일별", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(panel.locator('[data-sentiment-live="today"]')).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await expect(page.getByText(/NewsAPI\.ai와 KR-FinBERT/)).toHaveCount(0);
  await page.getByRole("tab", { name: "모델이 본 이유", exact: true }).click();
  const source = page.getByText(/NewsAPI\.ai와 KR-FinBERT/);
  await expect(source).toBeHidden();
  await page.getByText("데이터 출처", { exact: true }).click();
  await expect(source).toBeVisible();
});
