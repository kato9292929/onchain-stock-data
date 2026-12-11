/**
 * Every request this site makes to SEC EDGAR goes through here, so SEC's fair-access rules hold in one place
 * (https://www.sec.gov/os/accessing-edgar-data):
 *   - a User-Agent naming the client and a contact (this site and its published contact address, not a person);
 *   - at most 10 requests per second: this process starts one every 125 ms (8/s), cached or not.
 *
 * Caching (Next's data cache, plus a small in-process cache for archive documents, which never change):
 *   - archive documents (filing headers, filing indexes, the documents themselves): 30 days;
 *   - submissions (a company's filing list): 10 minutes — new filings must show soon;
 *   - XBRL concepts and the ticker list: 1 day;
 *   - full-text search (one day's filings by form): 10 minutes for today and yesterday, 1 day before that.
 * Next does not keep a response over 2 MB; those are fetched again (still at most 8/s).
 */

export const SEC_UA = "onchain-stock-data (osd.x402jp.com) hello@x402jp.com";

export const SEC_CACHE = {
  archive: 30 * 86_400,
  submissions: 600,
  xbrl: 86_400,
  search_recent: 600,
  search_past: 86_400,
} as const;

const MIN_GAP_MS = 125;
let nextSlot = 0;
async function slot(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

export class SecUnavailable extends Error {}

type FetchImpl = (url: string, init?: RequestInit & { next?: { revalidate?: number } }) => Promise<Response>;
let fetchImpl: FetchImpl = (u, i) => fetch(u, i);
/** Tests replace SEC with a mock. */
export function setSecFetch(f: FetchImpl | null): void {
  fetchImpl = f ?? ((u, i) => fetch(u, i));
  memo.clear();
}

async function get(url: string, revalidate: number, accept: string): Promise<Response | null> {
  await slot();
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: { "User-Agent": SEC_UA, Accept: accept }, next: { revalidate }, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new SecUnavailable(`SEC unreachable: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new SecUnavailable(`SEC ${res.status} for ${new URL(url).pathname}`);
  return res;
}

export async function secJson<T>(url: string, revalidate: number = SEC_CACHE.xbrl): Promise<T | null> {
  const res = await get(url, revalidate, "application/json");
  return res ? ((await res.json()) as T) : null;
}

/** Archive documents never change once accepted: kept in this process too (up to ~40 MB of text). */
const memo = new Map<string, string>();
let memoBytes = 0;
export async function secText(url: string, revalidate: number = SEC_CACHE.archive): Promise<string | null> {
  const hit = memo.get(url);
  if (hit !== undefined) return hit;
  const res = await get(url, revalidate, "text/html, text/xml, text/plain, */*");
  if (!res) return null;
  const text = await res.text();
  if (revalidate >= SEC_CACHE.archive && text.length < 4_000_000) {
    memo.set(url, text);
    memoBytes += text.length;
    while (memoBytes > 40_000_000 && memo.size) {
      const k = memo.keys().next().value!;
      memoBytes -= memo.get(k)!.length;
      memo.delete(k);
    }
  }
  return text;
}

export const pad10 = (cik: number | string) => String(Number(cik)).padStart(10, "0");
export const accNoDash = (acc: string) => acc.replace(/-/g, "");
export const archiveDir = (cik: number | string, acc: string) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accNoDash(acc)}`;
export const filingIndexUrl = (cik: number | string, acc: string) => `${archiveDir(cik, acc)}/${acc}-index.htm`;
