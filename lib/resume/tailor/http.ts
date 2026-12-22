import { NextResponse } from "next/server";

import { RoundTripFailedError } from "./export";
import { TailorError } from "./service";

/** Parses a positive integer route or query parameter. */
export function positiveId(value: string | null | undefined): number | null {
  if (!value || !/^\d{1,9}$/.test(value)) return null;
  const id = Number(value);
  return id > 0 ? id : null;
}

/** A JSON error response for a tailoring failure; unexpected errors are logged and hidden. */
export function tailorErrorResponse(error: unknown, fallback: string): NextResponse {
  if (error instanceof RoundTripFailedError) {
    return NextResponse.json({ error: error.message, details: error.details, report: error.report }, { status: error.status });
  }
  if (error instanceof TailorError) {
    return NextResponse.json({ error: error.message, details: error.details }, { status: error.status });
  }
  console.error("%s:", fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
