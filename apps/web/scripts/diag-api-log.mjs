// Diagnostic only: every POST /api/signup the e2e API served, with status and time.
import { readFileSync } from 'node:fs';
const lines = readFileSync(process.argv[2] ?? '.e2e/api.log', 'utf8').split('\n');
const urls = new Map();
const rows = [];
for (const line of lines) {
  if (!line.startsWith('{')) continue;
  let j;
  try { j = JSON.parse(line); } catch { continue; }
  if (j.req?.url) urls.set(j.reqId, `${j.req.method} ${j.req.url} ip=${j.req.remoteAddress ?? ''}`);
  if (j.res && urls.get(j.reqId)?.includes('/api/signup'))
    rows.push(`${new Date(j.time).toISOString()} ${urls.get(j.reqId)} -> ${j.res.statusCode} in ${Math.round(j.responseTime)}ms`);
  if (j.level >= 40) rows.push(`${new Date(j.time).toISOString()} LOG level=${j.level} ${j.msg} ${j.err?.message ?? ''}`);
}
const slow = rows.filter((r) => /in (\d+)ms/.test(r) && Number(r.match(/in (\d+)ms/)[1]) > 1000);
const bad = rows.filter((r) => / -> (?!200)\d+ /.test(r));
console.log(`signup requests: ${rows.filter((r) => r.includes('/api/signup')).length}, over 1s: ${slow.length}, not 200: ${bad.length}`);
for (const r of [...slow, ...bad, ...rows.filter((r) => r.includes(' LOG '))]) console.log(r);
