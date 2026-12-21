import { NextResponse, type NextRequest } from "next/server";

import { rejectUnknownHost } from "@/lib/http/host";

// Refuses requests whose Host isn't localhost, 127.0.0.1, [::1] or a name in
// ALLOWED_HOSTS, so a DNS-rebinding page can't read or change data. See
// lib/http/host.ts.
//
// No `config.matcher` on purpose: Proxy then runs for every route, pages,
// API routes, `_next/*` and `public/` files included.
export function proxy(request: NextRequest) {
  return rejectUnknownHost(request) ?? NextResponse.next();
}
