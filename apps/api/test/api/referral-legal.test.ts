// Terms 2026-12-8 and Privacy 2026-12-13 (decision 0098): the Referral Program
// as Lowry approved it on 2026-12-16, and nothing else. Each new file is its
// predecessor with exactly the listed changes, so a stray edit fails here.
import { LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { legalSectionIds, legalSource } from '../../src/site/pages.ts';
import { PLAIN_TERMS_LINES } from '../../src/site/plain-terms.ts';
import { signUpAndSignIn } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { closeOutbox } from '../support/outbox.ts';

/** Where each new version came from. */
const FROM = { terms: '2026-12-7', privacy: '2026-12-12' } as const;

/** The approved section, word for word (Lowry, 2026-12-16), as the file wraps it. */
const REFERRAL_SECTION = `## 5. Referral Program

- Each Entrisa account has a referral link in Setup. Owners and admins can
  share it.
- If a new business signs up through your link and pays its first invoice after
  its free trial, we add a credit worth one month of one location to your
  account and to theirs. The credit is applied by Stripe to your next invoices.
- The credit is worth one month at the price your account pays: your monthly
  price, or one twelfth of your yearly price. It is not multiplied by the number
  of locations.
- Credits have no cash value, cannot be exchanged for money, and are lost when
  the account ends.
- You cannot refer your own business, another account you control, or an
  account that uses the same payment card or company email domain as yours.
- An account can earn credit for up to 12 referred businesses per calendar year.
- If the referred business gets the 60-day refund before the credit is used, we
  remove the unused credit from both accounts.
- Please share your link with people you know. Do not send bulk or unsolicited
  messages, and do not post it as an advertisement that suggests you are
  Entrisa.
- We may change or end the Referral Program. Credits already earned stay on your
  account.

`;

const PRIVACY_PARAGRAPHS = `
**Referrals.** If a business signs up through another customer's referral link,
we record which account referred it, and we may compare payment card
fingerprints provided by Stripe to prevent self-referrals. A card fingerprint is
not a card number.

**Links on visitor screens.** When someone taps the "Visitor sign-in by
Entrisa" link, we add one to a daily count. We do not record who tapped it.
`;

const versionLine = (doc: 'terms' | 'privacy') =>
  /\*\*Version [^*]+\.\*\* Effective date: [A-Z][a-z]+ \d{1,2}, \d{4}\./.exec(
    legalSource(doc),
  )?.[0];

/** The words read as one line, as a reader sees them. */
const flat = (s: string) => s.replace(/\s+/g, ' ');

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

describe('Terms 2026-12-8', () => {
  it('is in force', () => {
    expect(LEGAL_VERSIONS.terms).toBe('2026-12-8');
    expect(versionLine('terms')).toMatch(/^\*\*Version 2026-12-8\.\*\* Effective date: /);
  });

  it('is 2026-12-7 with section 5 added, the later sections renumbered, and nothing else', () => {
    let expected = legalSource('terms', FROM.terms)
      .replace(/\*\*Version 2026-12-7\.\*\* Effective date: [^\n]+/, versionLine('terms') ?? '')
      .replace(/^## (\d+)\. /gm, (m, n: string) =>
        Number(n) >= 5 ? `## ${String(Number(n) + 1)}. ` : m,
      )
      .replace('Sections 5, 8 and 10 survive.', 'Sections 6, 9 and 11 survive.');
    expected = expected.replace(
      "## 6. Your data and your visitors' data",
      `${REFERRAL_SECTION}## 6. Your data and your visitors' data`,
    );
    expect(legalSource('terms')).toBe(expected);
  });

  it('keeps every cross-reference pointing at the section it meant', () => {
    const titles = (v: string) =>
      new Map(
        [...legalSource('terms', v).matchAll(/^## (\d+)\.\s+(.+?)(?:\s*\{#[a-z-]+\})?$/gm)].map(
          (m) => [Number(m[1]), m[2] ?? ''],
        ),
      );
    const before = titles(FROM.terms);
    const now = titles(LEGAL_VERSIONS.terms);
    // "section 4" (refunds), "section 1" (what Entrisa does), and the survivors.
    for (const [n, then] of [
      [1, 1],
      [4, 4],
      [6, 5],
      [9, 8],
      [11, 10],
    ] as const)
      expect(now.get(n), `section ${String(n)}`).toBe(before.get(then));
    const text = flat(legalSource('terms'));
    expect(text).toContain('You can end it by cancelling (section 4).');
    expect(text).toContain('stays yours (section 1).');
    expect(text).toContain('Sections 6, 9 and 11 survive.');
  });

  it('is served at /terms with section 5, Referral Program', async () => {
    const res = await app.inject({ method: 'GET', url: '/terms' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<h2 id="5-referral-program">5. Referral Program</h2>');
    expect(res.body).toContain('<h2 id="refunds">4. Refunds and cancellation</h2>');
    expect(res.body).toContain('6. Your data and your visitors&#39; data');
    expect(res.body).toContain('11. General');
    expect(flat(res.body)).toContain(
      'An account can earn credit for up to 12 referred businesses per calendar year.',
    );
  });
});

// Privacy 2026-12-14 (decision 0099) is in force now; 2026-12-13 stays on file as published.
const privacy13 = () => legalSource('privacy', '2026-12-13');
const versionLine13 = () =>
  /\*\*Version [^*]+\.\*\* Effective date: [A-Z][a-z]+ \d{1,2}, \d{4}\./.exec(privacy13())?.[0];

describe('Privacy 2026-12-13', () => {
  it('is on file as published', () => {
    expect(versionLine13()).toMatch(/^\*\*Version 2026-12-13\.\*\* Effective date: /);
  });

  it('is 2026-12-12 with the two paragraphs at the end of section 3, and nothing else', () => {
    const source = legalSource('privacy', FROM.privacy).replace(
      /\*\*Version 2026-12-12\.\*\* Effective date: [^\n]+/,
      versionLine13() ?? '',
    );
    const at = source.indexOf('\n## 4. ');
    expect(at).toBeGreaterThan(0);
    const before = source.slice(0, at);
    expect(privacy13()).toBe(`${before}${PRIVACY_PARAGRAPHS}${source.slice(at)}`);
    // Section 3 is "How information is used".
    expect(before).toMatch(/## 3\. How information is used[\s\S]*$/);
  });

  it('is served at /privacy with both paragraphs', async () => {
    const res = await app.inject({ method: 'GET', url: '/privacy' });
    const text = flat(res.body);
    expect(text).toContain('<strong>Referrals.</strong> If a business signs up through');
    expect(text).toContain('A card fingerprint is not a card number.');
    expect(text).toContain('<strong>Links on visitor screens.</strong>');
    expect(text).toContain('We do not record who tapped it.');
  });
});

describe('around the new versions', () => {
  it('sign-up records the versions in force', async () => {
    const site = await signUpAndSignIn(app);
    const admin = await adminClient();
    try {
      const { rows } = await admin.query<{ document: string; version: string }>(
        `SELECT la.document, la.version FROM legal_acceptances la
           JOIN users u ON u.id = la.user_id WHERE u.email = $1 ORDER BY la.document`,
        [site.email],
      );
      expect(rows).toEqual([
        { document: 'privacy', version: LEGAL_VERSIONS.privacy },
        { document: 'terms', version: '2026-12-8' },
      ]);
    } finally {
      await admin.end();
    }
  });

  it('each plain terms line still points at the section it meant', () => {
    const ids = legalSectionIds('terms');
    const titles = PLAIN_TERMS_LINES.map((l) => ids.get(l.section));
    expect(titles).toEqual([
      '3-price-trial-and-billing',
      '3-price-trial-and-billing',
      '3-price-trial-and-billing',
      '3-price-trial-and-billing',
      'refunds',
      'refunds',
      'refunds',
      'refunds',
      '6-your-data-and-your-visitors-data',
      '1-what-entrisa-does',
      '9-liability',
      '11-general',
    ]);
  });
});
