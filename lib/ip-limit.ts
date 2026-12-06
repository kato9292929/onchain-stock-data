/**
 * A per-IP request limit for free endpoints (fixed one-minute windows, kept per server instance in memory).
 * Not global across instances: it bounds bursts from one client, which is what keeps EDINET's own limit (429) away.
 */
const hits = new Map<string, { start: number; n: number }>();

export function clientIp(req: Request): string {
  const f = req.headers.get("x-forwarded-for");
  return (f ? f.split(",")[0] : req.headers.get("x-real-ip") ?? "unknown").trim();
}

/** true when the request is within the limit (and counts it). */
export function allow(ip: string, perMinute: number, now = Date.now()): boolean {
  const h = hits.get(ip);
  if (!h || now - h.start >= 60_000) {
    hits.set(ip, { start: now, n: 1 });
    if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start >= 60_000) hits.delete(k);
    return true;
  }
  h.n++;
  return h.n <= perMinute;
}
