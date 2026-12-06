import { test } from "node:test";
import assert from "node:assert/strict";

const { readingRomaji, romaji, statedEnglishName } = await import("../../lib/edinet-names.ts");

test("names: the code list reading in Hepburn romaji, legal forms as words", () => {
  assert.equal(readingRomaji("カブシキガイシャシティインデックスフィフス"), "Kabushiki Kaisha Shitiindekkusufifusu");
  assert.equal(readingRomaji("タイガートウシジギョウユウゲンセキニンクミアイ"), "Taiga Toshi Jigyo Yugen Sekinin Kumiai");
  assert.equal(readingRomaji("サンケイリアルエステートトウシホウジン"), "Sankeiriaruesuteto Toshi Hojin");
  assert.equal(romaji("ニッポンケミコン"), "nippponkemikon".replace("ppp", "pp"));
  assert.equal(romaji("シャチョウ"), "shachou");
  assert.equal(romaji("キンユウ"), "kin'yuu");
});

test("names: the English name a filing states", () => {
  assert.equal(statedEnglishName([{ elementId: "jpcrp_cor:CompanyNameInEnglishCoverPage", value: "TOYOTA MOTOR CORPORATION" }]), "TOYOTA MOTOR CORPORATION");
  assert.equal(
    statedEnglishName([{ elementId: "jpsps_cor:X", value: "本投資法人の名称は、サンケイリアルエステート投資法人と称し、英文ではSANKEI REAL ESTATE Inc.と表示します。" }]),
    "SANKEI REAL ESTATE Inc.",
  );
  assert.equal(statedEnglishName([{ elementId: "jpcrp_cor:X", value: "なし" }]), null);
});

test("names: long vowels short in a name's romaji", async () => {
  const { readingRomaji } = await import("../../lib/edinet-names.ts");
  assert.equal(readingRomaji("ノムラショウケンカブシキガイシャ"), "Nomurashoken Kabushiki Kaisha");
});
