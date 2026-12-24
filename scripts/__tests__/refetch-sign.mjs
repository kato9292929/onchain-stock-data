// Test helper: sign a refetch the way a buyer's wallet does (lib/refetch-auth).
import { signBytes } from "@solana/kit";
import { refetchMessage } from "../../lib/refetch-auth.ts";

const nowS = () => Math.floor(Date.now() / 1000);

/** Solana: ed25519 over the message bytes (Phantom signMessage), sent as base64. */
export async function solanaRefetchSig(keyPair, resource, paymentId, t = nowS()) {
  const sig = await signBytes(keyPair.privateKey, new TextEncoder().encode(refetchMessage(resource, paymentId, t)));
  return `${t}.${Buffer.from(sig).toString("base64")}`;
}

/** EVM: EIP-191 personal_sign by a viem account. */
export async function evmRefetchSig(account, resource, paymentId, t = nowS()) {
  return `${t}.${await account.signMessage({ message: refetchMessage(resource, paymentId, t) })}`;
}
