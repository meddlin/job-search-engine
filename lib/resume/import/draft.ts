/**
 * Deterministic checks between the model's structured output and the text it
 * came from. The result is the review screen's draft: every value the text
 * doesn't support is flagged, blanked or left unticked.
 */
import { isAfter, normalizeResumeDate, splitDateRange } from "../dates";
import { bestWindowMatch, collapseWhitespace, containsNormalized, novelNumbers, similarity, snapToLine, stripListMarker } from "../text";
import type { DraftBullet, DraftFlag, DraftRole, ImportDraft } from "../types";
import type { StructuredResume } from "./structure";

/** A bullet at least this similar (pg_trgm) to a run of the resume's words is "near-verbatim". */
export const NEAR_VERBATIM_THRESHOLD = 0.75;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function flag(field: string, message: string, source: DraftFlag["source"] = "check"): DraftFlag {
  return { field, message, source };
}

export interface BulletCheck {
  text: string;
  match: DraftBullet["match"];
  score: number;
  sourceSpan: string | null;
  novelNumbers: string[];
}

/**
 * Locates a bullet in the resume text. Verbatim: it appears as-is (ignoring
 * case, spacing, quote and dash styles). Near: the best-matching run of words
 * has pg_trgm similarity >= NEAR_VERBATIM_THRESHOLD. Otherwise missing. When
 * found, the proposed text is the resume's own wording.
 */
export function checkBullet(candidate: string, source: string): BulletCheck {
  const cleaned = stripListMarker(candidate);
  const window = cleaned ? bestWindowMatch(cleaned, source) : null;
  const span = window ? stripListMarker(source.slice(window.start, window.end)) : null;

  if (containsNormalized(source, cleaned) && span) {
    return { text: span, match: "verbatim", score: 1, sourceSpan: span, novelNumbers: novelNumbers(cleaned, span) };
  }
  if (window && span && window.score >= NEAR_VERBATIM_THRESHOLD) {
    // The model may have changed the first or last words; take the whole line when that still matches.
    const snapped = snapToLine(source, window.start, window.end);
    const wide = stripListMarker(source.slice(snapped.start, snapped.end));
    const wideScore = similarity(cleaned, wide);
    const [text, score] = wideScore >= NEAR_VERBATIM_THRESHOLD ? [wide, wideScore] : [span, window.score];
    return {
      text,
      match: "near",
      score: Math.round(score * 100) / 100,
      sourceSpan: text,
      novelNumbers: novelNumbers(cleaned, text),
    };
  }
  return {
    text: cleaned,
    match: "missing",
    score: window ? Math.round(window.score * 100) / 100 : 0,
    sourceSpan: null,
    novelNumbers: novelNumbers(cleaned, source),
  };
}

function supported(value: string, source: string): boolean {
  return !value || containsNormalized(source, value);
}

function notInText(field: string, value: string): DraftFlag {
  return flag(field, `“${value}” isn't in the resume text.`);
}

function dateValue(
  raw: string,
  field: "start" | "end",
  source: string,
  flags: DraftFlag[],
  now: Date,
): { value: string; current: boolean } {
  const parsed = normalizeResumeDate(raw, now);
  if (raw && !containsNormalized(source, raw)) flags.push(notInText(field, raw));
  switch (parsed.kind) {
    case "present":
      if (field === "start") {
        flags.push(flag(field, "A start date can't be “Present”; enter one."));
        return { value: "", current: false };
      }
      return { value: "", current: true };
    case "empty":
      flags.push(
        flag(
          field,
          field === "start"
            ? "The resume gives no start date; enter one (YYYY or YYYY-MM)."
            : "The resume gives no end date; tick Current or enter one.",
        ),
      );
      return { value: "", current: false };
    case "invalid":
      flags.push(flag(field, `${parsed.reason[0].toUpperCase()}${parsed.reason.slice(1)}; enter YYYY or YYYY-MM.`));
      return { value: "", current: false };
    case "date":
      if (parsed.note) flags.push(flag(field, `${parsed.note[0].toUpperCase()}${parsed.note.slice(1)}.`));
      return { value: parsed.value, current: false };
  }
}

/** A date for education or a certificate: kept if it parses, otherwise blank with a flag. */
function optionalDate(raw: string, field: string, flags: DraftFlag[], now: Date): string {
  if (!raw) return "";
  const parsed = normalizeResumeDate(raw, now);
  if (parsed.kind === "date") {
    if (parsed.note) flags.push(flag(field, `${parsed.note[0].toUpperCase()}${parsed.note.slice(1)}.`));
    return parsed.value;
  }
  if (parsed.kind === "invalid") flags.push(flag(field, `Couldn't read “${raw}” as a date.`));
  return "";
}

const ROLE_FIELDS: Record<string, string> = {
  employer: "employer",
  name: "employer",
  company: "employer",
  title: "title",
  position: "title",
  location: "location",
  startdate: "start",
  enddate: "end",
  highlights: "bullets",
};

/** Builds the review draft from the model's validated output and the extracted text. */
export function buildImportDraft(
  resume: StructuredResume,
  source: string,
  warnings: string[] = [],
  now: Date = new Date(),
): ImportDraft {
  const basicsFlags: DraftFlag[] = [];
  const basics = { ...resume.basics };

  if (basics.name && !supported(basics.name, source)) basicsFlags.push(notInText("name", basics.name));
  if (basics.email && (!EMAIL.test(basics.email) || !supported(basics.email, source))) {
    basicsFlags.push(flag("email", `The model's email “${basics.email}” isn't in the resume; left blank.`));
    basics.email = "";
  }
  if (basics.phone) {
    const digits = basics.phone.replace(/\D/g, "");
    if (digits.length < 7 || !source.replace(/\D/g, "").includes(digits)) {
      basicsFlags.push(flag("phone", `The model's phone number “${basics.phone}” isn't in the resume; left blank.`));
      basics.phone = "";
    }
  }
  if (basics.location && !supported(basics.location, source)) basicsFlags.push(notInText("location", basics.location));
  basics.links = basics.links.filter((link) => {
    const bare = link.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
    const looksLikeLink = /^(?:https?:\/\/)?[^\s/]+\.[^\s]+$/i.test(link);
    const found = containsNormalized(source, link) || containsNormalized(source, bare);
    if (!looksLikeLink || !found) basicsFlags.push(flag("links", `Dropped the link “${link}”: it isn't in the resume.`));
    return looksLikeLink && found;
  });

  const roles: DraftRole[] = resume.work.map((work, roleIndex) => {
    const flags: DraftFlag[] = [];
    if (!work.employer) flags.push(flag("employer", "No employer found; enter one."));
    else if (!supported(work.employer, source)) flags.push(notInText("employer", work.employer));
    if (!work.title) flags.push(flag("title", "No job title found; enter one."));
    else if (!supported(work.title, source)) flags.push(notInText("title", work.title));
    if (work.location && !supported(work.location, source)) flags.push(notInText("location", work.location));

    let startRaw = work.startDate;
    let endRaw = work.endDate;
    // The model sometimes puts the whole range in one field.
    if (!endRaw && normalizeResumeDate(startRaw, now).kind === "invalid") {
      const range = splitDateRange(startRaw);
      if (range) [startRaw, endRaw] = range;
    }
    const start = dateValue(startRaw, "start", source, flags, now);
    const end = dateValue(endRaw, "end", source, flags, now);
    if (start.value && end.value && isAfter(start.value, end.value)) {
      flags.push(flag("end", "The end date is before the start date."));
    }

    const seen = new Set<string>();
    const bullets: DraftBullet[] = [];
    work.highlights.forEach((highlight, bulletIndex) => {
      const check = checkBullet(highlight, source);
      const dedupeKey = collapseWhitespace(check.text).toLowerCase();
      if (!dedupeKey || seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      bullets.push({
        key: `r${roleIndex}b${bulletIndex}`,
        text: check.text,
        modelText: stripListMarker(highlight),
        match: check.match,
        score: check.score,
        sourceSpan: check.sourceSpan,
        novelNumbers: check.novelNumbers,
        include: check.match !== "missing",
      });
    });

    return {
      key: `r${roleIndex}`,
      employer: work.employer,
      title: work.title,
      location: work.location,
      startRaw,
      start: start.value,
      endRaw,
      end: end.value,
      current: end.current,
      flags,
      bullets,
    };
  });

  const education = resume.education.map((entry, index) => {
    const flags: DraftFlag[] = [];
    const found = supported(entry.institution, source);
    if (!found) flags.push(notInText("institution", entry.institution));
    if (!supported(entry.studyType, source)) flags.push(notInText("studyType", entry.studyType));
    if (!supported(entry.area, source)) flags.push(notInText("area", entry.area));
    return {
      key: `e${index}`,
      institution: entry.institution,
      studyType: entry.studyType,
      area: entry.area,
      start: optionalDate(entry.startDate, "start", flags, now),
      end: optionalDate(entry.endDate, "end", flags, now),
      include: found,
      flags,
    };
  });

  const certificates = resume.certificates.map((entry, index) => {
    const flags: DraftFlag[] = [];
    const found = supported(entry.name, source);
    if (!found) flags.push(notInText("name", entry.name));
    if (!supported(entry.issuer, source)) flags.push(notInText("issuer", entry.issuer));
    return {
      key: `c${index}`,
      name: entry.name,
      issuer: entry.issuer,
      date: optionalDate(entry.date, "date", flags, now),
      include: found,
      flags,
    };
  });

  const skills = resume.skills.map((name) => {
    const found = supported(name, source);
    return { name, include: found, flags: found ? [] : [notInText("name", name)] };
  });

  // Attach the model's own uncertainty notes to the fields they name.
  const uncertain: ImportDraft["uncertain"] = [];
  for (const note of resume.uncertain) {
    const message = note.reason ? `Model unsure: ${note.reason}` : "The model marked this as uncertain.";
    const work = /^work\[(\d+)\]\.?([A-Za-z]+)?/.exec(note.path);
    const basicsField = /^basics\.([A-Za-z]+)/.exec(note.path);
    const educationEntry = /^education\[(\d+)\]\.?([A-Za-z]+)?/.exec(note.path);
    const certificateEntry = /^certificates\[(\d+)\]\.?([A-Za-z]+)?/.exec(note.path);
    if (work && roles[Number(work[1])]) {
      roles[Number(work[1])].flags.push(flag(ROLE_FIELDS[(work[2] ?? "").toLowerCase()] ?? "role", message, "model"));
    } else if (basicsField) {
      basicsFlags.push(flag(basicsField[1], message, "model"));
    } else if (educationEntry && education[Number(educationEntry[1])]) {
      education[Number(educationEntry[1])].flags.push(flag(educationEntry[2] ?? "entry", message, "model"));
    } else if (certificateEntry && certificates[Number(certificateEntry[1])]) {
      certificates[Number(certificateEntry[1])].flags.push(flag(certificateEntry[2] ?? "entry", message, "model"));
    } else {
      uncertain.push(note);
    }
  }

  return {
    version: 1,
    basics: { ...basics, flags: basicsFlags },
    roles,
    education,
    certificates,
    skills,
    uncertain,
    warnings,
  };
}

/** Counts what the review screen will ask you to look at. */
export function countFlags(draft: ImportDraft): number {
  return (
    draft.basics.flags.length +
    draft.roles.reduce(
      (total, role) => total + role.flags.length + role.bullets.filter((bullet) => bullet.match !== "verbatim" || bullet.novelNumbers.length > 0).length,
      0,
    ) +
    draft.education.reduce((total, entry) => total + entry.flags.length, 0) +
    draft.certificates.reduce((total, entry) => total + entry.flags.length, 0) +
    draft.skills.filter((skill) => skill.flags.length > 0).length +
    draft.uncertain.length
  );
}
