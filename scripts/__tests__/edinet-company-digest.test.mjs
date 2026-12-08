import { test } from "node:test";
import assert from "node:assert/strict";

const { secCodeFor } = await import("../../lib/edinet.ts");
const { digestCompany, isCodeError } = await import("../../lib/edinet-company-digest.ts");

test("secCodeFor: EDINET's 5-character code, for numeric and lettered TSE codes (215A → 215A0)", () => {
  assert.equal(secCodeFor("7203"), "72030");
  assert.equal(secCodeFor("215A"), "215A0");
  assert.equal(secCodeFor("130a"), "130A0");
});

// 株式会社タイミー (215A) as EDINET's code list has it on 2026-12-08: no English name.
const names = {
  byCode: new Map(),
  byName: new Map(),
  entries: new Map([["E39760", { name: "株式会社タイミー", name_en: null, code: "215A", yomi: "カブシキガイシャタイミー", annual: false, listed: true }]]),
};

test("digestCompany: a company with only large shareholding reports is named from the code list, in Japanese with romaji", async () => {
  const c = await digestCompany("215A", undefined, names);
  assert.equal(c.code, "215A");
  assert.equal(c.name_en, null);
  assert.equal(c.name_ja, "株式会社タイミー");
  assert.ok(c.name_romaji);
  assert.ok(!("edinet_code" in c));
});

test("digestCompany: a code the list does not have keeps the code, and never throws", async () => {
  assert.deepEqual(await digestCompany("999Z", undefined, names), { code: "999Z", name_en: null, name_ja: null });
  assert.deepEqual(await digestCompany("999Z", undefined, null), { code: "999Z", name_en: null, name_ja: null });
  const given = { code: "7203", name_en: "TOYOTA MOTOR CORPORATION", name_ja: "トヨタ自動車株式会社" };
  assert.equal(await digestCompany("7203", given, names), given);
});

test("isCodeError: a fault in this code is not reported as EDINET being unavailable", () => {
  assert.equal(isCodeError(new TypeError("Cannot read properties of undefined (reading 'name_en')")), true);
  assert.equal(isCodeError(new TypeError("fetch failed")), false);
  assert.equal(isCodeError(new Error("EDINET API 503")), false);
});
