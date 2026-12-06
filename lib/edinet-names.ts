/**
 * Names in English without translating them (the owner, 2026-12-05):
 *   1. EDINET's code list English name;
 *   2. else the English name the company itself states in its latest 有価証券報告書 (the cover page's 英訳名, or
 *      「英文では … と表示します」 in the text);
 *   3. else the Japanese name stays, with its reading (EDINET's code list ヨミ) in Hepburn romaji beside it.
 * Nothing here uses a model.
 */
import { fetchReportZip, parseCsv, pickReportCsvNames } from "./edinet";
import { findLatestAnnualReport } from "./edinet-annual";
import type { CodeList } from "./edinet-codelist";

const KANA: Record<string, string> = {
  ア: "a", イ: "i", ウ: "u", エ: "e", オ: "o", カ: "ka", キ: "ki", ク: "ku", ケ: "ke", コ: "ko", ガ: "ga", ギ: "gi", グ: "gu", ゲ: "ge", ゴ: "go",
  サ: "sa", シ: "shi", ス: "su", セ: "se", ソ: "so", ザ: "za", ジ: "ji", ズ: "zu", ゼ: "ze", ゾ: "zo", タ: "ta", チ: "chi", ツ: "tsu", テ: "te", ト: "to",
  ダ: "da", ヂ: "ji", ヅ: "zu", デ: "de", ド: "do", ナ: "na", ニ: "ni", ヌ: "nu", ネ: "ne", ノ: "no", ハ: "ha", ヒ: "hi", フ: "fu", ヘ: "he", ホ: "ho",
  バ: "ba", ビ: "bi", ブ: "bu", ベ: "be", ボ: "bo", パ: "pa", ピ: "pi", プ: "pu", ペ: "pe", ポ: "po", マ: "ma", ミ: "mi", ム: "mu", メ: "me", モ: "mo",
  ヤ: "ya", ユ: "yu", ヨ: "yo", ラ: "ra", リ: "ri", ル: "ru", レ: "re", ロ: "ro", ワ: "wa", ヲ: "o", ン: "n", ヴ: "vu",
  ァ: "a", ィ: "i", ゥ: "u", ェ: "e", ォ: "o",
};
const YOON: Record<string, string> = { ャ: "ya", ュ: "yu", ョ: "yo" };
const SMALL_AFTER: Record<string, string> = { ィ: "i", ェ: "e", ァ: "a", ォ: "o", ゥ: "u" };

/** Katakana (a code list ヨミ) in Hepburn romaji, letters only, no word breaks beyond legal forms. Pure. */
export function romaji(kana: string): string {
  const s = kana.normalize("NFKC").replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const next = s[i + 1];
    if (c === "ッ") {
      const r = next ? KANA[next] ?? "" : "";
      out += r.startsWith("ch") ? "t" : r[0] ?? "";
      continue;
    }
    if (c === "ー") continue; // a long vowel: left unmarked
    const base = KANA[c];
    if (base === undefined) {
      out += /[A-Za-z0-9 .&-]/.test(c) ? c : " ";
      continue;
    }
    if (next && YOON[next] && /i$/.test(base) && base !== "i") {
      // キャ kya, シャ sha, チャ cha, ジャ ja
      const stem = /^(sh|ch|j)i$/.test(base) ? base.slice(0, -1) : base.slice(0, -1) + "y";
      out += stem + YOON[next].slice(1);
      i++;
      continue;
    }
    if (next && SMALL_AFTER[next] && base.length >= 2) {
      // ティ ti, フィ fi, ウィ wi, シェ she, ジェ je, ファ fa
      const stem = base === "u" ? "w" : /^(sh|ch|j)i$/.test(base) ? base.slice(0, -1) : base.replace(/[aiueo]$/, "");
      out += stem + SMALL_AFTER[next];
      i++;
      continue;
    }
    if (c === "ン" && next && /^[aiueoy]/.test(KANA[next] ?? "")) {
      out += "n'";
      continue;
    }
    out += base;
  }
  return out;
}

/** Legal forms read as separate words, the rest of the name run together. */
const FORMS: [RegExp, string][] = [
  [/カブシキ[ガカ]イシャ/g, " Kabushiki Kaisha "],
  [/ユウゲン[ガカ]イシャ/g, " Yugen Kaisha "],
  [/ゴウドウ[ガカ]イシャ/g, " Godo Kaisha "],
  [/トウシジギョウユウゲンセキニンクミアイ/g, " Toshi Jigyo Yugen Sekinin Kumiai "],
  [/トウシホウジン/g, " Toshi Hojin "],
  [/イッパンシャダンホウジン/g, " Ippan Shadan Hojin "],
];

/** A ヨミ as a name in romaji, words capitalized. Pure. */
export function readingRomaji(yomi: string): string {
  let s = yomi.normalize("NFKC");
  const forms: string[] = [];
  for (const [re, en] of FORMS) s = s.replace(re, () => `\u0000${forms.push(en) - 1}\u0000`);
  return s
    .split("\u0000")
    // Long vowels written short, as names usually are (ショウケン → Shoken, トウシ → Toshi).
    .map((part, i) => (i % 2 ? forms[Number(part)] : romaji(part).replace(/ou/g, "o").replace(/uu/g, "u")))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** The English name a filing states: the cover page's 英訳名, or 「英文では … と表示」 in its text. Pure. */
export function statedEnglishName(rows: { elementId: string; value: string }[]): string | null {
  const cover = rows.find((r) => /NameInEnglish/.test(r.elementId) && /[A-Za-z]/.test(r.value ?? ""));
  if (cover) return cover.value.normalize("NFKC").replace(/\s+/g, " ").trim();
  for (const r of rows) {
    const m = /英文では\s*[「『]?\s*([A-Za-z0-9][A-Za-z0-9 .,&'()\-]*[A-Za-z0-9.)])\s*[」』]?\s*と(表示|表記)/.exec((r.value ?? "").normalize("NFKC"));
    if (m) return m[1].replace(/\s+/g, " ").trim();
  }
  return null;
}

const stated = new Map<string, Promise<string | null>>();
/** The English name a listed company or investment corporation states in its latest 有価証券報告書 (kept per code). */
export function filedEnglishName(code: string | null, names: CodeList | null, edinetCode: string | null = null): Promise<string | null> {
  const id = code || edinetCode || "";
  const hit = stated.get(id);
  if (hit) return hit;
  const p = (async () => {
    // A company with no listed shares (e.g. a securities house) is found by its EDINET code.
    const found = await findLatestAnnualReport(code || "", { names, edinetCode: code ? null : edinetCode });
    if (!found) return null;
    const files = await fetchReportZip(found.report.doc_id);
    const rows = pickReportCsvNames(Object.keys(files)).flatMap((n) => parseCsv(files[n]));
    return statedEnglishName(rows);
  })().catch(() => null);
  stated.set(id, p);
  if (stated.size > 2000) stated.delete(stated.keys().next().value!);
  return p;
}

export type Party = { name_en: string | null; name_ja: string | null; code: string | null; edinet_code?: string | null; name_en_source?: string; name_romaji?: string };

/** Fill a party's English name by the order above (in place). */
export async function fillName(p: Party, names: CodeList | null): Promise<Party> {
  if (p.name_en) return p;
  // By EDINET code only for a filer the code list marks as filing annual reports (others have none to read).
  const byEdinet = !!p.edinet_code && names?.entries?.get(p.edinet_code)?.annual === true;
  const en = p.code || byEdinet ? await filedEnglishName(p.code, names, byEdinet ? p.edinet_code ?? null : null) : null;
  if (en) {
    p.name_en = en;
    p.name_en_source = "the English name the company states in its own annual securities report";
    return p;
  }
  const yomi = p.edinet_code ? names?.entries?.get(p.edinet_code)?.yomi : null;
  if (yomi) p.name_romaji = readingRomaji(yomi);
  return p;
}
