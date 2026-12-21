// Privacy 2026-12-20 (decision 0113): the chat alerts bullet Lowry approved on
// December 20, 2026, word for word, after "Webhooks." in the list of places a
// site can send its information, and nothing else. Terms and DPA unchanged.
import { LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { legalSource } from '../../src/site/pages.ts';
import { runtimeDatabase } from '../support/db.ts';

/** The words read as one line, as a reader sees them. */
const flat = (s: string) => s.replace(/\s+/g, ' ').replace(/-{3,}/g, '---');
const versionLine = (v?: string) =>
  /\*\*Version [^*]+\.\*\* Effective date: [A-Z][a-z]+ \d{1,2}, \d{4}\./.exec(
    legalSource('privacy', v),
  )?.[0] ?? '';

const CHAT_ALERTS =
  "- **Chat alerts.** If a site connects a Slack, Microsoft Teams or Google Chat channel, Entrisa posts its host alerts there: the visitor's name and company, visitor type, the host's name, the site and the time, and any certificate note. Anyone who can read that channel can see them, and what happens to them there is up to the site and that service. Screening answers, why someone was stopped, signatures, documents, and visitors' phone numbers and email addresses are never sent.";
const WEBHOOKS_END =
  'What happens to it there is up to the site. Screening answers are never sent.';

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

describe('Privacy 2026-12-20', () => {
  it('is in force, effective December 20, 2026; Terms and DPA unchanged', () => {
    expect(LEGAL_VERSIONS).toEqual({ terms: '2026-12-8', privacy: '2026-12-20', dpa: '2026-12-6' });
    expect(versionLine()).toBe('**Version 2026-12-20.** Effective date: December 20, 2026.');
  });

  it('is 2026-12-15 with the chat alerts bullet after Webhooks, and nothing else', () => {
    const before = flat(legalSource('privacy', '2026-12-15'));
    expect(before.split(flat(versionLine('2026-12-15')))).toHaveLength(2);
    expect(before.split(WEBHOOKS_END)).toHaveLength(2);
    const expected = before
      .replace(flat(versionLine('2026-12-15')), versionLine())
      .replace(WEBHOOKS_END, `${WEBHOOKS_END} ${CHAT_ALERTS}`);
    expect(flat(legalSource('privacy'))).toBe(expected);
  });

  it('puts the bullet right after Webhooks in the list of places a site can send its information', () => {
    const bullets = [...legalSource('privacy').matchAll(/^- \*\*([^*]+)\*\*/gm)].map((m) => m[1]);
    const at = bullets.indexOf('Webhooks.');
    expect(at).toBeGreaterThanOrEqual(0);
    expect(bullets[at + 1]).toBe('Chat alerts.');
  });

  it('is served at /privacy', async () => {
    const res = await app.inject({ method: 'GET', url: '/privacy' });
    expect(res.statusCode).toBe(200);
    const text = res.body.replace(/\s+/g, ' ');
    expect(text).toContain('Version 2026-12-20.');
    expect(text).toContain('Effective date: December 20, 2026.');
    expect(text).toContain('<strong>Chat alerts.</strong>');
    expect(text).toContain(
      'Screening answers, why someone was stopped, signatures, documents, and visitors&#39; phone numbers and email addresses are never sent.',
    );
  });
});
