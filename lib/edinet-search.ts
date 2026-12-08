/** Find listed companies in EDINET's code list by securities code, English name, Japanese name or reading. Pure. */
import type { CodeList } from "./edinet-codelist";
import { readingRomaji } from "./edinet-names";

const norm = (s: string) =>
  s.normalize("NFKC").toLowerCase().replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).replace(/[\s.,'"()（）・&＆-]+/g, "")
    .replace(/株式会社|\(株\)|カブシキガイシャ|カブシキカイシャ|incorporated|inc$|corporation|corp$|coltd|limited|ltd$|holdings?/g, (m) => (/holding/.test(m) ? "holdings" : ""));

/**
 * A Latin word and a katakana reading compared by their consonants (softbank → sftbnk; ソフトバンク → sofutobanku →
 * sftbnk), so an English query finds a company EDINET lists without an English name. Pure.
 */
export function consonants(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/ph/g, "f")
    .replace(/(sh|ch|ts)/g, (m) => m[0])
    .replace(/[aeiouyhw]/g, "")
    .replace(/l/g, "r")
    .replace(/v/g, "b")
    .replace(/[cq]/g, "k")
    .replace(/x/g, "ks")
    .replace(/(.)\1+/g, "$1");
}

export function searchCompanies(names: CodeList | null, query: string, limit = 10) {
  const q = query.trim();
  if (!q || !names?.entries) return [];
  const code = /^\d{3}[0-9A-Z]$/i.test(q.normalize("NFKC")) ? q.normalize("NFKC").toUpperCase() : null;
  const nq = norm(q);
  const latin = q.normalize("NFKC").replace(/[\s.,'&-]/g, "");
  const qc = /^[A-Za-z]{5,}$/.test(latin) && consonants(latin).length >= 4 ? consonants(latin) : "";
  const out: { code: string; name_en: string | null; name_ja: string; name_romaji?: string; exact: boolean; word?: boolean; by_reading?: boolean }[] = [];
  for (const e of names.entries.values()) {
    if (!e.code) continue;
    const direct = code ? e.code === code : !!nq && [e.name_en ?? "", e.name, e.yomi ?? ""].some((s) => norm(s).includes(nq));
    // A Latin query of 5 letters or more against the start of the reading of a company with no English name, by consonants.
    const reading = !direct && !code && !e.name_en && !!e.yomi && !!qc ? readingRomaji(norm(e.yomi)).toLowerCase() : "";
    const loose = !!reading && reading[0] === latin[0].toLowerCase() && consonants(reading).startsWith(qc);
    if (!direct && !loose) continue;
    const exact = code ? true : [e.name_en ?? "", e.name].some((s) => norm(s) === nq);
    // A whole-word match in the English name ranks before a match inside a word (Toyota Motor before Toyo Tanso).
    const esc = q.normalize("NFKC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const word = !code && new RegExp(`(^|[^a-z])${esc}([^a-z]|$)`, "i").test(e.name_en ?? "");
    out.push({ code: e.code, name_en: e.name_en, name_ja: e.name, ...(e.name_en || !e.yomi ? {} : { name_romaji: readingRomaji(e.yomi) }), exact: exact && direct, word: word && direct, ...(loose ? { by_reading: true } : {}) });
  }
  // Direct matches first (exact, then whole word), then matches by reading.
  return out
    .sort((a, b) => Number(!!a.by_reading) - Number(!!b.by_reading) || Number(b.exact) - Number(a.exact) || Number(!!b.word) - Number(!!a.word) || a.code.localeCompare(b.code))
    .slice(0, limit);
}
