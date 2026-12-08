import { test } from "node:test";
import assert from "node:assert/strict";

const { EDINET_DESCRIPTIONS, EDINET_DISCOVERY, EDINET_TAGS, SERVICE_NAME, DESCRIPTION_MAX } = await import("../../lib/edinet-discovery.ts");
const { validateDiscoveryExtension, sanitizeTags, isValidServiceName, isValidRouteTemplate } = await import("@x402/extensions/bazaar");
const { consonants, searchCompanies } = await import("../../lib/edinet-search.ts");
const { marketEn } = await import("../../lib/edinet-market.ts");

test("EDINET descriptions: English only, within CDP's 500 characters, first sentence names the lookup key", () => {
  for (const [k, d] of Object.entries(EDINET_DESCRIPTIONS)) {
    assert.ok(d.length <= DESCRIPTION_MAX, `${k}: ${d.length}`);
    assert.doesNotMatch(d, /[぀-ヿ一-鿿]/, `${k} has Japanese`);
    assert.doesNotMatch(d, /\b(best|most complete|leading|you should|always use)\b/i, k);
    const first = d.split(/(?<=\.)\s/)[0] + d.split(/(?<=\.)\s/)[1];
    assert.match(first, /securities code|date=YYYY-MM-DD/, k);
  }
  assert.match(EDINET_DESCRIPTIONS.company, /tender offers.*large shareholding reports.*share buybacks.*extraordinary reports.*5-year financial statements.*not for J-REITs/s);
});

test("Bazaar declarations: valid for every EDINET endpoint; service name and tags survive the catalog's rules", () => {
  for (const [k, make] of Object.entries(EDINET_DISCOVERY)) {
    const ext = make();
    assert.ok(ext.bazaar, k);
    const sent = ext.bazaar;
    assert.equal(sent.info.input.method, "GET");
    const v = validateDiscoveryExtension(sent);
    assert.equal(v.valid, true, `${k}: ${JSON.stringify(v.errors)}`);
  }
  assert.equal(EDINET_DISCOVERY.company().bazaar.routeTemplate, "/api/edinet/company/:code");
  assert.equal(isValidRouteTemplate(EDINET_DISCOVERY.company().bazaar.routeTemplate), true);
  assert.deepEqual(EDINET_DISCOVERY.company().bazaar.info.input.pathParams, { code: "7203" });
  assert.equal(EDINET_DISCOVERY.signals().bazaar.routeTemplate, undefined);
  assert.deepEqual(EDINET_DISCOVERY.signals().bazaar.info.input.queryParams, { date: "2026-12-04" });
  assert.equal(isValidServiceName(SERVICE_NAME), true);
  assert.deepEqual(sanitizeTags([...EDINET_TAGS]), [...EDINET_TAGS]);
});

test("company search: an English query finds a company EDINET lists without an English name, by its reading", () => {
  assert.equal(consonants("softbank"), consonants("sofutobanku"));
  const entries = new Map([
    ["E04426", { name: "ソフトバンクグループ株式会社", name_en: "SoftBank Group Corp.", code: "9984", yomi: "ソフトバンクグループカブシキガイシャ" }],
    ["E04800", { name: "ソフトバンク株式会社", name_en: null, code: "9434", yomi: "ソフトバンクカブシキガイシャ" }],
    ["E05000", { name: "ユナイトアンドグロウ株式会社", name_en: null, code: "4486", yomi: "ユナイトアンドグロウカブシキガイシャ" }],
    ["E02367", { name: "任天堂株式会社", name_en: "Nintendo Co., Ltd.", code: "7974", yomi: "ニンテンドウカブシキガイシャ" }],
  ]);
  const list = { byCode: new Map(), byName: new Map(), entries };
  const codes = (q) => searchCompanies(list, q).map((r) => r.code);
  assert.deepEqual(codes("softbank"), ["9984", "9434"]);
  assert.deepEqual(codes("ソフトバンク").sort(), ["9434", "9984"]);
  assert.deepEqual(codes("nintendo"), ["7974"]);
  assert.equal(searchCompanies(list, "softbank")[1].by_reading, true);
});

test("market segment in English", () => {
  assert.equal(marketEn("プライム（内国株式）"), "Prime");
  assert.equal(marketEn("スタンダード（内国株式）"), "Standard");
  assert.equal(marketEn("グロース（内国株式）"), "Growth");
  assert.equal(marketEn("REIT・ベンチャーファンド・カントリーファンド・インフラファンド"), "REIT");
  assert.equal(marketEn(null), null);
});
