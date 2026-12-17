# Pulling job postings directly from ATS public job-board endpoints

Research date: 2026-12-17. Scope: a personal, scheduled, read-only job-search tool (no auto-apply) that targets "Senior Software Engineer" and "Application Security Engineer" roles in the US (remote/hybrid) and stores postings in Postgres.

## How to read this document

- **Primary sources** are vendor developer docs, vendor help centers, official API references, and the live `robots.txt` files of the hosts. Each claim links to its source inline.
- **"Probe"** means I made one request on 2026-12-17 to the exact URL linked (a single GET, or one POST for Workday) and recorded the status, headers and response field names. Each probe is roughly one careers-page view. Probes are evidence of behaviour, not of what the vendor permits.
- **(unverified)** marks anything I could not confirm from a primary source or a probe. Most of these come from third-party scraper listings, which I treated as leads only.
- **ToS classification** answers the coordinator's addendum: whether a third party may use the endpoint.
  - **allowed**: the vendor documents the endpoint as public and nothing in its robots.txt or terms forbids it.
  - **gray-area**: the endpoint is undocumented, its terms are unclear, or the docs and robots.txt disagree.
  - **off-limits**: robots.txt disallows the path, bot protection blocks it, the terms forbid it, or it needs a credential only the employer can issue.
- This is engineering research, not legal advice.

---

## 0. Key conclusions

1. **Five ATSs document keyless, public JSON or XML endpoints that a third party may use: Greenhouse, Lever, Ashby, Gem and Pinpoint.** Recruitee, Personio, Workable and the Teamtailor RSS feed are in the same position. Lever's own README goes further than the others: published postings "may be scraped by third parties" ([lever/postings-api README](https://github.com/lever/postings-api/blob/master/README.md)).
2. **Only some ATSs filter server-side**: Lever, SmartRecruiters, Recruitee, Pinpoint, Oracle and Eightfold. For Greenhouse, Ashby, Workable, Personio and Gem you download the whole board per company and filter locally. Boards are small (Stripe has 742 jobs, about 0.46 MB without descriptions; [probe](https://boards-api.greenhouse.io/v1/boards/stripe/jobs)), so a full fetch per company is cheap.
3. **Compensation is structured on several ATSs:**
   - Ashby, with `includeCompensation=true`
   - Greenhouse, but only on the single-job endpoint with `pay_transparency=true`
   - Lever (`salaryRange`), SmartRecruiters (`compensation` on job detail), Recruitee (`salary`) and Pinpoint (`compensation_*`)
   - Rippling (`payRangeDetails`, undocumented) and Gem (`pay_ranges`, seen in a probe but not in the spec)
4. **Workday's `/wday/cxs/...` JSON is undocumented, and Workday's Online Terms forbid scraping and "applications that interact with our Sites"** ([Workday site terms](https://workday.com/en-us/legal/site-terms.html)). Whether those terms cover `*.myworkdayjobs.com` is unverified. Treat cxs as **gray-area leaning off-limits**. Each Workday tenant's robots.txt does publish a per-site `siteMap.xml`, which is a sanctioned way to list job URLs.
5. **These are off-limits:**
   - SmartRecruiters `api.smartrecruiters.com` for generic bots: its robots.txt disallows everything except LinkedInBot. That makes the documented, keyless Posting API gray-area.
   - Ashby's internal GraphQL `jobs.ashbyhq.com/api/...`: robots.txt disallows `/api/`. The open-source scraper `adgramigna/job-board-scraper` uses this endpoint.
   - Legacy SuccessFactors `career*.successfactors.com`: `Disallow: /`.
   - The SuccessFactors Career Site Builder RSS feed: blocked by a Cloudflare bot challenge.
   - iCIMS's job-board XML feed: it needs partner onboarding with OAuth.
6. **For company discovery, three free sources are good enough to start:**
   - The MIT-licensed lists in `Riley-Dorrington/job-board-aggregator`: 8,333 Greenhouse, 4,368 Lever, 3,161 Ashby and 6,785 Workday tenants.
   - The CC BY 4.0 LastRound AI ATS directory (9,935 slugs).
   - The Common Crawl CDX index (I verified a query works).

   Validate each slug against the vendor API: unknown slugs return 404 on Greenhouse, Lever, Ashby, Workable and Gem. SmartRecruiters is the exception and returns 200 with 0 results.
7. **Security-specific boards have changed a lot:**
   - `infosec-jobs.com` and `isecjobs.com` now redirect (301) to **foorilla.com**. Foorilla's API needs a paid PRO+ key and licenses data under CC BY-SA 4.0.
   - Cycode's AppSec job board no longer resolves in DNS.
   - The most dependable security-specific inputs are company seed lists (the OWASP supporters jobs page and the `companies-hiring-security-remote` repos) fed into the ATS pipeline. HN "Who is hiring" (Algolia API) and Help Net Security's weekly jobs RSS are supplements.

---

## Part 1 — ATS public endpoints

### 1.1 Summary matrix

Legend: ✔ = present in the response; ✘ = absent; "detail" = only on the per-job endpoint; P = verified by my probe; D = documented.

| ATS | Public endpoint (list) | Auth | Full description | Location | Remote flag | Dept | Posted / updated | Comp | Apply URL | Server-side filter | Conditional GET | ToS class |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{token}/jobs?content=true` | none (D, P) | ✔ HTML, entity-escaped (P) | ✔ `location.name`, `offices` | ✘ (free text) | ✔ | `first_published`, `updated_at` | detail: `pay_input_ranges` | `absolute_url` | ✘ | ETag → 304 (P) | allowed |
| Lever | `api.lever.co/v0/postings/{site}?mode=json` (EU: `api.eu.lever.co`) | none (D, P) | ✔ HTML + plain | ✔ `categories.location`, `allLocations`, `country` | ✔ `workplaceType` | ✔ team/department | `createdAt` epoch ms (P); no updated | ✔ `salaryRange` | `hostedUrl`, `applyUrl` | ✔ location/commitment/team/department/level | ETag → 304 (P) | allowed |
| Ashby | `api.ashbyhq.com/posting-api/job-board/{name}?includeCompensation=true` | none (D, P) | ✔ HTML + plain | ✔ + `secondaryLocations` | ✔ `isRemote`, `workplaceType` | ✔ dept + team | `publishedAt` | ✔ `compensation` | `jobUrl`, `applyUrl` | ✘ | ETag → 304, `max-age=60` (P) | allowed (posting-api); GraphQL off-limits |
| SmartRecruiters | `api.smartrecruiters.com/v1/companies/{id}/postings` | optional (D, P) | detail: `jobAd.sections` HTML | ✔ | ✔ `location.remote/hybrid` | ✔ | `releasedDate` | detail: `compensation` | detail: `applyUrl`, `postingUrl` | ✔ q, country/region/city, locationType, department, releasedAfter | ETag → 304 (P) | gray-area |
| Workable | `www.workable.com/api/accounts/{sub}?details=true` → 302 → `apply.workable.com/api/v1/widget/accounts/{sub}?details=true` | none (D, P) | ✔ with `details=true` | ✔ `locations[]` | ✔ `telecommuting` (D also lists `workplace_type`) | ✔ | `published_on`, `created_at` (date only) | ✘ | `url`, `application_url` | ✘ | none (P) | allowed |
| Recruitee | `{sub}.recruitee.com/api/offers/` | none (D, P) | ✔ description + requirements | ✔ `locations[]` | ✔ `remote/hybrid/on_site` | ✔ | `created_at/published_at/updated_at` | ✔ `salary` | `careers_url`, `careers_apply_url` | ✔ department, tag | none (P) | allowed |
| BambooHR | `{sub}.bamboohr.com/careers/list` (unverified) | none (unverified) | detail only (unverified) | (unverified) | (unverified) | (unverified) | (unverified) | (unverified) | (unverified) | ✘ | (unverified) | gray-area |
| Personio | `{sub}.jobs.personio.de/xml` (also `.com`, P) | none (D, P) | `jobDescriptions` HTML CDATA (may be empty, P) | ✔ office (+ additionalOffices) | ✘ | ✔ | `createdAt` | ✘ | `applyUrl` (P) | ✘ | ETag → 304, `s-maxage=3600` (P) | allowed |
| Teamtailor | `{sub}.teamtailor.com/jobs.rss` (or custom domain + `/jobs.rss`) | none (D, P) | ✔ HTML | ✔ `tt:locations` | ✔ `remoteStatus` | ✔ `tt:department` | `pubDate` | ✘ | `link` | paging only: `offset`, `per_page` | ETag → 304 (P) | allowed (RSS); API needs the customer's key |
| JazzHR | `{sub}.applytojob.com/apply/jobs` (HTML) | n/a | HTML page | HTML | — | — | — | — | ✔ | ✘ | — | gray-area |
| Breezy HR | `{sub}.breezy.hr/json` (undocumented) | none (P) | ✘ in list (P) | ✔ | ✔ `location.is_remote` | ✔ | `published_date` | ✔ `salary` string | `url` | ✘ | ETag → 304 (P) | gray-area |
| Rippling | `api.rippling.com/platform/api/ats/v1/board/{slug}/jobs` (undocumented) | none (P) | detail: `description` | ✔ `workLocation(s)` | — | ✔ | detail: `createdOn` | detail: `payRangeDetails` | `url` | ✘ | `no-store` (P) | gray-area |
| Gem | `api.gem.com/job_board/v0/{vanity}/job_posts/` | none (D, P) | ✔ `content`, `content_plain` | ✔ `location`, `offices` | ✔ `location_type` | ✔ | `first_published_at`, `created_at`, `updated_at` | `pay_ranges` (P only) | `absolute_url` | ✘ (no pagination) | none (P) | allowed |
| Pinpoint | `{sub}.pinpointhq.com/postings.json` | none (D, P) | ✔ | ✔ | ✔ `workplace_type` | ✔ | ✘ (only `deadline_at`) | ✔ `compensation_*` | `url` | ✔ department_id, location_id, … | ETag → 304 (P) | allowed |
| iCIMS | no public JSON; partner XML feed (OAuth) | partner OAuth (D) | in feed | in feed | — | — | `datePosted` | — | `url` | n/a | n/a | off-limits (feed); HTML gray |
| Workday | `POST {tenant}.wd{N}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs` (undocumented) | none (P) | detail: `jobDescription` HTML | ✔ `locationsText` | ✘ (in text) | via facets | `postedOn` relative text ("Posted Today"); detail `startDate` | ✘ | detail: `externalUrl` | ✔ `searchText`, `appliedFacets` | `no-store` (P) | gray-area → off-limits (terms) |
| Oracle Recruiting Cloud | `GET {host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=…` | anonymous worked (P); docs silent | short description + responsibilities and qualifications strings | ✔ `PrimaryLocation` | ✔ `WorkplaceType` | ✔ `Department` | `PostedDate` | ✘ | build from site | ✔ keyword, location, workplaceType, posting dates | `no-store` (P) | gray-area |
| Oracle Taleo | career-section HTML; optional RSS (admin-enabled) | n/a | RSS: title + short description | — | — | — | — | — | link | via RSS search | — | gray-area |
| SAP SuccessFactors | no public JSON; CSB sitemaps; RSS behind bot challenge | — | — | — | — | — | — | — | — | — | — | off-limits (RSS/search); sitemaps OK |
| Jobvite | `jobs.jobvite.com/{company}` HTML; API needs a key | key + secret via support | — | — | — | — | — | — | — | — | — | gray-area / off-limits (API) |
| Eightfold | `{tenant}.eightfold.ai/api/pcsx/search?domain=…` (undocumented; older `/api/apply/v2/jobs`) | none (P) | ✘ in list | ✔ `locations`, `standardizedLocations` | ✔ `workLocationOption` | ✔ | `postedTs`, `creationTs` (epoch s) | ✘ | `positionUrl` | ✔ query, location | `no-store` (P) | gray-area (robots allows `/api/pcsx`) |

### 1.2 Per-ATS details

#### Greenhouse — Job Board API
- **Docs:** <https://developers.greenhouse.io/job-board.html> now 301-redirects to <https://docs.greenhouse.io/job-board.html>.
- **Endpoints:** base `https://boards-api.greenhouse.io/v1/` ([docs](https://docs.greenhouse.io/job-board.html)).
  - `GET /boards/{board_token}/jobs` lists jobs.
  - `GET /boards/{board_token}/jobs/{job_id}` retrieves one job.
  - Also documented: `/offices`, `/departments`, `/sections`, `/boards/{token}` (board info) and `/education/*`.
- **Auth:** per the docs, only the application-submission POST needs Basic Auth ([docs](https://docs.greenhouse.io/job-board.html)). GET needs no key ([probe](https://boards-api.greenhouse.io/v1/boards/stripe/jobs)).
- **Query parameters:**
  - `content=true` on the list endpoint "include[s] the full post description, department, and office of each job post".
  - `questions=true` and `pay_transparency=true` exist only on the single-job endpoint. The latter adds `pay_input_ranges` (`min_cents`, `max_cents`, `currency_type`, `title`, `blurb`) ([docs](https://docs.greenhouse.io/job-board.html)).
  - The list endpoint has no pay-transparency parameter ([docs](https://docs.greenhouse.io/job-board.html)).
  - A probe of a Figma job returned a populated `pay_input_ranges` (USD, 12,500,000 cents) ([probe](https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true)).
- **Response fields:** `id` (job post ID), `internal_job_id` (the job behind the post), `title`, `updated_at`, `requisition_id`, `location.name`, `absolute_url`, `metadata`, `first_published`, `company_name`, `language`, `data_compliance`, plus `content`, `departments` and `offices` when `content=true` ([docs](https://docs.greenhouse.io/job-board.html); [probe](https://boards-api.greenhouse.io/v1/boards/stripe/jobs)).
  - `content` is HTML-entity-escaped (`&lt;div …`). Run `html.unescape` before parsing ([probe](https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true)).
- **Remote flag:** none. Remote and hybrid status lives in the free-text `location.name` and office names (from the field list in the [docs](https://docs.greenhouse.io/job-board.html)).
- **Filtering:** none server-side. The list's only optional parameter is `content` ([docs](https://docs.greenhouse.io/job-board.html)). Fetch everything and filter locally.
- **Rate limits:** "Requests may be rate limited for security and traffic reasons", with no numbers given ([docs](https://docs.greenhouse.io/job-board.html)).
- **Caching:** the response carries `ETag` and `Cache-Control: max-age=0, private, must-revalidate`, and `If-None-Match` returned **304** ([probe](https://boards-api.greenhouse.io/v1/boards/stripe/jobs)).
- **Examples:**
  - `https://boards-api.greenhouse.io/v1/boards/stripe/jobs` (742 jobs, `meta.total`)
  - `https://boards-api.greenhouse.io/v1/boards/figma/jobs?content=true`
  - `https://boards-api.greenhouse.io/v1/boards/figma/jobs/{id}?pay_transparency=true`
  - Unknown token → `404 {"error":"Job not found"}` ([probe](https://boards-api.greenhouse.io/v1/boards/this-board-does-not-exist-xyz/jobs))
- **ToS: allowed.**
  - The API is documented and public, and the docs JSONP support implies browser and third-party consumption ([docs](https://docs.greenhouse.io/job-board.html)).
  - `boards-api.greenhouse.io/robots.txt` and `boards.greenhouse.io/robots.txt` only `Disallow: /embed/`. `job-boards.greenhouse.io/robots.txt` disallows nothing ([robots](https://boards-api.greenhouse.io/robots.txt), [robots](https://boards.greenhouse.io/robots.txt), [robots](https://job-boards.greenhouse.io/robots.txt)).
  - The only automated-access prohibition I found is in the My Greenhouse User Agreement. Its "Services" means my.greenhouse.io, not job boards ([agreement](https://my.greenhouse.io/users/agreement)).

#### Lever — Postings API
- **Docs:** <https://github.com/lever/postings-api> (README last changed 2026-04-23, per the [commits API](https://api.github.com/repos/lever/postings-api/commits)).
- **Endpoints:**
  - `GET https://api.lever.co/v0/postings/{SITE}?mode=json`, or `https://api.eu.lever.co/...` for EU accounts.
  - `GET /v0/postings/{SITE}/{POSTING-ID}` for one posting ([README](https://github.com/lever/postings-api/blob/master/README.md)).
- **Auth:** none for GET. Only the apply POST needs a key ([README](https://github.com/lever/postings-api/blob/master/README.md)).
- **Fields:** `id`, `text`, `categories` (`location`, `commitment`, `team`, `department`, `allLocations`), `country`, `workplaceType` (`unspecified|on-site|remote|hybrid`, "Not filterable"), `opening`, `description`/`descriptionPlain`, `descriptionBody`, `lists`, `additional`, `hostedUrl`, `applyUrl`, `salaryRange` (`currency`, `interval`, `min`, `max`), `salaryDescription` ([README](https://github.com/lever/postings-api/blob/master/README.md)).
  - `createdAt` (epoch milliseconds) appears in responses but is not in the README field table. There is no updated timestamp ([probe](https://api.lever.co/v0/postings/palantir?mode=json&limit=2)).
  - Example `salaryRange`: `{"min":85000,"max":175000,"currency":"USD","interval":"per-year-salary"}` ([probe](https://api.lever.co/v0/postings/leverdemo?mode=json&limit=2)).
- **Server-side filters:** `location`, `commitment`, `team`, `department`, `level`; plus `skip`/`limit` paging and `group`.
  - Multiple values are OR'ed and are case-sensitive.
  - There is no full-text search ([README](https://github.com/lever/postings-api/blob/master/README.md)).
- **Rate limits:** only the apply POST is documented (2 per second, 429 beyond that) ([README](https://github.com/lever/postings-api/blob/master/README.md)). `api.lever.co/robots.txt` sets `Crawl-delay: 1` ([robots](https://api.lever.co/robots.txt)).
- **Caching:** weak `ETag`, and `If-None-Match` → **304** ([probe](https://api.lever.co/v0/postings/spotify?mode=json&limit=3)).
- **Unknown site:** `404 {"ok":false,"error":"Document not found"}`. A valid site with no jobs returns `[]` ([probe](https://api.lever.co/v0/postings/this-board-does-not-exist-xyz)).
- **ToS: allowed.**
  - The README says: "all job postings in the `published` state are publicly viewable. These jobs may be scraped by third parties" ([README](https://github.com/lever/postings-api/blob/master/README.md)).
  - `api.lever.co` and `api.eu.lever.co` robots: `Allow: /`, `Crawl-delay: 1` ([robots](https://api.lever.co/robots.txt), [robots](https://api.eu.lever.co/robots.txt)).
  - `jobs.lever.co/robots.txt` carries Cloudflare Content-Signals `search=yes,ai-train=no,use=reference` and blocks AI-training crawlers ([robots](https://jobs.lever.co/robots.txt)).
  - If your tool feeds posting text to an LLM for ranking, that is "ai-input", which the Lever signal neither grants nor restricts ([robots](https://jobs.lever.co/robots.txt)).

#### Ashby — Public Job Posting API
- **Docs:** <https://developers.ashbyhq.com/docs/public-job-posting-api>.
- **Endpoint:** `GET https://api.ashbyhq.com/posting-api/job-board/{JOB_BOARD_NAME}?includeCompensation=true`. The name is the last path segment of `https://jobs.ashbyhq.com/{name}` ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)).
- **Auth:** none is shown in the docs, and it works keyless ([probe](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true)).
- **Fields:** `title`, `location`, `secondaryLocations[]`, `department`, `team`, `isListed`, `isRemote` (true for Remote or Hybrid), `workplaceType` (`OnSite|Remote|Hybrid`), `descriptionHtml`, `descriptionPlain`, `publishedAt`, `employmentType`, `address.postalAddress`, `jobUrl`, `applyUrl`, `compensation` ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)).
  - The live response also has `id` (UUID) and `shouldDisplayCompensationOnJobPostings` ([probe](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true)).
  - `isListed=false` jobs "should only be available via direct link" ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)). Respect that flag.
- **Compensation:** `compensationTierSummary`, `scrapeableCompensationSalarySummary`, `compensationTiers[].components[]` (`compensationType`, `interval`, `currencyCode`, `minValue`, `maxValue`) and `summaryComponents[]`. Example: Salary 207000–285000 USD per year ([probe](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true); [docs](https://developers.ashbyhq.com/docs/public-job-posting-api)).
- **Filtering:** none. `includeCompensation` is the only documented parameter, and no single-job endpoint is documented ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)). One board can be large: OpenAI had 896 jobs ([probe](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true)).
- **Rate limits and terms:** none documented ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)).
- **Caching:** `cache-control: public, max-age=60, stale-while-revalidate=60`, an `ETag`, and `If-None-Match` → **304** ([probe](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true)).
- **Unknown board:** 404 ([probe](https://api.ashbyhq.com/posting-api/job-board/this-board-does-not-exist-xyz)).
- **ToS:**
  - **posting-api: allowed.** It is documented and keyless, and `api.ashbyhq.com/robots.txt` returns 401, i.e. there is no robots file ([robots](https://api.ashbyhq.com/robots.txt)).
  - **`jobs.ashbyhq.com/api/*` (the board UI's GraphQL, e.g. `/api/non-user-graphql`): off-limits.** That host's robots.txt has `Disallow: /api/` ([robots](https://jobs.ashbyhq.com/robots.txt)).
  - The open-source `adgramigna/job-board-scraper` calls `https://jobs.ashbyhq.com/api/non-user-graphql?op=ApiJobBoardWithTeams` ([source](https://github.com/adgramigna/job-board-scraper/blob/main/job_board_scraper/get_ashby_jobs.py)). Do not copy that approach.
  - Ashby's Customer Terms cover customers, not job-board visitors ([terms](https://www.ashbyhq.com/terms)).

#### SmartRecruiters — Posting API
- **Docs:** [Posting API overview](https://developers.smartrecruiters.com/docs/posting-api), [list postings](https://developers.smartrecruiters.com/reference/v1listpostings.md), [get posting](https://developers.smartrecruiters.com/reference/v1getposting.md).
- **Endpoints:**
  - `GET https://api.smartrecruiters.com/v1/companies/{companyIdentifier}/postings`
  - `GET .../postings/{postingId|uuid}`
  - `GET .../departments` ([llms index](https://developers.smartrecruiters.com/llms.txt))
- **Auth: optional.** The OpenAPI security block allows no credentials, an `x-smarttoken` API key, or OAuth. The `internal_postings_read` scope is needed only for INTERNAL postings ([list ref](https://developers.smartrecruiters.com/reference/v1listpostings.md)). A keyless GET returned 200 ([probe](https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings?limit=1)).
- **Server-side filters** ([list ref](https://developers.smartrecruiters.com/reference/v1listpostings.md)):
  - `q` (full-text over title and location)
  - `limit` (max 100) and `offset`
  - `destination`
  - `locationType` (`REMOTE|HYBRID|ONSITE|ANY`)
  - `country`, `region`, `city`
  - `department`
  - `language`
  - `releasedAfter` (ISO 8601; useful for incremental polling)
  - `customField`
- **List fields:** `id`, `uuid`, `name`, `refNumber`, `releasedDate`, `location{country,region,city,remote,hybrid,…}`, `department`, `function`, `typeOfEmployment`, `experienceLevel`, `customField`, `visibility` ([list ref](https://developers.smartrecruiters.com/reference/v1listpostings.md)). The live location also includes `fullLocation` ([probe](https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings?limit=1)).
- **Detail fields:** `active`, `applyUrl`, `postingUrl`, `releasedDate`, `compensation{min,max,currency,period}`, `jobAd.sections.{companyDescription,jobDescription,qualifications,additionalInformation}.text` ([get ref](https://developers.smartrecruiters.com/reference/v1getposting.md)). The section `text` is HTML ([probe](https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings/744000164793960)).
- **Rate limits:** "up to 10 requests per second" and 8 concurrent for most endpoints, per credential, with `X-RateLimit-*` headers and 429 on excess ([rate limiting](https://developers.smartrecruiters.com/docs/rate-limiting.md)). Keyless traffic is not specifically addressed.
- **Caching:** weak `ETag`, and `If-None-Match` → **304** ([probe](https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings?limit=5)).
- **Gotcha:** an unknown company returns **200** with `totalFound: 0`, not 404 ([probe](https://api.smartrecruiters.com/v1/companies/this-board-does-not-exist-xyz/postings)). Validate company identifiers some other way, for example by checking that `jobs.smartrecruiters.com/{id}` resolves.
- **ToS: gray-area.**
  - The API is documented and keyless.
  - However, `api.smartrecruiters.com/robots.txt` is `User-agent: LinkedInBot / Allow: /v1/companies/` followed by `User-agent: * / Disallow: /` ([robots](https://api.smartrecruiters.com/robots.txt)).
  - API use is "governed by the SAP API Policy", per the developer portal as summarized by search; I did not read the policy text (unverified) ([developers portal](https://developers.smartrecruiters.com/)).
  - `careers.smartrecruiters.com` 302-redirects to `jobs.smartrecruiters.com`, which serves no robots.txt (404) ([robots](https://careers.smartrecruiters.com/robots.txt)).

#### Workable — public jobs endpoint
- **Docs:** <https://workable.readme.io/reference/jobs-1> documents `GET https://www.workable.com/api/accounts/{subdomain}?details=true` with an empty security requirement. It "Returns a collection of the public jobs for an account" ([docs](https://workable.readme.io/reference/jobs-1)).
- **Live behaviour:** that URL 302-redirects to `https://apply.workable.com/api/v1/widget/accounts/{subdomain}?details=true` ([probe](https://www.workable.com/api/accounts/huggingface?details=true)).
- **Fields:** `title`, `shortcode`, `code`, `employment_type`, `telecommuting`, `department`, `url`, `shortlink`, `application_url`, `published_on`, `created_at` (dates only), `country`, `city`, `state`, `locations[]`, `function`, `industry`, `experience`, `education`, and `description` (with `details=true`) ([probe](https://apply.workable.com/api/v1/widget/accounts/huggingface?details=true)).
  - The docs also list `workplace_type` (`on_site|hybrid|remote`), but it was absent from this account's response ([docs](https://workable.readme.io/reference/jobs-1); [probe](https://apply.workable.com/api/v1/widget/accounts/huggingface)).
  - There is no compensation field.
- **Filtering:** none documented. Fetch all.
- **Caching:** no ETag or Last-Modified ([probe](https://apply.workable.com/api/v1/widget/accounts/huggingface?details=true)).
- **Rate limits:** not documented for this endpoint ([docs](https://workable.readme.io/reference/jobs-1)). The authenticated `/spi/v3` API needs an account token generated by an Admin ([help](https://help.workable.com/hc/en-us/articles/115015785428-How-do-I-use-the-Workable-API-to-display-jobs-on-my-website)).
- **ToS: allowed.**
  - The endpoint is documented as public.
  - `apply.workable.com/robots.txt`: `Disallow:` (nothing) with `Content-Signal: search=yes, ai-input=yes, ai-train=no` ([robots](https://apply.workable.com/robots.txt)).
  - `www.workable.com/robots.txt` disallows only `/j/`, `/admin` and similar ([robots](https://www.workable.com/robots.txt)).
- **Adapter live check (2026-12-17, `huggingface`, via `checkBoard`):**
  - The documented URL still answers 302 to `apply.workable.com`. Both hosts' robots.txt files (200) permit the API paths. Total: 4 requests, two robots.txt files plus the 302 and the 200.
  - `locations[]` items carry `country`, `countryCode`, `city`, `region` and `hidden`. A `hidden: true` location still has its country code, and the flat `country` is set, so only the detail is hidden.
  - `url` is the job page (`/j/{shortcode}`) and `application_url` is the form (`/j/{shortcode}/apply`). This matches the docs' example, not their field table, which has the two swapped.
  - `workplace_type` was again absent; `telecommuting` was `true` on all 7 jobs. Still no ETag.

#### Recruitee — Careers Site API
- **Docs:** <https://docs.recruitee.com/reference/offers>.
- **Endpoint:** `GET https://{company}.recruitee.com/api/offers/`, with no security requirement and optional `department` and `tag` filters ([docs](https://docs.recruitee.com/reference/offers)).
- **Fields:** `id`, `guid`, `slug`, `title`, `description`, `requirements`, `status`, `careers_url`, `careers_apply_url`, `created_at`, `published_at`, `updated_at`, `close_at`, `remote`, `hybrid`, `on_site`, `department`, `tags`, `salary{min,max,period,currency}`, `locations[]` ([docs](https://docs.recruitee.com/reference/offers)). Live responses also have flat `location`, `city`, `country_code` ([probe](https://bunq.recruitee.com/api/offers/)).
- **Caching:** `cache-control: max-age=0, private, must-revalidate`, no ETag ([probe](https://bunq.recruitee.com/api/offers/)).
- **ToS: allowed.** The endpoint is documented and unauthenticated. The tenant robots.txt is `Allow: /` ([robots](https://bunq.recruitee.com/robots.txt)).
- **Adapter live check (2026-12-17, `bunq`, via `checkBoard`):**
  - `bunq.recruitee.com/robots.txt` now answers **302**, presumably to the employer's custom domain. The earlier `Allow: /` reading likely came from following that redirect. The fetcher follows no redirect off its allowlist and treats a 3xx robots.txt as "unavailable" (no rules), so the documented API was read.
  - Fields match the docs. `remote`, `hybrid` and `on_site` are booleans (one was true per offer here); every `status` was `published`. `salary` is present with all-null members when unset. `locations[]` items carry `city`, `state`, `country`, `country_code` and `name`. `careers_url` points at the custom domain (`careers.bunq.com`).
  - Still no ETag (`max-age=0, private, must-revalidate`). Unknown-slug behavior is unverified (the slug is a subdomain), so the adapter is not marked probe-safe.

#### BambooHR
- **Documented API:** `GET https://{companyDomain}.bamboohr.com/api/v1/applicant_tracking/jobs` requires Basic or OAuth credentials whose owner "must have access to ATS settings" ([docs](https://documentation.bamboohr.com/reference/get-job-summaries)).
  - That makes it **off-limits without the employer's key**.
  - BambooHR also publishes [Developer Terms of Service](https://www.bamboohr.com/legal/developer-terms-of-service).
- **Public careers JSON:** `https://{sub}.bamboohr.com/careers/list` plus `/careers/{id}/detail` are reported only by third-party scrapers (unverified) ([example listing](https://apify.com/ninhothedev/bamboohr-jobs-scraper.md)). I did not find a live tenant to probe.
- **robots.txt:** `bamboohr.bamboohr.com/robots.txt` is `Disallow:` (nothing) ([robots](https://bamboohr.bamboohr.com/robots.txt)).
- **ToS: gray-area.** The endpoint is undocumented, and nothing I found forbids it.

#### Personio — XML feed
- **Docs:** <https://developer.personio.de/docs/retrieving-open-job-positions> documents `myaccount.jobs.personio.de/xml`.
- **Fields** ([docs](https://developer.personio.de/docs/retrieving-open-job-positions)): `id`, `subcompany`, `office`, `department`, `recruitingCategory`, `name`, `jobDescriptions` (name + HTML value), `employmentType`, `seniority`, `schedule`, `yearsOfExperience`. The doc's example also shows `keywords`, `occupation`, `occupationCategory`, `createdAt`.
- **Live feed:** also has `additionalOffices` and `applyUrl`. `jobDescriptions` was empty in Personio's own feed ([probe](https://personio.jobs.personio.de/xml)). The feed is also served on `.jobs.personio.com` ([probe](https://personio.jobs.personio.com/xml)).
- **Missing fields:** no remote flag and no salary field (by the documented schema).
- **Caching:** `ETag` (304 on revalidation) and `cache-control: public, s-maxage=3600` ([probe](https://personio.jobs.personio.de/xml)). Polling more than hourly gains nothing.
- **ToS: allowed.** The feed is documented, and the tenant robots.txt is `Allow: /` ([robots](https://personio.jobs.personio.de/robots.txt)).
- **Adapter live check (2026-12-17, `personio`, via `checkBoard`):**
  - 70 positions; every `jobDescriptions` was still empty. `createdAt` is now `2026-12-03T10:48:46+00:00`, with a colon, unlike the docs' `+0200` example; the adapter accepts both.
  - Each position has `applyUrl` = `https://{account}.jobs.personio.de/job/{id}`, plus `occupation` and `occupationCategory`. `schedule` included `full-or-part-time`, which is outside the documented enum.
  - ETag and `s-maxage=3600` unchanged.

#### Teamtailor
- **API:** requires an API key that the customer creates under Settings → Integrations → API keys. Key scopes are Public, Internal and Admin. Regional hosts are `api.teamtailor.com`, `api.na.teamtailor.com` and `api.au.teamtailor.com` ([support](https://support.teamtailor.com/en/articles/5963369-use-our-teamtailor-api)). It is **off-limits without the employer's key**.
  - Third parties report a limit of 50 requests per 10 s (unverified) ([100hires](https://100hires.com/teamtailor-api.html)).
- **RSS (documented):** append `.rss` to the jobs page, e.g. `https://career.teamtailor.com/jobs.rss` ([support](https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide)).
  - It includes title, description, publication date, URL, remote status, a global ID, locations, department, role and division.
  - It returns the first 100 jobs by default; page with `offset` and `per_page`.
  - Live items carry `<remoteStatus>hybrid</remoteStatus>`, `<guid>`, `<tt:locations>`, `<tt:department>`, `<tt:role>` ([probe](https://career.teamtailor.com/jobs.rss)).
- **JSON Feed:** `/jobs.json` also exists and embeds a schema.org `JobPosting` per item. It is undocumented, so its stability is unverified ([probe](https://career.teamtailor.com/jobs.json)).
- **Caching:** `ETag` → 304, though `cache-control: private, no-store` ([probe](https://career.teamtailor.com/jobs.rss)).
- **ToS: allowed (RSS).** `career.teamtailor.com/robots.txt` disallows `/app/`, `/messages/` and `/jobs/internal/` but not `/jobs`. It sets `Content-Signal: search=yes, ai-train=no, ai-input=yes` ([robots](https://career.teamtailor.com/robots.txt)).
- **Adapter live check (2026-12-17, `career`, via `checkBoard`):**
  - `remoteStatus` values seen: `hybrid`, `onsite` and `none`. Since `onsite` is its own value, the adapter reads `none` as "not set" and falls back to text detection.
  - Each `tt:location` has `tt:name`, `tt:address`, `tt:zip`, `tt:city` and `tt:country`. The channel `<title>` is the career site's name ("Teamtailor").
  - Only `{company}.teamtailor.com` hosts are supported: a custom careers domain can't be allowlisted. A feed with 100 items (a full default page) is treated as incomplete, so no posting is closed because it fell onto a second page.

#### JazzHR
- **Documented API:** the [JazzHR API](https://www.resumatorapi.com/v1/) takes a key from the customer's Integrations settings and returns at most 100 results per page ([docs](https://www.resumatorapi.com/v1/)). It is **off-limits without the employer's key**.
- **Public pages:** `https://{sub}.applytojob.com/apply/jobs` is HTML only ([probe](https://jazzhr.applytojob.com/apply/jobs)).
- **Discovery bonus:** `app.jazz.co/robots.txt` and every `{sub}.applytojob.com/robots.txt` list `Sitemap: http://app.jazz.co/feeds/google/xml/0` … `/4` ([robots](https://app.jazz.co/robots.txt)). These are global sitemaps of job URLs across all JazzHR employers, with `<lastmod>` ([probe](http://app.jazz.co/feeds/google/xml/0)).
- **ToS: gray-area** for parsing HTML pages. Robots allows everything except `/cb`. **Allowed** for reading the sitemaps that robots.txt itself advertises.

#### Breezy HR
- **Documented API:** authenticated. Only `/health` is unauthenticated ([developer index](https://developer.breezy.hr/llms.txt)).
- **Public JSON:** `https://{company}.breezy.hr/json` is undocumented but works keyless ([probe](https://breezy.breezy.hr/json)).
  - Fields: `id`, `friendly_id`, `name`, `url`, `published_date`, `type`, `location{country,state,city,is_remote,name}`, `locations[]`, `department`, `salary` (a free-text string), `company`.
  - No description is included; the job page is HTML.
  - `ETag` → 304.
- **ToS: gray-area.** The tenant robots.txt allows everything ([robots](https://breezy.breezy.hr/robots.txt)). The marketing host `breezy.hr/robots.txt` disallows `/api/`, but that rule applies to a different host ([robots](https://breezy.hr/robots.txt)).

#### Rippling ATS
- **Endpoint:** `https://api.rippling.com/platform/api/ats/v1/board/{slug}/jobs` is undocumented.
  - List fields: `uuid`, `name`, `department`, `url`, `workLocation` ([probe](https://api.rippling.com/platform/api/ats/v1/board/rippling/jobs)).
  - The per-job GET adds `description`, `createdOn`, `employmentType`, `workLocations`, `payRangeDetails`, `jsonLd` and `unlistedFromSearch` ([probe](https://api.rippling.com/platform/api/ats/v1/board/rippling/jobs/96601a74-e7b6-469d-8c69-6fdfd1c83bc0)).
- **Docs:** Rippling's developer index calls `https://api.rippling.com` the "V1" legacy host and steers integrations to v2 (`rest.ripplingapis.com`). It lists no public job-board endpoint ([llms.txt](https://developer.rippling.com/llms.txt)).
- **Caching:** `cache-control: no-store` ([probe](https://api.rippling.com/platform/api/ats/v1/board/rippling/jobs)).
- **ToS: gray-area.** `ats.rippling.com/robots.txt` only disallows `/internal/` ([robots](https://ats.rippling.com/robots.txt)). `api.rippling.com` serves no robots file ([robots](https://api.rippling.com/robots.txt)).

#### Gem — Job Board API
- **Docs:** OpenAPI at <https://api.gem.com/job_board/v0/openapi.json> (reference UI: <https://api.gem.com/job_board/v0/reference>) and the help article <https://help.gem.com/databases/gem-help-center/the-job-board-api>.
- **Auth:** "Most endpoints in the Job Board API are public and do not require authentication". Only `POST …/applications` needs `X-API-Key` ([OpenAPI](https://api.gem.com/job_board/v0/openapi.json)).
- **Endpoints:** `GET /job_board/v0/{vanity_url_path}/job_posts/`, `…/job_posts/{id}?questions=…`, `…/departments/`, `…/offices/`. There is **no pagination**: each response is the full list ([OpenAPI](https://api.gem.com/job_board/v0/openapi.json)).
- **Fields:** `id`, `title`, `first_published_at`, `internal_job_id`, `content`, `content_plain`, `created_at`, `updated_at`, `departments`, `offices`, `absolute_url`, `location`, `location_type`, `employment_type`, `requisition_id` ([OpenAPI](https://api.gem.com/job_board/v0/openapi.json)). The live response also has `pay_ranges` ([probe](https://api.gem.com/job_board/v0/gem/job_posts/)).
- **Rate limit:** 20 requests per second per API key, burst 500 ([OpenAPI](https://api.gem.com/job_board/v0/openapi.json)).
- **Unknown board:** 404 ([probe](https://api.gem.com/job_board/v0/this-board-does-not-exist-xyz/job_posts/)).
- **ToS: allowed.** The vendor explicitly says it is public. `api.gem.com/robots.txt` returns 403, i.e. there is no robots file ([robots](https://api.gem.com/robots.txt)).
- **Adapter live check (2026-12-17, `gem`, via `checkBoard`):** one job, matching the OpenAPI schema (`location.name`, `offices[].location.name`, `location_type: hybrid`). There was **no `pay_ranges`** this time, so its shape is still unverified. The adapter keeps it raw and maps no salary from it.

#### Pinpoint
- **Docs:** <https://developers.pinpointhq.com/docs/jobs-json-endpoint> documents `https://{subdomain}.pinpointhq.com/postings.json`.
  - "Can be fetched client side with no CORS issues".
  - Filters: `department_id`, `location_id`, `division_id`, `structure_custom_group_one_id`, `location_city_state_name` (comma-separated values, AND'ed).
  - The older `jobs.json` is deprecated.
  - The only date field is `deadline_at` ([docs](https://developers.pinpointhq.com/docs/jobs-json-endpoint)).
- **Live fields:** `id`, `title`, `description`, `key_responsibilities`, `skills_knowledge_expertise`, `benefits`, `compensation_minimum/maximum/currency/frequency/visible`, `employment_type`, `workplace_type`, `location`, `job`, `url`, `deadline_at`. `ETag` → 304 ([probe](https://workwithus.pinpointhq.com/postings.json)).
- **Missing field:** no posted date, so record `first_seen_at` yourself.
- **ToS: allowed.** The tenant robots.txt only disallows `/mydata`, `/admin`, `/companies` ([robots](https://workwithus.pinpointhq.com/robots.txt)).
- **Adapter live check (2026-12-17, `workwithus`, via `checkBoard`):**
  - `location` is `{id, name, city, province, postal_code, street_address}`, with no country. `name` is the employer's label (here "Remote", with city London).
  - Department sits under `job.department`, as in the docs' example rather than their field table.
  - With `compensation_visible: false`, every compensation field was null, as documented. `workplace_type` was `remote` (`workplace_type_text` "Fully remote"). ETag present.

#### iCIMS
- **Partner feed:** the documented route for third parties is the "Standard XML Feed for Job Boards".
  - Job boards request access through an intake form and onboarding, and must use OAuth 2.0 (client_id and secret).
  - The feed is a 200–500+ MB zipped XML file delivered three times a day.
  - Fields: `referenceId`, `url`, `title`, `description`, `datePosted`, `validThrough`, `jobType`, `hiringOrganization`, `city`, `state`, `country`, `postalCode` ([iCIMS developer community](https://developer-community.icims.com/platform/services/standard-xml-feed-job-boards)).
- **Public API:** none documented.
- **robots.txt:** every `careers-*.icims.com/robots.txt` I tried returned 504, so not verified ([attempt](https://careers-icims.icims.com/robots.txt)).
- **ToS:** **off-limits** for the feed unless you are an onboarded job board. **Gray-area** for parsing customer career-portal HTML.

#### Workday — careers-site "cxs" JSON (UNDOCUMENTED)
- **Status:** no public Workday documentation exists for these endpoints. They are what the Workday-hosted careers SPA calls.
- **Search (one POST):**
  ```
  POST https://{tenant}.wd{N}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs
  Content-Type: application/json
  {"appliedFacets":{},"limit":20,"offset":0,"searchText":"application security"}
  ```
  - Returns `total`, `facets[]` (e.g. `Job_Family`, `workerSubType`, `locationMainGroup`) and `jobPostings[]{title, externalPath, locationsText, postedOn, bulletFields}` ([probe](https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers/jobs)).
  - `postedOn` is relative text such as "Posted Today".
- **Detail (one GET):** `GET https://{tenant}.wd{N}.myworkdayjobs.com/wday/cxs/{tenant}/{site}{externalPath}` returns `jobPostingInfo{id, jobReqId, title, jobDescription (HTML), location, postedOn, startDate, timeType, externalUrl, country, jobRequisitionLocation, canApply}` and `hiringOrganization` ([probe](https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers/job/USA---Sunnyvale-CA/Sr-Engineer---Risk-Platform--Hybrid--Sunnyvale-_R29171)).
- **Missing fields:** no structured remote flag and no compensation (both live in the description text). The page-size maximum is unverified.
- **Caching:** `cache-control: no-store, no-cache` ([probe](https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers/jobs)).
- **robots.txt (5 tenants sampled):** each tenant generates the same pattern. Robots `Allow: /{site}/`, `Disallow: /refreshFacet/`, and list `Sitemap: https://{tenant}.wd{N}.myworkdayjobs.com/{site}/siteMap.xml`. `/wday/cxs/` is not mentioned, so it is not technically disallowed ([NVIDIA](https://nvidia.wd5.myworkdayjobs.com/robots.txt), [CrowdStrike](https://crowdstrike.wd5.myworkdayjobs.com/robots.txt), [Salesforce](https://salesforce.wd12.myworkdayjobs.com/robots.txt), [Adobe](https://adobe.wd5.myworkdayjobs.com/robots.txt), [Capital One](https://capitalone.wd12.myworkdayjobs.com/robots.txt)).
- **Sitemap:** the sitemap lists every job URL (no `<lastmod>`) ([probe](https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers/siteMap.xml)).
- **Terms:** Workday's Online Terms of Service (last updated 08/13/2026) prohibit:
  - using "any data mining, robots or similar data gathering or extraction methods designed to scrape or extract data from our Sites"
  - "Bypass or ignore instructions contained in our robots.txt file"
  - "Develop or use any applications that interact with our Sites without our prior written consent" ([Workday site terms](https://workday.com/en-us/legal/site-terms.html))

  "Sites" means www.workday.com, the Community, Workday APIs, and pages "that directly reference these Terms". Whether myworkdayjobs.com pages reference them is **unverified**: the careers page is client-rendered, and its HTML shell contained no terms link ([probe](https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers)).
- **ToS: gray-area leaning off-limits.**
  - If you use Workday at all, limit it to a short, hand-picked list of target employers.
  - Discover jobs through the robots-advertised `siteMap.xml` (allowed).
  - Fetch at most a few cxs requests per tenant per day, and do not hammer search facets.
  - Safer still: ask the employer, or rely on their emailed job alerts.

#### Oracle Recruiting Cloud (Fusion "Candidate Experience") and Oracle Taleo
- **Oracle Recruiting Cloud (documented REST resource):** `GET /hcmRestApi/resources/11.13.18.05/recruitingCEJobRequisitions` (`latest` also works).
  - The `findReqs` finder takes `siteNumber`, `keyword`, `location`/`locationId`/radius, `workplaceType`, `postingStartDate`/`postingEndDate`, facets, `limit`, `offset` and `sortBy` ([Oracle REST docs](https://docs.oracle.com/en/cloud/saas/human-resources/farws/op-recruitingcejobrequisitions-get.html)).
  - The docs state that the `requisitionList` child "service endpoints … are only for Oracle internal use" ([Oracle REST docs](https://docs.oracle.com/en/cloud/saas/human-resources/farws/op-recruitingcejobrequisitions-get.html)).
  - An anonymous request against Oracle's own site (`siteNumber=CX_45001`) returned `TotalJobsCount: 1822` and `requisitionList[]` with `Id`, `Title`, `PostedDate`, `PostingEndDate`, `PrimaryLocation`, `PrimaryLocationCountry`, `WorkplaceType`, `ShortDescriptionStr`, `ExternalResponsibilitiesStr`, `ExternalQualificationsStr`, `Department`, `JobFamily` and more ([probe](https://eeho.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=CX_45001,keyword=security,limit=2)).
  - Caching: `no-cache, no-store`. The host serves no robots.txt (404) ([robots](https://eeho.fa.us2.oraclecloud.com/robots.txt)).
  - **ToS: gray-area.** The resource is documented, but Oracle marks the child "internal use".
- **Oracle Taleo:**
  - The documented third-party-friendly surface is the career-section **RSS** feature. Each feed shows "up to 10 jobs" and is built from Job Field and Location. "RSS Feed Activation" is **OFF by default** and must be enabled by Oracle Support per career section ([Taleo docs](https://docs.oracle.com/en/cloud/saas/taleo-enterprise/otcug/c-rssfeature.html)).
  - Taleo Business Edition hosts I tried had no robots.txt ([attempt](https://chp.tbe.taleo.net/robots.txt)).
  - **ToS: gray-area** (HTML). RSS is allowed where the employer enabled it.

#### SAP SuccessFactors
- **No public jobs API:** OData needs credentials. Job distribution goes through XML feeds that SAP or a partner builds in Command Center ([SAP KBA 2361686](https://userapps.support.sap.com/sap/support/knowledge/en/2361686)).
- **RSS:** SAP has a KBA on RSS deprecation for Recruiting Marketing; the details are behind login (unverified) ([KBA 3743225](https://userapps.support.sap.com/sap/support/knowledge/en/3743225)). On a Career Site Builder site, `https://jobs.sap.com/services/rss/job/?…` returned a **Cloudflare "Just a moment…" challenge (403)** ([probe](https://jobs.sap.com/services/rss/job/?locale=en_US&keywords=security)). Do not try to bypass it.
- **robots.txt:**
  - `jobs.sap.com/robots.txt` allows `/` but disallows search-parameter URLs (`?q=`, `?keyword=`, `?query=`, `?search=` …). It exposes `Sitemap: https://jobs.sap.com/sitemap.xml` ([robots](https://jobs.sap.com/robots.txt); [sitemap probe](https://jobs.sap.com/sitemap.xml)).
  - The legacy `career4.successfactors.com/robots.txt` is `Disallow: /` ([robots](https://career4.successfactors.com/robots.txt)).
- **ToS:** **off-limits** for legacy career pages, search URLs and RSS. Sitemaps are **allowed** (gray for then parsing each HTML page).

#### Jobvite
- **API:** needs an API key and secret obtained by filing a support ticket. The rate limit is reported as 15 per minute and 850 per hour (both unverified; [Nango](https://www.nango.dev/docs/integrations/all/jobvite.md), [Jobvite help](https://help.jobvite.com/hc/en-us/articles/22012542918813)). I found no public JSON (`developer.jobvite.com` does not resolve).
- **robots.txt:**
  - `jobs.jobvite.com` serves no robots.txt (404) ([robots](https://jobs.jobvite.com/robots.txt)).
  - `app.jobvite.com/robots.txt` disallows `/API/`, `/Jobs/`, `/Careers/`, `/CompanyJobs/PreviewApplication.aspx`, among others ([robots](https://app.jobvite.com/robots.txt)).
- **ToS: gray-area** for HTML on `jobs.jobvite.com`. **Off-limits** for `app.jobvite.com` paths and for the API without the customer.

#### Eightfold (Talent Intelligence careers sites)
- **Status:** undocumented. Eightfold's official API needs OAuth, per a data vendor (unverified) ([fantastic.jobs](https://fantastic.jobs/ats/eightfold)).
- **Endpoints:**
  - The newer `/api/pcsx/search?domain={domain}&query=…&location=&start=0` returned `data.positions[]{id, displayJobId, atsJobId, name, locations, standardizedLocations, postedTs, creationTs, workLocationOption, department, positionUrl}` ([probe](https://paypal.eightfold.ai/api/pcsx/search?domain=paypal.com&query=security&location=&start=0)).
  - On the same tenant, the older `/api/apply/v2/jobs?domain=…&start=0&num=…` returned `403 {"message":"Not authorized for PCSX"}` ([probe](https://paypal.eightfold.ai/api/apply/v2/jobs?domain=paypal.com&start=0&num=2&query=security)). Which endpoint works varies by tenant.
- **robots.txt:** `*.eightfold.ai/robots.txt` is `Disallow: /` but **explicitly `Allow: /api/apply` and `Allow: /api/pcsx`**, plus `/careers` and a careers sitemap ([PayPal](https://paypal.eightfold.ai/robots.txt), [app](https://app.eightfold.ai/robots.txt)). Microsoft's `apply.careers.microsoft.com` uses the same file ([robots](https://apply.careers.microsoft.com/robots.txt)).
- **ToS: gray-area.** Robots.txt explicitly permits these paths, but they are undocumented and I did not locate the terms.

### 1.3 ToS / robots classification (addendum)

| Endpoint / host | Vendor stance | robots.txt (fetched 2026-12-17) | Class | Reason |
|---|---|---|---|---|
| `boards-api.greenhouse.io` | Documented public GET; JSONP ([docs](https://docs.greenhouse.io/job-board.html)) | only `/embed/` disallowed ([robots](https://boards-api.greenhouse.io/robots.txt)) | **allowed** | documented and robots-permitted |
| `boards.greenhouse.io`, `job-boards.greenhouse.io` (HTML) | — | `/embed/` disallowed; nothing disallowed ([1](https://boards.greenhouse.io/robots.txt), [2](https://job-boards.greenhouse.io/robots.txt)) | allowed (prefer the API) | — |
| `api.lever.co`, `api.eu.lever.co` | "may be scraped by third parties" ([README](https://github.com/lever/postings-api/blob/master/README.md)) | `Allow: /`, `Crawl-delay: 1` ([robots](https://api.lever.co/robots.txt)) | **allowed** | explicit permission; respect 1 s delay |
| `jobs.lever.co` (HTML) | same | `Allow: /`, `Crawl-delay: 1`; `ai-train=no` ([robots](https://jobs.lever.co/robots.txt)) | allowed (prefer the API) | — |
| `api.ashbyhq.com/posting-api` | documented, keyless ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)) | none (401) ([robots](https://api.ashbyhq.com/robots.txt)) | **allowed** | — |
| `jobs.ashbyhq.com/api/*` (GraphQL) | undocumented | `Disallow: /api/` ([robots](https://jobs.ashbyhq.com/robots.txt)) | **off-limits** | robots disallow |
| `api.smartrecruiters.com/v1/companies/*/postings` | documented, auth optional ([ref](https://developers.smartrecruiters.com/reference/v1listpostings.md)) | `*: Disallow: /` (LinkedInBot allowed) ([robots](https://api.smartrecruiters.com/robots.txt)) | **gray-area** | docs and robots conflict |
| `apply.workable.com/api/v1/widget/accounts/*` | documented public ([docs](https://workable.readme.io/reference/jobs-1)) | allow all; `ai-train=no` ([robots](https://apply.workable.com/robots.txt)) | **allowed** | — |
| `{sub}.recruitee.com/api/offers/` | documented ([docs](https://docs.recruitee.com/reference/offers)) | `Allow: /` ([robots](https://bunq.recruitee.com/robots.txt)) | **allowed** | — |
| `{sub}.bamboohr.com/careers/list` | undocumented; official API needs a key ([docs](https://documentation.bamboohr.com/reference/get-job-summaries)) | allow all ([robots](https://bamboohr.bamboohr.com/robots.txt)) | **gray-area** | undocumented |
| `{sub}.jobs.personio.de/xml` | documented ([docs](https://developer.personio.de/docs/retrieving-open-job-positions)) | `Allow: /` ([robots](https://personio.jobs.personio.de/robots.txt)) | **allowed** | — |
| `{sub}.teamtailor.com/jobs.rss` | documented, for sharing with other systems ([support](https://support.teamtailor.com/en/articles/11171756-rss-feed-how-to-guide)) | `/jobs` allowed ([robots](https://career.teamtailor.com/robots.txt)) | **allowed** | — |
| `api.teamtailor.com` | customer-issued key ([support](https://support.teamtailor.com/en/articles/5963369-use-our-teamtailor-api)) | — | **off-limits** (no key) | credential owned by employer |
| `{sub}.applytojob.com` HTML | API is key-only ([docs](https://www.resumatorapi.com/v1/)) | allow except `/cb` ([robots](https://jazzhr.applytojob.com/robots.txt)) | **gray-area** | HTML only |
| `app.jazz.co/feeds/google/xml/N` | advertised in robots | listed as `Sitemap:` ([robots](https://app.jazz.co/robots.txt)) | **allowed** | sitemap |
| `{sub}.breezy.hr/json` | undocumented; official API authenticated ([index](https://developer.breezy.hr/llms.txt)) | allow all ([robots](https://breezy.breezy.hr/robots.txt)) | **gray-area** | undocumented |
| `api.rippling.com/platform/api/ats/v1/board/*` | undocumented; V1 "legacy" ([llms.txt](https://developer.rippling.com/llms.txt)) | none ([robots](https://api.rippling.com/robots.txt)) | **gray-area** | undocumented |
| `api.gem.com/job_board/v0/*` (GET) | "public and do not require authentication" ([OpenAPI](https://api.gem.com/job_board/v0/openapi.json)) | none (403) | **allowed** | — |
| `{sub}.pinpointhq.com/postings.json` | documented ([docs](https://developers.pinpointhq.com/docs/jobs-json-endpoint)) | allowed ([robots](https://workwithus.pinpointhq.com/robots.txt)) | **allowed** | — |
| iCIMS job-board XML feed | partner onboarding + OAuth ([iCIMS](https://developer-community.icims.com/platform/services/standard-xml-feed-job-boards)) | — | **off-limits** (no agreement) | credential |
| `*.myworkdayjobs.com/wday/cxs/*` | undocumented; Workday terms ban scraping and unapproved apps on its "Sites" ([terms](https://workday.com/en-us/legal/site-terms.html)) | not disallowed ([sample](https://crowdstrike.wd5.myworkdayjobs.com/robots.txt)) | **gray-area → off-limits** | terms risk; applicability unverified |
| `*.myworkdayjobs.com/{site}/siteMap.xml` | advertised in robots | `Sitemap:` ([sample](https://crowdstrike.wd5.myworkdayjobs.com/robots.txt)) | **allowed** | sitemap |
| Oracle `recruitingCEJobRequisitions` | documented, child marked "Oracle internal use" ([docs](https://docs.oracle.com/en/cloud/saas/human-resources/farws/op-recruitingcejobrequisitions-get.html)) | none ([robots](https://eeho.fa.us2.oraclecloud.com/robots.txt)) | **gray-area** | — |
| Taleo RSS | documented, admin-enabled ([docs](https://docs.oracle.com/en/cloud/saas/taleo-enterprise/otcug/c-rssfeature.html)) | — | allowed where enabled | — |
| `career*.successfactors.com` | — | `Disallow: /` ([robots](https://career4.successfactors.com/robots.txt)) | **off-limits** | robots |
| SuccessFactors CSB RSS and search | — | search params disallowed; RSS bot-challenged ([robots](https://jobs.sap.com/robots.txt); [probe](https://jobs.sap.com/services/rss/job/?locale=en_US&keywords=security)) | **off-limits** | robots + bot protection |
| `app.jobvite.com` | API key + secret only | `/API/`, `/Jobs/` … disallowed ([robots](https://app.jobvite.com/robots.txt)) | **off-limits** | robots / credential |
| `jobs.jobvite.com` HTML | — | none (404) | **gray-area** | HTML only |
| `*.eightfold.ai/api/pcsx`, `/api/apply` | undocumented | explicitly `Allow` ([robots](https://paypal.eightfold.ai/robots.txt)) | **gray-area** | undocumented, robots-permitted |

---

## Part 2 — Company discovery

### 2.1 Detect the ATS from a careers-page URL

Follow redirects from the company's careers page, then match URL and DOM patterns. I observed every URL shape below in responses or docs:

| ATS | URL / DOM signal | Slug extraction |
|---|---|---|
| Greenhouse | `boards.greenhouse.io/{token}`, `job-boards.greenhouse.io/{token}`; embed iframe `boards.greenhouse.io/embed/job_board?for={token}`; company-domain links with `?gh_jid={id}` ([docs example `your.co/careers?gh_jid=`](https://docs.greenhouse.io/job-board.html); [probe `stripe.com/jobs/search?gh_jid=`](https://boards-api.greenhouse.io/v1/boards/stripe/jobs)) | path segment 1, or the `for=` parameter |
| Lever | `jobs.lever.co/{site}`, `jobs.eu.lever.co/{site}` ([README](https://github.com/lever/postings-api/blob/master/README.md)) | path segment 1 |
| Ashby | `jobs.ashbyhq.com/{name}` ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)) | path segment 1 |
| SmartRecruiters | `jobs.smartrecruiters.com/{companyId}/…` ([probe `postingUrl`](https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings/744000164793960)), `careers.smartrecruiters.com/{companyId}` | path segment 1 |
| Workable | `apply.workable.com/{sub}` / `apply.workable.com/j/{shortcode}` ([probe](https://apply.workable.com/api/v1/widget/accounts/huggingface)) | path segment 1 |
| Recruitee | `{sub}.recruitee.com`, or a custom domain whose `/api/offers/` responds ([probe `careers.bunq.com`](https://bunq.recruitee.com/api/offers/)) | subdomain |
| Personio | `{sub}.jobs.personio.de` / `.com` ([probe](https://personio.jobs.personio.de/xml)) | subdomain |
| Teamtailor | `{sub}.teamtailor.com/jobs` or a custom domain; RSS item namespace `https://teamtailor.com/locations` ([probe](https://career.teamtailor.com/jobs.rss)) | host |
| JazzHR | `{sub}.applytojob.com/apply/…` ([sitemap](http://app.jazz.co/feeds/google/xml/0)) | subdomain |
| Breezy | `{sub}.breezy.hr/p/{id}-…` ([probe](https://breezy.breezy.hr/json)) | subdomain |
| Rippling | `ats.rippling.com/{slug}/jobs/{uuid}` ([probe](https://api.rippling.com/platform/api/ats/v1/board/rippling/jobs)) | path segment 1 |
| Gem | `jobs.gem.com/{vanity}/…` ([probe](https://api.gem.com/job_board/v0/gem/job_posts/)) | path segment 1 |
| Pinpoint | `{sub}.pinpointhq.com/en/postings/{uuid}` ([probe](https://workwithus.pinpointhq.com/postings.json)) | subdomain |
| Workday | `{tenant}.wd{N}.myworkdayjobs.com/{site}/job/…` ([sitemap](https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers/siteMap.xml)) | tenant, N, site |
| Oracle ORC | `{pod}.fa.{dc}.oraclecloud.com/hcmUI/CandidateExperience/…/sites/{siteNumber}` (unverified path; API host verified [probe](https://eeho.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=CX_45001,keyword=security,limit=2)) | host + siteNumber |
| iCIMS | `careers-{x}.icims.com/jobs/{id}/job` ([iCIMS apply-URL example](https://developer-community.icims.com/platform/services/standard-xml-feed-job-boards)) | subdomain |
| Eightfold | `{tenant}.eightfold.ai/careers?domain={domain}` ([robots sitemap line](https://paypal.eightfold.ai/robots.txt)) | tenant + domain |

**Validation:** after extracting a slug, call the vendor list endpoint.
- Greenhouse, Lever, Ashby, Workable and Gem return **404** for unknown slugs ([GH](https://boards-api.greenhouse.io/v1/boards/this-board-does-not-exist-xyz/jobs), [Lever](https://api.lever.co/v0/postings/this-board-does-not-exist-xyz), [Ashby](https://api.ashbyhq.com/posting-api/job-board/this-board-does-not-exist-xyz), [Workable](https://apply.workable.com/api/v1/widget/accounts/this-board-does-not-exist-xyz), [Gem](https://api.gem.com/job_board/v0/this-board-does-not-exist-xyz/job_posts/)).
- SmartRecruiters returns 200 with an empty list ([probe](https://api.smartrecruiters.com/v1/companies/this-board-does-not-exist-xyz/postings)).
- Recruitee, Pinpoint, Teamtailor and Personio put the slug in the hostname (`{slug}.recruitee.com`). A guessed slug means a new host (a DNS lookup and a robots.txt fetch), and the answer for an unknown tenant was never checked. Their adapters set `unknownSlugReturns404: false` so the alert resolver doesn't probe them; Greenhouse, Lever, Ashby, Workable and Gem set it to `true`.
- A Workable job link `apply.workable.com/j/{shortcode}` names no account, so it can't be resolved from the URL. Recruitee and Teamtailor custom domains can't be resolved either, and the fetcher only allows one label under each vendor's domain.
- Store `(ats, slug, status, last_validated_at)`, and re-validate weekly, because boards go stale (see the LastRound caveat below).

### 2.2 Public datasets / open-source slug lists (freshness judged 2026-12-17)

| Source | What | Size | Freshness | License | Notes |
|---|---|---|---|---|---|
| [Riley-Dorrington/job-board-aggregator](https://github.com/Riley-Dorrington/job-board-aggregator) `data/*_companies.json` | JSON arrays of slugs: Greenhouse, Lever, Ashby, Workday (`tenant\|wdN\|site`), plus BambooHR, iCIMS, Paylocity, JOIN | GH 8,333; Lever 4,368; Ashby 3,161; Workday 6,785 (counted from [greenhouse](https://github.com/Riley-Dorrington/job-board-aggregator/blob/main/data/greenhouse_companies.json), [lever](https://github.com/Riley-Dorrington/job-board-aggregator/blob/main/data/lever_companies.json), [ashby](https://github.com/Riley-Dorrington/job-board-aggregator/blob/main/data/ashby_companies.json), [workday](https://github.com/Riley-Dorrington/job-board-aggregator/blob/main/data/workday_companies.json)) | repo pushed 2026-12-17 (194★, daily GitHub Actions refresh); slug files last changed GH/Ashby 2026-06-16, Lever 2026-04-01, Workday 2026-12-12 ([commits API](https://api.github.com/repos/Riley-Dorrington/job-board-aggregator/commits?path=data/greenhouse_companies.json)) | MIT ([repo](https://github.com/Riley-Dorrington/job-board-aggregator)) | Best free seed list. Its Workday coverage relies on cxs (see the ToS caveat) |
| [LastRound AI ATS Company Directory (DataHub)](https://datahub.io/lastroundai-hiring-data/lastroundai-hiring-data/ats-directory) | CSV columns `ats_vendor, company_name, board_slug, last_crawled` | GH 4,966; Ashby 2,856; Lever 2,113 (9,935 total) | crawled Jul–Aug 2026; updated 2026-08-05; a spot check found 1 of 9 Ashby boards gone | CC BY 4.0 (attribution required) | Built "by enumerating the public job board APIs" |
| [adgramigna/job-board-scraper](https://github.com/adgramigna/job-board-scraper) | Scrapy + dbt code for GH, Lever, Ashby, Rippling into Postgres | code, no list | pushed 2025-11-27 ([API](https://api.github.com/repos/adgramigna/job-board-scraper)) | MIT | Useful Postgres reference, **but its Ashby path uses the robots-disallowed GraphQL** ([source](https://github.com/adgramigna/job-board-scraper/blob/main/job_board_scraper/get_ashby_jobs.py)) |
| Common Crawl CDX index | URL index you can query by prefix | e.g. `jobs.ashbyhq.com/*` spans 3 index pages in CC-MAIN-2026-47 ([probe](https://index.commoncrawl.org/CC-MAIN-2026-47-index?url=jobs.ashbyhq.com/*&showNumPages=true)) | monthly; latest CC-MAIN-2026-47 (Nov 2026) ([collinfo](https://index.commoncrawl.org/collinfo.json)) | CC terms (unverified) | Example query: `https://index.commoncrawl.org/CC-MAIN-2026-47-index?url=jobs.ashbyhq.com/*&output=json&fl=url,timestamp,status` ([probe](https://index.commoncrawl.org/CC-MAIN-2026-47-index?url=jobs.ashbyhq.com/*&output=json&fl=url,timestamp,status&limit=5)). Run the same query for `boards.greenhouse.io/*`, `job-boards.greenhouse.io/*`, `jobs.lever.co/*`, `apply.workable.com/*` |
| JazzHR global sitemaps | every JazzHR job URL with `<lastmod>` | 5 sitemap files | daily (`lastmod` 2026-12-17) ([probe](http://app.jazz.co/feeds/google/xml/0)) | advertised in robots | Gives employer subdomains for free |
| Workday per-site `siteMap.xml` | job URLs per tenant site | per tenant | live ([probe](https://crowdstrike.wd5.myworkdayjobs.com/crowdstrikecareers/siteMap.xml)) | advertised in robots | Useful to confirm a target company's Workday site |

**Security-focused seed lists** (filter the big lists down to these; see Part 3):
- OWASP's corporate-supporter jobs page ([owasp.org/jobs](https://owasp.org/jobs)).
- `companies-hiring-security-remote` ([edoardottt](https://github.com/edoardottt/companies-hiring-security-remote), pushed 2026-03-07; [jaegeral](https://github.com/jaegeral/companies-hiring-security-remote), 459★, pushed 2025-05-26) ([GitHub API](https://api.github.com/repos/edoardottt/companies-hiring-security-remote)).

### 2.3 Search engines with `site:` queries

The approach is to search for e.g. `site:jobs.ashbyhq.com "application security engineer"`. The search APIs that made it easy are shrinking:
- **Google Custom Search JSON API:** "closed to new customers". Existing customers have "until January 1, 2027". The free tier was 100 queries per day, then $5 per 1,000 ([Google](https://developers.google.com/custom-search/v1/overview)). It is not a viable foundation in 2027.
- **Bing Search APIs:** retired 2025-08-11 ([Microsoft Learn](https://learn.microsoft.com/en-us/lifecycle/announcements/bing-search-api-retirement)).
- **Brave Search API:** $5 per 1,000 requests with monthly free credits. The page says both "$5" and "Up to $20" in free calls. The limit is 50 QPS. Storing results requires a custom plan ([Brave](https://brave.com/search/api/)). `site:` operator support is not stated on that page (unverified).
- **Manual use:** fine for one-off discovery. Paste results into your seed table and validate them with the vendor APIs.

### 2.4 Paid services that index ATS boards
- **TheirStack:** Free plan "350 credits every month". 1 credit per job returned and 3 per company. Plans run $19 per month (1,500 credits) up to $5,500 per month (5M) ([pricing](https://theirstack.com/en/pricing)). The page says jobs come from "career sites, ATSs and job boards" across "381k sources" and that "every job links back to the page where it was published" ([pricing](https://theirstack.com/en/pricing)). Whether you can filter by ATS name in the API is unverified.
- **Apify actors and fantastic.jobs:** many paid scrapers re-sell the same public endpoints. Their claims are unverified and their compliance varies (e.g. [fantastic.jobs Eightfold](https://fantastic.jobs/ats/eightfold)).

### 2.5 How many companies use each ATS

There is no neutral census. The best available figures follow; read the method notes.

| ATS | TheirStack (companies naming the tool in job posts; data as of 2026-12-15) | US |
|---|---|---|
| Greenhouse | 28,061 ([TheirStack](https://theirstack.com/en/technology/greenhouse)) | 9,619 |
| Lever | 11,420 ([TheirStack](https://theirstack.com/en/technology/lever)) | 4,432 |
| Ashby | 10,465 ([TheirStack](https://theirstack.com/en/technology/ashby)) | 2,714 |
| iCIMS | 22,554 ([TheirStack](https://theirstack.com/en/technology/icims)) | 5,057 |
| Workday | 106,606 ([TheirStack](https://theirstack.com/en/technology/workday)) | 17,071 |

- **Caveat on TheirStack:** it counts mentions in a "job title, description, or application-tracking-system URL" ([TheirStack Greenhouse](https://theirstack.com/en/technology/greenhouse)). The Workday figure therefore includes HR and finance postings that ask for Workday *skills*, and badly overstates Workday ATS use.
- **Jobscan 2026 ATS Usage Report** (published 2026-08-20) ([Jobscan](https://www.jobscan.co/blog/fortune-500-use-applicant-tracking-systems/)):
  - Fortune 500: an ATS was detected at 97.4% (487 of 500). Workday is "over 40%" and SuccessFactors 12%.
  - Across 13,130 companies seen via its resume-scanner tip feature: Greenhouse 19.0%, Workday 17.5%, Lever 15.6%, iCIMS 14.4%.

**Implication for this user:**
- Senior SWE roles at startups and scale-ups sit mostly on Greenhouse, Lever and Ashby, which are well supported.
- AppSec roles at large enterprises, banks and defense firms sit disproportionately on Workday, SuccessFactors, iCIMS and Oracle, which are the gray or off-limits ATSs. For those employers, prefer the company's own email job alerts.

---

## Part 3 — Security-specific job sources

| Source | Status (2026-12-17) | API | RSS | Email alerts | robots / terms | Class |
|---|---|---|---|---|---|---|
| **infosec-jobs.com** / **isecjobs.com** | both `301 → https://foorilla.com/` ([probe](https://infosec-jobs.com/), [probe](https://isecjobs.com/)) | Foorilla API: `https://foorilla.com/api/v1/hiring/job/`, `/hiring/company/`; `Api-Key` header; **PRO+ required** for full data and filters; 6 req/s, 360 req/min; data **CC BY-SA 4.0** with attribution ([llms.txt](https://foorilla.com/api/llms.txt)) | none found (`/feed/`, `/rss/` → 404) ([probe](https://foorilla.com/feed/)) | (unverified) | robots disallows `/hiring/companies/`, `/hiring/jobs/*/apply/` ([robots](https://foorilla.com/robots.txt)); terms page client-rendered (unverified) | API allowed (paid); HTML scraping gray |
| **CyberSecJobs.com** | WordPress site of cleared-cyber articles and a job-fair list; no job-search UI found ([probe](https://cybersecjobs.com/)) | WP REST only (`/wp-json/`) | `/feed/` = articles; `/sitemap.rss` ([probe](https://cybersecjobs.com/sitemap.rss)) | (unverified) | `Crawl-delay: 10` ([robots](https://www.cybersecjobs.com/robots.txt)) | low value |
| **CyberSecurityJobs.com** (UK-centric) | job board + recruiter directory | none found | `/feed/` (blog), `/sitemap.rss` ([robots](https://www.cybersecurityjobs.com/robots.txt)) | yes: `jobs.cybersecurityjobs.com/job/alerts/` ([probe](https://www.cybersecurityjobs.com/)) | disallows `/search/`, `Crawl-delay: 10`; ToS at `/tos` (unverified) ([robots](https://www.cybersecurityjobs.com/robots.txt)) | use email alerts |
| **ClearanceJobs** | cleared/defense jobs | none found (unverified) | none found | yes, logged-in job alerts ([support](https://support.clearancejobs.com/candidate)) | `Disallow: /jobs?` (all search URLs); blocks GPTBot, Google-Extended, Applebot-Extended ([robots](https://www.clearancejobs.com/robots.txt)); terms page client-rendered (unverified) ([terms](https://www.clearancejobs.com/terms)) | **off-limits** for automated search; use alerts |
| **OWASP jobs** | "Security roles from organizations that support OWASP"; 16 listings, each linking to the employer's hiring page ([owasp.org/jobs](https://owasp.org/jobs)) | none | none | none | `Allow: /`, `Disallow: /api/` ([robots](https://owasp.org/robots.txt)) | allowed; **use as a seed list** of companies → ATS |
| **Mastodon / infosec.exchange** | `/tags/{tag}.rss` returns valid RSS but **0 items** for `#infosecjobs`, `#cybersecurityjobs`, `#getfedihired`, `#hiring`, `#appsec` ([probe](https://infosec.exchange/tags/infosecjobs.rss)); the tag-timeline API returned `422 "This method requires an authenticated user"` ([probe](https://infosec.exchange/api/v1/timelines/tag/infosecjobs?limit=2)) | Mastodon `GET /api/v1/timelines/tag/:hashtag` needs an app token when public preview is disabled ([Mastodon docs](https://docs.joinmastodon.org/methods/timelines/)) | yes (empty) | n/a | robots blocks AI crawlers and says "not allowed to use the contents of this website for LLM training" ([robots](https://infosec.exchange/robots.txt)) | allowed with your own app token; low yield |
| **HN "Who is hiring?"** | monthly threads by `whoishiring` | Algolia: `https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring` (works keyless) ([probe](https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=1)); official [HN Firebase API](https://github.com/HackerNews/API) | — | — | Algolia rate limit (unverified) | allowed |
| **Help Net Security** "Cybersecurity jobs available right now" | weekly roundup; latest 2026-12-15 ([feed](https://www.helpnetsecurity.com/tag/cybersecurity-jobs/feed/)) | — | `https://www.helpnetsecurity.com/tag/cybersecurity-jobs/feed/` | newsletter (unverified) | robots `Disallow:` (nothing) ([robots](https://www.helpnetsecurity.com/robots.txt)) | allowed |
| **r/netsec quarterly hiring thread** | series exists (2025 threads seen via mirrors; 2026 unverified) ([mirror](https://thenote.app/post/en/r-netsecs-q4-2025-information-security-hiring-thread-w6wwktcvqj?amp=true)) | Reddit Data API (OAuth; terms unverified) | subreddit RSS (unverified) | — | — | gray-area |
| **Cycode code-security job board** (`codesecurityjobs.cycode.com`) | **DNS does not resolve** (defunct) ([probe](https://codesecurityjobs.cycode.com/jobs/appsec)) | — | — | — | — | n/a |
| **Dice** (general tech, many AppSec postings) | — | none public (unverified) | — | site alerts | robots disallows `/jobs?q*`, `/rss/`, `/feed/`, `/job` ([robots](https://www.dice.com/robots.txt)) | **off-limits** for automation |

**Curated AppSec-hiring company lists:**
- [OWASP corporate supporters jobs](https://owasp.org/jobs) (live).
- [edoardottt/companies-hiring-security-remote](https://github.com/edoardottt/companies-hiring-security-remote): MIT, has a "Product Security" column, last pushed 2026-03-07 ([GitHub API](https://api.github.com/repos/edoardottt/companies-hiring-security-remote)).
- [jaegeral/companies-hiring-security-remote](https://github.com/jaegeral/companies-hiring-security-remote): the upstream, last pushed 2025-05-26 ([GitHub API](https://api.github.com/repos/jaegeral/companies-hiring-security-remote)).
- Treat all of these as seed lists. Resolve each company to its ATS (§2.1) and poll the ATS.

**For an Application Security Engineer, the practical recipe is:**
1. Build `target_companies` from the security seed lists, plus security vendors, plus any large-tech list.
2. Resolve each to its ATS slug.
3. Poll the allowed ATS endpoints.
4. Filter on titles (`application security`, `appsec`, `product security`, `security engineer`, `offensive security`).
5. Add HN Algolia and the Help Net Security RSS as low-volume extras.
6. Rely on email alerts for ClearanceJobs and Dice.

---

## Part 4 — Engineering notes

### 4.1 Stable IDs per ATS (for the uniqueness key `(ats, company_slug, external_id)`)

| ATS | Use as `external_id` | Also store | Source |
|---|---|---|---|
| Greenhouse | `id` (job post) | `internal_job_id` (one job can have several posts, e.g. per location; use it to group), `requisition_id` | [docs](https://docs.greenhouse.io/job-board.html) |
| Lever | `id` (UUID) | `hostedUrl` | [README](https://github.com/lever/postings-api/blob/master/README.md) |
| Ashby | `id` (UUID; also in `jobUrl`) | — | [probe](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true) |
| SmartRecruiters | `id` (posting) | `uuid`, `refNumber`, `jobId` (detail) | [ref](https://developers.smartrecruiters.com/reference/v1getposting.md); [probe](https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings/744000164793960) |
| Workable | `shortcode` | `code` | [probe](https://apply.workable.com/api/v1/widget/accounts/huggingface) |
| Recruitee | `id` | `guid`, `slug` | [docs](https://docs.recruitee.com/reference/offers) |
| Personio | `id` | — | [docs](https://developer.personio.de/docs/retrieving-open-job-positions) |
| Teamtailor | RSS `guid` (UUID) | JSON-LD `identifier.value` (numeric) | [probe](https://career.teamtailor.com/jobs.json) |
| Breezy | `id` | `friendly_id` | [probe](https://breezy.breezy.hr/json) |
| Rippling | `uuid` | — | [probe](https://api.rippling.com/platform/api/ats/v1/board/rippling/jobs) |
| Gem | `id` | `internal_job_id`, `requisition_id` | [OpenAPI](https://api.gem.com/job_board/v0/openapi.json) |
| Pinpoint | `id` | `job.id` | [probe](https://workwithus.pinpointhq.com/postings.json) |
| Workday | `jobReqId` (e.g. `R29171`) | `externalPath`, `jobPostingInfo.id` | [probe](https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers/job/USA---Sunnyvale-CA/Sr-Engineer---Risk-Platform--Hybrid--Sunnyvale-_R29171) |
| Oracle ORC | `Id` (requisition) | siteNumber | [probe](https://eeho.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=CX_45001,keyword=security,limit=2) |
| Eightfold | `id` | `atsJobId` / `displayJobId` (the underlying ATS req, useful for cross-dedup) | [probe](https://paypal.eightfold.ai/api/pcsx/search?domain=paypal.com&query=security&location=&start=0) |

### 4.2 Change detection (new / updated / removed)

- **Full-snapshot diff per board** (fits every ATS):
  1. Fetch the full list (§1).
  2. `INSERT … ON CONFLICT (ats, company_slug, external_id) DO UPDATE SET last_seen_at = now(), …`.
  3. Any active row whose `last_seen_at` is older than this run is a candidate for removal.
- **Removal guard:** mark a posting `closed_at` only after it is **missing from 2 consecutive successful, complete fetches**. A fetch counts as complete only if it returned 2xx and, where the API gives one, its count matches `meta.total` (Greenhouse, [probe](https://boards-api.greenhouse.io/v1/boards/stripe/jobs)), `totalFound` (SmartRecruiters, [ref](https://developers.smartrecruiters.com/reference/v1listpostings.md)), `total` (Workday, [probe](https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers/jobs)) or `TotalJobsCount` (Oracle, [probe](https://eeho.fa.us2.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions?onlyData=true&expand=requisitionList&finder=findReqs;siteNumber=CX_45001,keyword=security,limit=2)). A failed or empty response for a board that had jobs must never mass-close rows.
- **Updates:**
  - Use the vendor timestamp where one exists: Greenhouse `updated_at`, Recruitee `updated_at`, Gem `updated_at` ([docs](https://docs.greenhouse.io/job-board.html); [docs](https://docs.recruitee.com/reference/offers); [OpenAPI](https://api.gem.com/job_board/v0/openapi.json)).
  - Otherwise store `content_hash = sha256(normalized title + location + description + comp)` and compare. This is needed for Lever (no updated field, [README](https://github.com/lever/postings-api/blob/master/README.md)), Ashby (only `publishedAt`), Workable, Personio and Pinpoint.
- **"Posted" date:**
  - Workday's `postedOn` is relative text ([probe](https://crowdstrike.wd5.myworkdayjobs.com/wday/cxs/crowdstrike/crowdstrikecareers/jobs)) and Pinpoint has no posted date ([docs](https://developers.pinpointhq.com/docs/jobs-json-endpoint)).
  - Always store your own `first_seen_at`, and use it for "new since last run" alerts.
- **Incremental fetch:** only SmartRecruiters (`releasedAfter`, [ref](https://developers.smartrecruiters.com/reference/v1listpostings.md)) and Oracle (`postingStartDate`, [docs](https://docs.oracle.com/en/cloud/saas/human-resources/farws/op-recruitingcejobrequisitions-get.html)) offer server-side "since" filters. For removal detection you still need a periodic full sweep.
- **Detail calls (N+1):**
  - Greenhouse compensation needs one call per job (`pay_transparency=true`, [docs](https://docs.greenhouse.io/job-board.html)), as do SmartRecruiters descriptions and compensation, Rippling descriptions and pay, and Workday descriptions.
  - Make detail calls **only for postings that pass your title, location and remote filter, and only when they are new or changed**. That cuts the calls by more than 95%.

### 4.3 Dedup across ATSs and boards

- **Within one ATS:**
  - Greenhouse can expose several posts for one `internal_job_id` (e.g. one per city). Group them, and keep the post whose location matches US remote or hybrid ([docs](https://docs.greenhouse.io/job-board.html)).
  - Lever's `allLocations` covers multi-location jobs within one posting ([README](https://github.com/lever/postings-api/blob/master/README.md)).
  - The Rippling list can contain several entries for the same job and location; merge them by `uuid` (unverified) ([listing](https://apify.com/automation-lab/rippling-ats-jobs-scraper/api)).
- **Across sources:** the same job can appear on the company ATS, on a security board such as Foorilla, on HN, or on a second ATS during a migration. Work through these keys in order:
  1. **Canonical apply host + external ID** (e.g. a Greenhouse `gh_jid` in an `absolute_url` on the company domain, [probe](https://boards-api.greenhouse.io/v1/boards/stripe/jobs)).
  2. **Requisition ID** within the same company. Use Greenhouse `requisition_id`, Gem `requisition_id`, Workday `jobReqId`, Eightfold `atsJobId`, or SmartRecruiters `refNumber`.
  3. **Fuzzy key** `(normalized company, normalized title, country/state, remote_type)` plus MinHash or SimHash of the plain-text description (Jaccard ≥ 0.9). Normalize titles by lowercasing, stripping seniority punctuation and req numbers, and mapping `Sr.` → `senior` and `AppSec` → `application security`.
- **Source precedence:** keep one canonical posting row and a `posting_sources` child table of `(source, url, first_seen, last_seen)`. Prefer the employer ATS record as canonical, since it has the freshest status and the real apply URL.

### 4.4 Polite polling

- **Documented or advertised limits:**
  - Lever: `Crawl-delay: 1` ([robots](https://api.lever.co/robots.txt)).
  - Ashby: responses are cacheable for 60 s ([probe](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true)).
  - Personio: `s-maxage=3600` ([probe](https://personio.jobs.personio.de/xml)).
  - SmartRecruiters: 10 requests per second and 8 concurrent per credential ([docs](https://developers.smartrecruiters.com/docs/rate-limiting.md)).
  - Gem: 20 requests per second per key ([OpenAPI](https://api.gem.com/job_board/v0/openapi.json)).
  - Foorilla: 6 requests per second ([llms.txt](https://foorilla.com/api/llms.txt)).
  - CyberSecJobs and CyberSecurityJobs: `Crawl-delay: 10` ([robots](https://www.cybersecjobs.com/robots.txt), [robots](https://www.cybersecurityjobs.com/robots.txt)).
  - Eightfold's marketing site `eightfold.ai`: `Crawl-delay: 30` ([robots](https://eightfold.ai/robots.txt)).
- **Recommended schedule for a personal tool:**
  - Poll each company board **every 6–12 h**. Job postings rarely matter at sub-hour latency, and every vendor above tolerates this trivially.
  - Run detail fetches only for new or changed matches.
  - Make requests **sequentially per host**, at least 1 s apart, with random jitter spread across the window.
  - On 429 or 5xx, back off exponentially (honor `Retry-After` if present).
  - Cap total requests per run (e.g. 2,000).
- **Conditional requests:** send `If-None-Match` wherever an ETag is returned, and store the ETag per endpoint URL. A 304 means "no change" and is the cheapest possible poll.

  | Endpoints | Revalidation behaviour |
  |---|---|
  | Greenhouse, Lever, Ashby, SmartRecruiters, Personio, Pinpoint, Breezy, Teamtailor RSS | ETag → **304 verified** ([GH](https://boards-api.greenhouse.io/v1/boards/stripe/jobs), [Lever](https://api.lever.co/v0/postings/spotify?mode=json&limit=3), [Ashby](https://api.ashbyhq.com/posting-api/job-board/openai?includeCompensation=true), [SR](https://api.smartrecruiters.com/v1/companies/smartrecruiters/postings?limit=5), [Personio](https://personio.jobs.personio.de/xml), [Pinpoint](https://workwithus.pinpointhq.com/postings.json), [Breezy](https://breezy.breezy.hr/json), [Teamtailor](https://career.teamtailor.com/jobs.rss)) |
  | Workable, Gem, Recruitee, Rippling, Workday, Oracle | no ETag or `no-store` (same probes); no conditional support observed |

  None of the tested endpoints returned `Last-Modified`.
- **Identify yourself:** use a descriptive `User-Agent` such as `personal-job-search/1.0 (+https://github.com/<you>/<repo>)`. Do not put personal email addresses in it unless you choose to. Don't spoof browser UAs on gray endpoints.
- **Respect listing flags:** skip Ashby `isListed=false` ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)), Rippling `unlistedFromSearch=true` ([probe](https://api.rippling.com/platform/api/ats/v1/board/rippling/jobs/96601a74-e7b6-469d-8c69-6fdfd1c83bc0)), and SmartRecruiters `visibility=INTERNAL` ([ref](https://developers.smartrecruiters.com/reference/v1listpostings.md)).

### 4.5 Suggested Postgres shape (minimal)

```sql
create table ats_board (
  id bigserial primary key,
  ats text not null,                 -- 'greenhouse','lever','ashby',...
  slug text not null,                -- token / site / vanity / tenant|wdN|site
  company_name text,
  tos_class text not null,           -- 'allowed' | 'gray' | 'off-limits' (gate polling on this)
  etag text, last_polled_at timestamptz, last_ok_at timestamptz,
  last_status int, consecutive_failures int default 0,
  unique (ats, slug)
);

create table posting (
  id bigserial primary key,
  board_id bigint references ats_board(id),
  external_id text not null,
  group_id text,                     -- e.g. Greenhouse internal_job_id
  requisition_id text,
  title text not null, location_text text, country text,
  remote_type text,                  -- remote|hybrid|onsite|unknown (normalized)
  department text,
  comp_min numeric, comp_max numeric, comp_currency text, comp_interval text,
  apply_url text, job_url text,
  vendor_posted_at timestamptz, vendor_updated_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  missing_runs int not null default 0,
  closed_at timestamptz,
  content_hash text,
  raw jsonb not null,
  unique (board_id, external_id)
);
```

---

## Appendix A — Items I could not confirm (unverified)

- The BambooHR `/careers/list` endpoint and its fields; I found no live tenant to probe.
- JazzHR's per-account XML feed URL pattern.
- The SmartRecruiters "SAP API Policy" text.
- Whether Workday's Online Terms apply to `*.myworkdayjobs.com`; the Workday cxs page-size limit.
- The Eightfold terms of use.
- The ClearanceJobs and Foorilla terms text (client-rendered).
- The Teamtailor API rate limit (third parties report 50 requests per 10 s).
- The Jobvite API rate limits (third parties report 15 per minute and 850 per hour).
- The Algolia HN API rate limit; Brave `site:` operator support.
- The 2026 r/netsec hiring threads; Reddit Data API terms details.
- The Oracle Candidate Experience UI URL path; iCIMS careers-host robots.txt (504 on every attempt).
- TheirStack ATS-name filtering.

## Appendix B — Live probe log

All probes were made 2026-12-17 from a single client, one request each (two for ETag revalidation tests). They are listed inline above, next to each claim.

**Adapter build live check (2026-12-17).** One `checkBoard` per new adapter through `PoliteFetcher`, each with its own robots.txt check: Workable `huggingface` (7 jobs; 4 requests because of the documented 302), Recruitee `bunq` (20; 2 requests), Gem `gem` (1; 2), Pinpoint `workwithus` (1; 2), Teamtailor `career` (12; 2), Personio `personio` (70; 2). Findings are in each vendor's "Adapter live check" bullet in §1.2.
