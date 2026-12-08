/** A company's Tokyo Stock Exchange market segment from JPX's listing master (data/jp-listed.json). */
import { readFileSync } from "node:fs";
import path from "node:path";

type Listed = { as_of: string; listed: Record<string, { name: string; segment: string }> };

/** JPX's 市場・商品区分 in English. Pure. */
export function marketEn(segment: string | null | undefined): string | null {
  if (!segment) return null;
  const s = segment.normalize("NFKC");
  if (/プライム/.test(s)) return "Prime";
  if (/スタンダード/.test(s)) return "Standard";
  if (/グロース/.test(s)) return "Growth";
  if (/PRO/i.test(s)) return "TOKYO PRO Market";
  if (/REIT|不動産投資信託/.test(s)) return "REIT";
  if (/ETF|ETN/.test(s)) return "ETF/ETN";
  if (/インフラ/.test(s)) return "Infrastructure fund";
  return null;
}

let cache: Listed | null = null;
function listed(): Listed | null {
  if (cache) return cache;
  try {
    cache = JSON.parse(readFileSync(path.join(process.cwd(), "data", "jp-listed.json"), "utf8")) as Listed;
  } catch {
    cache = null;
  }
  return cache;
}

/** The segment as JPX writes it and in English; null when the code is not in the snapshot. */
export function marketOf(code: string, data: Listed | null = listed()) {
  const seg = data?.listed?.[code]?.segment ?? null;
  return seg ? { market: marketEn(seg), market_ja: seg, as_of: data!.as_of } : null;
}
