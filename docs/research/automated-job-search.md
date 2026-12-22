# Automated job search: research findings and recommended design

- **Date:** 2026-12-17
- **Status:** being built in milestones; see the table below and the update section
- **Target roles:** Senior Software Engineer and Application Security Engineer, US, remote or hybrid

| Milestone | Scope | Status |
|---|---|---|
| M1 | Resolve job-alert postings to employer ATS boards | **Built:** `lib/jobs/resolve/` |
| M2 | Resume library and experience bank (§5.1–5.2) | **Built:** `/resume` page, `lib/resume/` |
| M3 | Local-model evaluation and fit scoring of postings against the bank (§4.2) | **Built:** fit scores in `/review`, `lib/screening/`, `npm run llm:eval` (`lib/llm/eval/`) |
| M4 | Tailored, verified resume per job (§5.3–5.4) | **Built:** `/tailor/[postingId]`, `lib/resume/tailor/` |
| M5 | More ATS adapters | Separate branch |

**Ground rules set for this work:**
1. Never auto-apply. The tool finds, ranks and prepares; you decide and submit.
2. Never violate a job board's terms of use. Automated access happens only where the service documents or permits it.
3. Store your old resumes and help produce a tailored, truthful resume for each job you pick.

The evidence behind this document is in four detailed reports (≈2,100 lines, with inline links to primary sources and live probes made on 2026-12-17):

| Appendix | Covers |
|---|---|
| [01 — Job-board and aggregator APIs](automated-job-search/01-job-board-apis.md) | LinkedIn, Indeed, Glassdoor, Dice, Adzuna, Himalayas, HN, USAJOBS, paid job-data APIs, pricing |
| [02 — Employer ATS public endpoints](automated-job-search/02-ats-apis.md) | Greenhouse, Lever, Ashby, SmartRecruiters, Workday, etc.; company discovery; security-specific boards; polling and dedup |
| [03 — Scraping law and job-alert emails](automated-job-search/03-scraping-and-email-alerts.md) | Per-site terms and robots.txt, hiQ and Bright Data cases, JobSpy, the Gmail API, parsing alert emails |
| [04 — Resume source of truth and tailoring](automated-job-search/04-resume-tailoring.md) | Experience-bank data model, parsing old resumes, grounded tailoring, ATS facts vs myths, PDF/DOCX rendering |

Claims marked **(unverified)** in the appendices could not be confirmed from a primary source. This is engineering research, not legal advice.

---

## Update (2026-12-17): decisions and what's built

Decisions made after this research:
- **No hosted LLM API.** The only costs are existing subscriptions. Every language-model step runs on your local **Ollama** server (`qwen3:8b` for extraction and scoring, `nomic-embed-text` for embeddings). §6's Claude API costs no longer apply; the table below shows where Ollama fits instead.
- **No AI agent reads your Gmail.** Job-alert emails are pulled by a deterministic local script (`npm run jobs:ingest -- --source gmail`) using a read-only OAuth token you create. Ollama is only a validated fallback for alert layouts the parsers don't recognize.
- **Scheduler.** A small database-backed worker (`npm run jobs:worker`) replaces pg-boss. Schedule state lives in `source_runs`.

Built so far, covering Phases 0–1 of §8 plus the Gmail part of Phase 2:
- **Phase 0:** compose ports bound to `127.0.0.1`, overridable credentials, `.env.example`.
- **Sources:** the `Source`/`Company`/`JobPosting`/`JobSighting`/`SearchProfile`/`IngestedEmail` schema; the policy-enforcing fetcher; Greenhouse, Lever and Ashby adapters.
- **Gmail:** alert ingestion with a DMARC gate and LinkedIn/Indeed/generic parsers.
- **Review:** the `/review` inbox with keyboard triage, and the `/sources` page.
- **More ATS adapters (M5, part):** Workable, Recruitee, Gem, Pinpoint, Teamtailor (RSS) and Personio (XML).
- **Alert resolver (M1):** for companies seen only in alert emails, likely board names are probed on the vendors that 404 unknown boards (Greenhouse, Lever, Ashby, Workable, Gem). A board is accepted only when it lists an alerted title, and the alert job is merged with the employer posting. Results are cached in `company_resolutions` (misses retried after 30 days), runs are capped at 60 requests, boards found are suggested on `/sources`, and links can be pasted in bulk.
- **Fit scoring (M3):** inbox postings with a description are screened one at a time by the local model against a summary built in code from your approved experience-bank bullets, your target roles and your last 20 decisions, with the §4.2 output schema (fit score, verdict, track, requirements, why it fits, concerns, dealbreakers, one line). Deterministic guards: the posting guard (hidden HTML, invisible characters, instruction-shaped lines; `lib/llm/postingGuard.ts`, shared with M4), no tools, a schema-constrained reply, requirement quotes that must be exact substrings of the posting, clamped scores and capped lists; a reply that fails validation is stored as failed and never shown. Runs are capped at 30 postings or 10 minutes. `/review` shows a score badge, the reasons and ✔ ◐ ✘ requirement chips, and sorts by fit (§4.2's formula). `npm run llm:eval` measures the installed models on your own labels (shortlists, dismissals, and a Label view in `/review`) for agreement, ROC AUC and precision@k, run-to-run consistency, valid-reply rate and speed, and recommends an `OLLAMA_MODEL`.
  - First measurement (2026-12-21, Apple M4 Pro with 24 GB, Ollama 0.40; 40 **synthetic** labels from a rule-based persona, not your own decisions, so rerun it once you have real labels):

    | Model | Valid | Agree | Kappa | ROC AUC | P@5 | Same verdict on repeat | s/posting | Load s |
    |---|---|---|---|---|---|---|---|---|
    | qwen3:0.6b | 40/40 | 48% | 0.00 | 0.50 ±0.09 | 0.40 | 5/5 | 4.9 | 1.1 |
    | qwen2.5-coder:7b | 40/40 | 68% | 0.34 | 0.64 ±0.09 | 0.80 | 5/5 | 14.4 | 6.3 |
    | qwen3:8b | 40/40 | 50% | 0.04 | 0.67 ±0.09 | 0.80 | 5/5 | 15.7 | 4.4 |

    qwen3:0.6b gave every posting the same score; qwen3:8b ranks about as well as qwen2.5-coder:7b but calls nearly everything a possible fit. The tool recommended qwen2.5-coder:7b and, with the best AUC under 0.75, pulling qwen3:14b (about 9.3 GB, fits in 24 GB) to compare.
- **Tailored resumes (M4):** posting guard → requirement spans checked as exact substrings → candidates by skill tag, full-text search and trigram → Ollama relevance scores (scores only) → selection in code (required-first, per-role caps, page budget, recency) → Ollama rewording through a schema with no employer/title/date/location/education fields → the deterministic verifier (citations, numbers, tools and skills, JD terms, verb inflation, scope words, drift; one retry, then verbatim) → coverage report (covered/injectable/gap; gaps never filled) → word-diff review with accept/reject/edit (edits re-verified) → frozen snapshot → Typst PDF and `docx` DOCX, each kept only if its extracted text passes the round-trip gate. A Claude Code "polish bundle" (`npm run resume:bundle` / `resume:import-draft`) gives an interactive final pass on your subscription through the same verifier. Not built: the anachronism check (it needs a first-available year per skill), the optional LLM citation pass (§4.2 step 7), and a summary paragraph.
- **Resume library (M2):** upload PDF/DOCX → isolated text extraction → local-model structuring → deterministic verbatim and date checks → review screen → experience bank with approve/retire, SWE/AppSec tracks, metric notes, `pg_trgm` duplicate merging and alias-table skill tags. See the README's "Resume Library" section.

### Where Ollama fits

| Step | Phase | Ollama's role | Deterministic guard |
|---|---|---|---|
| Alert emails the parsers can't read | **Built** | Extract title, company, location and link | Link must be one of the email's own links; title must appear in the email |
| HN "Who is hiring" comments | 2 | Split free-text posts into fields | Values must be substrings of the comment |
| Fit screening of filtered postings | **Built** | Structured fit score, "why it fits", concerns, dealbreakers and requirement coverage against your approved experience-bank bullets; the model is chosen by `npm run llm:eval` on your own labels | Posting guard strips hidden HTML, invisible characters and instruction-shaped lines first; no tools; schema-constrained reply; requirements must be exact JD substrings; score clamped, lists capped; a reply that fails validation is never shown; the score is advisory only |
| Importing old resumes | **Built** | Structure extracted text into roles and bullets; your PII never leaves the machine | Bullets must be near-verbatim substrings of the source text (pg_trgm ≥ 0.75); facts not in the text are flagged or blanked; nothing is saved until you approve |
| Semantic dedup and bullet retrieval | 3–4 | `nomic-embed-text` embeddings (pgvector optional) | Used for ranking only |
| JD requirement extraction | **Built** | Split into required, preferred and responsibilities, as spans copied from the guarded description | Exact-substring span check; kind and weight from the posting's own wording or headings, else `inferred`; heading-based fallback when Ollama is off |
| Bullet relevance for tailoring | **Built** | Score retrieved bullets 0–10 against requirement IDs; the reply has no text field | Unknown IDs dropped; selection, caps and budget are code; coverage proofs are tied to bullet IDs |
| Tailored resume rewording | **Built** | Rephrase selected bullets with `sourceBulletIds`; no employer/title/date/location/education fields | The full §5.3 verifier, one retry with the violations, then the source verbatim; your edits re-verified; or the interactive Claude Code polish bundle through the same verifier |

Filtering, dedup, parsing structured APIs and every verification gate stay deterministic. Neither model is needed for them.

---

## 1. The short answer

1. **None of the big boards can be searched by program within their terms.**
   - Covered: LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, Google Jobs, Wellfound and Built In.
   - None offers a job-seeker search API.
   - Each one's current terms ban automated collection, logged in or out ([03 §A](automated-job-search/03-scraping-and-email-alerts.md#a-per-source-classification-addendum-item-1)).
   - Scraping libraries such as JobSpy work only by impersonating Indeed's iOS app, using LinkedIn's robots-blocked guest API and spoofing browser fingerprints ([03 §1.5](automated-job-search/03-scraping-and-email-alerts.md#15-tools)). They are out.
2. **You can still see what those boards post, compliantly, by reading your own job-alert emails.**
   - Set up saved-search alerts on LinkedIn, Indeed, Dice, Built In, Wellfound and others.
   - Label them in Gmail, and let the tool read that label with the Gmail API (`gmail.readonly`).
   - The tool never contacts the board. It stores the board link for *you* to click ([03 §B(c)](automated-job-search/03-scraping-and-email-alerts.md#b-direct-answers-addendum-item-2)).
3. **The best data comes straight from employers' applicant tracking systems (ATS).**
   - Greenhouse, Lever, Ashby, Workable, Recruitee, Personio, Gem, Pinpoint and Teamtailor (RSS) publish documented, keyless job-board endpoints for exactly this use.
   - They return full descriptions, posted dates and often salary ranges ([02 §1](automated-job-search/02-ats-apis.md#part-1--ats-public-endpoints)).
   - Lever's docs say published postings "may be scraped by third parties".
   - The catch is that you poll per company, so the tool keeps a list of target companies.
4. **Alerts and ATS feeds feed each other.**
   - An alert says "Acme is hiring a Senior AppSec Engineer" but has no full description.
   - The tool looks Acme up on Greenhouse, Lever or Ashby. If found, it attaches the full posting and adds Acme to the watch list, so every future Acme posting arrives directly.
   - Over a few weeks your alerts build your company list for you.
5. **A few free aggregator APIs fill gaps:**
   - Adzuna: broad US coverage; its terms explicitly permit personal job search.
   - Himalayas: remote-only; 461 US AppSec results on the test day.
   - Hacker News "Who is hiring" via the Algolia API.
   - USAJOBS, if federal roles interest you.
6. **Ranking is two-stage.**
   - Cheap deterministic filters (title, seniority, location, freshness, dealbreakers) discard most postings for free.
   - An LLM then scores the survivors against your experience and explains why.
   - You review a keyboard-driven inbox: shortlist, dismiss with a reason, or snooze. Shortlisting creates a card on the existing Kanban board.
7. **Resumes become an "experience bank", not a pile of files.**
   - Your old resumes are imported once, and each bullet becomes its own row with a stable ID and a link back to the resume it came from.
   - A tailored resume *selects and lightly rephrases* bullets from that bank.
   - Employer, title and dates come from the database, never from the model.
   - Code then rejects any number, tool or claim not present in the cited source bullets.
   - You approve a side-by-side diff before exporting a PDF and a DOCX ([04 §4](automated-job-search/04-resume-tailoring.md#4-tailoring-without-fabrication)).
8. **Cost is small.**
   - The data sources above are free.
   - LLM scoring of ~100 new jobs a day on Claude Opus 5.5 is roughly **$35–70/month** ($35 through the 50%-off Batches API).
   - Each tailored resume is about **$0.25–0.30**.
   - Cheaper models cut scoring to a few dollars a month if you want that trade-off (§6).

---

## 2. Where jobs can come from

### 2.1 Decision table

**Allowed** means documented or permitted by the service. **Gray** means the docs, terms or robots.txt are ambiguous or conflict; off by default and needs your decision. **Off-limits** means terms or robots.txt prohibit it, or getting in requires defeating bot defenses.

| Source | How the tool gets it | Class | Cost | Value for you | Plan |
|---|---|---|---|---|---|
| **Your job-alert emails** (LinkedIn, Indeed, Dice, Built In, Wellfound, Glassdoor, ZipRecruiter, ClearanceJobs, employer Workday sites) | Gmail API, read-only, on a dedicated label | **Allowed**: no board server contacted | Free | Your only compliant window into the big boards | **Phase 2** |
| **Greenhouse** Job Board API | `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true` | **Allowed** | Free | High: full HTML description; salary via per-job `pay_transparency=true` | **Phase 1** |
| **Lever** Postings API | `api.lever.co/v0/postings/{site}?mode=json` | **Allowed**: honor `Crawl-delay: 1` | Free | High: `workplaceType`, `salaryRange`; server-side filters | **Phase 1** |
| **Ashby** posting API | `api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true` | **Allowed** (the `jobs.ashbyhq.com/api` GraphQL is **off-limits**) | Free | High: `isRemote`, structured compensation | **Phase 1** |
| Workable, Recruitee, Personio, Gem, Pinpoint, Teamtailor RSS | Documented public endpoints ([02 §1.1](automated-job-search/02-ats-apis.md#11-summary-matrix)). Recruitee, Pinpoint, Teamtailor and Personio use one subdomain per employer; only those vendor-hosted addresses are supported, not custom careers domains | **Allowed** | Free | Medium: more companies. Structured salary only on Recruitee and Pinpoint; no posted date on Pinpoint | **Built** (adapters in `lib/jobs/ats/`; live-checked 2026-12-17, [02 §1.2](automated-job-search/02-ats-apis.md#12-per-ats-details)) |
| **Adzuna** API | Free key; `max_days_old`, `title_only`, salary filters | **Allowed**: terms name "personal job search" | Free | Medium: broad US; description is a snippet only | Phase 2 |
| **Himalayas** API | Free key raises limits to 60/min and 10k/day | **Allowed**: attribution, keep apply link unchanged | Free | Medium: remote only | Phase 2 |
| **HN "Who is hiring"** | Algolia HN Search API | **Allowed** | Free | Medium: startups; needs LLM parsing | Phase 2 |
| USAJOBS | Free key; `JobCategoryCode=2210` | **Allowed** | Free | Only if federal roles interest you | Optional |
| Jobicy, We Work Remotely RSS, Help Net Security jobs RSS | Feeds | **Allowed** (with attribution) | Free | Low volume | Optional |
| Workday careers sites | robots-advertised `siteMap.xml` is fine; the `/wday/cxs/` JSON is undocumented and Workday's site terms ban scraping and unapproved apps | **Gray → off-limits** for cxs | — | High for enterprise AppSec roles | Use each employer's **own job-alert emails** instead |
| SmartRecruiters Posting API | Documented and keyless, but its robots.txt blocks all bots except LinkedInBot | **Gray** | Free | Medium | Your call |
| BambooHR, Breezy, Rippling, Eightfold, Oracle Recruiting Cloud | Undocumented or "internal use" endpoints | **Gray** | Free | Low–medium | Skip for now |
| Google-for-Jobs resellers (JSearch, SerpApi, SearchAPI.io) | Paid APIs that scrape Google Search | **Gray**: Google's terms ban this and Google is suing SerpApi | $2–75/mo | High: shows LinkedIn/Indeed postings | **Off by default**; see §9 |
| Paid ATS aggregators (Fantastic.jobs, TheirStack) | Paid APIs | **Gray**: provenance includes sources you wouldn't touch yourself | $45–95/mo | High | Not needed for v1 |
| LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, Google Jobs, Wellfound, Built In **websites** | Scraping, logged in or out; browser extensions that copy LinkedIn pages; following alert tracking links by script | **Off-limits** | — | — | **Never** |
| JobSpy, ts-jobspy, Apify board scrapers | Libraries and actors that do the above | **Off-limits** | — | — | **Never** |
| infosec-jobs.com / isecjobs.com | Now redirect to foorilla.com; API needs a paid PRO+ key | Allowed (paid) | Paid | Low–medium | Optional |

### 2.2 Why the big boards are off-limits even for personal, logged-out use

The full analysis is in [appendix 03](automated-job-search/03-scraping-and-email-alerts.md#1-question-1--scraping-the-big-boards). The short version:

- **Contract.**
  - LinkedIn's User Agreement §8.2 bans scripts, crawlers and "browser plugins and add-ons" that scrape. Its §1.2 says the agreement binds Visitors as well as Members.
  - Indeed's terms (updated 2026-09-29) ban "any automated system (bots, scrapers, spiders, AI or Agentic AI)".
  - Dice, Built In, Wellfound and Google have equivalent clauses.
  - In *hiQ v. LinkedIn* (N.D. Cal. Nov 2022) the court held LinkedIn's agreement unambiguously prohibits scraping. The case ended in a $500k consent judgment covering logged-in *and* logged-out access.
- **CFAA.** After *Van Buren* (2021) and *hiQ* (9th Cir. 2022), logged-out access to public pages is probably not a federal computer-fraud violation. That lowers criminal risk only. It does not make scraping compliant.
- **Practical.**
  - Glassdoor, ZipRecruiter and Google Jobs sit behind Cloudflare or JavaScript challenges, so any working scraper has to defeat bot defenses.
  - Defeating them is what the DMCA §1201 claims in the 2025–26 SerpApi suits target.
  - Logged-in automation also risks restriction of your own LinkedIn account, which is the most damaging outcome for a job seeker.

### 2.3 Job-alert emails ([03 §2](automated-job-search/03-scraping-and-email-alerts.md#2-question-2--ingesting-job-alert-emails))

- **Setup:**
  1. Create saved-search alerts (daily) for both tracks on LinkedIn (max 20 alerts), Indeed, Dice, Built In, Wellfound, and on the careers sites of Workday/iCIMS employers you care about.
  2. Add a Gmail filter on those senders that applies the label `job-alerts`.
- **Access:**
  - Create a Google Cloud OAuth client in **Personal mode** with scope `gmail.readonly`. Personal mode avoids the 7-day refresh-token expiry that apps in "Testing" status have, and needs no Google verification. The choice is one-way, and whether it is offered for personal `@gmail.com` projects is unverified; the fallback is an External app "In production" (unverified, under 100 users), which has no 7-day expiry.
  - Alternative: a dedicated Gmail account that receives only forwarded alerts, read over IMAP with an app password. That contains the blast radius, but Google discourages app passwords.
- **Sync:**
  - First run: `messages.list q="label:job-alerts newer_than:14d"`.
  - Later runs: `history.list` from the stored `historyId`; fall back to a full list on 404.
  - Hourly polling is plenty, since most boards only send daily digests.
- **Trust gate:** parse a message only if Gmail's `Authentication-Results` header shows `dmarc=pass` for the board's domain. Spoofed "alerts" never reach the database.
- **Parsing:**
  - LinkedIn: the job ID is in the link itself (`/comm/jobs/view/<id>`).
  - Indeed: the job key is the `jk=` parameter on organic links.
  - Extract IDs from the URL *string*. **Never follow tracking links by script**; that would be automated access to the board.
- **Full description:** resolve the job to the employer's ATS (§2.4). Otherwise show the email snippet and an "Open on LinkedIn" button for you to click.
- **Caveat:** LinkedIn's agreement defines "Services" to include its communications. A hyper-literal reading could reach automated parsing of LinkedIn emails. No guidance or case applies it to a member's own inbox. Keep the data private, never redistribute it, and never auto-follow links.

### 2.4 Employer ATS feeds ([02](automated-job-search/02-ats-apis.md))

- **Per company, one request per poll.**
  - Fetch the whole board and filter locally; boards are small (Stripe: 742 jobs, about 0.46 MB without descriptions).
  - Send `If-None-Match` with the stored ETag. Greenhouse, Lever, Ashby, SmartRecruiters, Personio, Pinpoint and Teamtailor all returned 304 when nothing had changed.
- **Detail calls only when needed.** Greenhouse pay ranges and some other fields need a per-job call. Make it only for new or changed postings that pass your filters; that cuts calls by more than 95%.
- **Change detection:**
  - Upsert on `(source, external_id)` and bump `last_seen_at`.
  - Mark a posting closed only after it is missing from **two consecutive complete** fetches, so a failed fetch never mass-closes rows.
- **Company discovery and validation:**
  - Seed lists:
    - [`Riley-Dorrington/job-board-aggregator`](https://github.com/Riley-Dorrington/job-board-aggregator) (MIT; 8,333 Greenhouse, 4,368 Lever and 3,161 Ashby slugs)
    - the LastRound ATS directory (CC BY 4.0)
    - security seed lists: [OWASP jobs](https://owasp.org/jobs) and [`companies-hiring-security-remote`](https://github.com/edoardottt/companies-hiring-security-remote)
    - companies you add by hand
    - companies learned from alert emails
  - Validate a slug with one GET: unknown slugs return 404 on Greenhouse, Lever, Ashby, Workable and Gem.
- **Coverage gap to know about.** Startups and scale-ups (most senior SWE roles) mostly use Greenhouse, Lever and Ashby. Large enterprises, banks and defense firms, where many AppSec roles are, mostly use Workday, SuccessFactors, iCIMS or Oracle, which are gray or off-limits. For those employers, use their own job-alert emails, which land in the same Gmail label.

### 2.5 Respectful-access policy (rules the code enforces)

Adapted from [03 §C](automated-job-search/03-scraping-and-email-alerts.md#c-respectful-automated-access-policy-addendum-item-3). It applies to every *allowed* source and never makes an off-limits source acceptable.

1. **A source registry.**
   - Each source row records its class (`allowed`/`gray`/`off_limits`), the doc or terms URL it rests on, and the date last checked.
   - Only `allowed` sources run.
   - Gray sources stay off unless you turn them on.
   - New sources default to off.
2. **robots.txt is honored** (RFC 9309), cached per host, including `Crawl-delay`.
3. **One honest User-Agent**, e.g. `job-search-engine/0.1 (+https://github.com/<you>/<repo>)`. Never spoof a browser or mobile app.
4. **Pacing:**
   - Sequential per host, at least 1 s apart, with jitter.
   - A per-host daily cap.
   - Boards polled every 6–12 h.
5. **Conditional requests** (`If-None-Match`); a 304 counts as "no change".
6. **No logins, no session cookies, no account creation** for collection.
7. **Stop at any defense.** CAPTCHA, JS challenge, TLS fingerprinting or WAF block: stop, with no proxies, stealth plugins or retries.
8. **Errors:**
   - 429/503: back off and honor `Retry-After`.
   - 401/403/451: disable the source and tell you.
9. **Respect listing flags:** Ashby `isListed=false`, Rippling `unlistedFromSearch`, SmartRecruiters `visibility=INTERNAL`.
10. **Audit and minimize.**
    - Log every outbound request (host, path, status, bytes).
    - Strip tracking parameters before storing.
    - Never republish data.

---

## 3. How it fits into this repo

The repo today is a Next.js 16 + Prisma 7 + Postgres 16 app (docker-compose):
- `JobApplication` model with a Kanban board (`app/kanban`)
- `Person` model for recruiters
- an OSINT feature that spawns a detached Node worker (`scripts/run-theharvester-scan.mjs`) and tracks status and heartbeat in the database

The design below reuses those patterns.

### 3.1 Architecture

```mermaid
flowchart LR
  subgraph Sources["Allowed sources"]
    GM["Gmail label: job-alerts"]
    ATS["Employer ATS APIs<br/>Greenhouse · Lever · Ashby · …"]
    AGG["Aggregator APIs<br/>Adzuna · Himalayas · HN · USAJOBS"]
  end

  subgraph Worker["worker container (pg-boss cron schedules)"]
    FETCH["Polite fetcher<br/>robots · ETag · pacing · audit log"]
    NORM["Normalize"]
    DEDUP["Dedupe / merge sightings"]
    FILT["Hard filters"]
    RES["Resolve alert → employer ATS<br/>(+ grow company watch list)"]
    SCORE["LLM screen<br/>(Message Batches)"]
  end

  GM --> NORM
  ATS --> FETCH
  AGG --> FETCH
  FETCH --> NORM --> DEDUP --> FILT --> SCORE --> DB[("Postgres")]
  DEDUP -- "alert without description" --> RES --> FETCH

  DB --> INBOX["Review inbox<br/>(keyboard triage)"]
  INBOX -- shortlist --> KANBAN["Existing Kanban<br/>JobApplication"]
  INBOX -- "tailor resume" --> TAILOR["Select → rephrase → verify"]
  BANK[("Experience bank<br/>from old resumes")] --> TAILOR
  TAILOR --> DIFF["Side-by-side diff review"] --> EXPORT["Typst PDF + DOCX<br/>(round-trip checked)"]
```

### 3.2 New pieces

| Piece | Choice | Why |
|---|---|---|
| Scheduler and queue | **pg-boss** (v12.42, MIT; cron and RRULE scheduling, retries, backoff, stored in Postgres) in a new `worker` compose service built from the same image | No Redis to add; schedules and job state live in the existing database. `graphile-worker` (v0.18) is the equivalent alternative. |
| HTTP fetcher | A small shared module that enforces §2.5 | Every adapter goes through it, so policy is in one place and testable. |
| Source adapters | One module per source, implementing `fetch() → RawPosting[]` and `normalize(raw) → Posting` | Mirrors how `lib/osint/theharvester.ts` isolates one integration. |
| Gmail | `googleapis` or plain REST with `gmail.readonly` | Read-only and narrowest scope that returns bodies. |
| LLM | `@anthropic-ai/sdk` (v1.22): structured outputs via `client.messages.parse` + `zodOutputFormat`, prompt caching, Message Batches | See §6. |
| Resume import | `unpdf` 3.1 (PDF), `mammoth` 1.13 (DOCX) | Both maintained; jsonresume.org's own importer uses them. |
| Rendering | **Typst CLI 0.15** (static musl binary, runs on the Alpine image, tagged PDF by default) + **`docx` 9.17** | Avoids Chromium on Alpine; Playwright does not support Alpine. |
| HTML safety | `sanitize-html` or `isomorphic-dompurify` | Job descriptions arrive as HTML from third parties (§7). |
| Search (optional, later) | Postgres full-text search + `pg_trgm`; pgvector only if needed | A single user's volume does not need a vector store. |

**Laptop note.** Schedules only fire while Docker is running. That is fine for a personal tool: on start-up, the worker runs any schedule whose last success is older than its interval. An always-on box (home server, small VPS) is optional later.

### 3.3 Data model (sketch)

A sketch in the repo's existing style (`Int` IDs, snake_case `@map`), with mappings omitted for brevity. The resume-side models are condensed from [04 §1.4](automated-job-search/04-resume-tailoring.md#14-relational-model-prisma-7-sketch), which explains each one.

```prisma
// ---------- Sources and companies ----------
model Source {                         // the registry from §2.5
  id          Int      @id @default(autoincrement())
  key         String   @unique         // "greenhouse", "lever", "ashby", "gmail_alerts", "adzuna", ...
  tosClass    String                   // allowed | gray | off_limits
  enabled     Boolean  @default(false)
  basisUrl    String                   // doc/terms page the classification rests on
  checkedAt   DateTime
  runs        SourceRun[]
}

model SourceRun {                      // mirrors CompanyOsintScan status/heartbeat
  id Int @id @default(autoincrement())
  sourceId Int; source Source @relation(fields: [sourceId], references: [id])
  status String; startedAt DateTime; finishedAt DateTime?
  requests Int @default(0); fetched Int @default(0); created Int @default(0)
  updated Int @default(0); closed Int @default(0); errorMessage String?
}

model Company {
  id          Int      @id @default(autoincrement())
  name        String
  atsVendor   String?                  // greenhouse | lever | ashby | workable | ...
  atsSlug     String?
  watch       Boolean  @default(false) // poll this board on schedule
  origin      String                   // seed_list | manual | alert_resolution
  etag        String?
  lastPolledAt DateTime?
  postings    JobPosting[]
  @@unique([atsVendor, atsSlug])
}

// ---------- Postings ----------
model JobPosting {                     // one canonical row per real job
  id            Int       @id @default(autoincrement())
  companyId     Int?
  company       Company?  @relation(fields: [companyId], references: [id])
  title         String
  normTitle     String                 // lowercased, "sr." -> "senior", "appsec" -> "application security"
  locationText  String?
  remoteType    String                 // remote | hybrid | onsite | unknown
  compMin       Decimal?; compMax Decimal?; compCurrency String?; compInterval String?
  descriptionHtml String?              // SANITIZED on ingest
  descriptionText String?
  applyUrl      String?                // employer URL preferred
  postedAt      DateTime?
  firstSeenAt   DateTime  @default(now())
  lastSeenAt    DateTime  @default(now())
  closedAt      DateTime?
  contentHash   String?
  triage        String    @default("new")  // new | shortlisted | dismissed | snoozed
  dismissReason String?
  snoozedUntil  DateTime?
  reviewedAt    DateTime?
  sightings     JobSighting[]
  screens       JobScreen[]
  application   JobApplication?
}

model JobSighting {                    // every place we saw it
  id          Int      @id @default(autoincrement())
  postingId   Int
  posting     JobPosting @relation(fields: [postingId], references: [id])
  source      String                   // greenhouse | linkedin_alert | indeed_alert | adzuna | hn | ...
  externalId  String                   // ATS job id, LinkedIn job id, Indeed jk, ...
  url         String                   // tracking params stripped; board links are for humans only
  raw         Json
  missingRuns Int      @default(0)
  firstSeenAt DateTime @default(now())
  lastSeenAt  DateTime @default(now())
  @@unique([source, externalId])
}

model SearchProfile {                  // one per track
  id Int @id @default(autoincrement())
  name String; track String            // swe | appsec
  titleInclude String[]; titleExclude String[]; textExclude String[]
  remoteTypes String[]; locations String[]; minSalary Int?; maxAgeDays Int @default(14)
  enabled Boolean @default(true)
}

model JobScreen {                      // LLM verdict, versioned by model + prompt
  id Int @id @default(autoincrement())
  postingId Int; posting JobPosting @relation(fields: [postingId], references: [id])
  model String; promptVersion String
  fitScore Int; verdict String; result Json
  inputTokens Int; outputTokens Int; createdAt DateTime @default(now())
}

model GmailSyncState { id Int @id @default(1); historyId String?; lastSyncAt DateTime? }

// JobApplication gains: jobPostingId Int? @unique, tailoredResumeId Int?

// ---------- Resumes (condensed; see appendix 04 §1.4) ----------
// SourceDocument  - each uploaded old resume: file bytes, sha256, extracted text, extractor + LLM versions
// Employer, Role  - facts: employer, title, start/end dates (never LLM-generated at tailoring time)
// Bullet          - every bullet ever written: text, status (draft|approved|retired), tracks[], metricNote
// BulletSource    - which old resume(s) each bullet came from, verbatim
// Skill, BulletSkill - canonical skills + aliases ("k8s" -> Kubernetes), tagged per bullet
// JobRequirement  - required | preferred | responsibility, with an exact sourceSpan from the JD
// TailoredResume, TailoredBullet (sourceBulletIds[] NOT EMPTY, verification Json), ResumeExport
```

**Dedup order** ([02 §4.3](automated-job-search/02-ats-apis.md#43-dedup-across-atss-and-boards)):
1. `(source, externalId)` exact.
2. Requisition ID within the same company.
3. A fuzzy key of `(normalized company, normalized title, country/state, remoteType)` plus `pg_trgm` similarity of the description.

Prefer the employer-ATS sighting as canonical, because it has the real apply URL and the freshest status.

### 3.4 Schedules

| Job | Cadence | Notes |
|---|---|---|
| `gmail:sync` | hourly | `history.list` from the stored `historyId` |
| `ats:poll` | every 6–12 h | one conditional GET per watched company |
| `aggregators:poll` | every 6 h | Adzuna `max_days_old=1`; Himalayas; HN thread on the 1st weekday of each month, then daily |
| `resolve:alerts` | after each Gmail sync | alert → ATS lookup; propose new watched companies |
| `screen:new` | every 2–4 h | submit unscored, filter-passing postings as one Message Batch; collect results |
| `postings:close` | daily | close after two consecutive complete misses |

---

## 4. Ranking and the review UI

### 4.1 Stage 1: deterministic filters (free, explainable)

These run in SQL or TypeScript, per `SearchProfile`:
- **Title include/exclude** patterns:
  - SWE: `(senior|sr\.?|staff|lead).*(software|backend|platform|full.?stack) engineer`
  - AppSec: `(application|product|software) security|appsec|security engineer`
  - Excludes: e.g. `intern|junior|manager|director`
- **Location and remote type.** Use the structured field where the ATS has one (Lever `workplaceType`, Ashby `workplaceType`/`isRemote`, Recruitee flags); otherwise parse the text.
- **Freshness:** `firstSeenAt` within N days.
- **Salary floor**, applied only when a salary is present. Never drop a posting just because salary is missing.
- **Text dealbreakers** you choose, e.g. "active TS/SCI", "must be onsite 5 days".
- **Already seen or dismissed:** never re-surface a dismissed job or its duplicates.

### 4.2 Stage 2: LLM screen (structured output)

One call per surviving posting. The candidate profile (a summary of your experience bank) and the rubric sit in a cached prompt prefix; the job description is the only per-call input. The response is constrained to a schema like this:

```ts
const JobScreen = z.object({
  fitScore: z.number(),                     // 0–100; clamp in code (schemas can't enforce bounds)
  verdict: z.enum(["strong", "possible", "weak", "no"]),
  track: z.enum(["swe", "appsec", "both", "neither"]),
  seniority: z.enum(["junior", "mid", "senior", "staff_plus", "unclear"]),
  remote: z.enum(["remote", "hybrid", "onsite", "unclear"]),
  salary: z.object({ min: z.number().nullable(), max: z.number().nullable(),
                     currency: z.string().nullable(), period: z.string().nullable() }),
  yearsRequired: z.number().nullable(),
  dealbreakers: z.array(z.string()),        // e.g. "clearance required", "onsite 5 days"
  mustHaves: z.array(z.object({
    requirement: z.string(),                // must be an exact substring of the JD (checked in code)
    met: z.enum(["yes", "partial", "no"]),
  })),
  whyFit: z.array(z.string()),              // ≤ 3, shown in the inbox
  concerns: z.array(z.string()),            // ≤ 3
  oneLine: z.string(),
});
```

- **Sort key:** `fitScore`, minus penalties for dealbreakers, plus a small boost for freshness and for a known salary. The formula is code you can read, not a second model call.
- **Requirement check:** `mustHaves[].requirement` strings that aren't exact substrings of the JD are dropped. This is the same span check used for tailoring ([04 §4.2](automated-job-search/04-resume-tailoring.md#42-recommended-tailoring-pipeline-select--rephrase--verify--human-diff--export)).

### 4.3 The review inbox (`/review`)

The design goal is a decision in about 10 seconds per job, with the keyboard.

```
Review · 23 new · 4 snoozed due                    j/k move · s shortlist · d dismiss · z snooze · o open · t tailor
─────────────────────────────────────────────────┬──────────────────────────────────────────────────────────────
▸ 92  Senior AppSec Engineer · Acme              │ Senior Application Security Engineer — Acme
      Remote US · $190–230k · 2d · GH  LI✉       │ Remote (US) · $190k–230k · first seen 2 days ago
  88  Sr. Software Engineer, Platform · Bar      │ Sources: Greenhouse (canonical) · LinkedIn alert
      Hybrid NYC · salary n/a · 1d · LI✉         │
  81  Product Security Engineer · Foo            │ Why it fits
      Remote US · $175–210k · 3d · Ashby         │  • Threat modeling + SAST rollout experience matches req #2
  64  Staff Backend Engineer · Baz               │  • Go + Kubernetes services match the platform stack
      Onsite SF · ⚠ dealbreaker: onsite · Lever  │ Gaps / risks
  …                                              │  • "Mobile security (iOS)": no evidence in your bank
                                                 │ Requirements   ✔ covered  ◐ partial  ✘ gap
                                                 │  ✔ 5+ yrs AppSec  ✔ SAST/DAST  ◐ cloud IAM  ✘ iOS
                                                 │ [sanitized description, matched terms highlighted]
```

**Keys:**
- `j`/`k` move.
- `s` shortlists the job: it creates a `JobApplication` in the existing **Initiation** column, copying the description and linking `jobPostingId`.
- `d` dismisses with a one-key reason:
  - `1` wrong level
  - `2` onsite/location
  - `3` salary
  - `4` stack or domain
  - `5` company
  - `6` clearance
  - `7` other
- `z` snoozes for 3 days.
- `o` opens the posting in a new tab: the employer URL, or the board link for you to click.
- `t` tailors a resume (shortlisted jobs only).

**List behavior:**
- New since your last visit comes first, sorted by score, grouped by track.
- A duplicate shows once, with source badges: Greenhouse, Lever, Ashby, LinkedIn alert ✉, and so on.
- Bulk actions: "dismiss everything below 40" and "mark all seen".

**Dashboard card:** new high-fit jobs today, per source, plus any source that is disabled or erroring.

### 4.4 Feedback loop

- **Filter suggestions.** Dismiss reasons are counted. When a pattern repeats, the inbox suggests a filter, e.g. *"You dismissed 9 jobs for 'clearance' this week. Add 'clearance required' to the AppSec dealbreakers?"* You accept or ignore it; nothing changes silently.
- **Examples in the prompt.** Your last ~20 shortlist and dismiss decisions (title + reason) can go into the cached screening prompt as examples. The model learns your taste without fine-tuning.

---

## 5. Resumes: library, experience bank, tailoring

All detail and citations are in [appendix 04](automated-job-search/04-resume-tailoring.md).

### 5.1 Import your old resumes once

Upload → hash (SHA-256) → extract text (`unpdf` / `mammoth`, in the worker, with a timeout and page cap) → LLM structuring into a JSON-Resume-shaped schema, with bullets copied verbatim → check each extracted bullet is a near-verbatim substring of the raw text → a review screen. Nothing is saved until you approve it. This is the pipeline jsonresume.org's own importer uses.

- **Merging versions:** bullets that appear in several old resumes, with slightly different wording, are clustered with `pg_trgm` similarity. You pick the canonical wording, and every source is recorded.
- **Approval:** only bullets you approve are eligible for tailoring.
- **Known gap:** `mammoth` drops Word headers and footers, so contact details placed there must be re-entered. They are facts in your profile anyway.

### 5.2 Why an experience bank, not "the best resume"

- **Citations** need stable IDs, so every bullet has one.
- **Two tracks** (SWE and AppSec) need different selections and summaries over the *same* facts.
- **Retiring** a bullet you no longer stand behind is a status change.
- **JSON Resume** (`@jsonresume/schema` 1.11) is the *export* format. Its bullets are plain strings with no IDs, so it can't carry provenance on its own; IDs ride along in its namespaced `custom` field.

### 5.3 Tailoring without fabrication

1. **Parse the JD into requirements** (required, preferred, responsibility). Each requirement must be an exact substring of the JD, checked in code, so the model can't invent requirements.
2. **Retrieve candidate bullets** per requirement: skill tags, then full-text search, then trigram similarity.
3. **Score with the LLM; scores only.** "Do not rewrite, merge, reorder, or invent bullets" (Resume-Matcher's rule).
4. **Select in code:** per-role caps, a page budget, recency, required-first coverage.
5. **Rephrase with a structured-output call** whose schema has **no fields** for employer, title, dates, location or education. Every output bullet must carry `sourceBulletIds[]`. Allowed operations: verbatim, reword, merge two bullets *of the same role*, reorder.
6. **Verify in code, failing closed:**
   - Citations exist and belong to the same role.
   - No number, %, $ or unit that isn't in the cited sources.
   - No tool or skill that isn't in the sources or their tags.
   - No verb inflation (used → built, contributed → led).
   - No new scope words ("team of N", "org-wide").
   - Similarity to the sources stays above a threshold.
   - No anachronisms (a tool claimed at a role that predates it).

   A failure goes back to the model once with the specific violation. If it still fails, the source text is used verbatim.
7. **Coverage report** per requirement: **covered** (bullet IDs shown), **injectable** (your bank proves it but the draft omits it; you choose whether to swap), or **gap**. Gaps are *never* filled by the model. The UI says "if true, add a bullet to your bank".
8. **You review a word-level diff** (source bullet ↔ tailored bullet) and accept, reject (revert to source) or edit each line. Your edits are re-verified.
9. **Export** PDF (Typst) and DOCX (`docx`) from the frozen, approved snapshot.
   - Extract the text back out of each file and assert that every word is present, the name comes first, contact details are in the body, roles are in order, and there are no icon glyphs.
   - The files download to you and attach to the `JobApplication`. Nothing is submitted.

Prior art with working, permissively licensed versions of these checks:
- [Resume-Matcher](https://github.com/srbhr/Resume-Matcher) (Apache-2.0): `_novel_numbers()`, the 0.45 grounding threshold, injectable vs non-injectable keywords.
- [career-ops](https://github.com/career-ops-hq/career-ops) (MIT): `verify-cv-facts.mjs`, a "reformulate, never fabricate" policy, and a posting-injection guard.

### 5.4 ATS-safe output (documented fact vs myth)

**Documented by vendors:**
- Greenhouse's own support article lists tables, headers and footers, graphics, image-only uploads, and files over 2.5 MB as causes of failed parses.
- Single column, standard headings ("Experience", "Skills", "Education"), contact details in the body, and real text (no scans) are documented by Greenhouse, Workable, RChilli and Textkernel.

**Not supported by evidence:**
- "75% of resumes are auto-rejected by ATS". This traces to an unsourced 2012 vendor pitch.
- "ATS can't read PDFs". False for text-based PDFs. Some vendors still *prefer* DOCX, so the tool produces both.

---

## 6. LLM choices and cost

> **Superseded (2026-12-17):** no hosted LLM API will be used; see the update at the top. This section is kept for reference.

### 6.1 Model choices

Prices come from Anthropic's model table as cached on 2026-11-03; confirm current prices before building.

| Task | Volume | Default model | Settings | Why |
|---|---|---|---|---|
| Screen postings (§4.2) | ~50–300 a day after filters | Claude Opus 5.5 (`claude-opus-5-5`) | `effort: "low"`, structured output, prompt-cached profile and rubric, **Message Batches** (50% off; most batches finish within an hour) | Not latency-sensitive; batching halves cost |
| Parse HN posts and alert emails without a clean DOM | tens a day | same | `effort: "low"` | Extraction |
| Import old resumes (§5.1) | a handful, once | same | Send the PDF itself so the model also sees page images (helps with two-column layouts) | One-time; accuracy matters |
| Tailor (§5.3) | a few a week | same | `effort: "high"`, streaming | Quality matters most here |
| Optional verification pass | per tailored resume | same, fresh context | Citations on, with each source bullet as its own document block | Citations can't be combined with JSON structured output in one call |

### 6.2 Cost estimates

Assumptions: a JD of about 1,500 input tokens, about 4,000 cached prefix tokens, and about 800 output tokens including low-effort thinking. Measure the real numbers with `count_tokens` and logged `usage` before trusting these.

| | Per posting | 100 postings/day | 300 postings/day |
|---|---|---|---|
| Opus 5.5 ($4 in / $20 out / $0.20 cache read per M tokens), standard | ~$0.023 | ~$68/mo | ~$205/mo |
| Opus 5.5 via Batches (50% off) | ~$0.011 | **~$34/mo** | ~$103/mo |
| Sonnet 5.5 ($2 / $10), via Batches | ~$0.006 | ~$17/mo | ~$51/mo |
| Haiku 5.5 ($0.10 / $0.50) | ~$0.0006 | ~$2/mo | ~$5/mo |
| Tailored resume, Opus 5.5 (≈12k in / 8k out + verification pass) | **~$0.27 each** | | |

- **What drives cost:** how many postings get past the free filters. Tighten titles and dealbreakers before reaching for a cheaper model.
- **Cheaper models:** a cheaper screening model, or a two-stage screen (cheap model first, Opus only on the top slice), is a reasonable trade-off. It's your call, listed in §9.

### 6.3 Implementation notes

- **Opus 5.5 effort:** thinking can't be turned off; `effort` is the dial, and its default is `medium`. Set it explicitly per task.
- **Refusals:** check `stop_reason` for `"refusal"` before reading content. AppSec vocabulary (exploits, red teaming) is benign but sits near the `cyber` safety category, so a rare decline is possible.
  - On synchronous calls, enable the server-side `fallbacks` option.
  - Batches don't accept `fallbacks`. Re-run any declined batch item as a normal call, or flag it in the inbox.
- **Privacy:** your resume and the JDs go to the model provider. If that's a concern for the one-time import, a local model can do the structuring step; everything downstream works on the bank.

---

## 7. Security notes (AppSec view)

1. **Job descriptions are untrusted HTML.**
   - Greenhouse returns entity-escaped HTML; others return raw HTML. Sanitize on ingest with an allowlist and render only the sanitized copy. Never `dangerouslySetInnerHTML` raw ATS or email HTML, which would be stored XSS in your own tool.
   - Don't load remote images from alert emails; they are tracking pixels.
2. **Prompt injection via postings.** A JD is attacker-controllable text read by an LLM.
   - The screening call has no tools.
   - The JD is delimited as data.
   - Output is schema-constrained and only advisory.
   - Tailoring receives only span-verified requirement strings, not the raw JD.
   - The fabrication verifier is code, not a model.
   - Consider porting career-ops' `posting-guard` checks for hidden text, zero-width characters and instruction-shaped lines.
3. **Email trust.** Ingest only messages with `dmarc=pass` for the board's domain (§2.3).
4. **SSRF.**
   - Any fetch of a user-supplied or email-derived URL goes through the fetcher's host allowlist (known ATS API hosts only) and rejects private, loopback and link-local addresses.
   - The tool never follows board tracking links (a policy reason as well as a security one).
5. **Secrets.**
   - The Gmail refresh token and API keys stay out of the repo (`.env*` is already gitignored).
   - Prefer `gmail.readonly` over IMAP, which needs full mailbox access.
   - On `invalid_grant`, alert and re-consent; never fall back to a broader scope.
6. **Exposure of what's already there.** Today `docker-compose.yml` publishes `3000`, `5432` and `5050` on **all interfaces**, with fixed credentials (`jobsearch123`, pgAdmin `admin123`), and the app has no authentication. Once it holds resumes, email-derived data and an OAuth token, bind those ports to `127.0.0.1` (e.g. `"127.0.0.1:3000:3000"`) and move credentials to `.env`. This is the first item in the roadmap.
7. **Uploaded resumes are untrusted files.**
   - Enforce size and page caps.
   - Parse in the worker with a timeout; mammoth warns about denial of service from pathological files.
   - Keep `externalFileAccess` off.
   - Store the bytes, never execute them.
8. **Template injection at export.** Pass resume data to Typst as JSON (`json("resume.json")`), never interpolated into `.typ` markup. Typst's `#` enters code mode.

---

## 8. Roadmap

Each phase is usable on its own.

| Phase | Deliverable | Key work |
|---|---|---|
| **0. Hygiene** (½ day) | Safe base for personal data | Bind compose ports to `127.0.0.1`; move DB and pgAdmin credentials to `.env`; add `.env.example` keys (`ANTHROPIC_API_KEY`, `ADZUNA_*`, Gmail client) |
| **1. Postings + review inbox, no AI** | New jobs from target companies, triaged by keyboard | `Source`, `Company`, `JobPosting`, `JobSighting`, `SourceRun`, `SearchProfile` models; polite fetcher; Greenhouse, Lever and Ashby adapters; seed and validate a company list (security seed lists + your picks); deterministic filters; `/review` page; shortlist → Kanban; a manual "Run now" button (same pattern as the OSINT scan) |
| **2. Automation + more sources** | Runs by itself; covers the big boards through your alerts | `worker` service with pg-boss schedules; Gmail ingestion (Personal-mode OAuth, DMARC gate, LinkedIn and Indeed parsers first); alert → ATS resolver and company-discovery loop; Adzuna, Himalayas and HN adapters; closed-posting detection; dashboard card |
| **3. Resume library + AI screening** | Ranked inbox with "why it fits" | Upload and import pipeline; experience bank and review screens; skills and aliases; `JobScreen` via Message Batches; dismiss-reason feedback |
| **4. Tailored resumes** | One-click draft, verified, diffed, exported | Requirement extraction with span checks; select → rephrase → verify; diff review UI; Typst + `docx` export with round-trip gate; attach to `JobApplication` |
| **5. Later / optional** | — | More ATS adapters (Workable, Recruitee, Gem, Pinpoint, Teamtailor RSS); pgvector if retrieval needs it; cover-letter drafts under the same grounding rules; analytics (response rate by source and track) |

**Prior art worth reading before building** (licenses checked; GPL and AGPL code shouldn't be copied into this repo):
- [career-ops](https://github.com/career-ops-hq/career-ops) (MIT): job evaluation and CV tailoring in Claude Code, with fact gates.
- [rubicon/career-ops-plugin-job-alerts](https://github.com/rubicon/career-ops-plugin-job-alerts) (MIT): Gmail alerts → DMARC gate → Greenhouse/Lever/Ashby resolution, closest to §2.3.
- [Resume-Matcher](https://github.com/srbhr/Resume-Matcher) (Apache-2.0): grounding checks.
- [JobSync](https://github.com/Gsync/jobsync) (MIT): the same Next 16 + Prisma 7 + Postgres stack.
- [matias-mn/job-radar](https://github.com/matias-mn/job-radar) (MIT): security-role focused. It falls back to fetching LinkedIn pages, which conflicts with your rules, so don't copy that part.

---

## 9. Decisions for you

1. **LLM model for screening.** Opus 5.5 via Batches (~$34/mo at 100 postings a day) is the default. A cheaper model or a two-stage screen is a cost trade-off for you to make (§6.2).
2. **Gmail access.** OAuth in Personal mode on your main account (narrow `gmail.readonly` scope, recommended), or a dedicated forwarding mailbox over IMAP (isolated, but an app password with full access to that mailbox).
3. **Gray sources, all off by default:**
   - SmartRecruiters (documented API, robots.txt says no)
   - Google-for-Jobs resellers such as JSearch (the cheapest way to see LinkedIn and Indeed postings, built on scraping Google)
   - paid ATS aggregators
4. **Scope.**
   - Federal roles (USAJOBS)?
   - Roles requiring a clearance: include them or make "clearance required" a dealbreaker?
   - Remote-only, or which metros for hybrid?
   - A salary floor?
5. **Where it runs.** Your laptop (it catches up when Docker starts) or an always-on machine.
6. **Resume privacy.** Send old resumes to a cloud model for the one-time import, or use a local model for that step.
