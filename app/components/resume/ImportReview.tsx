"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, AlertTriangle, ArrowLeft, Check, Loader2, RefreshCw } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatResumeDate } from "@/lib/resume/dates";
import type {
  DraftBullet,
  DraftCertificate,
  DraftEducation,
  DraftFlag,
  DraftRole,
  DraftSkill,
  ImportApprovalInput,
  ResumeDocumentDetail,
} from "@/lib/resume/types";
import { cn } from "@/lib/utils";

import { ApiError, errorMessage, fetchJson } from "./api";

interface RoleState extends DraftRole {
  include: boolean;
  target: "new" | number;
}

interface ReviewState {
  profile: { save: boolean; name: string; email: string; phone: string; location: string; links: string };
  roles: RoleState[];
  education: DraftEducation[];
  certificates: DraftCertificate[];
  skills: DraftSkill[];
}

const FIELD_LABELS: Record<string, string> = {
  employer: "Employer",
  title: "Title",
  location: "Location",
  start: "Start",
  end: "End",
  bullets: "Bullets",
  role: "Role",
  name: "Name",
  email: "Email",
  phone: "Phone",
  links: "Links",
  institution: "School",
  studyType: "Degree",
  area: "Field",
  issuer: "Issuer",
  date: "Date",
  entry: "Entry",
};

function initialState(detail: ResumeDocumentDetail): ReviewState | null {
  const draft = detail.draft;
  if (!draft) return null;
  return {
    profile: {
      // Never offer to overwrite a saved profile by default: a later import may be older or wrong.
      save: Boolean(draft.basics.name) && !detail.hasProfile,
      name: draft.basics.name,
      email: draft.basics.email,
      phone: draft.basics.phone,
      location: draft.basics.location,
      links: draft.basics.links.join("\n"),
    },
    roles: draft.roles.map((role) => ({ ...role, include: true, target: detail.suggestedTargets[role.key] ?? "new" })),
    education: draft.education,
    certificates: draft.certificates,
    skills: draft.skills,
  };
}

function Flags({ flags, only }: { flags: DraftFlag[]; only?: string[] }) {
  const shown = only ? flags.filter((flag) => only.includes(flag.field)) : flags;
  if (shown.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {shown.map((flag, index) => (
        <li
          key={`${flag.field}-${index}`}
          className={cn(
            "flex items-start gap-1.5 text-xs",
            flag.source === "model" ? "text-sky-800" : "text-amber-800",
          )}
        >
          <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span>
            <span className="font-medium">{FIELD_LABELS[flag.field] ?? flag.field}:</span> {flag.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

function hasFlag(flags: DraftFlag[], field: string): boolean {
  return flags.some((flag) => flag.field === field);
}

function MatchBadge({ bullet }: { bullet: DraftBullet }) {
  if (bullet.match === "verbatim") {
    return <Badge className="border-emerald-200 bg-emerald-100 text-emerald-900">Verbatim</Badge>;
  }
  if (bullet.match === "near") {
    return <Badge className="border-amber-200 bg-amber-100 text-amber-900">Near-verbatim · {bullet.score.toFixed(2)}</Badge>;
  }
  return <Badge className="border-red-200 bg-red-100 text-red-900">Not in the resume · {bullet.score.toFixed(2)}</Badge>;
}

function TextField({
  id,
  label,
  value,
  onChange,
  flagged,
  disabled,
  placeholder,
  className,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  flagged?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={flagged || undefined}
        className={cn("h-8", flagged && "border-amber-400 bg-amber-50")}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

export default function ImportReview({
  id,
  onClose,
  onRerun,
  onApproved,
}: {
  id: number;
  onClose: () => void;
  onRerun: (id: number) => void;
  onApproved: (message: string) => void;
}) {
  const [detail, setDetail] = useState<ResumeDocumentDetail | null>(null);
  const [state, setState] = useState<ReviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const body = await fetchJson<ResumeDocumentDetail>(`/api/resumes/${id}`);
      setDetail(body);
      setState(initialState(body));
    } catch (loadError) {
      setError(errorMessage(loadError));
    }
  }, [id]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const updateRole = (key: string, patch: Partial<RoleState>) =>
    setState((current) => current && { ...current, roles: current.roles.map((role) => (role.key === key ? { ...role, ...patch } : role)) });
  const updateBullet = (roleKey: string, bulletKey: string, patch: Partial<DraftBullet>) =>
    setState(
      (current) =>
        current && {
          ...current,
          roles: current.roles.map((role) =>
            role.key === roleKey
              ? { ...role, bullets: role.bullets.map((bullet) => (bullet.key === bulletKey ? { ...bullet, ...patch } : bullet)) }
              : role,
          ),
        },
    );
  const updateProfile = (patch: Partial<ReviewState["profile"]>) =>
    setState((current) => current && { ...current, profile: { ...current.profile, ...patch } });

  const flagCount = useMemo(() => {
    const draft = detail?.draft;
    if (!draft) return 0;
    return (
      draft.basics.flags.length +
      draft.roles.reduce((total, role) => total + role.flags.length + role.bullets.filter((bullet) => bullet.match !== "verbatim" || bullet.novelNumbers.length > 0).length, 0) +
      draft.education.reduce((total, entry) => total + entry.flags.length, 0) +
      draft.certificates.reduce((total, entry) => total + entry.flags.length, 0) +
      draft.skills.filter((skill) => skill.flags.length > 0).length +
      draft.uncertain.length
    );
  }, [detail]);

  const roleOptionsByEmployer = useMemo(() => {
    const groups = new Map<string, ResumeDocumentDetail["roleOptions"]>();
    for (const option of detail?.roleOptions ?? []) {
      groups.set(option.employer, [...(groups.get(option.employer) ?? []), option]);
    }
    return Array.from(groups.entries());
  }, [detail]);

  const approve = async () => {
    if (!state) return;
    setSaving(true);
    setError(null);
    setDetails([]);
    const input: ImportApprovalInput = {
      profile: {
        ...state.profile,
        links: state.profile.links
          .split("\n")
          .map((link) => link.trim())
          .filter(Boolean),
      },
      roles: state.roles.map((role) => ({
        key: role.key,
        include: role.include,
        target: role.target,
        employer: role.employer,
        title: role.title,
        location: role.location,
        start: role.start,
        end: role.end,
        current: role.current,
        bullets: role.bullets.map((bullet) => ({ key: bullet.key, include: bullet.include, text: bullet.text })),
      })),
      education: state.education.map(({ key, include, institution, studyType, area, start, end }) => ({
        key,
        include,
        institution,
        studyType,
        area,
        start,
        end,
      })),
      certificates: state.certificates.map(({ key, include, name, issuer, date }) => ({ key, include, name, issuer, date })),
      skills: state.skills.filter((skill) => skill.include).map((skill) => skill.name),
    };
    try {
      const summary = await fetchJson<{ rolesCreated: number; rolesMatched: number; bulletsCreated: number; sourcesAdded: number; skillTags: number }>(
        `/api/resumes/${id}/approve`,
        { method: "POST", json: input },
      );
      onApproved(
        `Imported ${detail?.filename ?? "the resume"}: ${summary.bulletsCreated} new draft bullet${summary.bulletsCreated === 1 ? "" : "s"} ` +
          `(${summary.sourcesAdded - summary.bulletsCreated} matched existing ones), ${summary.rolesCreated} new role${summary.rolesCreated === 1 ? "" : "s"}, ` +
          `${summary.skillTags} skill tag${summary.skillTags === 1 ? "" : "s"}. Approve bullets below to make them eligible for tailoring.`,
      );
    } catch (approveError) {
      setError(errorMessage(approveError));
      setDetails(approveError instanceof ApiError ? approveError.details : []);
      setSaving(false);
    }
  };

  const header = (
    <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
      <Button size="sm" variant="ghost" className="w-fit" onClick={onClose}>
        <ArrowLeft data-icon="inline-start" />
        Back to the library
      </Button>
      {detail ? (
        <p className="text-xs text-muted-foreground">
          {detail.extractor} · {detail.llmModel ?? "no model"} · {detail.promptVersion ?? ""}
        </p>
      ) : null}
    </div>
  );

  if (!detail || !state) {
    return (
      <div className="flex flex-col gap-4">
        {header}
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : detail && !detail.draft ? (
          <p className="text-sm text-muted-foreground">This resume hasn&apos;t been structured yet.</p>
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading the import…
          </div>
        )}
      </div>
    );
  }

  const draft = detail.draft!;
  const readOnly = detail.status !== "review";
  const includedBullets = state.roles.filter((role) => role.include).reduce((total, role) => total + role.bullets.filter((bullet) => bullet.include).length, 0);

  return (
    <div className="flex flex-col gap-4">
      {header}

      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle>Review “{detail.filename}”</CardTitle>
          <CardDescription>
            Your local model structured this resume; the checks below compared every value with the resume&apos;s own text.
            Nothing is added to your bank until you approve. Bullets enter the bank as drafts.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 px-4 text-sm">
          <p className={cn("font-medium", flagCount > 0 ? "text-amber-800" : "text-emerald-800")}>
            {flagCount > 0 ? `${flagCount} thing${flagCount === 1 ? "" : "s"} to check, marked in amber.` : "Every value was found in the resume text."}
          </p>
          {draft.warnings.map((warning) => (
            <p key={warning} className="text-xs text-amber-800">
              {warning}
            </p>
          ))}
          {draft.uncertain.length > 0 ? (
            <ul className="text-xs text-sky-800">
              {draft.uncertain.map((note, index) => (
                <li key={`${note.path}-${index}`}>
                  Model unsure about <code>{note.path}</code>: {note.reason}
                </li>
              ))}
            </ul>
          ) : null}
          <details className="text-xs">
            <summary className="cursor-pointer select-none text-muted-foreground">Show the extracted text</summary>
            <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 font-mono text-xs">{detail.extractedText}</pre>
          </details>
        </CardContent>
      </Card>

      <Card className="gap-3 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-base">Contact details</CardTitle>
          <CardDescription>Word headers and footers aren&apos;t read, so contact details placed there may be missing; type them in.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 px-4">
          <div className="grid gap-3 md:grid-cols-2">
            <TextField id="p-name" label="Name" value={state.profile.name} flagged={hasFlag(draft.basics.flags, "name")} onChange={(name) => updateProfile({ name })} />
            <TextField id="p-email" label="Email" value={state.profile.email} flagged={hasFlag(draft.basics.flags, "email")} onChange={(email) => updateProfile({ email })} />
            <TextField id="p-phone" label="Phone" value={state.profile.phone} flagged={hasFlag(draft.basics.flags, "phone")} onChange={(phone) => updateProfile({ phone })} />
            <TextField
              id="p-location"
              label="Location"
              value={state.profile.location}
              flagged={hasFlag(draft.basics.flags, "location")}
              onChange={(location) => updateProfile({ location })}
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="p-links" className="text-xs">
              Links (one per line)
            </Label>
            <Textarea id="p-links" rows={2} value={state.profile.links} onChange={(event) => updateProfile({ links: event.target.value })} />
          </div>
          <Flags flags={draft.basics.flags} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={state.profile.save} onChange={(event) => updateProfile({ save: event.target.checked })} />
            {detail.hasProfile ? "Replace my saved profile with these details" : "Save as my profile"}
          </label>
        </CardContent>
      </Card>

      {state.roles.map((role) => {
        const existing = role.target !== "new";
        return (
          <Card key={role.key} className={cn("gap-3 py-4", !role.include && "opacity-60")}>
            <CardHeader className="px-4">
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                <label className="flex items-center gap-2 text-base font-semibold">
                  <input type="checkbox" checked={role.include} onChange={(event) => updateRole(role.key, { include: event.target.checked })} />
                  {role.title || "Untitled role"} · {role.employer || "Unknown employer"}
                </label>
                <div className="flex items-center gap-2">
                  <Label htmlFor={`${role.key}-target`} className="text-xs text-muted-foreground">
                    Add to
                  </Label>
                  <select
                    id={`${role.key}-target`}
                    className="h-8 rounded-md border bg-background px-2 text-sm"
                    value={String(role.target)}
                    onChange={(event) => updateRole(role.key, { target: event.target.value === "new" ? "new" : Number(event.target.value) })}
                  >
                    <option value="new">A new role</option>
                    {roleOptionsByEmployer.map(([employer, options]) => (
                      <optgroup key={employer} label={employer}>
                        {options.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.title} ({formatResumeDate(option.startDate)} – {formatResumeDate(option.endDate)})
                            {detail.suggestedTargets[role.key] === option.id ? " · same job?" : ""}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>
              {existing ? (
                <CardDescription>These bullets will be added to the existing role; its employer, title and dates stay as they are.</CardDescription>
              ) : null}
            </CardHeader>
            <CardContent className="flex flex-col gap-3 px-4">
              <div className="grid gap-3 md:grid-cols-3">
                <TextField id={`${role.key}-employer`} label="Employer" value={role.employer} disabled={existing} flagged={hasFlag(role.flags, "employer")} onChange={(employer) => updateRole(role.key, { employer })} />
                <TextField id={`${role.key}-title`} label="Title" value={role.title} disabled={existing} flagged={hasFlag(role.flags, "title")} onChange={(title) => updateRole(role.key, { title })} />
                <TextField id={`${role.key}-location`} label="Location" value={role.location} disabled={existing} flagged={hasFlag(role.flags, "location")} onChange={(location) => updateRole(role.key, { location })} />
                <TextField
                  id={`${role.key}-start`}
                  label={`Start (resume says “${role.startRaw || "nothing"}”)`}
                  value={role.start}
                  placeholder="YYYY or YYYY-MM"
                  disabled={existing}
                  flagged={hasFlag(role.flags, "start")}
                  onChange={(start) => updateRole(role.key, { start })}
                />
                <TextField
                  id={`${role.key}-end`}
                  label={`End (resume says “${role.endRaw || "nothing"}”)`}
                  value={role.current ? "" : role.end}
                  placeholder={role.current ? "Current" : "YYYY or YYYY-MM"}
                  disabled={existing || role.current}
                  flagged={hasFlag(role.flags, "end")}
                  onChange={(end) => updateRole(role.key, { end })}
                />
                <label className="flex items-end gap-2 pb-2 text-sm">
                  <input type="checkbox" checked={role.current} disabled={existing} onChange={(event) => updateRole(role.key, { current: event.target.checked })} />
                  Current role
                </label>
              </div>
              <Flags flags={role.flags} />

              <ul className="flex flex-col gap-2">
                {role.bullets.map((bullet) => (
                  <li key={bullet.key} className={cn("flex flex-col gap-1.5 rounded-md border px-3 py-2", !bullet.include && "opacity-60")}>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label="Import this bullet"
                        checked={bullet.include}
                        onChange={(event) => updateBullet(role.key, bullet.key, { include: event.target.checked })}
                      />
                      <MatchBadge bullet={bullet} />
                      {bullet.novelNumbers.length > 0 ? (
                        <Badge className="border-amber-200 bg-amber-100 text-amber-900">
                          Numbers not in the resume: {bullet.novelNumbers.join(", ")}
                        </Badge>
                      ) : null}
                    </div>
                    <Textarea
                      rows={2}
                      aria-label="Bullet text"
                      value={bullet.text}
                      className={cn("min-h-0 text-sm", bullet.match !== "verbatim" && "border-amber-300")}
                      onChange={(event) => updateBullet(role.key, bullet.key, { text: event.target.value })}
                    />
                    {bullet.match !== "verbatim" && bullet.modelText !== bullet.text ? (
                      <p className="text-xs text-muted-foreground">
                        <span className="font-medium">The model wrote:</span> {bullet.modelText}
                      </p>
                    ) : null}
                    {bullet.match === "near" ? (
                      <p className="text-xs text-muted-foreground">The text above is the resume&apos;s own wording, not the model&apos;s.</p>
                    ) : null}
                    {bullet.match === "missing" ? (
                      <p className="text-xs text-red-800">
                        This bullet wasn&apos;t found in the resume, so it is unticked. It can only be imported if you edit it to match the
                        resume&apos;s text.
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}

      {state.education.length > 0 || state.certificates.length > 0 ? (
        <Card className="gap-3 py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-base">Education and certifications</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 px-4">
            {state.education.map((entry, index) => {
              const set = (patch: Partial<DraftEducation>) =>
                setState((current) => current && { ...current, education: current.education.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
              return (
                <div key={entry.key} className={cn("flex flex-col gap-2 rounded-md border px-3 py-2", !entry.include && "opacity-60")}>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={entry.include} onChange={(event) => set({ include: event.target.checked })} />
                    Education
                  </label>
                  <div className="grid gap-2 md:grid-cols-5">
                    <TextField id={`${entry.key}-inst`} className="md:col-span-2" label="School" value={entry.institution} flagged={hasFlag(entry.flags, "institution")} onChange={(institution) => set({ institution })} />
                    <TextField id={`${entry.key}-type`} label="Degree" value={entry.studyType} flagged={hasFlag(entry.flags, "studyType")} onChange={(studyType) => set({ studyType })} />
                    <TextField id={`${entry.key}-area`} label="Field" value={entry.area} flagged={hasFlag(entry.flags, "area")} onChange={(area) => set({ area })} />
                    <TextField id={`${entry.key}-end`} label="Finished" value={entry.end} placeholder="YYYY" flagged={hasFlag(entry.flags, "end")} onChange={(end) => set({ end })} />
                  </div>
                  <Flags flags={entry.flags} />
                </div>
              );
            })}
            {state.certificates.map((entry, index) => {
              const set = (patch: Partial<DraftCertificate>) =>
                setState((current) => current && { ...current, certificates: current.certificates.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
              return (
                <div key={entry.key} className={cn("flex flex-col gap-2 rounded-md border px-3 py-2", !entry.include && "opacity-60")}>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={entry.include} onChange={(event) => set({ include: event.target.checked })} />
                    Certification
                  </label>
                  <div className="grid gap-2 md:grid-cols-4">
                    <TextField id={`${entry.key}-name`} className="md:col-span-2" label="Name" value={entry.name} flagged={hasFlag(entry.flags, "name")} onChange={(name) => set({ name })} />
                    <TextField id={`${entry.key}-issuer`} label="Issuer" value={entry.issuer} flagged={hasFlag(entry.flags, "issuer")} onChange={(issuer) => set({ issuer })} />
                    <TextField id={`${entry.key}-date`} label="Date" value={entry.date} placeholder="YYYY or YYYY-MM" flagged={hasFlag(entry.flags, "date")} onChange={(date) => set({ date })} />
                  </div>
                  <Flags flags={entry.flags} />
                </div>
              );
            })}
          </CardContent>
        </Card>
      ) : null}

      {state.skills.length > 0 ? (
        <Card className="gap-3 py-4">
          <CardHeader className="px-4">
            <CardTitle className="text-base">Skills section</CardTitle>
            <CardDescription>Ticked skills are added to your skills table. Skills not found in the resume text start unticked.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 px-4">
            {state.skills.map((skill, index) => (
              <label
                key={`${skill.name}-${index}`}
                className={cn(
                  "flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm",
                  skill.flags.length > 0 && "border-amber-300 bg-amber-50",
                )}
                title={skill.flags.map((flag) => flag.message).join(" ")}
              >
                <input
                  type="checkbox"
                  checked={skill.include}
                  onChange={(event) =>
                    setState((current) => current && { ...current, skills: current.skills.map((row, i) => (i === index ? { ...row, include: event.target.checked } : row)) })
                  }
                />
                {skill.name}
              </label>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {error ? (
        <div className="flex flex-col gap-1 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          <span className="flex items-center gap-2 font-medium">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          {details.length > 0 ? (
            <ul className="ml-6 list-disc">
              {details.map((detailMessage) => (
                <li key={detailMessage}>{detailMessage}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className="sticky bottom-0 flex flex-col gap-2 border-t bg-background/95 py-3 backdrop-blur md:flex-row md:items-center md:justify-between">
        <p className="text-sm text-muted-foreground">
          {includedBullets} bullet{includedBullets === 1 ? "" : "s"} from {state.roles.filter((role) => role.include).length} role
          {state.roles.filter((role) => role.include).length === 1 ? "" : "s"} will enter your bank as drafts.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" disabled={saving || readOnly} onClick={() => onRerun(id)}>
            <RefreshCw data-icon="inline-start" />
            Re-run the model
          </Button>
          <Button disabled={saving || readOnly} onClick={() => void approve()}>
            {saving ? <Loader2 className="animate-spin" data-icon="inline-start" /> : <Check data-icon="inline-start" />}
            Approve and add to bank
          </Button>
        </div>
      </div>
    </div>
  );
}
