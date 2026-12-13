// Diagnostic only (never on a PR branch): prints, for every retained trace,
// the actions, console lines, /api network timings and the form's input values
// in each DOM snapshot, so a failing WebKit run can be read from the job log.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';

function unzip(buf) {
  const files = {};
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const xlen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const lnlen = buf.readUInt16LE(local + 26);
    const lxlen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lnlen + lxlen;
    const data = buf.subarray(start, start + csize);
    files[name] = method === 8 ? inflateRawSync(data) : data;
    p += 46 + nlen + xlen + clen;
  }
  return files;
}

function walk(dir, out = []) {
  for (const f of readdirSync(dir)) {
    const full = join(dir, f);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// Inputs in a snapshot: [tag, attrs, ...children] nodes, with
// __playwright_value_ holding a field's live value.
function inputs(node, out = []) {
  if (!Array.isArray(node)) return out;
  if (typeof node[0] === 'string' && node[1] && typeof node[1] === 'object' && !Array.isArray(node[1])) {
    const [tag, attrs] = node;
    if (/^(INPUT|SELECT|BUTTON)$/i.test(tag)) {
      const label = attrs.name || attrs.id || attrs.type || '';
      const v = attrs.__playwright_value_ ?? attrs.value ?? '';
      const extra = [
        attrs.disabled !== undefined ? 'disabled' : '',
        attrs.__playwright_checked_ === 'true' || attrs.checked !== undefined ? 'checked' : '',
        attrs['aria-invalid'] ? 'invalid' : '',
      ]
        .filter(Boolean)
        .join(',');
      if (tag.toUpperCase() !== 'BUTTON' || extra) out.push(`${tag}${label ? `#${label}` : ''}=${JSON.stringify(String(v).slice(0, 40))}${extra ? `[${extra}]` : ''}`);
    }
    for (const c of node.slice(2)) inputs(c, out);
  } else for (const c of node) inputs(c, out);
  return out;
}

const root = process.argv[2] ?? 'test-results';
const traces = walk(root).filter((f) => f.endsWith('trace.zip'));
console.log(`traces: ${traces.length}`);
for (const file of traces) {
  console.log(`\n================ ${file}`);
  const z = unzip(readFileSync(file));
  const events = [];
  for (const name of Object.keys(z).filter((n) => /\.trace$/.test(n) && n !== 'test.trace')) {
    for (const line of z[name].toString('utf8').split('\n')) if (line) events.push(JSON.parse(line));
  }
  const net = [];
  for (const name of Object.keys(z).filter((n) => /\.network$/.test(n))) {
    for (const line of z[name].toString('utf8').split('\n')) if (line) net.push(JSON.parse(line));
  }
  const t0 = events.find((e) => e.type === 'context-options')?.monotonicTime ?? 0;
  const rows = [];
  const befores = new Map();
  for (const e of events) {
    if (e.type === 'before') {
      befores.set(e.callId, e);
      const sel = e.params?.selector ?? e.params?.url ?? e.params?.expression ?? '';
      rows.push([e.startTime, `ACTION ${e.method ?? e.apiName ?? e.title} ${String(sel).slice(0, 110)}`]);
    } else if (e.type === 'after') {
      const b = befores.get(e.callId);
      rows.push([e.endTime, `  done ${b?.method ?? b?.apiName ?? ''}${e.error ? ` ERROR ${String(e.error.message).split('\n')[0].slice(0, 160)}` : ''}`]);
    } else if (e.type === 'console') {
      rows.push([e.time, `CONSOLE ${e.messageType}: ${String(e.text).slice(0, 200)}`]);
    } else if (e.type === 'event' && /pageerror|crash/i.test(e.method ?? '')) {
      rows.push([e.time, `PAGE ${e.method} ${JSON.stringify(e.params).slice(0, 200)}`]);
    } else if (e.type === 'frame-snapshot') {
      const s = e.snapshot;
      if (!/\/signup/.test(s?.frameUrl ?? '')) continue;
      rows.push([s.timestamp, `SNAPSHOT ${s.snapshotName} ${inputs(s.html).join(' ')}`]);
    }
  }
  for (const r of net) {
    const s = r.snapshot;
    if (!s?.request) continue;
    const url = s.request.url;
    if (!/\/api\/|\.js(\?|$)|\/signup/.test(url)) continue;
    const mono = s._monotonicTime ?? 0;
    rows.push([mono, `NET start ${s.request.method} ${url.replace(/^https?:\/\/[^/]+/, '')}`]);
    rows.push([mono + (s.time > 0 ? s.time : 0), `NET end   ${s.request.method} ${url.replace(/^https?:\/\/[^/]+/, '')} -> ${s.response?.status} after ${Math.round(s.time)}ms`]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  for (const [t, text] of rows) console.log(`${String(Math.round(t - t0)).padStart(7)}ms ${text}`);
}
