// Reading a contractor's certificate of insurance (decision 0109), with the
// fake reader only: no request leaves the machine. What was read is shown to
// the person who uploads it and never used until a person confirms it; the
// document's own expiration date is always the one the person gave; a reading
// that fails, is refused, slow or capped is nothing, and the person types the
// date as before; anything that looks like a screening answer is dropped; and
// what was read goes with the document.
import {
  CertificateReadingResponse,
  CertificateReview,
  EntryConfig,
  SignInResponse,
  VisitDetail,
  VisitSummaries,
  type CertificateDetailsInput,
  type CertificateReading,
  type VisitDocument,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_CAP_DEFAULTS, type AiCaps } from '../../src/ai/caps.ts';
import {
  AI_FILE_IS_DATA,
  AiUnavailable,
  fakeAiReader,
  fakeAiReply,
  type AiReply,
  type AiRequest,
} from '../../src/ai/reader.ts';
import { createAiService } from '../../src/ai/service.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { queueContractorCertificateEmails } from '../../src/domain/certificate-links.ts';
import {
  COI_INSTRUCTION,
  COI_SYSTEM,
  parseCertificateReply,
} from '../../src/domain/certificate-reading.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer, DEFAULT_PUBLIC_URL } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

// The purges work across every organization: this file has its own database.
isolatedDatabase('certificate_reading');

let db: Database;
let admin: pg.Client;
let app: FastifyInstance;
/** The fake's answer for the next reading; each test sets its own. */
let answer: (request: AiRequest) => string | AiReply = fakeAiReply;
/** The caps the service reads on every call; a test lowers one and puts it back. */
const caps: AiCaps = { ...AI_CAP_DEFAULTS };
const reader = fakeAiReader((r) => answer(r));

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  const ai = createAiService({ reader, caps, timeoutMs: 2_000 });
  app = await buildServer({ db, logLevel: 'silent', ai });
});
afterAll(async () => {
  await app.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

// ── Made-up files and replies ───────────────────────────────────────────────

let files = 0;
/** A made-up PDF, different bytes each time (a reading is tied to its bytes). */
const pdf = (marker = '') =>
  Buffer.from(`%PDF-1.4\n% made-up certificate ${String(++files)} ${marker}\n%%EOF\n`);
const b64 = (b: Buffer) => b.toString('base64');

const clear = (value: string) => ({ value, legibility: 'clear' });
const unclear = { value: null, legibility: 'unclear' };
const missing = { value: null, legibility: 'missing' };
const reply = (over: Record<string, unknown> = {}, coverages?: unknown[]) =>
  JSON.stringify({
    insured: clear('Made-up Mechanical LLC'),
    insurer: clear('Made-up Mutual Insurance'),
    coverages: coverages ?? [
      {
        type: clear('General liability'),
        policyNumber: clear('GL-1234'),
        effectiveOn: clear('2026-07-01'),
        expiresOn: clear('2031-06-30'),
      },
      {
        type: clear('Workers compensation'),
        policyNumber: clear('WC-5678'),
        effectiveOn: clear('2026-07-01'),
        expiresOn: clear('2031-07-31'),
      },
    ],
    ...over,
  });

// ── Helpers ─────────────────────────────────────────────────────────────────

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};

const readAtEntry = (site: SignedUp, file: Buffer) =>
  app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/certificate-readings`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { data: b64(file) },
  });

async function readingAtEntry(site: SignedUp, file: Buffer): Promise<CertificateReading | null> {
  const res = await readAtEntry(site, file);
  expect(res.statusCode, res.body).toBe(200);
  return CertificateReadingResponse.parse(res.json()).reading;
}

/** The fields exactly as read: what a person confirms when they change nothing. */
const asRead = (reading: CertificateReading, expiresOn?: string): CertificateDetailsInput => ({
  insured: reading.read.insured.value ?? '',
  insurer: reading.read.insurer.value ?? '',
  coverages: reading.read.coverages.map((c) => ({
    type: c.type.value ?? '',
    policyNumber: c.policyNumber.value ?? '',
    effectiveOn: c.effectiveOn.value ?? '',
    expiresOn: c.expiresOn.value ?? '',
  })),
  ...(expiresOn ? { expiresOn } : {}),
});

const confirmAtEntry = (site: SignedUp, readingId: string, details: CertificateDetailsInput) =>
  app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/certificate-readings/${readingId}`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: details,
  });

let people = 0;
/** A contractor signs in with this file and date; returns the visit's id. */
async function signsIn(site: SignedUp, file: Buffer | null, expiresOn: string, email?: string) {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const lastName = `Okafor${String(++people)}`;
  const request = validSignIn(typeByKey(config, 'contractor'), 'en', {
    firstName: 'Dale',
    lastName,
    ...(email ? { email } : {}),
  });
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      ...request,
      documents: file ? [{ kind: 'insurance', expiresOn, data: b64(file) }] : [],
    },
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`expected signed_in, got ${body.outcome}`);
  const log = VisitSummaries.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/visits',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );
  const visit = log.find((v) => v.visitorName === `Dale ${lastName}`);
  if (!visit) throw new Error('visit not in the log');
  return visit.id;
}

const insurance = async (site: SignedUp, visitId: string): Promise<VisitDocument> => {
  const detail = VisitDetail.parse(
    (
      await app.inject({
        method: 'GET',
        url: `/api/staff/visits/${visitId}`,
        headers: { cookie: site.cookie },
      })
    ).json(),
  );
  const [d] = detail.documents;
  if (!d) throw new Error('no insurance entry');
  return d;
};

const review = (cookie: string, documentId: string) =>
  app.inject({
    method: 'GET',
    url: `/api/staff/documents/${documentId}/reading`,
    headers: { cookie },
  });
const confirmAsStaff = (cookie: string, documentId: string, details: CertificateDetailsInput) =>
  app.inject({
    method: 'POST',
    url: `/api/staff/documents/${documentId}/reading`,
    headers: { cookie, ...fromOurSite },
    payload: details,
  });

const readings = async (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx.selectFrom('certificate_readings').selectAll().orderBy('read_at').execute(),
  );
const details = async (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx.selectFrom('certificate_details').selectAll().orderBy('confirmed_at').execute(),
  );
const usage = async (orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx.selectFrom('ai_usage').select('outcome').orderBy('created_at').execute(),
  );

// ── The prompt ──────────────────────────────────────────────────────────────

describe('the rules sent with each certificate', () => {
  it('say the file is data, ask for no screening answer, and say not to guess, field by field', () => {
    expect(COI_SYSTEM).toContain(AI_FILE_IS_DATA);
    expect(COI_SYSTEM).toMatch(/Never return health[^.]*screening answers/);
    expect(COI_SYSTEM).toMatch(/Never guess/);
    expect(COI_SYSTEM).toMatch(/"unclear"/);
    expect(COI_SYSTEM).toMatch(/could be day-first or month-first/);
    // Fixed text: nothing a person typed reaches the reader.
    expect(COI_INSTRUCTION).not.toMatch(/\$\{/);
  });

  it('is what the reader receives, with the file and nothing else', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const file = pdf();
    const before = reader.calls.length;
    await readingAtEntry(site, file);
    const sent = reader.calls.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      feature: 'coi_reading',
      system: COI_SYSTEM,
      instruction: COI_INSTRUCTION,
      file: { kind: 'pdf', data: file },
    });
  });
});

// ── Reading ─────────────────────────────────────────────────────────────────

describe('a clear certificate', () => {
  it('comes back with every field, and the earliest expiration date to fill in', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const reading = await readingAtEntry(site, pdf());
    expect(reading).toMatchObject({
      expiresOn: '2031-06-30',
      read: {
        insured: clear('Made-up Mechanical LLC'),
        insurer: clear('Made-up Mutual Insurance'),
        coverages: [
          {
            type: clear('General liability'),
            policyNumber: clear('GL-1234'),
            effectiveOn: clear('2026-07-01'),
            expiresOn: clear('2031-06-30'),
          },
          { policyNumber: clear('WC-5678'), expiresOn: clear('2031-07-31') },
        ],
      },
    });
    const orgId = await orgOf(site);
    expect(await usage(orgId)).toEqual([{ outcome: 'read' }]);
    // Kept for the person to check; nothing confirmed yet.
    expect(await readings(orgId)).toHaveLength(1);
    expect(await details(orgId)).toEqual([]);
  });

  it('is tied to the document stored with the same bytes, which keeps the date the person gave', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const file = pdf();
    const reading = await readingAtEntry(site, file);
    if (!reading) throw new Error('not read');
    // The person typed another date than the one read: theirs is the one kept.
    const visitId = await signsIn(site, file, '2031-01-15');
    const d = await insurance(site, visitId);
    expect(d).toMatchObject({ status: 'current', expiresOn: '2031-01-15', reading: 'unchecked' });
    const orgId = await orgOf(site);
    expect((await readings(orgId))[0]?.document_id).toBe(d.documentId);
  });

  it('read after the document was stored is tied to it too', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const file = pdf();
    const visitId = await signsIn(site, file, '2031-06-30');
    await readingAtEntry(site, file);
    const d = await insurance(site, visitId);
    expect(d.reading).toBe('unchecked');
  });
});

describe('what could not be read', () => {
  it('blurry or cut-off fields come back blank and flagged, and the date is not filled in', async () => {
    answer = () =>
      reply({ insurer: unclear }, [
        {
          type: clear('General liability'),
          policyNumber: missing,
          effectiveOn: clear('2026-07-01'),
          expiresOn: unclear,
        },
        {
          type: clear('Umbrella'),
          policyNumber: clear('UM-1'),
          effectiveOn: clear('2026-07-01'),
          expiresOn: clear('2031-07-31'),
        },
      ]);
    const site = await signUpAndSignIn(app);
    const reading = await readingAtEntry(site, pdf());
    expect(reading?.read.insurer).toEqual(unclear);
    expect(reading?.read.coverages[0]?.policyNumber).toEqual(missing);
    expect(reading?.read.coverages[0]?.expiresOn).toEqual(unclear);
    // One coverage's date unread: the earliest is unknown, so the person types it.
    expect(reading?.expiresOn).toBeNull();
  });

  it('a value given for a field marked unclear is never kept', () => {
    const read = parseCertificateReply(
      reply({ insured: { value: 'Made-up Mech… (guess)', legibility: 'unclear' } }),
    );
    expect(read?.insured).toEqual(unclear);
  });

  it('a date that could be read two ways, or is not a real date, is unclear', () => {
    for (const date of ['03/04/2031', '04-03-31', '2031-02-30', '31 June 2031', '2031-6-30']) {
      const read = parseCertificateReply(
        reply({}, [
          {
            type: clear('General liability'),
            policyNumber: clear('GL-1'),
            effectiveOn: clear('2026-07-01'),
            expiresOn: { value: date, legibility: 'clear' },
          },
        ]),
      );
      expect(read?.coverages[0]?.expiresOn, date).toEqual(unclear);
    }
  });

  it('a file with nothing read clearly shows nothing, exactly as if reading were off', async () => {
    answer = () => reply({ insured: missing, insurer: missing }, []);
    const site = await signUpAndSignIn(app);
    expect(await readingAtEntry(site, pdf())).toBeNull();
    expect(await readings(await orgOf(site))).toEqual([]);
  });
});

describe('a reading that fails', () => {
  it('a reply that is not exactly the JSON asked for is stored as failed and never shown', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const bad = [
      'Sure! Here is the certificate.',
      '{"insured": ',
      reply({ insured: 'Made-up Mechanical LLC' }),
      reply({ policyHolderNotes: 'extra' }),
      reply({ insurer: { value: 'Made-up Mutual', legibility: 'very clear' } }),
    ];
    for (const text of bad) {
      answer = () => text;
      expect(await readingAtEntry(site, pdf()), text).toBeNull();
    }
    expect(await usage(orgId)).toEqual(bad.map(() => ({ outcome: 'failed' })));
    expect(await readings(orgId)).toEqual([]);
  });

  it('a refusal, a reply cut off, an outage or a timeout is nothing, and the person types the date', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const cases: ((r: AiRequest) => string | AiReply)[] = [
      () => ({ text: reply(), stop: 'refused', inputTokens: 10, outputTokens: 0 }),
      () => ({ text: reply(), stop: 'cut_off', inputTokens: 10, outputTokens: 1500 }),
      () => {
        throw new AiUnavailable('overloaded_error');
      },
    ];
    for (const c of cases) {
      answer = c;
      expect(await readingAtEntry(site, pdf())).toBeNull();
    }
    expect(await readings(orgId)).toEqual([]);
    // Sign-in goes on exactly as before, with the date typed.
    const visitId = await signsIn(site, pdf(), '2031-03-01');
    expect(await insurance(site, visitId)).toMatchObject({
      status: 'current',
      expiresOn: '2031-03-01',
      reading: null,
    });
  });

  it('a timeout is nothing too', async () => {
    const slow = createAiService({
      reader: {
        provider: 'fake',
        model: 'fake-model',
        send: (_request, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(new AiUnavailable('timeout'));
            });
          }),
      },
      caps: AI_CAP_DEFAULTS,
      timeoutMs: 50,
    });
    const slowApp = await buildServer({ db, logLevel: 'silent', ai: slow });
    try {
      const site = await signUpAndSignIn(slowApp);
      const res = await slowApp.inject({
        method: 'POST',
        url: `/api/entry/${site.entryToken}/certificate-readings`,
        headers: fromOurSite,
        remoteAddress: nextIp(),
        payload: { data: b64(pdf()) },
      });
      expect(res.json()).toEqual({ reading: null });
    } finally {
      await slowApp.close();
    }
  });

  it('a site at its cap is never read: no call, a "capped" row, and the manual flow works', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    caps.coi_reading = { day: 1, month: 500 };
    try {
      expect(await readingAtEntry(site, pdf())).not.toBeNull();
      const before = reader.calls.length;
      const res = await readAtEntry(site, pdf());
      // The same answer as any reading with nothing to show: no cap, no limit.
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ reading: null });
      expect(res.body).not.toMatch(/cap|limit/i);
      expect(reader.calls.length).toBe(before);
      expect(await usage(orgId)).toEqual([{ outcome: 'read' }, { outcome: 'capped' }]);
      const visitId = await signsIn(site, pdf(), '2031-04-01');
      expect((await insurance(site, visitId)).expiresOn).toBe('2031-04-01');
    } finally {
      caps.coi_reading = AI_CAP_DEFAULTS.coi_reading;
    }
  });

  it('a file that is not a photo or PDF is refused before any reading', async () => {
    const site = await signUpAndSignIn(app);
    const before = reader.calls.length;
    const res = await readAtEntry(site, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
    expect(res.statusCode).toBe(400);
    expect(reader.calls.length).toBe(before);
  });
});

describe('screening answers (decision 0021)', () => {
  it('anything that looks like a health or screening answer is dropped before anything is stored', async () => {
    answer = () =>
      reply({ insured: clear('Symptoms: none, no fever') }, [
        {
          type: clear('Covid screening: passed'),
          policyNumber: clear('GL-1234'),
          effectiveOn: clear('2026-07-01'),
          expiresOn: clear('2031-06-30'),
        },
      ]);
    const site = await signUpAndSignIn(app);
    const reading = await readingAtEntry(site, pdf());
    expect(reading?.read.insured).toEqual(unclear);
    expect(reading?.read.coverages[0]?.type).toEqual(unclear);
    expect(reading?.read.coverages[0]?.policyNumber).toEqual(clear('GL-1234'));
    const stored = JSON.stringify(await readings(await orgOf(site)));
    expect(stored).not.toMatch(/symptom|fever|covid|screening/i);
  });

  it('a reply with screening answers of its own is refused whole: nothing stored', async () => {
    answer = () => reply({ screening: { fever: 'no', cough: 'no' } });
    const site = await signUpAndSignIn(app);
    expect(await readingAtEntry(site, pdf())).toBeNull();
    expect(await readings(await orgOf(site))).toEqual([]);
  });
});

// ── Confirming ──────────────────────────────────────────────────────────────

describe('a person confirms, always', () => {
  it('nothing is confirmed without a person, and the document never changes', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const file = pdf();
    const reading = await readingAtEntry(site, file);
    if (!reading) throw new Error('not read');
    const visitId = await signsIn(site, file, '2031-06-30');
    expect(await details(orgId)).toEqual([]);
    const d = await insurance(site, visitId);
    const r = CertificateReview.parse((await review(site.cookie, d.documentId ?? '')).json());
    expect(r.confirmed).toBeNull();
    expect(r.expiresOn).toBe('2031-06-30');
  });

  it('the contractor confirms once: each value kept as read, corrected or filled in', async () => {
    answer = () =>
      reply({ insurer: unclear }, [
        {
          type: clear('General liability'),
          policyNumber: clear('GL-1234'),
          effectiveOn: clear('2026-07-01'),
          expiresOn: clear('2031-06-30'),
        },
      ]);
    const site = await signUpAndSignIn(app);
    const file = pdf();
    const reading = await readingAtEntry(site, file);
    if (!reading) throw new Error('not read');
    expect(reading.expiresOn).toBe('2031-06-30');
    const given = asRead(reading, '2031-06-30');
    given.insurer = 'Made-up Casualty Co';
    const first = given.coverages[0];
    if (first) first.policyNumber = 'GL-1235';
    const res = await confirmAtEntry(site, reading.id, given);
    expect(res.statusCode, res.body).toBe(200);
    // Once: a second confirmation from the entry link is refused.
    expect((await confirmAtEntry(site, reading.id, given)).statusCode).toBe(404);

    const visitId = await signsIn(site, file, '2031-06-30');
    const d = await insurance(site, visitId);
    expect(d.reading).toBe('checked');
    const r = CertificateReview.parse((await review(site.cookie, d.documentId ?? '')).json());
    expect(r.confirmed).toMatchObject({
      by: 'uploader',
      name: null,
      details: {
        insured: { value: 'Made-up Mechanical LLC', as: 'read' },
        insurer: { value: 'Made-up Casualty Co', as: 'filled_in' },
        coverages: [
          {
            type: { value: 'General liability', as: 'read' },
            policyNumber: { value: 'GL-1235', as: 'corrected' },
          },
        ],
        expiresOn: { value: '2031-06-30', as: 'read' },
      },
    });
    // The audit entry holds counts and ids, never a value.
    const { rows } = await admin.query<{ data: unknown }>(
      `SELECT data FROM audit_log WHERE action = 'certificate.details_confirmed' AND subject_id = $1`,
      [reading.id],
    );
    expect(rows[0]?.data).toEqual({
      readingId: reading.id,
      by: 'uploader',
      asRead: 5,
      corrected: 1,
      filledIn: 1,
    });
    expect(JSON.stringify(rows)).not.toContain('Made-up');
  });

  it('a confirmation that does not match what was read is refused', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const reading = await readingAtEntry(site, pdf());
    if (!reading) throw new Error('not read');
    const fewer = { ...asRead(reading, '2031-06-30'), coverages: [] };
    expect((await confirmAtEntry(site, reading.id, fewer)).statusCode).toBe(400);
    // The contractor always gives the date they confirmed.
    expect((await confirmAtEntry(site, reading.id, asRead(reading))).statusCode).toBe(400);
    expect(await details(await orgOf(site))).toEqual([]);
  });

  it('staff confirm or correct from the visit: a new row each time, the document unchanged', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const file = pdf();
    const reading = await readingAtEntry(site, file);
    if (!reading) throw new Error('not read');
    const visitId = await signsIn(site, file, '2031-06-30');
    const documentId = (await insurance(site, visitId)).documentId ?? '';
    const corrected = asRead(reading);
    corrected.insured = 'Made-up Mechanical Inc';
    const res = await confirmAsStaff(site.cookie, documentId, corrected);
    expect(res.statusCode, res.body).toBe(200);
    const r = CertificateReview.parse(res.json());
    expect(r.confirmed).toMatchObject({
      by: 'staff',
      name: 'Sam Lee',
      details: { insured: { value: 'Made-up Mechanical Inc', as: 'corrected' }, expiresOn: null },
    });
    expect(r.expiresOn).toBe('2031-06-30');
    // Confirmed again, as read: the latest is shown, the first is kept.
    await confirmAsStaff(site.cookie, documentId, asRead(reading));
    const again = CertificateReview.parse((await review(site.cookie, documentId)).json());
    expect(again.confirmed?.details.insured).toEqual({
      value: 'Made-up Mechanical LLC',
      as: 'read',
    });
    expect(await details(await orgOf(site))).toHaveLength(2);
  });

  it('staff adding a late certificate read it first, then confirm it once it is saved', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const visitId = await signsIn(site, null, '');
    const file = pdf();
    const res = await app.inject({
      method: 'POST',
      url: `/api/staff/visits/${visitId}/documents/insurance/reading`,
      headers: { cookie: site.cookie, ...fromOurSite },
      payload: { data: b64(file) },
    });
    expect(res.statusCode, res.body).toBe(200);
    const reading = CertificateReadingResponse.parse(res.json()).reading;
    expect(reading?.expiresOn).toBe('2031-06-30');
    const added = await app.inject({
      method: 'POST',
      url: `/api/staff/visits/${visitId}/documents/insurance?expiresOn=2031-06-30`,
      headers: { cookie: site.cookie, ...fromOurSite, 'content-type': 'application/pdf' },
      payload: file,
    });
    expect(added.statusCode).toBe(200);
    const d = await insurance(site, visitId);
    expect(d).toMatchObject({ source: 'staff_later', reading: 'unchecked' });
    if (!reading) throw new Error('not read');
    expect(
      (await confirmAsStaff(site.cookie, d.documentId ?? '', asRead(reading))).statusCode,
    ).toBe(200);
    expect((await insurance(site, visitId)).reading).toBe('checked');
  });

  it('the contractor reads and confirms through the reminder link', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app, 'Linked Foods');
    const email = `rosa-${String(Date.now())}@example.com`;
    const soon = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(
      new Date(Date.now() + 10 * 86_400_000),
    );
    await signsIn(site, pdf(), soon, email);
    await queueContractorCertificateEmails(db, DEFAULT_PUBLIC_URL, 14, { error: () => undefined });
    const sent = (await emailsTo(email)).find((e) => e.template === 'certificate_expiring');
    const token = new URL(String(sent?.data.link)).pathname.split('/').at(-1) ?? '';
    const page = await app.inject({ method: 'GET', url: `/api/certificate-links/${token}` });
    expect(page.json()).toMatchObject({ aiReading: true });

    const file = pdf();
    const read = await app.inject({
      method: 'POST',
      url: `/api/certificate-links/${token}/readings`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { data: b64(file) },
    });
    const reading = CertificateReadingResponse.parse(read.json()).reading;
    if (!reading) throw new Error('not read');
    const up = await app.inject({
      method: 'POST',
      url: `/api/certificate-links/${token}`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { expiresOn: reading.expiresOn, data: b64(file) },
    });
    expect(up.statusCode, up.body).toBe(200);
    const confirmed = await app.inject({
      method: 'POST',
      url: `/api/certificate-links/${token}/readings/${reading.id}`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: asRead(reading, reading.expiresOn ?? ''),
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    const orgId = await orgOf(site);
    const [r] = await readings(orgId);
    expect(r?.document_id).not.toBeNull();
    expect(await details(orgId)).toMatchObject([{ confirmed_by: 'uploader', user_id: null }]);
  });
});

// ── Access and tenancy ──────────────────────────────────────────────────────

describe('who can see and change a reading', () => {
  async function readDocument() {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const file = pdf();
    const reading = await readingAtEntry(site, file);
    if (!reading) throw new Error('not read');
    const visitId = await signsIn(site, file, '2031-06-30');
    return { site, reading, documentId: (await insurance(site, visitId)).documentId ?? '' };
  }

  it("another site's document and reading are not found", async () => {
    const { site, reading, documentId } = await readDocument();
    const other = await signUpAndSignIn(app, 'Other Foods');
    expect((await review(other.cookie, documentId)).statusCode).toBe(404);
    expect((await confirmAsStaff(other.cookie, documentId, asRead(reading))).statusCode).toBe(404);
    // Its QR link cannot confirm this site's reading either.
    expect(
      (await confirmAtEntry(other, reading.id, asRead(reading, '2031-06-30'))).statusCode,
    ).toBe(404);
    expect(await details(await orgOf(site))).toEqual([]);
  });

  it('any staff member can see it, as they can open the file; owners and admins confirm it', async () => {
    const { site, reading, documentId } = await readDocument();
    const staff = await staffMemberOf(db, site, 'staff');
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await review(staff, documentId)).statusCode).toBe(200);
    expect((await confirmAsStaff(staff, documentId, asRead(reading))).statusCode).toBe(403);
    expect((await confirmAsStaff(adminCookie, documentId, asRead(reading))).statusCode).toBe(200);
    const late = await app.inject({
      method: 'POST',
      url: `/api/staff/visits/${randomVisit()}/documents/insurance/reading`,
      headers: { cookie: staff, ...fromOurSite },
      payload: { data: b64(pdf()) },
    });
    expect(late.statusCode).toBe(403);
  });

  it('a document that was not read has no reading', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsIn(site, pdf(), '2031-06-30');
    const d = await insurance(site, visitId);
    expect(d.reading).toBeNull();
    expect((await review(site.cookie, d.documentId ?? '')).statusCode).toBe(404);
  });
});

const randomVisit = () => '00000000-0000-4000-8000-000000000000';

describe('with AI reading off (no key, or AI_FEATURES=false)', () => {
  it('every route is a 404, and the visitor, reminder page and staff are told it is off', async () => {
    const off = await buildServer({ db, logLevel: 'silent' });
    try {
      const site = await signUpAndSignIn(off);
      const config = EntryConfig.parse(
        (await off.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
      );
      expect(config.site.aiReading).toBe(false);
      const me = await off.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: site.cookie },
      });
      expect(me.json<{ aiReading: boolean }>().aiReading).toBe(false);
      const res = await off.inject({
        method: 'POST',
        url: `/api/entry/${site.entryToken}/certificate-readings`,
        headers: fromOurSite,
        remoteAddress: nextIp(),
        payload: { data: b64(pdf()) },
      });
      expect(res.statusCode).toBe(404);
      const visitId = await (async () => {
        const c = EntryConfig.parse(
          (await off.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
        );
        const request = validSignIn(typeByKey(c, 'contractor'), 'en', {
          firstName: 'Off',
          lastName: 'Switch',
        });
        await off.inject({
          method: 'POST',
          url: `/api/entry/${site.entryToken}/visits`,
          headers: fromOurSite,
          remoteAddress: nextIp(),
          payload: {
            ...request,
            documents: [{ kind: 'insurance', expiresOn: '2031-01-01', data: b64(pdf()) }],
          },
        });
        const log = VisitSummaries.parse(
          (
            await off.inject({
              method: 'GET',
              url: '/api/staff/visits',
              headers: { cookie: site.cookie },
            })
          ).json(),
        );
        return log[0]?.id ?? '';
      })();
      const detail = VisitDetail.parse(
        (
          await off.inject({
            method: 'GET',
            url: `/api/staff/visits/${visitId}`,
            headers: { cookie: site.cookie },
          })
        ).json(),
      );
      const documentId = detail.documents[0]?.documentId ?? '';
      expect(
        (
          await off.inject({
            method: 'GET',
            url: `/api/staff/documents/${documentId}/reading`,
            headers: { cookie: site.cookie },
          })
        ).statusCode,
      ).toBe(404);
    } finally {
      await off.close();
    }
  });

  it('on, the visitor and the reminder page are told it is on', async () => {
    const site = await signUpAndSignIn(app);
    const config = EntryConfig.parse(
      (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
    );
    expect(config.site.aiReading).toBe(true);
  });
});

// ── Retention ───────────────────────────────────────────────────────────────

describe('what was read goes with the document', () => {
  it('the nightly purge deletes a document past its period, and its reading and confirmations with it', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const file = pdf();
    const reading = await readingAtEntry(site, file);
    if (!reading) throw new Error('not read');
    await confirmAtEntry(site, reading.id, asRead(reading, '2031-06-30'));
    const visitId = await signsIn(site, file, '2031-06-30');
    const documentId = (await insurance(site, visitId)).documentId ?? '';
    await confirmAsStaff(site.cookie, documentId, asRead(reading));
    expect(await details(orgId)).toHaveLength(2);

    // Past the site's period: the visit, then the document, as the purge test does.
    await admin.query('SET session_replication_role = replica');
    await admin.query(
      `UPDATE visits SET signed_in_at = now() - interval '3 years',
         signed_out_at = now() - interval '3 years' + interval '1 hour', signed_out_method = 'self'
       WHERE id = $1`,
      [visitId],
    );
    await admin.query(
      `UPDATE documents SET uploaded_at = now() - interval '3 years' WHERE id = $1`,
      [documentId],
    );
    await admin.query('SET session_replication_role = DEFAULT');
    await sql`SELECT app.purge_expired_records()`.execute(db);
    const left = async (table: string) =>
      Number(
        (
          await admin.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE org_id = $1`, [
            orgId,
          ])
        ).rows[0]?.n,
      );
    expect(await left('documents')).toBe(0);
    expect(await left('certificate_readings')).toBe(0);
    expect(await left('certificate_details')).toBe(0);
  });

  it('a reading never tied to a document is deleted after a day, with what was confirmed', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const kept = await readingAtEntry(site, pdf());
    const old = await readingAtEntry(site, pdf());
    if (!kept || !old) throw new Error('not read');
    await confirmAtEntry(site, old.id, asRead(old, '2031-06-30'));
    await admin.query(
      `UPDATE certificate_readings SET read_at = now() - interval '25 hours' WHERE id = $1`,
      [old.id],
    );
    await sql`SELECT app.purge_unlinked_certificate_readings()`.execute(db);
    expect((await readings(orgId)).map((r) => r.id)).toEqual([kept.id]);
    expect(await details(orgId)).toEqual([]);
  });

  it('the site deleted: every reading and confirmation goes with it', async () => {
    answer = () => reply();
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const reading = await readingAtEntry(site, pdf());
    if (!reading) throw new Error('not read');
    await confirmAtEntry(site, reading.id, asRead(reading, '2031-06-30'));
    await admin.query('SELECT app.delete_organization($1)', [orgId]);
    for (const table of ['certificate_readings', 'certificate_details']) {
      const { rows } = await admin.query<{ n: string }>(
        `SELECT count(*) AS n FROM ${table} WHERE org_id = $1`,
        [orgId],
      );
      expect(Number(rows[0]?.n), table).toBe(0);
    }
  });
});

describe('the fake the browser suites use', () => {
  it('reads a marked file clearly or unclearly, fails on another mark, and reads nothing else', () => {
    const fake = (marker: string) =>
      parseCertificateReply(
        fakeAiReply({
          feature: 'coi_reading',
          system: COI_SYSTEM,
          instruction: COI_INSTRUCTION,
          maxTokens: 1500,
          file: { kind: 'pdf', data: pdf(marker) },
        }),
      );
    expect(fake('FAKE-COI-CLEAR')?.coverages[0]?.expiresOn).toEqual(clear('2031-06-30'));
    expect(fake('FAKE-COI-UNCLEAR')?.insurer).toEqual(unclear);
    expect(fake('FAKE-COI-NOTHING')).toBeUndefined();
    expect(fake('')).toEqual({ insured: missing, insurer: missing, coverages: [] });
  });
});
