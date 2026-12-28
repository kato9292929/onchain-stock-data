import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// /docs/edinet's examples and field tables (lib/edinet-doc-pages.ts) against what the code returns: a renamed or
// removed field fails here. Where a builder is pure, its real output on a fixture is compared; elsewhere the route's
// own source must still name every documented field.
const { ENDPOINTS, ERRORS, PAYMENT_ROWS } = await import("../../lib/edinet-doc-pages.ts");
const { EDINET_DESCRIPTIONS } = await import("../../lib/edinet-discovery.ts");
const { normalizedBody } = await import("../../lib/edinet-financials-body.ts");
const { classifyFilings } = await import("../../lib/edinet-filings.ts");
const { reshape } = await import("../../lib/edinet.ts");
const { parseCodeList } = await import("../../lib/edinet-codelist.ts");
const { classifyDay, signalOut } = await import("../../lib/edinet-signals-day.ts");

const ep = (k) => ENDPOINTS.find((e) => e.key === k);
const src = (p) => readFileSync(p, "utf8");
const keys = (o) => Object.keys(o).sort();
const ELIDED = "…";

/** The values at a dotted path ([] = every array item); strings "…" stand for cut items and are skipped. */
function at(obj, path) {
  let cur = [obj];
  for (const raw of path.split(".")) {
    const arr = raw.endsWith("[]");
    const k = arr ? raw.slice(0, -2) : raw;
    cur = cur.filter((x) => x && typeof x === "object" && !Array.isArray(x)).flatMap((x) => (k in x ? [x[k]] : []));
    if (arr) cur = cur.flatMap((x) => (Array.isArray(x) ? x.filter((y) => y !== ELIDED) : []));
  }
  return cur;
}

test("doc pages: five endpoints, each described with the 402's own sentence", () => {
  assert.deepEqual(ENDPOINTS.map((e) => e.key).sort(), Object.keys(EDINET_DESCRIPTIONS).sort());
  for (const e of ENDPOINTS) assert.equal(e.description, EDINET_DESCRIPTIONS[e.key]);
  assert.equal(PAYMENT_ROWS().filter((r) => r.jpyc).map((r) => r.key).join(), "company,financials,text,large_holdings,signals,filings", "JPYC on every paid EDINET route (2026-12-10)");
});

test("doc pages: every field in a table is in its example", () => {
  for (const e of ENDPOINTS) {
    for (const f of e.fields) assert.ok(at(e.example, f.name).length > 0, `${e.key}: ${f.name} is not in the example`);
  }
});

test("doc pages: every curl line asks for the documented path", () => {
  for (const e of ENDPOINTS) {
    const p = e.path.replace("{code}", "7203");
    if (e.key === "text") { assert.ok(e.curl.includes("/api/edinet/text/7203?section="), e.curl); continue; }
    assert.ok(e.curl.startsWith("curl -i ") && e.curl.includes(`/${p.replace(/^\//, "")}`), e.curl);
  }
});

test("doc pages: errors table — every row says whether it is charged, none is", () => {
  assert.deepEqual(ERRORS.map((r) => r.status), ["400", "402", "404", "429", "500", "502", "503"]);
  for (const r of ERRORS) assert.match(r.charged, /^No/);
});

// Toyota's FY2026/3 report as read in production (2026-12-05).
const TOYOTA = JSON.parse(readFileSync("scripts/__tests__/fixtures/edinet-financials-7203-placed.json", "utf8"));
const finBody = () =>
  normalizedBody({
    code: "7203",
    company: { code: "7203", name_en: "TOYOTA MOTOR CORPORATION", name_ja: "トヨタ自動車株式会社" },
    report: { type: "Annual securities report", type_ja: "有価証券報告書", submitted: "2026-06-18", fiscal_year_end: "2026-03-31", accounting_standard: "IFRS" },
    sourceBase: {},
    series: TOYOTA,
  });

test("doc pages: financials example is the code's body on Toyota's report (keys and values)", () => {
  const real = { text: "", ...finBody() };
  const ex = ep("financials").example;
  assert.deepEqual(keys(ex), keys(real), "top-level fields");
  assert.deepEqual(ex.periods, real.periods);
  assert.deepEqual(ex.figures.revenue, real.figures.revenue);
  assert.deepEqual(ex.ratios.roe, real.ratios.roe);
  assert.deepEqual(ex.ratios.roa, real.ratios.roa);
  assert.equal(ex.figures.ordinary_income, real.figures.ordinary_income);
  assert.equal(ex.figures.net_income_parent.values["FY2026/3"], real.figures.net_income_parent.values["FY2026/3"]);
  assert.equal(ex.figures.net_income_parent.label, real.figures.net_income_parent.label);
  for (const k of ["pipeline", "mapping", "as_filed"]) assert.ok(k in real.source, k);
  // The table's key lists name every key the body has.
  const figs = ep("financials").fields.find((f) => f.name === "figures").description;
  for (const k of Object.keys(real.figures)) assert.match(figs, new RegExp(`\\b${k}\\b`), `figures.${k} not documented`);
  const rats = ep("financials").fields.find((f) => f.name === "ratios").description;
  for (const k of Object.keys(real.ratios)) assert.match(rats, new RegExp(`\\b${k}\\b`), `ratios.${k} not documented`);
  // company carries the same financials body without text.
  const cf = ep("company").example.financials;
  for (const k of keys(cf)) assert.ok(k in real && k !== "company" && k !== "text", `company.financials.${k}`);
});

test("doc pages: company example's parts are named as the digest names them", () => {
  const digest = src("lib/edinet-company-digest.ts");
  const ret = digest.slice(digest.lastIndexOf("return {"));
  const top = [...ret.matchAll(/^\s{4}([a-z_]+)[:,]/gm)].map((m) => m[1]);
  assert.deepEqual(keys(ep("company").example), [...new Set(top)].filter((k) => k !== "provider" && k !== "attribution" && k !== "terms" && k !== "edited" && k !== "processed_by" && k !== "pipeline").sort());
  const files = {
    buybacks: src("lib/edinet-buyback.ts"),
    tender_offers: src("lib/edinet-tob.ts"),
    large_shareholders: src("lib/edinet-holders.ts"),
    extraordinary: src("lib/edinet-esr.ts"),
  };
  const walk = (o, f) => {
    if (Array.isArray(o)) return o.forEach((x) => walk(x, f));
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) { f(k); walk(v, f); }
  };
  for (const [part, code] of Object.entries(files)) {
    walk(ep("company").example[part], (k) => {
      if (k === "source" || /^FY|^\d{4}-\d{2}$/.test(k)) return;
      assert.ok(new RegExp(`\\b${k}\\b`).test(code) || /\b(code|name_en|name_ja|filed|outcome)\b/.test(k), `company.${part}: ${k} is not in its builder`);
    });
  }
});

const LIST = parseCodeList(new TextDecoder("shift_jis").decode(readFileSync("scripts/__tests__/fixtures/edinet-codelist-sample.csv")));
const raw = (o) => ({ docID: "S1", edinetCode: "E01926", secCode: "69970", filerName: "日本ケミコン株式会社", docTypeCode: "350", docDescription: "変更報告書", submitDateTime: "2026-12-01 15:00", withdrawalStatus: "0", csvFlag: "1", xbrlFlag: "1", pdfFlag: "1", parentDocID: null, issuerEdinetCode: "E01926", ...o });

test("doc pages: filings example has exactly the fields the code gives a filing", () => {
  const day = classifyFilings("2026-12-01", [raw({})].map(reshape), LIST);
  const real = day.filings[0];
  const ex = ep("filings").example.filings[0];
  assert.deepEqual(keys(ex), keys(real));
  assert.deepEqual(keys(ex.subject_company), keys(real.subject_company));
  assert.deepEqual(keys(ep("filings").example.by_group[0]), keys(day.by_group[0]));
  assert.deepEqual(keys(ep("filings").example.by_type[0]), keys(day.by_type[0]));
  const route = src("app/api/edinet/filings/route.ts");
  for (const k of [...Object.keys(ep("filings").example), ...ep("filings").also_returned]) assert.match(route, new RegExp(`\\b${k}\\b`), k);
});

const SAMPLE = readFileSync("scripts/__tests__/fixtures/edinet-jplvh010000-fsa-sample-2026.xbrl", "utf8");
const doc = (id, o = {}) => ({ doc_id: id, edinet_code: "E99999", issuer_edinet_code: "E88888", withdrawn: false, sec_code: null, filer_name: "Holder", doc_description: "大量保有報告書", doc_type_code: "350", submit_datetime: "2026-11-27 15:00", period_start: null, period_end: null, ...o });

test("doc pages: signals example has the fields the code gives a signal and a left-out report", async () => {
  const day = await classifyDay("2026-11-27", [doc("S1")], async () => SAMPLE);
  const real = signalOut(day.filings[0], LIST);
  const ex = ep("signals").example.signals[0];
  assert.deepEqual(keys(ex).filter((k) => k !== "pdf_api_url" && k !== "parent_doc_id" && k !== "token_mint"), keys(real).filter((k) => k !== "pdf_api_url" && k !== "parent_doc_id" && k !== "token_mint"));
  assert.deepEqual(keys(ex.holders[0]), keys(real.holders[0]));
  const route = src("app/api/edinet/signals/route.ts");
  for (const k of [...Object.keys(ep("signals").example), ...ep("signals").also_returned]) assert.match(route, new RegExp(`\\b${k}\\b`), k);
  for (const k of Object.keys(ep("signals").example.left_out[0])) assert.match(route, new RegExp(`\\b${k}:`), `left_out.${k}`);
});

test("doc pages: large holdings example is named as the route and the report reader name it", () => {
  const route = src("app/api/edinet/[code]/route.ts");
  const ex = ep("large_holdings").example;
  for (const k of [...Object.keys(ex), ...ep("large_holdings").also_returned]) assert.match(route, new RegExp(`\\b${k}\\b`), k);
  for (const k of Object.keys(ex.latest)) assert.match(route, new RegExp(`\\b${k}:`), `latest.${k}`);
  const lib = src("lib/edinet.ts");
  const iface = (name) => lib.slice(lib.indexOf(`export interface ${name}`), lib.indexOf("}", lib.indexOf(`export interface ${name}`)));
  const filing = iface("LargeHoldingFiling");
  for (const k of Object.keys(ex.filings[0])) assert.ok(new RegExp(`\\b${k}\\??:`).test(filing) || k === "holder_name_en", `filings[].${k}`);
  const detail = iface("LargeHoldingDetail");
  for (const k of Object.keys(ex.filings[0].holding)) assert.match(detail, new RegExp(`\\b${k}\\??:`), `holding.${k}`);
});

test("doc pages: the decoded 402 shown is the company route's price, asset and network", async () => {
  const { DECODED_402 } = await import("../../lib/edinet-doc-pages.ts");
  const x = await import("../../lib/x402.ts");
  const [sol, pol] = DECODED_402.accepts;
  assert.equal(sol.amount, x.EDINET_PRICE_UNITS.company);
  assert.equal(sol.asset, x.ASSET_SOLANA_USDC);
  assert.equal(sol.network, x.SOLANA_NETWORK);
  assert.equal(pol.amount, x.jpycAtomic(x.EDINET_PRICE_JPYC.company));
  assert.equal(pol.asset, x.ASSET_POLYGON_JPYC);
  assert.equal(pol.payTo, x.PAY_TO_POLYGON_JPYC);
  assert.equal(pol.network, x.POLYGON_NETWORK);
  assert.deepEqual(pol.extra, { ...x.JPYC_EIP712_EXTRA });
});

test("doc pages: the one-line summary is a whole first sentence (not cut at e.g.)", async () => {
  const { firstSentence } = await import("../../lib/edinet-doc-pages.ts");
  for (const e of ENDPOINTS) {
    const s = firstSentence(e.description);
    assert.ok(s.endsWith(".") && !s.endsWith("e.g.") && s.length > 60, s);
  }
});
