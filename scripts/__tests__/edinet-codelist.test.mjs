import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseCodeList, nameEn } = await import("../../lib/edinet-codelist.ts");

// Four rows cut from EDINET's EdinetcodeDlInfo.csv (2026-12-02), in its own encoding (Shift_JIS).
const LIST = parseCodeList(new TextDecoder("shift_jis").decode(readFileSync("scripts/__tests__/fixtures/edinet-codelist-sample.csv")));

test("names: the English name comes from EDINET's code list, by code or by the exact Japanese name", () => {
  assert.equal(nameEn(LIST, "日本ケミコン株式会社", "E01926"), "NIPPON CHEMI-CON CORPORATION");
  assert.equal(nameEn(LIST, "みずほ証券株式会社"), "Mizuho Securities Co., Ltd.");
  assert.equal(nameEn(LIST, "伊藤忠商事株式会社"), "ITOCHU Corporation");
});

test("names: a name filed in Latin letters is normalized, never translated; otherwise null", () => {
  assert.equal(nameEn(LIST, "ＮＩＰＰＯＮ　ＡＣＴＩＶＥ　ＶＡＬＵＥ　ＦＵＮＤ　ＰＬＣ"), "NIPPON ACTIVE VALUE FUND PLC");
  assert.equal(nameEn(LIST, "Ｏａｓｉｓ　Ｍａｎａｇｅｍｅｎｔ　Ｃｏｍｐａｎｙ　Ｌｔｄ．"), "Oasis Management Company Ltd.");
  assert.equal(
    nameEn(LIST, "エフィッシモ　キャピタル　マネージメント　ピーティーイー　エルティーディー（Ｅｆｆｉｓｓｉｍｏ　Ｃａｐｉｔａｌ　Ｍａｎａｇｅｍｅｎｔ　Ｐｔｅ　Ｌｔｄ）"),
    "Effissimo Capital Management Pte Ltd",
  );
  // In the list without an English name (a foreign filer), and an individual: null, not a guess.
  assert.equal(nameEn(LIST, "キャピタル・リサーチ・アンド・マネージメント・カンパニー", "E06267"), null);
  assert.equal(nameEn(LIST, "吉川　元宏"), null);
  assert.equal(nameEn(null, "株式会社ＥＰＡＲＫ"), null);
});

test("names: holder_name_en falls back to 提出者 1 as the report spells it (ダルトン → Dalton Investments)", async () => {
  const { firstFilerEn } = await import("../../lib/edinet-signals-day.ts");
  const h = { holders: [
    { name: "Ｄａｌｔｏｎ　Ｉｎｖｅｓｔｍｅｎｔｓ，　Ｉｎｃ．", role: "filer" },
    { name: "伊藤忠商事株式会社", role: "joint_holder" },
  ] };
  assert.equal(firstFilerEn(LIST, h), "Dalton Investments, Inc.");
  assert.equal(firstFilerEn(LIST, { holders: [] }), null);
});
