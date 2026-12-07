import { NextRequest, NextResponse } from "next/server";
import { corsPreflight, withPublicCors } from "@/lib/x402-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/alpha/catalyst/:catalyst_id/score — CLOSED (2026-12-07), with /api/alpha/catalyst/submit.
 * Answered 410 before any payment is asked for, so nothing is charged.
 */
const gone = async (_req: NextRequest): Promise<NextResponse> =>
  NextResponse.json(
    { error: "gone", message: "This endpoint was closed on 2026-12-07. Nothing was charged." },
    { status: 410 },
  );

export const GET = withPublicCors(gone);
export const OPTIONS = () => corsPreflight();
