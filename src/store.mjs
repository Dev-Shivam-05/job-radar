// State on the `state` branch (spec "How the pieces talk"):
//   sources.json            { "<source key>": { first_read, last_read, error, error_at, fails, next_try } } — v2 adds
//                           the failures in a row and when a backing-off board is tried next
//   seen/<source key>.json  { "<job key>": last-confirmed ISO }, one file per source so a run rewrites only what changed
//   run.json                { started_at } of the last run, so a GitHub fallback run right after one is skipped
//   pending.json            roles held by quiet hours or a cap, sent later if still ≤ 72 h old
//   days/<IST date>.jsonl   every new role: sent / over_limit / filtered / duplicate (the engine reads this for
//                           /apply_<code> and the nightly status line). v2 adds score, why, years, reason, more.
//   companies-added.json    { companies: [...] } appended by the engine's /company command
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { appendJsonl, readJson, readJsonl, writeJson } from './lib/state.mjs';
import { DAY_MS } from './lib/time.mjs';

const seed = JSON.parse(readFileSync(new URL('../companies.json', import.meta.url), 'utf8'));

export const SEEN_KEEP_DAYS = 180; // career roles stay listed for months (phase-18 R6)

export const companyKey = (c) => `${c.ats}:${c.slug}`;
// Same hash as the engine's phase-18 radar, so /apply_<code> works for both.
export const codeOf = (job) => createHash('sha1').update(`radar:${job.key}`).digest('hex').slice(0, 6);

export function allCompanies() {
  const added = readJson('companies-added.json', { companies: [] }).companies;
  const byKey = new Map([...seed.companies, ...added].map((c) => [companyKey(c), c]));
  return [...byKey.values()];
}

const seenFile = (sourceKey) => `seen/${sourceKey.replace(/[^A-Za-z0-9._-]+/g, '-')}.json`;

export function loadSeen(sourceKey, nowMs) {
  const all = readJson(seenFile(sourceKey), {});
  return Object.fromEntries(Object.entries(all).filter(([, at]) => nowMs - Date.parse(at) <= SEEN_KEEP_DAYS * DAY_MS));
}
export const saveSeen = (sourceKey, seen) => writeJson(seenFile(sourceKey), seen);

export const loadSources = () => readJson('sources.json', {});
export const saveSources = (s) => writeJson('sources.json', s);
export const loadPending = () => readJson('pending.json', {});
export const savePending = (p) => writeJson('pending.json', p);
export const loadRun = () => readJson('run.json', {});
export const saveRun = (r) => writeJson('run.json', r);

// Company + title, letters and digits only: the same role read from a board and from Himalayas has two keys.
export const roleKey = (job) => `${job.company ?? ''}|${job.title ?? ''}`.toLowerCase().replace(/[^a-z0-9|]+/g, '');

export function appendDay(date, job, status, nowMs, reason = null) {
  const row = {
    at: new Date(nowMs).toISOString(), key: job.key, company: job.company, ats: job.ats, title: job.title,
    location: job.location, url: job.url, posted_at: job.postedMs ? new Date(job.postedMs).toISOString() : null,
    hourly: Boolean(job.hourly), status, sent: status === 'sent',
  };
  // Workday/Workable give a day, not a time: posted_at is then an estimate, and age_days is what the board said.
  if (job.dayOnly) Object.assign(row, { posted_day_only: true, age_days: job.ageDays ?? null });
  // v2: the profile score and why, so the rules can be re-tuned from real days (docs/radar/HOW-IT-WORKS.md).
  if (job.score != null) Object.assign(row, { score: job.score, why: job.why ?? [], years: job.years ?? null });
  if (reason) row.reason = reason;
  if (job.more?.length) row.more = job.more;
  if (row.sent) Object.assign(row, { code: codeOf(job), text: String(job.text ?? '').slice(0, 4000) });
  appendJsonl(`days/${date}.jsonl`, row);
}

export const sentOn = (date) => readJsonl(`days/${date}.jsonl`).filter((r) => r.sent).length;

// v2: one role, one message. A company often lists one title several times (one requisition per city) and re-posts
// roles; 240 of the first 1,201 messages were such repeats. A company + title sent in the last 14 days is not sent
// again only with evidence it is the same opening: the same place (a re-post), or the same application link (Himalayas
// gives the company's own board link, so a cross-post has the board's URL). A new city is a new opening and goes out.
export const DEDUPE_DAYS = 14;
const dayBefore = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) - n * DAY_MS).toISOString().slice(0, 10);
const placeKey = (p) => String(p ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const urlKey = (u) => String(u ?? '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
export function addRecent(recent, job) {
  const rk = roleKey(job);
  const places = [job.location, ...(job.more ?? [])].map(placeKey).filter(Boolean);
  recent.set(rk, [...(recent.get(rk) ?? []), { places, url: urlKey(job.url) }]);
}
export function sentRolesSince(date, days = DEDUPE_DAYS) {
  const recent = new Map();
  for (let i = 0; i < days; i++) for (const r of readJsonl(`days/${dayBefore(date, i)}.jsonl`)) if (r.sent) addRecent(recent, r);
  return recent;
}
export function isRepeat(recent, job) {
  const place = placeKey(job.location);
  const url = urlKey(job.url);
  return (recent.get(roleKey(job)) ?? []).some((s) => (place && s.places.includes(place)) || (url && s.url === url));
}

// v2: messages sent today per company, for the per-company cap.
export function sentByCompanyOn(date) {
  const counts = new Map();
  for (const r of readJsonl(`days/${date}.jsonl`)) if (r.sent) counts.set(r.company, (counts.get(r.company) ?? 0) + 1);
  return counts;
}
