// The visitor's first download holds the visitor's code and nothing else: the
// staff screens, the booking pages and the auditor's page load only when opened (App.tsx, lazy),
// and Spanish, the document step, the agreement step and the pass page only
// when needed.
// check-bundle-size.ts counts the kilobytes; this says what must never be in
// them. Each lazy part brings its own text catalog, whose keys survive
// minification as plain strings, so a key found in the initial JavaScript means
// that part was pulled in eagerly. New keys are covered without listing them.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { auditorEn } from '../src/i18n/auditor-en.ts';
import { bookingEn } from '../src/i18n/booking-en.ts';
import { certificateEn } from '../src/i18n/certificate-en.ts';
import { demoEn } from '../src/i18n/demo-en.ts';
import { inviteEn } from '../src/i18n/invite-en.ts';
import { kioskEn } from '../src/i18n/kiosk-en.ts';
import { phoneEn } from '../src/i18n/phone-en.ts';
import { en } from '../src/i18n/en.ts';
import { filesEn } from '../src/i18n/files-en.ts';
import { readingEn } from '../src/i18n/reading-en.ts';
import { staffEn } from '../src/i18n/staff-en.ts';
import { videoEn } from '../src/i18n/video-en.ts';

const dist = new URL('../dist/', import.meta.url).pathname;
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const initial = [
  // Every script of this site the page loads, built by Vite or not.
  ...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="\/([^"]+\.js)"/g),
].map((m) => m[1] ?? '');
if (initial.length === 0) throw new Error('No JavaScript found in dist/index.html. Build first.');
const code = initial.map((file) => readFileSync(join(dist, file), 'utf8')).join('\n');

// Keys the visitor's own catalog also has are not evidence of anything.
const visitor = new Set(Object.keys(en));
const parts = {
  auditor: Object.keys(auditorEn),
  booking: Object.keys(bookingEn),
  // The demo's tabs: a real site's check-in never carries them (decision 0102).
  demo: Object.keys(demoEn),
  // The invite page and the invited visitor's greeting (decision 0088).
  invite: Object.keys(inviteEn),
  // A kiosk tablet with no signal (decision 0090).
  kiosk: Object.keys(kioskEn),
  // A visitor's own phone with no signal (decision 0094).
  phone: Object.keys(phoneEn),
  // A certificate kept on a visitor's own phone for another site (decision 0096).
  files: Object.keys(filesEn),
  staff: Object.keys(staffEn),
  // The site's safety video player (decision 0089).
  video: Object.keys(videoEn),
  // The contractor's certificate upload page (decision 0099).
  certificate: Object.keys(certificateEn),
  // A certificate's reading beside its file (decision 0109).
  reading: Object.keys(readingEn),
};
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

// The staff, account and billing calls (staff-api.ts) are not the visitor's
// either. Their addresses survive minification as plain strings, so any one of
// them in the initial JavaScript means that module was pulled in eagerly. New
// calls are covered without listing them.
const staffApi = readFileSync(new URL('../src/staff-api.ts', import.meta.url), 'utf8');
const addresses = [...new Set([...staffApi.matchAll(/['`](\/api\/[^'`$?]+)/g)].map((m) => m[1]))];
const calls = addresses.filter(
  (a) => a && new RegExp(`${a.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}['"\`/?$]`).test(code),
);
if (addresses.length === 0) throw new Error('No API addresses found in src/staff-api.ts.');
if (calls.length) {
  failed = true;
  console.error(
    `The staff API calls are in the initial JavaScript (${String(calls.length)} of their addresses, e.g. ${calls.slice(0, 3).join(', ')}). Import staff-api.ts only from staff and account screens.`,
  );
} else
  console.log(
    `No staff API calls in the initial JavaScript (${String(addresses.length)} addresses checked).`,
  );

// The visitor's own on-demand parts (fetched when needed, prefetched when idle):
// each must be its own file, and not one the page loads first. Imported eagerly,
// a part would be folded into the first file and its own file would be gone.
// English stays in the first file: it is the language a page falls back to.
const files = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'));
const ON_DEMAND = [
  'es',
  'DocumentStep',
  'AgreementStep',
  'PassPage',
  'WelcomeBack',
  'SafetyVideo',
  'KioskOffline',
  // A visitor's own phone with no signal (decision 0094): its screens and its queue.
  'PhoneOffline',
  'phone-offline',
  // A certificate kept on the phone for another site (decision 0096): its screens and its store.
  'KeptFile',
  'kept-files',
  // A certificate's reading beside its file (decision 0109): its screen and its words.
  'CertificateReading',
  // The demo's tabs, and their sample data (decision 0102).
  'DemoTabs',
  'DemoSamples',
];
for (const part of ON_DEMAND) {
  const own = files.find((f) => f.startsWith(`${part}-`));
  if (!own || initial.includes(`assets/${own}`)) {
    failed = true;
    console.error(`${part} is not fetched on demand: load it with import() where it is needed.`);
  } else console.log(`${part} is fetched on demand (${own}).`);
}
if (files.some((f) => f.startsWith('en-'))) {
  failed = true;
  console.error('English is not in the initial JavaScript: import it statically (i18n.tsx).');
}
if (failed) process.exit(1);
