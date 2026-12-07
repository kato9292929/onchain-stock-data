import { NextRequest, NextResponse } from "next/server";
import { corsPreflight, withPublicCors } from "@/lib/x402-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/alpha/catalyst/submit — CLOSED (2026-12-07). It judged each buyer's own catalyst, which is
 * the closest thing on this site to individual investment advice. Answered 410 before any payment is
 * asked for, so nothing is charged. Records already submitted stay in data/external-catalysts.json.
 */
const gone = async (_req: NextRequest): Promise<NextResponse> =>
  NextResponse.json(
    { error: "gone", message: "This endpoint was closed on 2026-12-07 and no longer accepts submissions. Nothing was charged." },
    { status: 410 },
  );

export const POST = withPublicCors(gone);
export const GET = withPublicCors(gone);
export const OPTIONS = () => corsPreflight();
