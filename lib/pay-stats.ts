// What was paid, and who was asked to pay (the owner's work order of 2026-12-25, part B). The Solana receiving
// address is shared with another service and Lightning payments are only in the wallet, so neither the chains nor
// Vercel's counts can say how many calls OSD sold, by which rail. This keeps that count on OSD's side:
//
//   a paid 200 (x402 or L402)   one record each: time, path, method, amount and unit, the transaction and the
//                               payer (x402) or the payment hash (L402), the User-Agent. A refetch of the same
//                               payment (Delivery Receipt, or an L402 credential used again) is not a new record:
//                               it is counted as a refetch.
//   a 402                       no record: only counts per day, per route and per User-Agent. No IP address.
//
// Kept in the Upstash the receipts use, under its own prefix (osd:paystats:v1:). Without Upstash (development,
// tests) nothing is kept. A failure here never changes the answer: the writes run after the response is sent.
// Days are UTC dates.

import { after } from "next/server";
import type { PayMethod } from "./x402";

const PREFIX = "osd:paystats:v1:";
const KEEP_S = 400 * 86_400;
/** A payment's first record stops later ones (the same transaction or payment hash) for this long. */
const SEEN_S = 9 * 86_400;
const UA_MAX = 200;

export interface PaidRecord {
  at: string;
  path: string;
  method: PayMethod;
  amount: string;
  unit: "USDC" | "JPYC" | "sats";
  /** x402: the settlement transaction and the paying address. */
  tx?: string;
  payer?: string;
  /** L402: the invoice's payment hash. */
  payment_hash?: string;
  user_agent: string;
}

export type StatEvent =
  | { kind: "paid"; record: PaidRecord }
  | { kind: "refetch"; method: PayMethod; path: string; at: string }
  | { kind: "challenge"; path: string; user_agent: string; at: string };

type Cmd = (string | number)[];

export interface StatsStore {
  pipeline(cmds: Cmd[]): Promise<unknown[]>;
}

class UpstashStatsStore implements StatsStore {
  constructor(
    private url: string,
    private token: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}
  async pipeline(cmds: Cmd[]) {
    const r = await this.fetchImpl(`${this.url}/pipeline`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(cmds),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`paystats: HTTP ${r.status}`);
    const j = (await r.json()) as { result?: unknown; error?: string }[];
    return j.map((x) => (x.error ? null : (x.result ?? null)));
  }
}

/** In memory, for tests: the few commands used here. */
export class MemoryStatsStore implements StatsStore {
  kv = new Map<string, string>();
  lists = new Map<string, string[]>();
  hashes = new Map<string, Map<string, number>>();
  async pipeline(cmds: Cmd[]) {
    return cmds.map(([op, key, ...a]) => {
      const k = String(key);
      switch (op) {
        case "SET":
          if (a.includes("NX") && this.kv.has(k)) return null;
          this.kv.set(k, String(a[0]));
          return "OK";
        case "RPUSH": {
          const l = this.lists.get(k) ?? [];
          l.push(...a.map(String));
          this.lists.set(k, l);
          return l.length;
        }
        case "LRANGE":
          return this.lists.get(k) ?? [];
        case "HINCRBY": {
          const h = this.hashes.get(k) ?? new Map<string, number>();
          h.set(String(a[0]), (h.get(String(a[0])) ?? 0) + Number(a[1]));
          this.hashes.set(k, h);
          return h.get(String(a[0]));
        }
        case "HGETALL":
          return [...(this.hashes.get(k) ?? new Map()).entries()].flat().map(String);
        case "EXPIRE":
          return 1;
        default:
          throw new Error(`MemoryStatsStore: ${op}`);
      }
    });
  }
}

export function statsStore(env: NodeJS.ProcessEnv = process.env): StatsStore | null {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new UpstashStatsStore(url.replace(/\/$/, ""), token) : null;
}

const day = (iso: string) => iso.slice(0, 10);
const clean = (s: string) => s.replace(/[\r\n|]/g, " ").slice(0, UA_MAX);

/**
 * The route a path counts under: the ten paid routes by their template, so a ticker or a code does not make a new
 * counter each; anything else by its path. Pure.
 */
export function routeKey(path: string): string {
  const p = path.split("?")[0];
  const rules: [RegExp, string][] = [
    [/^\/api\/edinet\/company\/[^/]+$/, "/api/edinet/company/:code"],
    [/^\/api\/edinet\/financials\/[^/]+$/, "/api/edinet/financials/:code"],
    [/^\/api\/edinet\/text\/[^/]+$/, "/api/edinet/text/:code"],
    [/^\/api\/edinet\/signals$/, "/api/edinet/signals"],
    [/^\/api\/edinet\/filings$/, "/api/edinet/filings"],
    [/^\/api\/solana-stocks\/signals$/, "/api/solana-stocks/signals"],
    [/^\/api\/solana-stocks\/[^/]+$/, "/api/solana-stocks/:ticker"],
    [/^\/api\/neocloud\/digest$/, "/api/neocloud/digest"],
    [/^\/api\/neocloud\/[^/]+$/, "/api/neocloud/:ticker"],
    [/^\/api\/edinet\/(?!company|financials|signals|filings|search|buybacks|tender-offers|extraordinary)[^/]+$/, "/api/edinet/:code"],
  ];
  for (const [re, key] of rules) if (re.test(p)) return key;
  return p;
}

/** The commands one event writes. Pure. */
export function commandsFor(e: StatEvent): { first?: Cmd; then: Cmd[] } {
  const count = `${PREFIX}count:${day(e.kind === "paid" ? e.record.at : e.at)}`;
  if (e.kind === "challenge") {
    return {
      then: [
        ["HINCRBY", count, `402|${routeKey(e.path)}`, 1],
        ["HINCRBY", count, `ua|${clean(e.user_agent) || "(none)"}`, 1],
        ["EXPIRE", count, KEEP_S],
      ],
    };
  }
  if (e.kind === "refetch") return { then: [["HINCRBY", count, `refetch|${e.method}|${routeKey(e.path)}`, 1], ["EXPIRE", count, KEEP_S]] };
  const r = e.record;
  const id = r.tx ?? r.payment_hash ?? "";
  const list = `${PREFIX}pay:${day(r.at)}`;
  return {
    first: ["SET", `${PREFIX}seen:${r.method}:${id}`, r.at, "NX", "EX", SEEN_S],
    then: [
      ["RPUSH", list, JSON.stringify({ ...r, user_agent: clean(r.user_agent) })],
      ["EXPIRE", list, KEEP_S],
    ],
  };
}

/** Write one event. A payment already recorded (the same transaction or payment hash) counts as a refetch. */
export async function recordStat(store: StatsStore, e: StatEvent): Promise<void> {
  const { first, then } = commandsFor(e);
  // A record without a transaction or payment hash is kept as is (nothing to tell its refetches apart by).
  if (first && e.kind === "paid" && (e.record.tx ?? e.record.payment_hash)) {
    const [ok] = await store.pipeline([first]);
    if (ok !== "OK") {
      await store.pipeline(commandsFor({ kind: "refetch", method: e.record.method, path: e.record.path, at: e.record.at }).then);
      return;
    }
  }
  await store.pipeline(then);
}

/** The owner's own wallets (OSD_OWN_PAYERS, comma separated): EVM addresses compared without case, Solana exactly. */
export function ownPayers(env: NodeJS.ProcessEnv = process.env): (payer: string | undefined) => boolean {
  const list = (env.OSD_OWN_PAYERS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const evm = new Set(list.filter((a) => a.startsWith("0x")).map((a) => a.toLowerCase()));
  const other = new Set(list.filter((a) => !a.startsWith("0x")));
  return (payer) => !!payer && (payer.startsWith("0x") ? evm.has(payer.toLowerCase()) : other.has(payer));
}

const MAX_DAYS = 92;

/** Every UTC date from `from` to `to`, inclusive; null when either is not a date, they are reversed, or too far apart. */
export function dateRange(from: string, to: string): string[] | null {
  const ok = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (!ok(from) || !ok(to) || from > to) return null;
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    out.push(new Date(t).toISOString().slice(0, 10));
    if (out.length > MAX_DAYS) return null;
  }
  return out;
}

const inc = (o: Record<string, number>, k: string, n = 1) => ((o[k] = (o[k] ?? 0) + n), o);

/** What /api/internal/stats answers for these days. */
export async function readStats(store: StatsStore, days: string[], isOwn: (payer: string | undefined) => boolean) {
  const replies = await store.pipeline(days.flatMap((d) => [["LRANGE", `${PREFIX}pay:${d}`, 0, -1], ["HGETALL", `${PREFIX}count:${d}`]]));
  const ua: Record<string, number> = {};
  const total = { payments: 0, external: 0, own: 0, refetches: 0, http402: 0 };
  const out = days.map((date, i) => {
    const records = ((replies[2 * i] as string[] | null) ?? []).map((s) => JSON.parse(s) as PaidRecord).map((r) => ({ ...r, own: isOwn(r.payer) }));
    const flat = (replies[2 * i + 1] as string[] | null) ?? [];
    const by_method: Record<string, number> = {};
    const by_path: Record<string, number> = {};
    for (const r of records) {
      inc(by_method, r.method);
      inc(by_path, routeKey(r.path));
    }
    const refetch_by_method: Record<string, number> = {};
    const http402_by_path: Record<string, number> = {};
    let refetches = 0;
    let http402 = 0;
    for (let j = 0; j + 1 < flat.length; j += 2) {
      const [field, n] = [flat[j], Number(flat[j + 1])];
      const [kind, a] = field.split("|");
      if (kind === "refetch") {
        refetches += n;
        inc(refetch_by_method, a, n);
      } else if (kind === "402") {
        http402 += n;
        inc(http402_by_path, a, n);
      } else if (kind === "ua") inc(ua, field.slice(3), n);
    }
    const own = records.filter((r) => r.own).length;
    total.payments += records.length;
    total.own += own;
    total.external += records.length - own;
    total.refetches += refetches;
    total.http402 += http402;
    return {
      date,
      payments: { total: records.length, external: records.length - own, own, by_method, by_path },
      refetches: { total: refetches, by_method: refetch_by_method },
      http402: { total: http402, by_path: http402_by_path },
      records,
    };
  });
  const top_user_agents_402 = Object.entries(ua)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([user_agent, count]) => ({ user_agent, count }));
  return { days: out, total, top_user_agents_402 };
}

/** Run `work` after the response (next/server `after`), or at once outside a request; never throws. */
export function later(work: () => Promise<void>): void {
  const run = () => work().catch((e) => console.error(`[paystats] not recorded: ${e instanceof Error ? e.message : e}`));
  try {
    after(run);
  } catch {
    void run();
  }
}

/** Record an event if a store is configured. */
export function noteStat(e: StatEvent, store: StatsStore | null = statsStore()): void {
  if (!store) return;
  later(() => recordStat(store, e));
}
