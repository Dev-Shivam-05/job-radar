# job-radar

Every 20 minutes this repo reads public job-board APIs and sends new developer roles, open to India or
remote worldwide, to one private Telegram chat. It has no website and republishes nothing.

## What it reads
- **Company career boards** in [`companies.json`](companies.json), through each ATS's public, keyless job-board API:
  Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Workable, Recruitee. Every board is read on every run, with
  1 s between requests to the same host. Every request carries the User-Agent `job-radar/2 (+this repo's URL)`;
  Workday is read through `node:https`, because it answers Node's built-in `fetch` with HTTP 429.
- **Himalayas** (full-time, intern, and contract / part-time roles open to India), once a day, because its API data
  refreshes every 24 hours. Credited as "via himalayas.app" with the job link, as its terms ask.
- **Jobicy** (remote dev jobs), at most once an hour, as its terms ask. Credited as "via jobicy.com".

Not read: LinkedIn, Naukri, Indeed, Glassdoor, Wellfound, Upwork, Freelancer.com, RemoteOK, and any HTML page.

## Rules (no AI)
- Title names an engineering or developer role and is not senior, lead, staff, principal, manager, director, deputy
  and the like (`_` counts as a space, so `IN_RBAI_Senior` is senior), and not level III / 3 or higher.
- Title is not from a domain outside the profile: firmware, embedded, hardware, ASIC, SAP, PLC, support, presales and
  the others in [`src/score.mjs`](src/score.mjs).
- Location names India or an Indian city, or anywhere / worldwide / global / APAC / Asia, or just "Remote". A Workday
  "2 Locations" role is read again on the next runs (6 tries) when its places could not be read, then dropped.
- Posted in the last 72 hours. A source without dates: only roles that appear after its first read. Himalayas'
  `pubDate` is the last update, so its messages say "Updated", not "Posted".
- **Profile score ≥ 3** ([`src/score.mjs`](src/score.mjs)): skill words in the title (AI 3, full stack 3, Node.js 3,
  React / TypeScript / Python / backend / automation / builder / entry level 2, mobile and software 1), +1 per CV skill
  in the description (at most +4), −2 for a different specialism (QA, security, Java, data engineering…), −1 for level
  II and for a post asking 2–3 years. A post asking 4+ years is dropped; years in a sentence that says "preferred" or
  "a plus" do not count, and the smallest number stated is used, so an unclear post is sent.
- Best score first, newest second. At most 25 messages per IST day and **3 per company**; 23:00–07:00 IST messages
  wait until 07:00. A role over a cap stays queued (written down once as `over_limit`) and goes out later while it is
  still 72 hours fresh.
- **One role, one message**: a company + title sent in the last 14 days is not sent again when it is the same place
  or the same application link (a cross-post); the same title in a new city goes out. The same title in several cities
  in one run is one message with each city's link (up to 3). Every suppressed role is written down as `duplicate`.
- A board that fails 3 runs in a row waits 20 min, then 40, 80 … (at most 8 h) before the next try; one good read
  resets it (`fails`, `next_try` in `sources.json`).
- A long title or pay text is cut so the link and the `/apply_` command always fit in Telegram's 4,096 characters.
- Each message says why it matched: `Match: AI · Node.js · React · asks 1+ years`.
- `💰 Hourly / contract` when the role is marked contract, contractor, part-time, temporary or freelance, or the text
  mentions hourly pay, freelance, a contract role or a paid trial.

## How it runs
`.github/workflows/radar.yml` is started by a cron-job.org job through `workflow_dispatch` at :00, :20 and :40.
GitHub's own `schedule` at the same minutes is a fallback: it starts late, but it keeps the radar alive if the
cron-job.org job is missing or its token has expired.
It runs only when the repository variable `RADAR` is `on`. Secrets: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.

State is on the `state` branch: `sources.json`, `seen/`, `pending.json`, `days/<date>.jsonl` (what was sent, went
over a cap, or was filtered, with its score and reason) and `companies-added.json` (companies added from Telegram
with `/company <url>`). The engine's nightly status names any board that has failed for over 24 hours.

This repo only **sends** Telegram messages. It never reads the bot's updates: another program reads them, and two
readers lose each other's messages. A test checks this.

## Develop
```
npm test
npm run dry-run    # reads every board for real; sends nothing, commits nothing; writes dry-run/report.txt
```
`npm run dry-run -- --cache <dir>` keeps the board responses, so a rule change can be re-checked against the same jobs.
To see what would be sent right now instead of the whole last 72 hours, pass `--out` a copy of the `state` branch.

Some Workday boards sit behind a bot check that can refuse any automated read. The radar does not try to get past it:
the board backs off and the engine's nightly status names it.
Node 22+, no dependencies.
