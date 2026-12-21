"use client";

import { useState } from "react";
import { Check, Loader2, Plus, RotateCcw, Sparkles, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatResumeDate } from "@/lib/resume/dates";
import { TRACKS, type BankBullet, type BankRole, type BulletStatusValue, type ResumeBank, type SkillSuggestion, type TrackValue } from "@/lib/resume/types";
import { cn } from "@/lib/utils";

import { errorMessage, fetchJson } from "./api";

type Filter = "active" | BulletStatusValue;

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "active", label: "Draft + approved" },
  { key: "draft", label: "Draft" },
  { key: "approved", label: "Approved" },
  { key: "retired", label: "Retired" },
];

const STATUS_STYLE: Record<BulletStatusValue, string> = {
  draft: "bg-amber-100 text-amber-900 border-amber-200",
  approved: "bg-emerald-100 text-emerald-900 border-emerald-200",
  retired: "bg-muted text-muted-foreground",
};

function visible(bullet: BankBullet, filter: Filter): boolean {
  return filter === "active" ? bullet.status !== "retired" : bullet.status === filter;
}

function BulletRow({ bullet, onChange }: { bullet: BankBullet; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState(bullet.metricNote ?? "");
  const [suggestions, setSuggestions] = useState<SkillSuggestion[] | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [newSkill, setNewSkill] = useState("");

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fetchJson(`/api/resume-bank/bullets/${bullet.id}`, { method: "PATCH", json: body });
      await onChange();
    } catch (patchError) {
      setError(errorMessage(patchError));
    } finally {
      setBusy(false);
    }
  };

  const toggleTrack = (track: TrackValue) => {
    const tracks = bullet.tracks.includes(track) ? bullet.tracks.filter((value) => value !== track) : [...bullet.tracks, track];
    void patch({ tracks });
  };

  const suggest = async () => {
    setSuggesting(true);
    setError(null);
    try {
      const body = await fetchJson<{ suggestions: SkillSuggestion[] }>(`/api/resume-bank/bullets/${bullet.id}/skills`, { method: "POST" });
      setSuggestions(body.suggestions);
    } catch (suggestError) {
      setError(errorMessage(suggestError));
    } finally {
      setSuggesting(false);
    }
  };

  const acceptSuggestion = async (suggestion: SkillSuggestion) => {
    await patch({ addSkill: { name: suggestion.name, origin: "ollama" } });
    setSuggestions((current) => current?.filter((entry) => entry.name !== suggestion.name) ?? null);
  };

  return (
    <li className={cn("flex flex-col gap-2 rounded-md border px-3 py-2", bullet.status === "retired" && "opacity-70")} aria-busy={busy}>
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 items-start gap-2">
          <Badge variant="outline" className={cn("mt-0.5 capitalize", STATUS_STYLE[bullet.status])}>
            {bullet.status}
          </Badge>
          <p className="text-sm leading-6">{bullet.text}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {TRACKS.map((track) => (
            <Button
              key={track.key}
              size="sm"
              variant={bullet.tracks.includes(track.key) ? "secondary" : "ghost"}
              aria-pressed={bullet.tracks.includes(track.key)}
              disabled={busy}
              onClick={() => toggleTrack(track.key)}
            >
              {track.label}
            </Button>
          ))}
          {bullet.status !== "approved" ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void patch({ status: "approved" })}>
              <Check data-icon="inline-start" />
              Approve
            </Button>
          ) : null}
          {bullet.status !== "retired" ? (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void patch({ status: "retired" })}>
              Retire
            </Button>
          ) : (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void patch({ status: "draft" })}>
              <RotateCcw data-icon="inline-start" />
              Restore
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {bullet.skills.map((skill) => (
          <Badge key={skill.id} variant="secondary" className="gap-1">
            {skill.name}
            <button
              type="button"
              className="rounded-sm opacity-60 hover:opacity-100"
              aria-label={`Remove ${skill.name}`}
              disabled={busy}
              onClick={() => void patch({ removeSkillId: skill.id })}
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))}
        <form
          className="flex items-center gap-1"
          onSubmit={(event) => {
            event.preventDefault();
            if (!newSkill.trim()) return;
            void patch({ addSkill: { name: newSkill.trim(), origin: "manual" } }).then(() => setNewSkill(""));
          }}
        >
          <Input
            value={newSkill}
            onChange={(event) => setNewSkill(event.target.value)}
            placeholder="Add skill"
            aria-label="Add a skill tag"
            className="h-7 w-28 text-xs"
          />
          <Button type="submit" size="sm" variant="ghost" className="h-7 px-2" aria-label="Add skill tag" disabled={busy || !newSkill.trim()}>
            <Plus />
          </Button>
        </form>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={suggesting || busy} onClick={() => void suggest()}>
          {suggesting ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Sparkles data-icon="inline-start" />}
          Suggest skills
        </Button>
      </div>

      {suggestions ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-muted/50 px-2 py-1.5 text-xs">
          <span className="text-muted-foreground">{suggestions.length ? "Local model suggests:" : "No new skills suggested."}</span>
          {suggestions.map((suggestion) => (
            <Button
              key={suggestion.name}
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              title={`Evidence: “${suggestion.evidence}”`}
              disabled={busy}
              onClick={() => void acceptSuggestion(suggestion)}
            >
              <Plus data-icon="inline-start" />
              {suggestion.name}
              {!suggestion.known ? <span className="text-muted-foreground">(new)</span> : null}
            </Button>
          ))}
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setSuggestions(null)}>
            Dismiss
          </Button>
        </div>
      ) : null}

      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <Input
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onBlur={() => {
            if ((bullet.metricNote ?? "") !== note.trim()) void patch({ metricNote: note });
          }}
          placeholder="Metric note: where does a number in this bullet come from?"
          aria-label="Metric note"
          className="h-8 text-xs md:max-w-xl"
        />
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">
            From {bullet.sources.length} resume{bullet.sources.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-1 flex flex-col gap-1">
            {bullet.sources.map((source, index) => (
              <li key={`${source.documentId}-${index}`}>
                <span className="font-medium text-foreground">{source.filename}:</span> “{source.originalText}”
              </li>
            ))}
          </ul>
        </details>
      </div>
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function RoleCard({ role, employer, filter, onChange }: { role: BankRole; employer: string; filter: Filter; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const drafts = role.bullets.filter((bullet) => bullet.status === "draft");
  const shown = role.bullets.filter((bullet) => visible(bullet, filter));

  const approveDrafts = async () => {
    setBusy(true);
    try {
      for (const bullet of drafts) {
        await fetchJson(`/api/resume-bank/bullets/${bullet.id}`, { method: "PATCH", json: { status: "approved" } });
      }
    } finally {
      await onChange();
      setBusy(false);
    }
  };

  if (shown.length === 0 && filter !== "active") return null;
  return (
    <Card className="gap-3 py-4">
      <CardHeader className="px-4">
        <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
          <div>
            <CardTitle className="text-base">
              {role.title} · {employer}
            </CardTitle>
            <CardDescription>
              {formatResumeDate(role.startDate)} – {formatResumeDate(role.endDate)}
              {role.location ? ` · ${role.location}` : ""}
            </CardDescription>
          </div>
          {drafts.length > 1 ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void approveDrafts()}>
              {busy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Check data-icon="inline-start" />}
              Approve all {drafts.length} drafts
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="px-4">
        {shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">No bullets here.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((bullet) => (
              <BulletRow key={`${bullet.id}-${bullet.metricNote ?? ""}`} bullet={bullet} onChange={onChange} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export default function ExperienceBank({ bank, onChange }: { bank: ResumeBank | null; onChange: () => Promise<void> }) {
  const [filter, setFilter] = useState<Filter>("active");

  if (!bank) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        Loading your experience bank…
      </div>
    );
  }

  const profile = bank.profile;
  return (
    <div className="flex flex-col gap-4">
      <Card className="gap-2 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-base">{profile ? profile.name : "No profile yet"}</CardTitle>
          <CardDescription>
            {profile
              ? [profile.email, profile.phone, profile.location, ...profile.links].filter(Boolean).join(" · ")
              : "Approve an import with “Save as my profile” ticked to store your contact details."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-4 px-4 text-sm text-muted-foreground">
          <span>
            <span className="font-medium text-foreground tabular-nums">{bank.counts.approved}</span> approved
          </span>
          <span>
            <span className="font-medium text-foreground tabular-nums">{bank.counts.draft}</span> draft
          </span>
          <span>
            <span className="font-medium text-foreground tabular-nums">{bank.counts.retired}</span> retired
          </span>
          <span>Only approved bullets will be used for tailoring.</span>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter bullets">
        {FILTERS.map((entry) => (
          <Button
            key={entry.key}
            size="sm"
            variant={filter === entry.key ? "secondary" : "ghost"}
            aria-pressed={filter === entry.key}
            onClick={() => setFilter(entry.key)}
          >
            {entry.label}
          </Button>
        ))}
      </div>

      {bank.employers.length === 0 ? (
        <p className="rounded-lg border bg-card px-4 py-6 text-sm text-muted-foreground">
          Your bank is empty. Upload an old resume under “Resumes”, review the import, and approve it.
        </p>
      ) : (
        bank.employers.flatMap((employer) =>
          employer.roles.map((role) => <RoleCard key={role.id} role={role} employer={employer.name} filter={filter} onChange={onChange} />),
        )
      )}

      {bank.education.length > 0 || bank.certifications.length > 0 ? (
        <Card className="gap-2 py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-base">Education and certifications</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 px-4 text-sm">
            {bank.education.map((entry) => (
              <p key={`e${entry.id}`}>
                {[entry.studyType, entry.area].filter(Boolean).join(", ")}
                {entry.studyType || entry.area ? " — " : ""}
                {entry.institution}
                {entry.endDate ? ` (${formatResumeDate(entry.endDate)})` : ""}
              </p>
            ))}
            {bank.certifications.map((entry) => (
              <p key={`c${entry.id}`}>
                {entry.name}
                {entry.issuer ? `, ${entry.issuer}` : ""}
                {entry.date ? ` (${formatResumeDate(entry.date)})` : ""}
              </p>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
