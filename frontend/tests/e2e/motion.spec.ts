import { expect, test, type Page } from "@playwright/test";
import { finishDemo } from "./demo-steps";

// DESIGN.md 5장: 모션은 사용자가 한 일 뒤에만, transform과 opacity만, 동작 줄이기에서는 끈다
const ALLOWED = new Set(["offset", "computedOffset", "easing", "composite", "opacity", "transform"]);

// 팁 띠(예외)와 자리 표시(animate-pulse)를 뺀, 지금 도는 모션의 대상과 움직이는 속성
function running(page: Page) {
  return page.evaluate(() =>
    document.getAnimations()
      .filter((animation) => animation.playState === "running")
      .map((animation) => {
        const target = (animation.effect as KeyframeEffect).target as Element;
        const props = animation instanceof CSSTransition
          ? [animation.transitionProperty]
          : (animation.effect as KeyframeEffect).getKeyframes().flatMap((frame) => Object.keys(frame));
        return { name: animation instanceof CSSAnimation ? animation.animationName : animation instanceof CSSTransition ? animation.transitionProperty : "", target: target.className.toString(), props, skip: !!target.closest('[aria-label="알고 계셨나요?"], .animate-pulse') };
      })
      .filter((item) => !item.skip),
  );
}

async function allRunning(page: Page) {
  const seen: Awaited<ReturnType<typeof running>> = [];
  for (let i = 0; i < 6; i += 1) {
    seen.push(...await running(page));
    await page.waitForTimeout(30);
  }
  return seen;
}

test("첫 화면에는 모션이 없고, 신호 기간을 바꾼 뒤에만 흰 면이 미끄러지고 값이 흐려짐으로 나타난다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await finishDemo(page);
  await page.goto("/");
  await expect(page.getByRole("tab", { name: "4주" }).first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"], .animate-pulse')).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(await running(page)).toEqual([]);

  await page.getByRole("tablist", { name: "신호 기간" }).getByRole("tab", { selected: false }).click();
  const seen = await allRunning(page);
  expect(seen.some(({ target }) => target.includes("segmented-thumb"))).toBe(true);
  expect(seen.some(({ name }) => name === "fade-in" || name === "fade-in-base")).toBe(true);
  for (const { props } of seen) for (const prop of props) expect(ALLOWED.has(prop), prop).toBe(true);
});

test("ⓘ 설명은 떠오르며 열리고 닫힐 때 사라진 뒤 빠진다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await finishDemo(page);
  await page.goto("/");
  const trigger = page.getByRole("button", { name: "1주와 4주 설명 보기" });
  await trigger.click();
  const panel = page.getByRole("region", { name: "1주와 4주" });
  await expect(panel).toBeVisible();
  expect(await panel.evaluate((el) => el.getAnimations().map((a) => (a as CSSAnimation).animationName))).toContain("pop-in");
  await trigger.click();
  await expect(panel).toHaveCount(0);
});

test("목록 행은 누르는 동안 덮개의 투명도만 바뀐다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await finishDemo(page);
  await page.goto("/");
  // 예시 데이터에는 신호 행이 없을 수 있어 같은 클래스의 행을 하나 붙여 규칙을 본다
  await page.evaluate(() => { const a = document.createElement("a"); a.className = "row-press"; a.textContent = "행"; a.href = "#"; document.body.append(a); });
  const row = page.locator("a.row-press").last();
  const style = await row.evaluate((el) => { const s = getComputedStyle(el, "::before"); return [s.transitionProperty, s.opacity]; });
  expect(style).toEqual(["opacity", "0"]);
});

test("보유 저장을 마치면 체크와 글자가 흐려짐으로 나타난다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await finishDemo(page);
  await page.goto("/portfolio");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  const status = page.getByRole("status").filter({ hasText: "저장했어요" });
  await expect(status).toBeVisible();
  await expect(status).toHaveClass(/fade-in/);
});

test("동작 줄이기에서는 전환과 모션 시간이 0에 가깝다", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  await finishDemo(page);
  await page.goto("/");
  const thumb = page.locator(".segmented-thumb").first();
  await page.getByRole("tablist", { name: "신호 기간" }).getByRole("tab", { selected: false }).click();
  const seconds = await thumb.evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration));
  expect(seconds).toBeLessThan(0.001);
  const fade = await page.locator("#today-summary").evaluate((el) => parseFloat(getComputedStyle(el).animationDuration));
  expect(fade).toBeLessThan(0.001);
});
