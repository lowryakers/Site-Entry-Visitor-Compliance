// The setup guide for AI assistants (/agents, /agents.md) and the "For AI
// agents" section of /llms.txt (decisions 0043 and 0054; Lowry's brief of
// December 17, 2026). One source for all three, so
// the page, its Markdown and /llms.txt never say different things.
//
// Facts only, about what exists today: there is no API, so an assistant works
// beside the owner in the browser. The owner accepts the Terms and enters the
// payment method; the assistant never answers screening questions, signs, or
// handles card details, passwords or sign-in links.
import { COMPANY } from '@app/shared/legal';
import { TRIAL_DAYS } from '@app/shared/plans';
import { escapeHtml, layout } from './pages.ts';

/** The guide's address, and its Markdown copy. */
export const AGENTS_PATHS = { page: '/agents', md: '/agents.md' } as const;

const product = COMPANY.product;
const site = COMPANY.website.replace(/\/+$/, '');

/** Text with [label](href) links. A href starting with "/" is on the website;
 * "{signup}" is the app's sign-up page. */
type Linked = string;

interface Guide {
  intro: readonly Linked[];
  steps: readonly { title: string; text: Linked }[];
  rules: readonly Linked[];
}

const guide = (demo: boolean): Guide => ({
  intro: [
    `${product} is visitor, contractor and driver sign-in for small plants, warehouses and job sites. Visitors scan a QR code at the entrance and sign in on their own phone, in English or Spanish: screening questions, signed site rules and certificates of insurance, with a visit log and evacuation roll call for the site.`,
    `This guide is for an AI assistant helping a site owner set up ${product}, with the owner at the screen. There is no API today: everything below happens in the browser, with the owner. A direct connection for AI agents is coming.`,
  ],
  steps: [
    {
      title: 'Ask the owner what they want to set up',
      text: `Which entrances, which kinds of people come in (visitors, contractors, drivers), what they must agree to, and who should hear when someone arrives. Read the [Quickstart](/quickstart) and [Security & privacy](/security) for the facts; do not guess them.${demo ? ' To see a visitor’s sign-in first, open the [live demo](/try).' : ''}`,
    },
    {
      title: 'If the owner has no account: fill in sign-up, then stop',
      text: `You may fill in the [sign-up form]({signup}) with the owner: company name, site name, time zone and kind of site. Then stop. The owner reads and accepts the Terms of Service and Privacy Policy, and later enters the payment method on Stripe’s page, themselves. The ${String(TRIAL_DAYS)}-day free trial needs a payment method to start; see [pricing](/#pricing).`,
    },
    {
      title: 'The owner signs in with the emailed link',
      text: `${product} emails the owner a sign-in link that works once, for 15 minutes. There are no passwords. Never ask for a password, a sign-in link or a code.`,
    },
    {
      title: 'Set up in Setup, together',
      text: 'Go through Setup with the owner: visitor types and their screening questions; the site rules and other agreements, in English and Spanish (a person who reads Spanish well should read the Spanish before it is published); hosts and the team, where “Add a list” takes a pasted list of names and emails; and, for contractors, “Ask for a certificate of insurance” on their visitor type.',
    },
    {
      title: 'Preview the sign-in as a visitor would',
      text: 'Open QR code and choose “Preview what visitors see”. Walk through it with the owner; nothing is saved.',
    },
    {
      title: 'The owner prints the QR poster',
      text: 'The QR code goes live when the owner starts the free trial under Billing. Then the owner opens QR code, chooses “Print poster” and puts it up where visitors arrive.',
    },
    {
      title: 'Optional: invite Entrisa as a helper',
      text: 'For done-for-you setup, an owner can invite Entrisa under Setup, Your team (admins and staff cannot). Entrisa joins as an admin for 7 days, and the owner can remove it sooner.',
    },
  ],
  rules: [
    'Never answer screening questions for a visitor. Never ask for, type or keep anyone’s answers to them.',
    'Never sign an agreement for anyone.',
    'Never ask for card details, passwords, sign-in links or codes.',
    'Never accept the Terms of Service or Privacy Policy for the owner.',
    `Say that a direct connection for AI agents is coming, and that until then there is no API. Questions go to ${COMPANY.email}, or see [Support](/support).`,
  ],
});

const href = (target: string, appUrl: string, absolute: boolean) =>
  target === '{signup}'
    ? `${appUrl}/signup`
    : absolute && target.startsWith('/')
      ? `${site}${target}`
      : target;

const LINK = /\[([^\]]+)\]\(([^)]+)\)/g;

/** Linked text as HTML: escaped, with its links. */
const toHtml = (text: Linked, appUrl: string) => {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    out += escapeHtml(text.slice(last, m.index));
    out += `<a href="${escapeHtml(href(m[2] ?? '', appUrl, false))}">${escapeHtml(m[1] ?? '')}</a>`;
    last = m.index + m[0].length;
  }
  return out + escapeHtml(text.slice(last));
};

/** Linked text as Markdown, every link absolute. */
const toMd = (text: Linked, appUrl: string) =>
  text.replace(
    LINK,
    (_all, label: string, target: string) => `[${label}](${href(target, appUrl, true)})`,
  );

const STYLE = `
.agents ol.steps{padding-left:1.4em}
.agents ol.steps>li{margin:0 0 1.25rem}
.agents ol.steps h3{margin:0 0 .25rem}
.agents ol.steps p{margin:0}
.agents ul.rules>li{margin:0 0 .5rem}
.agents .md{display:inline-flex;align-items:center;min-height:44px}
`;

export function agentsPage(appUrl: string, demo = false, scheduling = false): string {
  const g = guide(demo);
  const app = appUrl.replace(/\/+$/, '');
  const body = `<main class="doc agents">
<h1>Setting up ${escapeHtml(product)} with an AI assistant</h1>
${g.intro.map((p) => `<p>${toHtml(p, app)}</p>`).join('\n')}
<p><a class="md" href="${AGENTS_PATHS.md}">This guide as Markdown</a></p>
<h2 id="steps">Steps to follow with the owner</h2>
<ol class="steps">
${g.steps.map((s) => `<li><h3>${escapeHtml(s.title)}</h3>\n<p>${toHtml(s.text, app)}</p></li>`).join('\n')}
</ol>
<h2 id="rules">Rules for the assistant</h2>
<ul class="rules">
${g.rules.map((r) => `<li>${toHtml(r, app)}</li>`).join('\n')}
</ul>
</main>`;
  return layout(
    `Set up with an AI assistant | ${product}`,
    `How an AI assistant can help a site owner set up ${product} in the browser: the steps, and what the assistant must never do.`,
    appUrl,
    body,
    STYLE,
    { path: AGENTS_PATHS.page, demo, scheduling },
  );
}

export function agentsMarkdown(appUrl: string, demo = false): string {
  const g = guide(demo);
  const app = appUrl.replace(/\/+$/, '');
  return `# Setting up ${product} with an AI assistant

${g.intro.map((p) => toMd(p, app)).join('\n\n')}

## Steps to follow with the owner

${g.steps.map((s, i) => `${String(i + 1)}. **${s.title}.** ${toMd(s.text, app)}`).join('\n')}

## Rules for the assistant

${g.rules.map((r) => `- ${toMd(r, app)}`).join('\n')}
`;
}

/** The "For AI agents" section of /llms.txt. */
export function agentsLlmsSection(appUrl: string, demo = false): string {
  const app = appUrl.replace(/\/+$/, '');
  return `## For AI agents

${product} is sign-in for visitors, contractors and drivers at small sites, on their own phone, in English or Spanish. An AI assistant can help an owner set it up today, in the browser, with the owner.

- [Setup guide for AI assistants](${site}${AGENTS_PATHS.page}) ([Markdown](${site}${AGENTS_PATHS.md})): the steps, and what an assistant must never do
- [Sign up](${app}/signup): the owner signs up and starts the ${String(TRIAL_DAYS)}-day trial themselves. An assistant may fill in the form, but never accepts the Terms or enters a card.
- [Quickstart](${site}/quickstart): from sign-up to the first visitor
- [Pricing](${site}/#pricing)
${demo ? `- [Live demo](${site}/try): a visitor's sign-in, on a sample site\n` : ''}- [Security & privacy](${site}/security)
- [Support](${site}/support)

- With the owner signed in, an assistant can walk them through Setup: visitor types and screening questions; site rules in English and Spanish (a person who reads Spanish well should read the Spanish); hosts and team lists ("Add a list"); agreements; the QR poster.
- Or the owner can invite Entrisa as a helper for done-for-you setup (Setup, Your team; an owner's choice, not an admin's). Entrisa joins as an admin for 7 days and can be removed sooner.
- Never ask for, type or keep anyone's answers to screening questions.
- A direct connection for AI agents is coming. Until then there is no API.
`;
}
