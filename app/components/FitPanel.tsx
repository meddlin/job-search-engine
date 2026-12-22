"use client";

import Link from "next/link";
import { AlertTriangle, Info, ShieldAlert, Sparkles } from "lucide-react";

import { formatAge } from "@/lib/jobs/format";
import { fitBand, type FitDetail, type FitSummary } from "@/lib/screening/fit";
import type { RequirementMet, Verdict } from "@/lib/screening/types";
import { cn } from "@/lib/utils";

const BAND_CLASS: Record<Verdict, string> = {
  strong: "border-emerald-300 bg-emerald-100 text-emerald-950",
  possible: "border-sky-300 bg-sky-100 text-sky-950",
  weak: "border-amber-300 bg-amber-50 text-amber-950",
  no: "border-border bg-muted text-muted-foreground",
};

const VERDICT_LABEL: Record<Verdict, string> = {
  strong: "Strong fit",
  possible: "Possible fit",
  weak: "Weak fit",
  no: "Not a fit",
};

const TRACK_LABEL: Record<string, string> = {
  swe: "SWE",
  appsec: "AppSec",
  both: "SWE + AppSec",
  neither: "Neither track",
};

const MET: Record<RequirementMet, { symbol: string; label: string; className: string }> = {
  yes: { symbol: "✔", label: "covered", className: "border-emerald-300 bg-emerald-50 text-emerald-950" },
  partial: { symbol: "◐", label: "partly covered", className: "border-amber-300 bg-amber-50 text-amber-950" },
  no: { symbol: "✘", label: "gap", className: "border-rose-300 bg-rose-50 text-rose-950" },
};

function hasScore(fit: FitSummary | undefined): fit is FitSummary & { score: number } {
  return Boolean(fit && fit.score !== null && (fit.state === "scored" || fit.state === "stale"));
}

/** The list's fit score, or a dashed placeholder when the posting has no score. */
export function FitBadge({ fit }: { fit: FitSummary | undefined }) {
  if (hasScore(fit)) {
    const stale = fit.state === "stale";
    return (
      <span
        className={cn(
          "inline-flex h-6 min-w-8 shrink-0 items-center justify-center rounded-md border px-1.5 text-xs font-semibold tabular-nums",
          BAND_CLASS[fitBand(fit.score)],
          stale && "opacity-60",
        )}
        title={`Fit ${fit.score}${fit.verdict ? ` (${VERDICT_LABEL[fit.verdict].toLowerCase()})` : ""}${stale ? ", scored before the posting last changed" : ""}${fit.dealbreakerCount ? `, ${fit.dealbreakerCount} dealbreaker${fit.dealbreakerCount > 1 ? "s" : ""}` : ""}`}
        aria-label={`Fit ${fit.score}`}
      >
        {fit.score}
      </span>
    );
  }
  const label =
    fit?.state === "failed"
      ? "Not scored: the model's answer failed validation"
      : fit?.state === "unscreenable"
        ? "Not scored: no description yet"
        : "Not scored yet";
  return (
    <span
      className="inline-flex h-6 min-w-8 shrink-0 items-center justify-center rounded-md border border-dashed px-1.5 text-xs text-muted-foreground"
      title={label}
      aria-label={label}
    >
      –
    </span>
  );
}

function Note({ icon: Icon, children, tone = "muted" }: { icon: typeof Info; children: React.ReactNode; tone?: "muted" | "warn" }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md border px-3 py-2 text-sm",
        tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-950" : "bg-muted/40 text-muted-foreground",
      )}
      role="note"
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

function List({ title, items, className }: { title: string; items: string[]; className?: string }) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      <ul className={cn("list-disc space-y-0.5 pl-5 text-sm", className)}>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/** The detail pane's fit section: score, why it fits, concerns, dealbreakers and requirement chips. */
export function FitPanel({ fit }: { fit: FitDetail | undefined }) {
  if (!fit || fit.state === "pending") {
    return (
      <Note icon={Info}>
        <span className="font-medium text-foreground">Not scored yet.</span> Fit scoring runs with the worker (
        <code>npm run jobs:worker</code>) or <span className="font-medium">Check for new jobs</span>, newest postings
        first, on your local model.
      </Note>
    );
  }
  if (fit.state === "unscreenable") {
    return (
      <Note icon={Info}>
        <span className="font-medium text-foreground">Not scored:</span> there is no description to judge yet. Job-alert
        emails carry only a summary; the posting is scored once the employer&apos;s own listing is found.
      </Note>
    );
  }
  if (fit.state === "failed" || !fit.screen || fit.score === null) {
    return (
      <Note icon={AlertTriangle} tone="warn">
        <span className="font-medium">No score:</span> the local model&apos;s answer for this posting failed validation, so
        it isn&apos;t shown.{fit.errorMessage ? ` ${fit.errorMessage.replace(/^The model's reply failed validation: /, "Problem: ")}.` : ""}
      </Note>
    );
  }

  const { screen } = fit;
  const guard = fit.guard;
  const guardParts = guard
    ? [
        guard.hiddenElements ? `${guard.hiddenElements} hidden element${guard.hiddenElements > 1 ? "s" : ""}` : null,
        guard.invisibleChars ? `${guard.invisibleChars} invisible character${guard.invisibleChars > 1 ? "s" : ""}` : null,
        guard.droppedLines.length
          ? `${guard.droppedLines.length} instruction-shaped line${guard.droppedLines.length > 1 ? "s" : ""}`
          : null,
      ].filter(Boolean)
    : [];

  return (
    <section className="flex flex-col gap-3 rounded-lg border p-3" aria-label="Fit">
      <div className="flex items-start gap-3">
        <span
          className={cn(
            "inline-flex h-10 min-w-12 items-center justify-center rounded-md border px-2 text-lg font-semibold tabular-nums",
            BAND_CLASS[fitBand(fit.score)],
            fit.state === "stale" && "opacity-60",
          )}
        >
          {fit.score}
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="text-sm font-medium">
            {VERDICT_LABEL[screen.verdict]} · {TRACK_LABEL[screen.track] ?? screen.track}
          </p>
          {screen.oneLine ? <p className="text-sm text-muted-foreground">{screen.oneLine}</p> : null}
        </div>
      </div>

      {fit.state === "stale" ? (
        <Note icon={Info}>Scored before the posting last changed; it is scored again on the next run.</Note>
      ) : null}

      {screen.dealbreakers.length ? (
        <div className="flex flex-col gap-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <p className="flex items-center gap-1 font-medium">
            <AlertTriangle className="size-4" aria-hidden="true" /> Dealbreakers
          </p>
          <ul className="list-disc pl-5">
            {screen.dealbreakers.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <List title="Why it fits" items={screen.whyFit} />
      <List title="Concerns" items={screen.concerns} />

      {screen.mustHaves.length ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Requirements <span className="normal-case tracking-normal">✔ covered ◐ partial ✘ gap</span>
          </p>
          <ul className="flex flex-wrap gap-1.5" aria-label="Requirements">
            {screen.mustHaves.map((item) => (
              <li
                key={item.requirement}
                className={cn("rounded-md border px-2 py-0.5 text-xs", MET[item.met].className)}
                title={`${MET[item.met].label}: quoted from the posting`}
              >
                <span aria-hidden="true">{MET[item.met].symbol}</span>
                <span className="sr-only">{MET[item.met].label}: </span> {item.requirement}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {fit.candidateSource && fit.candidateSource !== "track_bullets" ? (
        <Note icon={Sparkles}>
          Scored without approved experience bullets for this track
          {fit.candidateSource === "all_bullets" ? " (bullets from your other track were used)" : ""}.{" "}
          <Link href="/resume" className="underline underline-offset-4">
            Approve bullets
          </Link>{" "}
          for better scores.
        </Note>
      ) : null}

      {guardParts.length ? (
        <details className="text-xs text-muted-foreground">
          <summary className="flex cursor-pointer items-center gap-1">
            <ShieldAlert className="size-3.5" aria-hidden="true" />
            Posting guard removed {guardParts.join(", ")} before the model read it
          </summary>
          {guard?.droppedLines.length ? (
            <ul className="mt-1 list-disc pl-5">
              {guard.droppedLines.map((line) => (
                <li key={line} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          ) : null}
        </details>
      ) : null}

      <p className="text-xs text-muted-foreground">
        Advisory score by {fit.model}
        {fit.promptVersion ? ` (${fit.promptVersion})` : ""}
        {fit.screenedAt ? ` · ${formatAge(fit.screenedAt)} ago` : ""}
        {fit.durationMs ? ` · ${(fit.durationMs / 1000).toFixed(1)} s` : ""}
        {fit.droppedRequirements ? ` · ${fit.droppedRequirements} requirement quote${fit.droppedRequirements > 1 ? "s" : ""} not found in the posting were dropped` : ""}
      </p>
    </section>
  );
}
