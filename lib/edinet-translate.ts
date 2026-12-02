/**
 * English beside the Japanese for 保有目的 and 重要提案行為: purpose_en / important_proposal_en, next to the original
 * fields, which stay as filed. EDINET has no official English for these, so they are machine translations
 * (Claude Haiku 5.5), stated in every response (EN_NOTE). Only on the paid responses; never on the MCP path.
 *
 * COST (AGENTS.md cost governance; estimated and approved 2026-12-02):
 *  - Haiku 5.5 ($0.10 / $0.50 per MTok), thinking off. One call per response with all of its new texts.
 *  - Each text is translated once: the result is kept in Upstash by the text's hash and reused for every later
 *    response. A "none" proposal (該当事項なし …) is written "None" without a call.
 *  - At most MAX_TEXTS_PER_CALL new texts per response; a monthly ceiling (MONTHLY_CAP_MICRO_USD) counted from
 *    each call's real usage. Over the ceiling, or without Upstash (nothing could be reused) or a key, the English is
 *    null and the data is served as before.
 *  - Prompt caching on the system prompt (mandatory here; it may be below the cacheable length, in which case it
 *    simply does not cache).
 */
import { createHash } from "node:crypto";
import { isNoProposal, RULES } from "./edinet-signals";

/** Written as "none" (該当事項なし, －, …): its English is "None". A pointer to the purpose is translated instead. */
const saysNone = (t: string) => isNoProposal(t) && !RULES.see_purpose_pattern.test(t.normalize("NFKC").replace(/\s+/g, ""));

export const TRANSLATION_MODEL = "claude-haiku-5-5";
export const MAX_TEXTS_PER_CALL = 100;
/** $1.00 a month, in millionths of a dollar. */
export const MONTHLY_CAP_MICRO_USD = 1_000_000;
/** Haiku 5.5 per-token prices in micro-dollars (per MTok: $0.10 in, $0.50 out; cache write 1.25x, read 0.1x). */
const PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };

export const EN_NOTE =
  "purpose_en / important_proposal_en: English beside the filed Japanese (purpose / important_proposal), " +
  "machine-translated by Claude Haiku 5.5 (EDINET publishes no English for these). The Japanese is the filing; " +
  "null when not translated.";

const SYSTEM =
  "You translate passages from Japanese large-shareholding reports (大量保有報告書, 保有目的 and 重要提案行為) into English " +
  "for investors. Translate each passage faithfully and completely: keep every fact, name, number, date and " +
  "hedge (e.g. 可能性がある = may), add nothing, summarize nothing. Company and person names: romanize or use the " +
  "common English name. Legal terms: 重要提案行為等 = acts of making important proposals, etc.; 純投資 = pure " +
  "investment; 政策投資 = strategic (policy) investment; 安定株主 = stable shareholder; 公開買付 = tender offer; " +
  "非公開化 = going private; 資本業務提携 = capital and business alliance. Return JSON only.";

export interface TranslateDeps {
  /** Reused translations by key; null when there is no store (then nothing is translated). */
  store: {
    getMany(keys: string[]): Promise<(string | null)[]>;
    setMany(entries: [string, string][]): Promise<void>;
    spent(month: string): Promise<number>;
    addSpend(month: string, microUsd: number): Promise<void>;
  } | null;
  /** One model call: texts in, translations out (same order), with its cost in micro-dollars. */
  translate: ((texts: string[]) => Promise<{ out: string[]; microUsd: number }>) | null;
  now?: () => Date;
}

const keyOf = (t: string) => `edinet:en:v1:${createHash("sha256").update(t).digest("hex").slice(0, 32)}`;

/**
 * Why English is missing, when it is: shown in every response as en_status so a buyer (and we) can tell.
 * ok · no_store (no Upstash) · no_key (no ANTHROPIC_API_KEY) · monthly_cap · error:<kind> · partial (over the per-call limit).
 */
export type EnStatus = "ok" | "no_store" | "no_key" | "monthly_cap" | "partial" | `error:${string}`;

/** English for each text (same order): reused, "None" for a none-proposal, freshly translated, or null. */
export async function englishFor(texts: (string | null)[], deps: TranslateDeps): Promise<(string | null)[]> {
  return (await englishWithStatus(texts, deps)).en;
}

const errorKind = (e: unknown) => {
  const status = (e as { status?: unknown })?.status;
  const name = e instanceof Error ? e.constructor.name : typeof e;
  return `error:${typeof status === "number" ? status : name}`.slice(0, 60) as EnStatus;
};

export async function englishWithStatus(texts: (string | null)[], deps: TranslateDeps): Promise<{ en: (string | null)[]; status: EnStatus }> {
  const out: (string | null)[] = texts.map(() => null);
  const todo = new Map<string, number[]>();
  texts.forEach((t, i) => {
    if (t == null || !t.trim()) return;
    if (saysNone(t)) {
      out[i] = "None";
      return;
    }
    todo.set(t, [...(todo.get(t) ?? []), i]);
  });
  if (!todo.size) return { en: out, status: "ok" };
  if (!deps.store) return { en: out, status: "no_store" };
  const uniq = [...todo.keys()];
  let have: (string | null)[];
  try {
    have = await deps.store.getMany(uniq.map(keyOf));
  } catch (e) {
    return { en: out, status: errorKind(e) };
  }
  const missing: string[] = [];
  uniq.forEach((t, k) => {
    if (have[k] != null) for (const i of todo.get(t)!) out[i] = have[k];
    else missing.push(t);
  });
  if (!missing.length) return { en: out, status: "ok" };
  if (!deps.translate) return { en: out, status: "no_key" };
  const month = (deps.now?.() ?? new Date()).toISOString().slice(0, 7);
  try {
    if ((await deps.store.spent(month)) >= MONTHLY_CAP_MICRO_USD) return { en: out, status: "monthly_cap" };
    const batch = missing.slice(0, MAX_TEXTS_PER_CALL);
    const { out: en, microUsd } = await deps.translate(batch);
    await deps.store.addSpend(month, Math.ceil(microUsd));
    // A wrong count could pair a translation with the wrong passage: keep none.
    if (!Array.isArray(en) || en.length !== batch.length) return { en: out, status: "error:count" };
    const keep: [string, string][] = [];
    batch.forEach((t, k) => {
      const e = en[k];
      if (typeof e === "string" && e.trim()) {
        keep.push([keyOf(t), e.trim()]);
        for (const i of todo.get(t)!) out[i] = e.trim();
      }
    });
    if (keep.length) await deps.store.setMany(keep);
    return { en: out, status: missing.length > batch.length ? "partial" : "ok" };
  } catch (e) {
    // A failed call leaves the English null; the data is served all the same.
    return { en: out, status: errorKind(e) };
  }
}

/** Micro-dollars for one call's usage. Pure. */
export function costMicroUsd(u: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null }): number {
  return (
    u.input_tokens * PRICE.input +
    u.output_tokens * PRICE.output +
    (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite +
    (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead
  );
}

function upstashStore(): TranslateDeps["store"] {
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
    return (await r.json()) as Array<{ result?: unknown; error?: unknown }>;
  };
  return {
    async getMany(keys) {
      if (!keys.length) return [];
      const [r] = await pipe([["MGET", ...keys]]);
      return ((r?.result as (string | null)[]) ?? []).map((v) => (typeof v === "string" ? v : null));
    },
    async setMany(entries) {
      await pipe(entries.map(([k, v]) => ["SET", k, v]));
    },
    async spent(month) {
      const [r] = await pipe([["GET", `edinet:en:spend:${month}`]]);
      return Number(r?.result ?? 0) || 0;
    },
    async addSpend(month, micro) {
      await pipe([["INCRBY", `edinet:en:spend:${month}`, String(micro)], ["EXPIRE", `edinet:en:spend:${month}`, String(70 * 86400)]]);
    },
  };
}

function haikuTranslate(): TranslateDeps["translate"] {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;
  return async (texts) => {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey, timeout: 40_000, maxRetries: 0 });
    const res = await client.messages.create({
      model: TRANSLATION_MODEL,
      max_tokens: 16_000,
      thinking: { type: "disabled" },
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      output_config: {
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: { en: { type: "array", items: { type: "string" } } },
            required: ["en"],
            additionalProperties: false,
          },
        },
      },
      messages: [
        {
          role: "user",
          content: `Translate each passage. Return {"en": [...]} with exactly ${texts.length} strings, in the same order.\n\n${JSON.stringify(texts)}`,
        },
      ],
    });
    const microUsd = costMicroUsd(res.usage);
    if (res.stop_reason !== "end_turn") throw Object.assign(new Error(`stop_reason ${res.stop_reason}`), { status: `stop_${res.stop_reason}` });
    const text = res.content.find((b) => b.type === "text");
    let en: unknown = null;
    try {
      en = text && text.type === "text" ? (JSON.parse(text.text) as { en?: unknown }).en : null;
    } catch {
      en = null;
    }
    return { out: Array.isArray(en) ? (en as string[]) : [], microUsd };
  };
}

export function defaultTranslateDeps(): TranslateDeps {
  return { store: upstashStore(), translate: haikuTranslate() };
}

/** Holders with purpose_en / important_proposal_en beside the originals. */
export async function withEnglish<H extends { purpose: string | null; important_proposal: string | null }>(
  groups: H[][],
  deps: TranslateDeps = defaultTranslateDeps(),
): Promise<{ groups: (H & { purpose_en: string | null; important_proposal_en: string | null })[][]; status: EnStatus }> {
  const flat = groups.flat();
  const { en, status } = await englishWithStatus(flat.flatMap((h) => [h.purpose, h.important_proposal]), deps);
  let k = 0;
  return { groups: groups.map((g) => g.map((h) => ({ ...h, purpose_en: en[k++], important_proposal_en: en[k++] }))), status };
}
