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
  entries?: Map<string, { name: string; name_en: string | null; code: string | null; yomi?: string | null; annual?: boolean; listed?: boolean; foreign?: boolean; reit?: boolean }>;
  /** The list's own date (「ダウンロード実行日,2026年12月06日現在」) as YYYY-MM-DD, or null. */
  asOf?: string | null;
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
  const entries = new Map<string, { name: string; name_en: string | null; code: string | null; yomi?: string | null; annual?: boolean; listed?: boolean; foreign?: boolean }>();
  const lines = text.split(/\r?\n/);
  const d = /(\d{4})年(\d{2})月(\d{2})日現在/.exec(lines[0] ?? "");
  const asOf = d ? `${d[1]}-${d[2]}-${d[3]}` : null;
  const head = lines.findIndex((l) => l.includes("提出者名（英字）"));
  for (const line of lines.slice(head + 1)) {
    if (!line.trim()) continue;
    const f = splitCsv(line);
    const en = (f[7] ?? "").trim();
    const sec = (f[11] ?? "").trim();
    if (f[0]) entries.set(f[0], { name: f[6] ?? "", name_en: en || null, code: sec ? sec.replace(/^(\d{3}[0-9A-Z])0$/, "$1") : null, yomi: (f[8] ?? "").trim() || null, annual: !/提出義務者以外/.test(f[1] ?? ""), listed: (f[2] ?? "").trim() === "上場" && !!sec, foreign: /外国/.test(f[1] ?? "") });
    if (!f[0] || !en) continue;
    byCode.set(f[0], en);
    if (f[6]) byName.set(key(f[6]), en);
  }
  return { byCode, byName, entries, asOf };
}

/**
 * Investment corporations (J-REITs, 内国投資証券) carry their TSE code only in EDINET's fund code list
 * (FundcodeDlInfo.csv: ファンドコード, 証券コード, ファンド名, …, 特定有価証券区分名 (4), …, ＥＤＩＮＥＴコード (7)), not in
 * the filer code list nor in the document list. Their codes are added to `entries`. Other funds (investment trusts,
 * ETFs) are left out: their EDINET code is the manager's, shared by many funds. Pure.
 */
export function addFundCodes(list: CodeList, text: string): CodeList {
  const entries = list.entries ?? new Map();
  const lines = text.split(/\r?\n/);
  const head = lines.findIndex((l) => l.startsWith("ファンドコード"));
  for (const line of lines.slice(head + 1)) {
    const f = splitCsv(line);
    const sec = (f[1] ?? "").trim();
    const edinet = (f[7] ?? "").trim();
    if (!sec || !edinet || (f[4] ?? "").trim() !== "内国投資証券") continue;
    const code = sec.replace(/^(\d{3}[0-9A-Z])0$/, "$1");
    const had = entries.get(edinet);
    entries.set(edinet, { name: had?.name || f[8] || f[2] || "", name_en: had?.name_en ?? null, code: had?.code || code, yomi: had?.yomi ?? null, reit: true });
  }
  return { ...list, entries };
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

export const FUNDCODE_URL = "https://disclosure2dl.edinet-fsa.go.jp/searchdocument/codelist/Fundcode.zip";

async function csvOf(url: string): Promise<string | null> {
  const res = await fetch(url, { next: { revalidate: 7 * 24 * 3600 } });
  if (!res.ok) return null;
  const { unzipSync } = await import("fflate");
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const name = Object.keys(files).find((n) => n.toLowerCase().endsWith(".csv"));
  return name ? new TextDecoder("shift_jis").decode(files[name]) : null;
}

/**
 * The code list (with investment corporations' codes from the fund code list), fetched weekly and parsed once per
 * instance. null when it cannot be fetched (names_en stay null); without the fund list, REIT codes are not found.
 */
export const getCodeList = memoize(async (): Promise<CodeList | null> => {
  try {
    const [filers, funds] = await Promise.all([csvOf(CODELIST_URL), csvOf(FUNDCODE_URL).catch(() => null)]);
    if (!filers) return null;
    const list = parseCodeList(filers);
    return funds ? addFundCodes(list, funds) : list;
  } catch {
    return null;
  }
}, 6 * 3600_000);
