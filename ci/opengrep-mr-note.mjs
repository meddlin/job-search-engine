// Summarizes opengrep.json as a Markdown table and, in a merge request pipeline with
// OPENGREP_NOTE_TOKEN set, posts it as a note on the MR (updating the earlier note instead
// of adding a new one each run). Otherwise it prints the summary to the job log.
// Run by the `opengrep` job in .gitlab-ci.yml.
import fs from 'node:fs';

const marker = '<!-- opengrep-sast-summary -->';
const data = JSON.parse(fs.readFileSync('opengrep.json', 'utf8'));
const results = Array.isArray(data.results) ? data.results : [];
const severityOrder = ['ERROR', 'WARNING', 'INFO'];
const counts = new Map();

for (const result of results) {
  const severity = result.extra?.severity || 'UNKNOWN';
  counts.set(severity, (counts.get(severity) || 0) + 1);
}

const orderedSeverities = [
  ...severityOrder.filter((severity) => counts.has(severity)),
  ...[...counts.keys()].filter((severity) => !severityOrder.includes(severity)).sort(),
];
const severitySummary = orderedSeverities
  .map((severity) => `${severity}: ${counts.get(severity)}`)
  .join(', ') || 'none';

const escapeCell = (value) => String(value ?? '')
  .replace(/\r?\n/g, ' ')
  .replace(/\|/g, '\\|')
  .trim();
const truncate = (value, maxLength) => {
  const text = escapeCell(value).replace(/\s+/g, ' ');
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
};

const displayedResults = results.slice(0, 25);
const rows = displayedResults.map((result) => {
  const severity = result.extra?.severity || 'UNKNOWN';
  const path = result.path || 'unknown';
  const line = result.start?.line || '?';
  const rule = result.check_id || 'unknown';
  const message = result.extra?.message || 'No message provided.';
  return `| ${escapeCell(severity)} | ${escapeCell(`${path}:${line}`)} | ${escapeCell(rule)} | ${truncate(message, 160)} |`;
});

const omitted = results.length > displayedResults.length
  ? `\n\nShowing the first ${displayedResults.length} findings. ${results.length - displayedResults.length} additional finding(s) omitted from this note.`
  : '';
const plural = results.length === 1 ? '' : 's';

const body = [
  marker,
  '## OpenGrep SAST findings',
  '',
  `OpenGrep found **${results.length}** finding${plural}. This MR check is blocking because SAST findings are treated as failures.`,
  '',
  `Severity summary: ${severitySummary}`,
  '',
  `Pipeline job: ${process.env.CI_JOB_URL ?? 'n/a'}`,
  '',
  '| Severity | Location | Rule | Message |',
  '| --- | --- | --- | --- |',
  ...rows,
  omitted,
].join('\n');

console.log(body);

const { OPENGREP_NOTE_TOKEN: token, CI_API_V4_URL: api, CI_PROJECT_ID: project, CI_MERGE_REQUEST_IID: mr } = process.env;
if (!token || !mr) {
  console.log(`\n(No MR note posted: ${!mr ? 'not a merge request pipeline' : 'OPENGREP_NOTE_TOKEN is not set'}.)`);
  process.exit(0);
}

const notesUrl = `${api}/projects/${project}/merge_requests/${mr}/notes`;
const headers = { 'PRIVATE-TOKEN': token, 'Content-Type': 'application/json' };

async function request(url, init) {
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) throw new Error(`${init?.method ?? 'GET'} ${url}: HTTP ${response.status}`);
  return response.json();
}

// Find our earlier note, if any, across all pages.
let existing;
for (let page = 1; ; page++) {
  const notes = await request(`${notesUrl}?per_page=100&page=${page}`);
  existing = notes.findLast((note) => !note.system && note.body.includes(marker)) ?? existing;
  if (notes.length < 100) break;
}

if (existing) {
  await request(`${notesUrl}/${existing.id}`, { method: 'PUT', body: JSON.stringify({ body }) });
  console.log(`\nUpdated MR note ${existing.id}.`);
} else {
  const note = await request(notesUrl, { method: 'POST', body: JSON.stringify({ body }) });
  console.log(`\nPosted MR note ${note.id}.`);
}
