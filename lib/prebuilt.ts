import { after } from "next/server";

// Answers built ahead of payment, shared by every instance (Upstash Redis; in-process without it).
//
// Why: a paid call is verify → handler → settle. A Solana payment carries a recent blockhash and expires about a
// minute after it is signed; a handler that reads SEC for ~10–40 s on a cold instance pushed the settle past it
// (2026-12-11 19:03Z, VTRSx: PayAI "BlockhashNotFound", 51 s from signing). So the unpaid 402 starts the build and
// stores it here, and the paid call only reads it.
//
// Bounded: one build per key at a time (a lock), and at most PREBUILD_BUDGET_PER_HOUR builds an hour started by
// unpaid requests, across all instances.

export const PREBUILD_BUDGET_PER_HOUR = 30;
const MAX_VALUE_BYTES = 900_000; // Upstash's request limit is 1 MB

export interface PrebuiltStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlS: number): Promise<void>;
  /** SET NX EX: true when this caller holds the lock. */
  claim(key: string, ttlS: number): Promise<boolean>;
  /** INCR with an expiry set on first use. */
  incr(key: string, ttlS: number): Promise<number>;
}

export class MemoryPrebuiltStore implements PrebuiltStore {
  private m = new Map<string, { v: string; until: number }>();
  private live(key: string) {
    const e = this.m.get(key);
    if (e && e.until > Date.now()) return e;
    this.m.delete(key);
    return null;
  }
  async get(key: string) {
    return this.live(key)?.v ?? null;
  }
  async set(key: string, v: string, ttlS: number) {
    this.m.set(key, { v, until: Date.now() + ttlS * 1000 });
    if (this.m.size > 500) this.m.delete(this.m.keys().next().value!);
  }
  async claim(key: string, ttlS: number) {
    if (this.live(key)) return false;
    await this.set(key, "1", ttlS);
    return true;
  }
  async incr(key: string, ttlS: number) {
    const n = Number(this.live(key)?.v ?? 0) + 1;
    const until = this.live(key)?.until ?? Date.now() + ttlS * 1000;
    this.m.set(key, { v: String(n), until });
    return n;
  }
}

export class UpstashPrebuiltStore implements PrebuiltStore {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}
  private async run(cmds: (string | number)[][]): Promise<unknown[]> {
    const r = await this.fetchImpl(`${this.url}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify(cmds),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`upstash ${r.status}`);
    const out = (await r.json()) as Array<{ result?: unknown; error?: unknown }>;
    for (const o of out) if (o?.error) throw new Error(String(o.error));
    return out.map((o) => o?.result);
  }
  async get(key: string) {
    const [v] = await this.run([["GET", key]]);
    return typeof v === "string" ? v : null;
  }
  async set(key: string, v: string, ttlS: number) {
    await this.run([["SET", key, v, "EX", ttlS]]);
  }
  async claim(key: string, ttlS: number) {
    const [v] = await this.run([["SET", key, "1", "NX", "EX", ttlS]]);
    return v === "OK";
  }
  async incr(key: string, ttlS: number) {
    const [n] = await this.run([["INCR", key]]);
    if (Number(n) === 1) await this.run([["EXPIRE", key, ttlS]]);
    return Number(n);
  }
}

let shared: PrebuiltStore | null = null;
export function prebuiltStore(): PrebuiltStore {
  if (!shared) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    shared = url && token ? new UpstashPrebuiltStore(url, token) : new MemoryPrebuiltStore();
  }
  return shared;
}
/** Tests swap the store. */
export function setPrebuiltStore(s: PrebuiltStore | null): void {
  shared = s;
}

/** The kind of a key, for the size log: its prefix without the company or the date. Pure. */
export const keyKind = (key: string) => key.split(":").slice(0, 3).join(":");

/**
 * One line per read and write, with the bytes that crossed to Upstash: what the daily bandwidth is made of
 * (2026-12-30, the free plan's monthly limit was reached). Searchable in the runtime logs as "[prebuilt]".
 */
const sizeLog = (op: "read" | "write", key: string, bytes: number) => console.log(`[prebuilt] ${op} kind=${keyKind(key)} bytes=${bytes}`);

/** A stored answer, or null (missing, unreadable, or the store is down). */
export async function readPrebuilt<T>(key: string): Promise<T | null> {
  try {
    const v = await prebuiltStore().get(key);
    sizeLog("read", key, v ? Buffer.byteLength(v, "utf8") : 0);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

export async function writePrebuilt(key: string, value: unknown, ttlS: number): Promise<void> {
  const s = JSON.stringify(value);
  // Bytes as sent: UTF-8, and escaped once more inside the pipeline's JSON body.
  const bytes = Buffer.byteLength(JSON.stringify(s), "utf8");
  if (bytes > MAX_VALUE_BYTES) return;
  sizeLog("write", key, bytes);
  await prebuiltStore().set(key, s, ttlS).catch(() => undefined);
}

/**
 * Before payment: may this request start a build of `key`? Only if no one is building it and the hourly budget
 * of unpaid builds is not spent. Fails closed (no build) when the store is down.
 */
export async function mayPrebuild(key: string, lockS = 180): Promise<boolean> {
  try {
    const s = prebuiltStore();
    if (!(await s.claim(`osd:prebuild:lock:${key}`, lockS))) return false;
    const hour = new Date().toISOString().slice(0, 13);
    return (await s.incr(`osd:prebuild:budget:${hour}`, 3700)) <= PREBUILD_BUDGET_PER_HOUR;
  } catch {
    return false;
  }
}

/** A promise, or null after `ms`. */
export const within = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>((res) => setTimeout(() => res(null), ms).unref?.())]);

/** Work after the response (next/server `after`); outside a request (tests, scripts) it just runs. */
export function later(work: () => Promise<unknown>): void {
  try {
    after(() => work().then(() => undefined, () => undefined));
  } catch {
    void work().catch(() => undefined);
  }
}
