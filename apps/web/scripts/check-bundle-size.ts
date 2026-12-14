// Budget for the JavaScript a phone must download before the first screen works.
// The visitor's sign-in page is opened by a stranger, on their own phone, often
// on weak signal in a parking lot or at a dock door. Every kilobyte is felt.
// Raise the budget only as a deliberate decision, never to make a build pass.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const BUDGET_KB = 90;
const dist = new URL('../dist/', import.meta.url).pathname;

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const initial = [
  // Every script of this site the page loads, built by Vite or not.
  ...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="\/([^"]+\.js)"/g),
].map((m) => m[1] ?? '');
if (initial.length === 0) throw new Error('No JavaScript found in dist/index.html. Build first.');

const kb =
  initial.reduce((sum, file) => sum + gzipSync(readFileSync(join(dist, file))).length, 0) / 1024;
console.log(`Initial JavaScript: ${kb.toFixed(1)} KB gzipped (budget ${BUDGET_KB} KB)`);
if (kb > BUDGET_KB) {
  console.error('Over budget.');
  process.exit(1);
}
