# 03 — Scraping the big job boards vs. ingesting job-alert emails

Research date: **2026-12-17**. Scope: a personal, scheduled tool that collects US postings for "Senior Software Engineer" and "Application Security Engineer" into Postgres and never auto-applies. The user's standing constraint (addendum): **do not violate any job board's terms; automated access only where the service permits it.**

**Method and limits.** I fetched every Terms of Service (ToS), robots.txt, court opinion, help page and API doc cited below live on 2026-12-17 unless the citation says otherwise. Four kinds of primary source could not be fetched, and I did not try to get around the blocks:

- **Glassdoor and ZipRecruiter ToS pages** returned HTTP 403 behind a Cloudflare challenge.
- **Justia and CourtListener docket web pages** returned 403. CourtListener's RECAP PDF storage and govinfo.gov did work.
- **An archive.org copy** of the blocked ToS pages was refused by my own tool's access policy.

Anything taken from a secondary source, or from a primary source I could not open, is marked **(unverified)**. Quotes are kept under 15 words; everything else is paraphrased. This is research, not legal advice.

---

## 0. Bottom line

1. **Do not scrape LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, Google Jobs, Wellfound or Built In, whether logged in or logged out.**
   - Each one's current ToS prohibits automated collection without written permission.
   - Most of their robots.txt files also disallow the paths a job scraper needs. ZipRecruiter's and LinkedIn's robots.txt deny every unnamed bot outright.
   - The case law since 2019 lowers the *federal criminal/CFAA* risk for logged-out scraping of public pages. It does **not** make scraping compliant with the contract, and the user's goal here is compliance, not just staying out of court.
2. **Logged-in scraping is the worst option.** It is a clear breach of a contract the user has accepted, and it puts the user's own LinkedIn account at risk of temporary or permanent restriction. For a job seeker, losing that account is the most likely and most damaging outcome.
3. **JobSpy, ts-jobspy and the Apify actors are not a compliant shortcut.**
   - JobSpy's LinkedIn scraper calls LinkedIn's `/jobs-guest/` endpoint, which robots.txt disallows even for Googlebot.
   - Its Indeed scraper poses as Indeed's iOS app, using that app's API key and app headers.
   - Its ZipRecruiter scraper impersonates a browser's TLS fingerprint.
   - Its README advertises proxies "to bypass blocking".
4. **Recommended architecture:**
   - **Primary source:** parse the user's own job-alert emails, read with the Gmail API using the `gmail.readonly` scope and an OAuth client in **Personal mode**, which avoids the 7-day refresh-token expiry of Testing mode.
   - **Full descriptions:** resolve each alert to the employer's own posting through the **public Greenhouse, Lever or Ashby job-board APIs**, which are published for exactly this use.
   - **Tracking links:** never follow them programmatically. Store them only for the human to click.

---

## A. Per-source classification (addendum item 1)

Legend:
- **Allowed** — the service documents or permits this kind of automated access.
- **Gray-area** — the text is ambiguous or the risk is low but not zero.
- **Off-limits** — the ToS and/or robots.txt prohibit it, or the only way in is to defeat bot defenses.

The robots.txt rules below are the live files fetched 2026-12-17.

| Source / access mode | Call | ToS clause behind the call | robots.txt rule behind the call |
|---|---|---|---|
| **LinkedIn website** (job search, `/jobs/view/<id>`, guest API), logged-in **or** logged-out | **Off-limits** | [User Agreement](https://www.linkedin.com/legal/user-agreement) (effective Nov 3, 2025). §1.2: the contract applies to "Members and Visitors". §8.2 bans software, scripts and robots "(such as crawlers, browser plugins and add-ons …)" used "to scrape or copy the Services". It also bans "bots or other unauthorized automated methods to access the Services". The [Crawling Terms](https://www.linkedin.com/legal/crawling-terms) say crawling "without the express permission of LinkedIn is strictly prohibited." | [robots.txt](https://www.linkedin.com/robots.txt) ends with `User-agent: *` / `Disallow: /`. Its header says automated access without "the express permission" is prohibited. Even the named search bots (e.g. Googlebot) are blocked from `/jobs-guest/`, `/jobs?runSearch*`, `/api/jobPostings/jobs*` and `/comm/`. |
| **LinkedIn via browser extension or bookmarklet** that reads the page the user is viewing | **Off-limits** | §8.2 names "browser plugins and add-ons". The [Prohibited software and extensions](https://www.linkedin.com/help/linkedin/answer/a1341387) help page bans "browser plug-ins/extensions, or AI agents that copy data". | n/a (the extension makes no crawl request, but the ToS bars it anyway) |
| **Indeed website** (`/viewjob`, `/rc/clk`, `/pagead/`, `/cmp/`) | **Off-limits** | [Indeed ToS](https://www.indeed.com/legal) (last updated Sept 29, 2026), §D.21 "Site Rules": "Use any automated system (bots, scrapers, spiders, AI or Agentic AI) to access, data-mine" … "You may not crawl, scrape, extract data from, reproduce, duplicate, copy" … Also prohibited: access "through any means other than the public interfaces provided by Indeed" and "Bypass any security measures or Site limitations". The job-seeker licence (§A) is for the "personal, non-commercial purpose of seeking employment". | [robots.txt](https://www.indeed.com/robots.txt) `User-agent: *` has `Disallow: /viewjob`, `/m/viewjob`, `/rc/`, `/pagead/`, `/m/jobalerts?` and country paths such as `/jobs/US/`. |
| **Indeed search-results pages** (`/jobs?q=…`, `/q-…`) that robots.txt does *not* disallow | **Gray-area, leaning off-limits. Do not build.** | §D.21 says Indeed will "conditionally grant permission to crawl the Site solely as outlined in our robots.txt". The very next sentence prohibits crawling, scraping or extracting data. The more plausible reading is a carve-out for search-engine indexing, not data extraction. | `User-agent: *` has `Allow: /` plus explicit allows for `&start=0&` through `&start=90&`, and does not disallow `/jobs?q=`. |
| **Indeed internal GraphQL API** (`apis.indeed.com`, used by JobSpy and ts-jobspy) | **Off-limits** | It is not a "public interface". JobSpy sends Indeed's iOS-app API key and `indeed-app-info` headers ([source](https://github.com/speedyapply/JobSpy/blob/main/jobspy/indeed/constant.py)), so it impersonates the official app. | n/a (no robots.txt grant) |
| **Glassdoor website** | **Off-limits** | The ToS could not be fetched: [glassdoor.com/about/terms](https://www.glassdoor.com/about/terms/) answered a non-browser client with a Cloudflare "Humans only" challenge page. Its wording is **(unverified)**. Archived 2020 versions reportedly bar scraping without written permission **(unverified)**. Glassdoor operations are now intertwined with Indeed's: the Indeed ToS refers to "Indeed/Glassdoor" company pages ([Indeed ToS](https://www.indeed.com/legal)). | [robots.txt](https://www.glassdoor.com/robots.txt) `User-agent: *` disallows `/search/`, `/partner/`, `/jobview/`, `/api/`, `/graph`, `/track` and several `/job-listing/` patterns. The deciding factor is practical: automated access means defeating the Cloudflare challenge, which the policy in §C forbids. |
| **ZipRecruiter website** | **Off-limits** | ToS page returned 403 (Cloudflare "Just a moment…") ([terms](https://www.ziprecruiter.com/terms)). The wording is **(unverified)**. A secondary summary says the ToS grants spider permission only to "operators of public search engines" ([ConductAtlas](https://conductatlas.com/platform/ziprecruiter/ziprecruiter-terms-of-use/limited-search-engine-spider-permission/), **unverified**). | [robots.txt](https://www.ziprecruiter.com/robots.txt) ends with `# Deny-by-default`, `User-agent: *` / `Disallow: /`. Only named search, AI and link-preview bots get access, and even they are blocked from `/jobs/`, `/ek/`, `/ekm/`, `/eclk/`, `/job-redirect`. |
| **Dice website** | **Off-limits** | [Dice Terms](https://www.dice.com/about/terms-and-conditions) (last updated 12/03/2025), §8.2, which applies "without our prior written authorization". (j) bans any device or agent "that is not approved by Dice to navigate, search or store information from the Site". Approved means ordinary browsers and search engines. (aa) bans "any robot, spider, site search/retrieval application, or other manual or automatic device" used to retrieve, index or "data mine". | [robots.txt](https://www.dice.com/robots.txt) `User-agent: *` disallows `/jobsearch/`, `/job`, `/jobs?q*` and `/apply-redirect*`, but allows `/jobs` and `/job-detail`. robots.txt is permissive here; the ToS still controls. |
| **Google Jobs** (Google Search job results) | **Off-limits** | [Google ToS](https://policies.google.com/terms) (effective July 30, 2026), "Don't abuse our services": no "automated means to access content" … "in violation of the machine-readable instructions". Suspension examples include "scraping content that doesn't belong to you". | [robots.txt](https://www.google.com/robots.txt) `User-agent: *` / `Disallow: /search`. |
| **Wellfound website** | **Off-limits** (for collecting job data) | [Wellfound Terms](https://wellfound.com/terms) (last updated June 5, 2020), Art. III "Covenants". It prohibits copying content via "automated or non-automated harvesting, collection or 'scraping'". It also prohibits automated access that creates "more bandwidth or produces greater load on Wellfound's network or servers than a human" would. | [robots.txt](https://wellfound.com/robots.txt) disallows `/search`, `/_jobs/`, `/*?jobId=*`, `/jobs/applications`; other `/jobs/...` pages are allowed. |
| **Built In website** | **Off-limits** | [Community Terms of Use](https://builtin.com/community-terms-of-use) §3(f) bans access, use or copying "through the use of bots, spiders, scrapers, web crawlers, indexing agents" or other automated means. | [robots.txt](https://builtin.com/robots.txt) `User-agent: *` disallows `/search/` and some `/jobs/*` filter pages; `/job/*` detail pages are allowed. robots.txt is permissive; the ToS controls. |
| **Non-LinkedIn browser extension or bookmarklet** (user-initiated capture of the page already on screen) | **Gray-area.** Capturing only the URL and title is lowest risk; capturing the full description is gray-to-off-limits. | Dice §8.2(j) covers devices that "store information from the Site". Indeed §D.21 covers "any automated system". Built In §3(f) covers "automated devices or mechanisms". Wellfound covers "non-automated harvesting". | n/a (no extra requests are made) |
| **Programmatically following tracking links in alert emails** (to resolve the canonical URL or fetch the description) | **Off-limits** | This is automated access to the board's site, so the same ToS clauses as above apply. | LinkedIn: `/comm/` disallowed, and `*` is `Disallow: /`. Indeed: `/rc/` and `/pagead/` disallowed. ZipRecruiter: deny-by-default. Glassdoor: `/partner/` and `/track` disallowed. |
| **Parsing the user's own job-alert emails** (LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, Built In, Wellfound) — no site fetches | **Allowed** (lowest risk; see caveat in §B(c)) | This involves no access to the board's servers. The data is mail the board chose to send the user. The Gmail API is Google's documented route to the user's own mail ([Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)). | Not applicable: robots.txt governs crawling a host, and no board host is contacted. |
| **Employer ATS public job-board APIs** (Greenhouse, Lever, Ashby) | **Allowed** | Greenhouse: GET endpoints need no authentication; only application submission does ([docs](https://docs.greenhouse.io/job-board.html)). Lever: "This API is designed to help you create a job site" ([postings-api](https://github.com/lever/postings-api)). Ashby: a public API returning an organization's published postings ([docs](https://developers.ashbyhq.com/docs/public-job-posting-api)). | [boards-api.greenhouse.io/robots.txt](https://boards-api.greenhouse.io/robots.txt) disallows only `/embed/`. [api.lever.co/robots.txt](https://api.lever.co/robots.txt) has `Allow: /` with `Crawl-delay: 1`. `api.ashbyhq.com/robots.txt` returns 401 (no file); rely on the documented API. |
| **Gmail API on the user's own mailbox** | **Allowed** | Documented API with the user's own consent ([OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)). | n/a |
| **JobSpy, ts-jobspy, jobspy-js, Apify actors, Puppeteer/Playwright scrapers aimed at the boards above** | **Off-limits** (they inherit each board's terms; several actively evade defenses) | See §1.5 | See §1.5 |

---

## B. Direct answers (addendum item 2)

**(a) Is fetching a public, logged-out LinkedIn `/jobs/view/<id>` page by script, one at a time, allowed under LinkedIn's current User Agreement?**
**No.**
- The User Agreement (effective Nov 3, 2025) says "This Contract applies to Members and Visitors" (§1.2), so it is written to cover logged-out use. The user is also a Member who has accepted it.
- §8.2 prohibits developing or using "software, devices, scripts, robots or any other means or processes". It expressly names "crawlers, browser plugins and add-ons". The purpose it targets is "to scrape or copy the Services". It separately prohibits "bots or other unauthorized automated methods to access the Services" ([User Agreement](https://www.linkedin.com/legal/user-agreement)).
- Nothing in the text turns on volume, so "one at a time" does not help.
- robots.txt denies all unnamed agents (`User-agent: *` / `Disallow: /`) and points to the Crawling Terms, which require express permission ([robots.txt](https://www.linkedin.com/robots.txt), [Crawling Terms](https://www.linkedin.com/legal/crawling-terms)).
- **Legal exposure** is a separate question from what the terms allow. Logged-out access to a public page is probably not a CFAA violation in the Ninth Circuit (hiQ 2022). A court might also find a logged-off visitor never formed a contract (Meta v. Bright Data). Both are covered in §1.2. Neither changes the answer to "is it allowed under the User Agreement".

**(b) Is a browser extension or bookmarklet that captures the job page the user is already viewing allowed?**
- **LinkedIn: no.** §8.2 names "browser plugins and add-ons" among the prohibited means of scraping or copying ([User Agreement](https://www.linkedin.com/legal/user-agreement)). LinkedIn's help center says it does not permit "browser plug-ins/extensions, or AI agents that copy data". It also warns of "degraded user experience, restricted functionality, or account restriction" ([Prohibited software and extensions](https://www.linkedin.com/help/linkedin/answer/a1341387)). The user starting the capture does not change this.
- **Compliant LinkedIn pattern:** the human copies the URL from the address bar or LinkedIn's own share/copy-link control and pastes it into the tool. The tool stores only the URL and job ID, plus anything the human types. LinkedIn job IDs also arrive in alert emails without visiting the site (§2.3).
- **Other boards: gray.** Indeed §D.21, Dice §8.2(j), Built In §3(f) and Wellfound Art. III (harvesting) can each be read to cover a tool that copies page content, even without extra requests ([Indeed](https://www.indeed.com/legal), [Dice](https://www.dice.com/about/terms-and-conditions), [Built In](https://builtin.com/community-terms-of-use), [Wellfound](https://wellfound.com/terms)). The lowest-risk variant captures only `location.href` and `document.title`, which the browser already exposes to bookmarking and sharing. Get the description from the employer's own ATS (see d).

**(c) Is parsing the user's own job-alert emails (no fetching of the site) clearly fine?**
**Yes. It is the lowest-risk option available.**
- It contacts no job-board server, so robots.txt and anti-bot measures don't come into it, and there is no "access" question under the CFAA.
- The data is mail the board chose to send. The user reads it through Google's documented, consented API ([Gmail API](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)).
- **One honest caveat:** LinkedIn's contract defines "Services" to include LinkedIn "communications" ([User Agreement](https://www.linkedin.com/legal/user-agreement), intro), and §8.2 bars scripts that "scrape or copy the Services". A hyper-literal reading could reach automated parsing of LinkedIn emails. I found no LinkedIn guidance or case applying the anti-scraping terms to a member's own inbox. LinkedIn's enforcement page frames the problem as tools that copy data from or automate activity on "LinkedIn's website" ([help](https://www.linkedin.com/help/linkedin/answer/a1341387)).
- To stay well clear: keep the data private and personal, don't redistribute it, and don't use it to follow links automatically.

**(d) Is resolving an alert to the same job on the employer's own ATS (public Greenhouse, Lever or Ashby API) a compliant way to get the full description?**
**Yes, with care about *how* the ATS board is located.**
- Greenhouse documents unauthenticated GET endpoints: `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true` returns full descriptions. The docs warn "Requests may be rate limited for security and traffic reasons" ([Greenhouse](https://docs.greenhouse.io/job-board.html)).
- Lever's postings API is `GET https://api.lever.co/v0/postings/{SITE}?mode=json` ([Lever](https://github.com/lever/postings-api)). Its robots.txt asks for `Crawl-delay: 1` ([robots](https://api.lever.co/robots.txt)).
- Ashby's is `https://api.ashbyhq.com/posting-api/job-board/{JOB_BOARD_NAME}`, with optional `includeCompensation=true` ([Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api)).
- **Finding the board token or slug:** do not discover it by following the board's tracking link or by scraping Google results; both are off-limits above. Instead, keep a curated `company → ATS slug` table (from employers' careers pages visited by the human), or probe the three public APIs by candidate slug derived from the company name.
- An existing open-source project does exactly this: it probes Greenhouse, Lever and Ashby by slug and otherwise flags the lead rather than following the board link ([rubicon/career-ops-plugin-job-alerts](https://github.com/rubicon/career-ops-plugin-job-alerts), `lib/resolve-network.mjs`).
- Matching on company plus title is heuristic. Require an exact company match and a high title similarity, and keep the board link for the human to confirm.
- Employers on Workday, iCIMS and similar systems have no documented public JSON API; check those sites' own terms and robots.txt individually before automating anything there.

---

## C. "Respectful automated access" policy (addendum item 3)

Apply this to every source classified **Allowed** above, today the ATS public APIs and any official feed or API added later. It does not make an Off-limits source acceptable.

1. **Permission first.** Automate only sources whose ToS or official docs permit it, or that publish an API for it. Record the clause or doc URL and the date checked in a `sources` config row. Re-check ToS quarterly. A changed ToS hash turns the source off until a human reviews it.
2. **Honor robots.txt** per [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309):
   - Fetch and cache it per host, evaluating the group for your own product token.
   - Treat a 4xx on robots.txt as "no file". Treat a 5xx as "disallow all" until it recovers.
   - Honor `Crawl-delay` where present, e.g. Lever's 1 s.
3. **Identify yourself honestly.** Use a fixed, descriptive User-Agent with contact info, e.g. `job-search-engine/0.1 (+https://github.com/<you>/<repo>; mailto:<you>@<domain>)`. Never spoof a browser or mobile-app UA, and never reuse another client's API key or app headers.
4. **Rate limits:**
   - One request at a time per host.
   - At least 1 s between requests, or the published crawl delay if larger.
   - A daily cap per host, e.g. a few hundred requests.
   - Schedule off-peak with jitter.
   - Fetch list endpoints (one call per company board), not per-job pages, where the API allows it.
5. **Cache and conditional requests.** Store `ETag` and `Last-Modified`, then send `If-None-Match` and `If-Modified-Since` and treat `304` as "unchanged" ([RFC 9110 §13](https://www.rfc-editor.org/rfc/rfc9110#name-conditional-requests)). Don't refetch a posting you already hold unless the list shows it changed.
6. **No login, ever, for collection.** Never automate with the user's session cookies or credentials on a job board. Never create accounts for collection.
7. **Never bypass defenses.** Stop on any CAPTCHA, JS or "Just a moment" challenge, TLS or JA3 fingerprint check, or WAF block. Do not:
   - use headless-browser stealth plugins, residential or rotating proxies, or IP rotation;
   - use `curl_cffi`-style impersonation;
   - solve CAPTCHAs.
   Circumvention also carries separate legal risk now being litigated as DMCA §1201 anti-circumvention (§1.2).
8. **Back off on errors:**
   - **429 and 503:** honor `Retry-After` ([RFC 9110 §10.2.3](https://www.rfc-editor.org/rfc/rfc9110#field.retry-after), [RFC 6585 §4](https://www.rfc-editor.org/rfc/rfc6585#section-4)), else back off exponentially with jitter.
   - **401, 403 or 451:** treat as a "no". Disable the source and alert a human, without retrying.
   - **Repeated 5xx:** open a circuit breaker for the host.
9. **Minimize and contain data.** Store only what the job search needs (title, company, location, pay, URL, description). Keep it private and never republish it. Strip tracking parameters before storing.
10. **Kill switch and audit.** Give each source an `enabled` flag, defaulting to off for anything new. Log every outbound request (host, path, status, bytes) so you can show exactly what the tool did.

---

## 1. Question 1 — Scraping the big boards

### 1.1 Current terms and robots.txt (fetched 2026-12-17)

The table in §A carries the per-site clauses. The bullets below add details that matter.

- **LinkedIn.**
  - The User Agreement is effective Nov 3, 2025 ([UA](https://www.linkedin.com/legal/user-agreement)).
  - §3.4 lets LinkedIn "restrict, suspend, or terminate your account if you breach this Contract".
  - §5 says §8.2 survives termination.
  - Disputes go to state or federal courts in Santa Clara County under California law for non-EU users (§6).
  - §8.2 also bars "Override any security feature or bypass or circumvent any access controls or use limits". It bars deep-linking "for any purpose other than to promote your profile or a Group" without consent. That clause looks aimed at publishing; storing links privately for your own use is low risk.
  - The robots.txt header says LinkedIn "may, in its discretion, permit certain automated access" only "for the limited purpose of including content in approved publicly available search engines" ([robots.txt](https://www.linkedin.com/robots.txt)).
  - The Crawling Terms confine permitted crawlers to "search indexing for display in a publicly available search engine" ([Crawling Terms](https://www.linkedin.com/legal/crawling-terms)).
- **Indeed.**
  - ToS last updated Sept 29, 2026 ([Indeed ToS](https://www.indeed.com/legal)).
  - Besides §D.21, the job-seeker section bans automating Indeed Apply "outside of Indeed's official vendors and tooling".
  - A separate clause says the general bans on "scraping, bots, and other automated activity" stay in force even when Indeed offers a "Permitted AI Connector".
  - Disputes for US users go to arbitration under §D.12; job seekers may opt out per §D.12(k).
- **Glassdoor.** See the §A row: the ToS was blocked and is **(unverified)**. Search results show a Glassdoor ToS page with a Nov 19, 2025 revision date **(unverified)**.
- **ZipRecruiter.** See the §A row: the ToS was blocked. The robots.txt is unusually explicit, with a "Deny-by-default" group for `*` ([robots.txt](https://www.ziprecruiter.com/robots.txt)).
- **Dice.** ToS last updated 12/03/2025, §8.2(j) and (aa) ([Dice](https://www.dice.com/about/terms-and-conditions)).
- **Google Jobs.** This is a feature of Google Search, not a separate product with its own API. The Google ToS and `Disallow: /search` both apply ([ToS](https://policies.google.com/terms), [robots.txt](https://www.google.com/robots.txt)).

### 1.2 Case law (primary sources)

| Case | Holding relevant here | Source |
|---|---|---|
| **hiQ Labs v. LinkedIn**, 938 F.3d 985 (9th Cir. Sept 9, 2019) | Affirmed a preliminary injunction letting hiQ keep scraping *public* LinkedIn profiles. The CFAA was read as covering three kinds of computer information, with liability limited to information that requires authorization. | [Opinion PDF](https://cdn.ca9.uscourts.gov/datastore/opinions/2019/09/09/17-16783.pdf) |
| **Van Buren v. United States**, 593 U.S. 374 (June 3, 2021) | "Exceeds authorized access" covers entering off-limits *areas* of a computer, not misusing access you have. Liability turns on a "gates-up-or-down inquiry". Footnote 8 left open whether contract or policy limits, rather than only code-based limits, count. | [Slip opinion](https://www.supremecourt.gov/opinions/20pdf/19-783_k53l.pdf) |
| **hiQ Labs v. LinkedIn**, 31 F.4th 1180 (9th Cir. Apr 18, 2022), on remand after Van Buren | Affirmed again. A public website "has erected no gates to lift or lower in the first place". The court noted other claims may still lie, including breach of contract, trespass to chattels and misappropriation. It reaffirmed *Facebook v. Power Ventures*, 844 F.3d 1058 (9th Cir. 2016): continuing after a cease-and-desist by evading IP blocks to reach password-protected data *can* violate the CFAA, but a ToS violation "without more" cannot. | [Opinion PDF](https://cdn.ca9.uscourts.gov/datastore/opinions/2022/04/18/17-16783.pdf) |
| **hiQ v. LinkedIn**, No. 17-cv-03301-EMC (N.D. Cal., order filed Nov 4, 2022, Dkt. 404) | On summary judgment the court held that LinkedIn's User Agreement unambiguously prohibits scraping and unauthorized use of scraped data, and that hiQ breached it. hiQ was also responsible for contractors ("turkers") who created fake accounts. Waiver and estoppel defenses survived for the scraping itself because LinkedIn tolerated it for years, but not for the fake-account conduct. | [Dkt. 404 PDF (RECAP)](https://storage.courtlistener.com/recap/gov.uscourts.cand.312704/gov.uscourts.cand.312704.404.0.pdf) |
| **hiQ v. LinkedIn, consent judgment** (Dkt. 406, filed Dec 8, 2022) | $500,000 judgment against hiQ. hiQ was permanently enjoined from automated access to or copying of LinkedIn data "whether logged in to a LinkedIn account or not" without written permission, and from fake accounts. It had to delete scraping code and LinkedIn data. | [Dkt. 406 PDF (RECAP)](https://storage.courtlistener.com/recap/gov.uscourts.cand.312704/gov.uscourts.cand.312704.406.0.pdf) |
| **Meta Platforms v. Bright Data**, No. 23-cv-00077-EMC (N.D. Cal. Jan 23, 2024, Dkt. 181) | Summary judgment for Bright Data. The Facebook and Instagram Terms were "construed to not apply to scraping of public data while logged off". Meta showed no evidence of logged-in scraping. The Facebook survival clause did not bar logged-off scraping after Bright Data's accounts ended. Meta reportedly dropped its remaining claims afterwards **(unverified)**. | [govinfo PDF](https://www.govinfo.gov/content/pkg/USCOURTS-cand-3_23-cv-00077/pdf/USCOURTS-cand-3_23-cv-00077-7.pdf) |
| **X Corp. v. Bright Data**, No. C 23-03698 WHA (N.D. Cal. May 9, 2024, Dkt. 83) | Dismissed with leave to amend. Claims "based on scraping and selling of data are preempted by the Copyright Act". Trespass to chattels needed actual damage to systems. | [govinfo PDF](https://www.govinfo.gov/content/pkg/USCOURTS-cand-3_23-cv-03698/pdf/USCOURTS-cand-3_23-cv-03698-1.pdf) |
| **X Corp. v. Bright Data**, order re second amended complaint (Nov 26, 2024, Dkt. 156) | Allowed X's **access-based** claims (trespass to chattels, contract breach and others) to proceed. Denied the **scraping-based** claims without leave to amend. The case later closed: CourtListener lists it as terminated July 1, 2025, and it was reported settled with no appeal **(unverified)**. | [govinfo PDF](https://www.govinfo.gov/content/pkg/USCOURTS-cand-3_23-cv-03698/pdf/USCOURTS-cand-3_23-cv-03698-3.pdf); [docket](https://www.courtlistener.com/docket/67637345/x-corp-v-bright-data-ltd/) |
| **Ryanair v. Booking.com**, No. 20-1191-WCB (D. Del. Jan 22, 2025) | Set aside a July 2024 jury verdict that Booking.com violated the CFAA through access to Ryanair's login-gated booking area. JMOL was granted on Counts II and IV; the opinion discusses the CFAA's $5,000 loss threshold. An appeal was announced **(unverified status)**. | [Court PDF](https://www.ded.uscourts.gov/sites/ded/files/opinions/20-1191_1.pdf) |
| **LinkedIn v. ProAPIs**, No. 5:25-cv-08393-PCP (N.D. Cal., filed Oct 2025) | Alleged millions of fake accounts used to scrape LinkedIn. The case exists on govinfo. A consent judgment on Sept 16, 2026 permanently bars the defendants from scraping and requires deletion **(unverified — secondary reporting)**. | [govinfo package](https://www.govinfo.gov/app/details/USCOURTS-cand-5_25-cv-08393); [The Record](https://therecord.media/linkedin-wins-court-order-blocking-mass-scraping) (unverified) |
| **LinkedIn v. Proxycurl/Nubela** (N.D. Cal., filed Jan 2025) | Resolved July 2025 with a deletion obligation; Proxycurl shut down **(unverified — secondary)**. | [Social Media Today](https://www.socialmediatoday.com/news/linkedin-wins-legal-case-data-scrapers-proxycurl/756101/) (unverified) |
| **Google v. SerpApi**, No. 4:25-cv-10826-YGR (N.D. Cal., filed Dec 2025) | Google sued under DMCA §1201, alleging SerpApi circumvented its "SearchGuard" anti-bot system. Motions to dismiss were reportedly granted (July 20, 2026; again Oct/Nov 2026) because Google had not shown SearchGuard protects copyrighted works with the copyright owner's authority **(unverified — docket metadata and secondary reporting)**. | [docket](https://www.courtlistener.com/docket/72059948/google-llc-v-serpapi-llc/) |
| **Reddit v. SerpApi, Oxylabs, AWMProxy, Perplexity**, No. 1:25-cv-08736 (S.D.N.Y., filed Oct 2025) | Reddit alleges defendants circumvented Google's anti-scraping measures to harvest Reddit content from Google results. DMCA §1201 claims reportedly survived motions to dismiss in 2026 (Dkt. 104; Oxylabs ruling at Dkt. 204) **(unverified — Justia blocked)**. | [Justia Dkt. 204](https://law.justia.com/cases/federal/district-courts/new-york/nysdce/1:2025cv08736/651592/204/) (unverified) |

**What this means for one person scraping for personal use:**
- **Federal CFAA risk** for logged-out access to public pages is low in the Ninth Circuit after hiQ (2022) and Van Buren. It rises sharply if you keep going after being blocked by evading technical barriers (*Power Ventures*), or if you enter login-gated areas without authorization.
- **Contract risk** is real.
  - hiQ (2022) shows LinkedIn's User Agreement will be read as an unambiguous scraping ban against someone bound by it.
  - The user *is* bound as a Member, and LinkedIn's agreement, unlike Meta's in *Bright Data*, says it covers Visitors.
  - *Meta v. Bright Data* and *X v. Bright Data* show the logged-out path is contestable in court. Contestable is not the same as permitted.
- **Anti-circumvention (DMCA §1201)** is the live new theory in 2025–2026 (SerpApi cases). It turns on defeating bot defenses, not on scraping itself, so it reinforces "never bypass CAPTCHAs or challenges".
- **Enforcement against individuals:** I found no reported US case where a job board sued an individual job seeker over personal-use scraping. This is an absence-of-evidence observation, not a finding. Every LinkedIn case above targets commercial scrapers. In practice, an individual's exposure is account action rather than litigation.

### 1.3 Logged-in vs. logged-out

| | Logged-in (your account or session cookies) | Logged-out (public pages, guest endpoints) |
|---|---|---|
| Contract | Clear breach of a contract you accepted. hiQ's fake-account conduct was held a breach; the hiQ consent judgment covers both modes. | LinkedIn's agreement says it binds Visitors, and you are a Member anyway. Other boards' terms also cover any "use" or "access". Enforceability against a pure visitor is contestable (*Meta v. Bright Data*), but the conduct is still prohibited. |
| CFAA | Access within your own permissions is not "exceeding authorized access" under Van Buren. Once you are banned or blocked and continue with new accounts or evasion, you risk "without authorization" (*Power Ventures*). | Low for public pages in the Ninth Circuit (hiQ 2022). |
| Account consequences | **High.** LinkedIn's help center says automated activity "can result in temporary or permanent restriction" ([Account restrictions](https://www.linkedin.com/help/linkedin/answer/a1340522)). Unusually large page-view counts trigger view restrictions; LinkedIn suggests waiting 24 hours ([Restricted Action](https://www.linkedin.com/help/linkedin/answer/a1339210)). | Indirect. IP-level blocks, rate limits and challenges. Your account is not directly at risk unless the traffic is tied to it (same IP or browser profile, cookies). |
| Tools that do this | e.g. [spinlud/linkedin-jobs-scraper](https://github.com/spinlud/linkedin-jobs-scraper) (Puppeteer; README says it "needs a LinkedIn session") | JobSpy, ts-jobspy (LinkedIn guest API `/jobs-guest/…`) |

### 1.4 Practical anti-bot defenses and what happens to a personal account

- **LinkedIn.**
  - The guest API returns HTTP 429 on bursts, which "clears within about a minute" ([JobSpy README](https://github.com/speedyapply/JobSpy#notes)). ts-jobspy reports rate limits "around the 10th page" ([ts-jobspy](https://github.com/alpharomercoma/ts-jobspy#site-status)).
  - LinkedIn says it is "constantly working to improve our defenses against the scraping" ([help](https://www.linkedin.com/help/linkedin/answer/a1341387)).
  - Account restrictions escalate from temporary to permanent ([help](https://www.linkedin.com/help/linkedin/answer/a1340522)).
  - Widely reported HTTP 999 responses to non-browser clients are **(unverified)**; I did not probe LinkedIn job pages because robots.txt disallows it.
- **Glassdoor.** On 2026-12-17 a plain HTTPS fetch of its *Terms page* got a Cloudflare "Humans only" interstitial ("Enable JavaScript and cookies to continue"). ts-jobspy lists Glassdoor as blocked by "TLS fingerprinting" ([ts-jobspy](https://github.com/alpharomercoma/ts-jobspy#site-status)).
- **ZipRecruiter.** Its Terms page returned a Cloudflare "Just a moment…" JS challenge on 2026-12-17. ts-jobspy lists TLS fingerprinting. JobSpy works around it with TLS impersonation (`impersonate = "safari"`) ([source](https://github.com/speedyapply/JobSpy/blob/main/jobspy/ziprecruiter/__init__.py)).
- **Google Jobs.** It serves a "JS-required interstitial to non-browser clients" ([ts-jobspy](https://github.com/alpharomercoma/ts-jobspy#site-status)). JobSpy says "Google Jobs is currently unavailable" ([README FAQ](https://github.com/speedyapply/JobSpy#frequently-asked-questions)).
- **Indeed.** JobSpy calls its scraper the best one, "with no rate limiting". That is because it uses Indeed's mobile-app GraphQL API with the app's key ([README](https://github.com/speedyapply/JobSpy#notes), [constant.py](https://github.com/speedyapply/JobSpy/blob/main/jobspy/indeed/constant.py)), which is precisely what §D.21 forbids.
- **Headless browsers (Playwright or Puppeteer).** They are detectable. For example, `navigator.webdriver` "indicates whether the user agent is controlled by automation" ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/webdriver)). The "stealth" plugins that hide such signals are exactly the circumvention §C rules out.

### 1.5 Tools

| Tool | Repo / package | Language | License | Latest release / activity | Sites | Notes that matter for compliance |
|---|---|---|---|---|---|---|
| **JobSpy** (`python-jobspy`) | [github.com/speedyapply/JobSpy](https://github.com/speedyapply/JobSpy) · [PyPI](https://pypi.org/project/python-jobspy/) | Python (≥3.10) | MIT | **v1.5.0, Nov 20, 2026**. Actively maintained, with releases v1.2.0–v1.5.0 in Oct–Nov 2026. About 5.1k stars; not archived (GitHub API, 2026-12-17). | LinkedIn, Indeed, ZipRecruiter, Glassdoor, SEEK/JobStreet/Jobsdb, Naukri, HelloWork, Bayt, BDJobs. `google` is still a parameter but "currently unavailable". | LinkedIn uses `/jobs-guest/jobs/api/seeMoreJobPostings/search`, which robots.txt disallows for every bot, with a spoofed Chrome UA ([linkedin/__init__.py](https://github.com/speedyapply/JobSpy/blob/main/jobspy/linkedin/__init__.py), [constant.py](https://github.com/speedyapply/JobSpy/blob/main/jobspy/linkedin/constant.py)). Indeed uses the iOS-app API key and app headers. ZipRecruiter uses TLS impersonation. The README advertises "Proxy support to bypass blocking". Limits: LinkedIn 429 on bursts; Glassdoor limits above ~2 req/s; most endpoints cap at ~1,000 results per search. Also ships an MCP server (`mcp-jobspy`). |
| **ts-jobspy** | [github.com/alpharomercoma/ts-jobspy](https://github.com/alpharomercoma/ts-jobspy) · [npm](https://www.npmjs.com/package/ts-jobspy) | TypeScript (Node ≥20.18.1) | MIT (LICENSE file; GitHub shows NOASSERTION) | npm **3.0.1, Sept 17, 2026**. Repo pushed Dec 17, 2026. No GitHub releases. | Working: Indeed, LinkedIn. Blocked: Google, Glassdoor, ZipRecruiter, Bayt. Naukri untested; BDJobs moved. | Rewrite of python-jobspy. Same Indeed GraphQL approach: "Indeed's GraphQL API requires its fixed app user-agent". Same LinkedIn guest API. Recommends residential proxies. |
| jobspy-js | [npm](https://www.npmjs.com/package/jobspy-js) | JS/TS | MIT | 1.7.0, Mar 2, 2026 | LinkedIn, Indeed, Glassdoor, Google, ZipRecruiter, Bayt, Naukri, BDJobs (per npm description) | Same approach (port) **(unverified internals)** |
| jobspy-node | [npm](https://www.npmjs.com/package/jobspy-node) | Node/TS | MIT | 0.1.1, Feb 25, 2026 | per npm: port of Python JobSpy | **(unverified internals)** |
| Apify actors (examples) | [curious_coder/linkedin-jobs-scraper](https://apify.com/curious_coder/linkedin-jobs-scraper), [misceres/indeed-scraper](https://apify.com/misceres/indeed-scraper) | hosted | proprietary, pay-per-result (from ~$1 per 1k LinkedIn results; ~$3 per 1k Indeed listings) | Store pages show no explicit update date | LinkedIn (public search URLs), Indeed | Running a third-party actor does not move the ToS obligation off you; it just adds a vendor. The Indeed actor tells users to consult lawyers about personal data. |
| Puppeteer/Playwright scrapers (example) | [spinlud/linkedin-jobs-scraper](https://github.com/spinlud/linkedin-jobs-scraper) | TypeScript | none declared | pushed Sept 13, 2026; ~190 stars | LinkedIn | Requires a logged-in LinkedIn session (Chrome profile or cookie pair), i.e. the highest-risk mode. |

### 1.6 Risk assessment and recommendation

- **Legal (criminal and federal):** low for logged-out public pages; medium-to-high if you evade blocks or use accounts.
- **Contractual:** high certainty of breach for all eight boards. Low likelihood of a lawsuit against an individual.
- **Practical:** high and rising.
  - Most of the eight boards sit behind Cloudflare, TLS fingerprinting or JS walls, so any working scraper must evade them.
  - Tools break often: JobSpy shipped four releases in about seven weeks, and ts-jobspy marks four of eight boards blocked.
  - The user's own LinkedIn account is exposed.
- **Ethical and professional:** for an application-security engineer, building and running bot-defense evasion against companies' platforms is a reputational mismatch, and it violates the user's own stated constraint.

**Recommendation:**
1. Do **not** implement any board scraper, logged-in or logged-out.
2. Do not add JobSpy, ts-jobspy or Apify as dependencies, not even "off by default". An off-by-default switch for a prohibited source is still a prohibited feature.
3. If coverage gaps appear, close them with:
   - more job-alert subscriptions;
   - more employer ATS boards;
   - official APIs from other sources researched separately.
4. A *human-in-the-loop* "paste a URL" feature is fine. It stores the URL and any user-typed notes and never fetches the board page.

---

## 2. Question 2 — Ingesting job-alert emails

### 2.1 What each site's alerts contain and how to configure them

| Site | How to create | Frequency options (official) | Typical content (from parsers; not documented by the boards) |
|---|---|---|---|
| **LinkedIn** | Run a job search and toggle "job alerts" On. Manage under Jobs > Preferences > Job alerts. Maximum **20** alerts. Defaults to daily, by email and notification ([Job alerts](https://www.linkedin.com/help/linkedin/answer/a511279), [Manage](https://www.linkedin.com/help/linkedin/answer/a1420165)). | **Daily or weekly**, via email, app notification or both ([help](https://www.linkedin.com/help/linkedin/answer/a511279)). No "as it happens" option is documented. | Several job cards per email, each with title, company · location, and a link of the form `linkedin.com/comm/jobs/view/<id>?trackingId=…&refId=…`. Salary appears sometimes **(unverified)**. Sender observed in multiple open-source parsers: `jobalerts-noreply@linkedin.com` ([job-digester parser](https://github.com/andrew-yuhochi/job-digester-starter/blob/main/src/parse_linkedin.py)) **(unverified as official)**. |
| **Indeed** | Must be signed in. Search with title and location, then activate the alert at the bottom of results. Edit under Settings > Communications settings > Email > "Job and company alerts" ([Indeed help](https://www.indeed.com/help/job-seekers/articles/204488890-starting-stopping-and-managing-job-alerts?hl=en&co=US)). | **Daily or weekly**. No email is sent when nothing new matches ([help](https://www.indeed.com/help/job-seekers/articles/204488890-starting-stopping-and-managing-job-alerts?hl=en&co=US)). A Canadian guide mentions real-time **(unverified)**. | Job cards with title, company, location and sometimes pay. Links are `…indeed.com/rc/clk?jk=<16-hex>…` (organic) or `/pagead/clk…&plid=indeed-jobalert` (sponsored) ([parser](https://github.com/andrew-yuhochi/job-digester-starter/blob/main/src/parse_indeed.py)). Senders observed: `donotreply@jobalert.indeed.com`, `alert@jobalert.indeed.com`, `alerts@indeed.com` **(unverified as official)**. Indeed's ToS also says it may send recommended jobs automatically ([ToS](https://www.indeed.com/legal)). |
| **Glassdoor** | Create from a job search or profile. Notification settings > Jobs ([help](https://help.glassdoor.com/s/article/Job-Alerts-on-Glassdoor?language=en_US) — 403 to my fetch, **unverified**). | Daily or weekly; up to 10 alerts per day **(unverified)**. | Title, company, rating, location, estimated pay **(unverified)**. |
| **ZipRecruiter** | Job Alerts tab or Notification Settings ([support](https://support.ziprecruiter.com/candidate/s/topic/0TO0f000000saw2GAA/managing-job-alerts-email-or-text)) **(unverified — JS-rendered support site)**. | Daily job-alert emails, plus instant "match" notifications **(unverified)**. | Title, company, location, pay **(unverified)**. Tracking paths such as `/ekm/`, `/ek/`, `/eclk/` are disallowed in robots.txt ([robots](https://www.ziprecruiter.com/robots.txt)). |
| **Dice** | Must be logged in. Search, apply filters, click **Set Job Alert**. There is also a profile-based "Recommended Jobs Alert". Manage at Dashboard > Alerts ([Dice help](https://www.dice.com/support/candidate-help/finding-a-job/job-alerts-and-setting-them-up.html), updated Oct 28, 2025). | **Daily or weekly** ([help](https://www.dice.com/support/candidate-help/finding-a-job/job-alerts-and-setting-them-up.html)). | **(unverified)** |
| **Built In** | Job preferences or "Job Match" setup, with optional email alerts ([Built In article](https://builtin.com/articles/finding-job-built-in-match-mode), May 6, 2025). | **Daily or weekly** ([same](https://builtin.com/articles/finding-job-built-in-match-mode)). | **(unverified)** |
| **Wellfound** | Save a search (pencil icon), then toggle "Get Job alerts" ([help](https://help.wellfound.com/article/782-saved-searches), updated Feb 23, 2023). | **Daily or weekly** ([same](https://help.wellfound.com/article/782-saved-searches)). | **(unverified)** |
| **Google Jobs** | Google's help page says personalization may let you "sign up for alerts" but gives no steps ([help](https://support.google.com/websearch/answer/7498276)). | **(unverified)** | **(unverified)** |

**Practical note.** Most boards only offer daily or weekly digests. A scheduled run (e.g. hourly) against the mailbox is plenty, and push notifications are optional.

### 2.2 Reading the emails from Gmail

**Gmail filter + label (do this first).**
- Create one filter whose criteria are the alert senders, e.g. `from:(jobalerts-noreply@linkedin.com OR jobalert.indeed.com OR …)`, and whose action applies a label such as `job-alerts` ([Create rules to filter your emails](https://support.google.com/mail/answer/6579); operators such as `from:`, `OR`, `{}`, `label:`, `newer_than:` and `after:` are in [search operators](https://support.google.com/mail/answer/7190)).
- Confirm each board's real sender from the user's own message headers rather than trusting the open-source lists above.
- Optionally use "Skip the Inbox". The UI action names were not in the page text I fetched **(unverified wording)**.
- The tool then queries `label:job-alerts`, or passes the label's ID in `labelIds`, which isolates it from the rest of the mailbox.

**Gmail API.**
- **List:**
  - `users.messages.list` takes `q`, which "Supports the same query format as the Gmail search box", and `labelIds`.
  - `maxResults` defaults to 100, with a maximum of 500. Paginate with `pageToken`.
  - Example: `q = "label:job-alerts newer_than:3d"` ([reference](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)).
- **Full sync, then incremental sync:**
  - Full sync: call `messages.list`, then batch `messages.get` (`format=full` or `raw`), and store the newest `historyId`.
  - Incremental sync: call `history.list` with `startHistoryId`. If that ID is too old the API returns **HTTP 404**; fall back to a full sync.
  - "History records are typically available for at least one week" and can be shorter ([sync guide](https://developers.google.com/workspace/gmail/api/guides/sync)).
  - For a scheduled job, poll `history.list` on each run (filtered by your label) and keep `historyId` and processed message IDs in Postgres.
- **Push (optional):**
  1. Create a Cloud Pub/Sub topic and grant publish rights to `gmail-api-push@system.gserviceaccount.com`.
  2. Call `users.watch` with `topicName`, `labelIds` and `labelFilterBehavior: INCLUDE`.
  3. Each notification carries `emailAddress` and `historyId`; call `history.list` from there.
  - "You must call the watch method at least once every 7 days" (Google recommends daily).
  - Notifications are capped at one per second per user.
  - Google says to fall back to periodic `history.list` polling, and recommends the poll-based guide for user-owned devices ([push guide](https://developers.google.com/workspace/gmail/api/guides/push)).
  - **Verdict:** unnecessary for daily or weekly digests; polling is simpler.
- **Scopes** ([Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)):
  - `gmail.readonly` is **restricted** and is the narrowest scope that returns message bodies.
  - `gmail.metadata` is also restricted, returns headers and labels but no body, and `q` "cannot be used" with it ([list reference](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list)).
  - `gmail.labels` is non-sensitive but covers labels only.
  - `gmail.modify` (e.g. to remove the label after processing) is broader. Prefer keeping state in Postgres and staying read-only.
  - Google's guidance is to "choose the most narrowly focused scope possible". For restricted-scope data stored on servers by verified public apps, you "must go through a security assessment".
- **OAuth publishing status and refresh tokens:**
  - **Testing status: confirmed 7-day expiry.** An External-type project in "Testing" "is issued a refresh token expiring in 7 days", unless it requests only name, email and profile scopes ([OAuth 2.0 — refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)). Test-user authorizations "will expire seven days from the time of consent", and Testing allows up to 100 test users ([Manage App Audience](https://support.google.com/cloud/answer/15549945)).
  - **Personal mode (recommended).** This user type limits authorization to "the single Google Account that created the application". Google says Personal mode apps "do not require OAuth app verification" and are "not subject to the OAuth user cap or 7-day test user token expiration". Caveats:
    - The choice is **one-way**: the project can't later become External or Internal, and existing apps can't switch to Personal.
    - In a Workspace organization, admins may still need to allow restricted-scope authorization ([Manage App Audience](https://support.google.com/cloud/answer/15549945), [When is verification not needed](https://support.google.com/cloud/answer/13464323)).
    - Whether Personal mode is offered for every consumer `@gmail.com` project is **(unverified)**; the page doesn't list eligibility.
  - **Alternative: External, "In production", unverified, under 100 users.** It works with the unverified-app warning and a 100-user cap ([When is verification not needed](https://support.google.com/cloud/answer/13464323)). The 7-day rule is documented only for Testing.
  - **Other ways a refresh token dies:**
    - unused for 6 months;
    - the user changes their password and the token has Gmail scopes;
    - the 100-tokens-per-client-per-account limit is hit (the oldest is invalidated);
    - the user revokes access ([OAuth 2.0](https://developers.google.com/identity/protocols/oauth2#expiration)).
  - Build a re-auth path and alert on `invalid_grant`.
- **IMAP + app password (simpler, but broader access):**
  - IMAP is "always turned on" for personal Google Accounts starting January 2025 ([Add Gmail to another client](https://support.google.com/mail/answer/7126229)).
  - Password-only ("less secure app") access ended March 14, 2025: IMAP and SMTP "will no longer work with legacy passwords (basic authentication)", with app passwords named as the exception ([Workspace transition article](https://knowledge.workspace.google.com/admin/sync/transition-from-less-secure-apps-to-oauth)).
  - App passwords require 2-Step Verification. They aren't available with security-key-only 2SV, Advanced Protection, or many work/school accounts. Google says they "aren't recommended and are unnecessary in most cases", and they are revoked when the account password changes ([App passwords](https://support.google.com/accounts/answer/185833)).
  - IMAP over OAuth needs the **full** `https://mail.google.com/` scope ([XOAUTH2](https://developers.google.com/workspace/gmail/imap/xoauth2-protocol)). An app password likewise grants whole-mailbox access with no scoping.
  - Gmail's IMAP `X-GM-RAW` extension accepts Gmail search syntax, e.g. `UID SEARCH X-GM-RAW "label:job-alerts"` ([IMAP extensions](https://developers.google.com/workspace/gmail/imap/imap-extensions)).
  - Host and port are `imap.gmail.com:993` (TLS) **(unverified — not in the pages fetched)**.
  - **AppSec view:** if you choose IMAP, contain the blast radius. Create a **dedicated Gmail account**, forward only the alert senders to it with a filter, and give the tool that account's app password. This is the pattern [matias-mn/job-radar](https://github.com/matias-mn/job-radar) documents. Otherwise, prefer the Gmail API with `gmail.readonly` in Personal mode.

### 2.3 Parsing approach and link resolution

- **Trust gate.**
  - Before parsing, require `Authentication-Results` (stamped by Gmail) to show `dmarc=pass` for the board's domain. Skip anything else, so spoofed "job alerts" never enter the DB.
  - [rubicon/career-ops-plugin-job-alerts](https://github.com/rubicon/career-ops-plugin-job-alerts) implements a fail-closed DMARC gate that trusts only the receiving boundary's header (RFC 7601).
  - Treat email HTML as untrusted input: parse it with an HTML parser, never render it raw in your UI, and don't load remote images (tracking pixels).
- **LinkedIn.**
  - Card links look like `https://www.linkedin.com/comm/jobs/view/<numeric id>/?trackingId=…&refId=…`.
  - Extract the ID with `linkedin\.com/(?:comm/)?jobs/view/(\d+)`.
  - The canonical URL is `https://www.linkedin.com/jobs/view/<id>`. **No HTTP request is needed**: the ID is in the link.
  - Title is the anchor text; company and location are in the next row, split on " · " (DOM as of May 2026, per [job-digester parse_linkedin.py](https://github.com/andrew-yuhochi/job-digester-starter/blob/main/src/parse_linkedin.py); [Schlaflied plugin](https://github.com/Schlaflied/career-ops-plugin-linkedin-alerts) normalizes the same way).
  - Use the job ID as the dedup key: `(source='linkedin', external_id=<id>)`.
- **Indeed.**
  - Organic links `…/rc/clk?jk=<key>` and `…/viewjob?jk=<key>` carry the job key in the query string. Extract it with no HTTP request; the canonical form is `https://www.indeed.com/viewjob?jk=<key>`.
  - Sponsored links `…/pagead/clk…` carry no `jk`. Resolving them means following the redirect, which robots.txt disallows (`/pagead/`) and which one project measured failing ~70% of the time ([parse_indeed.py](https://github.com/andrew-yuhochi/job-digester-starter/blob/main/src/parse_indeed.py)).
  - Another project reports the tracking hop is bot-blocked and the token expires within days ([rubicon README](https://github.com/rubicon/career-ops-plugin-job-alerts)).
  - **Keep the raw link for the human; don't resolve it.**
- **Glassdoor, ZipRecruiter, Dice, Built In, Wellfound.** Link formats are **(unverified)**. Store the raw link, extract any obvious ID only from the URL string, and rely on title + company + location for dedup and ATS matching.
- **Normalize.** Strip tracking parameters (`trackingId`, `refId`, `utm_*`, etc.) before storage. Keep the original only if needed for the human click-through.

### 2.4 Is following the alert link to fetch the full description "scraping"?

- **Yes, if a program does it.**
  - A script that follows the tracking redirect or GETs the public job page is automated access to the board's site. The §A analysis applies: off-limits for all eight boards.
  - The specific paths are disallowed: LinkedIn `/comm/` and `*`; Indeed `/rc/`, `/pagead/`, `/viewjob`; ZipRecruiter deny-by-default; Glassdoor `/partner/`, `/track`.
  - Logged-out access to a public job page is the hiQ/Bright Data fact pattern: low CFAA risk, but contrary to the terms.
- **No, if the human clicks it.** A person clicking the link in their browser is ordinary use. The UI should show "Open on LinkedIn/Indeed" buttons with the stored link.
- **Compliant way to get the full description:** the employer's ATS public API (§B(d)). Otherwise, show the email's snippet and let the human read the rest on the site.

### 2.5 Open-source projects that already parse alert emails

| Repo | Lang | License | Last push | What it does |
|---|---|---|---|---|
| [rubicon/career-ops-plugin-job-alerts](https://github.com/rubicon/career-ops-plugin-job-alerts) | JS | MIT | 2026-12-14 | Multi-board alert ingest from Gmail or Microsoft 365. DMARC fail-closed gate. LLM or regex extraction. Resolves to Greenhouse, Lever or Ashby via public APIs, then optionally a Tavily search. Never fabricates a URL. |
| [andrew-yuhochi/job-digester-starter](https://github.com/andrew-yuhochi/job-digester-starter) | Python | MIT | 2026-08-16 | Gmail API ingest of LinkedIn and Indeed alerts. DOM parsers. Extracts the Indeed `jk` from URLs; skips `pagead`. SQLite store. |
| [Schlaflied/career-ops-plugin-linkedin-alerts](https://github.com/Schlaflied/career-ops-plugin-linkedin-alerts) | JS | MIT | 2026-07-01 | Gmail API (`gmail.readonly`, raw REST). Parses LinkedIn subjects and links, normalizes to `/jobs/view/{id}`. |
| [matias-mn/job-radar](https://github.com/matias-mn/job-radar) | Python | MIT | 2026-11-24 | Security-role focused, close to this user's target. Polls ~130 company boards (Greenhouse, Lever, Ashby, Workday) plus LinkedIn and Indeed alerts over IMAP via a dedicated forwarded mailbox. **Caution:** it falls back to fetching LinkedIn's public job page, which conflicts with §A. |
| [ashley-sarahsep/job-alert-scorer](https://github.com/ashley-sarahsep/job-alert-scorer) | Python | MIT | 2026-06-24 | Reads alert emails and AI-scores them. |
| [sanssonu/jobpilot](https://github.com/sanssonu/jobpilot) | Python | none | 2026-12-14 | Parses alert emails and syncs public Greenhouse, Lever and Ashby boards into **PostgreSQL**. Human approval step. |
| [chloedaunjeong/linkedin-notion-job-tracker](https://github.com/chloedaunjeong/linkedin-notion-job-tracker) | Apps Script | none | 2026-06-13 | Gmail → Notion for LinkedIn alerts (runs inside Google Apps Script, so no OAuth client to manage). |
| [ztancankiri/linkedin-job-alert-crawler](https://github.com/ztancankiri/linkedin-job-alert-crawler) | TS | GPL-3.0 | 2023-07-04 | Extracts unique LinkedIn alert jobs from Gmail (stale). |
| [iskandarreza/job-post-email-data](https://github.com/iskandarreza/job-post-email-data) | JS | GPL-3.0 | 2023-03-10 | LinkedIn alert links from Gmail → Sheets (stale). |
| [imransaleh/linkedin-job-alert-parser](https://github.com/imransaleh/linkedin-job-alert-parser) | Python | none | 2017 | Historical only. |

Metadata is from the GitHub API on 2026-12-17. Licenses matter if you copy code: GPL-3.0 code would infect an MIT or proprietary codebase, and "none" means all rights reserved.

### 2.6 Suggested design for this tool

1. **Gmail setup.** Create a filter on the alert senders that applies the label `job-alerts`. Create alerts on LinkedIn, Indeed, Dice, Built In and Wellfound (and Glassdoor and ZipRecruiter if desired) for "Senior Software Engineer" and "Application Security Engineer", US, daily.
2. **Auth.** Use a Google Cloud project in **Personal mode** with scope `gmail.readonly`. Keep the refresh token in a secrets store. Handle `invalid_grant` by alerting the user to re-consent.
3. **Scheduler (e.g. hourly).**
   - First run: `history.list` from the stored `historyId`; on 404, run `messages.list q="label:job-alerts newer_than:14d"`.
   - Then `messages.get` (`format=full`) → DMARC gate → per-board parser → normalize → upsert into Postgres keyed by `(source, external_id)`, falling back to a hash of `(company, title, location)`.
4. **Enrichment.** For each new job, try `company → ATS slug` (curated table or slug probes) against the Greenhouse, Lever and Ashby public APIs under the §C policy. Attach the description if title and company match confidently; otherwise mark `needs_description`.
5. **UI.** Show the stored board link as a human-click button. Never auto-follow links.
6. **No board scraping, no extensions that copy LinkedIn content, no JobSpy dependency.**

---

## Unverified items (summary)

- **Glassdoor and ZipRecruiter ToS wording:** pages blocked by Cloudflare. Classification rests on robots.txt plus the challenge itself.
- **Glassdoor and ZipRecruiter alert help details**, plus Google Jobs alert mechanics.
- **Exact sender addresses and email layouts** for every board (seen in open-source code only), and LinkedIn alert salary display.
- **Later events in the newer cases:** Meta dropping its remaining claims after *Bright Data*; X v. Bright Data settlement; ProAPIs consent-judgment terms; Proxycurl resolution; Google v. SerpApi dismissal details; Reddit v. SerpApi rulings; Ryanair appeal status.
- **Gmail Personal-mode availability** for consumer `@gmail.com` projects; `imap.gmail.com:993`.
- **Internals of jobspy-js and jobspy-node**; LinkedIn HTTP 999 behaviour.
