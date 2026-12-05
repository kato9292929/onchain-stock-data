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
export const TRANSLATION_MODEL = "claude-haiku-5-5";
export const CHUNK_CHARS = 4_000;
/** $2.00 a month, in millionths of a dollar. Raised only with the owner's approval. */
export const MONTHLY_CAP_MICRO_USD = 2_000_000;
const PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 }; // micro-dollars per token

export const TRANSLATION_NOTE =
  "Machine translation by Claude (" + TRANSLATION_MODEL + "). The Japanese original prevails. Every number is the original's: " +
  "a text whose English does not carry the same numbers is returned in Japanese only.";

const SYSTEM =
  "You translate passages of Japanese securities filings (EDINET: extraordinary reports, share buyback reports, tender offer " +
  "documents) into plain English for investors. Rules: (1) Translate faithfully and completely; add, omit or summarize nothing. " +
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
  now?: () => Date;
}
export const defaultDeps = (): TranslateDeps => ({ store: upstash(), call: claude() });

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
