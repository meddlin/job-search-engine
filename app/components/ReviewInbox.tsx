"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownWideNarrow,
  Check,
  Clock,
  ExternalLink,
  Inbox,
  Keyboard,
  Loader2,
  Mail,
  RefreshCw,
  SkipForward,
  Star,
  Tag,
  ThumbsDown,
  Undo2,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatAge,
  formatRemoteType,
  formatSalary,
  groupPostings,
  isEmailSource,
  sourceLabel,
} from "@/lib/jobs/format";
import { DISMISS_REASONS } from "@/lib/jobs/types";
import { fitSortKey, sortByFit, type FitDetail, type FitSummary } from "@/lib/screening/fit";
import { cn } from "@/lib/utils";

import { FitBadge, FitPanel } from "./FitPanel";

type View = "new" | "shortlisted" | "dismissed" | "all" | "label";

type Sighting = { source: string; url: string | null };

export type ReviewListItem = {
  id: number;
  title: string;
  normTitle: string;
  companyName: string;
  locationText: string | null;
  remoteType: string;
  compMin: number | null;
  compMax: number | null;
  compCurrency: string | null;
  compInterval: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  closedAt: string | null;
  triage: string;
  dismissReason: string | null;
  snoozedUntil: string | null;
  matchedProfiles: string[];
  url: string | null;
  sightings: Sighting[];
  application: { id: number } | null;
  /** Absent only in old responses; treated as "not scored yet". */
  fit?: FitSummary;
};

type PostingDetail = Omit<ReviewListItem, "fit"> & {
  descriptionHtml: string | null;
  applyUrl: string | null;
  company: { id: number; name: string; atsVendor: string; atsSlug: string } | null;
  application: { id: number; status: string | null } | null;
  fit?: FitDetail;
  evalLabel?: { label: string; reason: string | null } | null;
};

type ReviewResponse = {
  postings: ReviewListItem[];
  counts: { new: number; shortlisted: number; dismissed: number; label?: number; labeled?: number };
  profiles: Array<{ key: string; name: string; enabled: boolean }>;
};

type SourceStatus = {
  key: string;
  label: string;
  configured: boolean;
  configurationHint: string | null;
  running: boolean;
  lastSuccessAt: string | null;
};

type LastAction = { ids: number[]; label: string; kind: "triage" | "label" };

const VIEWS: Array<{ key: View; label: string }> = [
  { key: "new", label: "New" },
  { key: "shortlisted", label: "Shortlisted" },
  { key: "dismissed", label: "Dismissed" },
  { key: "all", label: "All" },
  { key: "label", label: "Label" },
];

const SORT_STORAGE_KEY = "review.sortByFit";

const REMOTE_BADGE: Record<string, string> = {
  remote: "bg-emerald-100 text-emerald-900 border-emerald-200",
  hybrid: "bg-sky-100 text-sky-900 border-sky-200",
  onsite: "bg-amber-100 text-amber-900 border-amber-200",
  unknown: "bg-muted text-muted-foreground",
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function openExternal(url: string | null | undefined) {
  if (url) window.open(url, "_blank", "noopener,noreferrer");
}

function bestLink(detail: { applyUrl?: string | null; url: string | null; sightings: Sighting[] }): string | null {
  const employer = detail.sightings.find((sighting) => !isEmailSource(sighting.source) && sighting.url);
  return employer?.url ?? detail.url ?? detail.applyUrl ?? detail.sightings.find((sighting) => sighting.url)?.url ?? null;
}

function hasScore(item: ReviewListItem): boolean {
  return item.fit?.score !== null && item.fit?.score !== undefined && (item.fit.state === "scored" || item.fit.state === "stale");
}

/** The posting whose fit a grouped row shows: the primary, or the first location that has a score. */
function fitItem(group: { primary: ReviewListItem; items: ReviewListItem[] }): ReviewListItem {
  return hasScore(group.primary) ? group.primary : (group.items.find(hasScore) ?? group.primary);
}

async function failureMessage(responses: Response[], fallback: string) {
  const failed = responses.find((response) => !response.ok);
  if (!failed) return;
  throw new Error((await failed.json().catch(() => ({}))).error ?? fallback);
}

/** Sets (body) or removes (null) the evaluation label of every posting in a group. */
async function sendLabel(ids: number[], body: Record<string, unknown> | null) {
  const responses = await Promise.all(
    ids.map((id) =>
      fetch(
        `/api/postings/${id}/label`,
        body
          ? { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
          : { method: "DELETE" },
      ),
    ),
  );
  await failureMessage(responses, "Saving the label failed");
}

export default function ReviewInbox() {
  const [view, setView] = useState<View>("new");
  const [profile, setProfile] = useState("all");
  const [data, setData] = useState<ReviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Selection follows the posting; when it leaves the list the same row position is used.
  const [selection, setSelection] = useState<{ id: number | null; index: number }>({ id: null, index: 0 });
  const [details, setDetails] = useState<Record<number, PostingDetail>>({});
  const [dismissing, setDismissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastAction, setLastAction] = useState<LastAction | null>(null);
  const [sources, setSources] = useState<SourceStatus[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [fitSort, setFitSort] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const labeling = view === "label";

  // The sort preference survives reloads.
  useEffect(() => {
    if (window.localStorage?.getItem(SORT_STORAGE_KEY) === "1") void Promise.resolve().then(() => setFitSort(true));
  }, []);
  const toggleFitSort = useCallback(() => {
    setFitSort((value) => {
      window.localStorage?.setItem(SORT_STORAGE_KEY, value ? "0" : "1");
      return !value;
    });
  }, []);

  const groups = useMemo(() => {
    const grouped = groupPostings(data?.postings ?? []);
    if (!fitSort) return grouped;
    const now = new Date();
    return sortByFit(grouped, (group) => {
      const item = fitItem(group);
      return fitSortKey(item.fit, item, now);
    });
  }, [data, fitSort]);
  const selectedIndex = useMemo(() => {
    if (groups.length === 0) return 0;
    const byId =
      selection.id === null ? -1 : groups.findIndex((group) => group.items.some((item) => item.id === selection.id));
    return byId >= 0 ? byId : Math.min(selection.index, groups.length - 1);
  }, [groups, selection]);
  const current = groups[selectedIndex] ?? null;
  const select = useCallback(
    (index: number) => setSelection({ id: groups[index]?.primary.id ?? null, index }),
    [groups],
  );
  const detailId = current ? fitItem(current).id : null;
  const detail = detailId === null ? undefined : details[detailId];
  const anyRunning = sources.some((source) => source.running);

  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/postings?view=${view}&profile=${encodeURIComponent(profile)}`);
      if (!response.ok) throw new Error((await response.json()).error ?? "Failed to load postings");
      const body = (await response.json()) as ReviewResponse;
      setData(body);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load postings");
    } finally {
      setLoading(false);
    }
  }, [view, profile]);

  const loadSources = useCallback(async () => {
    try {
      const response = await fetch("/api/ingest");
      if (!response.ok) return;
      const payload: { sources: SourceStatus[] } = await response.json();
      setSources(payload.sources);
    } catch {
      // Status is informational; the inbox still works without it.
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  useEffect(() => {
    void Promise.resolve().then(loadSources);
  }, [loadSources]);

  // While a run is in progress, poll its status and refresh the list when it ends.
  const wasRunning = useRef(false);
  useEffect(() => {
    if (!anyRunning) {
      if (wasRunning.current) {
        wasRunning.current = false;
        void Promise.resolve().then(load);
      }
      return;
    }
    wasRunning.current = true;
    const timer = setInterval(() => void loadSources(), 3000);
    return () => clearInterval(timer);
  }, [anyRunning, load, loadSources]);

  // Fetch the description and fit for the selected posting.
  useEffect(() => {
    if (detailId === null || details[detailId]) return;
    const id = detailId;
    let cancelled = false;
    void fetch(`/api/postings/${id}`)
      .then((response) => (response.ok ? response.json() : null))
      .then((body: PostingDetail | null) => {
        if (!cancelled && body) setDetails((previous) => ({ ...previous, [id]: body }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [detailId, details]);

  // Keep the selected row visible.
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex]);

  const changeView = (next: View) => {
    setView(next);
    setSelection({ id: null, index: 0 });
    setDismissing(false);
    setLoading(true);
  };

  const changeProfile = (next: string) => {
    setProfile(next);
    setSelection({ id: null, index: 0 });
    setDismissing(false);
    setLoading(true);
  };

  const patch = async (ids: number[], body: Record<string, unknown>) => {
    const responses = await Promise.all(
      ids.map((id) =>
        fetch(`/api/postings/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
      ),
    );
    await failureMessage(responses, "Update failed");
  };

  const act = useCallback(
    async (body: Record<string, unknown>, label: string, kind: LastAction["kind"] = "triage") => {
      if (!current || busy) return;
      const ids = current.items.map((item) => item.id);
      // In "All" the posting stays in the list, so keep it selected; elsewhere move on to the next row.
      setSelection({ id: view === "all" ? current.primary.id : null, index: selectedIndex });
      setBusy(true);
      setDismissing(false);
      try {
        if (kind === "label") await sendLabel(ids, body);
        else await patch(ids, body);
        setLastAction({ ids, label, kind });
        setDetails((previous) => {
          const next = { ...previous };
          for (const id of ids) delete next[id];
          return next;
        });
        await load();
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : "Update failed");
      } finally {
        setBusy(false);
      }
    },
    [busy, current, load, selectedIndex, view],
  );

  const undo = useCallback(async () => {
    if (!lastAction || busy) return;
    setBusy(true);
    try {
      if (lastAction.kind === "label") await sendLabel(lastAction.ids, null);
      else await patch(lastAction.ids, { action: "restore" });
      setLastAction(null);
      // A detail fetched while the action was in flight shows its outcome; read it again.
      setDetails((previous) => {
        const next = { ...previous };
        for (const id of lastAction.ids) delete next[id];
        return next;
      });
      await load();
    } catch (undoError) {
      setError(undoError instanceof Error ? undoError.message : "Undo failed");
    } finally {
      setBusy(false);
    }
  }, [busy, lastAction, load]);

  const runSources = async () => {
    const runnable = sources.filter((source) => source.configured && !source.running);
    if (runnable.length === 0) return;
    await Promise.all(
      runnable.map((source) =>
        fetch("/api/ingest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source: source.key }),
        }),
      ),
    );
    await loadSources();
  };

  // Keyboard triage.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      const key = event.key;

      if (dismissing) {
        const reason = DISMISS_REASONS[Number(key) - 1];
        if (reason) {
          event.preventDefault();
          if (labeling) void act({ label: "not_fit", reason: reason.key }, `Labeled not a fit: ${reason.label}`, "label");
          else void act({ action: "dismiss", reason: reason.key }, `Dismissed: ${reason.label}`);
        } else if (key === "Escape") {
          setDismissing(false);
        }
        return;
      }

      switch (key) {
        case "j":
        case "ArrowDown":
          event.preventDefault();
          select(Math.min(selectedIndex + 1, Math.max(groups.length - 1, 0)));
          break;
        case "k":
        case "ArrowUp":
          event.preventDefault();
          select(Math.max(selectedIndex - 1, 0));
          break;
        case "s":
          if (current && labeling) void act({ label: "fit" }, "Labeled a fit", "label");
          else if (current) void act({ action: "shortlist" }, "Shortlisted and added to the Kanban board");
          break;
        case "d":
          if (current) setDismissing(true);
          break;
        case "z":
          if (current && !labeling) void act({ action: "snooze", days: 3 }, "Snoozed for 3 days");
          break;
        case "f":
          toggleFitSort();
          break;
        case "o":
        case "Enter":
          if (current) openExternal(bestLink(detail ?? current.primary));
          break;
        case "u":
          void undo();
          break;
        case "r":
          void load();
          break;
        case "?":
          setShowHelp((value) => !value);
          break;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [act, current, detail, dismissing, groups.length, labeling, load, select, selectedIndex, toggleFitSort, undo]);

  const counts = data?.counts;
  const profiles = data?.profiles.filter((entry) => entry.enabled) ?? [];
  const nothingConfigured = sources.length > 0 && sources.every((source) => !source.configured);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Review views">
          {VIEWS.map((entry) => (
            <Button
              key={entry.key}
              role="tab"
              aria-selected={view === entry.key}
              size="sm"
              variant={view === entry.key ? "default" : "outline"}
              onClick={() => changeView(entry.key)}
            >
              {entry.label}
              {counts && entry.key !== "all" && counts[entry.key] !== undefined ? (
                <span className="ml-1 tabular-nums opacity-70">{counts[entry.key]}</span>
              ) : null}
            </Button>
          ))}
          <span className="mx-1 hidden w-px bg-border sm:block" aria-hidden="true" />
          <Button size="sm" variant={profile === "all" ? "secondary" : "ghost"} onClick={() => changeProfile("all")}>
            All tracks
          </Button>
          {profiles.map((entry) => (
            <Button
              key={entry.key}
              size="sm"
              variant={profile === entry.key ? "secondary" : "ghost"}
              onClick={() => changeProfile(entry.key)}
            >
              {entry.name}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant={fitSort ? "secondary" : "ghost"} onClick={toggleFitSort} aria-pressed={fitSort}>
            <ArrowDownWideNarrow data-icon="inline-start" />
            {fitSort ? "Sorted by fit" : "Sort by fit"} <kbd className="ml-1 opacity-60">f</kbd>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setShowHelp((value) => !value)} aria-expanded={showHelp}>
            <Keyboard data-icon="inline-start" />
            Shortcuts
          </Button>
          <Button size="sm" variant="outline" onClick={() => void runSources()} disabled={anyRunning || nothingConfigured}>
            {anyRunning ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <RefreshCw data-icon="inline-start" />}
            {anyRunning ? "Checking…" : "Check for new jobs"}
          </Button>
        </div>
      </div>

      {showHelp ? (
        <div className="rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Keys:</span> <kbd>j</kbd>/<kbd>k</kbd> move ·{" "}
          <kbd>s</kbd> shortlist · <kbd>d</kbd> then <kbd>1</kbd>–<kbd>7</kbd> dismiss with a reason · <kbd>z</kbd> snooze 3 days ·{" "}
          <kbd>o</kbd> open posting · <kbd>f</kbd> sort by fit · <kbd>u</kbd> undo · <kbd>r</kbd> refresh. In the Label view,{" "}
          <kbd>s</kbd> labels a fit and <kbd>d</kbd> then <kbd>1</kbd>–<kbd>7</kbd> labels not a fit.
        </div>
      ) : null}

      {labeling ? (
        <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950" role="note">
          <Tag className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            <span className="font-medium">Labeling for model evaluation.</span> <kbd>s</kbd> marks a posting a fit,{" "}
            <kbd>d</kbd> then <kbd>1</kbd>–<kbd>7</kbd> marks it not a fit with the reason, <kbd>j</kbd> skips. Labels only feed{" "}
            <code>npm run llm:eval</code>: nothing is shortlisted, dismissed or added to the Kanban board. Postings you
            shortlist or dismiss count as labels too.
            {counts?.labeled !== undefined ? ` ${counts.labeled} labeled so far.` : ""}
          </p>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          <AlertCircle className="size-4" aria-hidden="true" />
          {error}
        </div>
      ) : null}

      {lastAction ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 text-sm" role="status">
          <span>
            {lastAction.label}
            {lastAction.ids.length > 1 ? ` (${lastAction.ids.length} locations)` : ""}.
          </span>
          <Button size="sm" variant="ghost" onClick={() => void undo()} disabled={busy}>
            <Undo2 data-icon="inline-start" />
            Undo
          </Button>
        </div>
      ) : null}

      {loading ? (
        <div className="flex h-64 items-center justify-center text-muted-foreground">
          <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" /> Loading postings…
        </div>
      ) : groups.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Inbox className="size-8 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">
              {view === "new"
                ? "Nothing new to review."
                : labeling
                  ? "Nothing left to label."
                  : `No ${view === "all" ? "" : view} postings.`}
            </p>
            <p className="max-w-md text-sm text-muted-foreground">
              {nothingConfigured
                ? "Add companies to watch or connect Gmail job alerts to start collecting postings."
                : "New postings that match your search profiles show up here as sources are checked."}
            </p>
            <Button asChild size="sm" variant="outline">
              <Link href="/sources">Manage sources and filters</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div
            ref={listRef}
            className="flex max-h-[calc(100vh-14rem)] flex-col gap-1 overflow-y-auto rounded-lg border bg-card p-1"
            role="listbox"
            aria-label="Postings to review"
            aria-activedescendant={current ? `posting-${current.primary.id}` : undefined}
          >
            {groups.map((group, index) => {
              const item = group.primary;
              const fit = fitItem(group).fit;
              const salary = formatSalary(item);
              const sourceSet = [...new Set(group.items.flatMap((entry) => entry.sightings.map((sighting) => sighting.source)))];
              return (
                <div
                  key={group.key}
                  id={`posting-${item.id}`}
                  data-index={index}
                  role="option"
                  aria-selected={index === selectedIndex}
                  tabIndex={-1}
                  onClick={() => {
                    select(index);
                    setDismissing(false);
                  }}
                  className={cn(
                    "cursor-pointer rounded-md px-3 py-2 text-left transition-colors",
                    index === selectedIndex ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <FitBadge fit={fit} />
                      <p className="font-medium leading-snug">{item.title}</p>
                    </div>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatAge(item.postedAt ?? item.firstSeenAt)}
                    </span>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {item.companyName || "Unknown company"}
                    {item.locationText ? ` · ${item.locationText}` : ""}
                    {group.items.length > 1 ? ` · +${group.items.length - 1} more` : ""}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <Badge variant="outline" className={cn("text-[11px]", REMOTE_BADGE[item.remoteType] ?? REMOTE_BADGE.unknown)}>
                      {formatRemoteType(item.remoteType)}
                    </Badge>
                    {salary ? (
                      <Badge variant="outline" className="text-[11px]">
                        {salary}
                      </Badge>
                    ) : null}
                    {sourceSet.map((source) => (
                      <Badge key={source} variant="secondary" className="text-[11px]">
                        {isEmailSource(source) ? <Mail className="size-3" aria-hidden="true" /> : null}
                        {sourceLabel(source)}
                      </Badge>
                    ))}
                    {item.triage === "shortlisted" ? (
                      <Badge className="text-[11px]">Shortlisted</Badge>
                    ) : null}
                    {fit?.dealbreaker ? (
                      <Badge
                        variant="outline"
                        className="max-w-64 justify-start border-amber-300 bg-amber-50 text-[11px] text-amber-900"
                        title={fit.dealbreaker}
                      >
                        <span className="truncate">⚠ {fit.dealbreaker}</span>
                      </Badge>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          {current ? (
            <Card className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
              <CardHeader className="gap-3">
                <div className="flex flex-col gap-1">
                  <CardTitle className="text-xl leading-snug">{current.primary.title}</CardTitle>
                  <p className="text-sm text-muted-foreground">
                    {current.primary.companyName || "Unknown company"}
                    {detail?.company ? ` · watched on ${sourceLabel(detail.company.atsVendor)}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5 text-sm">
                  <Badge variant="outline" className={REMOTE_BADGE[current.primary.remoteType] ?? REMOTE_BADGE.unknown}>
                    {formatRemoteType(current.primary.remoteType)}
                  </Badge>
                  {formatSalary(current.primary) ? <Badge variant="outline">{formatSalary(current.primary)}</Badge> : null}
                  <Badge variant="outline">
                    {current.primary.postedAt ? `Posted ${formatAge(current.primary.postedAt)} ago` : `First seen ${formatAge(current.primary.firstSeenAt)} ago`}
                  </Badge>
                  {current.primary.matchedProfiles.map((key) => (
                    <Badge key={key} variant="secondary">
                      {data?.profiles.find((entry) => entry.key === key)?.name ?? key}
                    </Badge>
                  ))}
                </div>
                <p className="text-sm">
                  <span className="text-muted-foreground">Location{current.items.length > 1 ? "s" : ""}: </span>
                  {[...new Set(current.items.map((item) => item.locationText ?? "Not stated"))].join(" · ")}
                </p>

                {labeling ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void act({ label: "fit" }, "Labeled a fit", "label")} disabled={busy}>
                    <Check data-icon="inline-start" />
                    Fit <kbd className="ml-1 opacity-60">s</kbd>
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setDismissing((value) => !value)} disabled={busy} aria-expanded={dismissing}>
                    <ThumbsDown data-icon="inline-start" />
                    Not a fit <kbd className="ml-1 opacity-60">d</kbd>
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => select(Math.min(selectedIndex + 1, Math.max(groups.length - 1, 0)))}>
                    <SkipForward data-icon="inline-start" />
                    Skip <kbd className="ml-1 opacity-60">j</kbd>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openExternal(bestLink(detail ?? current.primary))}>
                    <ExternalLink data-icon="inline-start" />
                    Open posting <kbd className="ml-1 opacity-60">o</kbd>
                  </Button>
                </div>
                ) : (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => void act({ action: "shortlist" }, "Shortlisted and added to the Kanban board")} disabled={busy}>
                    <Star data-icon="inline-start" />
                    Shortlist <kbd className="ml-1 opacity-60">s</kbd>
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setDismissing((value) => !value)} disabled={busy} aria-expanded={dismissing}>
                    <X data-icon="inline-start" />
                    Dismiss <kbd className="ml-1 opacity-60">d</kbd>
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void act({ action: "snooze", days: 3 }, "Snoozed for 3 days")} disabled={busy}>
                    <Clock data-icon="inline-start" />
                    Snooze <kbd className="ml-1 opacity-60">z</kbd>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openExternal(bestLink(detail ?? current.primary))}>
                    <ExternalLink data-icon="inline-start" />
                    Open posting <kbd className="ml-1 opacity-60">o</kbd>
                  </Button>
                  {current.primary.triage !== "new" ? (
                    <Button size="sm" variant="ghost" onClick={() => void act({ action: "restore" }, "Moved back to New")} disabled={busy}>
                      <Undo2 data-icon="inline-start" />
                      Move to New
                    </Button>
                  ) : null}
                </div>
                )}

                {dismissing ? (
                  <div className="flex flex-wrap gap-2 rounded-md border border-dashed p-2" aria-label="Dismiss reason">
                    {DISMISS_REASONS.map((reason, index) => (
                      <Button
                        key={reason.key}
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          labeling
                            ? void act({ label: "not_fit", reason: reason.key }, `Labeled not a fit: ${reason.label}`, "label")
                            : void act({ action: "dismiss", reason: reason.key }, `Dismissed: ${reason.label}`)
                        }
                      >
                        <kbd className="opacity-60">{index + 1}</kbd> {reason.label}
                      </Button>
                    ))}
                  </div>
                ) : null}

                {detail?.evalLabel ? (
                  <p className="text-sm text-muted-foreground">
                    Labeled for evaluation: {detail.evalLabel.label === "fit" ? "a fit" : "not a fit"}
                    {detail.evalLabel.reason ? ` (${DISMISS_REASONS.find((reason) => reason.key === detail.evalLabel?.reason)?.label ?? detail.evalLabel.reason})` : ""}.
                  </p>
                ) : null}

                {current.primary.application ? (
                  <p className="text-sm">
                    On your{" "}
                    <Link href="/kanban" className="underline underline-offset-4">
                      Kanban board
                    </Link>
                    .
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2 text-sm">
                  {(detail?.sightings ?? current.primary.sightings)
                    .filter((sighting) => sighting.url)
                    .map((sighting) => (
                      <a
                        key={`${sighting.source}-${sighting.url}`}
                        href={sighting.url!}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="inline-flex items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
                      >
                        {isEmailSource(sighting.source) ? `Open on ${sourceLabel(sighting.source).replace(" alert", "")}` : `${sourceLabel(sighting.source)} posting`}
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    ))}
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {detail ? <FitPanel fit={detail.fit} /> : null}
                {detail === undefined ? (
                  <p className="text-sm text-muted-foreground">Loading description…</p>
                ) : detail.descriptionHtml ? (
                  // Sanitized server-side on ingest and again by the API (lib/jobs/normalize.ts).
                  <div className="job-description text-sm leading-6" dangerouslySetInnerHTML={{ __html: detail.descriptionHtml }} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No description yet. Job-alert emails only include a summary; open the posting to read it in full.
                  </p>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  );
}
