// Shared vitest cases for routes protected by `lib/http/guard.ts`. Test-only:
// imported from route `*.test.ts` files, never from app code.
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

export const APP_HOST = "localhost:3000";
export const APP_ORIGIN = `http://${APP_HOST}`;
export const FOREIGN_ORIGIN = "https://evil.example";

export type GuardedMethod = "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Builds a request to the app at localhost:3000. A body is sent as JSON with
 * `Content-Type: application/json`; `headers` are applied last, so they can
 * override it.
 */
export function apiRequest(
  path: string,
  method: GuardedMethod,
  options: { body?: unknown; headers?: Record<string, string> } = {},
): Request {
  const headers = new Headers({ host: APP_HOST });
  if (options.body !== undefined) headers.set("content-type", "application/json");
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value);
  return new Request(new URL(path, APP_ORIGIN), {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

export interface CrossSiteGuardCase {
  method: GuardedMethod;
  path: string;
  /** Calls the route handler under test. */
  send: (request: Request) => Promise<Response>;
  /** A valid JSON body. Leave it out for a route that reads none (DELETE). */
  body?: unknown;
  /** Sets up mocks so a valid same-origin request succeeds. */
  arrange?: () => void;
  /** The mock that does the route's write; it must stay untouched when a request is refused. */
  effect: () => Mock;
  /** The status the route answers a valid same-origin request with. */
  okStatus: number;
}

/**
 * Registers the cross-site checks for one route handler: a request the browser
 * marks cross-site and one from a foreign Origin get 403, a non-JSON body gets
 * 415, all without side effects, and the app's own JSON request still works.
 */
export function describeCrossSiteGuard(testCase: CrossSiteGuardCase): void {
  const { method, path, send, body, effect, okStatus } = testCase;

  describe(`${method} ${path} cross-site protection`, () => {
    beforeEach(() => {
      vi.clearAllMocks();
      testCase.arrange?.();
    });

    it("refuses a request the browser marks Sec-Fetch-Site: cross-site", async () => {
      const response = await send(apiRequest(path, method, { body, headers: { "sec-fetch-site": "cross-site" } }));
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toEqual({ error: "Cross-site requests are not allowed" });
      expect(effect()).not.toHaveBeenCalled();
    });

    it("refuses a request whose Origin is another site", async () => {
      const response = await send(apiRequest(path, method, { body, headers: { origin: FOREIGN_ORIGIN } }));
      expect(response.status).toBe(403);
      expect(effect()).not.toHaveBeenCalled();
    });

    if (body !== undefined) {
      it("refuses a text/plain body, which browsers send cross-site without a preflight", async () => {
        const response = await send(
          apiRequest(path, method, { body, headers: { "content-type": "text/plain;charset=UTF-8" } }),
        );
        expect(response.status).toBe(415);
        expect(effect()).not.toHaveBeenCalled();
      });
    }

    it("accepts the app's own same-origin request", async () => {
      const response = await send(
        apiRequest(path, method, { body, headers: { origin: APP_ORIGIN, "sec-fetch-site": "same-origin" } }),
      );
      expect(response.status).toBe(okStatus);
      expect(effect()).toHaveBeenCalledTimes(1);
    });
  });
}
