// Radar v2 (engine repo: docs/debate/2026-12-03-job-radar-improve/RESULT.md).
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, it } from 'node:test';

process.env.RADAR_RETRY_SCALE = '0';
process.env.RADAR_COMMIT = '0';

const { requestJson, USER_AGENT } = await import('../src/lib/http.mjs');
const { profileScore, yearsAsked, MIN_SCORE } = await import('../src/score.mjs');
const { dropReason } = await import('../src/filter.mjs');
const { radarMessage, shortPlace } = await import('../src/message.mjs');
const { runRadar, MAX_PER_COMPANY_PER_DAY, BACKOFF_MAX_MS } = await import('../src/run.mjs');
const { appendDay } = await import('../src/store.mjs');
const himalayas = await import('../src/sources/himalayas.mjs');

const H = 3600 * 1000;
const T = Date.parse('2026-12-03T03:30:00Z'); // 09:00 IST

// Real titles from the alerts of 3 Nov – 3 Dec 2026 (docs/radar/HOW-IT-WORKS.md in the engine repo).
describe('profile score', () => {
  const scoreOf = (title, text = '') => profileScore({ title, text });

  // Both passed the dry run of 4 Dec 2026.
  it('another stack (Ruby, Zoho) no longer passes on a thin match', () => {
    assert.equal(scoreOf('Ruby Engineer', 'Build LLM data. At least 1 year of experience.').drop, 'low-score');
    assert.equal(scoreOf('ZOHO UI/UX Developer').drop, 'low-score');
  });

  it('a UI title without React says Frontend, not React', () => {
    assert.deepEqual(scoreOf('UI Engineer Intern').why, ['Frontend', 'Entry level']);
    assert.ok(scoreOf('React Developer').why.includes('React'));
  });

  it('drops off-profile domains that were a third of the alerts', () => {
    for (const t of ['Firmware Developer (C/C++ - Security)', 'VLSI ASIC Logic Design Engineer', 'SDS S/4 HANA ABAP Developer',
      'BMS Hardware Engineer (Analog)', 'Developer : C++/ADAS', 'Technical Support Engineer 2', 'Advisory Solution Consultant - Presales',
      'Cleared Network Operations/ Cloud Engineer, (Clearance Secret Required) OK, AL, UT', 'Technical Courseware Developer']) {
      assert.equal(scoreOf(t).drop, 'domain', t);
    }
  });

  it('"_" no longer hides Senior; level III / 3 / SDE3 and deputy managers are dropped', () => {
    assert.equal(scoreOf('IN_RBAI_Senior Engineer/Line PLC and Controls Specialist').drop, 'seniority');
    assert.equal(scoreOf('Deputy manager_eAxle EMC & HV safety engineer').drop, 'seniority');
    for (const t of ['Software Engineer III', 'Software Engineer 3', 'SDE3 - AI & Application Security', 'SDE-III', 'Java fullstack Engineer - IV (Mumbai)']) {
      assert.equal(scoreOf(t).drop, 'level', t);
    }
    assert.equal(dropReason({ title: 'IN_RBAI_Senior Engineer', location: 'Bengaluru, India' }), 'seniority');
  });

  it('keeps clear fits and says why', () => {
    const a = scoreOf('Full-Stack Engineer (React and Python)');
    assert.equal(a.drop, null);
    assert.deepEqual(a.why.slice(0, 3), ['Full stack', 'React', 'Python']);
    assert.equal(scoreOf('Backend Engineering Intern').drop, null);
    assert.equal(scoreOf('AI Engineer').drop, null);
    assert.equal(scoreOf('Software Engineer (Python/Node.JS,AWS)').drop, null);
  });

  it('a bare title needs the description to match his skills', () => {
    assert.equal(scoreOf('Software Engineer').drop, 'low-score');
    const fit = scoreOf('Software Engineer', 'You will build services in Node.js and TypeScript with PostgreSQL.');
    assert.equal(fit.drop, null);
    assert.ok(fit.score >= MIN_SCORE);
    assert.deepEqual(fit.why, ['Node.js', 'TypeScript', 'PostgreSQL']);
  });

  it('the description adds at most 4, so buzzwords cannot carry an off-profile title', () => {
    const text = 'Node.js React Next.js TypeScript Python FastAPI MongoDB PostgreSQL LLM OpenAI Claude Gemini LangChain RAG n8n Zapier';
    assert.equal(scoreOf('Software Engineer', text).score, 1 + 4);
    assert.equal(scoreOf('QA Engineer', text).score, 0 + 4 - 2);
  });

  it('years: reads "3+ years of experience", ignores "founded 10 years ago"; 4+ drops, 0–1 counts as entry level', () => {
    assert.equal(yearsAsked('We need 3+ years of experience with React.'), 3);
    assert.equal(yearsAsked('Minimum 4 years in backend development'), 4);
    assert.equal(yearsAsked('Experience: 1-3 years'), 1);
    assert.equal(yearsAsked('The company was founded 10 years ago.'), null);
    assert.equal(yearsAsked('4+ years of experience preferred. Strong Python.'), null, 'preferred is not a requirement');
    assert.equal(yearsAsked('Must have 2 years of experience. 5+ years of experience with Kafka is a plus.'), 2);
    assert.equal(yearsAsked('5 years software experience; 1 year Python experience'), 1, 'unclear posts are not dropped');
    assert.equal(scoreOf('AI Engineer', 'At least 5 years of experience building ML systems.').drop, 'experience');
    const entry = scoreOf('Software Engineer', '0-1 years of experience. Python.');
    assert.ok(entry.why.includes('Entry level'));
    assert.equal(entry.drop, null);
  });
});

describe('message', () => {
  it('a location list of 110 countries is cut, India first', () => {
    const many = `Remote · ${['Albania', 'Algeria', 'Angola', 'Argentina', 'Australia', 'Austria', 'Bahrain', 'Bangladesh', 'Belgium', 'Benin', 'India', 'Japan'].join(', ')}`;
    const out = shortPlace(many);
    assert.ok(out.length <= 100, out);
    assert.match(out, /^Remote, India, /);
    assert.match(out, /\+\d+ more$/);
  });

  it('shows why it matched, the years asked and the other cities of the same title', () => {
    const m = radarMessage({ company: 'Acme', ats: 'ashby', title: 'AI Engineer', location: 'Pune, India', postedMs: T - H, url: 'https://a/1', key: 'ashby:acme:1', why: ['AI', 'Python'], years: 2, more: ['Chennai, India'] }, T);
    assert.match(m, /\nMatch: AI · Python · asks 2\+ years\n/);
    assert.match(m, /\nSame title also open in: Chennai, India\n/);
  });

  it('a huge title can never cut the link or the /apply command', () => {
    const m = radarMessage({ company: 'Acme', ats: 'greenhouse', title: 'AI Engineer '.repeat(600), location: 'India', postedMs: T - H, url: 'https://boards.greenhouse.io/acme/jobs/1', key: 'greenhouse:acme:1', pay: '$'.repeat(5000) }, T);
    assert.ok(m.length <= 4096, String(m.length));
    assert.match(m, /\nhttps:\/\/boards\.greenhouse\.io\/acme\/jobs\/1\nApplication kit: \/apply_[0-9a-f]{6}$/);
    assert.ok(m.split('\n')[0].length < 260, 'title capped');
  });
});

describe('run v2', () => {
  let dir;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'radar-v2-'));
    process.env.RADAR_STATE_DIR = dir;
  });
  const env = { RADAR: 'on' };
  const role = (id, extra = {}) => ({ key: `ashby:acme:${id}`, company: 'Acme', ats: 'ashby', title: `AI Engineer (Team ${id})`, location: 'Bengaluru, India', text: '', url: `https://jobs/${id}`, postedMs: T - id * 60000, dayOnly: false, ...extra });
  const run = (jobs, sent, nowMs = T) => runRadar({ env, nowMs, send: async (m) => sent.push(m), sources: [{ key: 's', host: 's', read: async () => jobs }] });
  const rows = (date = '2026-12-03') => readFileSync(join(dir, 'days', `${date}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

  it('best fit goes first, not newest', async () => {
    const sent = [];
    await run([role(1, { company: 'A', title: 'Software Engineer', text: 'Python' }), role(2, { company: 'B', title: 'Full Stack AI Engineer (Node.js, React)' })], sent);
    assert.match(sent[0], /Full Stack AI Engineer/);
  });

  it(`one company gets at most ${MAX_PER_COMPANY_PER_DAY} messages a day; the rest are recorded company_cap`, async () => {
    const sent = [];
    const r = await run(Array.from({ length: 5 }, (_, i) => role(i + 1)), sent);
    assert.equal(r.sent, MAX_PER_COMPANY_PER_DAY);
    assert.equal(rows().filter((x) => x.reason === 'company_cap').length, 5 - MAX_PER_COMPANY_PER_DAY);
  });

  it('a capped role stays queued, is written down once, and goes out the next day while still fresh', async () => {
    const sent = [];
    await run(Array.from({ length: 5 }, (_, i) => role(i + 1)), sent);
    const again = await run([], sent, T + H / 3);
    assert.equal(again.sent, 0);
    assert.equal(again.over_limit, 0, 'no second over_limit row for the same role');
    assert.equal(again.deferred, 2);
    assert.equal(rows().filter((x) => x.status === 'over_limit').length, 2);
    const nextDay = await run([], sent, T + 24 * H);
    assert.equal(nextDay.sent, 2);
    assert.equal(sent.length, 5);
  });

  it('a queued role older than 72 h is dropped, not sent', async () => {
    await run(Array.from({ length: 5 }, (_, i) => role(i + 1)), []);
    const sent = [];
    const later = await run([], sent, T + 80 * H);
    assert.equal(later.expired, 2);
    assert.equal(sent.length, 0);
  });

  it('the same title in two cities is one message that keeps both links', async () => {
    const sent = [];
    const r = await run([role(1, { title: 'AI Engineer' }), role(2, { title: 'AI Engineer', location: 'Pune, India' })], sent);
    assert.equal(r.sent, 1);
    assert.equal(r.duplicate, 1);
    assert.match(sent[0], /\nAlso in Pune, India: https:\/\/jobs\/2\n/);
    assert.match(sent[0], /\nhttps:\/\/jobs\/1\n/);
  });

  it('a cross-post with the same application link in the last 14 days is not sent again', async () => {
    appendDay('2026-11-25', { key: 'himalayas:x', company: 'Acme', ats: 'himalayas', title: 'AI Engineer', location: 'Remote · India', url: 'https://jobs/1?utm=himalayas' }, 'sent', T - 8 * 24 * H);
    const sent = [];
    const r = await run([role(1, { title: 'AI Engineer' })], sent);
    assert.equal(r.sent, 0);
    assert.equal(r.duplicate, 1);
    appendDay('2026-11-10', { key: 'himalayas:y', company: 'Acme', ats: 'himalayas', title: 'ML Engineer', location: 'Remote · India', url: 'https://jobs/2' }, 'sent', T - 23 * 24 * H);
    const later = await run([role(2, { title: 'ML Engineer' })], sent);
    assert.equal(later.sent, 1, 'a repeat older than 14 days goes out again');
  });

  it('another source with the same title but no shared place or link is a different opening', async () => {
    appendDay('2026-11-25', { key: 'himalayas:z', company: 'Acme', ats: 'himalayas', title: 'AI Engineer', location: 'Remote · worldwide', url: 'https://himalayas.app/x' }, 'sent', T - 8 * 24 * H);
    const r = await run([role(1, { title: 'AI Engineer' })], []);
    assert.equal(r.sent, 1);
  });

  it('a "2 Locations" role whose detail fails waits and is tried again, then dropped after the last try', async () => {
    let up = false;
    const wd = { key: 'workday:acme:1', company: 'Acme', ats: 'workday', title: 'AI Engineer', location: '', locationPending: true, text: '', url: 'https://wd/1', postedMs: T - H, dayOnly: false, detail: 'https://wd/detail/1' };
    const get = async () => {
      if (!up) throw new Error('HTTP 429');
      return { body: { jobPostingInfo: { location: 'Pune, India', additionalLocations: ['Chennai, India'], jobDescription: '<p>Python</p>' } } };
    };
    const sent = [];
    const go = (min, jobs) => runRadar({ env, get, nowMs: T + min * 60000, send: async (m) => sent.push(m), sources: [{ key: 's', host: 's', read: async () => jobs }] });
    const first = await go(0, [wd]);
    assert.equal(first.filtered ?? 0, 0, 'not dropped on the first failure');
    up = true;
    const second = await go(20, []);
    assert.equal(second.detail_retry, 1);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /Pune, India/);
  });

  it('from the same board, a re-post in the same city is suppressed but the same title in a new city goes out', async () => {
    appendDay('2026-11-30', role(1, { title: 'AI Engineer', more: ['Pune, India'] }), 'sent', T - 3 * 24 * H);
    const sent = [];
    const r = await run([role(2, { title: 'AI Engineer', location: 'Pune, India' })], sent);
    assert.equal(r.duplicate, 1, 'Pune was named in the earlier message');
    assert.equal(r.sent, 0);
    const r2 = await run([role(3, { title: 'AI Engineer', location: 'Hyderabad, India' })], sent);
    assert.equal(r2.sent, 1, 'a new city from the same board is a new opening');
    assert.match(sent[0], /Hyderabad/);
    const dup = rows().filter((x) => x.status === 'duplicate');
    assert.deepEqual(dup.map((x) => `${x.key}:${x.reason}`), ['ashby:acme:2:repeat_14d'], 'every suppressed role is written down');
  });

  it('a board failing 3 times in a row backs off 20, 40 … min (at most 8 h); one good read resets it', async () => {
    let fail = true;
    const src = [{ key: 'b', host: 'b', read: async () => { if (fail) throw new Error('HTTP 503'); return []; } }];
    const go = (min) => runRadar({ env, nowMs: T + min * 60000, send: async () => {}, sources: src });
    const st = () => JSON.parse(readFileSync(join(dir, 'sources.json'), 'utf8')).b;
    await go(0);
    await go(20);
    assert.equal(st().next_try, null, 'two failures: no wait yet');
    await go(40);
    assert.equal(st().fails, 3);
    assert.equal(Date.parse(st().next_try), T + 60 * 60000);
    const skipped = await go(50);
    assert.equal(skipped.errors.length, 0);
    assert.equal(skipped.backing_off, 1);
    await go(60);
    assert.equal(Date.parse(st().next_try), T + 100 * 60000, 'fourth failure waits 40 min');
    fail = false;
    const ok = await go(100);
    assert.equal(ok.read, 1);
    assert.equal(st().fails, undefined);
    assert.equal(st().next_try, undefined);
    assert.equal(BACKOFF_MAX_MS, 8 * H);
  });

  it('low scores and unchecked "2 Locations" roles are recorded as filtered, not sent', async () => {
    const sent = [];
    const r = await run([role(1, { title: 'Software Engineer' }), role(2, { title: 'AI Engineer', ats: 'workday', locationPending: true, location: '' })], sent);
    assert.equal(r.sent, 0);
    const reasons = rows().map((x) => `${x.status}:${x.reason}`).sort();
    assert.deepEqual(reasons, ['filtered:location-unchecked', 'filtered:low-score']);
  });

  it('a sent row keeps its score and why for later tuning', async () => {
    await run([role(1, { title: 'Full Stack Developer (Node.js)' })], []);
    const [row] = rows();
    assert.equal(row.status, 'sent');
    assert.ok(row.score >= MIN_SCORE);
    assert.deepEqual(row.why.slice(0, 2), ['Full stack', 'Node.js']);
  });
});

describe('sources v2', () => {
  it('Himalayas contract and part-time searches ask for roles open to India', async () => {
    const urls = [];
    await himalayas.readHimalayas({ get: async (_l, url) => (urls.push(url), { body: { jobs: [] } }), pause: async () => {} });
    const contract = urls.filter((u) => /employment_type=(Contractor|Part%20Time)/.test(u));
    assert.equal(contract.length, 3);
    assert.ok(contract.every((u) => u.includes('&country=India')));
    assert.ok(urls.filter((u) => /Full%20Time|Intern/.test(u)).every((u) => !u.includes('country=')));
  });
});

// A local stand-in for Workday: 429 with an HTML page unless the request names itself.
function fakeWorkday() {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ ua: req.headers['user-agent'], method: req.method, body });
      if (!req.headers['user-agent']?.startsWith('job-radar/')) {
        res.writeHead(429, { 'content-type': 'text/html' });
        return res.end('<!DOCTYPE html><html><head><style>body { text-align: center; }</style></head><body><h1>Too Many Requests</h1></body></html>');
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ total: 1, jobPostings: [{ title: 'AI Engineer' }] }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}/wday/cxs/x/S/jobs` })));
}

describe('transport', () => {
  it('the node transport sends the radar User-Agent and the POST body, and parses JSON', async () => {
    const { server, seen, url } = await fakeWorkday();
    try {
      const { body } = await requestJson('workday', url, { method: 'POST', transport: 'node', headers: { 'content-type': 'application/json' }, body: '{"limit":20}' }, { delays: [] });
      assert.equal(body.jobPostings[0].title, 'AI Engineer');
      assert.equal(seen[0].ua, USER_AGENT);
      assert.equal(seen[0].method, 'POST');
      assert.equal(seen[0].body, '{"limit":20}');
    } finally {
      server.close();
    }
  });

  it('an HTML error page is stored as one short line, not markup', async () => {
    const { server, url } = await fakeWorkday();
    try {
      await assert.rejects(
        requestJson('workday', url, { transport: 'node', headers: { 'user-agent': 'curl-like' } }, { delays: [] }),
        (err) => err.status === 429 && /Too Many Requests/.test(err.message) && !/[<{]/.test(err.message),
      );
    } finally {
      server.close();
    }
  });

  it('Workday list and detail reads ask for the node transport', async () => {
    const boards = await import('../src/sources/boards.mjs');
    const calls = [];
    const get = async (label, url, init) => {
      calls.push({ label, transport: init?.transport });
      return { body: label === 'workday' ? { total: 1, jobPostings: [{ title: 'AI Engineer', locationsText: 'Pune, India', postedOn: 'Posted Today', externalPath: '/job/1' }] } : { jobPostingInfo: { jobDescription: 'x' } } };
    };
    const c = { name: 'W', ats: 'workday', slug: 'w', wd: 'wd1', site: 'S' };
    const [j] = await boards.readBoard(c, { get, nowMs: Date.now(), pause: async () => {} });
    await boards.enrich(j, { get });
    assert.deepEqual(calls, [{ label: 'workday', transport: 'node' }, { label: 'workday detail', transport: 'node' }]);
  });
});
