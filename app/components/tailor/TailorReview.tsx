"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, Download, ExternalLink, FileText, Loader2, Lock, Pencil, Plus, ShieldAlert, Trash2, Undo2, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { formatResumeDate } from "@/lib/resume/dates";
import type {
  CoverageItem,
  ExportFormatValue,
  TailoredBulletView,
  TailoredResumeView,
  TailorPageData,
} from "@/lib/resume/tailor/types";
import { TRACKS, type TrackValue } from "@/lib/resume/types";
import { cn } from "@/lib/utils";

import { ApiError, errorMessage, fetchJson } from "../resume/api";
import { WordDiff } from "./WordDiff";

const STATUS_STYLE: Record<TailoredResumeView["status"], string> = {
  draft: "bg-amber-100 text-amber-900 border-amber-200",
  verified: "bg-sky-100 text-sky-900 border-sky-200",
  approved: "bg-emerald-100 text-emerald-900 border-emerald-200",
  exported: "bg-emerald-100 text-emerald-900 border-emerald-200",
};

const COVERAGE_STYLE: Record<CoverageItem["status"], string> = {
  covered: "bg-emerald-100 text-emerald-900 border-emerald-200",
  injectable: "bg-sky-100 text-sky-900 border-sky-200",
  gap: "bg-red-100 text-red-900 border-red-200",
};

const KIND_LABEL: Record<CoverageItem["kind"], string> = {
  required: "Required",
  preferred: "Preferred",
  responsibility: "Responsibilities",
};

const WEIGHT_LABEL: Record<CoverageItem["weightSource"], string> = {
  jd_wording: "posting's wording",
  jd_structure: "posting's heading",
  inferred: "inferred",
};

function dateRange(start: string, end: string | null): string {
  return start ? `${formatResumeDate(start)} – ${formatResumeDate(end)}` : "";
}

function ErrorBox({ error }: { error: { message: string; details: string[] } | null }) {
  if (!error) return null;
  return (
    <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100">
      <p className="font-medium">{error.message}</p>
      {error.details.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {error.details.map((detail) => (
            <li key={detail}>{detail}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function toError(error: unknown) {
  return { message: errorMessage(error), details: error instanceof ApiError ? error.details : [] };
}

// ---------------------------------------------------------------------------
// One bullet
// ---------------------------------------------------------------------------

function BulletReview({
  bullet,
  frozen,
  onDecide,
  onRemove,
}: {
  bullet: TailoredBulletView;
  frozen: boolean;
  onDecide: (body: Record<string, unknown>) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(bullet.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);
  const { verification } = bullet;
  const shown = bullet.decision === "pending" ? bullet.proposedText : bullet.text;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setEditing(false);
    } catch (actionError) {
      setError(toError(actionError));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={cn("flex flex-col gap-2 rounded-md border px-3 py-2", !verification.ok && "border-red-300")} aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <Badge variant="outline">{bullet.operation.replace("_", " ")}</Badge>
        <Badge variant="outline" className={bullet.decision === "pending" ? "border-amber-300 text-amber-900 dark:text-amber-200" : ""}>
          {bullet.decision}
        </Badge>
        {verification.ok ? (
          <Badge variant="outline" className="border-emerald-300 text-emerald-800 dark:text-emerald-200">
            <Check aria-hidden /> verified
          </Badge>
        ) : (
          <Badge variant="destructive">
            <ShieldAlert aria-hidden /> fails verifier
          </Badge>
        )}
        <span className="text-muted-foreground">
          {Math.round(verification.similarity * 100)}% from source · cites {bullet.sourceBulletIds.map((id) => `#${id}`).join(", ")}
        </span>
      </div>

      {editing ? (
        <div className="flex flex-col gap-2">
          <Textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} aria-label="Edit bullet text" />
          <p className="text-xs text-muted-foreground">Your edit is checked by the same verifier. It is saved only if it passes.</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy || !draft.trim()} onClick={() => run(() => onDecide({ decision: "edit", text: draft }))}>
              {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Save edit
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setEditing(false); setDraft(bullet.text); setError(null); }}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <WordDiff source={bullet.sourceText} tailored={shown} />
      )}

      {verification.fallback && (
        <div className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          <p className="flex items-center gap-1 font-medium">
            <AlertTriangle className="size-3.5" aria-hidden /> The reworded version failed the verifier{verification.attempts > 1 ? " twice" : ""}, so your bank&apos;s text is used.
          </p>
          {verification.rejectedText && <p className="mt-1 line-through opacity-80">{verification.rejectedText}</p>}
          <ul className="mt-1 list-disc pl-4">
            {(verification.rejected ?? []).map((violation, index) => (
              <li key={index}>{violation.message}</li>
            ))}
          </ul>
        </div>
      )}
      {!verification.ok && (
        <ul className="list-disc pl-5 text-xs text-red-800 dark:text-red-200">
          {verification.violations.map((violation, index) => (
            <li key={index}>{violation.message}</li>
          ))}
        </ul>
      )}

      <ErrorBox error={error} />

      {!frozen && !editing && (
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="sm"
            variant={bullet.decision === "accepted" ? "default" : "outline"}
            disabled={busy || bullet.decision === "accepted"}
            onClick={() => run(() => onDecide({ decision: "accept" }))}
          >
            <Check aria-hidden /> Accept
          </Button>
          <Button
            size="sm"
            variant={bullet.decision === "rejected" ? "default" : "outline"}
            disabled={busy || bullet.decision === "rejected"}
            onClick={() => run(() => onDecide({ decision: "reject" }))}
            title="Use the source text from your bank instead"
          >
            <Undo2 aria-hidden /> Reject (use source)
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { setDraft(shown); setEditing(true); }}>
            <Pencil aria-hidden /> Edit
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(onRemove)} title="Remove from this resume (your bank is not changed)">
            <Trash2 aria-hidden /> Remove
          </Button>
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

function CoveragePanel({
  resume,
  bankBullets,
  frozen,
  onAdd,
}: {
  resume: TailoredResumeView;
  bankBullets: TailorPageData["bankBullets"];
  frozen: boolean;
  onAdd: (bulletId: number) => Promise<void>;
}) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);
  const coverage = resume.coverage;
  if (!coverage) return null;

  const add = async (bulletId: number) => {
    setBusyId(bulletId);
    setError(null);
    try {
      await onAdd(bulletId);
    } catch (addError) {
      setError(toError(addError));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Coverage</CardTitle>
        <CardDescription>
          {coverage.counts.covered} covered · {coverage.counts.injectable} in your bank but not used · {coverage.counts.gap} gaps. Gaps are never written
          for you.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <ErrorBox error={error} />
        {(["required", "preferred", "responsibility"] as const).map((kind) => {
          const items = coverage.items.filter((item) => item.kind === kind);
          if (items.length === 0) return null;
          return (
            <section key={kind} className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold">{KIND_LABEL[kind]}</h3>
              <ul className="flex flex-col gap-2">
                {items.map((item) => (
                  <li key={item.requirementId} className="flex flex-col gap-1 rounded-md border px-2 py-1.5 text-sm">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className={COVERAGE_STYLE[item.status]}>
                        {item.status}
                      </Badge>
                      <span className="text-xs text-muted-foreground">weight from {WEIGHT_LABEL[item.weightSource]}</span>
                    </div>
                    <p className="leading-5">{item.text}</p>
                    {item.status === "covered" && (
                      <p className="text-xs text-muted-foreground">
                        Proven by {item.bulletIds.map((id) => `#${id}`).join(", ")} ({item.via.join(" + ")})
                      </p>
                    )}
                    {item.status === "injectable" && (
                      <ul className="flex flex-col gap-1">
                        {item.bulletIds.map((id) => (
                          <li key={id} className="flex items-start justify-between gap-2 rounded bg-muted/50 px-2 py-1 text-xs">
                            <span>
                              #{id}: {bankBullets[id]?.text ?? "(bank bullet)"}
                            </span>
                            {!frozen && (
                              <Button size="sm" variant="outline" className="h-7 px-2" disabled={busyId !== null} onClick={() => add(id)}>
                                {busyId === id ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />} Add
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {item.status === "gap" && (
                      <p className="text-xs text-red-900 dark:text-red-200">
                        Not in your bank. If true, <Link href="/resume" className="underline">add a bullet to your bank</Link> and tailor again.
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function ExportPanel({ resume, onExport }: { resume: TailoredResumeView; onExport: (format: ExportFormatValue) => Promise<void> }) {
  const [busy, setBusy] = useState<ExportFormatValue | null>(null);
  const [error, setError] = useState<{ message: string; details: string[] } | null>(null);
  const run = async (format: ExportFormatValue) => {
    setBusy(format);
    setError(null);
    try {
      await onExport(format);
    } catch (exportError) {
      setError(toError(exportError));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-md border px-3 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Lock className="size-4 text-muted-foreground" aria-hidden />
        <span className="text-sm">Approved and frozen. Files are made from this snapshot only, checked by extracting their text back, and downloaded by you. Nothing is submitted.</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {(["pdf", "docx"] as const).map((format) => (
          <Button key={format} size="sm" disabled={busy !== null} onClick={() => run(format)}>
            {busy === format ? <Loader2 className="animate-spin" aria-hidden /> : <FileText aria-hidden />} Export {format.toUpperCase()}
          </Button>
        ))}
      </div>
      <ErrorBox error={error} />
      {resume.exports.length > 0 && (
        <ul className="flex flex-col gap-2">
          {resume.exports.map((entry) => (
            <li key={entry.id} className="flex flex-col gap-1 rounded-md bg-muted/40 px-2 py-1.5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <a href={`/api/resume-exports/${entry.id}`} download={entry.filename} className="inline-flex items-center gap-1 font-medium underline">
                  <Download className="size-3.5" aria-hidden /> {entry.filename}
                </a>
                <span className="text-xs text-muted-foreground">
                  {entry.renderer} · {Math.round(entry.sizeBytes / 1024)} KB · sha256 {entry.sha256.slice(0, 12)}…
                </span>
              </div>
              <ul className="text-xs text-muted-foreground">
                {entry.roundTripReport.checks.map((check) => (
                  <li key={check.name} className="flex gap-1">
                    {check.ok ? <Check className="size-3.5 text-emerald-700" aria-label="passed" /> : <X className="size-3.5 text-red-700" aria-label="failed" />}
                    {check.detail}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

export default function TailorReview({ postingId, initialDraftId }: { postingId: number; initialDraftId: number | null }) {
  const [data, setData] = useState<TailorPageData | null>(null);
  const [draftId, setDraftId] = useState<number | null>(initialDraftId);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [track, setTrack] = useState<TrackValue>("swe");
  const [reextract, setReextract] = useState(false);
  const [tailoring, setTailoring] = useState(false);
  const [tailorError, setTailorError] = useState<{ message: string; details: string[] } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState<{ message: string; details: string[] } | null>(null);

  const load = useCallback(
    async (id: number | null) => {
      try {
        const query = id ? `?draft=${id}` : "";
        const body = await fetchJson<TailorPageData>(`/api/tailor/${postingId}${query}`);
        setData(body);
        if (body.current) setTrack(body.current.track);
        setLoadError(null);
      } catch (error) {
        setLoadError(errorMessage(error));
      }
    },
    [postingId],
  );

  useEffect(() => {
    void Promise.resolve().then(() => load(draftId));
  }, [load, draftId]);

  const current = data?.current ?? null;
  const frozen = current ? current.status === "approved" || current.status === "exported" : true;

  const chooseDraft = (id: number) => {
    setDraftId(id);
    window.history.replaceState(null, "", `/tailor/${postingId}?draft=${id}`);
  };

  const tailor = async () => {
    setTailoring(true);
    setTailorError(null);
    try {
      const result = await fetchJson<{ id: number; warnings: string[] }>(`/api/tailor/${postingId}`, { method: "POST", json: { track, reextract } });
      setWarnings(result.warnings);
      setReextract(false);
      chooseDraft(result.id);
      await load(result.id);
    } catch (error) {
      setTailorError(toError(error));
    } finally {
      setTailoring(false);
    }
  };

  const applyView = (view: TailoredResumeView) => {
    setData((previous) => (previous ? { ...previous, current: view, drafts: previous.drafts.map((draft) => (draft.id === view.id ? { ...draft, status: view.status } : draft)) } : previous));
  };

  const decide = async (bulletId: number, body: Record<string, unknown>) => {
    if (!current) return;
    applyView(await fetchJson<TailoredResumeView>(`/api/tailored-resumes/${current.id}/bullets/${bulletId}`, { method: "PATCH", json: body }));
  };
  const remove = async (bulletId: number) => {
    if (!current) return;
    applyView(await fetchJson<TailoredResumeView>(`/api/tailored-resumes/${current.id}/bullets/${bulletId}`, { method: "DELETE" }));
  };
  const addBullet = async (bulletId: number) => {
    if (!current) return;
    await fetchJson<TailoredResumeView>(`/api/tailored-resumes/${current.id}/bullets`, { method: "POST", json: { bulletId } });
    await load(current.id);
  };
  const approve = async () => {
    if (!current) return;
    setApproving(true);
    setApproveError(null);
    try {
      applyView(await fetchJson<TailoredResumeView>(`/api/tailored-resumes/${current.id}/approve`, { method: "POST", json: {} }));
    } catch (error) {
      setApproveError(toError(error));
    } finally {
      setApproving(false);
    }
  };
  const exportFile = async (format: ExportFormatValue) => {
    if (!current) return;
    await fetchJson(`/api/tailored-resumes/${current.id}/exports`, { method: "POST", json: { format } });
    await load(current.id);
  };

  if (loadError) return <ErrorBox error={{ message: loadError, details: [] }} />;
  if (!data) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
      </p>
    );
  }

  const decided = current ? current.roles.flatMap((role) => role.bullets).filter((bullet) => bullet.decision !== "pending").length : 0;
  const total = current ? current.roles.reduce((sum, role) => sum + role.bullets.length, 0) : 0;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {data.posting.title} <span className="font-normal text-muted-foreground">at {data.posting.companyName}</span>
            {data.posting.url && (
              <a href={data.posting.url} target="_blank" rel="noopener noreferrer" className="text-muted-foreground hover:text-foreground" aria-label="Open the posting">
                <ExternalLink className="size-4" aria-hidden />
              </a>
            )}
          </CardTitle>
          <CardDescription>
            A truthful resume for this job from your approved bank bullets. Your local Ollama model only picks and rewords; employers, titles and dates
            come from your bank, and every bullet is checked by code before you see it.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Track</span>
              <select
                className="h-9 rounded-md border bg-background px-2 text-sm"
                value={track}
                onChange={(event) => setTrack(event.target.value as TrackValue)}
                disabled={tailoring}
              >
                {TRACKS.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={reextract} onChange={(event) => setReextract(event.target.checked)} disabled={tailoring || data.requirements.length === 0} />
              Re-extract requirements
            </label>
            <Button onClick={tailor} disabled={tailoring || !data.posting.hasDescription}>
              {tailoring ? <Loader2 className="animate-spin" aria-hidden /> : <FileText aria-hidden />}
              {current ? "Tailor a new draft" : "Tailor resume"}
            </Button>
            {data.drafts.length > 1 && (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted-foreground">Draft</span>
                <select className="h-9 rounded-md border bg-background px-2 text-sm" value={current?.id ?? ""} onChange={(event) => chooseDraft(Number(event.target.value))}>
                  {data.drafts.map((draft) => (
                    <option key={draft.id} value={draft.id}>
                      #{draft.id} · {draft.track === "swe" ? "SWE" : "AppSec"} · {draft.status} · {draft.model} · {new Date(draft.createdAt).toLocaleString()}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {tailoring && <p className="text-sm text-muted-foreground">Running your local model: extracting requirements, scoring, rewording and verifying. This can take a few minutes.</p>}
          {!data.posting.hasDescription && <p className="text-sm text-muted-foreground">This posting has no description, so there is nothing to tailor against.</p>}
          <ErrorBox error={tailorError} />
          {data.guardFindings.length > 0 && (
            <p className="flex items-start gap-1 text-xs text-amber-900 dark:text-amber-200">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              The posting guard removed {data.guardFindings.length} suspicious item(s) from the description before any model read it:{" "}
              {data.guardFindings.map((finding) => `${finding.kind.replace("_", " ")} (“${finding.sample}”)`).join("; ")}
            </p>
          )}
          {[...warnings, ...(current?.selection?.warnings ?? [])].length > 0 && (
            <ul className="list-disc pl-5 text-xs text-muted-foreground">
              {Array.from(new Set([...warnings, ...(current?.selection?.warnings ?? [])])).map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {current && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
          <Card>
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2">
                Draft #{current.id}
                <Badge variant="outline" className={STATUS_STYLE[current.status]}>
                  {current.status}
                </Badge>
              </CardTitle>
              <CardDescription>
                {current.track === "swe" ? "SWE" : "AppSec"} track · reworded by {current.model} ({current.promptVersion}) · {decided} of {total} bullets decided
                {current.selection ? ` · ${current.selection.linesUsed}/${current.selection.lineBudget} lines, relevance by ${current.selection.scoring}, requirements by ${current.selection.extractor}` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              {!frozen && (
                <div className="flex flex-col gap-2 rounded-md border px-3 py-2">
                  {current.blockers.length > 0 ? (
                    <ul className="list-disc pl-5 text-sm text-muted-foreground">
                      {current.blockers.map((blocker) => (
                        <li key={blocker}>{blocker}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm">Every bullet is decided and verified. Approving freezes this snapshot for export.</p>
                  )}
                  <div>
                    <Button onClick={approve} disabled={approving || current.blockers.length > 0 || current.status !== "verified"}>
                      {approving ? <Loader2 className="animate-spin" aria-hidden /> : <Lock aria-hidden />} Approve and freeze
                    </Button>
                  </div>
                  <ErrorBox error={approveError} />
                </div>
              )}
              {frozen && <ExportPanel resume={current} onExport={exportFile} />}

              {current.roles.map((role) => (
                <section key={role.roleId} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-1">
                    <h3 className="font-semibold">
                      {role.title}, <span className="font-normal">{role.employer}</span>
                      {role.location ? <span className="font-normal text-muted-foreground">, {role.location}</span> : null}
                    </h3>
                    <span className="text-sm text-muted-foreground">{dateRange(role.startDate, role.endDate)}</span>
                  </div>
                  <ul className="flex flex-col gap-2">
                    {role.bullets.map((bullet) => (
                      <BulletReview
                        key={`${bullet.id}-${bullet.decision}-${bullet.text}`}
                        bullet={bullet}
                        frozen={frozen}
                        onDecide={(body) => decide(bullet.id, body)}
                        onRemove={() => remove(bullet.id)}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </CardContent>
          </Card>

          <div className="flex flex-col gap-6">
            <CoveragePanel resume={current} bankBullets={data.bankBullets} frozen={frozen} onAdd={addBullet} />
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Verifier rules</CardTitle>
                <CardDescription>From {data.rules.source}; edit that file to change them.</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-2 text-xs text-muted-foreground">
                <p>At least {Math.round(data.rules.minSimilarity * 100)}% of a bullet&apos;s wording must come from its sources.</p>
                <details>
                  <summary className="cursor-pointer">Verb inflation ({data.rules.verbInflation.length} groups)</summary>
                  <ul className="mt-1 list-disc pl-4">
                    {data.rules.verbInflation.map((group, index) => (
                      <li key={index}>
                        {group.from.includes("*") ? "always" : group.from.join(", ")} → never {group.to.join(", ")}
                      </li>
                    ))}
                  </ul>
                </details>
                <details>
                  <summary className="cursor-pointer">Scope phrases ({data.rules.scopePhrases.length})</summary>
                  <p className="mt-1">{data.rules.scopePhrases.join(", ")}</p>
                </details>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {!current && data.requirements.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Requirements found in the posting</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc pl-5 text-sm">
              {data.requirements.map((requirement) => (
                <li key={requirement.id}>
                  <span className="text-muted-foreground">{requirement.kind}:</span> {requirement.text}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
