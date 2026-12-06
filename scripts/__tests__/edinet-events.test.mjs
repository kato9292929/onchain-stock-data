import { test } from "node:test";
import assert from "node:assert/strict";

test("events: one line per event, newest first, details URL, source; older than 365 days dropped", async () => {
  const { eventsText } = await import("../../lib/edinet-events.ts");
  const t = eventsText(
    {
      company: { code: "8308", name_en: "Resona Holdings, Inc.", name_ja: "りそな" },
      tender_offers: [],
      buybacks: [{ resolved_on: "2026-07-31", period: { start: "2026-08-03", end: "2027-01-31" }, cap: { shares: "30000000", jpy: null }, cumulative: { as_of: "2026-11-30", shares: "18893500", jpy: null }, progress_pct: { shares: "62.97", jpy: null } }],
      extraordinary: [
        { filed: "2026-02-27", type: "Extraordinary report", reasons: [{ reason: "Change to representative directors" }] },
        { filed: "2025-11-01", type: "Extraordinary report", reasons: [{ reason: "Old" }] },
      ],
      holdings: [],
      holdings_older: [{ filed: "2026-03-01", kind: "change", holder: { name_en: "X Co.", name_ja: "X" }, doc_id: "S100AAAA" }],
    },
    new Date("2026-12-06T00:00:00Z"),
  );
  const lines = t.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^- 2026-11-30 Share buyback resolved 2026-07-31: up to 30,000,000 shares.*Details \(0\.005 USDC\): https:\/\/osd\.x402jp\.com\/api\/edinet\/company\/8308$/);
  assert.match(lines[1], /^- 2026-03-01 Large shareholding change report: X Co\. \(not read here; the filing: .*S100AAAA\.pdf\)\.$/);
  assert.match(lines[2], /Change to representative directors/);
  assert.match(t, /PDL1\.0/);
  assert.doesNotMatch(t, /Machine-translated/);
});

test("search: by code, English word first, Japanese name", async () => {
  const { searchCompanies } = await import("../../lib/edinet-search.ts");
  const e = (code, name, name_en, yomi) => ({ code, name, name_en, yomi });
  const names = { entries: new Map([
    ["E1", e("5310", "東洋炭素株式会社", "TOYO TANSO CO.,LTD.", "トウヨウタンソ")],
    ["E2", e("7203", "トヨタ自動車株式会社", "TOYOTA MOTOR CORPORATION", "トヨタジドウシャ")],
    ["E3", e(null, "野村證券株式会社", null, "ノムラショウケン")],
  ]) };
  assert.deepEqual(searchCompanies(names, "Toyota").map((r) => r.code), ["7203", "5310"]);
  assert.deepEqual(searchCompanies(names, "7203").map((r) => r.code), ["7203"]);
  assert.deepEqual(searchCompanies(names, "トヨタ").map((r) => r.code), ["7203"]);
  assert.deepEqual(searchCompanies(names, "野村"), []);
});

test("ip limit: per minute, then a new window", async () => {
  const { allow } = await import("../../lib/ip-limit.ts");
  assert.equal(allow("1.2.3.4", 2, 0), true);
  assert.equal(allow("1.2.3.4", 2, 10), true);
  assert.equal(allow("1.2.3.4", 2, 20), false);
  assert.equal(allow("1.2.3.4", 2, 60_001), true);
});
