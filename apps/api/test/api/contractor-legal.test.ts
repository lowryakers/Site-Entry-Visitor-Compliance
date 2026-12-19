// Privacy 2026-12-14 (decision 0099): the contractor-reminder line as Lowry
// approved it on 2026-12-18, and nothing else. The new file is 2026-12-13 with
// exactly that line, so a stray edit fails here.
import { LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { legalSource } from '../../src/site/pages.ts';
import { runtimeDatabase } from '../support/db.ts';

/** The approved line, word for word, as the file wraps it. */
const LINE = `
If a contractor's certificate of insurance on file with a site is about to
expire, we may email the contractor, on the site's behalf, a reminder with a
single-use link to upload the new certificate; the email has a link to stop
these reminders from that site.
`;
const AFTER = 'not use visitor information for advertising or to train AI models.\n';
const flat = (s: string) => s.replace(/\s+/g, ' ');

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

// Privacy 2026-12-15 (decision 0108) is in force now, built on this one; 2026-12-14
// stays on file as published, and /privacy still serves the line.
const privacy14 = () => legalSource('privacy', '2026-12-14');

describe('Privacy 2026-12-14', () => {
  it('is on file as published, effective December 18, 2026, and a later version is in force', () => {
    expect(LEGAL_VERSIONS.privacy).not.toBe('2026-12-14');
    expect(privacy14()).toContain('**Version 2026-12-14.** Effective date: December 18, 2026.');
  });

  it('is 2026-12-13 with the one line in section 3, and nothing else', () => {
    const from = legalSource('privacy', '2026-12-13').replace(
      '**Version 2026-12-13.** Effective date: December 18, 2026.',
      '**Version 2026-12-14.** Effective date: December 18, 2026.',
    );
    expect(from.split(AFTER)).toHaveLength(2);
    expect(privacy14()).toBe(from.replace(AFTER, `${AFTER}${LINE}`));
    // Section 3 is "How information is used".
    const at = privacy14().indexOf(LINE);
    expect(privacy14().slice(0, at)).toMatch(/## 3\. How information is used(?:(?!\n## )[\s\S])*$/);
  });

  it('is served at /privacy with the line', async () => {
    const res = await app.inject({ method: 'GET', url: '/privacy' });
    expect(res.statusCode).toBe(200);
    expect(flat(res.body)).toContain(flat(LINE.trim()).replaceAll("'", '&#39;'));
  });
});
