// The two public guides (decision 0039): the Quickstart and the security and
// privacy overview, as pages in the site's own layout, each with its PDF. The
// words follow the PDFs Lowry wrote; the screenshots show sample data.
import { COMPANY } from '@app/shared/legal';
import { PRICES } from '@app/shared/plans';
import { escapeHtml, layout } from './pages.ts';

/** Rules for the guides only: figures, side notes and the PDF link. Colours
 * come from the base style's own tokens. */
const GUIDE_STYLE = `
.guide .lead{font-size:1.1rem;color:var(--muted)}
.guide ol.steps{padding-left:1.4em}
.guide ol.steps>li{margin:0 0 1.25rem}
.guide ol.steps h3{margin:0 0 .25rem}
.guide ol.steps p{margin:0}
.guide figure{margin:1.5rem 0 2rem}
.guide figure img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:12px;background:#fff}
.guide figcaption{color:var(--muted);font-size:.95rem;margin-top:.5rem}
.guide .note{border-left:4px solid var(--teal);padding:.25rem 0 .25rem 1rem;margin:1.5rem 0}
.guide .pdf{display:inline-flex;align-items:center;min-height:44px}
.guide .sample{color:var(--muted);font-size:.95rem}
`;

const product = escapeHtml(COMPANY.product);
const email = escapeHtml(COMPANY.email);

/** A screenshot from the Quickstart, with its caption. */
const figure = (file: string, width: number, height: number, alt: string, caption: string) =>
  `<figure>
<img src="/guides/${file}" width="${String(width)}" height="${String(height)}" alt="${escapeHtml(alt)}" loading="lazy">
<figcaption>${caption}</figcaption>
</figure>`;

const pdf = (file: string) =>
  `<p><a class="pdf" href="/guides/${file}" download>Download this guide as a PDF</a></p>`;

export function quickstartPage(appUrl: string, demo = false, scheduling = false): string {
  const body = `<main class="doc guide">
<h1>Quickstart: from sign-up to your first visitor</h1>
<p class="lead">About ten minutes for a new site owner. Names in bold are the buttons and menus you will see in ${product}.</p>
${pdf('entrisa-quickstart.pdf')}
<h2 id="set-up">Set up your site</h2>
<ol class="steps">
<li><h3>Sign up and create your location</h3>
<p>At entrisa.com, choose <strong>Start free trial</strong>. Enter your <strong>Company name</strong>, <strong>Site name</strong> and <strong>Time zone</strong>, pick your kind of site and how much to set up, then <strong>Create my site</strong>. Open the link we email you to sign in (it works once, for 15 minutes).</p></li>
<li><h3>Set visitor types and screening questions</h3>
<p>Go to <strong>Setup → Visitor types</strong> and open a type with <strong>Edit</strong>. Use <strong>Add a question</strong>; for a screening question, tick <strong>Stop sign-in for one answer (screening)</strong> and set the <strong>Answer that lets them in</strong>. Then <strong>Save changes</strong>.</p></li>
<li><h3>Review your agreements (English and Spanish)</h3>
<p>In <strong>Setup → Agreements</strong>, open each one with <strong>Edit</strong> and read the <strong>English</strong> and <strong>Spanish (optional)</strong> wording. The ready-made text is a starting point: change it to fit your site and publish it as a new revision. Past signatures keep the words that were signed.</p></li>
<li><h3>Invite your team</h3>
<p>In <strong>Setup → Your team</strong>, add each person’s name and work email, choose <strong>Owner</strong>, <strong>Admin</strong> or <strong>Staff</strong>, and <strong>Send invitation</strong>. The emailed link works for 7 days; nobody needs a password. Add the people visitors come to see under <strong>Hosts</strong> so they get an arrival email.</p></li>
<li><h3>Start your free trial</h3>
<p>Your QR code goes live when the 14-day trial starts. As the owner, open <strong>Billing</strong> and choose <strong>Start free trial</strong> on the monthly ($${String(PRICES.monthly)}) or yearly ($${String(PRICES.yearly)}) plan, per location.</p></li>
<li><h3>Print the entrance poster</h3>
<p>Open <strong>QR code</strong> and choose <strong>Print poster</strong>. The poster says “Sign in here” in English and Spanish. Put it up where visitors arrive.</p></li>
</ol>
${figure('quickstart-qr-code.png', 900, 534, 'The QR code screen for Salt Lake Plant, main entrance: the code, its sign-in link, and the buttons Copy link, Print poster and Open sign-in page.', '<strong>QR code</strong>: your sign-in link, <strong>Copy link</strong> and <strong>Print poster</strong>.')}
<p class="note"><strong>Who can do what.</strong> Staff see who is on site, the visit log and roll call. Admins also edit Setup and download exports. Billing is managed by an owner; admins and staff cannot change it.</p>
${figure('quickstart-poster.png', 840, 935, 'The entrance poster: “Sign in here” and “Regístrese aquí” above a large QR code.', 'The entrance poster, in English and Spanish.')}
<p class="note"><strong>Records.</strong> In <strong>Setup → Records</strong>, choose how long visit records are kept: 1 to 7 years (2 by default).</p>
<h2 id="try-it">Try it end to end</h2>
<ol class="steps" start="7">
<li><h3>Do a test check-in on your phone</h3>
<p>Point your phone’s camera at the poster and tap the link. Choose a visitor type, enter your details, answer the questions and sign. No app is needed. You finish on a <strong>Visitor pass</strong>.</p></li>
<li><h3>Watch On site now</h3>
<p>In ${product}, open <strong>On site</strong>. Your test visit appears in <strong>On site now</strong> with the time you arrived. Open your name to see the answers and signed agreements, or use <strong>Print list</strong> for a paper copy.</p></li>
<li><h3>Run a roll call drill</h3>
<p>From <strong>On site</strong>, tap <strong>Roll call</strong>, then <strong>Start roll call</strong>. Tap each person when found. Anyone on your team can join from their own phone. Tap <strong>Finish roll call</strong>; the drill is kept under <strong>Past roll calls</strong>.</p></li>
<li><h3>Sign the test visitor out</h3>
<p>Tap <strong>Sign out</strong> on the visitor pass, scan the poster again, or tap <strong>Sign out</strong> next to the name in <strong>On site</strong>.</p></li>
<li><h3>Download an audit packet</h3>
<p>Open <strong>Visit log</strong>. Under <strong>Records for an auditor</strong>, pick the <strong>First day</strong> and <strong>Last day</strong> (up to a year), then <strong>Download audit packet (PDF)</strong> or <strong>Download spreadsheet (CSV)</strong>. Owners and admins can export.</p></li>
</ol>
${figure('quickstart-visitor-first-screen.png', 780, 900, 'A phone showing the first step of the visitor sign-in: “What brings you here?” with the choices Visitor, Contractor and Driver.', 'The visitor’s first screen after scanning.')}
${figure('quickstart-on-site.png', 870, 734, 'The On site now list with four people signed in, each with their visitor type, company, host and arrival time.', '<strong>On site now</strong>: everyone signed in right now.')}
${figure('quickstart-roll-call.png', 970, 754, 'An evacuation roll call: 2 of 4 accounted for, with the two still missing listed first.', '<strong>Evacuation roll call</strong>: tap each person when found.')}
<p class="note"><strong>You’re live.</strong> Visitors sign in from the poster from now on. Questions or stuck? Email <a href="mailto:${email}">${email}</a>, or see <a href="/support">Support</a>.</p>
<p class="sample">Screens show sample data for a fictional plant.</p>
</main>`;
  return layout(
    `Quickstart | ${COMPANY.product}`,
    `From sign-up to your first visitor in about ten minutes: set up ${COMPANY.product} step by step, from visitor types and agreements to the entrance poster.`,
    appUrl,
    body,
    GUIDE_STYLE,
    { path: '/quickstart', demo, scheduling },
  );
}

export function securityPage(appUrl: string, demo = false, scheduling = false): string {
  const body = `<main class="doc guide">
<h1>Security &amp; privacy at a glance</h1>
<p class="lead">For plant IT and QA managers: what ${product} keeps, who can see it, and how it is protected.</p>
${pdf('entrisa-security.pdf')}
<h2 id="data">What data ${product} keeps and why</h2>
<ul>
<li><strong>Visitors:</strong> what your site asks for (name, an email or phone, and optionally company), who they came to see, and arrival and departure times.</li>
<li><strong>Screening:</strong> kept as “passed” and nothing more, with the version of the questions asked, never the answer. A visitor who does not pass is not signed in.</li>
<li><strong>Agreements:</strong> the exact wording and language signed, the typed name and any drawn signature.</li>
<li><strong>Documents</strong> visitors upload, such as a certificate of insurance. No ID photos.</li>
<li><strong>Your account:</strong> your team’s names, work emails and roles; company and site names; billing status.</li>
</ul>
<p>Used to run ${product} for you, and for nothing else. Never sold, used for ads or used to train AI models.</p>
<h2 id="roles">Who can see it (roles)</h2>
<ul>
<li>Each customer’s data is kept apart <strong>in the database itself</strong> (row-level security), as well as in the app.</li>
<li><strong>Staff:</strong> who is on site, the visit log, signing visitors out, the QR code, roll call.</li>
<li><strong>Admin:</strong> all of that, plus Setup and exports.</li>
<li><strong>Owner:</strong> all of that, plus billing and managing owners.</li>
<li>Hosts get an arrival email but do not sign in.</li>
<li>A site can also send host alerts to a Slack, Microsoft Teams or Google Chat channel it connects, and screening answers are never sent there.</li>
<li>Invitations, role changes and exports go in the activity log. Removing someone ends their sessions at once.</li>
</ul>
<h2 id="sign-in">Sign-in: emailed links, no passwords</h2>
<ul>
<li>Owners, admins and staff sign in with an emailed link that works <strong>once, for 15 minutes</strong>.</li>
<li>Sessions last up to 30 days. The session token is stored as a hash, never as itself, in a secure, HttpOnly cookie.</li>
<li>Asking for a link gets the same reply whether or not the address has an account.</li>
<li>Anyone who can open a team member’s email can sign in as them, so protect those mailboxes.</li>
</ul>
<h2 id="backups">Backups</h2>
<ul>
<li>The database is backed up through Railway. Backups of the database are kept for up to 27 days, so deleted data can remain in a backup for up to that long before it expires.</li>
<li><strong>Uploaded files</strong> (such as certificates of insurance and shipping documents) are kept in a separate private file store at Railway. Database backups do not include those files, and the file store keeps no backup copies of its own, so a file deleted from it is gone.</li>
</ul>
<h2 id="hosting">Hosting and encryption</h2>
<ul>
<li>${product} runs on <strong>Railway</strong>: one application, one managed Postgres database (which also holds logos), and a private file store for uploaded files.</li>
<li><strong>Location:</strong> customer data is hosted in the United States, on Railway’s US West region.</li>
<li><strong>In transit:</strong> served over HTTPS. The app reaches its database over Railway’s private network.</li>
<li><strong>At rest:</strong> uploaded files in the private file store are encrypted at rest by Railway by default.</li>
<li><strong>Uploaded files are private:</strong> a file opens through a short-lived link made after ${product} has checked that the person asking may see it, and no other way.</li>
<li><strong>Signed records can’t be edited:</strong> the database refuses changes to agreement revisions, signatures and the activity log, except the scheduled retention deletion.</li>
</ul>
<h2 id="retention">Retention and deletion</h2>
<ul>
<li>You choose how long visit records and signed agreements are kept: <strong>1 to 7 years</strong> (default 2), in Setup → Records. Older records are deleted every night.</li>
<li>Emails ${product} sends are deleted after 90 days.</li>
<li><strong>If you cancel:</strong> sign in and export for 30 days after the subscription ends; then all of your site’s data is deleted.</li>
<li>A site that never starts its trial is deleted 90 days after sign-up.</li>
</ul>
<h2 id="exports">Exports you control</h2>
<ul>
<li>Owners and admins download any range up to a year from Visit log → Records for an auditor: an <strong>audit packet (PDF)</strong> or a <strong>spreadsheet (CSV)</strong>.</li>
<li>The packet prints each signature with the exact wording signed and its SHA-256 fingerprint, and refuses to build if they don’t match.</li>
<li>Every export is logged. Staff cannot export.</li>
</ul>
<h2 id="payments">Payments (Stripe)</h2>
<ul>
<li>Subscriptions are paid through <strong>Stripe</strong>’s own checkout page and customer portal. Card numbers never reach ${product}’s servers.</li>
<li>Owners can change billing; no one else can.</li>
</ul>
<h2 id="subprocessors">Sub-processors</h2>
<div class="table-scroll" role="region" aria-labelledby="subprocessors" tabindex="0">
<table>
<thead><tr><th scope="col">Sub-processor</th><th scope="col">What it does</th><th scope="col">What it handles</th></tr></thead>
<tbody>
<tr><th scope="row">Railway</th><td>Runs the application, its database and its file storage</td><td>All information ${product} holds</td></tr>
<tr><th scope="row">Resend</th><td>Sends email: sign-in links, arrival alerts, reminders</td><td>Email addresses, names, message contents</td></tr>
<tr><th scope="row">Stripe</th><td>Takes subscription payments</td><td>Billing details (Stripe holds card numbers)</td></tr>
<tr><th scope="row">Cloudflare</th><td>Domain name service and network protection for entrisa.com</td><td>Network traffic, IP addresses</td></tr>
<tr><th scope="row">Anthropic</th><td>Reads and drafts text for a site’s setup, reads certificates of insurance, translates a site’s own questions, and reads rows from old paper sign-in sheets, for the features the site uses</td><td>Copies of blank forms and what an owner tells us about their site; the site’s own question wording; certificates of insurance; photos or PDFs of filled-out paper sign-in sheets, which can include visitors’ names, companies, hosts and times</td></tr>
</tbody>
</table>
</div>
<h2 id="report">Reporting a security issue</h2>
<p>Email <a href="mailto:${email}">${email}</a> with what you found and how to reproduce it.</p>
<p>Full details: <a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a> · <a href="/dpa">Data Processing Addendum</a></p>
</main>`;
  return layout(
    `Security & privacy | ${COMPANY.product}`,
    `What ${COMPANY.product} keeps, who can see it, sign-in without passwords, backups, hosting and encryption, retention, sub-processors, and reporting a security issue.`,
    appUrl,
    body,
    GUIDE_STYLE,
    { path: '/security', demo, scheduling },
  );
}
