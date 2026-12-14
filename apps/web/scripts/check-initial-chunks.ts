// The visitor's first download holds the visitor's code and nothing else: the
// staff screens and the booking pages load only when opened (App.tsx, lazy).
// check-bundle-size.ts counts the kilobytes; this says what must never be in
// them. Each lazy part brings its own text catalog, whose keys survive
// minification as plain strings, so a key found in the initial JavaScript means
// that part was pulled in eagerly. New keys are covered without listing them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bookingEn } from '../src/i18n/booking-en.ts';
import { en } from '../src/i18n/en.ts';
import { staffEn } from '../src/i18n/staff-en.ts';

const dist = new URL('../dist/', import.meta.url).pathname;
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const initial = [
  ...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="\/(assets\/[^"]+\.js)"/g),
].map((m) => m[1] ?? '');
if (initial.length === 0) throw new Error('No JavaScript found in dist/index.html. Build first.');
const code = initial.map((file) => readFileSync(join(dist, file), 'utf8')).join('\n');

// Keys the visitor's own catalog also has are not evidence of anything.
const visitor = new Set(Object.keys(en));
const parts = { booking: Object.keys(bookingEn), staff: Object.keys(staffEn) };
let failed = false;
for (const [part, keys] of Object.entries(parts)) {
  const found = keys.filter((k) => !visitor.has(k) && code.includes(`"${k}"`));
  if (found.length) {
    failed = true;
    console.error(
      `The ${part} code is in the initial JavaScript (${String(found.length)} of its keys, e.g. ${found.slice(0, 3).join(', ')}). Load it with lazy() where its route is.`,
    );
  } else
    console.log(`No ${part} code in the initial JavaScript (${String(keys.length)} keys checked).`);
}
if (failed) process.exit(1);
