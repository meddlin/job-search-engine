# Job-board and job-data APIs for a personal job-search tool (status as of 2026-12-17)

> **Note:** This report was written before the "never violate a site's terms" rule was set, so its §4 ranking puts JSearch first. The [main document](../automated-job-search.md) re-ranks the sources under that rule and marks JSearch and the other Google-for-Jobs resellers gray-area, off by default.

**Scope.** Ways a job seeker can legitimately search job postings by program, for a scheduled personal tool. The tool runs every few hours, stores postings in Postgres, never auto-applies, and targets "Senior Software Engineer" and "Application Security Engineer" roles in the US (remote or hybrid).

**Method.** I read official developer docs and terms pages where they were reachable. I also sent small unauthenticated test requests to the public endpoints on 2026-12-17 (marked "probe 2026-12-17"); the request URL is cited as the source. Some official sites (Glassdoor, ZipRecruiter, Monster, CareerBuilder, LinkUp, The Muse, We Work Remotely's HTML pages, docs.indeed.com root) answered automated requests with HTTP 403 or a Cloudflare challenge. For those I used search-engine snippets of the official pages or secondary sources, and marked those claims **(unverified)**.

---

## 1. Bottom line

- **None of the big boards has a self-serve search API for job seekers.** That covers LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, Monster/CareerBuilder, Wellfound, Built In, Welcome to the Jungle, Hired, Levels.fyi and YC Work at a Startup. Their programs are employer/ATS-side and partner-only, or they have been retired. LinkedIn's, Indeed's, Dice's and YC's terms explicitly forbid scraping ([LinkedIn UA §8.2](https://www.linkedin.com/legal/user-agreement), [Indeed ToS](https://www.indeed.com/legal), [Dice T&C](https://www.dice.com/about/terms-and-conditions), [YC legal](https://www.ycombinator.com/legal)).
- **The cleanest high-quality free source is the employers' own ATS job-board APIs.** These are Greenhouse, Lever, Ashby and SmartRecruiters. They need no auth, return full descriptions and posted dates, and often include salary ([Greenhouse](https://docs.greenhouse.io/job-board.html), [Lever](https://github.com/lever/postings-api), [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api)). The catch: you query per company, so you have to keep a target-company list.
- **The cheapest broad coverage of what's posted on LinkedIn, Indeed, Glassdoor and ZipRecruiter is Google for Jobs, via a resold API.** The main options are JSearch (about $0.003/request pay-per-use), SerpApi and SearchAPI.io. These vendors scrape Google, and Google is suing SerpApi over exactly that ([SEL](https://searchengineland.com/google-loses-key-dmca-claims-against-serpapi-in-scraping-lawsuit-483185), [SEJ](https://www.searchenginejournal.com/google-amends-serpapi-suit-with-content-licensing-terms/585505/)), so there is vendor-continuity risk.
- **Free aggregators worth wiring up:** Adzuna (free key, US, `max_days_old`, salary, personal job search explicitly permitted), Himalayas (free, remote-only, 461 US AppSec hits today), and HN "Who is hiring" via Algolia.
- **Sources that look useful but aren't today:**
  - **Remotive:** the public API returned the same 12 jobs whatever the filters (probe 2026-12-17).
  - **The Muse:** its API endpoint sits behind a Cloudflare challenge (probe 2026-12-17).
  - **Careerjet:** you must declare fixed IPs, and its terms forbid building a job database.
  - **Arbeitnow:** focused on Germany.
  - **Google Cloud Talent Solution:** searches only your own uploaded jobs.

---

## 2. Summary table

Legend: **Yes** = usable by a job seeker today; **Partner** = partner/employer-only; **Retired** = shut down; **None** = no API found.

| # | Source | API for seekers today? | Auth / cost | Key filters | Description | Salary | Coverage for US senior SWE / AppSec | Terms that matter for this tool |
|---|---|---|---|---|---|---|---|---|
| 1 | LinkedIn | **Partner** (posting only; not accepting new Job Posting API partners) | — | — | — | — | Huge, but no access | UA §8.2 bans scraping, bots, copying |
| 2 | Indeed | **Retired** (Publisher/job search); partner APIs are employer-side | — | — | — | — | Huge, but no access | ToS bans bots/scrapers/"Agentic AI" without written permission |
| 3 | Glassdoor | **Retired** (legacy API returns HTTP 410) | — | — | — | — | Merged into Indeed | — |
| 4 | ZipRecruiter | **Partner** (posting/ATS APIs) (unverified) | — | — | — | — | Large, but no access | — |
| 5 | Dice | **None** (legacy API host NXDOMAIN) | — | — | — | — | Strong for tech | T&C bans robots, spiders, data-mining |
| 6 | Monster / CareerBuilder | **None**; bankrupt 2025, assets sold | — | — | — | — | Declining | — |
| 7 | Wellfound | **None** (unverified) | — | — | — | — | Startups | — |
| 8 | Built In | **None** (unverified) | — | — | — | — | Good for tech hubs | — |
| 9 | Welcome to the Jungle (Otta) | **None** (unverified) | — | — | — | — | Modest in US | — |
| 10 | Hired | **Retired** (folded into LHH, June 14, 2024) | — | — | — | — | — | — |
| 11 | Levels.fyi | **Partner** REST API (comp data, contact sales); free personal MCP server includes "open jobs" | Free MCP, 20–60 calls/min | Not documented | ? | Yes, if posted | Good for big tech | Terms for MCP use not stated |
| 12 | YC Work at a Startup | **None** | — | — | — | — | YC startups | YC terms ban scraping |
| 13 | **Adzuna** | **Yes** | Free key; paid tiers; limits shown in account | keywords (and/or/phrase/exclude), `title_only`, `where`+`distance`, `max_days_old`, salary min/max, pagination; **no remote flag** | **Snippet only** | Yes (may be predicted) | Broad US aggregator | Personal job search explicitly permitted; attribution if you publish |
| 14 | Jooble | **Yes** (key by request form) | Free: 100 req/day/key/country | keywords, location, radius, salary, page | Snippet | String | Broad aggregator | Request form asks for a website (unverified whether personal use is approved) |
| 15 | Careerjet | **Yes, for publishers** (v4) | Publisher key + **declared fixed IPs** | keywords, location, sort=date, contract/hours, page | Excerpt | Yes | Broad aggregator | Bans building an independent job DB/index |
| 16 | **USAJOBS** | **Yes** | Free key (request form) | Keyword, PositionTitle, LocationName, `RemoteIndicator`, `DatePosted` 0–60, salary, series code 2210 | Summary + duties | Yes | Federal only | Store/reuse allowed; don't imply endorsement |
| 17 | The Muse | **Unclear**: Cloudflare challenge on API (probe) | Key optional (unverified) | category, level, location, company | Full HTML (unverified) | No (unverified) | Small, curated | — |
| 18 | Remotive | **Yes, but nearly empty** (12 jobs; filters ignored) | None | — | Full HTML | Sometimes | Tiny | Max 4 req/day; 24 h delay; attribution; paid API "starting budget $5k/mo" |
| 19 | RemoteOK | **Yes** | None | None that work (`?tag=security` returned nothing) | Full HTML | Fields present, often 0 | Small (100 latest jobs) | Followed backlink + "Remote OK" attribution required |
| 20 | We Work Remotely | **RSS: Yes**; API is for posting (unverified) | None | Category feeds only | Full HTML | No | Small–medium, remote | Attribution for RSS; API terms ban storing (unverified) |
| 21 | **Himalayas** | **Yes** | None; free key raises limit to 60/min and 10k/day | `q`, `country`, `seniority`, `employment_type`, `timezone`, `sort`, `page`; cursor on browse | Full HTML + excerpt | Yes | Remote only; 461 US AppSec hits | Unchanged apply link; visible attribution; don't syndicate; remove expired |
| 22 | Jobicy | **Yes** | None | `count` ≤100, `geo`, `industry`, `tag`, `level`, `type`, cursor | Full HTML | Yes | Small, remote | Credit Jobicy with link; caching allowed |
| 23 | Arbeitnow | **Yes** | None | `page` (300/page) | Full HTML | No | Germany/Europe-focused | Link back appreciated; commercial use needs a fee |
| 24 | Findwork.dev | **Yes** (token) | Free account token (unverified) | search, location, remote, sort (unverified) | ? | ? | Aggregates HN/YC/RemoteOK/WWR etc. | Docs behind login (unverified) |
| 25 | **HN "Who is hiring"** | **Yes** | None | Algolia: `query`, `tags=comment,story_<id>`, `numericFilters` | Full comment text (unstructured) | Inline text | ~234 posts in Dec 2026; startup-heavy | Algolia: 10k req/h/IP; Firebase: "no rate limit" |
| 26 | Working Nomads | **Yes** (undocumented feed) | None | None | Full HTML | No | Small, remote | Terms not found (unverified) |
| 27 | **ATS job-board APIs** (Greenhouse, Lever, Ashby, SmartRecruiters) | **Yes** (per company) | None | Per company; Lever has team/location/commitment filters | **Full** | Ashby `compensation`; Greenhouse `pay_input_ranges` per job; Lever `salaryRange` | Excellent for named target companies | Official public endpoints meant for career sites |
| 28 | **JSearch** (OpenWeb Ninja) | **Yes** (paid) | $0.03 per 10 requests pay-per-use; 50-request free trial; RapidAPI tiers (unverified) | `query`, `country`, `date_posted` (today/3days/week/month), `work_from_home`, `employment_types`, `job_requirements`, `radius`, `exclude_job_publishers`, 10/page | Yes | min/max/period | Broad: Google for Jobs (LinkedIn, Indeed, Glassdoor, ZipRecruiter, …) | Data scraped from Google; vendor risk |
| 29 | **SerpApi** Google Jobs | **Yes** (paid) | Free 250/mo; $25/1k; $75/5k | `q`, `location`/`uule`, `gl`, `hl`, `lrad`, `uds` filters, `next_page_token`; `chips`/`ltype` deprecated | Yes (full text unverified) | `detected_extensions.salary` | Same as JSearch | Google ToS bans automated access; Google v. SerpApi pending |
| 30 | SearchAPI.io Google Jobs | **Yes** (paid) | 100 free; $40/10k | `q`, `location`/`uule`/lat-long, `gl`, `hl`, `next_page_token` | Yes | Inside description | Same | Same vendor risk |
| 31 | **TheirStack** | **Yes** (paid) | 350 free credits/mo; 1 credit per job; $45/5k, $69/10k, $85/20k | Title (keyword/regex), country, `workplace_types_or`, `posted_at_*`, `discovered_at_*`, salary, description, company; ≤500/page | **Full (markdown)** | Normalized USD | Broad (381k sources) | Credits charged on every repeat fetch |
| 32 | Coresignal (Jobs API) | **Yes** (paid) | 2,000-credit 7-day trial; Mini $49/2,500; search free, collect 1 credit per job | Elasticsearch DSL | Yes (unverified) | ? | Broad (multi-source) | — |
| 33 | **Fantastic.jobs** (Active Jobs DB) | **Yes** (paid) | 14-day trial (500 jobs); $45/5k jobs, $95/20k jobs | `time_frame` 1h/24h/7d/6m, title/description/location (+advanced), `ai_work_arrangement`, `ai_experience_level`, `date_posted_gte`, `has_salary`, ≤1000/page | Full (text/HTML) | Source + AI-normalized | Direct from 300k+ career sites across 76 ATSs | `*_derived` location fields removed 2027-02-22 |
| 34 | Apify actors | **Third-party scrapers** | Free $5/mo usage; actors ~$0.30–$20 per 1k results | Actor-specific | Varies | Varies | Any site | Inherits target site's ToS (LinkedIn/Indeed ban scraping) |
| 35 | LinkUp | **Enterprise only** (unverified) | Quote only (unverified) | — | — | — | Employer-site data | Not for individuals |
| 36 | Techmap (jobdatafeeds) | **Yes** (paid) | 1,000 jobs free/mo; $1 per 1,000 jobs | (see docs) | Full | ? | Global (310+ portals) | — |
| 37 | Mantiks | **Sales tool, not job search** | API from €190/mo (annual) | — | — | — | — | B2B prospecting |
| 38 | Google Cloud Talent Solution | **Not applicable**: searches only your own job corpus | GCP billing | — | — | — | — | — |
| 39 | JobsPipe (newer entrant) | **Yes** (paid) | 1,000 free credits; "Seeker" $19.60/mo for 10k credits | (unverified) | ? | ? | "60+ sources" (unverified) | Source provenance unverified |

---

## 3. Notes per source

### 3.1 Big boards

**LinkedIn: no job-seeker API; partner-only posting; scraping banned.**
- **What exists.** LinkedIn's Talent APIs are Apply Connect, Apply with LinkedIn, the Job Posting API, CRM Connect and Recruiter System Connect. All are ATS/employer integrations ([MS Learn, updated 2026-09-09](https://learn.microsoft.com/en-us/linkedin/talent/)).
- **Job Posting API.** The page says: "We are currently not accepting new partnerships for LinkedIn's Job Posting API." Use is "restricted to those developers approved by LinkedIn" ([Job Posting API overview, updated 2026-12-04](https://learn.microsoft.com/en-us/linkedin/talent/job-postings/api/overview)).
- **Search.** There is no search/read endpoint for other people's jobs.
- **Terms.** The User Agreement (effective Nov 3, 2025), §8.2, forbids using "software, devices, scripts, robots…to scrape or copy the Services" and using "bots or other unauthorized automated methods" ([LinkedIn UA](https://www.linkedin.com/legal/user-agreement)).
- **Practical route.** Google-for-Jobs-based APIs (§3.3) return many LinkedIn-sourced listings via `apply_options`. Another option is parsing LinkedIn job-alert emails from your own inbox. That is my suggestion, not a LinkedIn-sanctioned API, and §8.2's "copy, use…information obtained from the Services" language still applies.

**Indeed: public Publisher/job-search API retired; only partner (employer/ATS) APIs remain.**
- **Evidence (probe 2026-12-17):**
  - The old Publisher API docs URL now redirects to Indeed's engineering blog ([opensource.indeedeng.io/api-documentation/docs/job-search/](https://opensource.indeedeng.io/api-documentation/docs/job-search/)).
  - The legacy host `api.indeed.com` has no A record and connections fail.
  - The old RSS endpoint returns 404 ([rss.indeed.com/rss?q=…](https://rss.indeed.com/rss?q=security+engineer&l=remote)).
- **Retirement year.** Secondary sources say 2023 (unverified) ([JobsPipe history](https://jobspipe.dev/blog/indeed-api-guide)).
- **Remaining APIs.** docs.indeed.com covers Job Sync, Indeed Apply, Disposition Sync and Sponsored Jobs, for approved partners only. The root page returned 403 to my fetcher; this description comes from secondary sources (unverified) ([vorplabs](https://vorplabs.com/agent-tools/indeed-api)). The official release notes do list the "Publisher JavaScript Plugin" under job postings ([docs.indeed.com/release-notes](https://docs.indeed.com/release-notes)).
- **Terms.** The ToS was last updated Sep 29, 2026. It prohibits using "any automated system (bots, scrapers, spiders, AI or Agentic AI) to access, data-mine…without Indeed's express written permission." It adds: "scraping the database…is strictly prohibited" ([Indeed ToS](https://www.indeed.com/legal)).

**Glassdoor: API retired; brand merged into Indeed.**
- **Probe.** The legacy endpoint answers **HTTP 410 Gone** (probe 2026-12-17: [api.glassdoor.com/api/api.htm?…action=jobs-prog](https://api.glassdoor.com/api/api.htm?v=1&format=json&action=jobs-prog)).
- **Developer page.** Returns 403 to automated clients.
- **Merger.** Recruit announced in July 2025 that Glassdoor operations would be folded into Indeed ([Bloomberg](https://www.bloomberg.com/news/articles/2025-07-10/indeed-glassdoor-to-cut-1-300-jobs-in-ai-focused-consolidation); news, not primary). A later legal merger is reported by one source (unverified) ([Reworked](https://www.reworked.co/employee-experience/glassdoor-folds-into-indeed/)).

**ZipRecruiter: partner/employer APIs only (unverified).**
- **Docs.** The Partner Platform docs describe Basic-auth partner APIs for creating and updating jobs (`/partner/v0/job`). They returned 403 to my fetcher, so this comes from search snippets ([ZipRecruiter partner docs](https://www.ziprecruiter.com/partner/documentation/), [Job API](https://www.ziprecruiter.com/partner/documentation/job-api/)) (unverified).
- **Public search.** None found. SearchAPI.io sells a scraped "ZipRecruiter Jobs API" ([SearchAPI](https://www.searchapi.io/docs/ziprecruiter-jobs-api)) (unverified content), which is third-party scraping.

**Dice: no API; terms ban automated retrieval.**
- **Legacy API.** The old host `service.dice.com` is NXDOMAIN (probe 2026-12-17).
- **RSS.** `www.dice.com/jobs/rss` returns an HTML page, not RSS.
- **Terms.** Dice's T&C bar "spiders, robots…not approved by Dice to navigate, search or store information" and any "robot, spider…to retrieve, index, 'data mine'" ([Dice T&C](https://www.dice.com/about/terms-and-conditions)).
- **Coverage.** Many Dice postings show up in Google for Jobs (§3.3).

**Monster / CareerBuilder: no API.**
- **Bankruptcy.** CareerBuilder + Monster filed Chapter 11 in June 2025 ([Bloomberg Law](https://news.bloomberglaw.com/bankruptcy-law/careerbuilder-monster-files-for-bankruptcy-plans-asset-sale)).
- **Sale.** Bold won the job-board assets at auction ([SIA](https://www.staffingindustry.com/news/global-daily-news/bold-has-winning-bid-for-careerbuilder-monster-in-bankruptcy-proceeding)). Both are news sources, not primary.
- **API.** Both sites returned 403 to automated requests. No developer program found (unverified).

**Wellfound (AngelList Talent): no public API (unverified).**
- **Company.** Wellfound has been an independent company since its Nov 2022 rebrand ([Wellfound About](https://wellfound.com/about)).
- **API.** No official developer docs found. The "no API" claim comes from vendor blogs ([JobsPipe](https://jobspipe.dev/blog/wellfound-api)) (unverified).
- **Terms.** I could not find a scraping clause in the Talent General Terms page ([wellfound.com/terms](https://wellfound.com/terms)).

**Built In: no official API found (unverified).** Search results show only third-party scrapers ([example](https://apify.com/parsebird/builtin-jobs-scraper)). Guessed terms URLs (`/terms`, `/terms-of-use`) returned 404.

**Welcome to the Jungle (formerly Otta): no official job-seeker API found (unverified).** Only third-party scrapers, some of which hit WTTJ's Algolia backend ([example](https://apify.com/automation-lab/welcome-to-the-jungle-jobs-scraper/api)).

**Hired: retired.** Hired's own notice says Hired was incorporated into LHH Recruitment Solutions as of June 14, 2024 ([Hired blog](https://hired.com/blog/employers/company-update-hired-lhh-recruitment-solutions/)).

**Levels.fyi: no self-serve jobs API; free personal MCP server.**
- **REST API and CLI.** "Available on request," with a contact-sales form, and focused on compensation data ([levels.fyi/api-access](https://www.levels.fyi/api-access)).
- **Free MCP server.** The same page offers a free MCP server ("Looking for pay and jobs data for yourself?"). The MCP page:
  - names the URL `https://mcp.levels.fyi/` and says coverage includes "open jobs";
  - sets limits of 20 tool calls/min without an account and 60/min with a free account ([levels.fyi/mcp](https://www.levels.fyi/mcp/));
  - does not document job-search filters or terms.
- **Fit.** It's built for AI assistants, not cron jobs. Treat it as experimental.

**YC Work at a Startup: no API.**
- **Terms.** YC's terms prohibit "data mining, robots, scraping or similar data gathering" ([YC legal](https://www.ycombinator.com/legal)).
- **Site.** `workatastartup.com` returned HTTP 406 to a scripted request (probe).
- **Coverage.** YC companies post heavily in HN "Who is hiring" and use Ashby/Greenhouse/Lever (see §3.2 and §3.4).

### 3.2 Aggregators and free feeds

**Adzuna: best free broad US aggregator.**
- **Endpoint.** `GET https://api.adzuna.com/v1/api/jobs/{country}/search/{page}?app_id=…&app_key=…` ([overview](https://developer.adzuna.com/overview), [search docs](https://developer.adzuna.com/docs/search)).
- **Parameters (from the OpenAPI spec):** `what`, `what_and`, `what_phrase`, `what_or`, `what_exclude`, `title_only`, `where`, `distance`, `max_days_old`, `category`, `sort_by`/`sort_dir`, `salary_min`/`salary_max`, `salary_include_unknown`, `full_time`/`permanent`/`contract`, `company`, `results_per_page` ([spec](https://developer.adzuna.com/swagger/spec/test2.json)).
- **No remote filter.** Use `what_or=remote hybrid` or filter after fetching.
- **Fields:** `title`, `description`, `redirect_url`, `company.display_name`, `location`, `created`, `salary_min`/`salary_max`, `salary_is_predicted`, `contract_type`/`contract_time`, `category`, `id`.
- **Snippet only.** "We currently only provide a snipped of the job description" ([search docs](https://developer.adzuna.com/docs/search)).
- **Terms:**
  - "Personal job search" is a permitted use.
  - Every user gets a free key immediately; "plans…and their limits, are shown in your account," and paid plans exist "for personal and academic use at higher volumes."
  - Publishing listings requires an "Adzuna" label linked to Adzuna.
  - Multiple accounts per individual count as misuse ([ToS](https://developer.adzuna.com/docs/terms_of_service)).
- **Free-tier numbers.** Commonly cited as 25/min, 250/day, 1,000/week, 2,500/month ([JobsPipe, secondary](https://jobspipe.dev/blog/adzuna-api)) (unverified). Five searches × 6 runs/day × 1–2 pages = 30–60 calls/day, within that.

**Jooble.**
- **Endpoint.** `POST https://jooble.org/api/{key}` with a JSON body: `keywords` (required), `location` (required), `radius`, `salary`, `page`, `ResultOnPage`, `SearchMode`, `companysearch`.
- **Fields:** `title`, `location`, `snippet`, `salary`, `source`, `type`, `link`, `company`, `updated`, `id`.
- **Limits.** Free plan is 100 requests/day per key, per country, reset at midnight UTC; you can ask for more. Each country domain needs its own key ([Jooble help center](https://jooblehelpcenter.freshdesk.com/en/support/solutions/articles/60001448238-rest-api-documentation)).
- **Key request.** The form asks for name, position, email, **website** and phone ([jooble.org/api/about](https://jooble.org/api/about)). Whether a personal, no-website use is approved is unverified.
- **Gaps.** There is no documented date filter, so sort and dedupe on `updated`.

**Careerjet (API v4).**
- **Endpoint.** `GET https://search.api.careerjet.net/v4/query`, with HTTP Basic auth (key as username).
- **Required parameters:** `user_ip` and `user_agent`.
- **Optional parameters:** `locale_code` (e.g., `en_US`), `keywords`, `location`, `sort=date`, `contract_type`, `work_hours`, `page` (1–10), `page_size` (≤100).
- **Fields:** title, company, date, description excerpt, locations, salary min/max/type, url ([Careerjet API](https://www.careerjet.com/partners/api/)).
- **Terms (the blockers):**
  - Partners must declare their IPs, and "Dynamic IP addresses or serverless environments…are not supported."
  - Prohibited: building "an independent job database or search index," bulk extraction, and AI/ML training ([API T&C](https://www.careerjet.com/partners/api/terms-and-conditions)).
  - Storing results in Postgres plausibly conflicts with that. **Skip.**

**USAJOBS (federal only).**
- **Endpoint and headers.** `GET https://data.usajobs.gov/api/Search` with headers `Host: data.usajobs.gov`, `User-Agent: <your email>` and `Authorization-Key: <key>` ([auth guide](https://developer.usajobs.gov/guides/authentication)).
- **Getting a key.** Via a request form (name, email, phone, org, use description). The page does not mention a fee ([request form](https://developer.usajobs.gov/apirequest/)).
- **Filters:** `Keyword`, `PositionTitle`, `LocationName`+`Radius`, `RemoteIndicator`, `DatePosted` (0–60), `RemunerationMinimumAmount`, `JobCategoryCode` (2210 = IT incl. INFOSEC), `ResultsPerPage` ≤500, `Page`.
- **Fields:** PositionTitle, OrganizationName, PositionURI, ApplyURI, PositionRemuneration, PublicationStartDate, JobSummary, MajorDuties ([search API](https://developer.usajobs.gov/api-reference/get-api-search)).
- **Limits.** 10,000 rows per query and 500 per page ([rate limiting](https://developer.usajobs.gov/guides/rate-limiting)).
- **Terms.** Public data "may be copied, stored, reformatted." Attribution is encouraged. Don't imply OPM endorsement ([ToS](https://developer.usajobs.gov/guides/terms-of-service)).
- **Probe.** An unauthenticated call returns 401, so the API is live (probe 2026-12-17).
- **Relevance.** Only if federal AppSec roles are of interest.

**The Muse: status unclear, likely unusable for a server job.**
- **Probe.** The docs ([themuse.com/developers/api/v2](https://www.themuse.com/developers/api/v2)) and the API endpoint (`https://www.themuse.com/api/public/jobs?page=1`) both returned **HTTP 403 with `cf-mitigated: challenge`**, i.e., a Cloudflare bot challenge (probe 2026-12-17).
- **Rate limits.** Directory sites cite 500 req/h without a key and 3,600 with one ([APIs.io](https://apis.io/providers/themuse/)) (unverified).
- **Coverage.** Small, curated, skews to non-senior roles (unverified).

**Remotive: effectively empty for this purpose.**
- **Docs.** The README says `GET https://remotive.com/api/remote-jobs` returns "all active" jobs, with `category`, `company_name`, `search` and `limit` filters. It asks for at most 4 requests/day, blocks more than 2/min, delays jobs 24 h, requires attribution, and forbids passing jobs to third-party sites ([remote-com/remote-jobs-api](https://github.com/remotive-com/remote-jobs-api), [remotive-io/remote-jobs-api](https://github.com/remotive-io/remote-jobs-api)).
- **Probe 2026-12-17.** The response's `job-count` was **12**, and identical 12 jobs came back for no filter, `category=devops` and `search=python`.
- **Paid API.** The legal notice inside the response says the private paid API has a "starting budget [of] $5k/mo" ([live response](https://remotive.com/api/remote-jobs)).

**RemoteOK.**
- **Endpoint.** `GET https://remoteok.com/api` returned the 100 most recent jobs (probe 2026-12-17).
- **Fields:** `id`, `epoch`/`date`, `company`, `position`, `tags`, `description` (HTML), `location`, `salary_min`/`salary_max`, `apply_url`, `url`.
- **Filtering.** `?tag=security` returned only the legal notice. None of the 100 jobs matched "security."
- **Terms (inside the feed).** "Please link back (with follow, and without nofollow!)…and mention Remote OK as a source…If you do not we'll have to suspend API access"; don't use the logo ([remoteok.com/api](https://remoteok.com/api)).
- **Volume.** Low for AppSec.

**We Work Remotely.**
- **Feeds.** Category RSS feeds are live (probe 2026-12-17):
  - `https://weworkremotely.com/remote-jobs.rss` (all, 100 items)
  - `/categories/remote-full-stack-programming-jobs.rss`
  - `/categories/remote-back-end-programming-jobs.rss`
  - `/categories/remote-devops-sysadmin-jobs.rss`
  - `/categories/remote-programming-jobs.rss`
- **Item fields:** `title` ("Company: Title"), `region`, `category`, `description` (full HTML), `pubDate`, `link`, `guid`.
- **Feed terms (unverified).** The feed page (403 to my fetcher) reportedly says anyone can use the feed and asks for attribution back to WWR ([feed page](https://weworkremotely.com/remote-job-rss-feed)).
- **API terms (unverified).** WWR's API is for *posting* jobs. Its API terms reportedly say "scraping, copying, saving, or storing our data is strictly prohibited" ([API terms](https://weworkremotely.com/api-terms-and-guidelines)) (unverified; 403). Read the feed page yourself before persisting WWR data.

**Himalayas: best free remote source.**
- **Endpoints.**
  - Browse: `GET https://himalayas.app/jobs/api` (cursor, `limit` ≤20).
  - Search: `GET https://himalayas.app/jobs/api/search` with `q`, `country`, `seniority`, `employment_type`, `timezone`, `sort`, `page`, `company`, `worldwide`.
  - Open/closed check: `GET /jobs/api/companies/:company/jobs/:slug` returns 200/410/404.
- **Rate limits.** With a free key: 60 req/min and 10,000/day. No key: lower. Responses are cached ≥1 h.
- **Fields:** title, excerpt, full HTML description, company, min/max salary + currency + period, `pubDate`, `expiryDate`, `applicationLink`, `guid`, location/timezone restrictions.
- **Terms:** use `applicationLink` unchanged; show a link to Himalayas as source; display only on your own sites/apps; don't pass jobs to other boards or aggregators; remove expired jobs ([himalayas.app/api](https://himalayas.app/api)).
- **Probe 2026-12-17.** `q=application security engineer&country=US` returned `totalCount` **461**, several with salary ranges ([request](https://himalayas.app/jobs/api/search?q=application%20security%20engineer&country=US)).

**Jobicy.**
- **Endpoint.** `GET https://jobicy.com/api/jobs` (legacy `/api/v2/remote-jobs` still works but answers with a migration notice). Parameters: `count` 1–100, `geo`, `industry`, `tag`, `level`, `type`, `cursor`.
- **Limits.** 30 req/s per IP; sync at most hourly. The feed covers the last 7 days.
- **Fields:** jobTitle, companyName, jobGeo, jobLevel, jobExcerpt, jobDescription (HTML), pubDate, expiryDate, salaryMin/Max/Currency/Period, url.
- **Terms.** "Clearly credit Jobicy as the original source"; storage and caching are allowed. Apply links on the free API point to Jobicy pages ([Jobicy API/RSS](https://jobicy.com/jobs-rss-feed); live response API version 2.4.1, [jobicy.com/api/jobs](https://jobicy.com/api/jobs?count=5&geo=usa&tag=security)).
- **Volume.** Small.

**Arbeitnow.**
- **Endpoint.** `GET https://www.arbeitnow.com/api/job-board-api?page=N`, 300 jobs/page, updated hourly.
- **Terms (from the response's `meta.terms`).** "Free public API…I would appreciate linking back…For commercial use, please get in touch."
- **Probe 2026-12-17.** Page 1 was almost entirely German jobs; 15 of 300 were remote ([live response](https://www.arbeitnow.com/api/job-board-api)). **Not useful for US.**

**Findwork.dev.**
- **API.** `https://findwork.dev/api/jobs/` returns 401 "Authentication credentials were not provided" without a token (probe). Developer docs require signing in ([findwork.dev/developers](https://findwork.dev/developers/)).
- **Site.** Live. A security-engineer search showed 1,501 results, sourced from HN, YC, RemoteOK, WWR and others ([findwork.dev](https://findwork.dev/?search=security+engineer)).
- **Unverified.** Limits and terms. It largely duplicates sources you can hit directly.

**HN "Who is hiring": free, high signal for startups.**
- **Finding the thread.** The `whoishiring` account posts the thread at 11 AM ET on the first weekday of each month ([user API](https://hacker-news.firebaseio.com/v0/user/whoishiring.json)). Get the latest via Algolia: `https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring` (Dec 2026 thread id 50716606).
- **Searching it.**
  - Algolia: `https://hn.algolia.com/api/v1/search?tags=comment,story_50716606&query=security`. This returned 47 hits (probe).
  - Full tree: `https://hn.algolia.com/api/v1/items/50716606`, with 234 top-level posts (probe).
- **Rate limits.**
  - Algolia: "limiting the number of API requests from a single IP to 10,000 per hour" (rendered docs page, [hn.algolia.com/api](https://hn.algolia.com/api)).
  - Official Firebase API: "There is currently no rate limit" ([HackerNews/API](https://github.com/HackerNews/API)).
- **Cost of parsing.** Posts are free text (`Company | Role | REMOTE (US) | …`), so expect an LLM or regex parsing step.

**Working Nomads (extra).** `GET https://www.workingnomads.com/api/exposed_jobs/` returned 43 jobs with url, title, full HTML description, company, category, tags, location and pub_date (probe 2026-12-17). No documentation or terms found (unverified).

### 3.3 Commercial / paid job-data APIs

**Google for Jobs (via SERP resellers).**
- **No official API.** Google has no API for searching Google for Jobs.
- **Google's terms.** Google's ToS (effective July 30, 2026) prohibits "using automated means to access content from any of our services in violation of the machine-readable instructions" ([Google ToS](https://policies.google.com/terms)).
- **Litigation.** Google sued SerpApi (N.D. Cal.) in Dec 2025. The court dismissed the first DMCA claims, and Google filed a Second Amended Complaint in Dec 2026 ([SEL](https://searchengineland.com/google-loses-key-dmca-claims-against-serpapi-in-scraping-lawsuit-483185), [SEJ](https://www.searchenginejournal.com/google-amends-serpapi-suit-with-content-licensing-terms/585505/), [docket](https://storage.courtlistener.com/recap/gov.uscourts.cand.461513/gov.uscourts.cand.461513.1.0.pdf)). These are news sources; status reported as pending.
- **Risk.** The legal exposure is mainly the vendor's. Your risk is the service going away or degrading.

**JSearch (OpenWeb Ninja, also on RapidAPI): cheapest broad coverage.**
- **Source.** Google for Jobs ("covering LinkedIn, Indeed, Glassdoor, ZipRecruiter and other public job sites").
- **Endpoints:** `/jsearch/search-v2`, `/jsearch/job-details` (batch ≤20 ids), `/jsearch/estimated-salary`, `/jsearch/company-job-salary`.
- **Search parameters:**
  - `query` (put title and location in the query, e.g., "application security engineer in United States")
  - `cursor`, and `num_pages` 1–20 ("Each page (containing up to 10 results)…consumes one request credit")
  - `country` (default `us`)
  - `date_posted` ∈ {all, today, 3days, week, month}
  - `work_from_home` (bool), `employment_types`, `job_requirements`, `radius` (internally Google `lrad`, not strictly followed), `exclude_job_publishers`, `fields`
- **Fields include:** `job_id`, `job_title`, `employer_name`, `job_publisher`, `job_apply_link`, `apply_options`, `job_apply_is_direct`, `job_description`, `job_is_remote`, `job_posted_at_datetime_utc`, `job_min_salary`/`job_max_salary`/`job_salary_period`, `job_highlights`, `job_city`/`job_state`/`job_country` ([OpenAPI spec](https://agents.openwebninja.com/zcj/0lg9a8v8ch3e/services/jsearch/openapi.json), [OpenWeb Ninja](https://www.openwebninja.com/api/jsearch)).
- **Pay-per-use pricing.** $0.03 per 10 requests ($0.003/request); the free plan includes 50 requests ([OpenWeb Ninja manifest](https://agents.openwebninja.com/manifest.json)).
- **RapidAPI tiers.** The plan page didn't render for my fetcher (unverified) ([RapidAPI listing](https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch/pricing)).
- **Terms.** [openwebninja.com/terms](https://www.openwebninja.com/terms) (not reviewed in detail).

**SerpApi: Google Jobs.**
- **Endpoint.** `GET https://serpapi.com/search?engine=google_jobs&q=…&api_key=…`.
- **Parameters:** `location`/`uule`, `gl`, `hl`, `lrad`, `uds` (Google filter tokens), `next_page_token` (≤10 results/page), `no_cache`.
- **Deprecated by Google:** `start`, `chips` and `ltype` (work-from-home). That leaves no first-class date or remote filter; use `uds` tokens from the `filters` block or put "remote" in `q`.
- **Fields:** `title`, `company_name`, `location`, `via`, `description`, `job_highlights`, `detected_extensions` (`posted_at`, `salary`, `schedule_type`), `apply_options`, `job_id` ([docs](https://serpapi.com/google-jobs-api)).
- **Pricing:**

  | Plan | Price | Searches/mo | Throughput |
  |---|---|---|---|
  | Free | $0 | 250 | 50/h |
  | Starter | $25 | 1,000 | 200/h |
  | Developer | $75 | 5,000 | 1,000/h |
  | Production | $150 | 15,000 | — (adds U.S. Legal Shield) |

  Cached (1 h), errored and failed searches don't count ([pricing](https://serpapi.com/pricing)).

**SearchAPI.io: Google Jobs.**
- **Endpoint.** `GET https://www.searchapi.io/api/v1/search?engine=google_jobs`.
- **Parameters:** `q`, `location`/`uule`/lat-long, `gl`, `hl`, `next_page_token`.
- **Fields:** title, company_name, location, via, description, job_highlights, `detected_extensions.posted_at`, `apply_links`, `job_id`. There is no dedicated salary field ([docs](https://www.searchapi.io/docs/google-jobs)).
- **Pricing.** 100 free searches at signup; Developer $40/mo for 10,000; you can use up to 20% of the plan per hour ([pricing](https://www.searchapi.io/pricing)).

**TheirStack.**
- **Endpoint.** `POST /v1/jobs/search` (Bearer auth).
- **Required filter.** At least one of a `posted_at_*`/`discovered_at_*` date filter, a job id, or a company filter.
- **Filters:**
  - Title: `job_title_or`, `job_title_pattern_or` (regex), `job_title_not`
  - Location and workplace: `job_country_code_or`, `workplace_types_or` (on_site/hybrid/remote)
  - Date: `posted_at_max_age_days`/`_gte`/`_lte`
  - Salary: `min_salary_usd`/`max_salary_usd`
  - Description: `job_description_contains_or`/`_not`
  - Company: many filters
  - Paging: `limit` (25 on free, 500 on paid), `page`/`offset`
- **Fields:** full `description` (markdown), `url`, `final_url` (career page), `source_url`, `date_posted`, `discovered_at`, normalized annual USD salary, `remote`/`hybrid`, `company_object`, `locations` ([search jobs docs](https://theirstack.com/en/docs/api-reference/jobs/search_jobs_v1)).
- **Pricing.** 350 free credits/mo. **1 credit per job returned**; repeated calls for the same data are charged again.

  | Credits/mo | Price |
  |---|---|
  | 1,500 | $19 |
  | 5,000 | $45 |
  | 10,000 | $69 |
  | 20,000 | $85 |
  | 50,000 | $155 |

- **Rate limit and coverage.** 4 req/s; 381k sources ([pricing](https://theirstack.com/en/pricing)).
- **Polling pattern.** Use `discovered_at_gte = last_run` so each run pays only for new jobs.

**Coresignal: Jobs API (multi-source).**
- **Endpoints and costs.**
  - Search: `POST /v2/job_multi_source/search/es_dsl` (Elasticsearch DSL), **free**.
  - Collect: `GET /v2/job_multi_source/collect/{job_id}`, **1 credit per job**.
  - Preview: 20 credits ([docs](https://docs.coresignal.com/jobs-api/multi-source-jobs-api)).
- **Plans.** 7-day trial with 2,000 credits; Mini $49/mo for 2,500 credits; Starter $199 for 12,000 ([pricing](https://coresignal.com/pricing/)).
- **Unverified.** Field list and source list.
- **Fit.** Enterprise-leaning; more expensive per job than TheirStack or Fantastic.jobs at small volumes.

**Fantastic.jobs (Active Jobs DB).**
- **Endpoint.** `GET https://data.fantastic.jobs/v1/active-ats` (Bearer auth), with `time_frame` ∈ {1h, 24h, 7d, 6m}.
- **Filters:** `title`/`title_advanced`, `description`/`description_advanced`, `location`/`location_advanced`, `organization`, `ai_work_arrangement`, `ai_experience_level`, `date_posted_gte`, `has_salary`, exclusions.
- **Paging.** `limit` 1–1000, `offset`/`cursor`.
- **Fields:** `title`, `organization`, `url`, `date_posted`, `source` (ATS), `description_text`/`description_html` (opt-in via `description_format`), `salary` + `ai_salary_*`, `locations_normalized*` ([new-jobs reference](https://developer.fantastic.jobs/api/new-jobs)).
- **Deprecations.** `locations_derived_structured` is removed 2026-12-21 and `*_derived` fields on 2027-02-22.
- **Coverage.** 300k+ career sites across 76 ATSs, each polled hourly.
- **Pricing.**

  | Plan | Price | Jobs/mo | Requests/mo |
  |---|---|---|---|
  | Free trial (14 days) | $0 | 500 | 100 |
  | Starter-5k | $45 | 5k | 2,500 |
  | Starter-20k | $95 | 20k | 10,000 |

  ([fantastic.jobs/api](https://fantastic.jobs/api)).
- **Fit.** Direct-from-employer links, which is good for a no-auto-apply workflow.

**Apify actors.**
- **Platform pricing.** Free plan includes $5/mo usage; Starter $19 ([pricing](https://apify.com/pricing)).
- **Actors.** Third-party "LinkedIn Jobs Scraper" actors range from about $0.30 to $20 per 1,000 results ([store search](https://apify.com/meka.im/linkedin-jobs-scraper)).
- **Terms.** They are scrapers, so LinkedIn's and Indeed's anti-scraping terms (above) apply to the data. **Not recommended.**

**LinkUp.** Quote-only enterprise data indexed from tens of thousands of employer websites, delivered via API/S3/FTP ([Datarade](https://www.datarade.ai/data-providers/linkup/profile), [LinkUp data](https://www.linkup.com/data/); 403 to my fetcher) (unverified). Not aimed at individuals.

**Techmap (jobdatafeeds.com).**
- **Pricing.** Jobs API is $1 per 1,000 job postings, with 1,000 jobs free per month (via RapidAPI). On AWS it's pay-per-use at $0.010/request (10 postings).
- **Coverage.** 14M new postings/month from 310+ portals (102 job boards, 169 ATS career pages). The US data feed is $699/mo ([pricing](https://jobdatafeeds.com/pricing), [home](https://jobdatafeeds.com/)).
- **Unverified.** US quality for senior SWE/AppSec.

**Mantiks.** A recruiter/sales prospecting platform; API and webhooks start at the Growth plan, €190/mo, on an annual commitment ([pricing](https://mantiks.io/pricing)). **Not a fit.**

**Google Cloud Talent Solution: not usable for open-web search.**
- **What it does.** It works "once integrated with your job content" and does autocomplete over "your corpus of jobs" ([CTS docs](https://docs.cloud.google.com/talent-solution/job-search/docs)). That makes it a search engine for jobs you upload, not a source of jobs.
- **Status.** The latest release note is from Dec 19, 2024 ([release notes](https://docs.cloud.google.com/talent-solution/docs/release-notes)).

**JobsPipe (newer entrant, extra).**
- **Pricing.** 1,000 free credits (once); "Seeker" $19.60/mo for 10,000 credits; Builder $49 for 25,000 ([pricing](https://jobspipe.dev/pricing)).
- **Unverified.** It claims "60+ sources"; I didn't verify sources or terms. Its blog was the source of several "no API" claims above, so it is not neutral.

### 3.4 Employer ATS job-board APIs (added: high value)

These are the public endpoints the ATS vendors publish so employers can render their own career pages.

**Greenhouse.**
- **Endpoint.** `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true` (no auth for GETs).
- **Fields:** `title`, `location`, `updated_at`, `absolute_url`, full `content`, `departments`, `offices` ([docs](https://docs.greenhouse.io/job-board.html)).
- **Probe 2026-12-17.** GitLab's board also returned `first_published` and `company_name` in the list response ([probe](https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=true)).
- **Salary.** `pay_transparency` on the single-job endpoint returns `pay_input_ranges`.
- **Rate limits.** "Requests may be rate limited for security and traffic reasons."

**Lever.**
- **Endpoint.** `GET https://api.lever.co/v0/postings/{site}?mode=json` (EU: `api.eu.lever.co`).
- **Parameters:** `skip`, `limit`, `location`, `commitment`, `team`, `department`, `level`.
- **Fields:** `text`, `categories`, `descriptionPlain`, `lists`, `hostedUrl`, `applyUrl`, `workplaceType`, `salaryRange` ([lever/postings-api](https://github.com/lever/postings-api)). The probe response also included `createdAt`.

**Ashby.**
- **Endpoint.** `GET https://api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true`.
- **Fields:** `title`, `location`, `isRemote`, `workplaceType`, `publishedAt`, `descriptionPlain`/`Html`, `jobUrl`, `applyUrl`, `compensation` ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)).
- **Probe.** Ramp's board returned 184 jobs, including "Software Engineer, Security, Cloud" with a $211.4K–$290.6K salary summary ([probe](https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true)).

**SmartRecruiters.**
- **Endpoint.** `GET https://api.smartrecruiters.com/v1/companies/{id}/postings?q=…`. This answered without auth in my probe (BoschGroup: 399 results).
- **Auth (unverified).** SmartRecruiters' Posting API docs describe API-key/OAuth auth for some access ([docs](https://developers.smartrecruiters.com/docs/posting-api)). Confirm before relying on unauthenticated access.

**Workday.** No documented public API; skipped (unverified).

**Trade-off.**
- **Strengths.** Free, the data comes straight from the employer, and the descriptions are full.
- **Cost.** You maintain a list of companies (board tokens) and filter titles and locations on your side.
- **Discovery idea.** Fantastic.jobs and TheirStack expose `source`/`final_url`, which you can mine to discover board tokens. That's a design idea, not something I tested.

---

## 4. Ranked recommendation (coverage per effort)

| Rank | Source | Cost | Why |
|---|---|---|---|
| 1 | **JSearch** (Google for Jobs) | ~$2–$6/mo pay-per-use | One integration reaches postings that originate on LinkedIn, Indeed, Glassdoor, ZipRecruiter and Dice, which you can't get legitimately any other way. Has `date_posted=today` and `work_from_home=true`, salary fields and apply links. Risk: vendor continuity, given the Google v. SerpApi litigation. Fallbacks: SearchAPI.io ($40/mo) or SerpApi ($25–$75/mo). |
| 2 | **ATS APIs** (Greenhouse, Lever, Ashby, SmartRecruiters) for a curated list of 50–300 target companies | Free | Best data quality (full description, real posted date, salary on many boards, direct apply URL) and clean terms. AppSec roles at product companies concentrate here (my judgment). |
| 3 | **Adzuna** | Free | Broad US aggregator; terms explicitly allow "personal job search"; `max_days_old=1`, `title_only`, salary filters. Snippet-only, so follow `redirect_url` for full text. |
| 4 | **Himalayas** | Free | Best free remote-only source: 461 US AppSec results today, full descriptions, salary, generous limits (10k/day with a free key). |
| 5 | **HN "Who is hiring"** via Algolia | Free | Monthly, startup-heavy, often lists salary and REMOTE (US). Needs a parse step. |
| 6 | (Optional) **USAJOBS** if federal AppSec is in scope (free, `JobCategoryCode=2210`); **Jobicy** / **WWR RSS** for extra remote coverage (free, small) | Free | — |

**Worth paying for, beyond #1.** Pick **Fantastic.jobs** or **TheirStack** if you want ATS-direct, de-duplicated coverage across hundreds of thousands of career sites without maintaining a company list. Both bill **per job returned**, so cost depends on how tight the title filters are (estimates in §5).

**Skip:**
- Remotive (12 jobs)
- The Muse (bot challenge)
- Careerjet (fixed-IP requirement and its terms forbid building a job DB)
- Jooble (100/day, snippet only, key request wants a website; acceptable as a minor add-on if approved)
- Arbeitnow (Germany)
- Apify LinkedIn/Indeed scrapers and libraries such as JobSpy (they violate [LinkedIn UA §8.2](https://www.linkedin.com/legal/user-agreement) and the [Indeed ToS](https://www.indeed.com/legal))
- Mantiks, LinkUp, Google CTS (wrong product)

---

## 5. Monthly cost estimate (~5 saved searches × 4–6 runs/day)

Basis: 5 searches × 4–6 runs × 30 days = **600–900 query-runs/month**. Per-request APIs charge per page (10 results/page for the Google-for-Jobs resellers). Per-job APIs charge per job returned, so polling only for jobs *new since the last run* is what keeps them affordable.

| Source | Billing unit | Assumption | Monthly volume | Plan / cost |
|---|---|---|---|---|
| JSearch | Request (page of 10) | 1–2 pages per run | 600–1,800 requests | **~$1.80–$5.40** at $0.003/request ([manifest](https://agents.openwebninja.com/manifest.json)) |
| SerpApi | Search (page of 10) | 1 page per run | 600–900 searches | **$25** Starter (1,000/mo) |
| SerpApi | Search (page of 10) | 2–3 pages per run | 1,200–2,700 searches | **$75** Developer (5,000/mo) ([pricing](https://serpapi.com/pricing)) |
| SearchAPI.io | Search | Any of the above | ≤2,700 searches | **$40** Developer (10,000/mo) ([pricing](https://www.searchapi.io/pricing)) |
| TheirStack | Job returned | ~100–300 new matching jobs/day (my estimate, unverified: AppSec alone is far smaller; broad "Senior Software Engineer" US remote/hybrid is far larger) | ~3k–9k credits | **$45–$69** (5k/10k credits); ~$85 if ~20k/mo ([pricing](https://theirstack.com/en/pricing)) |
| Fantastic.jobs | Job returned | Same estimate | ~3k–9k jobs | **$45** (Starter-5k) or **$95** (Starter-20k) ([pricing](https://fantastic.jobs/api)) |
| Coresignal | Job collected (search is free) | Same estimate | ~3k–9k jobs | ~$199 Starter (12k credits); Mini $49 only covers 2,500 ([pricing](https://coresignal.com/pricing/)) |
| Techmap | Job returned | Same estimate | ~3k–9k jobs | ~$2–$8 after 1,000 free/mo ([pricing](https://jobdatafeeds.com/pricing)); US quality unverified |
| Adzuna, Himalayas, HN, ATS APIs, USAJOBS, Jobicy, WWR RSS | — | — | — | **$0** |

**Suggested budget.**
- **Baseline:** $0 (ATS + Adzuna + Himalayas + HN).
- **Recommended:** about **$2–$6/mo**, adding JSearch.
- **"Max coverage":** about **$50–$100/mo**, adding Fantastic.jobs or TheirStack with tight title filters (e.g., `title_advanced` / `job_title_pattern_or` for `(senior|staff).*(software|backend|platform) engineer` and `(application|product) security engineer|appsec`), `country=US`, remote/hybrid workplace filters, and `posted/discovered since last run`.

---

## 6. Caveats and open items

- **Unverified because official pages blocked automated fetching:** Glassdoor, ZipRecruiter, Monster/CareerBuilder, Built In, WTTJ, Wellfound, LinkUp and WWR. The "no API" findings for these rest on secondary sources or search snippets of official pages. Worth a manual check in a browser.
- **Adzuna's numeric free-tier limits** come from a secondary source; the ToS says they're shown in your account.
- **JSearch's RapidAPI tier prices** couldn't be read. Only the OpenWeb Ninja pay-per-use price ($0.003/request) is verified.
- **Remotive's 12-job result** might be a temporary state or IP-based throttling; it was consistent across three filtered calls on 2026-12-17.
- **Google-for-Jobs resellers** may change or degrade quickly depending on Google v. SerpApi and Google's anti-scraping measures.
