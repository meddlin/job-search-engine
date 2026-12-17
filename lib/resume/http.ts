import { NextResponse } from "next/server";

/**
 * The app has no login and listens on localhost, so any web page you visit
 * could try to send requests to it. Browsers label those cross-site; refuse
 * them for every request that changes resume data.
 */
export function rejectCrossSite(request: Request): NextResponse | null {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site") return NextResponse.json({ error: "Cross-site requests are not allowed" }, { status: 403 });
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) {
        return NextResponse.json({ error: "Cross-site requests are not allowed" }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "Bad Origin header" }, { status: 403 });
    }
  }
  return null;
}

/**
 * Reads a JSON body, insisting on a JSON content type (a cross-site form or
 * `text/plain` post can't send one without a CORS preflight).
 */
export async function readJsonBody(request: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    return { ok: false, response: NextResponse.json({ error: "Send JSON (Content-Type: application/json)" }, { status: 415 }) };
  }
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Body must be JSON" }, { status: 400 }) };
  }
}

/** Reads a request body, giving up (null) as soon as it exceeds `maxBytes`. */
export async function readLimitedBody(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export async function parseIdParam(params: Promise<{ id: string }>): Promise<number | null> {
  const { id } = await params;
  const value = Number(id);
  return Number.isInteger(value) && value > 0 ? value : null;
}
