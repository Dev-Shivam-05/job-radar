// One Telegram message per role. Plain text, no parse mode: titles come from strangers.
import { codeOf } from './store.mjs';
import { ago, istLabel } from './lib/time.mjs';

const LABEL = {
  greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', smartrecruiters: 'SmartRecruiters', workday: 'Workday',
  workable: 'Workable', recruitee: 'Recruitee', himalayas: 'Himalayas', jobicy: 'Jobicy',
};
const VIA = { himalayas: 'via himalayas.app', jobicy: 'via jobicy.com' }; // both ask to be credited with the link
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

// v2: a location of 110 countries (Mercor on Himalayas) filled the message. Long lists keep the places that matter to
// him (India, an Indian city, remote / worldwide), then the first others, then "+N more".
export const MAX_PLACE_CHARS = 90;
const NEAR = /\b(india|bengaluru|bangalore|mumbai|pune|hyderabad|delhi|gurugram|gurgaon|noida|chennai|kolkata|ahmedabad|surat|remote|anywhere|worldwide|global|apac|asia)\b/i;
export function shortPlace(text) {
  const all = oneLine(text);
  if (all.length <= MAX_PLACE_CHARS) return all;
  const parts = [...new Set(all.split(/\s*[·,;|]\s*/).filter(Boolean))];
  const keep = [...parts.filter((p) => NEAR.test(p)), ...parts.filter((p) => !NEAR.test(p))];
  const out = [];
  for (const p of keep) {
    if ([...out, p].join(', ').length > MAX_PLACE_CHARS - 12) break;
    out.push(p);
  }
  return `${out.join(', ')} +${parts.length - out.length} more`;
}

// v2: why the radar picked it, in one line: the skills it matched and the years the post asks for.
export function matchLine(job) {
  const why = (job.why ?? []).slice(0, 6);
  if (!why.length && job.years == null) return null;
  const years = job.years == null ? null : job.years === 0 ? 'no experience asked' : `asks ${job.years}+ years`;
  return `Match: ${[...why, years].filter(Boolean).join(' · ')}`;
}

// W3: "Posted 29 Sep 09:00 IST (18 min ago)"; day-only sources say "Posted today".
export function postedText(job, nowMs) {
  if (job.postedMs == null) return `Posted: date not stated · first seen ${istLabel(job.firstSeenMs ?? nowMs)}`;
  if (job.dayOnly) {
    const days = job.ageDays ?? Math.floor((nowMs - job.postedMs) / 86400000);
    return days <= 0 ? 'Posted today' : days === 1 ? 'Posted yesterday' : `Posted ${days} days ago`;
  }
  return `${job.updatedOnly ? 'Updated' : 'Posted'} ${istLabel(job.postedMs)} (${ago(job.postedMs, nowMs)})`;
}

// v2: the same title in other cities is one message, but each city keeps its own link (a city name alone does not let
// him apply there). At most 3 links; the rest are named.
export const MAX_MORE_LINKS = 3;
function moreLines(job) {
  const links = (job.moreLinks ?? []).filter((m) => m.url).slice(0, MAX_MORE_LINKS);
  const lines = links.map((m) => `Also in ${shortPlace(m.place) || 'another place'}: ${m.url}`);
  const named = new Set(links.map((m) => m.place));
  const rest = (job.more ?? []).filter((p) => !named.has(p));
  if (rest.length) lines.push(`${links.length ? 'And also' : 'Same title also open'} in: ${shortPlace(rest.join(' · '))}`);
  return lines;
}

// v2: a title or pay text from a stranger can be any length. The link and the /apply command are what he acts on, so
// they are kept whole and the top part is cut instead (Telegram refuses a message over 4,096 characters).
export const MAX_TITLE_CHARS = 200;
const TELEGRAM_MAX = 4096;
const cut = (s, n) => (s.length <= n ? s : n < 2 ? '' : `${s.slice(0, n - 1)}…`);

export function radarMessage(job, nowMs) {
  const meta = [shortPlace(job.location), postedText(job, nowMs), job.employment ? cut(oneLine(job.employment), 60) : null, job.pay ? cut(oneLine(job.pay), 80) : null].filter(Boolean);
  const head = [`[${cut(oneLine(job.company), 80)} · ${LABEL[job.ats] ?? job.ats}] ${cut(oneLine(job.title), MAX_TITLE_CHARS)}`, meta.join(' · ')];
  const match = matchLine(job);
  if (match) head.push(match);
  head.push(...moreLines(job));
  if (job.hourly) head.push('💰 Hourly / contract');
  const tail = [job.url, VIA[job.ats], `Application kit: /apply_${codeOf(job)}`].filter(Boolean).join('\n');
  return `${cut(head.join('\n'), TELEGRAM_MAX - tail.length - 1)}\n${tail}`;
}
