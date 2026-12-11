// A BOLT 11 (Lightning invoice) reader: just what the L402 seller checks before handing an invoice to a
// buyer — network, amount, payment hash, expiry, description hash, and the node it pays (the payee).
// https://github.com/lightning/bolts/blob/master/11-payment-encoding.md
import { bech32 } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2";
import { secp256k1 } from "@noble/curves/secp256k1";

export interface Bolt11 {
  /** "bc" mainnet, "tb" testnet, "bcrt" regtest, "tbs" signet. */
  network: string;
  /** Amount in millisatoshis, or null for an any-amount invoice. */
  amountMsat: bigint | null;
  /** Seconds since epoch. */
  timestamp: number;
  /** Seconds after `timestamp` (default 3600). */
  expirySeconds: number;
  /** hex, 32 bytes */
  paymentHash: string;
  /** hex, 32 bytes, or null */
  descriptionHash: string | null;
  description: string | null;
  /** The node the invoice pays: the `n` field, else recovered from the signature. Compressed pubkey, hex. */
  payee: string;
}

const MULT: Record<string, bigint> = { m: 100_000_000n, u: 100_000n, n: 100n }; // msat per unit of m/u/n BTC

function amountToMsat(s: string): bigint | null {
  if (s === "") return null;
  const m = /^(\d+)([munp]?)$/.exec(s);
  if (!m) throw new Error("bolt11: bad amount");
  const n = BigInt(m[1]);
  if (m[2] === "") return n * 100_000_000_000n; // whole BTC
  if (m[2] === "p") {
    // pico-BTC: 1 p = 0.1 msat; must be a whole msat
    if (n % 10n !== 0n) throw new Error("bolt11: sub-millisatoshi amount");
    return n / 10n;
  }
  return n * MULT[m[2]];
}

/** 5-bit words → bytes, dropping the final partial byte (BOLT 11 pads with zero bits). */
function wordsToBytes(words: number[], dropPartial = true): Uint8Array {
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const w of words) {
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
    }
    acc &= (1 << bits) - 1;
  }
  if (!dropPartial && bits > 0) out.push((acc << (8 - bits)) & 0xff);
  return Uint8Array.from(out);
}

function wordsToInt(words: number[]): number {
  return words.reduce((a, w) => a * 32 + w, 0);
}

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

export function decodeBolt11(invoice: string): Bolt11 {
  const s = invoice.trim().toLowerCase().replace(/^lightning:/, "");
  const { prefix, words } = bech32.decode(s as `${string}1${string}`, false);
  const hrp = /^ln(bcrt|bc|tbs|tb)(\d*[munp]?)$/.exec(prefix);
  if (!hrp) throw new Error("bolt11: not a Lightning invoice");
  const network = hrp[1];
  const amountMsat = amountToMsat(hrp[2]);
  if (words.length < 7 + 104) throw new Error("bolt11: too short");

  const sigWords = words.slice(words.length - 104);
  const body = words.slice(0, words.length - 104);
  const timestamp = wordsToInt(body.slice(0, 7));

  let paymentHash: string | null = null;
  let descriptionHash: string | null = null;
  let description: string | null = null;
  let payeeField: string | null = null;
  let expirySeconds = 3600;
  let i = 7;
  while (i < body.length) {
    if (i + 3 > body.length) throw new Error("bolt11: truncated field");
    const type = body[i];
    const len = body[i + 1] * 32 + body[i + 2];
    const data = body.slice(i + 3, i + 3 + len);
    if (data.length !== len) throw new Error("bolt11: truncated field");
    i += 3 + len;
    // Fields of an unexpected length are skipped, as BOLT 11 requires of a reader.
    if (type === 1 && len === 52 && paymentHash === null) paymentHash = hex(wordsToBytes(data));
    else if (type === 23 && len === 52 && descriptionHash === null) descriptionHash = hex(wordsToBytes(data));
    else if (type === 13 && description === null) description = Buffer.from(wordsToBytes(data)).toString("utf8");
    else if (type === 19 && len === 53 && payeeField === null) payeeField = hex(wordsToBytes(data));
    else if (type === 6) expirySeconds = wordsToInt(data);
  }
  if (!paymentHash) throw new Error("bolt11: no payment hash");

  // The signature covers sha256(hrp as UTF-8 || data words as bytes, zero-padded to a byte).
  const sig = wordsToBytes(sigWords);
  if (sig.length !== 65) throw new Error("bolt11: bad signature length");
  const msg = sha256(Buffer.concat([Buffer.from(prefix, "utf8"), Buffer.from(wordsToBytes(body, false))]));
  const recovery = sig[64];
  if (recovery > 3) throw new Error("bolt11: bad recovery id");
  const signature = secp256k1.Signature.fromCompact(sig.slice(0, 64)).addRecoveryBit(recovery);
  let payee: string;
  if (payeeField) {
    if (!secp256k1.verify(signature.toCompactRawBytes(), msg, Buffer.from(payeeField, "hex"), { lowS: false })) {
      throw new Error("bolt11: signature does not match the payee");
    }
    payee = payeeField;
  } else {
    payee = signature.recoverPublicKey(msg).toHex(true);
  }

  return { network, amountMsat, timestamp, expirySeconds, paymentHash, descriptionHash, description, payee };
}
