// Copied from the engine (engine/lib/http.mjs) so this repo has no private code in it.
import http from 'node:http';
import https from 'node:https';

export class HttpError extends Error {
  constructor(label, status, detail) {
    super(`${label} failed: HTTP ${status}${detail ? ` — ${detail}` : ''}`);
    this.label = label;
    this.status = status;
  }
}

// Every request names the radar and where it lives, so a board owner can see who reads them and how often.
export const USER_AGENT = 'job-radar/2 (+https://github.com/Dev-Shivam-05/job-radar)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms * Number(process.env.RADAR_RETRY_SCALE ?? 1)));
// An error page (Workday's 429 is a whole HTML document) must not fill sources.json with markup.
const brief = (text, n) => String(text ?? '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

// Workday answers Node's built-in fetch with HTTP 429 on every read since 16 Nov 2026, with or without a User-Agent,
// but answers the same request from node:https with a User-Agent (measured 2026-12-03). Boards that need it pass
// `transport: 'node'`. A small Response-like object keeps request() the same for both paths.
// 2026-12-04: Workday's edge answered node:https with a bot-check page from the same PC. That is the site refusing
// automated reads; do not add another way around it. The board backs off and shows in the nightly status.
export function nodeRequest(url, { method = 'GET', headers = {}, body } = {}, timeoutMs = 30000) {
  const u = new URL(url);
  const lib = u.protocol === 'http:' ? http : https;
  const payload = body == null ? null : Buffer.from(body);
  return new Promise((resolve, reject) => {
    const req = lib.request(u, {
      method,
      headers: { 'user-agent': USER_AGENT, ...headers, ...(payload ? { 'content-length': payload.length } : {}) },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, headers: res.headers, text: async () => text });
      });
      res.on('error', reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('timeout'), { name: 'TimeoutError' })));
    req.on('error', reject);
    req.end(payload ?? undefined);
  });
}

// Retry at 2 s, 4 s, 8 s. `label` is used in errors instead of the URL, because the Telegram URL carries the token.
export async function request(label, url, init = {}, { delays = [2000, 4000, 8000], timeoutMs = 30000 } = {}) {
  const { transport, ...rest } = init;
  let lastError;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    if (attempt > 0) await sleep(delays[attempt - 1]);
    let res;
    try {
      res = transport === 'node'
        ? await nodeRequest(url, rest, timeoutMs)
        : await fetch(url, { ...rest, headers: { 'user-agent': USER_AGENT, ...(rest.headers ?? {}) }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      lastError = new HttpError(label, 'network', err.name === 'TimeoutError' ? 'timeout' : err.message);
      continue;
    }
    if (res.status >= 500 || res.status === 429) {
      lastError = new HttpError(label, res.status, brief(await safeText(res), 200));
      continue;
    }
    return res;
  }
  throw lastError;
}

export async function requestJson(label, url, init, opts) {
  const res = await request(label, url, init, opts);
  const text = await safeText(res);
  if (!res.ok) throw new HttpError(label, res.status, brief(text, 300));
  try {
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  } catch {
    throw new HttpError(label, res.status, 'response was not JSON');
  }
}

async function safeText(res) {
  try {
    return await res.text();
  } catch {
    return '';
  }
}
