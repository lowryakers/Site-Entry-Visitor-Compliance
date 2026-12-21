// Privacy 2026-12-15 and DPA 2026-12-6 (decision 0108): AI reading as Lowry
// approved it for the Anthropic batch (December 18, 2026), with his two wording
// fixes of the same day, and nothing else.
// Each new file is its predecessor with exactly the listed changes, so a stray
// edit fails here. Terms stay 2026-12-8.
import { LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { legalSource } from '../../src/site/pages.ts';
import { runtimeDatabase } from '../support/db.ts';

/** The words read as one line, as a reader sees them; a table's dash row is only its widths. */
const flat = (s: string) => s.replace(/\s+/g, ' ').replace(/-{3,}/g, '---');
const versionLine = (doc: 'privacy' | 'dpa', v?: string) =>
  /\*\*Version [^*]+\.\*\* Effective date: [A-Z][a-z]+ \d{1,2}, \d{4}\./.exec(
    legalSource(doc, v),
  )?.[0] ?? '';

// ── The approved wording, word for word ────────────────────────────────────

// As approved, then the Entrisa half taken out: the sentence it follows already
// says Entrisa does not use visitor information to train AI models.
const PRIVACY_S3_APPROVED =
  'Some features use an AI model from Anthropic to read or draft text for the site, as described in section 4. Entrisa does not use visitor information to train AI models, and Anthropic does not use it to train its models.';
const PRIVACY_S3 =
  'Some features use an AI model from Anthropic to read or draft text for the site, as described in section 4. Anthropic does not use visitor information to train its models.';
const PRIVACY_S3_AFTER = 'not use visitor information for advertising or to train AI models.';

const PRIVACY_COI =
  '- **Reading certificates of insurance:** when a certificate of insurance is uploaded, Entrisa sends the file to Anthropic to read the insurer, the insured, policy numbers, dates, coverage and limits. The result is shown to a person, who confirms or corrects it before it is saved. The confirmed details are kept with the document, on the same schedule as the document. Anthropic deletes the file within 30 days and does not use it to train its models, unless it must keep it longer to enforce its usage policy or as the law requires. Screening answers are never part of a certificate and are never sent.';

// As approved, then "does not use it" and "must keep it" become "them" (the sheets).
const PRIVACY_SHEETS_APPROVED =
  "- **Scanning old paper sign-in sheets:** if an owner or admin uploads photos or PDFs of filled-out paper sign-in sheets, Entrisa sends them to Anthropic to read each row (date, visitor name, company, host, times in and out). The owner checks and confirms the rows beside the image. Confirmed rows are kept as scanned paper records, labeled as not signed in Entrisa, and kept apart from visits signed in Entrisa. They are deleted on the site's retention period, like the site's other records. The original scan is kept with its fingerprint. Entrisa does not read or keep answers to health or screening questions from a sheet, and tells Anthropic not to return them. Anthropic deletes the sheets it receives within 30 days and does not use it to train its models, unless it must keep it longer to enforce its usage policy or as the law requires.";
const PRIVACY_SHEETS = PRIVACY_SHEETS_APPROVED.replace(
  'within 30 days and does not use it to train',
  'within 30 days and does not use them to train',
).replace('unless it must keep it longer', 'unless it must keep them longer');

/** The bullet the two new ones follow ("Drafts from a paper form"), by its last words. */
const PAPER_FORM_BULLET_END =
  'Anthropic deletes it within 30 days and does not use it to train its models, unless it must keep it longer to enforce its usage policy or as the law requires.';

const OLD_ANTHROPIC_ROW =
  "| Anthropic | Drafts a site's questions from a copy of the site's blank form, when the owner asks | A photo, PDF or text of the customer's blank form |";
const NEW_ANTHROPIC_ROW =
  "| Anthropic | Reads and drafts text for a site's setup, reads certificates of insurance, translates a site's own questions, and reads rows from old paper sign-in sheets, for the features the site uses | Copies of blank forms and what an owner tells us about their site; the site's own question wording; certificates of insurance; photos or PDFs of filled-out paper sign-in sheets, which can include visitors' names, companies, hosts and times |";

const DPA_S1_OLD = 'and documents such as certificates of insurance.';
const DPA_S1_NEW =
  'and documents such as certificates of insurance, and records the Customer uploads from paper sign-in sheets or its previous system.';

const DPA_4_OLD =
  '4. use only the subprocessors listed in the Privacy Policy, under written terms at least as protective as these, give Customer notice before adding or replacing one that handles Visitor Data, and remain responsible for them;';
const DPA_4_NEW =
  "4. use only the subprocessors listed in the Privacy Policy, under written terms at least as protective as these, give Customer notice before adding or replacing one that handles Visitor Data, or before an existing subprocessor starts handling Visitor Data in a new way, and remain responsible for them. Where a subprocessor uses AI to read or draft text for Customer, Processor will use it only under terms that do not allow it to train its models on Customer's data, and Visitor Data sent to it is deleted by that subprocessor under its standard retention terms, except where it must keep it to enforce its usage rules or as the law requires;";

const DPA_8_END_OLD = 'answering a written questionnaire at most once a year without charge.';
const DPA_8_END_NEW = 'answering a written questionnaire at most once a year without charge;';
const DPA_9 =
  '9. where Customer uses an AI feature, send to the AI subprocessor only what that feature needs; have a person confirm anything the AI reads from a document or sheet before it is saved; keep rows read from paper sign-in sheets labeled as scanned paper records, separate from visits signed in Entrisa; and never send screening answers to an AI subprocessor, or extract or store them from uploaded sheets.';

/** Replaces exactly one occurrence, so a change lands where it was approved or the test fails. */
function once(text: string, from: string, to: string): string {
  expect(text.split(from), from).toHaveLength(2);
  return text.replace(from, to);
}

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

describe('Privacy 2026-12-15', () => {
  it('is on file as published; Terms stay 2026-12-8', () => {
    // Privacy 2026-12-20 (decision 0113, chat alerts) is in force now, built on this one.
    expect(LEGAL_VERSIONS.terms).toBe('2026-12-8');
    expect(LEGAL_VERSIONS.dpa).toBe('2026-12-6');
    // The day it merged, in Mountain Time (Lowry, December 18).
    expect(versionLine('privacy', '2026-12-15')).toBe(
      '**Version 2026-12-15.** Effective date: December 18, 2026.',
    );
  });

  it('only fixes "it" to "them" twice in the sheets bullet, as approved', () => {
    expect(PRIVACY_SHEETS).not.toBe(PRIVACY_SHEETS_APPROVED);
    expect(
      PRIVACY_SHEETS.replace('use them to train', 'use it to train').replace(
        'must keep them longer',
        'must keep it longer',
      ),
    ).toBe(PRIVACY_SHEETS_APPROVED);
  });

  it('says once, in section 3, that visitor information does not train AI models: Entrisa in the sentence before, Anthropic in the new one', () => {
    expect(
      PRIVACY_S3_APPROVED.replace(
        'Entrisa does not use visitor information to train AI models, and Anthropic does not use it to train its models.',
        'Anthropic does not use visitor information to train its models.',
      ),
    ).toBe(PRIVACY_S3);
    const section3 = flat(
      /## 3\. [\s\S]*?(?=\n## 4\. )/.exec(legalSource('privacy', '2026-12-15'))?.[0] ?? '',
    );
    expect(section3.match(/Entrisa does not use visitor information to train/g)).toBeNull();
    expect(section3.match(/to train AI models/g)).toHaveLength(1);
    expect(
      section3.match(/Anthropic does not use visitor information to train its models/g),
    ).toHaveLength(1);
  });

  it('is 2026-12-14 with the section 3 sentences, the two section 4 bullets and the new Anthropic row, and nothing else', () => {
    let expected = flat(legalSource('privacy', '2026-12-14'));
    expected = once(
      expected,
      flat(versionLine('privacy', '2026-12-14')),
      versionLine('privacy', '2026-12-15'),
    );
    expected = once(expected, PRIVACY_S3_AFTER, `${PRIVACY_S3_AFTER} ${PRIVACY_S3}`);
    expected = once(
      expected,
      PAPER_FORM_BULLET_END,
      `${PAPER_FORM_BULLET_END} ${PRIVACY_COI} ${PRIVACY_SHEETS}`,
    );
    expected = once(expected, OLD_ANTHROPIC_ROW, NEW_ANTHROPIC_ROW);
    expect(flat(legalSource('privacy', '2026-12-15'))).toBe(expected);
  });

  it('puts each change in its section, keeps the table aligned, and adds no data-location, translation or nudges bullet', () => {
    const source = legalSource('privacy', '2026-12-15');
    const section = (n: number) =>
      new RegExp(`\\n## ${String(n)}\\. [^\\n]+\\n((?:(?!\\n## )[\\s\\S])*)`).exec(source)?.[1] ??
      '';
    // Section 3's first paragraph ends with the new sentences.
    const firstParagraph = flat(section(3).trim().split('\n\n')[0] ?? '');
    expect(firstParagraph.endsWith(PRIVACY_S3)).toBe(true);
    expect(flat(section(4))).toContain(`${PRIVACY_COI} ${PRIVACY_SHEETS}`);
    expect(flat(section(5))).toContain(NEW_ANTHROPIC_ROW);
    // Every row of the table is as wide as the header (prettier keeps it aligned).
    const rows = section(5)
      .split('\n')
      .filter((l) => l.startsWith('|'));
    expect(rows).toHaveLength(7);
    expect(new Set(rows.map((r) => r.length)).size).toBe(1);
    // Only the four changes: the bullets in section 4 are the old ones and these two.
    const bullets = (v?: string) =>
      [...legalSource('privacy', v).matchAll(/^- \*\*([^*]+)\*\*/gm)].map((m) => m[1]);
    const before = bullets('2026-12-14');
    const at = before.indexOf('Drafts from a paper form:') + 1;
    expect(bullets('2026-12-15')).toEqual([
      ...before.slice(0, at),
      'Reading certificates of insurance:',
      'Scanning old paper sign-in sheets:',
      ...before.slice(at),
    ]);
  });

  it('is still served at /privacy: 2026-12-20 keeps all of it', async () => {
    const res = await app.inject({ method: 'GET', url: '/privacy' });
    expect(res.statusCode).toBe(200);
    const text = res.body.replace(/\s+/g, ' ');
    expect(text).toContain('<strong>Reading certificates of insurance:</strong>');
    expect(text).toContain('<strong>Scanning old paper sign-in sheets:</strong>');
    expect(text).toContain(
      'Anthropic deletes the sheets it receives within 30 days and does not use them to train its models, unless it must keep them longer',
    );
    expect(text).toContain(
      'as described in section 4. Anthropic does not use visitor information to train its models.',
    );
    expect(text).toContain(
      '<td>Reads and drafts text for a site&#39;s setup, reads certificates of insurance, translates a site&#39;s own questions, and reads rows from old paper sign-in sheets, for the features the site uses</td>',
    );
  });
});

describe('DPA 2026-12-6', () => {
  it('is in force', () => {
    expect(versionLine('dpa')).toBe('**Version 2026-12-6.** Effective date: December 18, 2026.');
    // The same effective date as the Privacy Policy it refers to.
    expect(versionLine('dpa').split('Effective date:')[1]).toBe(
      versionLine('privacy', '2026-12-15').split('Effective date:')[1],
    );
  });

  it('is 2026-12-5 with the Visitor Data addition, clause 4 replaced and clause 9 added, and nothing else', () => {
    let expected = flat(legalSource('dpa', '2026-12-5'));
    expected = once(expected, flat(versionLine('dpa', '2026-12-5')), versionLine('dpa'));
    expected = once(expected, DPA_S1_OLD, DPA_S1_NEW);
    expected = once(expected, DPA_4_OLD, DPA_4_NEW);
    expected = once(expected, DPA_8_END_OLD, `${DPA_8_END_NEW} ${DPA_9}`);
    expect(flat(legalSource('dpa'))).toBe(expected);
  });

  it('is served at /dpa', async () => {
    const res = await app.inject({ method: 'GET', url: '/dpa' });
    expect(res.statusCode).toBe(200);
    const text = res.body.replace(/\s+/g, ' ');
    expect(text).toContain('Version 2026-12-6.');
    expect(text).toContain(
      'or before an existing subprocessor starts handling Visitor Data in a new way',
    );
    expect(text).toContain('where Customer uses an AI feature, send to the AI subprocessor only');
  });
});

describe('the AI wording', () => {
  it('never promises what Anthropic does not: no zero retention, never stored, deleted immediately', () => {
    for (const doc of ['privacy', 'dpa'] as const) {
      const text = flat(legalSource(doc)).toLowerCase();
      for (const phrase of [
        'zero retention',
        'zero data retention',
        'never stored',
        'deleted immediately',
        'verifies',
        'guarantees',
        'reads perfectly',
      ])
        expect(text, `${doc}: ${phrase}`).not.toContain(phrase);
    }
  });
});
