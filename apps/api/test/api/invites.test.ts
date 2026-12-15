// Pre-registration invites (decision 0088): staff invite a visitor; the visitor
// gives details, signs and adds a certificate on the invite page; at the gate
// the screening questions are asked fresh and the visit takes the invite's
// signatures as its own, marked as signed before arrival. The invite ends the
// day after its date.
import { createHash } from 'node:crypto';
import * as invites from '@app/shared';
import {
  EntryConfig,
  ErrorResponse,
  InviteCheckResponse,
  InviteList,
  InvitePage,
  InviteSubmitResponse,
  InviteSummary,
  SignInResponse,
  VisitDetail,
  type EntryVisitorType,
  type InviteSubmitRequest,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../src/db/database.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { redactPathSecrets } from '../../src/leads/routes.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
import { answersFor, typeByKey } from '../support/sign-in.ts';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

let db: Database;
let app: FastifyInstance;
let admin: pg.Client;

// The nightly purge works across every organization: this file has its own database.
isolatedDatabase('invites');

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await admin.end();
  await closeOutbox();
});

const send = (
  method: 'GET' | 'POST',
  url: string,
  payload?: object,
  cookie?: string,
): Promise<LightMyRequestResponse> =>
  app.inject({
    method,
    url,
    headers: { ...fromOurSite, ...(cookie ? { cookie } : {}) },
    remoteAddress: nextIp(),
    ...(payload ? { payload } : {}),
  });
const code = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;

let n = 0;
const uniqueEmail = () => `visitor-${Date.now()}-${++n}@example.com`;

/** Today in the site's zone (every test site is in Denver). */
const denverToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(new Date());

const configOf = async (entryToken: string) =>
  EntryConfig.parse((await send('GET', `/api/entry/${entryToken}`)).json());

/** A food plant: its contractor has screening questions, three agreements and a certificate. */
async function foodPlant(): Promise<{ site: SignedUp; contractor: EntryVisitorType }> {
  const site = await signUpAndSignIn(app, 'Invite Foods', 'food_plant');
  return { site, contractor: typeByKey(await configOf(site.entryToken), 'contractor') };
}

async function invite(site: SignedUp, type: EntryVisitorType, email = uniqueEmail()) {
  const res = await send(
    'POST',
    '/api/staff/invites',
    { name: 'Ana María Ruiz', email, visitorTypeId: type.id, visitOn: denverToday() },
    site.cookie,
  );
  expect(res.statusCode, res.body).toBe(200);
  const summary = InviteSummary.parse(res.json());
  const sent = (await emailsTo(email)).filter((e) => e.template === 'visitor_invite');
  expect(sent).toHaveLength(1);
  const link = String(sent[0]?.data.link);
  const token = new URL(link).pathname.split('/').at(-1) ?? '';
  return { summary, email, token, link };
}

const signAll = (type: EntryVisitorType): InviteSubmitRequest['signatures'] =>
  type.agreements.map((a) => ({
    revisionId: a.revisionId,
    contentHash: a.contentHash.en ?? '',
    signedName: 'Ana María Ruiz',
  }));

async function submit(
  token: string,
  type: EntryVisitorType,
  extra: Partial<InviteSubmitRequest> = {},
) {
  return send('POST', `/api/invites/${token}`, {
    language: 'en',
    person: { firstName: 'Ana María', lastName: 'Ruiz', company: 'Ruiz Electric' },
    signatures: signAll(type),
    documents: [{ kind: 'insurance', expiresOn: '2099-12-31', data: PNG.toString('base64') }],
    ...extra,
  });
}

/** What the phone sends at the gate after "Welcome back": answers and Sign in, nothing signed. */
function gateSignIn(
  type: EntryVisitorType,
  email: string,
  token: string,
  documentToken?: string,
): SignInRequest {
  return {
    visitorTypeId: type.id,
    language: 'en',
    person: { firstName: 'Ana María', lastName: 'Ruiz', email, company: 'Ruiz Electric' },
    answers: answersFor(type),
    signatures: [],
    documents: documentToken ? [{ kind: 'insurance', token: documentToken }] : [],
    inviteToken: token,
  };
}

async function readyInvite() {
  const { site, contractor } = await foodPlant();
  const made = await invite(site, contractor);
  const res = await submit(made.token, contractor);
  expect(res.statusCode, res.body).toBe(200);
  const ready = InviteSubmitResponse.parse(res.json());
  return { site, contractor, ...made, ready };
}

describe('staff send an invite', () => {
  it('emails a link and keeps only its hash', async () => {
    const { site, contractor } = await foodPlant();
    const { token, summary, link, email } = await invite(site, contractor);
    expect(link).toMatch(/\/i\/[A-Za-z0-9_-]{16,64}$/);
    expect(summary).toMatchObject({ name: 'Ana María Ruiz', status: 'sent', email });
    const { rows } = await admin.query<Record<string, unknown>>(
      'SELECT * FROM invites WHERE id = $1',
      [summary.id],
    );
    const row = rows[0] ?? {};
    expect(row.token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({ first_name: 'Ana María', last_name: 'Ruiz' });
    // The host is the person inviting, by name: the owner is not on the host list.
    expect(row.host_name).toBe('Sam Lee');
  });

  it('lists the invite for the site, with the form’s visitor types', async () => {
    const { site, contractor } = await foodPlant();
    const { summary } = await invite(site, contractor);
    const list = InviteList.parse(
      (await send('GET', '/api/staff/invites', undefined, site.cookie)).json(),
    );
    expect(list.invites.map((i) => i.id)).toContain(summary.id);
    expect(list.visitorTypes.map((t) => t.id)).toContain(contractor.id);
    expect(list.today).toBe(denverToday());
  });

  it('refuses a day in the past', async () => {
    const { site, contractor } = await foodPlant();
    const res = await send(
      'POST',
      '/api/staff/invites',
      {
        name: 'Ana Ruiz',
        email: uniqueEmail(),
        visitorTypeId: contractor.id,
        visitOn: '2020-01-01',
      },
      site.cookie,
    );
    expect(res.statusCode).toBe(400);
  });

  it('writes the email in plain words, in either language, with the link', () => {
    const data = {
      link: 'https://entrisa.example/i/abcdefghijklmnopqrstuvwx',
      name: 'Ana',
      organizationName: 'Acme',
      locationName: 'Plant 1',
      day: 'Friday, December 18',
      invitedBy: 'Sam Lee',
    };
    for (const language of ['en', 'es'] as const) {
      const email = renderEmail('visitor_invite', data, language);
      expect(email.text).toContain(data.link);
      expect(email.cta?.label).toBeTruthy();
    }
    expect(renderEmail('visitor_invite', data, 'es').text).toContain('preguntas de salud');
  });

  it('keeps an invite link out of the request log', () => {
    expect(redactPathSecrets('/i/abcdefghijklmnopqrstuvwx')).toBe('/i/[redacted]');
    expect(redactPathSecrets('/api/invites/abcdefghijklmnopqrstuvwx/logo')).toBe(
      '/api/invites/[redacted]/logo',
    );
  });
});

describe('the invite page', () => {
  it('shows the agreements and documents, never the screening questions', async () => {
    const { site, contractor } = await foodPlant();
    const { token } = await invite(site, contractor);
    const res = await send('GET', `/api/invites/${token}`);
    expect(res.statusCode).toBe(200);
    const page = InvitePage.parse(res.json());
    if (page.state !== 'open') throw new Error('not open');
    expect(page.visitorType.agreements.map((a) => a.revisionId)).toEqual(
      contractor.agreements.map((a) => a.revisionId),
    );
    expect(page.visitorType.documents).toEqual(['insurance']);
    // Not one question's key or wording reaches the page.
    expect(res.body).not.toContain('"questions"');
    for (const q of contractor.questions) {
      expect(res.body).not.toContain(`"${q.key}"`);
      expect(res.body).not.toContain(q.label.en);
    }
  });

  it('takes no answers: a request with one is refused', async () => {
    const { site, contractor } = await foodPlant();
    const { token } = await invite(site, contractor);
    const res = await send('POST', `/api/invites/${token}`, {
      language: 'en',
      person: { firstName: 'Ana', lastName: 'Ruiz' },
      signatures: signAll(contractor),
      answers: answersFor(contractor),
    });
    expect(res.statusCode).toBe(400);
  });

  it('needs every agreement signed', async () => {
    const { site, contractor } = await foodPlant();
    const { token } = await invite(site, contractor);
    const res = await submit(token, contractor, { signatures: signAll(contractor).slice(1) });
    expect(res.statusCode).toBe(400);
  });

  it('records the signatures and the certificate, and gives the phone the certificate’s token', async () => {
    const { ready, summary, token, contractor } = await readyInvite();
    expect(ready.documents.map((d) => [d.kind, d.expiresOn])).toEqual([
      ['insurance', '2099-12-31'],
    ]);
    expect(ready.documents[0]?.token).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    const { rows } = await admin.query<{ agreement_revision_id: string; signed_name: string }>(
      'SELECT agreement_revision_id, signed_name FROM invite_signatures WHERE invite_id = $1',
      [summary.id],
    );
    expect(rows.map((r) => r.agreement_revision_id).sort()).toEqual(
      contractor.agreements.map((a) => a.revisionId).sort(),
    );
    const page = InvitePage.parse((await send('GET', `/api/invites/${token}`)).json());
    expect(page.state === 'open' && page.ready).toBe(true);
  });
});

describe('at the gate', () => {
  it('takes the invite’s signatures as the visit’s own, the same record as signing on site, marked before arrival', async () => {
    const { site, contractor, token, email, ready, summary } = await readyInvite();
    const check = InviteCheckResponse.parse(
      (
        await send('POST', `/api/entry/${site.entryToken}/invite`, {
          token,
          visitorTypeId: contractor.id,
        })
      ).json(),
    );
    expect(check.state).toBe('open');
    expect(check.covered.map((c) => c.revisionId).sort()).toEqual(
      contractor.agreements.map((a) => a.revisionId).sort(),
    );

    const res = await send(
      'POST',
      `/api/entry/${site.entryToken}/visits`,
      gateSignIn(contractor, email, token, ready.documents[0]?.token),
    );
    expect(res.statusCode, res.body).toBe(200);
    const signed = SignInResponse.parse(res.json());
    if (signed.outcome !== 'signed_in') throw new Error('not signed in');

    const { rows: visits } = await admin.query<{ id: string; signed_in_at: Date }>(
      'SELECT v.id, v.signed_in_at FROM visits v JOIN invites i ON i.visit_id = v.id WHERE i.id = $1',
      [summary.id],
    );
    const visit = visits[0];
    if (!visit) throw new Error('the invite did not become the visit');
    const { rows: copies } = await admin.query<{
      agreement_revision_id: string;
      signed_at: Date;
      signed_before_arrival: boolean;
      content_sha256: string;
    }>('SELECT * FROM signatures WHERE visit_id = $1', [visit.id]);
    const { rows: originals } = await admin.query<{
      agreement_revision_id: string;
      signed_at: Date;
      content_sha256: string;
    }>('SELECT * FROM invite_signatures WHERE invite_id = $1', [summary.id]);
    expect(copies).toHaveLength(contractor.agreements.length);
    for (const c of copies) {
      const o = originals.find((x) => x.agreement_revision_id === c.agreement_revision_id);
      expect(c.signed_before_arrival).toBe(true);
      expect(c.signed_at.getTime()).toBe(o?.signed_at.getTime());
      expect(c.content_sha256).toBe(o?.content_sha256);
      expect(c.signed_at.getTime()).toBeLessThanOrEqual(visit.signed_in_at.getTime());
    }

    // Staff see them in the visit's own signatures, as any signature, marked.
    const detail = VisitDetail.parse(
      (await send('GET', `/api/staff/visits/${visit.id}`, undefined, site.cookie)).json(),
    );
    expect(detail.signatures).toHaveLength(contractor.agreements.length);
    expect(detail.signatures.every((s) => s.beforeArrival)).toBe(true);
    expect(detail.covered).toEqual([]);

    // Used: the link and the gate both refuse it now.
    const page = InvitePage.parse((await send('GET', `/api/invites/${token}`)).json());
    expect(page.state).toBe('arrived');
    const again = await send(
      'POST',
      `/api/entry/${site.entryToken}/visits`,
      gateSignIn(contractor, email, token),
    );
    expect(again.statusCode).toBe(410);
    expect(code(again)).toBe('invite_ended');
  });

  it('asks the screening questions at the gate, and keeps no screening answer', async () => {
    const { site, contractor, token, email, summary } = await readyInvite();
    const screening = contractor.questions.filter(
      (q) => q.type === 'yes_no' && q.allowedAnswer !== undefined,
    );
    expect(screening.length).toBeGreaterThan(0);

    // No answers at all: refused. The invite answered nothing for them.
    const none = await send('POST', `/api/entry/${site.entryToken}/visits`, {
      ...gateSignIn(contractor, email, token),
      answers: {},
    });
    expect(none.statusCode).toBe(400);

    // A screening answer that stops entry stops it, invite or not; the invite stays open.
    const [stop] = screening;
    if (!stop || stop.type !== 'yes_no') throw new Error('no screening question');
    const stopped = await send('POST', `/api/entry/${site.entryToken}/visits`, {
      ...gateSignIn(contractor, email, token),
      answers: {
        ...answersFor(contractor),
        [stop.key]: stop.allowedAnswer === 'no' ? 'yes' : 'no',
      },
    });
    expect(SignInResponse.parse(stopped.json()).outcome).toBe('blocked');
    const page = InvitePage.parse((await send('GET', `/api/invites/${token}`)).json());
    expect(page.state).toBe('open');

    // Passing: signed in, and the record holds the result, never the answer.
    const ok = await send(
      'POST',
      `/api/entry/${site.entryToken}/visits`,
      gateSignIn(contractor, email, token),
    );
    expect(ok.statusCode, ok.body).toBe(200);
    const { rows } = await admin.query<{
      answers: { key: string; answer: string | null; screening?: string }[];
    }>('SELECT v.answers FROM visits v JOIN invites i ON i.visit_id = v.id WHERE i.id = $1', [
      summary.id,
    ]);
    const answers = rows[0]?.answers ?? [];
    for (const q of screening) {
      expect(answers.find((a) => a.key === q.key)).toMatchObject({
        answer: null,
        screening: 'passed',
      });
    }
    // Nothing of the invite has anywhere to keep an answer.
    const { rows: columns } = await admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name IN ('invites', 'invite_signatures')`,
    );
    expect(
      columns.map((c) => c.column_name).filter((c) => /answer|question|screen/.test(c)),
    ).toEqual([]);
    // Nor did any audit entry about the invite or the refusal record one.
    const { rows: audit } = await admin.query<{ data: unknown }>(
      `SELECT data FROM audit_log WHERE subject_id = $1 OR action = 'visit.blocked'`,
      [summary.id],
    );
    for (const a of audit) expect(JSON.stringify(a.data)).not.toMatch(/"(yes|no)"/);
  });

  it('refuses an invite at another customer’s poster, and the phone keeps it', async () => {
    const { token, email } = await readyInvite();
    const other = await foodPlant();
    const check = InviteCheckResponse.parse(
      (
        await send('POST', `/api/entry/${other.site.entryToken}/invite`, {
          token,
          visitorTypeId: other.contractor.id,
        })
      ).json(),
    );
    expect(check.state).toBe('other_site');
    const elsewhere = await send(
      'POST',
      `/api/entry/${other.site.entryToken}/visits`,
      gateSignIn(other.contractor, email, token),
    );
    expect(elsewhere.statusCode).toBe(410);
  });

  it('refuses someone else’s email', async () => {
    const { site, contractor, token } = await readyInvite();
    const res = await send(
      'POST',
      `/api/entry/${site.entryToken}/visits`,
      gateSignIn(contractor, uniqueEmail(), token),
    );
    expect(res.statusCode).toBe(410);
    expect(code(res)).toBe('invite_ended');
  });
});

describe('an invite ends the day after its date', () => {
  /** Every way an invite is used, each of which an ended invite refuses. */
  const uses = (site: SignedUp, type: EntryVisitorType, token: string, email: string) => ({
    'the page says it ended': async () => {
      const page = InvitePage.parse((await send('GET', `/api/invites/${token}`)).json());
      expect(page.state).not.toBe('open');
    },
    'the details are refused': async () => {
      const res = await submit(token, type);
      expect(res.statusCode).toBe(410);
      expect(code(res)).toBe('invite_ended');
    },
    'an upload is refused': async () => {
      const res = await send('POST', `/api/invites/${token}/uploads`, {
        kind: 'insurance',
        expiresOn: '2099-12-31',
        contentType: 'image/png',
        size: PNG.length,
        sha256: createHash('sha256').update(PNG).digest('hex'),
      });
      expect(res.statusCode).toBe(410);
    },
    'the gate’s check says ended': async () => {
      const res = await send('POST', `/api/entry/${site.entryToken}/invite`, {
        token,
        visitorTypeId: type.id,
      });
      expect(InviteCheckResponse.parse(res.json()).state).toBe('ended');
    },
    'the sign-in is refused': async () => {
      const res = await send(
        'POST',
        `/api/entry/${site.entryToken}/visits`,
        gateSignIn(type, email, token),
      );
      expect(res.statusCode).toBe(410);
      expect(code(res)).toBe('invite_ended');
    },
  });

  it('still works on the day after its date', async () => {
    const { site, contractor, token, email, summary } = await readyInvite();
    await admin.query(`UPDATE invites SET visit_on = $2::date - 1 WHERE id = $1`, [
      summary.id,
      denverToday(),
    ]);
    const res = await send(
      'POST',
      `/api/entry/${site.entryToken}/visits`,
      gateSignIn(contractor, email, token),
    );
    expect(res.statusCode, res.body).toBe(200);
  });

  for (const [why, end] of [
    [
      'two days after its date',
      (id: string) =>
        admin.query(`UPDATE invites SET visit_on = $2::date - 2 WHERE id = $1`, [
          id,
          denverToday(),
        ]),
    ],
    ['canceled by staff', null],
  ] as const) {
    it(`refuses every use once ${why}`, async () => {
      const { site, contractor, token, email, summary } = await readyInvite();
      if (end) await end(summary.id);
      else {
        const res = await send(
          'POST',
          `/api/staff/invites/${summary.id}/cancel`,
          undefined,
          site.cookie,
        );
        expect(InviteSummary.parse(res.json()).status).toBe('canceled');
      }
      for (const [name, check] of Object.entries(uses(site, contractor, token, email))) {
        await expect(check(), name).resolves.toBeUndefined();
      }
    });
  }

  it('is listed as ended for staff', async () => {
    const { site, summary } = await readyInvite();
    await admin.query(`UPDATE invites SET visit_on = $2::date - 1 WHERE id = $1`, [
      summary.id,
      denverToday(),
    ]);
    const list = InviteList.parse(
      (await send('GET', '/api/staff/invites', undefined, site.cookie)).json(),
    );
    expect(list.invites.find((i) => i.id === summary.id)?.status).toBe('ready');
    await admin.query(`UPDATE invites SET visit_on = $2::date - 2 WHERE id = $1`, [
      summary.id,
      denverToday(),
    ]);
    const later = InviteList.parse(
      (await send('GET', '/api/staff/invites', undefined, site.cookie)).json(),
    );
    // Older than yesterday is off the list.
    expect(later.invites.find((i) => i.id === summary.id)).toBeUndefined();
  });
});

describe('retention', () => {
  it('purges an unused invite and what was signed through it 90 days after its date; keeps a used one with its visit', async () => {
    const unused = await readyInvite();
    const used = await readyInvite();
    const res = await send(
      'POST',
      `/api/entry/${used.site.entryToken}/visits`,
      gateSignIn(used.contractor, used.email, used.token),
    );
    expect(res.statusCode, res.body).toBe(200);
    await admin.query(`UPDATE invites SET visit_on = current_date - 91 WHERE id = ANY($1)`, [
      [unused.summary.id, used.summary.id],
    ]);
    await admin.query('SELECT app.purge_expired_records()');
    const { rows } = await admin.query<{ id: string }>(
      'SELECT id FROM invites WHERE id = ANY($1)',
      [[unused.summary.id, used.summary.id]],
    );
    expect(rows.map((r) => r.id)).toEqual([used.summary.id]);
    const { rows: sigs } = await admin.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM invite_signatures WHERE invite_id = $1',
      [unused.summary.id],
    );
    expect(sigs[0]?.n).toBe(0);
  });
});

describe('contracts', () => {
  // A rule for every invite contract, including ones added later: none has a
  // field for a screening answer or question (decision 0021).
  it('no invite contract carries answers or questions', () => {
    const banned = /^(answers?|questions?|screening)$/i;
    const keysOf = (schema: unknown, seen = new Set<unknown>()): string[] => {
      if (!(schema instanceof z.ZodType) || seen.has(schema)) return [];
      seen.add(schema);
      const def = (schema as unknown as { def: Record<string, unknown> }).def;
      const out: string[] = [];
      if (def.shape && typeof def.shape === 'object')
        for (const [k, v] of Object.entries(def.shape as Record<string, unknown>))
          out.push(k, ...keysOf(v, seen));
      for (const key of ['element', 'innerType', 'in', 'out', 'schema'])
        out.push(...keysOf(def[key], seen));
      for (const key of ['options', 'items'])
        if (Array.isArray(def[key]))
          for (const o of def[key] as unknown[]) out.push(...keysOf(o, seen));
      return out;
    };
    const inviteSchemas = Object.entries(invites).filter(
      ([name, v]) => name.startsWith('Invite') && v instanceof z.ZodType,
    );
    expect(inviteSchemas.length).toBeGreaterThan(5);
    for (const [name, schema] of inviteSchemas) {
      const keys = keysOf(schema);
      expect(
        keys.filter((k) => banned.test(k)),
        name,
      ).toEqual([]);
    }
  });
});
