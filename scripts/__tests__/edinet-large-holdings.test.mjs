import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseLargeHoldingXbrl } = await import("../../lib/edinet.ts");

// The FSA's own 2026 EDINET taxonomy sample of a 大量保有報告書 (jplvh010000),
// from https://www.fsa.go.jp/search/20251111/1h-1_Sample.zip — the instance as published.
const SAMPLE = readFileSync("scripts/__tests__/fixtures/edinet-jplvh010000-fsa-sample-2026.xbrl", "utf8");

test("large holdings: the FSA sample reads as filed — total, each joint holder, purpose", () => {
  const d = parseLargeHoldingXbrl(SAMPLE);
  assert.equal(d.ratio_pct, 5.13, "0.0513 → 5.13%");
  assert.equal(d.shares_held, 1180000);
  assert.equal(d.shares_outstanding, 23000000);
  assert.equal(d.ratio_last_report_pct, null, "an initial report has no previous ratio");
  assert.equal(d.change_pt, null);
  assert.equal(d.base_date, "2026-08-07");
  assert.equal(d.filing_requirement_date, "2026-08-07");
  assert.equal(d.reason, null, "the form's lone dash means not applicable");
  assert.equal(d.issuer_code, "8888");
  assert.deepEqual(
    d.holders.map((h) => [h.name, h.ratio_pct, h.shares_held, h.purpose]),
    [
      ["株式会社Ｊ産業", 4.26, 980000, "政策投資"],
      ["株式会社Ｋ製作所", 0.87, 200000, "政策投資"],
    ],
  );
  assert.equal(d.holders[0].important_proposal, "該当事項はありません。");
});

test("large holdings: a change report gives the previous ratio and the move in points", () => {
  // The same instance with the total's previous-report ratio filled in (as a 変更報告書 files it).
  const change = SAMPLE.replace(
    /(<jplvh_cor:HoldingRatioOfShareCertificatesEtcPerLastReport contextRef="FilingDateInstant")[^>]*\/>/,
    '$1 unitRef="pure" decimals="4">0.0412</jplvh_cor:HoldingRatioOfShareCertificatesEtcPerLastReport>',
  );
  assert.notEqual(change, SAMPLE, "the fixture has the element to fill");
  const d = parseLargeHoldingXbrl(change);
  assert.equal(d.ratio_last_report_pct, 4.12);
  assert.equal(d.change_pt, 1.01);
});

test("large holdings: nothing is inferred from a document without the elements", () => {
  const d = parseLargeHoldingXbrl("<xbrli:xbrl></xbrli:xbrl>");
  assert.equal(d.ratio_pct, null);
  assert.deepEqual(d.holders, []);
});

test("large holdings: the kind comes from the EDINET code and description (350 covers change reports, 360 is a correction)", async () => {
  const { largeHoldingKind } = await import("../../lib/edinet.ts");
  // EDINET API 仕様書 v2 (2025-10) 4-1: 350 大量保有報告書, 360 訂正大量保有報告書.
  assert.equal(largeHoldingKind("350", "大量保有報告書"), "initial");
  assert.equal(largeHoldingKind("350", "変更報告書"), "change");
  assert.equal(largeHoldingKind("350", "変更報告書（特例対象株券等）"), "change");
  assert.equal(largeHoldingKind("360", "訂正報告書（大量保有報告書・変更報告書）"), "correction");
});

test("large holdings: a report with one holder has no 総括表 — the ratio is read from that holder", () => {
  // The FSA sample cut to one holder: holder 2's facts and the total's ratio / shares removed (a single filer's form).
  const drop = (xml, re) => xml.replace(re, "");
  let one = drop(SAMPLE, /<jplvh_cor:\w+ [^>]*contextRef="[^"]*FilerLargeVolumeHolder2Member"[^>]*?(?:\/>|>[\s\S]*?<\/jplvh_cor:\w+>)/g);
  one = drop(one, /<jplvh_cor:(HoldingRatioOfShareCertificatesEtc|TotalNumberOfStocksEtcHeld) [^>]*contextRef="FilingDateInstant"[^>]*?(?:\/>|>[\s\S]*?<\/jplvh_cor:\1>)/g);
  const d = parseLargeHoldingXbrl(one);
  assert.equal(d.holders.length, 1);
  assert.equal(d.ratio_pct, 4.26);
  assert.equal(d.shares_held, 980000);
  assert.equal(d.issuer_code, "8888", "the cover page still comes from the total");
  // With two holders and no total: the holders' sum, marked computed (was null: #96).
  const two = drop(SAMPLE, /<jplvh_cor:HoldingRatioOfShareCertificatesEtc [^>]*contextRef="FilingDateInstant"[^>]*?(?:\/>|>[\s\S]*?<\/jplvh_cor:HoldingRatioOfShareCertificatesEtc>)/g);
  assert.equal(parseLargeHoldingXbrl(two).ratio_pct, 5.13);
  assert.equal(parseLargeHoldingXbrl(two).total_computed, true);
});

test("large holdings: a list still being filed into is refetched every 10 minutes, an older one weekly", async () => {
  const { listRevalidateSeconds } = await import("../../lib/edinet.ts");
  const now = new Date("2026-12-02T06:00:00Z"); // 15:00 JST
  assert.equal(listRevalidateSeconds("2026-12-02", now), 600, "today");
  assert.equal(listRevalidateSeconds("2026-11-30", now), 600, "two days ago");
  assert.equal(listRevalidateSeconds("2026-11-27", now), 7 * 24 * 3600);
  // 23:30 UTC on 12/01 is already 12/02 in JST.
  assert.equal(listRevalidateSeconds("2026-12-02", new Date("2026-12-01T23:30:00Z")), 600);
});

test("large holdings: 共同保有者 are read with the 提出者 (filer first), each with its role", () => {
  // The FSA sample's holder 2 recast as a 共同保有者 context, as a report with a filer and a joint holder is filed.
  const xml = SAMPLE.split("FilerLargeVolumeHolder2Member").join("JointHolder1Member");
  const d = parseLargeHoldingXbrl(xml);
  assert.deepEqual(d.holders.map((h) => [h.name, h.role, h.ratio_pct]), [
    ["株式会社Ｊ産業", "filer", 4.26],
    ["株式会社Ｋ製作所", "joint_holder", 0.87],
  ]);
  assert.equal(d.ratio_pct, 5.13, "the total stays the 総括表's");
});

test("lists: EDINET's error answers (HTTP 503, or HTTP 200 carrying metadata.status 429) are retried (never cached: every fetch is no-store, so the key-bearing URL stays out of Next's cache), then an error — never an empty day", async () => {
  const { getDocumentsForDate } = await import("../../lib/edinet.ts");
  const keep = { fetch: globalThis.fetch, key: process.env.EDINET_API_KEY };
  process.env.EDINET_API_KEY = "test-key";
  const seen = [];
  try {
    globalThis.fetch = async (_u, init) => { seen.push(init?.cache ?? "cached"); return new Response("busy", { status: 503 }); };
    await assert.rejects(() => getDocumentsForDate("2026-06-20"), /unavailable/);
    assert.deepEqual(seen, ["no-store", "no-store", "no-store"], "three tries, none through Next's fetch cache");
    // EDINET's own rate limit: HTTP 200, metadata.status 429, no results (API spec v2, 3-3).
    let n = 0;
    globalThis.fetch = async () => (n++ === 0
      ? Response.json({ metadata: { status: "429", message: "Too Many Requests" } })
      : Response.json({ metadata: { status: "200" }, results: [{ docID: "S1", docTypeCode: "120", secCode: "72030", withdrawalStatus: "0" }] }));
    const docs = await getDocumentsForDate("2026-06-21");
    assert.equal(docs.length, 1, "the 429 is not taken for an empty day; the retry's list is used");
    globalThis.fetch = async () => Response.json({ metadata: { status: "200" }, results: [] });
    assert.deepEqual(await getDocumentsForDate("2026-06-22"), [], "a holiday is a 200 with status 200 and no results");
  } finally {
    globalThis.fetch = keep.fetch;
    if (keep.key === undefined) delete process.env.EDINET_API_KEY; else process.env.EDINET_API_KEY = keep.key;
  }
});
