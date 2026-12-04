import assert from "node:assert/strict";
import test from "node:test";
import { financialConclusion, financialMetricDisplay } from "./financial-groups.ts";
import type { FinancialMetric } from "./providers/index.ts";

function metric(key: string, value: number | null, note: string | null = null): FinancialMetric {
  return { key, value, note, label: key, unit: key === "per" || key === "pbr" ? "배" : "%", basis: "" };
}

test("수익성은 매출 100원당 본업의 손익과 반올림한 0%를 구분한다", () => {
  const cases = [
    [-6.6, "매출 100원당 본업에서 약 6.6원의 손실이 났어요."],
    [-0.05, "매출 100원당 본업에서 약 0.1원의 손실이 났어요."],
    [-0.0499, "표시한 영업이익률은 0%예요."],
    [0, "표시한 영업이익률은 0%예요."],
    [0.0499, "표시한 영업이익률은 0%예요."],
    [0.05, "매출 100원당 본업에서 약 0.1원의 이익을 남겼어요."],
    [6.6, "매출 100원당 본업에서 약 6.6원의 이익을 남겼어요."],
  ] as const;
  for (const [value, expected] of cases) {
    assert.equal(financialConclusion("profitability", [metric("roe", 10), metric("operating_margin", value)]), expected, String(value));
  }
  assert.equal(financialMetricDisplay(metric("operating_margin", -0.04)).value, "0%");
});

test("영업이익률 자료가 없을 때 자기자본 수익률만 있는 경우와 둘 다 없는 경우를 구분한다", () => {
  for (const value of [-0.1, 0, 0.1]) {
    assert.equal(
      financialConclusion("profitability", [metric("operating_margin", null), metric("roe", value)]),
      "영업이익률 자료가 없어 자기자본 수익률만 확인할 수 있어요.",
    );
  }
  assert.equal(
    financialConclusion("profitability", [metric("operating_margin", null), metric("roe", null)]),
    "영업이익률과 자기자본 수익률을 확인할 수 없어요.",
  );
});

test("자기자본 수익률에는 회사 값만 표시하고 영업이익률은 중간값과 비교한다", () => {
  const roe = { ...metric("roe", 7.5), basis: "지배주주 순이익 6원 ÷ 평균 지배주주지분 80원" };
  assert.deepEqual(financialMetricDisplay(roe), { value: "7.5%", comparison: null });
  assert.deepEqual(financialMetricDisplay(metric("operating_margin", 6.6)), {
    value: "6.6%",
    comparison: "코스피 중간값 3.8%보다 높아요.",
  });
});

test("안정성은 100%를 비교 기준으로 쓰고 음수와 결측을 구분한다", () => {
  const cases = [
    [-0.1, "이 부채비율로는 빚과 자기 돈의 크기를 비교하기 어려워요."],
    [0, "빚이 자기 돈보다 적어요."],
    [99.9, "빚이 자기 돈보다 적어요."],
    [99.96, "빚이 자기 돈과 비슷한 규모예요."],
    [100, "빚이 자기 돈과 비슷한 규모예요."],
    [100.04, "빚이 자기 돈과 비슷한 규모예요."],
    [100.1, "빚이 자기 돈보다 많아요."],
    [null, "빚과 자기 돈의 크기를 비교할 자료가 없어요."],
  ] as const;
  for (const [value, expected] of cases) {
    assert.equal(financialConclusion("stability", [metric("debt_ratio", value)]), expected, String(value));
  }
});

test("음수 부채비율에는 코스피 중간값과 비교하기 어려운 이유를 표시한다", () => {
  assert.equal(financialMetricDisplay(metric("debt_ratio", 50)).comparison, "코스피 중간값 96.3%보다 낮아요.");
  assert.equal(
    financialMetricDisplay(metric("debt_ratio", -200)).comparison,
    "코스피 중간값을 구할 때는 자기 돈이 0보다 큰 회사만 넣어서 이 부채비율과 비교하기 어려워요.",
  );
});

test("성장성은 지난해 같은 기간의 매출과 비교한다", () => {
  const cases = [
    [-0.1, "매출이 지난해 같은 기간보다 줄었어요."],
    [0, "표시한 매출 증가율은 0%예요."],
    [0.1, "매출이 지난해 같은 기간보다 늘었어요."],
    [null, "지난해 같은 기간의 매출과 비교할 자료가 없어요."],
  ] as const;
  for (const [value, expected] of cases) {
    assert.equal(financialConclusion("growth", [metric("revenue_growth", value)]), expected);
  }
});

test("가치는 순자산 대비 주가 1배를 기준으로 읽는다", () => {
  const cases = [
    [0.9, "주가가 주당 순자산보다 낮아요."],
    [0.96, "주가가 주당 순자산과 비슷해요."],
    [1, "주가가 주당 순자산과 비슷해요."],
    [1.04, "주가가 주당 순자산과 비슷해요."],
    [1.1, "주가가 주당 순자산보다 높아요."],
  ] as const;
  for (const [value, expected] of cases) {
    assert.equal(financialConclusion("valuation", [metric("per", 30), metric("pbr", value)]), expected, String(value));
  }
});

test("순자산 대비 주가가 없으면 이익 대비 주가를 기존 코스피 중간값과 비교한다", () => {
  const pbr = metric("pbr", null);
  assert.equal(financialConclusion("valuation", [pbr, metric("per", 5)]), "이익 대비 주가는 코스피 중간값 11.2배보다 낮아요.");
  const per = metric("per", 11.2);
  const comparison = "코스피 중간값 11.23배와 비슷해요.";
  assert.equal(financialMetricDisplay(per).comparison, comparison);
  assert.equal(financialConclusion("valuation", [pbr, per]), `이익 대비 주가는 ${comparison}`);
  assert.equal(financialConclusion("valuation", [pbr, metric("per", 15)]), "이익 대비 주가는 코스피 중간값 11.2배보다 높아요.");
  assert.equal(financialConclusion("valuation", [pbr, metric("per", null, "negative_earnings")]), "적자라 이익 대비 주가를 계산할 수 없어요.");
  assert.equal(financialConclusion("valuation", [pbr, metric("per", null)]), "주가를 이익이나 순자산과 비교할 자료가 없어요.");
  assert.deepEqual(financialMetricDisplay(pbr), { value: null, comparison: null });
});

test("원래 값이 다른데 소수 첫째 자리까지 같으면 구분에 필요한 자릿수까지 표시한다", () => {
  const cases = [
    [0.6012, "0.6배", "코스피 중간값 0.5배보다 높아요."],
    [0.53, "0.5배", "코스피 중간값 0.5배와 비슷해요."],
    [0.47, "0.47배", "코스피 중간값 0.53배보다 낮아요."],
    [0.5321, "0.532배", "코스피 중간값 0.53배와 비슷해요."],
    [0.5301, "0.5301배", "코스피 중간값 0.53배와 비슷해요."],
  ] as const;
  for (const [pbr, value, comparison] of cases) {
    assert.deepEqual(financialMetricDisplay(metric("pbr", pbr)), { value, comparison }, String(pbr));
  }
});

test("이익 대비 주가의 비교 문구와 가치 결론은 코스피 중간값의 10% 경계를 포함한다", () => {
  const pbr = metric("pbr", null);
  const cases = [
    [10.1069, "보다 낮아요."],
    [10.107, "와 비슷해요."],
    [10.1071, "와 비슷해요."],
    [12.3529, "와 비슷해요."],
    [12.353, "와 비슷해요."],
    [12.3531, "보다 높아요."],
  ] as const;
  for (const [value, ending] of cases) {
    const per = metric("per", value);
    const expected = `코스피 중간값 11.2배${ending}`;
    assert.equal(financialMetricDisplay(per).comparison, expected, String(value));
    assert.equal(financialConclusion("valuation", [pbr, per]), `이익 대비 주가는 ${expected}`, String(value));
  }
});
