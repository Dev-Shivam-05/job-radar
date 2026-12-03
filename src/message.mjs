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
  return `Posted ${istLabel(job.postedMs)} (${ago(job.postedMs, nowMs)})`;
}

export function radarMessage(job, nowMs) {
  const meta = [shortPlace(job.location), postedText(job, nowMs), job.employment ? oneLine(job.employment) : null, job.pay].filter(Boolean);
  const lines = [`[${oneLine(job.company)} · ${LABEL[job.ats] ?? job.ats}] ${oneLine(job.title)}`, meta.join(' · ')];
  const match = matchLine(job);
  if (match) lines.push(match);
  if (job.more?.length) lines.push(`Same title also open in: ${shortPlace(job.more.join(' · '))}`);
  if (job.hourly) lines.push('💰 Hourly / contract');
  if (job.url) lines.push(job.url);
  if (VIA[job.ats]) lines.push(VIA[job.ats]);
  lines.push(`Application kit: /apply_${codeOf(job)}`);
  return lines.join('\n').slice(0, 4096);
}
