/**
 * /api/mcp answers over SSE: the 200 and its headers go out at once, and the body is the tool's result. A tool still
 * waiting when the function's 60 s run out leaves the client a 200 that never closes (seen in production, 2026-12:
 * dozens a day, all from Claude's connector, only headers sent). Two guards:
 *
 * - Every tool runs against a deadline (TOOL_DEADLINE_MS, well inside maxDuration). Past it the call answers an
 *   error result ("took too long, try again") and the stream closes. A tool that finishes in time answers as before.
 * - One log line per request and per tool call: the JSON-RPC method, the tool name (only names this server
 *   registers; anything else is "other"), how long it took and how it ended. Never the arguments or the client's IP.
 */

export const TOOL_DEADLINE_MS = 45_000;

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
type Cb = (...args: unknown[]) => unknown;
// The SDK's registerTool is generic over each tool's schema; only its name and callback are touched here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Registrar = { registerTool: (...args: any[]) => unknown };

const registered = new Set<string>();

/** The log name of a tool: one this server registered, or "other" (a client-chosen string is never logged). */
export function toolLabel(name: unknown): string {
  return typeof name === "string" && registered.has(name) ? name : "other";
}

export function mcpLog(fields: Record<string, string | number>): void {
  console.log(`[mcp] ${Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(" ")}`);
}

/** Race a tool's promise against the deadline. */
export async function withinDeadline<T>(tool: string, run: () => Promise<T>, ms = TOOL_DEADLINE_MS, now = Date.now): Promise<T | ToolResult> {
  const started = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), ms);
  });
  try {
    const out = await Promise.race([run(), late]);
    if (out === "late") {
      mcpLog({ tool, end: "deadline", ms: now() - started });
      return {
        content: [{ type: "text", text: `${tool} took longer than ${Math.round(ms / 1000)} s (a public source such as EDINET or SEC EDGAR was slow). Nothing was charged; try again in a minute.` }],
        isError: true,
      };
    }
    mcpLog({ tool, end: "ok", ms: now() - started });
    return out;
  } catch (e) {
    mcpLog({ tool, end: "error", ms: now() - started });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Make every tool registered on `server` from here on run against the deadline. */
export function guardTools<S extends Registrar>(server: S, ms = TOOL_DEADLINE_MS): S {
  const register = server.registerTool.bind(server);
  const wrapped = (name: string, config: unknown, cb: Cb) => {
    registered.add(name);
    return register(name, config, (...args: unknown[]) => withinDeadline(name, async () => cb(...args), ms));
  };
  (server as Registrar).registerTool = wrapped;
  return server;
}

/** The method and tool of a JSON-RPC body, for the log (a batch is "batch"). */
export function rpcLabel(raw: string): { method: string; tool: string } {
  try {
    const j = JSON.parse(raw) as unknown;
    if (Array.isArray(j)) return { method: "batch", tool: "-" };
    const o = j as { method?: unknown; params?: { name?: unknown }; result?: unknown; error?: unknown };
    // A JSON-RPC method is a protocol identifier, not user data: logged as is when it is a short plain name.
    const plain = /^[A-Za-z0-9_./-]{1,64}$/;
    const method = typeof o.method === "string" ? (plain.test(o.method) ? o.method : "other") : "result" in o || "error" in o ? "response" : "none";
    return { method, tool: method === "tools/call" ? toolLabel(o.params?.name) : "-" };
  } catch {
    return { method: "unparsed", tool: "-" };
  }
}

/** Log when a response's body has been sent in full (or the client went away). */
export function logWhenDone(res: Response, fields: Record<string, string | number>, started: number, now = Date.now): Response {
  if (!res.body) {
    mcpLog({ ...fields, status: res.status, end: "sent", ms: now() - started });
    return res;
  }
  const body = res.body.pipeThrough(
    new TransformStream({
      flush() {
            mcpLog({ ...fields, status: res.status, end: "sent", ms: now() - started });
      },
    }),
  );
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/**
 * `subscriptions/listen` (MCP 2026-07-28) is an SSE stream meant to stay open for change notifications. Claude's
 * connector opens one per session, and on Vercel it was cut at maxDuration (60 s) as a timeout, then reopened:
 * all of the /api/mcp timeouts in 2027-01. This server's tools never change while it runs, so nothing is lost by
 * ending the stream sooner: at LISTEN_MAX_MS the upstream is cancelled (the SDK then unsubscribes) and the response
 * closes; the client opens a new one as the spec lets it.
 */
export const LISTEN_MAX_MS = 50_000;

export function capStream(res: Response, ms = LISTEN_MAX_MS): Response {
  if (!res.body) return res;
  const reader = res.body.getReader();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setTimeout(() => {
        reader.cancel().catch(() => {});
        try {
          controller.close();
        } catch {}
      }, ms);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          clearTimeout(timer);
          controller.close();
        } else controller.enqueue(value);
      } catch {
        clearTimeout(timer);
        try {
          controller.close();
        } catch {}
      }
    },
    cancel() {
      clearTimeout(timer);
      return reader.cancel().catch(() => {});
    },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}
