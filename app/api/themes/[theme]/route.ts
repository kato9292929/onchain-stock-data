import { NextRequest, NextResponse } from "next/server";
import { withPublicCors, corsPreflight } from "@/lib/x402-route";
import { freeMeta, recordsUpdatedAt } from "@/lib/free-notice";
import { loadRecords } from "@/lib/solana-stocks-load";
import { getSolanaStocks } from "@/lib/solana-stocks";
import { findTheme, getThemes, themeFreeBody, themeFullBody } from "@/lib/themes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/themes/{theme}            FREE — members: ticker, company, next
 *                                    earnings, next event date, Solana token
 * GET /api/themes/{theme}?view=full  FREE since 2026-12-07
 *                                    — every member's catalysts (question,
 *                                    target date, structured conditions with
 *                                    the source document), latest verdict,
 *                                    Solana mints
 *
 * An unknown theme is 404 before any challenge. Static reads only.
 */

function themeOf(req: NextRequest): string {
  const seg = new URL(req.url).pathname.split("/").filter(Boolean);
  return decodeURIComponent(seg[seg.length - 1] ?? "").toLowerCase();
}

async function load() {
  const [themes, rec, solana] = await Promise.all([
    getThemes(),
    loadRecords(),
    getSolanaStocks().catch(() => null),
  ]);
  return { themes, rec, solana, today: new Date().toISOString().slice(0, 10) };
}


export const GET = async (req: NextRequest): Promise<NextResponse> => {
  if (req.method === "OPTIONS") return corsPreflight();
  const id = themeOf(req);
  const { themes, rec, solana, today } = await load();
  const theme = findTheme(themes, id);
  if (!theme) {
    return withPublicCors(async () => NextResponse.json({ error: "theme not found", theme: id }, { status: 404 }))(req);
  }
  const full = new URL(req.url).searchParams.get("view") === "full";
  const body = full ? themeFullBody(theme, rec, solana, today) : themeFreeBody(theme, rec, solana, today);
  return withPublicCors(async () => NextResponse.json({ ...freeMeta(recordsUpdatedAt(rec)), ...body }))(req);
};

export const OPTIONS = corsPreflight;
