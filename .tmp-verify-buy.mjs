import fs from "node:fs";
import { x402Client, x402HTTPClient } from "@x402/core/client";
import { registerExactSvmScheme } from "@x402/svm/exact/client";
import { createKeyPairSignerFromBytes, createKeyPairSignerFromPrivateKeyBytes, getBase58Encoder } from "@solana/kit";
const s = process.env.MAINNET_BUYER_KEYPAIR.trim();
const bytes = s.startsWith("[") ? Uint8Array.from(JSON.parse(s)) : new Uint8Array(getBase58Encoder().encode(s));
const signer = bytes.length === 64 ? await createKeyPairSignerFromBytes(bytes) : await createKeyPairSignerFromPrivateKeyBytes(bytes);
const client = new x402Client();
registerExactSvmScheme(client, { signer });
const http = new x402HTTPClient(client);
const url = process.env.URL;
let r1; for (let t = 0; t < 10; t++) { r1 = await fetch(url); if (r1.status !== 403) break; await new Promise((r) => setTimeout(r, 30000)); }
if (r1.status !== 402) { console.log("expected 402, got", r1.status); process.exit(0); }
const pr = http.getPaymentRequiredResponse((n) => r1.headers.get(n));
if (Number(pr.accepts[0].amount) > Number(process.env.MAX)) { console.log("price too high", pr.accepts[0].amount); process.exit(1); }
const r2 = await fetch(url, { headers: http.encodePaymentSignatureHeader(await http.createPaymentPayload(pr)) });
let settle = null; try { settle = http.getPaymentSettleResponse((n) => r2.headers.get(n)); } catch {}
fs.writeFileSync(process.env.OUT, JSON.stringify(JSON.parse(await r2.text()), null, 2));
console.log(r2.status, settle?.success, settle?.transaction, pr.accepts[0].amount);
