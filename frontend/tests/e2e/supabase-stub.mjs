// 서버 렌더링이 부르는 REST 조회에 빈 결과를 바로 돌려준다(연결 실패 재시도로 느려지지 않게).
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { priceEventsFixture } from "./price-events-fixture.mjs";
import { sentimentHistoryFixture } from "./sentiment-history-fixture.mjs";

const snapshots = JSON.parse(readFileSync("../backend/analysis/chart/serving/previews/2026-09-21/snapshots.json", "utf8"));
const chartRows = snapshots.map(payload => ({
  batch_id: payload.batch_id, stock_code: payload.stock_code, horizon: payload.horizon, payload,
}));

const LOADING_STOCK_CODE = "010130";
const STOCKS = {
  [LOADING_STOCK_CODE]: { name: "로딩 확인 종목", market: "KOSPI", risk_grade: 3, risk_flags: [] },
  "418250": { name: "미래에셋비전스팩3호", market: "KOSPI", risk_grade: 3, risk_flags: ["spac"] },
  "035420": { name: "NAVER", market: "KOSPI", risk_grade: 2, risk_flags: [] },
  "247540": { name: "에코프로비엠", market: "KOSDAQ", risk_grade: 1, risk_flags: [] },
  "051910": { name: "LG화학", market: "KOSPI", risk_grade: 3, risk_flags: [] },
};

const PUBLIC_CATALOG = [
  { code: "000660", name: "SK하이닉스" },
  { code: LOADING_STOCK_CODE, name: STOCKS[LOADING_STOCK_CODE].name },
  { code: "005380", name: "현대차" },
  { code: "005930", name: "삼성전자" },
  { code: "035720", name: "카카오" },
  { code: "068270", name: "셀트리온" },
];

// 데모 종목은 빌드 때 미리 렌더돼서, 요청 때 렌더되는 이 종목이어야 운영 빌드에서도 합성 데이터가 보인다.
const BASIS_CODE = "000660";
const NO_BASIS_CODE = "051910";

const decisionAccounts = new Map();
const decisionQuestions = [
  ["purpose", "돈을 쓸 시기와 투자 기간을 생각했나요?"],
  ["source", "회사에서 낸 자료를 직접 확인했나요?"],
  ["contrary", "기대와 다른 자료도 찾아봤나요?"],
  ["risk", "가격이 내려갈 때 감당할 범위를 정했나요?"],
  ["recheck", "언제, 무엇을 다시 볼지 정했나요?"],
];

function decisionChecklist(questions, selfReport = []) {
  return questions.map(({ id, question }) => ({
    id, question, answer: selfReport.find((item) => item.id === id)?.answer ?? "not_answered",
  }));
}

async function serveDecisionRequest(request, response, url, headers) {
  const send = (body, status = 200) => {
    response.writeHead(status, headers);
    response.end(JSON.stringify(body));
  };
  const owner = request.headers.authorization?.match(/^Bearer access-(.+)$/)?.[1];
  const namespace = request.headers["x-e2e-decision-namespace"];
  const endpoint = url.pathname.slice("/rest/v1/".length);
  if (!owner || typeof namespace !== "string") return send({ code: "42501", message: "decision account required" }, 401);
  const key = JSON.stringify([namespace, owner]);
  if (!decisionAccounts.has(key)) decisionAccounts.set(key, { records: new Map(), reviews: new Map() });
  const { records, reviews } = decisionAccounts.get(key);

  if (request.method === "GET") {
    const readRecords = endpoint === "decision_records";
    const afterOrdinal = Number(url.searchParams.get("ordinal")?.replace(/^gt\./, "") ?? 0);
    const descending = url.searchParams.get("order")?.startsWith("ordinal.desc");
    const rows = readRecords
      ? [...records.values()].sort((a, b) => b.recorded_at.localeCompare(a.recorded_at) || b.id.localeCompare(a.id))
      : [...reviews.values()].flat().filter(({ ordinal }) => ordinal > afterOrdinal)
          .sort((a, b) => descending ? b.ordinal - a.ordinal : a.ordinal - b.ordinal);
    const filters = ["id", "decision_id", "stock_code", "kind"].flatMap((column) => {
      const filter = url.searchParams.get(column);
      return filter?.startsWith("eq.") ? [[column, filter.slice(3)]] : [];
    });
    const columns = url.searchParams.get("select")?.split(",").map((column) => column.trim());
    const filtered = rows.filter((row) => filters.every(([column, value]) => row[column] === value));
    const limited = url.searchParams.has("limit") ? filtered.slice(0, Number(url.searchParams.get("limit"))) : filtered;
    const projected = columns && !columns.includes("*")
      ? limited.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])))
      : limited;
    return send(request.headers.accept === "application/vnd.pgrst.object+json" ? projected[0] ?? null : projected);
  }
  if (request.method !== "POST" || !endpoint.startsWith("rpc/")) {
    return send({ code: "42501", message: "use a decision RPC" }, 403);
  }

  try {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { p_expected_auth_uid, p_id, p_decision_id, p_expected_latest_id, p_input = {} } = JSON.parse(body);
    const now = new Date().toISOString();
    if (endpoint === "rpc/preview_decision_price") return send({ status: "missing", reason: "no_rows" });
    if (p_expected_auth_uid !== owner) return send({ status: "auth_changed" });
    const saved = { status: "saved", id: p_id, version: 1 };
    if (endpoint === "rpc/create_decision_record") {
      if (!records.has(p_id)) {
        const stock = PUBLIC_CATALOG.find(({ code }) => code === p_input.stock_code);
        if (!stock) return send({ status: "invalid_input" });
        records.set(p_id, {
          id: p_id, recorded_at: now, stock_code: stock.code, stock_name: stock.name,
          schema_version: 1, checklist_version: 1, expectation: p_input.expectation,
          contrary: p_input.contrary ?? null, recheck: p_input.recheck ?? { kind: "none" },
          checklist: decisionChecklist(decisionQuestions.map(([id, question]) => ({ id, question })), p_input.self_report),
          evidence: p_input.evidence ?? null, price_snapshot: { status: "missing", reason: "no_rows" },
          legacy_note_updated_at: null,
        });
      }
      return send(saved);
    }
    const record = records.get(p_decision_id);
    if (!record) return send({ status: "not_found" });
    const entries = reviews.get(p_decision_id) ?? [];
    if (entries.some(({ id }) => id === p_id)) return send(saved);
    if ((entries.at(-1)?.id ?? null) !== p_expected_latest_id) return send({ status: "conflict" });
    if (endpoint === "rpc/add_decision_review") {
      entries.push({
        id: p_id, decision_id: p_decision_id, ordinal: entries.length + 1, kind: "review", reviewed_at: now,
        current_thought: p_input.current_thought, learning: p_input.learning ?? null, next_check: p_input.next_check,
        checklist: decisionChecklist(record.checklist, p_input.self_report),
        recheck_update: p_input.recheck_update, recheck: p_input.recheck ?? null, evidence: p_input.evidence ?? null,
        price_result: { status: "missing", reason: "baseline_unavailable" },
        corrects_id: null, corrected_at: null, correction_reason: null,
        amends_target_kind: null, amends_id: null, amend_reason: null,
      });
      reviews.set(p_decision_id, entries);
      return send(saved);
    }
    if (endpoint === "rpc/delete_decision_record") {
      records.delete(p_decision_id);
      reviews.delete(p_decision_id);
      return send({ status: "deleted", id: p_decision_id, version: 1 });
    }
    return send({ code: "PGRST202", message: "RPC fixture missing" }, 404);
  } catch {
    return send({ message: "invalid decision fixture request" }, 400);
  }
}

createServer((request, response) => {
  const rest = request.url?.startsWith("/rest/v1/");
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "apikey,authorization,content-type,x-client-info,prefer,accept-profile,content-profile",
  };
  if (request.method === "OPTIONS") {
    response.writeHead(204, headers);
    response.end();
    return;
  }
  const url = new URL(request.url || "/", "http://localhost");
  if (/^\/rest\/v1\/(?:decision_records|decision_reviews|rpc\/(?:create_decision_record|add_decision_review|correct_decision_price|delete_decision_record|preview_decision_price))$/.test(url.pathname)) {
    void serveDecisionRequest(request, response, url, headers);
    return;
  }
  response.writeHead(rest ? 200 : 404, headers);
  const chart = request.url?.startsWith("/rest/v1/latest_chart_signal_snapshots?");
  const sentiment = sentimentHistoryFixture(url);
  const priceEvents = process.env.PRICE_EVENTS_FIXTURE === "1" ? priceEventsFixture(url) : null;
  const basisFixture = url.searchParams.get("stock_code") === `eq.${BASIS_CODE}` || url.searchParams.get("code") === `eq.${BASIS_CODE}`;
  const signalCode = chart && [BASIS_CODE, NO_BASIS_CODE, LOADING_STOCK_CODE].find(code => url.searchParams.get("stock_code") === `in.(${code})`);
  const basisSignals = signalCode
    ? chartRows.filter(row => row.stock_code === "005930").map(row => ({ ...row, stock_code: signalCode, payload: { ...row.payload, stock_code: signalCode } }))
    : null;
  const basisChart = basisFixture && chart && url.searchParams.get("select")?.includes("history:payload")
    ? (() => {
        const payload = chartRows.find(row => row.stock_code === "005930" && row.horizon === 20).payload;
        return { as_of: payload.data_asof, history: payload.prices.history };
      })()
    : null;
  const basisSupply = basisFixture && url.pathname === "/rest/v1/supply_demand" ? [
    { trade_date: "2026-09-21", retail: 10, foreign_investor: -5, institution: -5 },
  ] : null;
  const basisNewsDays = basisFixture && url.pathname === "/rest/v1/news_sentiment_daily"
    ? [
        { sentiment_date: "2026-09-17", sentiment_mean: -0.3, article_count: 6 },
        { sentiment_date: "2026-09-18", sentiment_mean: 0.05, article_count: 3 },
        { sentiment_date: "2026-09-21", sentiment_mean: 0.5, article_count: 8 },
      ].reverse().map(day => ({ ...day, status: "ok", sentiment_std: 0.1, publisher_count: 2 }))
    : null;
  const basisNewsTrack = basisFixture && url.pathname === "/rest/v1/news_sentiment_tracks"
    ? [{ track: "historical", backend: "kr-finbert", status: "ok", source: "bigkinds",
        as_of: "2026-09-21T18:00:00+09:00", window_start: "2026-09-17", window_end: "2026-09-21",
        article_count: 17, publisher_count: 2, fetched_count: 17, relevant_count: 17,
        sentiment_mean: 0.14, sentiment_std: 0.1 }]
    : null;
  const basisFinancial = basisFixture && url.pathname === "/rest/v1/financial_snapshots" ? [{
    id: "e2e-basis", as_of: "2026-09-21", fiscal_year: 2026, report_code: "11012",
    statement: "CFS", receipt_no: "20260921000001", filed_at: "2026-08-14", shares_basis: "보고서",
    price: null, price_as_of: "2026-09-21", price_source: "KRX",
  }] : null;
  const basisMetrics = url.searchParams.get("snapshot_id") === "eq.e2e-basis" && url.pathname === "/rest/v1/financial_metrics"
    ? [["revenue_growth", 5.6], ["operating_margin", 6.6], ["roe", 9.4], ["debt_ratio", 104.8], ["per", 8.6], ["pbr", 0.8]]
        .map(([metric_key, value]) => ({ metric_key, value, unit: ["per", "pbr"].includes(metric_key) ? "multiple" : "percent", basis: "가상 보고서", note: null }))
    : null;
  const basisDisclosures = basisFixture && url.pathname === "/rest/v1/disclosures" ? [
    { rcept_no: "20260921000001", title: "가상 공시 테스트", kind: "other", filed_on: "2026-09-21" },
  ] : null;
  const basisMaster = basisFixture && url.pathname === "/rest/v1/stocks" ? [{
    code: BASIS_CODE, name: "SK하이닉스", market: "KOSPI", risk_grade: 3, risk_flags: [],
    volatility_annual: 0.2, volatility_percentile: 0.5, risk_as_of: "2026-09-21",
  }] : null;
  const catalog = url.pathname === "/rest/v1/stocks" && url.searchParams.get("select") === "code,name" ? PUBLIC_CATALOG : null;
  const stock = url.pathname === "/rest/v1/stocks" && STOCKS[url.searchParams.get("code")?.replace("eq.", "") ?? ""];
  const strong = chart && url.searchParams.get("select")?.includes("scores:") && chartRows.filter(row => row.horizon === 20).map(({ stock_code, payload }) => ({
    stock_code, name: payload.stock_name, as_of: payload.data_asof, status: payload.inference.status,
    scores: payload.inference.scores, why: payload.inference.features?.[0]?.label_ko ?? null,
  })).concat({ stock_code: "418250", name: "미래에셋비전스팩3호", as_of: "2026-09-21", status: "available",
    scores: { down: 0.1, neutral: 0.2, up: 0.7 }, why: null });
  const codes = url.pathname === "/rest/v1/stocks" && url.searchParams.get("code")?.match(/^in\.\((.*)\)$/)?.[1].split(",");
  const master = codes && codes.map(code => ({ code, market: "KOSPI", risk_grade: 3, risk_flags: [], ...STOCKS[code] }));
  response.end(rest && request.method === "GET" ? JSON.stringify(priceEvents ?? basisChart ?? basisSignals ?? basisSupply ?? basisFinancial ?? basisMetrics ?? basisDisclosures ?? basisMaster ?? catalog ?? sentiment ?? basisNewsDays ?? basisNewsTrack ?? (stock ? [stock] : strong || master || (chart ? chartRows : []))) : "{}");
}).listen(Number(process.env.SUPABASE_STUB_PORT ?? "54321"), "127.0.0.1");
