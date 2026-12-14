// The visitor-entry procedure template (decision 0031): the merge, the plain
// text and the Word file all come from one template, and say nothing Entrisa
// cannot stand behind.
import { strFromU8, unzipSync } from 'fflate';
import {
  mergeProcedure,
  procedureBlocks,
  procedureFields,
  procedurePlainText,
  TEMPLATE,
  templateFields,
  type ProcedureData,
} from '@app/shared/procedure';
import { describe, expect, it } from 'vitest';
import { procedureDocx } from '../../src/procedure/docx.ts';

const site: ProcedureData = {
  organizationName: 'Acme & Sons <Foods>',
  locationName: 'Plant 1',
  today: 'December 8, 2026',
  visitorTypes: [
    {
      name: 'Visitor',
      agreementTitles: ['Food safety rules', 'Confidentiality'],
      questionCount: 3,
      screeningCount: 2,
      asksInsurance: false,
    },
    {
      name: 'Contractor',
      agreementTitles: ['Contractor rules'],
      questionCount: 1,
      screeningCount: 0,
      asksInsurance: true,
    },
  ],
  hostCount: 2,
  retentionYears: 2,
  expiredDocuments: 'warn',
  autoSignOutHours: 12,
  hasTablet: true,
  agreementCount: 3,
  agreementsWithSpanish: 3,
};

describe('the template', () => {
  it('uses only fields that Entrisa can fill', () => {
    const known = Object.keys(procedureFields(site));
    expect(templateFields().filter((f) => !known.includes(f))).toEqual([]);
  });

  it('makes no claim of compliance or certification', () => {
    // Plants adopt it for their own program; Entrisa names no standard (decision 0031).
    expect(TEMPLATE).not.toMatch(/\b(SQF|BRC|BRCGS|FSMA|OSHA|HACCP|GFSI|ISO|FDA|21 CFR)\b/i);
    expect(TEMPLATE).not.toMatch(/\b(complian(t|ce with)|certified|guarantee)/i);
  });

  it('says what a visitor gives: a name, an email or phone, optionally a company (decision 0044)', () => {
    expect(TEMPLATE).toContain(
      '2. They give their name, an email or phone (at least one), optionally their company, and the person they are here to see.',
    );
    expect(TEMPLATE).not.toContain('if they choose');
  });

  it('opens with the adapt-and-review note', () => {
    expect(TEMPLATE).toContain(
      '> Template to adapt to your site. Review against your own program and audit standard.',
    );
  });

  it('keeps a [bracket] for what Entrisa does not do', () => {
    for (const gap of ['escort', 'paper backup', 'permits', 'training', 'employees']) {
      expect(TEMPLATE.toLowerCase(), gap).toContain(gap);
    }
    expect(TEMPLATE.match(/\[[^\]]+\]/g)?.length).toBeGreaterThan(15);
  });
});

describe('merging a site into it', () => {
  const merged = mergeProcedure(site);

  it('leaves no {{field}} behind and keeps every [bracket]', () => {
    expect(merged).not.toMatch(/\{\{|\}\}/);
    expect(merged.match(/\[[^\]]+\]/g)?.length).toBeGreaterThan(15);
  });

  it('writes the site, the types and the setting in', () => {
    expect(merged).toContain('Acme & Sons <Foods>');
    expect(merged).toContain('Visitor and Contractor');
    expect(merged).toContain(
      '- Visitor: signs Food safety rules and Confidentiality; answers 3 questions (2 can stop entry).',
    );
    expect(merged).toContain('Retention: 2 years from the visit.');
    expect(merged).toContain('closed automatically after 12 hours');
    expect(merged).toContain('(2 people)');
    expect(merged).toContain('A tablet at [place]');
  });

  it('follows the settings', () => {
    const block = mergeProcedure({
      ...site,
      expiredDocuments: 'block',
      retentionYears: 1,
      hostCount: 0,
      hasTablet: false,
    });
    expect(block).toContain('sign-in stops with a message to contact staff');
    expect(block).toContain('Retention: 1 year from the visit.');
    expect(block).toContain('No host list is set up');
    expect(block).toContain('No tablet is set up');
    expect(merged).toContain('flags it for staff');
  });

  it('says so when a visitor type asks for no document, or has no Spanish', () => {
    const plain = mergeProcedure({
      ...site,
      visitorTypes: site.visitorTypes.map((t) => ({
        ...t,
        asksInsurance: false,
      })),
      agreementsWithSpanish: 1,
    });
    expect(plain).toContain('No visitor type is asked for a document today.');
    expect(plain).toContain('1 of 3 agreements have Spanish wording');
  });

  it('refuses a field it cannot fill', () => {
    expect(() => mergeProcedure(site, 'Hello {{nope}}')).toThrow(/unknown field/);
  });

  it('copies as plain text with no markup', () => {
    const text = procedurePlainText(merged);
    expect(text).not.toMatch(/^#|\*\*|\{\{/m);
    expect(text).toContain('1. PURPOSE');
    expect(text).toContain('• ');
  });
});

describe('the Word file', () => {
  const files = unzipSync(procedureDocx(mergeProcedure(site)));
  const document = strFromU8(files['word/document.xml'] ?? new Uint8Array());

  it('is a docx package', () => {
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml',
    ]);
  });

  it('has the same text, with markup characters escaped', () => {
    expect(document).toContain('Acme &amp; Sons &lt;Foods&gt;');
    expect(document).not.toMatch(/\{\{|<Foods>/);
    // Paragraph by paragraph, the file says what the merged text says.
    const unescape = (t: string) =>
      t
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&');
    const written = [...document.matchAll(/<w:p>(.*?)<\/w:p>/g)].map((p) =>
      unescape([...(p[1] ?? '').matchAll(/<w:t[^>]*>(.*?)<\/w:t>/g)].map((t) => t[1]).join('')),
    );
    const expected = procedureBlocks(mergeProcedure(site)).map((b) =>
      b.kind === 'bullet' ? `•\t${b.text}` : b.kind === 'number' ? `${b.n}.\t${b.text}` : b.text,
    );
    expect(written).toEqual(expected);
  });

  it('highlights what the plant fills in', () => {
    expect((document.match(/w:highlight/g) ?? []).length).toBe(
      mergeProcedure(site).match(/\[[^\]]*\]/g)?.length,
    );
  });
});
