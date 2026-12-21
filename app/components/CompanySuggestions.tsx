"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Eye, Loader2, RotateCcw, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatAge } from "@/lib/jobs/format";

type Suggestion = {
  id: number;
  displayName: string;
  status: "found" | "ambiguous";
  atsSlug: string;
  vendorLabel: string;
  boardUrl: string | null;
  alertCount: number;
  detail: string | null;
  checkedAt: string;
};

type Missed = {
  id: number;
  displayName: string;
  alertCount: number;
  tried: string[];
  checkedAt: string;
};

type SuggestionList = { suggestions: Suggestion[]; notFound: Missed[]; dismissed: number };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * Boards the alert resolver found for companies that so far appeared only in
 * your job-alert emails. Watching one polls its whole board on schedule.
 */
export default function CompanySuggestions({ onCompaniesChanged }: { onCompaniesChanged?: () => void }) {
  const [data, setData] = useState<SuggestionList | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showMissed, setShowMissed] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/company-suggestions");
    if (!response.ok) return;
    const payload: SuggestionList = await response.json();
    setData(payload);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const act = async (id: number, action: "watch" | "dismiss" | "restore") => {
    setBusyId(id);
    setError(null);
    try {
      const response = await fetch(`/api/company-suggestions/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!response.ok) {
        const body: { error?: string } = await response.json();
        setError(body.error ?? "Could not update the suggestion");
      }
      await load();
      if (action === "watch") onCompaniesChanged?.();
    } finally {
      setBusyId(null);
    }
  };

  if (!data || (data.suggestions.length === 0 && data.notFound.length === 0)) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Suggested companies</CardTitle>
        <CardDescription>
          Employer job boards found for companies that so far appeared only in your job-alert emails. Watch one to poll
          its whole board; until then only your alerted jobs are read from it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        {data.suggestions.map((suggestion) => (
          <div
            key={suggestion.id}
            className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{suggestion.displayName}</span>
                <Badge variant="outline">{plural(suggestion.alertCount, "alert job")}</Badge>
                {suggestion.status === "ambiguous" ? <Badge variant="secondary">Unconfirmed</Badge> : null}
              </div>
              <p className="text-sm text-muted-foreground">
                {suggestion.boardUrl ? (
                  <a
                    href={suggestion.boardUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 underline underline-offset-4"
                  >
                    {suggestion.vendorLabel} · {suggestion.atsSlug}
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </a>
                ) : (
                  `${suggestion.vendorLabel} · ${suggestion.atsSlug}`
                )}
                {" · "}
                {suggestion.status === "ambiguous"
                  ? "a board with this name exists, but it doesn't list your alerted titles; check it's the right company"
                  : (suggestion.detail ?? "matched your alerts")}
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void act(suggestion.id, "watch")} disabled={busyId !== null}>
                {busyId === suggestion.id ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Eye data-icon="inline-start" />}
                Watch
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void act(suggestion.id, "dismiss")}
                disabled={busyId !== null}
                aria-label={`Dismiss ${suggestion.displayName}`}
              >
                <X data-icon="inline-start" />
                Dismiss
              </Button>
            </div>
          </div>
        ))}

        {data.notFound.length > 0 ? (
          <div className="flex flex-col gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="w-fit"
              onClick={() => setShowMissed((value) => !value)}
              aria-expanded={showMissed}
            >
              {plural(data.notFound.length, "alert company")} with no board found
            </Button>
            {showMissed ? (
              <div className="flex flex-col gap-1 rounded-lg border border-dashed p-3 text-sm">
                <p className="text-muted-foreground">
                  These may use an ATS that can&apos;t be looked up by name, or a different board name. If you know the
                  board link, add it under Companies you watch. Each is looked up again after 30 days.
                </p>
                {data.notFound.map((missed) => (
                  <div key={missed.id} className="flex items-center justify-between gap-2">
                    <span>
                      {missed.displayName}{" "}
                      <span className="text-muted-foreground">
                        · {plural(missed.alertCount, "alert job")} · {missed.tried.length} names tried {formatAge(missed.checkedAt)} ago
                      </span>
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void act(missed.id, "restore")}
                      disabled={busyId !== null}
                      aria-label={`Look up ${missed.displayName} again`}
                    >
                      <RotateCcw data-icon="inline-start" />
                      Look again
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
