// A real run without side effects: every board is read live and every rule applied, but nothing is sent to Telegram
// and nothing is committed or pushed.
//
//   node src/dry-run.mjs [--out <dir>] [--cache <dir>]
//
// --out    folder for the throw-away state and report.txt (default: dry-run/). It starts empty unless it already holds
//          a copy of the `state` branch; an empty one shows every matching role of the last 72 hours.
// --cache  keep each board response there and answer from it next time, so a rule change can be re-checked against the
//          same jobs without reading 300 boards again. The clock is replayed from the first cached run.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HttpError, requestJson } from './lib/http.mjs';
import { readJsonl } from './lib/state.mjs';
import { ist, now } from './lib/time.mjs';
import { runRadar } from './run.mjs';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};

const out = resolve(arg('out', 'dry-run'));
const cacheDir = arg('cache') ? resolve(arg('cache')) : null;
mkdirSync(out, { recursive: true });
// Set before the run so state is read from and written to the throw-away folder only.
process.env.RADAR_STATE_DIR = out;
process.env.RADAR_COMMIT = '0';

let nowMs = now().getTime();
if (cacheDir) {
  mkdirSync(cacheDir, { recursive: true });
  const clock = join(cacheDir, 'clock.json');
  if (existsSync(clock)) nowMs = JSON.parse(readFileSync(clock, 'utf8')).nowMs;
  else writeFileSync(clock, JSON.stringify({ nowMs }));
}

let live = 0;
async function get(label, url, init, opts) {
  if (!cacheDir) {
    live++;
    return requestJson(label, url, init, opts);
  }
  const file = join(cacheDir, `${createHash('sha1').update(`${url}\n${init?.body ?? ''}`).digest('hex')}.json`);
  if (existsSync(file)) {
    const hit = JSON.parse(readFileSync(file, 'utf8'));
    if (hit.error) throw new HttpError(label, hit.error.status, 'cached failure');
    return { status: 200, headers: {}, body: hit.body };
  }
  live++;
  try {
    const res = await requestJson(label, url, init, opts);
    writeFileSync(file, JSON.stringify({ body: res.body }));
    return res;
  } catch (err) {
    writeFileSync(file, JSON.stringify({ error: { status: err.status ?? 'network' } }));
    throw err;
  }
}

const messages = [];
const result = await runRadar({ get, nowMs, env: { RADAR: 'on' }, send: async (text) => messages.push(text) });
const { errors, ...summary } = result;

const rows = readJsonl(`days/${ist(new Date(nowMs)).date}.jsonl`);
const tally = {};
for (const r of rows) {
  const k = r.reason ? `${r.status}: ${r.reason}` : r.status;
  tally[k] = (tally[k] ?? 0) + 1;
}

const report = [
  `job-radar dry run ${new Date(nowMs).toISOString()} (nothing sent, nothing committed)`,
  JSON.stringify(summary),
  `live requests: ${live}`,
  `rows: ${JSON.stringify(tally)}`,
  `${errors.length} errors`,
  ...errors.map((e) => `  error ${e}`),
  '',
  ...messages.map((m, i) => `--- message ${i + 1}\n${m}`),
].join('\n');
writeFileSync(join(out, 'report.txt'), `${report}\n`);
console.log(report);
