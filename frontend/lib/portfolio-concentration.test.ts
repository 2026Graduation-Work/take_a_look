import assert from "node:assert/strict";
import test from "node:test";
import {
  formatWeight,
  summarizeConcentration,
  volatilityBand,
  type ConcentrationHolding,
} from "./portfolio-concentration.ts";

function holding(code: string, quantity: number, details: Partial<ConcentrationHolding> = {}): ConcentrationHolding {
  return {
    code,
    name: code,
    quantity,
    price: { kind: "available", value: 100_000, asOf: "2026-11-27" },
    market: "KOSPI",
    volatilityBand: "below25",
    ...details,
  };
}

test("F1: five holdings report weights by value, markets, price volatility and close dates", () => {
  const result = summarizeConcentration([
    holding("000001", 12, { market: "KOSDAQ", volatilityBand: "from25To60" }),
    holding("000002", 8, { price: { kind: "available", value: 500_000, asOf: "2026-11-26" } }),
    holding("000003", 18, { market: null, volatilityBand: "unknown" }),
    holding("000004", 24, { market: "KOSDAQ", volatilityBand: "atLeast60" }),
    holding("000005", 6),
  ], -0.4);

  assert.equal(result.kind, "available");
  assert.equal(result.holdingsCount, 5);
  assert.equal(result.excludedCount, 0);
  assert.deepEqual(result.weights.map(({ code, weight }) => [code, weight]), [
    ["000002", 0.4], ["000004", 0.24], ["000003", 0.18], ["000001", 0.12], ["000005", 0.06],
  ]);
  assert.equal(result.topWeight, 0.64);
  assert.ok(Math.abs(result.effectiveCount - 3.7313432835820897) < 1e-12);
  assert.deepEqual(result.marketWeights, { KOSPI: 0.46, KOSDAQ: 0.36, unknown: 0.18 });
  assert.deepEqual(result.volatilityWeights, { below25: 0.46, from25To60: 0.12, atLeast60: 0.24, unknown: 0.18 });
  assert.deepEqual(result.asOf, { from: "2026-11-26", to: "2026-11-27" });
  assert.equal(result.comparison, "설문에서는 폭넓게 나누는 쪽을 골랐고, 지금은 상위 2종목이 64%예요.");
});

test("F2: a single priced holding has one effective holding and no two-holding comparison", () => {
  const result = summarizeConcentration([holding("000001", 1)], 0.9);
  assert.equal(result.kind, "available");
  assert.equal(result.holdingsCount, 1);
  assert.equal(result.effectiveCount, 1);
  assert.equal(result.comparison, null);
  assert.deepEqual(result.weights, [{ code: "000001", name: "000001", weight: 1 }]);
});

test("F3: holdings without a close contribute neither value nor a date", () => {
  const missing = holding("000003", 100, { price: { kind: "missing" }, market: "KOSDAQ", volatilityBand: "atLeast60" });
  const result = summarizeConcentration([holding("000001", 6), holding("000002", 4), missing], 0.9);
  assert.equal(result.kind, "available");
  assert.equal(result.excludedCount, 1);
  assert.deepEqual(result.weights.map(({ weight }) => weight), [0.6, 0.4]);
  assert.equal(result.topWeight, 1);
  assert.deepEqual(result.marketWeights, { KOSPI: 1, KOSDAQ: 0, unknown: 0 });
  assert.deepEqual(result.volatilityWeights, { below25: 1, from25To60: 0, atLeast60: 0, unknown: 0 });
  assert.deepEqual(result.asOf, { from: "2026-11-27", to: "2026-11-27" });
  assert.equal(result.comparison, "설문에서는 소수 종목에 모으는 쪽을 골랐고, 종가를 확인한 종목 중 상위 2종목이 100%예요.");

  assert.deepEqual(summarizeConcentration([missing], 0.9), { kind: "unavailable", holdingsCount: 1, excludedCount: 1 });
  assert.deepEqual(summarizeConcentration([], 0.9), { kind: "empty", holdingsCount: 0, excludedCount: 0 });
});

test("F4: without a survey answer, the comparison alone is absent", () => {
  const holdings = [holding("000001", 1), holding("000002", 1, { price: { kind: "available", value: 100_000, asOf: null } })];
  const withSurvey = summarizeConcentration(holdings, 0);
  assert.equal(withSurvey.kind, "available");
  assert.equal(withSurvey.asOf, null);
  assert.equal(withSurvey.comparison, "설문에서는 나눠 담기와 모아 담기 사이로 답했고, 지금은 상위 2종목이 100%예요.");
  assert.deepEqual(summarizeConcentration(holdings, null), { ...withSurvey, comparison: null });
});

test("equal holdings keep their effective count and tie by code, while a lopsided pair has an effective count near one", () => {
  const equal = summarizeConcentration([holding("000003", 1), holding("000002", 1), holding("000001", 1)], null);
  assert.equal(equal.kind, "available");
  assert.equal(equal.effectiveCount, 3);
  assert.deepEqual(equal.weights.map(({ code }) => code), ["000001", "000002", "000003"]);

  const skewed = summarizeConcentration([holding("000001", 99), holding("000002", 1)], 0.201);
  assert.equal(skewed.kind, "available");
  assert.ok(Math.abs(skewed.effectiveCount - 1.0201999591920017) < 1e-12);
  assert.equal(skewed.comparison, "설문에서는 소수 종목에 모으는 쪽을 골랐고, 지금은 상위 2종목이 100%예요.");
});

test("volatility bands include their lower bounds and preserve the missing state", () => {
  assert.equal(volatilityBand(null), "unknown");
  assert.equal(volatilityBand(0), "below25");
  assert.equal(volatilityBand(0.2499), "below25");
  assert.equal(volatilityBand(0.25), "from25To60");
  assert.equal(volatilityBand(0.5999), "from25To60");
  assert.equal(volatilityBand(0.6), "atLeast60");
});

test("percentage formatting keeps exact endpoints distinct from small differences", () => {
  assert.equal(formatWeight(0), "0%");
  assert.equal(formatWeight(0.0002), "0.1% 미만");
  assert.equal(formatWeight(0.001), "0.1%");
  assert.equal(formatWeight(0.64123), "64.1%");
  assert.equal(formatWeight(0.999), "99.9%");
  assert.equal(formatWeight(0.9998), "99.9% 초과");
  assert.equal(formatWeight(1), "100%");
});

test("top two weight preserves the 99.9% boundary with fractional closing prices", () => {
  const price = { kind: "available", value: 100.4, asOf: "2026-11-27" } as const;
  for (const [shares, expected] of [
    [[6_000, 3_989, 11], "99.9%"],
    [[600, 399, 1], "99.9%"],
    [[6_000, 3_991, 9], "99.9% 초과"],
    [[600, 399], "100%"],
  ] as const) {
    const result = summarizeConcentration(
      shares.map((quantity, index) => holding(`00000${index + 1}`, quantity, { price })),
      null,
    );
    assert.equal(result.kind, "available");
    assert.equal(formatWeight(result.topWeight), expected, `${shares.join(", ")}주`);
  }

  const shares = [120_000, 79_800, ...Array.from({ length: 200 }, () => 1)];
  const result = summarizeConcentration(
    shares.map((quantity, index) => holding(String(index + 1).padStart(6, "0"), quantity, { price })),
    null,
  );
  assert.equal(result.kind, "available");
  assert.equal(formatWeight(result.topWeight), "99.9%");
});
