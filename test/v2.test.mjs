// Radar v2 (engine repo: docs/debate/2026-12-03-job-radar-improve/RESULT.md).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';

process.env.RADAR_RETRY_SCALE = '0';
process.env.RADAR_COMMIT = '0';

const { requestJson, USER_AGENT } = await import('../src/lib/http.mjs');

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
