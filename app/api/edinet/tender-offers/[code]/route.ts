import { NextRequest, NextResponse } from "next/server";
import { corsPreflight, withPublicCors } from "@/lib/x402-route";
import { PUBLIC_BASE_URL } from "@/lib/x402";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/edinet/tender-offers/{code} — CLOSED (2026-12-07). Everything it sold is in /api/edinet/company/{code}
 * (same reading, same data), so this was a second door to the same content. Answered 410 before any payment is
 * asked for, so nothing is charged; the body points at the company endpoint for the same code.
 */
const gone = async (req: NextRequest): Promise<NextResponse> => {
  const code = decodeURIComponent(new URL(req.url).pathname.split("/").pop() ?? "").normalize("NFKC").trim().toUpperCase();
  const use = `${PUBLIC_BASE_URL}/api/edinet/company/${/^\d{3}[0-9A-Z]$/.test(code) ? code : "{code}"}`;
  return NextResponse.json(
    {
      error: "gone",
      message: `This endpoint was closed on 2026-12-07. The same content is in ${use} (one company, every kind, one call). Nothing was charged.`,
      use,
    },
    { status: 410 },
  );
};

export const GET = withPublicCors(gone);
export const OPTIONS = () => corsPreflight();
