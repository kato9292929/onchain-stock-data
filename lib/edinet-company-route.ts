import { NextRequest, NextResponse, after } from "next/server";
import { withPublicCors } from "./x402-route";
import { SOURCE_LABEL } from "./edinet";
import { companyDigest, DigestUnavailable } from "./edinet-company-digest";

/**
 * What /api/edinet/company/:code answers, shared by its two URLs: the every-chain one
 * (app/api/edinet/company/[code]) and the ERC-7710 one (app/api/edinet/erc7710/company/[code]). Only the paywall
 * around it differs. The code is the last path segment on both.
 */
const TSE_CODE = /^[0-9][0-9A-Z]{3}$/;
const codeOf = (req: NextRequest) => decodeURIComponent(new URL(req.url).pathname.split("/").filter(Boolean).pop() ?? "").trim().toUpperCase();

/** Built once per code for a while in this instance: the 402 step starts it, the paid call reuses it. */
const built = new Map<string, { at: number; value: Promise<Awaited<ReturnType<typeof companyDigest>>> }>();
function build(code: string) {
  const hit = built.get(code);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const value = companyDigest(code);
  built.set(code, { at: Date.now(), value });
  value.catch(() => built.delete(code));
  if (built.size > 200) built.delete(built.keys().next().value!);
  return value;
}

export async function companyHandler(req: NextRequest): Promise<NextResponse> {
  const code = codeOf(req);
  try {
    const body = await build(code);
    // 4xx / 5xx cancel settlement: nothing is charged.
    if (!body) return NextResponse.json({ error: "no_documents", code, source: SOURCE_LABEL }, { status: 404 });
    return NextResponse.json(body);
  } catch (err) {
    built.delete(code);
    // EDINET did not serve a part: 502. Anything else is a fault in this code, not EDINET's: 500. Neither is charged.
    if (err instanceof DigestUnavailable) return NextResponse.json({ error: "edinet_unavailable", message: err.message, source: SOURCE_LABEL }, { status: 502 });
    console.error(`[company] ${code}:`, err);
    return NextResponse.json({ error: "internal_error", message: "This seller failed to build the answer. Nothing was charged.", code, source: SOURCE_LABEL }, { status: 500 });
  }
}

/** The GET of a company URL behind `paid`: a malformed code is 400 before any 402. */
export function companyGet(paid: (req: NextRequest) => Promise<NextResponse>) {
  return async (req: NextRequest): Promise<NextResponse> => {
    const code = codeOf(req);
    if (!TSE_CODE.test(code)) {
      return withPublicCors(async () =>
        NextResponse.json({ error: "bad_code", message: "code must be a 4-character TSE code such as 7203 or 593A", code }, { status: 400 }),
      )(req);
    }
    const res = await paid(req);
    // While the buyer signs, read the filings so the paid call answers within the payment's validity.
    if (res.status === 402) after(() => build(code).catch(() => undefined));
    return res;
  };
}
