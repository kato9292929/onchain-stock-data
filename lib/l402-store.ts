// What an L402 payment delivered, kept by payment hash so a refetch with the same credential gets the
// same body back (as an x402 Delivery Receipt refetch does), not whatever the URL answers today. Without
// it, one payment on /api/edinet/signals (no date: the latest business day) would return each new day's
// data for the whole refetch window.
//
// Kept where the Delivery Receipts are (lib/receipts receiptStoreKind; Upstash key prefix "l402:"). Where that is not
// configured: a file store in development, and none in production (then L402 is not offered at all).

import { promises as fs } from "node:fs";
import path from "node:path";

export interface L402Delivery {
  path: string;
  status: number;
  content_type: string;
  body: string; // base64
  delivered_at: string;
}

export interface L402DeliveryStore {
  get(paymentHash: string): Promise<L402Delivery | null>;
  /** Writes only if nothing is stored for this hash yet; returns what is stored afterwards. */
  putIfAbsent(paymentHash: string, d: L402Delivery, ttlSeconds: number): Promise<L402Delivery>;
  /**
   * Throws unless a delivery could be written and read back right now. Asked before an invoice is issued: a
   * payment whose delivery cannot be recorded must not be taken (2026-12-30: Upstash over its bandwidth limit).
   */
  check(): Promise<void>;
}

const PREFIX = "l402:";

class UpstashL402Store implements L402DeliveryStore {
  constructor(
    private url: string,
    private token: string,
  ) {}
  private async cmd(args: (string | number)[]): Promise<unknown> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`l402 store: HTTP ${res.status}`);
    const j = (await res.json()) as { result?: unknown; error?: string };
    if (j.error) throw new Error("l402 store: command failed");
    return j.result ?? null;
  }
  async get(h: string) {
    const r = await this.cmd(["GET", PREFIX + h]);
    return typeof r === "string" ? (JSON.parse(r) as L402Delivery) : null;
  }
  async putIfAbsent(h: string, d: L402Delivery, ttl: number) {
    await this.cmd(["SET", PREFIX + h, JSON.stringify(d), "NX", "EX", ttl]);
    return (await this.get(h)) ?? d;
  }
  async check() {
    const v = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const key = `${PREFIX}check:${v}`;
    await this.cmd(["SET", key, v, "EX", 60]);
    if ((await this.cmd(["GET", key])) !== v) throw new Error("l402 store: write not readable");
  }
}

class FileL402Store implements L402DeliveryStore {
  constructor(private dir: string) {}
  async check() {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(path.join(this.dir, "l402-check"), String(Date.now()));
  }
  private file(h: string) {
    return path.join(this.dir, `${PREFIX.replace(":", "-")}${h.replace(/[^0-9a-f]/g, "")}.json`);
  }
  async get(h: string) {
    try {
      return JSON.parse(await fs.readFile(this.file(h), "utf8")) as L402Delivery;
    } catch {
      return null;
    }
  }
  async putIfAbsent(h: string, d: L402Delivery) {
    await fs.mkdir(this.dir, { recursive: true });
    try {
      await fs.writeFile(this.file(h), JSON.stringify(d), { flag: "wx" });
      return d;
    } catch {
      return (await this.get(h)) ?? d;
    }
  }
}

/** In memory, for tests. */
export class MemoryL402Store implements L402DeliveryStore {
  m = new Map<string, L402Delivery>();
  /** Tests: make the store unusable, as Upstash over its limit is. */
  down = false;
  async check() {
    if (this.down) throw new Error("l402 store: HTTP 403");
  }
  async get(h: string) {
    return this.m.get(h) ?? null;
  }
  async putIfAbsent(h: string, d: L402Delivery) {
    if (!this.m.has(h)) this.m.set(h, d);
    return this.m.get(h)!;
  }
}

let store: L402DeliveryStore | null | undefined;

/** The store for this deployment, or null when none can be kept (production without Upstash). */
export function l402DeliveryStore(env: NodeJS.ProcessEnv = process.env): L402DeliveryStore | null {
  if (store !== undefined) return store;
  if (env.RECEIPT_STORE !== "file" && env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) store = new UpstashL402Store(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
  else if (env.VERCEL_ENV === "production") store = null;
  else store = new FileL402Store(env.RECEIPT_STORE_DIR ?? "/tmp/osd-receipts");
  return store;
}
