// One payment, one URL (the x402-security-check of 2026-12-25, F1 / F6).
//
// Before a paid request reaches verify and settle, its payment is claimed for the URL it asks for:
// SET osd:claim:v1:<network>:<payment> <resource> NX. The same payment header sent at once to several URLs
// would pass verify on each (nothing is spent yet); only one settle can succeed, and the chain check after a failed
// settle (lib/settle-recovery) would then find the payment on chain for every one of them. The claim makes the
// first URL the only one: another URL with the same payment is refused (409) before verify. The same URL again (a
// retry) passes. A payment is the EIP-3009 (from, nonce) on Base / Polygon, the buyer's signature on Solana.
//
// Kept in the receipts' Upstash. Outside production without Upstash, in memory. With no store, nothing is claimed
// and a failed settle is never delivered from the chain at once (it is kept for a refetch instead).

export interface ClaimStore {
  /** Set `key` to `value` unless it is set; the value it holds afterwards. */
  claim(key: string, value: string, ttlS: number): Promise<{ won: boolean; holder: string | null }>;
  /** Keep `key` for `ttlS` from now. */
  extend(key: string, ttlS: number): Promise<void>;
}

class UpstashClaims implements ClaimStore {
  constructor(
    private url: string,
    private token: string,
  ) {}
  async claim(key: string, value: string, ttlS: number) {
    const r = await fetch(`${this.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify([
        ["SET", key, value, "NX", "EX", ttlS],
        ["GET", key],
      ]),
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) throw new Error(`claims: HTTP ${r.status}`);
    const [set, get] = (await r.json()) as { result?: unknown; error?: string }[];
    if (set?.error || get?.error) throw new Error(`claims: ${set?.error ?? get?.error}`);
    return { won: set?.result === "OK", holder: typeof get?.result === "string" ? get.result : null };
  }
  async extend(key: string, ttlS: number) {
    await fetch(`${this.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify([["EXPIRE", key, ttlS]]),
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
  }
}

export class MemoryClaims implements ClaimStore {
  map = new Map<string, string>();
  async claim(key: string, value: string) {
    if (!this.map.has(key)) {
      this.map.set(key, value);
      return { won: true, holder: value };
    }
    return { won: false, holder: this.map.get(key) ?? null };
  }
  async extend() {}
}

const shared = new MemoryClaims();

export function claimStore(kind: "upstash" | "file" | "none", env: NodeJS.ProcessEnv = process.env): ClaimStore | null {
  if (kind === "upstash" && env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    return new UpstashClaims(env.UPSTASH_REDIS_REST_URL.replace(/\/$/, ""), env.UPSTASH_REDIS_REST_TOKEN);
  }
  return kind === "file" ? shared : null;
}

/** Kept this long once the payment reached settle (verify passed); a header that never got that far, 10 minutes. */
export const CLAIM_TTL_S = 9 * 86_400;
export const CLAIM_FIRST_TTL_S = 600;
export const claimKey = (network: string, payment: string) => `osd:claim:v1:${network}:${payment}`;
