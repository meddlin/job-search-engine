"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, Play, Plus, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { formatAge, sourceLabel } from "@/lib/jobs/format";

import CompanySuggestions from "./CompanySuggestions";

type SourceStatus = {
  key: string;
  label: string;
  description: string;
  kind?: "ingest" | "local";
  basisUrls: string[];
  intervalMinutes: number;
  configured: boolean;
  configurationHint: string | null;
  running: boolean;
  lastRun: {
    status: string;
    startedAt: string;
    createdCount: number;
    updatedCount: number;
    closedCount: number;
    requestCount: number;
    errorMessage: string | null;
  } | null;
  nextDueAt: string | null;
};

type Company = {
  id: number;
  name: string;
  atsVendor: string;
  atsSlug: string;
  watch: boolean;
  lastPolledAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
  openPostingCount: number;
  boardUrl: string | null;
};

type BulkResult = {
  url: string;
  status: "added" | "exists" | "unrecognized" | "not_found" | "error";
  companyId?: number;
  name?: string;
  jobCount?: number;
  error?: string;
};

function bulkResultText(result: BulkResult): string {
  switch (result.status) {
    case "added":
      return `Added ${result.name} (${result.jobCount ?? 0} open postings)`;
    case "exists":
      return `${result.name} is already on your list`;
    default:
      return result.error ?? "Could not add";
  }
}

type Profile = {
  key: string;
  name: string;
  titleInclude: string[];
  titleExclude: string[];
  textExclude: string[];
  remoteTypes: string[];
  countries: string[];
  maxAgeDays: number;
  minSalary: number | null;
  enabled: boolean;
};

const REMOTE_OPTIONS = ["remote", "hybrid", "onsite", "unknown"];

function Problem({ message }: { message: string }) {
  return (
    <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
      <AlertCircle className="size-4" aria-hidden="true" />
      {message}
    </p>
  );
}

function SourcesCard() {
  const [sources, setSources] = useState<SourceStatus[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/ingest");
    if (!response.ok) return;
      const payload: { sources: SourceStatus[] } = await response.json();
      setSources(payload.sources);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const running = sources.some((source) => source.running);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [running, load]);

  const run = async (key: string) => {
    setError(null);
    const response = await fetch("/api/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source: key }),
    });
    if (!response.ok) setError(((await response.json()) as { error?: string }).error ?? "Could not start the run");
    await load();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Ingestion sources</CardTitle>
        <CardDescription>
          Only sources whose terms allow automated access are implemented. The worker (<code>npm run jobs:worker</code>)
          runs them on schedule; you can also run one now.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {error ? <Problem message={error} /> : null}
        {sources.map((source) => (
          <div key={source.key} className="flex flex-col gap-2 rounded-lg border p-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{source.label}</span>
                <Badge variant="outline">every {source.intervalMinutes >= 60 ? `${source.intervalMinutes / 60} h` : `${source.intervalMinutes} min`}</Badge>
                {source.configured ? (
                  <Badge variant="secondary">
                    <CheckCircle2 className="size-3" aria-hidden="true" /> Ready
                  </Badge>
                ) : (
                  <Badge variant="outline">Not set up</Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{source.description}</p>
              {!source.configured && source.configurationHint ? (
                <p className="text-sm">{source.configurationHint}</p>
              ) : null}
              {source.lastRun ? (
                <p className="text-sm text-muted-foreground">
                  Last run {formatAge(source.lastRun.startedAt)} ago: {source.lastRun.status}
                  {source.lastRun.status !== "running"
                    ? source.kind === "local"
                      ? ` · ${source.lastRun.createdCount} scored, ${source.lastRun.updatedCount} failed validation, ${source.lastRun.requestCount} model calls`
                      : ` · ${source.lastRun.createdCount} new, ${source.lastRun.updatedCount} updated, ${source.lastRun.closedCount} closed, ${source.lastRun.requestCount} requests`
                    : ""}
                  {source.lastRun.errorMessage ? ` · ${source.lastRun.errorMessage}` : ""}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">Never run.</p>
              )}
              {source.basisUrls.length === 0 ? (
                <p className="text-xs text-muted-foreground">Runs on this machine; contacts no website.</p>
              ) : (
              <p className="text-xs text-muted-foreground">
                Basis:{" "}
                {source.basisUrls.map((url, index) => (
                  <span key={url}>
                    {index > 0 ? ", " : ""}
                    <a href={url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
                      {new URL(url).hostname}
                    </a>
                  </span>
                ))}
              </p>
              )}
            </div>
            <Button size="sm" variant="outline" onClick={() => void run(source.key)} disabled={!source.configured || source.running}>
              {source.running ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Play data-icon="inline-start" />}
              {source.running ? "Running…" : "Run now"}
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function CompaniesCard({ version }: { version: number }) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResults, setBulkResults] = useState<BulkResult[] | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/companies");
    if (response.ok) setCompanies((await response.json()) as Company[]);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load, version]);

  const addMany = async (event: React.FormEvent) => {
    event.preventDefault();
    setBulkBusy(true);
    setBulkError(null);
    setBulkResults(null);
    try {
      const response = await fetch("/api/companies/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ urls: bulkText.split(/\s+/).filter(Boolean) }),
      });
      const body: { results?: BulkResult[]; error?: string } = await response.json();
      if (!response.ok) {
        setBulkError(body.error ?? "Could not add the companies");
        return;
      }
      const results = body.results ?? [];
      setBulkResults(results);
      setBulkText("");
      await load();
      // New boards are polled in the background; refresh until they land (about 30 s at most).
      const addedIds = new Set(results.flatMap((result) => (result.status === "added" && result.companyId ? [result.companyId] : [])));
      for (let attempt = 0; attempt < 10 && addedIds.size > 0; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const refreshed = await fetch("/api/companies");
        if (!refreshed.ok) break;
        const list = (await refreshed.json()) as Company[];
        setCompanies(list);
        if (list.filter((entry) => addedIds.has(entry.id)).every((entry) => entry.lastPolledAt)) break;
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setAdding(true);
    setMessage(null);
    try {
      const response = await fetch("/api/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, name: name || undefined }),
      });
      const body = (await response.json()) as { error?: string; company?: Company; check?: { jobCount: number } };
      if (!response.ok) {
        setMessage({ kind: "error", text: body.error ?? "Could not add the company" });
      } else {
        setMessage({
          kind: "ok",
          text: `Added ${body.company?.name}: ${body.check?.jobCount ?? 0} open postings. Pulling them now.`,
        });
        setUrl("");
        setName("");
        await load();
        // The first poll runs in the background; refresh until it lands (about 15 s at most).
        const addedId = body.company?.id;
        for (let attempt = 0; attempt < 5 && addedId; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const refreshed = await fetch("/api/companies");
          if (!refreshed.ok) break;
          const list = (await refreshed.json()) as Company[];
          setCompanies(list);
          if (list.find((entry) => entry.id === addedId)?.lastPolledAt) break;
        }
      }
    } finally {
      setAdding(false);
    }
  };

  const toggleWatch = async (company: Company, watch: boolean) => {
    setCompanies((previous) => previous.map((entry) => (entry.id === company.id ? { ...entry, watch } : entry)));
    await fetch(`/api/companies/${company.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ watch }),
    });
  };

  const remove = async (company: Company) => {
    if (!window.confirm(`Stop watching ${company.name} and remove it? Its postings stay in your history.`)) return;
    await fetch(`/api/companies/${company.id}`, { method: "DELETE" });
    await load();
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Companies you watch</CardTitle>
        <CardDescription>
          Paste a job-board link from Greenhouse, Lever, Ashby, Workable, Recruitee, Gem, Pinpoint, Teamtailor or
          Personio (for example <code>jobs.lever.co/acme</code>, <code>apply.workable.com/acme</code> or{" "}
          <code>acme.recruitee.com</code>). Recruitee and Teamtailor boards must be on the vendor&apos;s own address,
          not the company&apos;s domain. The board is checked once before it is saved, then polled about every 6 hours.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form onSubmit={(event) => void add(event)} className="flex flex-col gap-3 md:flex-row md:items-end">
          <div className="flex flex-1 flex-col gap-1.5">
            <Label htmlFor="company-url">Job-board link</Label>
            <Input
              id="company-url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://jobs.lever.co/acme"
              required
            />
          </div>
          <div className="flex flex-col gap-1.5 md:w-56">
            <Label htmlFor="company-name">Name (optional)</Label>
            <Input id="company-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Acme" />
          </div>
          <Button type="submit" disabled={adding || !url.trim()}>
            {adding ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
            Add
          </Button>
        </form>
        {message ? (
          message.kind === "error" ? (
            <Problem message={message.text} />
          ) : (
            <p className="text-sm text-muted-foreground" role="status">
              {message.text}
            </p>
          )
        ) : null}

        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="w-fit"
          onClick={() => setBulkOpen((value) => !value)}
          aria-expanded={bulkOpen}
        >
          Paste several links
        </Button>
        {bulkOpen ? (
          <form onSubmit={(event) => void addMany(event)} className="flex flex-col gap-2 rounded-lg border border-dashed p-3">
            <Label htmlFor="company-bulk">Job-board links, one per line (up to 25)</Label>
            <Textarea
              id="company-bulk"
              className="min-h-28 font-mono text-xs"
              value={bulkText}
              onChange={(event) => setBulkText(event.target.value)}
              placeholder={"https://job-boards.greenhouse.io/acme\nhttps://jobs.lever.co/globex"}
            />
            <p className="text-xs text-muted-foreground">
              Each new board is checked with one request (paced, at most one a second per site) before it is saved.
            </p>
            <Button type="submit" size="sm" className="w-fit" disabled={bulkBusy || !bulkText.trim()}>
              {bulkBusy ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Plus data-icon="inline-start" />}
              {bulkBusy ? "Checking boards…" : "Add all"}
            </Button>
            {bulkError ? <Problem message={bulkError} /> : null}
            {bulkResults ? (
              <ul className="flex flex-col gap-1 text-sm" aria-label="Bulk add results">
                {bulkResults.map((result) => (
                  <li key={result.url} className={result.status === "added" || result.status === "exists" ? "" : "text-destructive"}>
                    <span className="font-mono text-xs text-muted-foreground">{result.url}</span>: {bulkResultText(result)}
                  </li>
                ))}
              </ul>
            ) : null}
          </form>
        ) : null}

        {companies.length === 0 ? (
          <p className="text-sm text-muted-foreground">No companies yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Company</TableHead>
                <TableHead>Board</TableHead>
                <TableHead className="text-right">Open</TableHead>
                <TableHead>Last checked</TableHead>
                <TableHead>Watch</TableHead>
                <TableHead className="sr-only">Remove</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {companies.map((company) => (
                <TableRow key={company.id}>
                  <TableCell className="font-medium">{company.name}</TableCell>
                  <TableCell>
                    {company.boardUrl ? (
                      <a
                        href={company.boardUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 underline underline-offset-4"
                      >
                        {sourceLabel(company.atsVendor)} · {company.atsSlug}
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    ) : (
                      `${company.atsVendor} · ${company.atsSlug}`
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{company.openPostingCount}</TableCell>
                  <TableCell className="max-w-72 text-sm">
                    {company.lastPolledAt ? `${formatAge(company.lastPolledAt)} ago` : "Not yet"}
                    {company.lastError ? <span className="block truncate text-destructive" title={company.lastError}>{company.lastError}</span> : null}
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={company.watch}
                      onCheckedChange={(checked) => void toggleWatch(company, checked)}
                      aria-label={`Watch ${company.name}`}
                    />
                  </TableCell>
                  <TableCell>
                    <Button size="icon" variant="ghost" onClick={() => void remove(company)} aria-label={`Remove ${company.name}`}>
                      <Trash2 />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function linesToList(value: string): string[] {
  return value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function ProfileEditor({ profile, onSaved }: { profile: Profile; onSaved: () => void }) {
  const [draft, setDraft] = useState({
    titleInclude: profile.titleInclude.join("\n"),
    titleExclude: profile.titleExclude.join("\n"),
    textExclude: profile.textExclude.join("\n"),
    remoteTypes: profile.remoteTypes,
    maxAgeDays: String(profile.maxAgeDays),
    minSalary: profile.minSalary === null ? "" : String(profile.minSalary),
    enabled: profile.enabled,
  });
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    setStatus(null);
    try {
      const response = await fetch("/api/search-profiles", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          key: profile.key,
          titleInclude: linesToList(draft.titleInclude),
          titleExclude: linesToList(draft.titleExclude),
          textExclude: linesToList(draft.textExclude),
          remoteTypes: draft.remoteTypes,
          maxAgeDays: Number(draft.maxAgeDays),
          minSalary: draft.minSalary.trim() === "" ? null : Number(draft.minSalary),
          enabled: draft.enabled,
        }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) setStatus({ kind: "error", text: body.error ?? "Could not save" });
      else {
        setStatus({ kind: "ok", text: "Saved. Stored postings are being re-filtered." });
        onSaved();
      }
    } finally {
      setSaving(false);
    }
  };

  const id = (field: string) => `profile-${profile.key}-${field}`;

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{profile.name}</span>
        <div className="flex items-center gap-2">
          <Label htmlFor={id("enabled")} className="text-sm">
            Enabled
          </Label>
          <Switch
            id={id("enabled")}
            checked={draft.enabled}
            onCheckedChange={(checked) => setDraft((previous) => ({ ...previous, enabled: checked }))}
          />
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {(
          [
            ["titleInclude", "Title must match one of (regex per line)"],
            ["titleExclude", "Title must not match (regex per line)"],
            ["textExclude", "Dealbreakers in title or description (regex per line)"],
          ] as const
        ).map(([field, label]) => (
          <div key={field} className="flex flex-col gap-1.5">
            <Label htmlFor={id(field)}>{label}</Label>
            <Textarea
              id={id(field)}
              className="min-h-28 font-mono text-xs"
              value={draft[field]}
              onChange={(event) => setDraft((previous) => ({ ...previous, [field]: event.target.value }))}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-sm font-medium">Workplace</legend>
          <div className="flex flex-wrap gap-3">
            {REMOTE_OPTIONS.map((option) => (
              <label key={option} className="flex items-center gap-1.5 text-sm">
                <input
                  type="checkbox"
                  checked={draft.remoteTypes.includes(option)}
                  onChange={(event) =>
                    setDraft((previous) => ({
                      ...previous,
                      remoteTypes: event.target.checked
                        ? [...previous.remoteTypes, option]
                        : previous.remoteTypes.filter((entry) => entry !== option),
                    }))
                  }
                />
                {option === "unknown" ? "not stated" : option}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id("age")}>Max age (days)</Label>
          <Input
            id={id("age")}
            className="w-28"
            type="number"
            min={1}
            max={365}
            value={draft.maxAgeDays}
            onChange={(event) => setDraft((previous) => ({ ...previous, maxAgeDays: event.target.value }))}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={id("salary")}>Salary floor (USD/yr)</Label>
          <Input
            id={id("salary")}
            className="w-40"
            type="number"
            min={0}
            placeholder="none"
            value={draft.minSalary}
            onChange={(event) => setDraft((previous) => ({ ...previous, minSalary: event.target.value }))}
          />
        </div>
        <Button onClick={() => void save()} disabled={saving}>
          {saving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : null}
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Locations outside {profile.countries.join(", ") || "any country"} are filtered out; postings that don&apos;t state a
        location or salary are always kept.
      </p>
      {status ? (
        status.kind === "error" ? (
          <Problem message={status.text} />
        ) : (
          <p className="text-sm text-muted-foreground" role="status">
            {status.text}
          </p>
        )
      ) : null}
    </div>
  );
}

function ProfilesCard() {
  const [profiles, setProfiles] = useState<Profile[] | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/search-profiles");
    if (response.ok) setProfiles((await response.json()) as Profile[]);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Search profiles</CardTitle>
        <CardDescription>
          Deterministic filters, one profile per track. A posting reaches the review inbox when it matches at least one
          enabled profile.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {profiles === null ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          profiles.map((profile) => <ProfileEditor key={profile.key} profile={profile} onSaved={() => void load()} />)
        )}
      </CardContent>
    </Card>
  );
}

export default function SourcesPanel() {
  const [companiesVersion, setCompaniesVersion] = useState(0);
  return (
    <div className="flex flex-col gap-6">
      <SourcesCard />
      <CompanySuggestions onCompaniesChanged={() => setCompaniesVersion((version) => version + 1)} />
      <CompaniesCard version={companiesVersion} />
      <ProfilesCard />
    </div>
  );
}
