// x402 `exact` in USDC on Base paid with an ERC-7710 delegation, verified and settled by MetaMask's facilitator.
//
// A resource server of its own. @x402/core keeps the first facilitator that claims a (version, network, scheme), so
// on x402Server (lib/x402.ts) Base `exact` is CDP's, and CDP does not settle ERC-7710. Nothing here is registered on
// x402Server: the accepts, verify and settle of the other paid URLs are untouched.
//
// Delivery Receipts are not offered here (their payment id is the EIP-3009 nonce, which a delegation does not have);
// the 200 carries PAYMENT-RESPONSE with the transaction. A settle the facilitator reports as a success is taken as
// such (not read on chain here); one it reports as failed is read on Base when it names a transaction.
import { NextRequest, NextResponse } from "next/server";
import { HTTPFacilitatorClient, x402ResourceServer } from "@x402/core/server";
import type { FacilitatorClient, RouteConfig } from "@x402/core/server";
import type { PaymentOption } from "@x402/core/http";
import { x402ExactEvmErc7710ServerScheme } from "@metamask/x402";
import { PAYMENT_HEADERS } from "@x402jp/delivery-receipt-seller";
import {
  ASSET_BASE_USDC,
  BASE_NETWORK,
  EVM_USDC_MAX_TIMEOUT_SECONDS,
  PAY_TO_BASE_USDC,
  PUBLIC_BASE_URL,
  USDC_EIP712_EXTRA,
  reportActualResource,
  resourceUrl,
  scopeToNetworks,
  settleFailureLine,
} from "./x402";
import { withX402AndInternal } from "./x402-route";
import { baseRpcUrl, verifyEvmSettlement } from "./evm-confirm";
import { CLAIM_TTL_S, claimKey, claimStore, type ClaimStore } from "./payment-claims";
import { receiptStoreKind } from "./receipts";
import type { SettlementResult } from "./solana-confirm";

/** MetaMask's facilitator for Base mainnet (docs.metamask.com, Smart Accounts Kit, x402 seller guide). No key. */
export const METAMASK_FACILITATOR_URL = "https://tx-sentinel-base-mainnet.dev-api.cx.metamask.io/platform/v2/x402";

/** A resource server whose only facilitator is `client`, for ERC-7710 on Base. */
export function erc7710ServerWith(client: FacilitatorClient): x402ResourceServer {
  const server = new x402ResourceServer([scopeToNetworks(client, "MetaMask", (n) => n === BASE_NETWORK)]);
  server.register(BASE_NETWORK, new x402ExactEvmErc7710ServerScheme());
  reportActualResource(server);
  server.onSettleFailure(async (ctx) => {
    console.error(settleFailureLine(ctx.requirements?.network, ctx.error));
  });
  return server;
}

export const x402Erc7710Server = erc7710ServerWith(new HTTPFacilitatorClient({ url: METAMASK_FACILITATOR_URL }));

/** One accept: USDC on Base at `units`, to the wallet Base USDC is received at on every other paid URL. */
export function erc7710RouteConfig(opts: { units: string; description: string; resourcePath: string }): RouteConfig {
  const leg: PaymentOption = {
    scheme: "exact",
    network: BASE_NETWORK,
    payTo: PAY_TO_BASE_USDC,
    price: { amount: opts.units, asset: ASSET_BASE_USDC, extra: { ...USDC_EIP712_EXTRA } },
    maxTimeoutSeconds: EVM_USDC_MAX_TIMEOUT_SECONDS,
    extra: { assetTransferMethod: "erc7710" },
  };
  return { accepts: [leg], description: opts.description, mimeType: "application/json", resource: resourceUrl(opts.resourcePath) };
}

type Handler = (req: NextRequest) => Promise<NextResponse> | NextResponse;

export interface Erc7710Deps {
  server?: x402ResourceServer;
  /** One settlement, one answer. null: nothing is claimed. */
  claims?: () => ClaimStore | null;
  /** Reads a transaction the facilitator named with a failed settle. */
  confirm?: (tx: string, units: string) => Promise<SettlementResult>;
}

const confirmOnBase = (tx: string, units: string) =>
  verifyEvmSettlement(tx, { payTo: PAY_TO_BASE_USDC, asset: ASSET_BASE_USDC, amount: units }, { rpcUrl: baseRpcUrl(), attempts: 3 });

function settleOf(header: string | null): { transaction?: string } {
  if (!header) return {};
  try {
    const t = (JSON.parse(Buffer.from(header, "base64").toString("utf8")) as { transaction?: unknown }).transaction;
    return typeof t === "string" && /^0x[0-9a-fA-F]{64}$/.test(t) ? { transaction: t } : {};
  } catch {
    return {};
  }
}

export function withErc7710Paywall(
  handler: Handler,
  opts: { units: string; description: string; resourcePath: string },
  deps: Erc7710Deps = {},
): (req: NextRequest) => Promise<NextResponse> {
  const built = new WeakMap<Request, NextResponse>();
  const inner = withX402AndInternal(
    async (req) => {
      const r = await handler(req);
      if (r.status >= 200 && r.status < 300) built.set(req, r.clone() as NextResponse);
      return r;
    },
    erc7710RouteConfig(opts),
    deps.server ?? x402Erc7710Server,
  );

  /** False when this transaction already paid for an answer (a delegation is public once it is redeemed on chain). */
  const claimed = async (tx: string, resource: string): Promise<boolean> => {
    try {
      const store = deps.claims ? deps.claims() : claimStore(receiptStoreKind());
      if (!store) return true;
      return (await store.claim(claimKey(BASE_NETWORK, tx.toLowerCase()), resource, CLAIM_TTL_S)).won;
    } catch (e) {
      // Paid: a store that cannot be reached does not cost the buyer the answer.
      console.error(`[x402] erc7710 claim unavailable: ${e instanceof Error ? e.message : e}`);
      return true;
    }
  };

  /** `res` with another status and body, keeping its headers (CORS, PAYMENT-RESPONSE). */
  const answer = (res: NextResponse, status: number, body: BodyInit, set: Record<string, string>) => {
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    for (const [k, v] of Object.entries(set)) headers.set(k, v);
    return new NextResponse(body, { status, headers });
  };
  const JSON_NO_STORE = { "Content-Type": "application/json", "Cache-Control": "no-store, private" };

  return async (req) => {
    const res = await inner(req);
    if (!PAYMENT_HEADERS.some((n) => req.headers.get(n))) return res;
    const u = new URL(req.url);
    const resource = `${PUBLIC_BASE_URL}${u.pathname}${u.search}`;
    const used = () =>
      answer(res, 409, JSON.stringify({ error: "payment_used", message: "This payment was already used for an answer. Nothing new was charged." }), JSON_NO_STORE);

    if (res.status >= 200 && res.status < 300) {
      const { transaction } = settleOf(res.headers.get("PAYMENT-RESPONSE"));
      return !transaction || (await claimed(transaction, resource)) ? res : used();
    }

    // The settle failed after the answer was built (lib/x402-route asPaymentUnavailable). The facilitator may have
    // sent the transaction first, so "nothing was charged" is not known: read the transaction it named, if any.
    const body = built.get(req);
    if (res.status !== 503 || !body) return res;
    const receipt = ((await res.clone().json().catch(() => null)) as { facilitator_receipt?: string | null } | null)?.facilitator_receipt ?? null;
    const { transaction } = settleOf(receipt);
    if (transaction && receipt) {
      const seen = await (deps.confirm ?? confirmOnBase)(transaction, opts.units).catch(() => null);
      if (seen?.status === "ok") {
        if (!(await claimed(transaction, resource))) return used();
        const paid = { success: true, transaction, network: BASE_NETWORK, ...(seen.payer ? { payer: seen.payer } : {}) };
        const out = answer(res, body.status, Buffer.from(await body.clone().arrayBuffer()), {
          "Content-Type": body.headers.get("content-type") ?? "application/json",
          "Cache-Control": "no-store, private",
          "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(paid)).toString("base64"),
        });
        out.headers.delete("Retry-After");
        return out;
      }
    }
    return answer(
      res,
      503,
      JSON.stringify({
        error: "payment_unavailable",
        message:
          "The facilitator did not confirm this payment, so the data was not sent. Before paying again, check your account's USDC transfers on Base: the payment may still have gone through.",
        ...(transaction ? { transaction } : {}),
        facilitator_receipt: receipt,
      }),
      JSON_NO_STORE,
    );
  };
}
