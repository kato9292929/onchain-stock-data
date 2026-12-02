import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { classifyFilings, DOC_TYPE_NAMES } = await import("../../lib/edinet-filings.ts");
const { reshape } = await import("../../lib/edinet.ts");
const { parseCodeList } = await import("../../lib/edinet-codelist.ts");
const LIST = parseCodeList(new TextDecoder("shift_jis").decode(readFileSync("scripts/__tests__/fixtures/edinet-codelist-sample.csv")));

// Rows in the shape of EDINET's documents.json (API spec v2, 3-1-2-2).
const raw = (o) => ({ docID: "S1", edinetCode: "E01926", secCode: "69970", filerName: "日本ケミコン株式会社", docTypeCode: "120", docDescription: "有価証券報告書－第1期", submitDateTime: "2026-12-01 15:00", withdrawalStatus: "0", csvFlag: "1", xbrlFlag: "1", pdfFlag: "1", parentDocID: null, ...o });

test("filings: the code table is the API spec's (対質問回答報告書 is 310; 300 is 訂正意見表明報告書)", () => {
  assert.equal(DOC_TYPE_NAMES["310"], "対質問回答報告書");
  assert.equal(DOC_TYPE_NAMES["300"], "訂正意見表明報告書");
  assert.equal(DOC_TYPE_NAMES["220"], "自己株券買付状況報告書");
  assert.equal(DOC_TYPE_NAMES["180"], "臨時報告書");
});

test("filings: a day by kind — withdrawn and duplicates left out, issuer on a 大量保有報告書, detail_url only where live", () => {
  const docs = [
    raw({}),
    raw({ docID: "S2", docTypeCode: "180", docDescription: "臨時報告書", submitDateTime: "2026-12-01 16:00" }),
    raw({ docID: "S3", edinetCode: "E03759", secCode: null, filerName: "みずほ証券株式会社", docTypeCode: "350", docDescription: "変更報告書", issuerEdinetCode: "E01926", csvFlag: "0" }),
    raw({ docID: "S4", docTypeCode: "220", withdrawalStatus: "1" }),
    raw({ docID: "S1" }),
  ].map(reshape);
  const day = classifyFilings("2026-12-01", docs, LIST);
  assert.equal(day.total, 3);
  assert.equal(day.filings[0].doc_id, "S2", "newest first");
  const byId = Object.fromEntries(day.filings.map((f) => [f.doc_id, f]));
  assert.equal(byId.S1.code, "6997");
  assert.equal(byId.S1.company_name_en, "NIPPON CHEMI-CON CORPORATION");
  assert.equal(byId.S1.doc_type_name, "有価証券報告書");
  assert.equal(byId.S1.group, "annual_semiannual");
  assert.equal(byId.S1.csv_flag, true);
  assert.equal(byId.S1.detail_url, null, "financials is not live yet");
  assert.deepEqual(byId.S3.subject_company, { edinet_code: "E01926", code: "6997", name: "日本ケミコン株式会社", name_en: "NIPPON CHEMI-CON CORPORATION" });
  assert.equal(byId.S3.detail_url, "/api/edinet/signals?date=2026-12-01");
  assert.equal(day.by_group.find((g) => g.group === "extraordinary").count, 1);
  assert.deepEqual(day.by_type.map((t) => t.doc_type_code), ["120", "180", "350"]);
});
