// DIAGNOSTIC ONLY: compares before/after screenshots and prints the after ones as base64.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
const [before, after] = process.argv.slice(2);
const { PNG } = await import('pngjs').catch(() => ({ PNG: null }));
for (const f of readdirSync(after).sort()) {
  const a = readFileSync(`${after}/${f}`), b = readFileSync(`${before}/${f}`);
  const h = (x) => createHash('sha256').update(x).digest('hex').slice(0, 16);
  console.log(`SHOT ${f}: after ${h(a)} before ${h(b)} ${a.equals(b) ? 'IDENTICAL BYTES' : 'BYTES DIFFER'}`);
}
for (const f of readdirSync(after).sort())
  console.log(`B64BEGIN ${f}\n${readFileSync(`${after}/${f}`).toString('base64')}\nB64END ${f}`);
