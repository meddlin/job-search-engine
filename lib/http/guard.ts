import { NextResponse } from "next/server";

// Guards for the app's state-changing API routes. The app has no login and
// listens on localhost, so any web page the user visits can try to send it
// requests. Browsers send a "simple" cross-origin POST (a form post, or a fetch
// with `Content-Type: text/plain`) without a CORS preflight, so the server has
// to refuse those itself.
//
// Mirrors `rejectCrossSite` and `readJsonBody` in `lib/resume/http.ts` on the
// resume-library branch, so the two can be merged into one helper later.

const CROSS_SITE_ERROR = "Cross-site requests are not allowed";

/**
 * Returns a 403 response when the browser marks the request cross-site
 * (`Sec-Fetch-Site: cross-site`) or when its `Origin` host differs from the
 * `Host` it was sent to; returns null when the request may go ahead.
 * Requests without either header (curl, scripts) are allowed.
 */
export function rejectCrossSite(request: Request): NextResponse | null {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site") return NextResponse.json({ error: CROSS_SITE_ERROR }, { status: 403 });
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host) {
    try {
      if (new URL(origin).host !== host) {
        return NextResponse.json({ error: CROSS_SITE_ERROR }, { status: 403 });
      }
    } catch {
      // Includes `Origin: null` (sandboxed frames, file: pages).
      return NextResponse.json({ error: "Bad Origin header" }, { status: 403 });
    }
  }
  return null;
}

export type JsonBodyResult = { ok: true; body: unknown } | { ok: false; response: NextResponse };

/**
 * Reads a JSON body, insisting on a JSON content type: a cross-site page can't
 * send `Content-Type: application/json` without a CORS preflight, which this
 * app never grants. 415 for any other content type, 400 for malformed JSON.
 */
export async function readJsonBody(request: Request): Promise<JsonBodyResult> {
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
