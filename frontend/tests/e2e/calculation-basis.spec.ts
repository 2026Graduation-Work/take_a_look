import { expect, test, type Locator } from "@playwright/test";
import { finishDemo } from "./demo-steps";

test("종목 상세는 주가, 개인화 안내, 판단 근거 탭을 이어서 읽을 수 있다", async ({ page }) => {
  await finishDemo(page);
  await page.evaluate(() => {
    const profile = JSON.parse(localStorage.getItem("takealook.ips-profile.v1")!);
    for (const axis of profile.style_axes.axes) axis.ratio = axis.axis_id === "turnover" ? 0.5 : 0;
    localStorage.setItem("takealook.ips-profile.v1", JSON.stringify(profile));
  });
  await page.goto("/stocks/000660");
  const tabList = page.getByRole("tablist", { name: "종목 상세" });
  const tabs = tabList.getByRole("tab");
  await expect(tabs).toHaveText(["한눈에 보기", "모델이 본 이유", "회사 상태", "시장 분위기", "누가 사고팔았나"]);
  const overview = page.getByRole("tabpanel", { name: "한눈에 보기" });
  await expect(overview.getByRole("region", { name: "분야별 근거" })).toHaveCount(0);
  const price = overview.getByRole("region", { name: "최근 주가" });
  const graph = price.getByRole("img", { name: "최근 주가 흐름" });
  const firstDate = graph.locator("text").filter({ hasText: /^3개월 전$/ });
  const scrollRegion = price.getByRole("region", { name: "주가 차트 좌우 탐색" });
  const scrollHint = price.getByText("차트를 좌우로 밀면 지난 주가와 기준 가격을 볼 수 있어요.");
  const checkpoint = page.getByRole("region", { name: "확인해 주세요" });
  await expect(graph).toBeVisible();
  await checkpoint.getByRole("button", { name: /표시한 이유 보기/ }).first().click();
  await expect(page.getByRole("region", { name: "표시한 이유" })).toContainText("설문에서 보유 기간이 짧은 쪽으로 답해 표시했어요.");
  await page.keyboard.press("Escape");
  await expect(page.getByText("설문 8가지 답", { exact: true })).toHaveCount(0);
  await expect(page.getByText("더 알아보기", { exact: true })).toHaveCount(0);

  const header = page.getByRole("region", { name: "SK하이닉스", exact: true });
  const name = header.getByRole("heading", { level: 1 });
  const risk = header.getByText(/^위험도 보통\s*5칸 중 3칸$/);
  const quote = header.getByText("275,000원", { exact: true });
  const change = header.getByText("전일 대비 상승 ▲ +15,000원 (+5.8%)", { exact: true });
  await expect(change).toBeVisible();
  await expect(risk).toBeVisible();
  const riskCells = risk.locator('span[aria-hidden="true"] > span');
  await expect(riskCells).toHaveCount(5);
  await expect(riskCells.filter({ visible: true })).toHaveCount(5);
  await expect(riskCells.and(risk.locator(".bg-ink"))).toHaveCount(3);
  for (const width of [1280, 1024, 1023, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await risk.boundingBox())!.y).toBeLessThan((await name.boundingBox())!.y);
    const [nameBox, quoteBox, changeBox] = await Promise.all([name.boundingBox(), quote.boundingBox(), change.boundingBox()]);
    expect(quoteBox!.x).toBe(nameBox!.x);
    expect(quoteBox!.y).toBeGreaterThanOrEqual(nameBox!.y + nameBox!.height);
    if (width >= 1024) expect(changeBox!.x).toBeGreaterThan(quoteBox!.x + quoteBox!.width);
    const [headerBox, chart, guide, navigation] = await Promise.all([
      header.boundingBox(), price.boundingBox(), checkpoint.boundingBox(), tabList.locator("..").boundingBox(), // 탭 줄과 오른쪽 끝 읽는 법을 묶은 줄
    ]);
    // 11/27: 확인 사항은 모든 폭에서 머리 아래 한 단으로 둔다
    expect(headerBox!.x).toBe(guide!.x);
    expect(headerBox!.y + headerBox!.height).toBeLessThan(guide!.y);
    expect(guide!.y + guide!.height).toBeLessThan(navigation!.y);
    expect(navigation!.y + navigation!.height).toBeLessThan(chart!.y);
    expect(chart!.x).toBe(navigation!.x);
    expect(chart!.width).toBe(navigation!.width);
    const mainContentWidth = await page.getByRole("main").evaluate((element) => {
      const { paddingLeft, paddingRight } = getComputedStyle(element);
      return element.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
    });
    expect(chart!.width).toBeCloseTo(mainContentWidth, 0);
    expect((await graph.boundingBox())!.height).toBe(264);
    const labelSize = await firstDate.evaluate((label: SVGTextElement) => {
      const { a, b, c, d } = label.getScreenCTM()!;
      const fontSize = parseFloat(getComputedStyle(label).fontSize);
      return [Math.hypot(a, b) * fontSize, Math.hypot(c, d) * fontSize];
    });
    expect(labelSize).toEqual([13, 13]);
    const scrollable = await scrollRegion.evaluate(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth);
    await expect(scrollHint).toBeVisible({ visible: scrollable });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  const chartContent = (await graph.boundingBox())!;
  const lastClose = graph.locator("circle").first();
  await expect.poll(async () => (await lastClose.boundingBox())!.x - chartContent.x).toBeGreaterThan(chartContent.width / 2);
  await lastClose.hover();
  await expect(price.getByText("최근 종가", { exact: true })).toBeVisible();
  async function expectWideTab(panel: Locator) {
    await expect(checkpoint).toBeVisible();
    // 탭 전환의 밀림 애니메이션(200ms)이 끝난 뒤에 잰다
    await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const content = (await panel.getByRole("region").first().boundingBox())!;
    expect(content.x).toBe(chartContent.x);
    expect(content.width).toBe(chartContent.width);
  }

  await tabs.getByText("누가 사고팔았나", { exact: true }).click();
  await expect(tabs.getByText("누가 사고팔았나", { exact: true })).toBeFocused();
  const trading = page.getByRole("tabpanel", { name: "누가 사고팔았나" });
  await expect(trading.getByRole("heading", { name: "누가 사고팔았나" })).toBeVisible();
  await expectWideTab(trading);

  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  const company = page.getByRole("tabpanel", { name: "회사 상태" });
  await expectWideTab(company);
  const financial = company.getByRole("region", { name: "회사 상태" });
  const earnings = financial.getByRole("region", { name: "매출과 이익" });
  const debt = financial.getByRole("region", { name: "자산과 빚" });
  const valuation = financial.getByRole("region", { name: "주가와 비교" });
  await expect(earnings.getByText("9.4%", { exact: true })).toBeVisible();
  await expect(debt.getByText("104.8%", { exact: true })).toBeVisible();
  await expect(valuation.getByText("8.6배", { exact: true })).toBeVisible();
  const basisDate = company.getByText(/PER\/PBR 주가 2026\.09\.21 종가 기준/);
  await expect(basisDate).toBeHidden();
  await company.locator("details.basis summary").click();
  await expect(basisDate).toBeVisible();
  await expect(company.getByRole("heading", { name: "최근 공시" })).toBeVisible();
  await expect(company.getByRole("link", { name: "가상 공시 테스트" })).toHaveAttribute("href", /dart\.fss\.or\.kr/);
  await tabs.getByText("회사 상태", { exact: true }).press("ArrowRight");
  const news = page.getByRole("tabpanel", { name: "시장 분위기" });
  await expect(news).toBeVisible();
  await expectWideTab(news);
  await expect(news.getByText("가상 공시 테스트")).toHaveCount(0);
  await page.keyboard.press("Home");

  await tabs.getByText("모델이 본 이유", { exact: true }).click();
  const model = page.getByRole("tabpanel", { name: "모델이 본 이유" });
  await expectWideTab(model);
  const mood = model.getByRole("region", { name: "가격 흐름 분위기" });
  await expect(mood.getByRole("img")).toBeVisible();
  await model.locator("details.basis summary").click();
  await expect(model.getByRole("region", { name: "가격 흐름 분위기 계산 근거" }).getByText(/가격 흐름 분위기 점수/)).toBeVisible();
});

// 12/18: 탭마다 '계산 근거'는 맨 아래 하나, 펼침 화살표는 글자 바로 옆(데모와 계정이 같은 컴포넌트)
test("종목 상세 탭마다 계산 근거는 맨 아래 하나이고 화살표가 글자 옆에 있다", async ({ page }) => {
  await finishDemo(page);
  await page.goto("/stocks/000660");
  const tabList = page.getByRole("tablist", { name: "종목 상세" });
  for (const name of ["한눈에 보기", "모델이 본 이유", "회사 상태", "시장 분위기", "누가 사고팔았나"]) {
    await tabList.getByRole("tab", { name, exact: true }).click();
    const panel = page.getByRole("tabpanel", { name, exact: true });
    const basis = panel.getByText("계산 근거", { exact: true });
    if (name === "시장 분위기") { await expect(basis).toHaveCount(0); continue; }
    await expect(basis).toHaveCount(1);
    const details = panel.locator("details.basis");
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const [detailsBox, panelBox] = await Promise.all([details.boundingBox(), panel.boundingBox()]);
      expect(detailsBox!.y + detailsBox!.height).toBeGreaterThan(panelBox!.y + panelBox!.height - 64); // 탭 맨 아래
      // 화살표(::after)가 오른쪽 끝으로 밀리지 않고 글자 바로 뒤에 붙는다
      expect(await details.locator("summary").evaluate((summary) => getComputedStyle(summary, "::after").marginLeft)).toBe("0px");
    }
  }
});

test("모델 신호가 없는 종목에서도 최근 공시와 뉴스에 접근할 수 있다", async ({ page }) => {
  await page.route("**/rest/v1/latest_chart_signal_snapshots?**", route => route.fulfill({ json: [] }));
  await page.goto("/stocks/035420");
  await expect(page.getByRole("heading", { name: "NAVER", exact: true })).toBeVisible();
  const tabs = page.getByRole("tablist", { name: "종목 상세" });
  await expect(tabs.getByRole("tab", { selected: true })).toHaveText("한눈에 보기");
  await tabs.getByRole("tab", { name: "모델이 본 이유" }).click();
  await expect(page.getByRole("heading", { name: "모델 신호 미제공" })).toBeVisible();
  await tabs.getByRole("tab", { name: "회사 상태" }).click();
  await expect(page.getByRole("heading", { name: "최근 공시" })).toBeVisible();
  await tabs.getByRole("tab", { name: "시장 분위기" }).click();
  await expect(page.getByRole("heading", { name: "최근 공시" })).toHaveCount(0);
});
