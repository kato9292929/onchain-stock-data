// L402 (Lightning) for the EDINET402 routes: the challenge, the macaroon, and the check of a paid credential.
//
// Protocol: https://github.com/lightninglabs/L402/blob/master/protocol-specification.md
// Macaroon: https://github.com/lightninglabs/L402/blob/master/macaroon-spec.md
//
// - The challenge is issued only to a request that asks for it (`Authorization: L402` or `LSAT` with no
//   value). A request without that header gets the x402 402 as before, so x402 clients and crawlers never
//   make us create a Lightning invoice.
// - The invoice comes from the owner's Lightning address by LNURL-pay (LUD-16 → LUD-06); it is decoded and
//   checked (network, exact amount, expiry, description hash) before it is handed out.
// - The macaroon's identifier is the spec's version 0 (uint16 0 ‖ payment_hash ‖ token_id). Its root key is
//   derived from the server secret and the token id (HMAC), so nothing has to be stored per macaroon; the
//   secret (L402_MACAROON_SECRET) never leaves the server. First-party caveats bind it to this service, to
//   the exact path paid for (code or date included), and to an expiry 7 days out — the same 7-day refetch
//   window as the x402 Delivery Receipt.
// - Binary layout is macaroon V2 as gopkg.in/macaroon.v2 writes it (what Aperture, the reference L402
//   server, uses): field types location=1, identifier=2, verification id=4, signature=6, EOS=0.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { decodeBolt11, type Bolt11 } from "./bolt11";
import { l402PriceSats, type L402PriceKey } from "./l402-prices";

export const L402_SERVICE = "edinet402";
export const L402_REFETCH_DAYS = 7;
/** An invoice must stay payable at least this long after we hand it out. */
export const L402_MIN_INVOICE_LIFETIME_S = 120;

const PATH_CAVEAT = `${L402_SERVICE}_path`;
const VALID_UNTIL_CAVEAT = `${L402_SERVICE}_valid_until`;
const ROOT_KEY_LABEL = "osd-l402-root-key-v0";

// ── Authorization header ──────────────────────────────────────────────────────────────────────────────

export type L402Auth =
  | { kind: "none" }
  | { kind: "challenge" }
  | { kind: "credential"; macaroon: string; preimage: string }
  | { kind: "malformed"; reason: string };

/**
 * `Authorization: L402` / `LSAT` alone → a request for the challenge. With `<base64 macaroon>:<hex
 * preimage>` → a credential. Any other scheme (or no header) → none: the request is left to x402.
 */
export function parseL402Authorization(header: string | null): L402Auth {
  if (!header) return { kind: "none" };
  const m = /^\s*(L402|LSAT)(?:\s+(.*))?$/i.exec(header);
  if (!m) return { kind: "none" };
  const value = (m[2] ?? "").trim();
  if (value === "") return { kind: "challenge" };
  // Control characters → invalid (spec 5.2).
  if (/[\x00-\x1f\x7f]/.test(value)) return { kind: "malformed", reason: "control characters" };
  const colon = value.lastIndexOf(":");
  if (colon <= 0) return { kind: "malformed", reason: "expected <macaroon>:<preimage>" };
  const macaroons = value.slice(0, colon).split(",").map((s) => s.trim()).filter(Boolean);
  const preimage = value.slice(colon + 1).trim();
  if (macaroons.length !== 1) return { kind: "malformed", reason: "expected exactly one macaroon" };
  if (!/^[A-Za-z0-9+/_-]+=*$/.test(macaroons[0])) return { kind: "malformed", reason: "macaroon is not base64" };
  if (!/^[0-9a-fA-F]{64}$/.test(preimage)) return { kind: "malformed", reason: "preimage must be 32 bytes in hex" };
  return { kind: "credential", macaroon: macaroons[0], preimage: preimage.toLowerCase() };
}

// ── Macaroon (V2 binary) ──────────────────────────────────────────────────────────────────────────────

interface Macaroon {
  identifier: Buffer;
  caveats: string[];
  signature: Buffer;
}

const hmac = (key: Buffer, msg: Buffer | string) => createHmac("sha256", key).update(msg).digest();

function varint(n: number): Buffer {
  const out: number[] = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
  return Buffer.from(out);
}

const field = (type: number, data: Buffer) => Buffer.concat([Buffer.from([type]), varint(data.length), data]);
const EOS = Buffer.from([0]);

function encodeMacaroon(m: Macaroon): Buffer {
  const parts: Buffer[] = [Buffer.from([2]), field(2, m.identifier), EOS];
  for (const c of m.caveats) parts.push(field(2, Buffer.from(c, "utf8")), EOS);
  parts.push(EOS, field(6, m.signature));
  return Buffer.concat(parts);
}

/** Upper bounds for a macaroon we would mint: well above ours (~300 bytes, 3 caveats), far below abuse. */
const MAX_MACAROON_BYTES = 4096;
const MAX_CAVEATS = 32;

function decodeMacaroon(b: Buffer): Macaroon {
  if (b.length > MAX_MACAROON_BYTES) throw new Error("macaroon too large");
  let i = 0;
  // At most 3 bytes (< 2^21): no shift reaches the sign bit, so a length is never negative.
  const readVarint = () => {
    let n = 0;
    for (let k = 0; k < 3; k++) {
      if (i >= b.length) throw new Error("bad varint");
      const x = b[i++];
      n += (x & 0x7f) * 2 ** (7 * k);
      if (!(x & 0x80)) return n;
    }
    throw new Error("bad varint");
  };
  /** One section: fields until EOS. */
  const readSection = () => {
    const fields = new Map<number, Buffer>();
    for (;;) {
      if (i >= b.length) throw new Error("truncated macaroon");
      const t = b[i++];
      if (t === 0) return fields;
      const len = readVarint();
      if (len < 0 || len > b.length - i) throw new Error("truncated field");
      if (fields.has(t)) throw new Error("repeated field");
      fields.set(t, b.subarray(i, i + len));
      i += len;
    }
  };
  if (b[i++] !== 2) throw new Error("not a V2 macaroon");
  const header = readSection();
  const identifier = header.get(2);
  if (!identifier) throw new Error("no identifier");
  const caveats: string[] = [];
  for (;;) {
    if (i >= b.length) throw new Error("truncated macaroon");
    if (b[i] === 0) {
      i += 1; // end of caveats
      break;
    }
    if (caveats.length >= MAX_CAVEATS) throw new Error("too many caveats");
    const c = readSection();
    const id = c.get(2);
    if (!id) throw new Error("caveat without identifier");
    if (c.get(4)?.length) throw new Error("third-party caveat");
    caveats.push(id.toString("utf8"));
  }
  if (b[i++] !== 6) throw new Error("no signature");
  const len = readVarint();
  if (len !== 32 || len > b.length - i) throw new Error("bad signature");
  const signature = b.subarray(i, i + len);
  i += len;
  if (signature.length !== 32) throw new Error("bad signature");
  if (i < b.length && !(i === b.length - 1 && b[i] === 0)) throw new Error("trailing bytes");
  return { identifier: Buffer.from(identifier), caveats, signature: Buffer.from(signature) };
}

function rootKey(secret: Buffer, tokenId: Buffer): Buffer {
  return hmac(secret, Buffer.concat([Buffer.from(ROOT_KEY_LABEL, "utf8"), tokenId]));
}

function chain(key: Buffer, identifier: Buffer, caveats: string[]): Buffer {
  let sig = hmac(key, identifier);
  for (const c of caveats) sig = hmac(sig, Buffer.from(c, "utf8"));
  return sig;
}

/** The server secret: L402_MACAROON_SECRET, at least 32 random bytes as hex (`openssl rand -hex 32`). Never logged. */
export function l402Secret(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const v = env.L402_MACAROON_SECRET?.trim();
  if (!v || !/^[0-9a-fA-F]+$/.test(v) || v.length % 2 !== 0) return null;
  const b = Buffer.from(v, "hex");
  return b.length >= 32 ? b : null;
}

export function mintMacaroon(opts: { secret: Buffer; paymentHash: string; path: string; validUntil: number }): string {
  const tokenId = randomBytes(32);
  const version = Buffer.from([0, 0]);
  const identifier = Buffer.concat([version, Buffer.from(opts.paymentHash, "hex"), tokenId]);
  if (identifier.length !== 66) throw new Error("bad payment hash");
  const caveats = [`services=${L402_SERVICE}:0`, `${PATH_CAVEAT}=${opts.path}`, `${VALID_UNTIL_CAVEAT}=${opts.validUntil}`];
  const signature = chain(rootKey(opts.secret, tokenId), identifier, caveats);
  return encodeMacaroon({ identifier, caveats, signature }).toString("base64");
}

export type L402Verdict =
  | { ok: true; paymentHash: string; validUntil: number }
  | { ok: false; reason: string };

/**
 * A paid credential, checked in the spec's order: the HMAC chain (signature), then sha256(preimage) ==
 * payment hash, then the caveats against this request — service, the exact path, the expiry. Unknown
 * caveats are skipped (spec); ours must all be present.
 */
export function verifyCredential(opts: { secret: Buffer; macaroon: string; preimage: string; path: string; now: number }): L402Verdict {
  let m: Macaroon;
  try {
    m = decodeMacaroon(Buffer.from(opts.macaroon, "base64"));
  } catch (e) {
    return { ok: false, reason: `macaroon: ${e instanceof Error ? e.message : "unreadable"}` };
  }
  if (m.identifier.length !== 66 || m.identifier.readUInt16BE(0) !== 0) return { ok: false, reason: "unknown macaroon version" };
  const paymentHash = m.identifier.subarray(2, 34);
  const tokenId = m.identifier.subarray(34, 66);

  const expected = chain(rootKey(opts.secret, tokenId), m.identifier, m.caveats);
  if (!timingSafeEqual(expected, m.signature)) return { ok: false, reason: "signature mismatch" };

  const preimage = Buffer.from(opts.preimage, "hex");
  if (preimage.length !== 32 || !timingSafeEqual(createHash("sha256").update(preimage).digest(), paymentHash)) {
    return { ok: false, reason: "preimage does not match the payment hash" };
  }

  const byCondition = new Map<string, string[]>();
  for (const c of m.caveats) {
    const eq = c.indexOf("=");
    if (eq <= 0) continue;
    const k = c.slice(0, eq).trim();
    const list = byCondition.get(k) ?? [];
    list.push(c.slice(eq + 1).trim());
    byCondition.set(k, list);
  }
  // services: every services caveat must still name this service (attenuation can only remove).
  const services = byCondition.get("services");
  if (!services || !services.every((v) => v.split(",").some((s) => s.trim().split(":")[0] === L402_SERVICE))) {
    return { ok: false, reason: "not issued for this service" };
  }
  const paths = byCondition.get(PATH_CAVEAT);
  if (!paths || !paths.every((p) => p === opts.path)) return { ok: false, reason: "issued for a different path" };
  const untils = (byCondition.get(VALID_UNTIL_CAVEAT) ?? []).map(Number);
  if (untils.length === 0 || untils.some((u) => !Number.isFinite(u))) return { ok: false, reason: "no expiry" };
  const validUntil = Math.min(...untils);
  if (opts.now >= validUntil) return { ok: false, reason: "expired" };
  return { ok: true, paymentHash: paymentHash.toString("hex"), validUntil };
}

// ── Invoice by LNURL-pay ─────────────────────────────────────────────────────────────────────────────

/** name@domain → https://domain/.well-known/lnurlp/name (LUD-16). */
export function lnurlpUrl(address: string): string {
  const m = /^([a-z0-9\-_.+]+)@([a-z0-9\-.]+\.[a-z]{2,})$/i.exec(address.trim());
  if (!m) throw new Error("not a Lightning address");
  return `https://${m[2].toLowerCase()}/.well-known/lnurlp/${m[1].toLowerCase()}`;
}

export class InvoiceUnavailable extends Error {}

export interface IssuedInvoice {
  bolt11: string;
  decoded: Bolt11;
  expiresAt: number;
}

/**
 * Ask the Lightning address for an invoice of exactly `sats` (LUD-16 → LUD-06) and check it before use:
 * mainnet, the exact amount, a payment hash, still payable for L402_MIN_INVOICE_LIFETIME_S, and (LUD-06)
 * its description hash equal to sha256 of the metadata we were given. Anything else → InvoiceUnavailable.
 */
export async function fetchInvoice(
  address: string,
  sats: number,
  opts: { fetchImpl?: typeof fetch; now?: number } = {},
): Promise<IssuedInvoice> {
  const f = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const msat = BigInt(sats) * 1000n;
  const getJson = async (url: string) => {
    const r = await f(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!r.ok) throw new InvoiceUnavailable(`LNURL ${r.status}`);
    const j = (await r.json()) as Record<string, unknown>;
    if (j.status === "ERROR") throw new InvoiceUnavailable(`LNURL error: ${String(j.reason ?? "")}`);
    return j;
  };
  const pay = await getJson(lnurlpUrl(address));
  if (pay.tag !== "payRequest" || typeof pay.callback !== "string") throw new InvoiceUnavailable("not a payRequest");
  const min = BigInt(Number(pay.minSendable ?? 0));
  const max = BigInt(Number(pay.maxSendable ?? 0));
  if (msat < min || msat > max) throw new InvoiceUnavailable(`amount ${msat} msat outside ${min}–${max}`);
  const cb = new URL(pay.callback);
  if (cb.protocol !== "https:") throw new InvoiceUnavailable("callback is not https");
  cb.searchParams.set("amount", msat.toString());
  const res = await getJson(cb.toString());
  if (typeof res.pr !== "string") throw new InvoiceUnavailable("no invoice in the callback answer");

  let decoded: Bolt11;
  try {
    decoded = decodeBolt11(res.pr);
  } catch (e) {
    throw new InvoiceUnavailable(`unreadable invoice: ${e instanceof Error ? e.message : e}`);
  }
  if (decoded.network !== "bc") throw new InvoiceUnavailable(`invoice is for ${decoded.network}, not mainnet`);
  if (decoded.amountMsat !== msat) throw new InvoiceUnavailable(`invoice is for ${decoded.amountMsat ?? "any"} msat, asked ${msat}`);
  const expiresAt = decoded.timestamp + decoded.expirySeconds;
  if (expiresAt - now < L402_MIN_INVOICE_LIFETIME_S) throw new InvoiceUnavailable("invoice expires too soon");
  if (typeof pay.metadata === "string" && decoded.descriptionHash) {
    const want = createHash("sha256").update(pay.metadata, "utf8").digest("hex");
    if (want !== decoded.descriptionHash) throw new InvoiceUnavailable("invoice description hash does not match the metadata");
  }
  return { bolt11: res.pr, decoded, expiresAt };
}

// ── Configuration ────────────────────────────────────────────────────────────────────────────────────

export interface L402Config {
  address: string;
  secret: Buffer;
}

/** L402 is on only with both a Lightning address and a secret; otherwise every request stays on x402. */
export function l402Config(env: NodeJS.ProcessEnv = process.env): L402Config | null {
  const address = env.L402_LIGHTNING_ADDRESS?.trim();
  const secret = l402Secret(env);
  if (!address || !secret) return null;
  try {
    lnurlpUrl(address);
  } catch {
    return null;
  }
  return { address, secret };
}

/** The price advertised (discovery, docs): only while L402 is switched on, so nobody is shown a Lightning
 * price that cannot be paid. */
export function offeredSats(key: L402PriceKey, env: NodeJS.ProcessEnv = process.env): number | null {
  return l402Config(env) ? l402PriceSats(key) : null;
}

/** The challenge headers: LSAT first, then L402 (spec section 10). */
export function challengeHeaders(macaroon: string, invoice: string): [string, string][] {
  const params = `macaroon="${macaroon}", invoice="${invoice}"`;
  return [
    ["WWW-Authenticate", `LSAT ${params}`],
    ["WWW-Authenticate", `L402 ${params}`],
  ];
}
