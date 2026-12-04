// Radar v2: a rules-only profile score (no AI in the send path, spec W6). It answers "would he open this?" for one
// candidate: AI / full-stack / backend developer, Node.js · React · TypeScript · Python · LLM apps · automation, 0–1
// years of experience, India or remote. Decided in the engine repo's docs/debate/2026-12-03-job-radar-improve/.
//
// Title words count most; the description adds a little (capped), so a long post full of buzzwords cannot outrank a
// clear title. A title from a domain he does not work in (firmware, SAP, sales…) is dropped outright, whatever else
// it says, because those were a third of the alerts in November and none of them was a fit.

// `_` and `/` hide words from \b ("IN_RBAI_Senior Engineer" passed the old rule), so titles are matched on a copy
// with them turned into spaces.
export const normTitle = (t) => String(t ?? '').replace(/[_/|]+/g, ' ').replace(/\s+/g, ' ').trim();

// Hard drops by title. Each line is a family of roles seen in the November alerts that he would not apply to.
const OFF_DOMAIN = new RegExp(`\\b(${[
  'firmware', 'embedded', 'hardware', 'hw', 'asic', 'fpga', 'vlsi', 'rtl', 'analog', 'pcb', 'silicon', 'rf', 'soc',
  'power electronics', 'power architecture', 'mechanical', 'plc', 'autosar', 'adas', 'ecu', 'bms', 'emc', 'eaxle', 'thermal',
  'sap', 'abap', 's 4 ?hana', 'mainframe', 'cobol', 'courseware', 'pre-?sales', 'technical support', 'support engineer',
  'supt', 'customer support', 'field service', 'procurement', 'maintenance', 'cost engineer(ing)?', 'clearance',
  'cleared', 'verification engineer', 'validation engineer', 'network(ing)? engineer', 'routing', 'switching',
  'manufacturing', 'quality engineer', 'qms', 'hygienist', 'evaluator', 'phd', 'bilingual', 'escalation engineer',
  'resident engineer', 'operations specialist', 'compliance', 'ph ?d', 'product management',
].join('|')})\\b`, 'i');

// Levels above 0–1 years. "Senior" etc. were already dropped; v2 adds level numbers and deputy roles.
export const SENIOR = /\b(senior|sr|staff|principal|prinicpal|lead|head|director|manager|architect|vp|vice president|chief|deputy)\b/i;
const HIGH_LEVEL = /\b(?:sde|engineer|developer|swe)\s*-?\s*(?:iii|iv|v|[3-9])\b|\bsde\s*-?\s*[3-9]\b|\b(?:iii|iv)\b/i;
const MID_LEVEL = /\b(?:sde|engineer|developer|swe)\s*-?\s*(?:ii|2)\b|\bintermediate\b|\bmid[- ]level\b/i;

// Positive title groups: one hit per group, so "AI/ML LLM Engineer" counts AI once.
const TITLE_GROUPS = [
  ['AI', 3, /\b(ai|ml|llm|llms|genai|gen ai|generative|agentic|agents?|rag|machine learning|nlp|ai-native|prompt)\b/i],
  ['Full stack', 3, /\bfull[- ]?stack\b/i],
  ['Node.js', 3, /\bnode(\.?js)?\b/i],
  // The 4th entry names the match: a "ZOHO UI/UX Developer" must not be told it matched React.
  ['React', 2, /\b(react|next\.?js|frontend|front[- ]end|ui)\b/i, (t) => (/\b(react|next\.?js)\b/i.test(t) ? 'React' : 'Frontend')],
  ['TypeScript', 2, /\b(typescript|javascript|js|mern)\b/i],
  ['Python', 2, /\b(python|fastapi|django|flask)\b/i],
  ['Backend', 2, /\b(back[- ]?end|api|apis|platform|integrations?)\b/i],
  ['Automation', 2, /\b(automation|workflow|n8n|zapier)\b/i],
  ['Builder', 2, /\b(forward deployed|solutions? engineer|product engineer|founding|builder|implementation)\b/i],
  ['Entry level', 2, /\b(intern|internship|graduate|new grad|fresher|trainee|associate|junior|jr|entry[- ]level|apprentice|l1)\b|\b(?:sde|engineer|developer)\s*-?\s*(?:i|1)\b/i],
  ['Mobile', 1, /\b(react native|expo|mobile)\b/i],
  ['Software', 1, /\b(software|web|developer|sde|swe)\b/i],
];

// Off-profile but not out of the question: platform-specific or a different specialism.
const SOFT_OFF = /\b(qa|test|tester|testing|sdet|security|devsecops|appsec|salesforce|servicenow|dba|database administrator|sre|site reliability|\.net|c\+\+|c#|java|android|ios|kotlin|swift|ruby|rails|php|laravel|wordpress|zoho|game|unity|unreal|data engineer|big data|spark|etl|cloud operations|network|storage|linux kernel|golang|analyst)\b/i;

// Description terms: +1 each, at most +4. These are the skills on his CV.
const TEXT_TERMS = [
  ['Node.js', /\bnode(\.js|js)?\b/i], ['React', /\breact(\.js)?\b/i], ['Next.js', /\bnext\.?js\b/i],
  ['TypeScript', /\btypescript\b/i], ['Python', /\bpython\b/i], ['FastAPI', /\bfastapi\b/i],
  ['MongoDB', /\bmongo(db)?\b/i], ['PostgreSQL', /\bpostgres(ql)?\b/i], ['LLM', /\b(llms?|large language models?)\b/i],
  ['OpenAI', /\b(openai|gpt-?\d|chatgpt)\b/i], ['Claude', /\b(claude|anthropic)\b/i], ['Gemini', /\bgemini\b/i],
  ['LangChain', /\b(langchain|langgraph|llamaindex)\b/i], ['RAG', /\b(rag|retrieval[- ]augmented|vector (db|database|search))\b/i],
  ['AI agents', /\b(ai agents?|agentic|tool calling|function calling)\b/i], ['n8n', /\bn8n\b/i], ['Zapier', /\bzapier\b/i],
];
export const TEXT_CAP = 4;

// "3+ years", "3-5 years of experience", "minimum 4 years": the smallest number of years the post asks for, read only
// next to the word experience so "founded 10 years ago" does not count. null = not stated. The smallest number keeps
// the 4+ drop safe: "5 years overall, 1 year of Python" reads 1 and is not dropped (an unclear post is sent).
// v2 review round 2: a number in a sentence that says preferred / nice to have / a plus is not a requirement.
const NOT_REQUIRED = /\b(preferred|preferably|nice[- ]to[- ]have|a plus|bonus|ideally|desirable|good to have)\b/i;
export function yearsAsked(text) {
  let min = null;
  const all = String(text ?? '');
  const re = /(?:(\d{1,2})\s*\+?\s*(?:[-–to]+\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?)\b[^.\n]{0,40}?\bexperience|\bexperience\b[^.\n]{0,30}?\b(?:of\s+)?(?:at least|minimum(?: of)?|min\.?)?\s*(\d{1,2})\s*\+?\s*(?:[-–to]+\s*\d{1,2}\s*)?\+?\s*(?:years?|yrs?)\b|\b(?:at least|minimum(?: of)?)\s*(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b)/gi;
  for (const m of all.matchAll(re)) {
    const from = Math.max(all.lastIndexOf('.', m.index), all.lastIndexOf('\n', m.index)) + 1;
    const ends = [all.indexOf('.', m.index + m[0].length), all.indexOf('\n', m.index + m[0].length)].filter((x) => x >= 0);
    if (NOT_REQUIRED.test(all.slice(from, ends.length ? Math.min(...ends) : all.length))) continue;
    const n = Number(m[1] ?? m[2] ?? m[3]);
    if (n >= 0 && n <= 20) min = min == null ? n : Math.min(min, n);
  }
  return min;
}

export const MAX_YEARS = 3; // a post asking for 4+ years is not for a 0–1-year developer
export const MIN_SCORE = 3; // calibrated on the 530 alerts of 3 Nov – 3 Dec 2026 (RESULT.md)

// The drops a title alone decides, before any description is read: 'seniority' | 'level' | 'domain' | null.
export function titleDrop(job) {
  const title = normTitle(job.title);
  if (SENIOR.test(title)) return 'seniority';
  if (HIGH_LEVEL.test(title)) return 'level';
  if (OFF_DOMAIN.test(title)) return 'domain';
  return null;
}

// { drop: reason | null, score, why: [matched skills], years }
export function profileScore(job) {
  const title = normTitle(job.title);
  const early = titleDrop(job);
  if (early) return { drop: early, score: 0, why: [], years: null };
  const years = yearsAsked(job.text);
  if (years != null && years > MAX_YEARS) return { drop: 'experience', score: 0, why: [], years };

  let score = 0;
  const why = [];
  for (const [name, w, re, label] of TITLE_GROUPS) {
    if (re.test(title)) {
      score += w;
      if (name !== 'Software') why.push(label ? label(title) : name);
    }
  }
  let extra = 0;
  for (const [name, re] of TEXT_TERMS) {
    if (extra >= TEXT_CAP) break;
    if (re.test(job.text ?? '') && !why.includes(name)) {
      extra++;
      why.push(name);
    }
  }
  score += extra;
  // A post that asks for 0 or 1 year is an entry-level role even when its title does not say so.
  if (years != null && years <= 1 && !why.includes('Entry level')) {
    score += 2;
    why.push('Entry level');
  }
  if (SOFT_OFF.test(title)) score -= 2;
  if (MID_LEVEL.test(title)) score -= 1;
  if (years != null && years >= 2) score -= 1;
  return { drop: score < MIN_SCORE ? 'low-score' : null, score, why, years };
}
