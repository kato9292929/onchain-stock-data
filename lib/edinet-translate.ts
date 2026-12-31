/**
 * English beside the Japanese for the text of EDINET documents (docs/work-orders: 銘柄ごと・英語・チャットで読める形).
 *
 * - Machine translation by Claude (TRANSLATION_MODEL), stated on every translated field; the Japanese original is
 *   always returned beside it and prevails.
 * - Numbers are never the model's: every number in the original (amounts, shares, ratios, dates, era years) must
 *   appear with the same value in the English, checked mechanically (numbersMissing). If one does not, the English is
 *   not returned for that text; the Japanese is.
 * - Each text is translated once and kept (Upstash, by document, element and page); later buyers get the kept copy.
 *
 * COST (AGENTS.md cost governance). Nothing runs without ANTHROPIC_API_KEY and the Upstash store, both set by the
 * owner. Claude Haiku 5.5 ($0.10 / $0.50 per MTok), thinking off, system prompt cached, texts cut into chunks of at
 * most CHUNK_CHARS. Ceilings: MONTHLY_CAP_MICRO_USD a month (counted from each call's real usage), and per request
 * only what fits in the time budget (the rest is translated after the response and kept). Over the cap, nothing is
 * translated and the Japanese is returned.
 */
import { createHash, randomUUID } from "node:crypto";

export const TRANSLATION_MODEL = "claude-haiku-5-5";
export const CHUNK_CHARS = 4_000;
/** $2.00 a month, in millionths of a dollar. Raised only with the owner's approval. */
export const MONTHLY_CAP_MICRO_USD = 2_000_000;
const PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 }; // micro-dollars per token

export const TRANSLATION_NOTE =
  "Machine translation by Claude (" + TRANSLATION_MODEL + "). The Japanese original prevails. Every number is the original's: " +
  "a text whose English does not carry the same numbers is returned in Japanese only.";

const SYSTEM =
  "You translate passages of Japanese securities filings (EDINET: annual securities reports (有価証券報告書), extraordinary reports, " +
  "share buyback reports, tender offer documents) into plain English for investors. Rules: (1) Translate faithfully and completely; add, omit or summarize nothing. " +
  "(2) Copy every number exactly as written in the original: the same digits, commas and decimal points. Never convert units, " +
  "currencies or eras: 3.8億円 → 'JPY 3.8 hundred million (億)', 令和8年 → 'Reiwa 8', 第122期 → 'the 122nd fiscal period', １株につき → 'per 1 share' (keep the 1), 1万口当たり → 'per 1 man (万) units' (not 'per 10,000 units'). " +
  "(3) Write a full date 2026年11月30日 as 2026-11-30, a month 2026年8月 as 2026-08, and keep every count and ordinal in digits (4名 → 4 persons, 第1四半期 → Q1). (4) Keep the line structure: one output line per input line, and keep " +
  "tab characters between table cells. (5) Company and person names: use the romanized or official English name if obvious, " +
  "otherwise romanize. Return JSON only.";

/** The numbers a text contains, as canonical values (commas removed, NFKC). Pure. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.normalize("NFKC").matchAll(/\d+(?:,\d{3})*(?:\.\d+)?/g)) {
    const [i, f = ""] = m[0].replace(/,/g, "").split(".");
    const int = i.replace(/^0+(?=\d)/, "");
    const frac = f.replace(/0+$/, "");
    out.add(frac ? `${int}.${frac}` : int);
  }
  return out;
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const ORDINALS = ["zeroth", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];

/**
 * The numbers an English text contains: its digits (numbersIn), and the values of month names (October → 10) and of
 * the words for 0–12 (four → 4, first → 1), which English writes for the same values. Pure.
 */
export function numbersInEnglish(text: string): Set<string> {
  const out = numbersIn(text);
  for (const w of text.toLowerCase().match(/[a-z]+/g) ?? []) {
    const m = MONTHS.findIndex((x) => x === w || (w.length >= 3 && x.startsWith(w)));
    if (m >= 0) out.add(String(m + 1));
    const n = WORDS.indexOf(w);
    if (n >= 0) out.add(String(n));
    const o = ORDINALS.indexOf(w);
    if (o >= 0) out.add(String(o));
  }
  return out;
}

/** The original's numbers that the English lacks (empty: every number carried over). Pure. */
export function numbersMissing(ja: string, en: string): string[] {
  const have = numbersInEnglish(en);
  return [...numbersIn(ja)].filter((n) => !have.has(n));
}

/** Cut a text into chunks of whole lines, each at most `max` characters (a longer line is its own chunk). Pure. */
export function chunks(text: string, max = CHUNK_CHARS): string[] {
  const out: string[] = [];
  let cur = "";
  for (const line of text.split("\n")) {
    if (cur && cur.length + 1 + line.length > max) {
      out.push(cur);
      cur = line;
    } else cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur || !out.length) out.push(cur);
  return out;
}

export type TranslationStatus = "translated" | "numbers_differ" | "pending" | "unavailable" | "no_api_key" | "no_store" | "monthly_cap";
export interface Translation {
  text_en: string | null;
  status: TranslationStatus;
  /** Original numbers missing from the English, when status is numbers_differ. */
  missing?: string[];
  /** The English that failed the number check: kept so it can be checked again, never returned. */
  rejected_en?: string;
  /** Why, when status is unavailable: which side failed and its error (no secrets: status codes and API error types). */
  reason?: string;
}

/** A short, secret-free reason for a failed store or model call. Pure. */
export function failureReason(where: "store" | "model", e: unknown): string {
  const x = e as { status?: number; error?: { error?: { type?: string; message?: string } }; message?: string };
  const type = x?.error?.error?.type;
  const msg = (x?.error?.error?.message ?? x?.message ?? String(e)).replace(/sk-ant-[\w-]+/g, "[key]").replace(/https?:\/\/\S+/g, "[url]");
  return `${where}: ${[x?.status, type].filter(Boolean).join(" ")}${x?.status || type ? " " : ""}${msg}`.slice(0, 160);
}

interface Store {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  /** Several keys in one round trip (falls back to get one by one). */
  mget?(keys: string[]): Promise<(string | null)[]>;
  /** Several keys in one round trip (falls back to set one by one). */
  mset?(pairs: [string, string][]): Promise<void>;
  /** SET NX with a TTL: true when this caller took the key. */
  claim?(key: string, ttlS: number, token: string): Promise<boolean>;
  /** Deletes the key only while it still holds this caller's token. */
  release?(key: string, token: string): Promise<void>;
  /** INCR with a TTL set on first use: the count after this one. */
  count?(key: string, ttlS: number): Promise<number>;
  spent(month: string): Promise<number>;
  addSpend(month: string, micro: number): Promise<void>;
}

function upstash(): Store | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const pipe = async (cmds: string[][]) => {
    const r = await fetch(`${url}/pipeline`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(cmds),
      cache: "no-store",
    });
    if (!r.ok) throw new Error(`upstash ${r.status}`);
    return (await r.json()) as Array<{ result?: unknown }>;
  };
  return {
    async get(k) {
      const [r] = await pipe([["GET", k]]);
      return typeof r?.result === "string" ? r.result : null;
    },
    async set(k, v) {
      await pipe([["SET", k, v]]);
    },
    async mget(keys) {
      if (!keys.length) return [];
      const [r] = await pipe([["MGET", ...keys]]);
      const a = Array.isArray(r?.result) ? (r.result as unknown[]) : [];
      return keys.map((_, i) => (typeof a[i] === "string" ? (a[i] as string) : null));
    },
    async mset(pairs) {
      if (pairs.length) await pipe([["MSET", ...pairs.flat()]]);
    },
    async claim(k, ttl, token) {
      const [r] = await pipe([["SET", k, token, "NX", "EX", String(ttl)]]);
      return r?.result === "OK";
    },
    async release(k, token) {
      await pipe([["EVAL", "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", "1", k, token]]);
    },
    async count(k, ttl) {
      const [r] = await pipe([["INCR", k], ["EXPIRE", k, String(ttl), "NX"]]);
      return Number(r?.result ?? 0) || 0;
    },
    async spent(m) {
      const [r] = await pipe([["GET", `edinet:tr:spend:${m}`]]);
      return Number(r?.result ?? 0) || 0;
    },
    async addSpend(m, micro) {
      await pipe([["INCRBY", `edinet:tr:spend:${m}`, String(Math.ceil(micro))], ["EXPIRE", `edinet:tr:spend:${m}`, String(70 * 86400)]]);
    },
  };
}

type Call = (chunk: string) => Promise<{ en: string; microUsd: number }>;
/** Several passages in one model call: the English of each, in order (same length as the input). */
type BatchCall = (passages: string[]) => Promise<{ en: string[]; microUsd: number }>;

type Usage = { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null };
const costOf = (u: Usage) =>
  u.input_tokens * PRICE.input + u.output_tokens * PRICE.output + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite + (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead;

function claudeBatch(): BatchCall | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return async (passages) => {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 });
    const res = await client.messages.create({
      model: TRANSLATION_MODEL,
      max_tokens: 16_000,
      thinking: { type: "disabled" },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      output_config: {
        format: {
          type: "json_schema",
          schema: { type: "object", properties: { en: { type: "array", items: { type: "string" } } }, required: ["en"], additionalProperties: false },
        },
      },
      messages: [
        {
          role: "user",
          content:
            `Translate each of these ${passages.length} passages (a JSON array). Return {"en": [...]} with exactly ${passages.length} strings, ` +
            `the i-th the full translation of the i-th passage; never merge, split or skip one.\n\n${JSON.stringify(passages)}`,
        },
      ],
    });
    const microUsd = costOf(res.usage);
    if (res.stop_reason !== "end_turn") throw Object.assign(new Error(`stop ${res.stop_reason}`), { microUsd });
    const block = res.content.find((b) => b.type === "text");
    const en = block && block.type === "text" ? (JSON.parse(block.text) as { en?: unknown }).en : null;
    if (!Array.isArray(en) || en.length !== passages.length || !en.every((x) => typeof x === "string")) {
      throw Object.assign(new Error(`expected ${passages.length} translations, got ${Array.isArray(en) ? en.length : "none"}`), { microUsd });
    }
    return { en: en as string[], microUsd };
  };
}

function claude(): Call | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return async (chunk) => {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 });
    const res = await client.messages.create({
      model: TRANSLATION_MODEL,
      max_tokens: 16_000,
      thinking: { type: "disabled" },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      output_config: {
        format: {
          type: "json_schema",
          schema: { type: "object", properties: { en: { type: "string" } }, required: ["en"], additionalProperties: false },
        },
      },
      messages: [{ role: "user", content: `Translate this passage:\n\n${chunk}` }],
    });
    const u = res.usage;
    const microUsd =
      u.input_tokens * PRICE.input + u.output_tokens * PRICE.output + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite + (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead;
    if (res.stop_reason !== "end_turn") throw Object.assign(new Error(`stop ${res.stop_reason}`), { microUsd });
    const block = res.content.find((b) => b.type === "text");
    const en = block && block.type === "text" ? (JSON.parse(block.text) as { en?: unknown }).en : null;
    if (typeof en !== "string") throw Object.assign(new Error("no translation"), { microUsd });
    return { en, microUsd };
  };
}

const withoutRejected = ({ rejected_en: _r, ...t }: Translation): Translation => t;

export interface TranslateDeps {
  store: Store | null;
  call: Call | null;
  /** For translateParagraphs: several paragraphs per call. */
  batch?: BatchCall | null;
  now?: () => Date;
}
export const defaultDeps = (): TranslateDeps => ({ store: upstash(), call: claude(), batch: claudeBatch() });

/**
 * The English for one text (a section, or a page of one), kept under `key`. With `budgetMs`, a translation not
 * finished in time reports "pending" and `background` gets the work to finish after the response.
 */
export async function translate(
  key: string,
  ja: string,
  deps: TranslateDeps,
  opts: { deadline?: number; background?: (work: () => Promise<unknown>) => void } = {},
): Promise<Translation> {
  if (!ja.trim()) return { text_en: "", status: "translated" };
  if (!deps.call) return { text_en: null, status: "no_api_key" };
  if (!deps.store) return { text_en: null, status: "no_store" };
  const storeKey = `edinet:tr:v1:${key}`;
  try {
    const kept = await deps.store.get(storeKey);
    if (kept) {
      const t = JSON.parse(kept) as Translation;
      if (t.status !== "numbers_differ") return t;
      // A kept failure is checked again (the check may have learnt a form, e.g. month names): no model call.
      if (t.rejected_en != null) {
        const missing = numbersMissing(ja, t.rejected_en);
        const again: Translation = missing.length ? { ...t, missing } : { text_en: t.rejected_en, status: "translated" };
        if (!missing.length) await deps.store.set(storeKey, JSON.stringify(again));
        return withoutRejected(again);
      }
      // Kept before the English was kept with it: translated once more below.
    }
  } catch (e) {
    return { text_en: null, status: "unavailable", reason: failureReason("store", e) };
  }
  const month = (deps.now?.() ?? new Date()).toISOString().slice(0, 7);
  const work = async (): Promise<Translation> => {
    let spent: number;
    try {
      spent = await deps.store!.spent(month);
    } catch (e) {
      throw Object.assign(new Error("spend"), { reason: failureReason("store", e) });
    }
    if (spent >= MONTHLY_CAP_MICRO_USD) return { text_en: null, status: "monthly_cap" };
    const parts: string[] = [];
    for (const c of chunks(ja)) {
      try {
        const r = await deps.call!(c);
        await deps.store!.addSpend(month, r.microUsd);
        parts.push(r.en);
      } catch (e) {
        const micro = (e as { microUsd?: number }).microUsd;
        if (micro) await deps.store!.addSpend(month, micro).catch(() => undefined);
        throw Object.assign(new Error("model"), { reason: (e as { reason?: string }).reason ?? failureReason("model", e) });
      }
    }
    const en = parts.join("\n");
    const missing = numbersMissing(ja, en);
    const result: Translation = missing.length ? { text_en: null, status: "numbers_differ", missing, rejected_en: en } : { text_en: en, status: "translated" };
    await deps.store!.set(storeKey, JSON.stringify(result));
    return withoutRejected(result);
  };
  const running = work();
  const failed = (e: unknown): Translation => ({ text_en: null, status: "unavailable", reason: (e as { reason?: string })?.reason ?? failureReason("model", e) });
  if (!opts.deadline) {
    try {
      return await running;
    } catch (e) {
      return failed(e);
    }
  }
  const late = new Promise<"late">((r) => setTimeout(() => r("late"), Math.max(0, opts.deadline! - Date.now())));
  const first = await Promise.race([running.catch(failed), late]);
  if (first === "late") {
    opts.background?.(() => running.catch(() => undefined));
    return { text_en: null, status: "pending" };
  }
  return first;
}

// ── By paragraph (/api/edinet/text: one item of an annual securities report) ─────────────────────────────

/**
 * A paragraph's English, kept by the paragraph's own text (the same paragraph in a later report is not translated
 * again). numbers_differ keeps the English that failed (never returned) so a later check can accept it.
 */
interface KeptParagraph {
  status: "translated" | "numbers_differ";
  en: string | null;
  missing?: string[];
  rejected_en?: string;
}
export type ParagraphStatus = "translated" | "numbers_differ" | "untranslated";
export interface ParagraphOut {
  ja: string;
  en: string | null;
  status: ParagraphStatus;
  /** Original numbers the English lacked (numbers_differ). */
  missing?: string[];
}
export interface ParagraphsResult {
  paragraphs: ParagraphOut[];
  /** Characters of the Japanese with a returned English, over all characters (0–1). */
  ratio: number;
  /** done: nothing left to do now. late: the deadline came first (the rest goes on after the response and is kept). */
  status: "done" | "late" | "monthly_cap" | "no_api_key" | "no_store" | "unavailable" | "busy";
  reason?: string;
  /** Model calls made and their cost in this request (finished by the deadline). */
  calls: number;
  micro_usd: number;
}

export const paragraphKey = (ja: string) => `edinet:tr:p1:${createHash("sha256").update(ja).digest("hex").slice(0, 40)}`;
/** Parallel model calls per request. */
export const BATCH_CONCURRENCY = 8;
/**
 * Translations of items not yet kept, started per minute across all instances. A payment is verified before the
 * work and settled only after it, so unsettled requests could otherwise start many at once: this bounds the spend
 * (and the overshoot of the monthly cap) whatever the number of requests.
 */
export const TRANSLATION_STARTS_PER_MINUTE = 6;
/** How long one item's translation holds its lock (another request for it waits instead of translating twice). */
export const TRANSLATION_LOCK_S = 90;

/** Paragraphs packed in order into batches of at most `max` characters (a longer one alone). Pure. */
export function batchesOf(idx: number[], paras: string[], max = CHUNK_CHARS): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  let n = 0;
  for (const i of idx) {
    const len = paras[i].length;
    if (cur.length && n + len > max) {
      out.push(cur);
      cur = [];
      n = 0;
    }
    cur.push(i);
    n += len;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** The share of characters translated. Pure. */
export function translatedRatio(out: ParagraphOut[]): number {
  const all = out.reduce((n, p) => n + p.ja.length, 0);
  if (!all) return 1;
  return out.reduce((n, p) => n + (p.status === "translated" ? p.ja.length : 0), 0) / all;
}

const fromKept = (ja: string, k: KeptParagraph | null): ParagraphOut => {
  if (!k) return { ja, en: null, status: "untranslated" };
  if (k.status === "translated" && typeof k.en === "string") return { ja, en: k.en, status: "translated" };
  // A kept failure is checked again (the check may have learnt a form): no model call.
  if (k.rejected_en != null) {
    const missing = numbersMissing(ja, k.rejected_en);
    if (!missing.length) return { ja, en: k.rejected_en, status: "translated" };
    return { ja, en: null, status: "numbers_differ", missing };
  }
  return { ja, en: null, status: "numbers_differ", missing: k.missing };
};

async function readKept(store: Store, paras: string[]): Promise<(KeptParagraph | null)[]> {
  const keys = paras.map(paragraphKey);
  const raw = store.mget ? await store.mget(keys) : await Promise.all(keys.map((k) => store.get(k)));
  return raw.map((v) => {
    if (!v) return null;
    try {
      return JSON.parse(v) as KeptParagraph;
    } catch {
      return null;
    }
  });
}

/** What is kept for these paragraphs, without any model call. */
export async function keptParagraphs(paras: string[], deps: Pick<TranslateDeps, "store">): Promise<{ paragraphs: ParagraphOut[]; ratio: number }> {
  if (!deps.store) {
    const paragraphs = paras.map((ja) => ({ ja, en: null, status: "untranslated" as const }));
    return { paragraphs, ratio: translatedRatio(paragraphs) };
  }
  const kept = await readKept(deps.store, paras);
  const paragraphs = paras.map((ja, i) => fromKept(ja, kept[i]));
  return { paragraphs, ratio: translatedRatio(paragraphs) };
}

/**
 * Every paragraph's English: kept ones as kept; the rest translated in batches of at most CHUNK_CHARS sent in
 * parallel, each paragraph checked for its numbers and, when they differ, translated once more on its own. Each
 * batch is kept as soon as it is done, so work past `deadline` is not lost (`background` gets it).
 */
export async function translateParagraphs(
  paras: string[],
  deps: TranslateDeps,
  opts: { deadline?: number; background?: (work: Promise<unknown>) => void; lock?: string } = {},
): Promise<ParagraphsResult> {
  const result = (paragraphs: ParagraphOut[], status: ParagraphsResult["status"], extra: Partial<ParagraphsResult> = {}): ParagraphsResult => ({
    paragraphs: paragraphs.map((p) => ({ ...p })),
    ratio: translatedRatio(paragraphs),
    status,
    calls: 0,
    micro_usd: 0,
    ...extra,
  });
  const untranslated = () => paras.map((ja) => ({ ja, en: null, status: "untranslated" as const }));
  if (!deps.store) return result(untranslated(), "no_store");
  const store = deps.store;
  let out: ParagraphOut[];
  try {
    const kept = await readKept(store, paras);
    out = paras.map((ja, i) => fromKept(ja, kept[i]));
  } catch (e) {
    return result(untranslated(), "unavailable", { reason: failureReason("store", e) });
  }
  const todo = out.map((p, i) => (p.status === "untranslated" && p.ja.trim() ? i : -1)).filter((i) => i >= 0);
  if (!todo.length) return result(out, "done");
  if (!deps.batch) return result(out, "no_api_key");
  const month = (deps.now?.() ?? new Date()).toISOString().slice(0, 7);
  try {
    if ((await store.spent(month)) >= MONTHLY_CAP_MICRO_USD) return result(out, "monthly_cap");
  } catch (e) {
    return result(out, "unavailable", { reason: failureReason("store", e) });
  }
  // One translation per item at a time, and a bounded number started per minute.
  const lockKey = opts.lock ? `edinet:tr:lock:${opts.lock}` : null;
  const token = randomUUID();
  let held = false;
  const unlock = async () => {
    if (lockKey && held) await store.release?.(lockKey, token).catch(() => undefined);
  };
  try {
    if (lockKey && store.claim) {
      if (!(await store.claim(lockKey, TRANSLATION_LOCK_S, token))) return result(out, "busy");
      held = true;
    }
    if (store.count) {
      const minute = Math.floor((deps.now?.() ?? new Date()).getTime() / 60_000);
      if ((await store.count(`edinet:tr:starts:${minute}`, 120)) > TRANSLATION_STARTS_PER_MINUTE) {
        await unlock();
        return result(out, "busy");
      }
    }
  } catch (e) {
    await unlock();
    return result(out, "unavailable", { reason: failureReason("store", e) });
  }
  const tally = { calls: 0, micro: 0, reason: undefined as string | undefined };
  // Stops every further call: the cap reached, the spend not counted, or the model refusing.
  let stopped = false;
  const keep = async (pairs: [string, string][]) => {
    if (!pairs.length) return;
    if (store.mset) await store.mset(pairs);
    else for (const [k, v] of pairs) await store.set(k, v);
  };
  // A small pool: at most BATCH_CONCURRENCY calls at once.
  let active = 0;
  const waiting: (() => void)[] = [];
  const slot = async () => {
    if (active >= BATCH_CONCURRENCY) await new Promise<void>((r) => waiting.push(r));
    active++;
  };
  const release = () => {
    active--;
    waiting.shift()?.();
  };
  const count = async (micro: number) => {
    tally.calls++;
    tally.micro += micro;
    try {
      await store.addSpend(month, micro);
    } catch (e) {
      stopped = true; // a call whose cost is not counted is the last one
      tally.reason = failureReason("store", e);
    }
  };
  const run = async (idx: number[], last: boolean): Promise<number[]> => {
    await slot();
    let en: string[];
    try {
      if (stopped) return [];
      // The cap again before every call: other requests spend too.
      if ((await store.spent(month)) >= MONTHLY_CAP_MICRO_USD) {
        stopped = true;
        return [];
      }
      const r = await deps.batch!(idx.map((i) => out[i].ja));
      await count(r.microUsd);
      en = r.en;
    } catch (e) {
      const micro = (e as { microUsd?: number }).microUsd;
      if (micro) await count(micro);
      tally.reason = failureReason("model", e);
      // The API refused (credit, rate, overload): no more calls. Otherwise (a reply that did not fit) the batch is
      // tried once more paragraph by paragraph; after that the paragraphs stay untranslated.
      if ((e as { status?: number }).status) stopped = true;
      return last || stopped ? [] : idx;
    } finally {
      release();
    }
    const retry: number[] = [];
    const pairs: [string, string][] = [];
    idx.forEach((i, j) => {
      const missing = numbersMissing(out[i].ja, en[j]);
      if (!missing.length) {
        out[i] = { ja: out[i].ja, en: en[j], status: "translated" };
        pairs.push([paragraphKey(out[i].ja), JSON.stringify({ status: "translated", en: en[j] } satisfies KeptParagraph)]);
      } else if (!last) retry.push(i);
      else {
        out[i] = { ja: out[i].ja, en: null, status: "numbers_differ", missing };
        pairs.push([paragraphKey(out[i].ja), JSON.stringify({ status: "numbers_differ", en: null, missing, rejected_en: en[j] } satisfies KeptParagraph)]);
      }
    });
    await keep(pairs).catch((e) => {
      tally.reason = failureReason("store", e);
    });
    return retry;
  };
  const work = (async () => {
    const again = (await Promise.all(batchesOf(todo, paras).map((b) => run(b, false)))).flat();
    // Once more, each paragraph on its own.
    await Promise.all(again.map((i) => run([i], true)));
  })().finally(async () => {
    await unlock();
  });
  const late = opts.deadline
    ? new Promise<"late">((r) => setTimeout(() => r("late"), Math.max(0, opts.deadline! - Date.now())).unref?.())
    : null;
  const first = await (late ? Promise.race([work.then(() => "done" as const), late]) : work.then(() => "done" as const));
  if (first === "late") opts.background?.(work.catch(() => undefined));
  const snapshot = result(out, first, { calls: tally.calls, micro_usd: tally.micro });
  if (first === "done" && tally.reason && snapshot.ratio < 1) snapshot.reason = tally.reason;
  return snapshot;
}
