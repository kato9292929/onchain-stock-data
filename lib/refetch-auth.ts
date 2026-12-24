// Who may refetch a delivery (the owner's work order of 2026-12-25, C1).
//
// A refetch used to be allowed to anyone who re-sent the payment's own header. After settlement that header is
// public: the EIP-3009 authorization (from, to, value, nonce, signature) is in the transaction's calldata, and a
// Solana buyer's signed transaction is on chain. Anyone who read the chain could rebuild it and take the payer's
// delivery for free. Now the refetch must carry a fresh signature by the paying wallet over this message:
//
//   OSD refetch
//   resource: <the full URL paid for, https://osd.x402jp.com/…>
//   payment: <the payment id sent in X-Payment-Refetch>
//   time: <unix seconds>
//
// lines joined by "\n", UTF-8, no trailing newline. Sent as
//
//   X-Refetch-Signature: <time>.<signature>
//
// EVM (Base, Polygon): an EIP-191 personal_sign signature, 0x + 65 bytes hex, by the payer (authorization.from).
// Solana: an ed25519 signature of the message bytes (Phantom signMessage), base58 or base64, by the paying wallet.
// The time must be within 5 minutes of the server's clock, so an old signature cannot be used again later.
// L402 is unchanged: only the payer knows the preimage.

import { createPublicKey, verify as edVerify } from "node:crypto";
import { getBase58Encoder } from "@solana/kit";
import { verifyMessage } from "viem";

export const REFETCH_SIGNATURE_HEADER = "X-Refetch-Signature";
export const REFETCH_SIGNATURE_MAX_AGE_S = 300;

/** The message a refetch signs. Pure. */
export function refetchMessage(resource: string, paymentId: string, time: number): string {
  return ["OSD refetch", `resource: ${resource}`, `payment: ${paymentId}`, `time: ${time}`].join("\n");
}

export type RefetchAuth = { ok: true } | { ok: false; reason: string };

const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

function bytesOfSolanaSignature(s: string): Buffer | null {
  try {
    const b58 = Buffer.from(getBase58Encoder().encode(s));
    if (b58.length === 64) return b58;
  } catch {
    /* not base58 */
  }
  const b64 = Buffer.from(s, "base64");
  return b64.length === 64 ? b64 : null;
}

/** Does `signature` sign `message` with the Solana address (base58 ed25519 public key)? */
export function solanaSigned(address: string, message: string, signature: string): boolean {
  try {
    const pub = Buffer.from(getBase58Encoder().encode(address));
    const sig = bytesOfSolanaSignature(signature);
    if (pub.length !== 32 || !sig) return false;
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, pub]), format: "der", type: "spki" });
    return edVerify(null, Buffer.from(message, "utf8"), key, sig);
  } catch {
    return false;
  }
}

/** Does `signature` (EIP-191) sign `message` with the EVM address? */
export async function evmSigned(address: string, message: string, signature: string): Promise<boolean> {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address) || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
  try {
    return await verifyMessage({ address: address as `0x${string}`, message, signature: signature as `0x${string}` });
  } catch {
    return false;
  }
}

/**
 * Check a refetch's X-Refetch-Signature against the wallet that paid. `nowS`: the server's clock, unix seconds.
 */
export async function checkRefetchSignature(input: {
  header: string | null;
  resource: string;
  paymentId: string;
  payer: string;
  evm: boolean;
  nowS: number;
}): Promise<RefetchAuth> {
  const h = (input.header ?? "").trim();
  if (!h) return { ok: false, reason: `missing ${REFETCH_SIGNATURE_HEADER}` };
  const dot = h.indexOf(".");
  const time = Number(h.slice(0, dot));
  const signature = h.slice(dot + 1).trim();
  if (dot <= 0 || !Number.isInteger(time) || !signature) return { ok: false, reason: `${REFETCH_SIGNATURE_HEADER} must be <unix seconds>.<signature>` };
  if (Math.abs(input.nowS - time) > REFETCH_SIGNATURE_MAX_AGE_S) return { ok: false, reason: "the signed time is more than 5 minutes from now" };
  const message = refetchMessage(input.resource, input.paymentId, time);
  const ok = input.evm ? await evmSigned(input.payer, message, signature) : solanaSigned(input.payer, message, signature);
  return ok ? { ok: true } : { ok: false, reason: "not signed by the wallet that paid" };
}
