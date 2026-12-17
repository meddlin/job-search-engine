# Gmail job-alert ingestion: setup

The job-search engine can read the job-alert emails that LinkedIn, Indeed, Dice, Built In, Wellfound
and other boards send you, and turn them into postings in the review inbox. It never visits those
boards: it reads only your own mail, with **read-only** access, from a script that runs on your
machine.

## What runs where

- `npm run jobs:ingest -- --source gmail` (or the scheduled worker) talks to two Google endpoints:
  `oauth2.googleapis.com` to refresh its token, and `gmail.googleapis.com` to list and read messages.
- Messages are selected with a Gmail search on the job-board sender domains (see
  `lib/jobs/email/senders.ts`). For each one, the script first fetches only the headers (From,
  Subject, Date, Authentication-Results). It fetches the full message only when the headers say it is
  a job alert.
- Parsing is deterministic code. When an alert email defeats the parser, the script can ask your
  **local** Ollama server (`OLLAMA_BASE_URL`, default `http://localhost:11434`) to extract the jobs.
  Every answer is checked against the email: the title must appear in the text and the link must be
  one of the email's own links. Set `OLLAMA_ENABLED=0` to turn this off.
- Nothing is sent anywhere else. Email bodies are never stored in the database. One audit row per
  message is kept in `ingested_emails`: the sender, the received date, the status, and the subject
  only for job alerts.
- **Spoofing protection.** A message is parsed only if Gmail's own `Authentication-Results` header
  shows `dmarc=pass` for the board's domain. Anything else is recorded as `rejected_auth`.
- **Links are never followed.** LinkedIn and Indeed job IDs are read from the link text. The links are
  stored for you to click.

## 1. Create a Google Cloud project and enable the Gmail API

1. Go to <https://console.cloud.google.com/> and create a project, e.g. `job-search-engine`.
2. Open **APIs & Services → Library**, search for **Gmail API**, and click **Enable**.

## 2. Configure the OAuth consent screen

1. Open **Google Auth Platform** (formerly **APIs & Services → OAuth consent screen**) and click
   **Get started**.
2. Fill in the app name (e.g. "Job search engine (personal)") and your email.
3. Choose the audience:
   - If Google offers **Personal**, pick it. It is limited to your own account and needs no
     verification. This choice is one-way.
   - Otherwise pick **External**.
4. Under **Data access**, add the scope `https://www.googleapis.com/auth/gmail.readonly`.
5. If you chose External, add your own Gmail address under **Audience → Test users**.

Publishing status matters for how long your authorization lasts:

| Status | Effect |
|---|---|
| **Testing** | Google issues refresh tokens that expire after **7 days**. You'd have to re-run `npm run gmail:auth` every week. |
| **In production**, unverified | Avoids the 7-day expiry. Click **Publish app** under Audience. For a personal app used only by you this is fine: Google shows an "unverified app" warning on the consent screen, which you click through ("Advanced → Go to …"). Verification is only required for apps used by other people. |
| **Personal** | Needs no verification and has no 7-day expiry. |

## 3. Create a Desktop OAuth client

1. Open **Clients → Create client** and choose application type **Desktop app**.
2. Name it, create it, and **download the JSON**.
3. Save it as `.secrets/gmail-oauth-client.json` in this repository. The `.secrets/` directory is
   gitignored. Or put it anywhere and set `GMAIL_OAUTH_CLIENT_FILE` in `.env`.

```bash
mkdir -p .secrets && chmod 700 .secrets
mv ~/Downloads/client_secret_*.json .secrets/gmail-oauth-client.json
chmod 600 .secrets/gmail-oauth-client.json
```

A Desktop client's "secret" is not really secret (Google says so for installed apps). Security
comes from PKCE, the loopback redirect, and your consent. Keep the file private anyway.

## 4. Authorize

```bash
npm run gmail:auth
```

What happens:
1. The script opens Google's consent page in your browser (or prints the URL).
2. It listens on `127.0.0.1` on a random port for the redirect.
3. It verifies the `state` value and exchanges the code using PKCE.
4. It saves the refresh token to `.secrets/gmail-token.json` with permissions `0600`.
5. It runs one test query and prints only how many message IDs came back.

Other commands:

```bash
npm run gmail:auth -- --check    # refresh the token and confirm access
```

```bash
npm run gmail:auth -- --revoke   # revoke at Google and delete the local token
```

You can also remove access at <https://myaccount.google.com/permissions>.

If a run fails with "Gmail authorization expired or was revoked", run `npm run gmail:auth` again.
That happens after 7 days in Testing status, after a password change, or after 6 months unused.

## 5. Set up job alerts on the boards

Create daily alerts for each search you care about, for example "Senior Software Engineer" and
"Application Security Engineer", United States, remote/hybrid:

- **LinkedIn:** run a job search, then turn on **Job alert** (up to 20 alerts; daily or weekly).
- **Indeed:** sign in, search, and activate the alert at the bottom of the results (daily or weekly).
- **Dice, Built In, Wellfound, Glassdoor, ZipRecruiter, ClearanceJobs:** each has saved-search
  alerts; choose daily.
- **Employers on Workday, iCIMS and similar:** many careers sites let you create a job alert. Those
  emails (e.g. from `*@myworkday.com`) are picked up too.

### Optional: a Gmail label

The default search already finds these senders. If you prefer a label:
1. Create a Gmail filter on the alert senders that applies the label `job-alerts`.
2. Set `GMAIL_QUERY=label:job-alerts` in `.env`. The script always adds `newer_than:<N>d`.

## 6. Run it

Start with a dry run. It reads Gmail and prints the jobs it would ingest, without writing to the
database:

```bash
npm run jobs:ingest -- --source gmail --dry-run
```

Then for real:

```bash
npm run jobs:ingest -- --source gmail
```

The scheduled worker (`npm run jobs:worker`, or `docker compose --profile worker up -d worker`) runs
this hourly once Gmail is configured.

**Lookback.** The first run looks back 14 days; later runs look back 3 days. Messages already
processed are skipped.

**Retrying.** Messages that hit an error are retried on the next run. To re-process a message that
parsed to no jobs (for example after a parser fix), delete its row from `ingested_emails`.

### When an alert parses to zero jobs

Set `GMAIL_SAVE_UNPARSED=1` and re-run. The HTML of each such email is written to
`.secrets/unparsed/<messageId>.html`, gitignored and owner-only, so you can inspect it locally and
improve the parser in `lib/jobs/email/parsers/`.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `GMAIL_OAUTH_CLIENT_FILE` | `.secrets/gmail-oauth-client.json` | Desktop OAuth client JSON |
| `GMAIL_TOKEN_FILE` | `.secrets/gmail-token.json` | Stored refresh token (0600) |
| `GMAIL_QUERY` | sender domains | Replaces the sender part of the Gmail search |
| `GMAIL_SAVE_UNPARSED` | off | `1` saves zero-job alert HTML under `.secrets/unparsed/` |
| `GMAIL_REQUIRE_DMARC` | on | `0` disables the DMARC gate. Only for unusual forwarding setups; not recommended |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Local Ollama for the fallback parser |
| `OLLAMA_MODEL` | `qwen3:8b` | Model for the fallback parser |
| `OLLAMA_ENABLED` | on | `0` never calls Ollama |
