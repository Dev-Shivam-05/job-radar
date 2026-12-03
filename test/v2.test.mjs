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
const { runRadar, MAX_PER_COMPANY_PER_DAY } = await import('../src/run.mjs');
const { appendDay } = await import('../src/store.mjs');
const himalayas = await import('../src/sources/himalayas.mjs');

const H = 3600 * 1000;
const T = Date.parse('2026-12-03T03:30:00Z'); // 09:00 IST

// Real titles from the alerts of 3 Nov – 3 Dec 2026 (docs/radar/HOW-IT-WORKS.md in the engine repo).
describe('profile score', () => {
  const scoreOf = (title, text = '') => profileScore({ title, text });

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

  it('the same title in two cities is one message naming both', async () => {
    const sent = [];
    const r = await run([role(1, { title: 'AI Engineer' }), role(2, { title: 'AI Engineer', location: 'Pune, India' })], sent);
    assert.equal(r.sent, 1);
    assert.equal(r.duplicate, 1);
    assert.match(sent[0], /Same title also open in: (Pune|Bengaluru), India/);
  });

  it('a company + title sent in the last 14 days is not sent again, from any source', async () => {
    appendDay('2026-11-25', { key: 'himalayas:x', company: 'Acme', ats: 'himalayas', title: 'AI Engineer', location: 'Remote' }, 'sent', T - 8 * 24 * H);
    const sent = [];
    const r = await run([role(1, { title: 'AI Engineer' })], sent);
    assert.equal(r.sent, 0);
    assert.equal(r.duplicate, 1);
    appendDay('2026-11-10', { key: 'himalayas:y', company: 'Acme', ats: 'himalayas', title: 'ML Engineer', location: 'Remote' }, 'sent', T - 23 * 24 * H);
    const later = await run([role(2, { title: 'ML Engineer' })], sent);
    assert.equal(later.sent, 1, 'a repeat older than 14 days goes out again');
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
