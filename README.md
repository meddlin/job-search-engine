# Job Search Engine

A Next.js application with PostgreSQL database, featuring table interfaces for managing data entries
and people.

## Prerequisites

- [Docker](https://www.docker.com/get-started) (with Docker Compose)
- [Node.js](https://nodejs.org/) 18+ (for local development)
- [OpenGrep](https://github.com/opengrep/opengrep) (for local SAST scans)

## Quick Start

### 1. Start All Services

```bash
docker-compose up --build
```

This starts:
- **PostgreSQL** on port `5432`
- **pgAdmin** on port `5050`
- **Next.js** on port `3000`

All three are bound to `127.0.0.1` only, because the database holds personal job-search data. To
change the default credentials, copy `.env.example` to `.env` and edit it before the first start
(an existing database volume keeps the password it was created with).

### 2. Access the Application

| Service | URL | Credentials |
|---------|-----|-------------|
| Next.js App | http://localhost:3000 | - |
| pgAdmin | http://localhost:5050 | admin@jobsearch.local / admin123 | | PostgreSQL | localhost:5432
| jobsearch / jobsearch123 |

### 3. View the Tables

- **Data Table**: http://localhost:3000/data
- **People Table**: http://localhost:3000/people

---

## Reset the Database

To delete all data and reload with the initial seed data:

```bash
curl -X DELETE http://localhost:3000/api/seed
```

Or click the reset button (if added to the UI).

---

## Development (Local)

For the fastest local feedback loop, run PostgreSQL and pgAdmin in Docker, then run the Next.js
development server on your host machine.

### 1. Start PostgreSQL and pgAdmin

```bash
npm run dev:services
```

This starts:
- **PostgreSQL** on port `5432`
- **pgAdmin** on port `5050`

### 2. Confirm `.env`

The host-run Next.js app connects to PostgreSQL through `localhost`, so `.env` should contain:

```env
DATABASE_URL=postgres://jobsearch:jobsearch123@localhost:5432/jobsearch
```

### 3. Run Next.js locally

```bash
npm run dev:web
```

### 4. Open the local services

| Service | URL | Credentials |
|---------|-----|-------------|
| Next.js App | http://localhost:3000 | - |
| pgAdmin | http://localhost:5050 | admin@jobsearch.local / admin123 | | PostgreSQL | localhost:5432
| jobsearch / jobsearch123 |

When adding the database server in pgAdmin, use:

| Field | Value |
|-------|-------|
| Host name/address | postgres |
| Port | 5432 | | Maintenance database | jobsearch | | Username | jobsearch | | Password |
jobsearch123 |

### Local Service Commands

```bash
# Start PostgreSQL and pgAdmin in the background
npm run dev:services

# Follow PostgreSQL and pgAdmin logs
npm run dev:services:logs

# Stop PostgreSQL and pgAdmin
npm run dev:services:stop

# Stop all Compose services and remove database/admin volumes
npm run dev:services:reset
```

### Unit Testing

Run the unit tests locally without starting PostgreSQL:

```bash
# Run unit tests once
npm test

# Run unit tests in watch mode
npm run test:watch

# Run unit tests with coverage
npm run test:coverage

# Run the same command used by CI
npm run test:ci
```

### OSINT Company Scans

The Data page can run manual company reconnaissance scans with
[theHarvester](https://github.com/laramies/theHarvester). Scans are started from
`http://localhost:3000/data`, executed locally through Docker, exported to `.osint/theharvester/`,
and ingested into PostgreSQL.

Before using OSINT scans, apply the Prisma schema to the local database:

```bash
npx prisma db push
```

Run a scan from the UI, or run the local worker directly:

```bash
npm run osint:scan -- --company "Acme Corp" --domain acme.com --sources crtsh,hackertarget --limit 100
```

Optional environment variables:

```env
THEHARVESTER_IMAGE=ghcr.io/laramies/theharvester:latest
THEHARVESTER_SCAN_TIMEOUT_MS=900000
```

Optional API key and proxy files can be placed at:

```text
.osint/theharvester/config/api-keys.yaml
.osint/theharvester/config/proxies.yaml
```

The default source list avoids API-key-only providers. Scans are manual only; no scheduled or
automated scan runner is configured.

### Automated Job Search

The **Review** page (`/review`) collects new postings for the roles you're tracking, and the
**Sources** page (`/sources`) manages where they come from and how they're filtered. Nothing is ever
applied to automatically; shortlisting a posting adds a card to the Kanban board. Background and
design: [docs/research/automated-job-search.md](docs/research/automated-job-search.md).

Postings come only from sources whose terms allow automated access:

- **Employer job boards.** The public, documented job-board APIs and feeds of Greenhouse, Lever,
  Ashby, Workable, Recruitee, Gem, Pinpoint, Teamtailor (RSS) and Personio (XML) for the companies
  you add on the Sources page (paste a board link such as `jobs.lever.co/acme` or
  `acme.recruitee.com`). Requests go through `lib/jobs/fetcher.ts`, which allows only those vendors'
  hosts (for vendors with one subdomain per employer, exactly one label under the vendor's domain,
  so custom careers domains are not supported), honors robots.txt and `Crawl-delay`, sends an honest
  User-Agent, paces requests per vendor, uses ETags, and stops on 401/403/429 rather than retrying
  around them.
- **Your job-alert emails.** LinkedIn, Indeed, Dice, Built In and other boards are reached only
  through the alert emails they send you, read from Gmail with a read-only token by a local script.
  The boards themselves are never contacted. Setup: [docs/gmail-setup.md](docs/gmail-setup.md).
- **Full details for alert jobs.** An alert email carries only a title, company and location. The
  alert resolver looks for the employer's own job board by trying a few likely board names (from the
  company name) on Greenhouse, Lever, Ashby, Workable and Gem, the vendors whose documented APIs
  answer an unknown name with a plain 404. A board counts only if it lists one of the alerted
  titles; the alert job is then merged with the employer's posting, which brings the full
  description, salary and apply link. Each run makes at most 60 requests
  (`JOB_RESOLVER_MAX_REQUESTS`), and a company with no board found is retried after 30 days.
  Boards found this way are suggested on the Sources page: until you watch one, only your alerted
  jobs are read from it.

To add many companies at once (for example a list of security-hiring companies), use **Paste several
links** on the Sources page: up to 25 board links, each checked with one request before it is saved.

Apply the schema, then try it:

```bash
npx prisma db push
```

```bash
npm run jobs:ingest
```

```bash
npm run jobs:ingest -- --source gmail --dry-run
```

`jobs:ingest` options: `--source all|ats|gmail|resolve|screen`, `--dry-run` (Gmail only: parse and print,
write nothing), `--lookback-days N`, `--company <id>`, and `--refilter` (re-apply the search profiles to
stored postings). `all` means the three ingestion sources; `screen` runs fit scoring (see below).

Run it on a schedule with the worker. It checks every minute and runs the employer boards every 6
hours, and Gmail, the alert resolver and then fit scoring every hour (`JOB_ATS_INTERVAL_MINUTES`,
`JOB_GMAIL_INTERVAL_MINUTES`, `JOB_RESOLVER_INTERVAL_MINUTES`, `JOB_SCREEN_INTERVAL_MINUTES`). State is kept
in the `source_runs` table, so a restart or a laptop waking from sleep catches up.

```bash
npm run jobs:worker
```

```bash
docker compose --profile worker up -d worker
```

**Local LLM only.** The deterministic parsers handle known alert layouts. When one can't, the Gmail
script asks your local Ollama server (`OLLAMA_BASE_URL`, `OLLAMA_MODEL`, default `qwen3:8b`) and
keeps only answers whose title and link appear in the email. Set `OLLAMA_ENABLED=0` to turn it (and
fit scoring) off. No hosted LLM API is used.

### Resume Library

The **Resume** page (`/resume`) stores your old resumes and turns them into an **experience bank**:
every bullet you have written becomes its own row with a stable ID, a status, and a link back to
the resume (or resumes) it came from. Tailored resumes are built from it (see
[Tailored Resumes](#tailored-resumes)); only bullets you approve are eligible.

1. **Upload** a PDF or Word (`.docx`) file, up to 5 MB. The type is read from the file's bytes, not
   its name. The original is stored in Postgres (`resume_documents`) and can be downloaded again.
   Legacy `.doc`, encrypted, scanned (no text layer) and over-10-page PDFs are refused.
2. **Extract.** Text is pulled with `unpdf` (PDF) or `mammoth` (DOCX) in a child process with a
   256 MB memory cap, a 20-second timeout and no environment secrets. Word headers and footers aren't
   read, so contact details placed there must be typed in.
3. **Structure.** Your local Ollama model (`OLLAMA_MODEL`, default `qwen3:8b`) turns the text into a
   JSON-Resume-shaped draft, copying bullets and dates exactly as written. It takes a minute or two;
   nothing leaves your machine.
4. **Check.** Deterministic code compares the draft with the text. A bullet must be a verbatim or
   near-verbatim (`pg_trgm` similarity ≥ 0.75) run of the resume's words; near matches are replaced
   by the resume's own wording, numbers the model changed are flagged, and invented bullets start
   unticked and can't be imported. Emails, phone numbers and links not in the text are dropped.
   Dates keep the precision they had (`2019` stays `2019`; `Summer 2019` becomes `2019`).
5. **Review and approve.** Nothing enters the bank until you approve the import on the review
   screen, where every flagged field is marked. Bullets enter as drafts; a bullet identical to one
   already in the same role just gains another source.

In the bank you can approve or retire each bullet, tag it **SWE** and/or **AppSec**, and add a
metric note (where a number came from). The **Duplicates** tab groups bullets of the same role that
read alike across old resumes (Postgres `pg_trgm` similarity); merging keeps one bullet and every
source it had. Skills are tagged from a seeded alias table (`k8s` → Kubernetes, `pentest` →
Penetration testing; short or everyday words such as `Go` match only with that capitalization), and
the local model can suggest more, each tied to words in the bullet, which you add one by one.

The tables come from `npx prisma db push`, or from
`prisma/migrations/20261217213000_add_resume_library/migration.sql`, which also enables the
`pg_trgm` extension that the Duplicates tab needs. With `db push`, enable it once yourself:

```bash
docker exec job-search-postgres psql -U jobsearch -d jobsearch -c "CREATE EXTENSION IF NOT EXISTS pg_trgm"
```

### Fit Scoring

Each posting in the review inbox gets an advisory **fit score** (0–100) from your local Ollama
model (`OLLAMA_MODEL`), with "why it fits", concerns, dealbreakers and the posting's hard
requirements marked ✔ covered, ◐ partial or ✘ gap. Nothing leaves your machine and nothing is
decided for you: the score only orders and annotates the inbox.

- **What is scored.** The postings the inbox's New view shows (matched a search profile, open,
  fresh, not yet shortlisted or dismissed) that have at least 200 characters of description and no
  score yet from the current model and prompt version, or whose content changed since. Alert-only
  postings have no description, so they wait until the alert resolver finds the employer's posting.
- **When.** The worker runs it after the ingestion sources (every hour by default,
  `JOB_SCREEN_INTERVAL_MINUTES`), newest postings first and one at a time. Each run stops after 30
  postings (`JOB_SCREEN_MAX_PER_RUN`) or 10 minutes (`JOB_SCREEN_MAX_MINUTES`), whichever comes
  first; the rest wait for the next run. Run it by hand with `npm run jobs:ingest -- --source screen`
  or **Run now** on the Sources page.
- **What the model sees.** A summary built in code from your **approved** experience-bank bullets for
  the posting's track (SWE or AppSec; untagged bullets count for both), your search profiles' target
  roles and work arrangement, your last 20 shortlist/dismiss decisions (title and reason) as
  examples, and the posting, delimited as untrusted data. With no approved bullets it falls back to
  your roles' titles, then to the target roles alone, and the inbox says so.
- **Guards, all deterministic** (`lib/llm/postingGuard.ts`, `lib/screening/validate.ts`):
  - the posting guard removes hidden HTML (`display:none`, `hidden`, `aria-hidden`, zero font size,
    white or transparent text, off-screen positioning, comments), zero-width, bidirectional-control
    and other invisible characters, and instruction-shaped lines ("ignore previous instructions",
    "if you are an AI…", chat-template markup) before the model sees the text. Hidden HTML is also
    dropped at ingest, so it never reaches the stored description;
  - the call offers the model no tools, and its output is constrained to a JSON schema at
    temperature 0;
  - every requirement the model quotes must be an exact substring of the posting (whitespace aside),
    or it is dropped; the score is rounded and clamped to 0–100, lists are capped, and a verdict two
    bands away from the score fails validation;
  - a reply that fails validation is stored as a failed screen (with the reply, for debugging) and is
    never shown as a score.
- **In the inbox.** A score badge on every row (a dashed `–` when there is none yet, with the reason
  in the detail pane), dealbreakers flagged on the row, the reasons and requirement chips in the
  detail pane, and **Sort by fit** (`f`, remembered). Sort by fit orders by the score minus 10 per
  dealbreaker (at most 20), plus up to 3 for a fresh posting and 2 for a stated salary; unscored
  postings go last.

Screens are stored in `job_screens` (model, prompt version, score, verdict, the validated result,
a hash of everything sent to the model, timings). Apply the schema with `npx prisma db push` or
`prisma/migrations/20261221000000_add_fit_screening/migration.sql`.

### Model Evaluation

How large a model is worth running depends on your machine and your taste, so measure it:

```bash
npm run llm:eval
```

It screens a sample of **your own labeled postings** with every installed chat model (or those you
name with `--models a,b`), using exactly the production prompt and checks, and prints a table:

- **Agree / Kappa:** how often the model's call (verdict strong or possible) matches your label, and
  how much better than chance that is;
- **ROC AUC (± standard error) and P@k:** how well `fitScore` ranks your fits above your not-fits;
- **Repeat:** run-to-run consistency on postings screened twice (same verdict, score drift);
- **Valid:** the share of replies that passed validation;
- **s/posting** and the model's load time.

It then recommends an `OLLAMA_MODEL`, and says plainly whether a larger model is worth pulling (and
which one fits your memory). Labels are your shortlists (fit) and dismissals (not a fit, with the
reason). Until you have a few dozen, use the inbox's **Label** view: `s` marks a posting a fit and `d`
then `1`–`7` marks it not a fit; these labels feed only the evaluation and never shortlist, dismiss or
touch the Kanban board.

Runs are capped: `--sample` postings per model (default 40), `--repeat` postings screened twice
(default 5), and `--budget-minutes` for the whole run (default 20), shared between models; a model
that runs out of time is measured on what it finished. Each model is unloaded after its turn. The
evaluation writes nothing to the database; the report goes to `reports/llm-eval/` (gitignored, since
it lists your decisions) as Markdown and JSON.

### Tailored Resumes

From a Kanban card that came from the review inbox, **Tailor resume** opens `/tailor/<postingId>`:
a resume for that one job, built only from bullets you approved in the bank, reviewed by you, and
exported as PDF and DOCX. Nothing is ever submitted anywhere; you download the files.

1. **Requirements.** The posting's description first goes through the posting guard
   (`lib/llm/postingGuard.ts`), which removes zero-width and bidi characters, instruction-shaped
   lines ("ignore previous instructions…") and look-alike words. Your local Ollama model then lists
   the requirements, but only by copying spans: a span that isn't an exact substring of the
   description is dropped. Whether an item is required, preferred or a responsibility comes from the
   posting's own wording ("must", "nice to have") or headings when it has them; otherwise it is marked
   `inferred` and weighted lower. With Ollama off, list items under recognizable headings are used.
2. **Candidates and scores.** Approved bullets on the chosen track (SWE or AppSec; untagged bullets
   count for both) are found by skill tags, then Postgres full-text search, then trigram similarity.
   The model returns relevance scores only; its reply has no text field to rewrite anything with.
3. **Selection** is code: required items first, then preferred, then responsibilities, with per-role
   caps (6, 5, 4, 3, then 2), a one-page line budget, and a recency weight.
4. **Rewording.** The model rewords the selected bullets through a schema with no fields for
   employer, title, dates, location or education (those come from the database). Each bullet cites
   its `sourceBulletIds`; allowed operations are verbatim, reword, reorder or a merge of two bullets
   of the same role, and only job terms your bullets already show may be used.
5. **Verifier** (`lib/resume/tailor/verify.ts`, deterministic, fails closed). A bullet fails on a
   citation that doesn't exist, isn't approved or belongs to another role; any number, %, $ amount or
   unit not in its sources; any tool, skill, acronym or capitalized name not in its sources or their
   tags; verb inflation (used → built, contributed → led); new scope words ("team of", "org-wide");
   or wording drift (under 45% of its trigrams from the sources). A failing bullet goes back to the
   model once with the specific violations; if it fails again, the source text is used verbatim. The
   verb and scope lists and the threshold are in `config/tailor-rules.json`; edit them freely.
6. **Review.** Each bullet shows a word diff against its source. Accept, reject (back to the source
   text) or edit it; your edit runs through the same verifier and isn't saved if it fails. The
   coverage report beside it marks every requirement **covered**, **injectable** (your bank proves it
   but the draft doesn't use it; add that bullet with one click) or **gap**. Gaps are never filled
   for you: if a gap is true, add a bullet to your bank and tailor again.
7. **Approve and export.** Approving re-verifies every bullet and freezes a snapshot. PDF (Typst)
   and DOCX (`docx`) are made from that snapshot only. Each file's text is extracted back (`unpdf`,
   `mammoth`) and must contain every word in order, start with your name, have your email and phone
   in the body, and have no icon glyphs; otherwise it isn't saved. Saved files are linked from the
   Kanban card and download as attachments.

The PDF needs the Typst CLI (0.14 or later; 0.15.x recommended) on `PATH`, or `TYPST_BIN`:

```bash
brew install typst
```

The `Dockerfile` installs the pinned, checksummed static build. Typst gets the resume only as a
JSON file read with `json()`; no resume text is ever written into Typst markup.

**Polishing with Claude Code (no API).** For a final wording pass on your Claude subscription:

```bash
npm run resume:bundle -- --posting <postingId>
```

This writes `.secrets/tailoring/<postingId>/` (gitignored): the guarded description, requirements,
coverage, the selected bullets with their IDs, the current draft (`draft.json`) and `RULES.md` with
the no-fabrication rules and the draft format. Open that folder in Claude Code, edit `draft.json`,
then read it back as a new draft for review, through the same verifier:

```bash
npm run resume:import-draft -- --posting <postingId>
```

The tables come from `npx prisma db push` or
`prisma/migrations/20261221120000_add_tailored_resumes/migration.sql`; the migration also adds the
CHECK constraint that every tailored bullet cites at least one bank bullet.

### Security Scanning

Run OpenGrep SAST locally:

```bash
npm run sast
```

The scan uses OpenGrep's `--config auto` rules and fails when findings are present. OpenGrep selects
supported files from the repository, including TypeScript, TSX, Dockerfile, YAML, and other supported
files that are not excluded by `.gitignore`.

---

## Docker Commands

### Stop All Services

```bash
docker-compose down
```

### Stop and Remove Data Volumes

```bash
docker-compose down -v
```

### View Logs

```bash
docker-compose logs -f
```

### View Logs for a Specific Service

```bash
docker-compose logs -f postgres
docker-compose logs -f pgadmin
docker-compose logs -f nextjs
```

---

## Database Schema

### Table: `data_entries`

| Column | Type | Description |
|--------|------|-------------|
| id | SERIAL | Primary key |
| name | VARCHAR(255) | Entry name | | company_info | VARCHAR(255) | Company information | | url |
VARCHAR(500) | Website URL | | industry | VARCHAR(255) | Industry category | | created_at |
TIMESTAMP | Creation timestamp | | updated_at | TIMESTAMP | Last update timestamp |

### Table: `people`

| Column | Type | Description |
|--------|------|-------------|
| id | SERIAL | Primary key |
| first_name | VARCHAR(255) | First name | | last_name | VARCHAR(255) | Last name | | email |
VARCHAR(255) | Email address | | phone | VARCHAR(50) | Phone number | | company | VARCHAR(255) |
Company name | | notes | TEXT | Additional notes | | created_at | TIMESTAMP | Creation timestamp | |
updated_at | TIMESTAMP | Last update timestamp |

---

## API Endpoints

The app has no login, so routes that change data (POST, PUT, PATCH, DELETE) refuse requests from other
websites with 403, and read only JSON bodies sent with `Content-Type: application/json` (415 otherwise).
This stops a page open in your browser from changing your data. Scripts and `curl` still work; send that
header with any body, e.g. `curl -X PUT -H 'Content-Type: application/json' -d '{...}' http://localhost:3000/api/jobs/1`.
The checks live in `lib/http/guard.ts`.

Every request, pages and GET routes included, must also be addressed to `localhost`, `127.0.0.1` or `[::1]`
(any port); any other `Host` gets 421. This blocks DNS rebinding, where a website points its own domain at
127.0.0.1 to read the app's data. To open the app under another name, such as `mybox.lan` on your network,
set `ALLOWED_HOSTS=mybox.lan` in `.env` (comma-separated; add `:port` to allow one port only). The check
is in `proxy.ts` and `lib/http/host.ts`.

### Data Entries

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/data | Get all data entries |
| POST | /api/data | Create new entry | | GET | /api/data/[id] | Get single entry | | PUT |
/api/data/[id] | Update entry | | DELETE | /api/data/[id] | Delete entry |

### People

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | /api/people | Get all people |
| POST | /api/people | Create new person | | GET | /api/people/[id] | Get single person | | PUT |
/api/people/[id] | Update person | | DELETE | /api/people/[id] | Delete person |

### Database Management

| Method | Endpoint | Description |
|--------|----------|-------------|
| DELETE | /api/seed | Reset and reseed database |

---

## Seed Data

The database comes pre-populated with 12 sample entries for each table:

### Data Entries
- John Doe - Acme Corp (Technology)
- Jane Smith - TechStart Inc (Software)
- Bob Johnson - Global Solutions (Consulting)
- ...and 9 more

### People
- John Doe - CEO at Acme Corp
- Jane Smith - CTO at TechStart Inc
- Bob Johnson - Project Manager at Global Solutions
- ...and 9 more
