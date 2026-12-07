import { test } from "node:test";
import assert from "node:assert/strict";
import { largeHoldingListOf } from "../../lib/edinet.ts";

test("the free large-holding list carries filer, date and kind of report only", () => {
  const out = largeHoldingListOf({
    sec_code: "7203",
    issuer_edinet_code: "E02144",
    issuer_name: "トヨタ自動車株式会社",
    filings: [
      {
        doc_id: "S100AAAA",
        kind: "change",
        special_exemption: false,
        doc_type_code: "350",
        holder_name: "Holder A",
        holder_edinet_code: "E00001",
        submit_datetime: "2026-12-01 15:00",
        doc_description: "変更報告書",
        pdf_api_url: "https://example.invalid",
        holding: { ratio_pct: 7.1, purpose: "純投資" },
      },
    ],
  });
  assert.deepEqual(out, {
    issuer_name: "トヨタ自動車株式会社",
    count: 1,
    filings: [{ filer: "Holder A", filed: "2026-12-01 15:00", kind: "change", document: "変更報告書" }],
  });
  assert.doesNotMatch(JSON.stringify(out), /ratio|purpose|7\.1|S100AAAA/);
});
