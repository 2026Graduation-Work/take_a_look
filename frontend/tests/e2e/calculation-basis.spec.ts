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
  const checkpoint = page.getByRole("region", { name: "나에게 해당하는 확인 사항" });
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
  const groups = [
    { title: "수익성", conclusion: "매출 100원당 본업에서 약 6.6원의 이익을 남겼어요.", values: ["6.6%", "9.4%"], medians: ["3.8%"], term: "자기자본 수익률(ROE)" },
    { title: "안정성", conclusion: "빚이 자기 돈보다 많아요.", values: ["104.8%"], medians: ["96.3%"], term: "부채비율" },
    { title: "성장성", conclusion: "매출이 지난해 같은 기간보다 늘었어요.", values: ["5.6%"], medians: ["2.9%"], term: "매출 증가율" },
    { title: "가치", conclusion: "주가가 주당 순자산보다 낮아요.", values: ["8.6배", "0.8배"], medians: ["11.2배", "0.5배"], term: "이익 대비 주가(PER)" },
  ];
  await expect(financial.getByRole("heading", { level: 3 })).toHaveText(groups.map(({ title }) => title));
  for (const { title, conclusion, values, medians, term } of groups) {
    const group = financial.getByRole("region", { name: title, exact: true });
    await expect(group.getByText(conclusion, { exact: true })).toBeVisible();
    for (const value of values) await expect(group.getByText(value, { exact: true })).toBeVisible();
    for (const median of medians) await expect(group.getByText(`코스피 중간값 ${median}`)).toBeVisible();
    await group.getByRole("button", { name: `${term} 설명 보기` }).click();
    await expect(page.getByRole("region", { name: `${term} 설명`, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    const report = group.getByText(/DART 정기보고서.*2026년 최근 반기 누적 기준/);
    await expect(report).toBeHidden();
    await group.getByText("계산 근거", { exact: true }).click();
    await expect(report).toBeVisible();
    await expect(group.getByText("가상 보고서", { exact: false })).toHaveCount(values.length);
    if (title === "수익성") {
      await expect(group.getByText(/코스피 중간값 4\.4%/)).toHaveCount(0);
      await expect(group.getByText(/전체 순이익 ÷ 평균 자본총계/)).toBeVisible();
    }
    if (title === "가치") await expect(group.getByText(/PER\/PBR 주가 2026\.09\.21 종가 기준/)).toBeVisible();
  }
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
  await mood.locator("summary").click();
  await expect(mood.getByText(/가격 흐름 분위기 점수/)).toBeVisible();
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
