/**
 * English names beside the Japanese ones, from EDINET's own code list (EdinetcodeDlInfo.csv, 提出者名（英字）),
 * published without a key at disclosure2dl.edinet-fsa.go.jp. Nothing is translated: a name comes from the list, or
 * is the filer's own Latin-letter name written in full-width (normalized to half-width), or is null.
 */
import { memoize } from "./memo";

export const CODELIST_URL = "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Edinetcode.zip";
export const NAMES_EN_SOURCE =
  "EDINET コードリスト（提出者名（英字））。リストにない名前は、届出の名前が英字ならそれを半角にしたもの。訳はしていない（無いものは null）。";

export interface CodeList {
  byCode: Map<string, string>;
  byName: Map<string, string>;
  /** EDINET code → the filer as listed (Japanese name, English name, 4-character TSE code or null). */
  entries?: Map<string, { name: string; name_en: string | null; code: string | null }>;
}

/** Split one CSV line with quoted fields. Pure. */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

const key = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

/** Parse the code list CSV (already decoded). Columns: EDINETコード, …, 提出者名 (6), 提出者名（英字） (7). Pure. */
export function parseCodeList(text: string): CodeList {
  const byCode = new Map<string, string>();
  const byName = new Map<string, string>();
  const entries = new Map<string, { name: string; name_en: string | null; code: string | null }>();
  const lines = text.split(/\r?\n/);
  const head = lines.findIndex((l) => l.includes("提出者名（英字）"));
  for (const line of lines.slice(head + 1)) {
    if (!line.trim()) continue;
    const f = splitCsv(line);
    const en = (f[7] ?? "").trim();
    const sec = (f[11] ?? "").trim();
    if (f[0]) entries.set(f[0], { name: f[6] ?? "", name_en: en || null, code: sec ? sec.replace(/^(\d{3}[0-9A-Z])0$/, "$1") : null });
    if (!f[0] || !en) continue;
    byCode.set(f[0], en);
    if (f[6]) byName.set(key(f[6]), en);
  }
  return { byCode, byName, entries };
}

/**
 * The English name for a filer or company: the code list's, by EDINET code or by its exact Japanese name; else the
 * name itself when it is written in Latin letters (full-width normalized), or the Latin name in its parentheses
 * (「エフィッシモ…（Ｅｆｆｉｓｓｉｍｏ Capital Management Pte Ltd）」); else null. Pure.
 */
export function nameEn(list: CodeList | null, name: string | null | undefined, edinetCode?: string | null): string | null {
  if (list && edinetCode && list.byCode.has(edinetCode)) return list.byCode.get(edinetCode)!;
  if (!name) return null;
  if (list?.byName.has(key(name))) return list.byName.get(key(name))!;
  const n = name.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (/^[A-Za-z0-9 .,&'()\-/]+$/.test(n) && /[A-Za-z]{2}/.test(n)) return n;
  const paren = /\(([A-Za-z0-9 .,&'\-/]*[A-Za-z]{2}[A-Za-z0-9 .,&'\-/]*)\)\s*$/.exec(n);
  return paren ? paren[1].trim() : null;
}

/** The code list, fetched weekly and parsed once per instance. null when it cannot be fetched (names_en stay null). */
export const getCodeList = memoize(async (): Promise<CodeList | null> => {
  try {
    const res = await fetch(CODELIST_URL, { next: { revalidate: 7 * 24 * 3600 } });
    if (!res.ok) return null;
    const { unzipSync } = await import("fflate");
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    const name = Object.keys(files).find((n) => n.toLowerCase().endsWith(".csv"));
    if (!name) return null;
    return parseCodeList(new TextDecoder("shift_jis").decode(files[name]));
  } catch {
    return null;
  }
}, 6 * 3600_000);
