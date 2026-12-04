// Rules only, no AI (spec W6). R4 location and R5 role are carried over from the engine's phase 18; v2 adds the
// title-only drops of src/score.mjs (levels III and up, off-profile domains) and reads titles with `_` as a space.
import { HOUR_MS } from './lib/time.mjs';
import { normTitle, SENIOR, titleDrop } from './score.mjs';

export const MAX_AGE_HOURS = 72; // W2

const INDIA = /\b(india|bengaluru|bangalore|mumbai|pune|hyderabad|delhi|gurugram|gurgaon|noida|chennai|kolkata|ahmedabad|surat|vadodara|navsari|jaipur|kochi|chandigarh|indore|coimbatore|thiruvananthapuram|anywhere|worldwide|global|apac|asia)\b/i;
const ROLE = /\b(engineer|engineering|developer|sde|software|full[- ]?stack|back[- ]?end|front[- ]?end|ai|ml|llm|automation|forward deployed|solutions?)\b/i;
// ROLE matches "Engineering Recruiter" and "Software Sales Representative"; these are not developer roles.
const RECRUITING = /\b(recruit(er|ers|ing|ment)?|talent acquisition)\b/i;
const SALES = /\b(sales|marketing)\b/i;
const BUILDER = /\b(engineer|developer)\b/i; // a "Sales Engineer" still builds
// "Remote, IN" / "Bhopal, IN": the country code, upper case only so the word "in" never matches.
const INDIA_CODE = /(?:^|[,·(|]\s*)IN\s*(?:$|[),·|])/;
const WORK_MODE = /^(remote|hybrid|onsite|on-site|in office|fully remote)$/i;

// W8: what the source says about the type, or what the text says about pay.
const HOURLY_TYPE = /\b(contract|contractor|part[- ]?time|temporary|temp|freelance)\b/i;
// "/hr" needs a number before it ("$40/hr"), or a link like example.com/hr/benefits tags a full-time role.
const HOURLY_TEXT = /\b(hourly|per hour|freelance|(?<!not an? )contract role|contract[- ]to[- ]hire|contractual|paid trial|part[- ]time)\b|\d\s*\/\s?(hr|hour)\b/i;

// A role whose only "place" is Remote (PostHog lists "Remote · Remote · Remote") names no country, so it is kept;
// "Remote (US)" or "Remote - United States" names one and is not.
export function locationOk(job) {
  if (job.locationPending) return true; // Workday "2 Locations": decided after the detail call
  const loc = job.location ?? '';
  if (INDIA.test(loc) || INDIA_CODE.test(loc)) return true;
  const places = loc.split(/[·,|/]/).map((p) => p.trim()).filter((p) => p && !WORK_MODE.test(p));
  return places.length === 0 && /\bremote\b/i.test(loc);
}

export function roleOk(job) {
  const title = normTitle(job.title);
  if (RECRUITING.test(title) || (SALES.test(title) && !BUILDER.test(title))) return false;
  return ROLE.test(title) && !SENIOR.test(title);
}

// null = kept, else the rule that dropped it: role | seniority | location | level | domain.
export function dropReason(job) {
  if (!roleOk(job)) return SENIOR.test(normTitle(job.title)) ? 'seniority' : 'role';
  if (!locationOk(job)) return 'location';
  return titleDrop(job);
}

// W2: posted ≤ 72 h ago. A source with no date: only roles that appear after its first read are new.
// A day-only date (Workday, Workable) is judged on the earliest moment it can mean, so no sent role is over 72 h old.
export function isFresh(job, nowMs, firstRead) {
  if (job.postedMs == null) return !firstRead;
  return nowMs - (job.earliestMs ?? job.postedMs) <= MAX_AGE_HOURS * HOUR_MS;
}

export const hourly = (job) => HOURLY_TYPE.test(job.employment ?? '') || HOURLY_TEXT.test(`${job.title}\n${job.text ?? ''}`);
