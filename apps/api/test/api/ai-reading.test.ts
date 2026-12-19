// AI reading's shared service (decision 0108), with the fake reader: off at the
// demo site; the silent caps per location, per feature, per day and per
// calendar month in the site's time zone, recorded as "capped" and never sent;
// a failed, slow, refused or unparseable reading is "manual"; photo metadata
// is gone from the bytes the reader receives; and ai_usage holds counts only.
// Tenancy on ai_usage is proved for every table by the tenancy suite
// (its factory), location scope by the location-scope invariant.
import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_CAP_DEFAULTS, type AiCaps } from '../../src/ai/caps.ts';
import {
  AI_FILE_IS_DATA,
  AiUnavailable,
  fakeAiReader,
  type AiRequest,
} from '../../src/ai/reader.ts';
import { createAiService, type AiLog, type AiReading } from '../../src/ai/service.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { ensureDemoSite } from '../../src/domain/demo.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn } from '../support/accounts.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
const JPEG = fixture('gps-photo.jpg');
const PNG = fixture('gps-photo.png');
const WEBP = fixture('gps-photo.webp');
const PDF = Buffer.from('%PDF-1.7\n1 0 obj << /Title (Made-up certificate) >> endobj\n%%EOF\n');

/** What the made-up photos carry that must never leave: camera, GPS, XMP, a comment. */
const METADATA_MARKERS = ['MadeUpCam', 'TestModel-GPS', '40,45', 'GPS 40.7608', 'xmpmeta'];

let db: Database;
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  await db.destroy();
});

async function site(timezone = 'America/Denver') {
  const orgId = await createOrg(db);
  const locationId = await withTenant(db, orgId, async (tx) => {
    const row = await tx
      .insertInto('locations')
      .values({ org_id: orgId, name: 'Plant 1', timezone })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  });
  return { orgId, locationId };
}

function reading(
  where: { orgId: string; locationId: string },
  over: Partial<AiReading<{ insurer: string }>> = {},
): AiReading<{ insurer: string }> {
  return {
    ...where,
    feature: 'coi_reading',
    file: PDF,
    system: `Read the certificate. ${AI_FILE_IS_DATA}`,
    instruction: 'Reply with JSON only.',
    maxTokens: 2000,
    parse: (text) => {
      try {
        const v = JSON.parse(text) as { insurer?: unknown };
        return typeof v.insurer === 'string' ? { insurer: v.insurer } : undefined;
      } catch {
        return undefined;
      }
    },
    ...over,
  };
}

async function usage(orgId: string) {
  return withTenant(db, orgId, (tx) =>
    tx.selectFrom('ai_usage').selectAll().orderBy('created_at').orderBy('id').execute(),
  );
}

function service(
  options: {
    caps?: Partial<AiCaps>;
    now?: () => Date;
    answer?: (r: AiRequest) => string;
    timeoutMs?: number;
    log?: AiLog;
  } = {},
) {
  const reader = fakeAiReader(options.answer ?? (() => '{"insurer": "Made-up Mutual"}'));
  const ai = createAiService({
    reader,
    caps: { ...AI_CAP_DEFAULTS, ...options.caps },
    timeoutMs: options.timeoutMs ?? 5_000,
    ...(options.now ? { now: options.now } : {}),
    ...(options.log ? { log: options.log } : {}),
  });
  return { reader, ai };
}

describe('a reading', () => {
  it('sends the file, returns what the feature parsed, and records one row of counts', async () => {
    const s = await site();
    const { reader, ai } = service();
    expect(await ai.read(db, reading(s))).toEqual({
      status: 'read',
      value: { insurer: 'Made-up Mutual' },
    });
    expect(reader.calls).toHaveLength(1);
    expect(reader.calls[0]?.file).toEqual({ kind: 'pdf', data: PDF });
    const rows = await usage(s.orgId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      location_id: s.locationId,
      feature: 'coi_reading',
      model: 'fake-model',
      input_tokens: 1000,
      output_tokens: 100,
      outcome: 'read',
    });
    expect(Number(rows[0]?.estimated_cost_usd)).toBeGreaterThan(0);
  });

  it('is "manual" when the reader fails, is slow, refuses, or answers something unusable', async () => {
    const s = await site();
    const cases: ((r: AiRequest) => string)[] = [
      () => {
        throw new AiUnavailable('overloaded_error');
      },
      () => {
        throw new Error('anything at all');
      },
      () => 'I cannot read this.',
      () => '{"insurer": 42}',
    ];
    for (const answer of cases)
      expect(await service({ answer }).ai.read(db, reading(s))).toEqual({ status: 'manual' });

    // Slow: the time limit ends it.
    const slow = createAiService({
      reader: {
        provider: 'fake',
        model: 'fake-model',
        send: (_request, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              reject(new AiUnavailable('aborted'));
            });
          }),
      },
      caps: AI_CAP_DEFAULTS,
      timeoutMs: 50,
    });
    expect(await slow.read(db, reading(s))).toEqual({ status: 'manual' });

    // Refused or cut off: tokens are counted, nothing is used.
    const refused = createAiService({
      reader: fakeAiReader(() => ({
        text: '{"insurer": "Made-up Mutual"}',
        stop: 'refused',
        inputTokens: 900,
        outputTokens: 3,
      })),
      caps: AI_CAP_DEFAULTS,
      timeoutMs: 5_000,
    });
    expect(await refused.read(db, reading(s))).toEqual({ status: 'manual' });

    const rows = await usage(s.orgId);
    expect(rows.map((r) => r.outcome)).toEqual(Array(6).fill('failed'));
    expect(rows.at(-1)).toMatchObject({ input_tokens: 900, output_tokens: 3 });
  });

  it('never sends anything at the demo site', async () => {
    const { orgId } = await ensureDemoSite(db, loadPacks());
    const locationId = await withTenant(db, orgId, async (tx) => {
      const row = await tx.selectFrom('locations').select('id').executeTakeFirstOrThrow();
      return row.id;
    });
    const s = { orgId, locationId };
    const { reader, ai } = service();
    expect(await ai.read(db, reading(s))).toEqual({ status: 'manual' });
    expect(reader.calls).toEqual([]);
    expect(await usage(s.orgId)).toEqual([]);
  });

  it('never sends for a location the organization does not have', async () => {
    const s = await site();
    const other = await site();
    const { reader, ai } = service();
    expect(await ai.read(db, reading({ orgId: s.orgId, locationId: other.locationId }))).toEqual({
      status: 'manual',
    });
    expect(reader.calls).toEqual([]);
  });
});

describe('photo metadata', () => {
  it('is removed before the reader sees the image: GPS, camera, XMP, comments, trailing images', async () => {
    const s = await site();
    const { reader, ai } = service();
    for (const [file, type] of [
      [JPEG, 'image/jpeg'],
      [PNG, 'image/png'],
      [WEBP, 'image/webp'],
    ] as const) {
      // The fixtures do carry it, so the check below means something.
      expect(METADATA_MARKERS.some((m) => file.includes(m))).toBe(true);
      await ai.read(db, reading(s, { file }));
      const sent = reader.calls.at(-1)?.file;
      expect(sent?.kind).toBe('image');
      if (sent?.kind !== 'image') throw new Error('not an image');
      expect(sent.contentType).toBe(type);
      for (const marker of METADATA_MARKERS) expect(sent.data.includes(marker)).toBe(false);
      // EXIF's GPS pointer tag (0x8825), in either byte order.
      expect(sent.data.includes(Buffer.from([0x88, 0x25]))).toBe(false);
      expect(sent.data.includes(Buffer.from([0x25, 0x88]))).toBe(false);
      expect(sent.data.length).toBeLessThan(file.length);
    }
  });

  it('keeps a JPEG’s orientation and nothing else of its EXIF', async () => {
    const s = await site();
    const { reader, ai } = service();
    await ai.read(db, reading(s, { file: JPEG }));
    const sent = reader.calls[0]?.file;
    if (sent?.kind !== 'image') throw new Error('not an image');
    const exifAt = sent.data.indexOf('Exif\0\0');
    expect(exifAt).toBeGreaterThan(0);
    // Segment length 34: the header, one Orientation entry (value 6), no next IFD.
    expect(sent.data.readUInt16BE(exifAt - 2)).toBe(34);
    expect(sent.data.indexOf('Exif\0\0', exifAt + 1)).toBe(-1);
    // Still a whole JPEG: starts and ends with its markers.
    expect(sent.data.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(sent.data.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
  });

  it('a file that is not a PDF or an image it can clean is never sent', async () => {
    const s = await site();
    const { reader, ai } = service();
    const broken = Buffer.concat([JPEG.subarray(0, 200)]);
    for (const file of [broken, Buffer.from('plain text, not a file we read')])
      expect(await ai.read(db, reading(s, { file }))).toEqual({ status: 'manual' });
    expect(reader.calls).toEqual([]);
    expect((await usage(s.orgId)).map((r) => r.outcome)).toEqual(['failed', 'failed']);
  });
});

describe('the caps', () => {
  it('stop calls per location and feature for the rest of the site’s day, silently, and record "capped"', async () => {
    const s = await site('America/Denver');
    const other = await site('America/Denver');
    // 23:30 on Dec 18 in Denver (06:30 UTC Dec 19): the next day starts in 30 minutes.
    let clock = new Date('2026-12-19T06:30:00Z');
    // A second apart, so the rows sort in the order they were made.
    let tick = 0;
    const { reader, ai } = service({
      caps: { coi_reading: { day: 2, month: 100 } },
      now: () => new Date(clock.getTime() + 1000 * tick++),
    });
    const results = [];
    for (let i = 0; i < 3; i++) results.push((await ai.read(db, reading(s))).status);
    expect(results).toEqual(['read', 'read', 'manual']);
    expect(reader.calls).toHaveLength(2);
    // Another location, and another feature at this one, are counted on their own.
    expect((await ai.read(db, reading(other))).status).toBe('read');
    expect(
      (
        await ai.read(
          db,
          reading(s, { feature: 'paper_sheet_reading', parse: () => ({ insurer: 'n/a' }) }),
        )
      ).status,
    ).toBe('read');
    // The site's next day (00:05 Dec 19 in Denver, still Dec 19 in UTC): open again.
    clock = new Date('2026-12-19T07:05:00Z');
    expect((await ai.read(db, reading(s))).status).toBe('read');
    const rows = await usage(s.orgId);
    expect(rows.map((r) => `${r.feature}:${r.outcome}`)).toEqual([
      'coi_reading:read',
      'coi_reading:read',
      'coi_reading:capped',
      'paper_sheet_reading:read',
      'coi_reading:read',
    ]);
    expect(rows[2]).toMatchObject({ input_tokens: 0, output_tokens: 0, duration_ms: 0 });
    expect(Number(rows[2]?.estimated_cost_usd)).toBe(0);
  });

  it('stop calls for the rest of the site’s calendar month', async () => {
    const s = await site('Pacific/Honolulu');
    // 23:00 Dec 31 in Honolulu is already Jan 1 in UTC: still December at the site.
    let clock = new Date('2026-12-30T20:00:00Z');
    const { reader, ai } = service({
      caps: { paper_sheet_reading: { day: 100, month: 2 } },
      now: () => clock,
    });
    const read = () =>
      ai.read(db, reading(s, { feature: 'paper_sheet_reading', parse: () => ({ insurer: 'x' }) }));
    expect((await read()).status).toBe('read');
    clock = new Date('2026-12-31T20:00:00Z');
    expect((await read()).status).toBe('read');
    clock = new Date('2027-01-01T09:00:00Z'); // 23:00 Dec 31 in Honolulu
    expect((await read()).status).toBe('manual');
    expect(reader.calls).toHaveLength(2);
    clock = new Date('2027-01-01T10:30:00Z'); // 00:30 Jan 1 in Honolulu
    expect((await read()).status).toBe('read');
    expect((await usage(s.orgId)).map((r) => r.outcome)).toEqual([
      'read',
      'read',
      'capped',
      'read',
    ]);
  });

  it('a cap of 0 never reads', async () => {
    const s = await site();
    const { reader, ai } = service({ caps: { coi_reading: { day: 0, month: 500 } } });
    expect(await ai.read(db, reading(s))).toEqual({ status: 'manual' });
    expect(reader.calls).toEqual([]);
  });

  it('defaults: COI reading 50 a day and 500 a month; paper sheets 20 and 200', () => {
    expect(AI_CAP_DEFAULTS).toEqual({
      coi_reading: { day: 50, month: 500 },
      paper_sheet_reading: { day: 20, month: 200 },
    });
  });
});

describe('what is kept and logged', () => {
  it('ai_usage has counts only: no file, reply, file name, person or value read', async () => {
    const { rows } = await sql<{ column_name: string }>`
      SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ai_usage' ORDER BY column_name`.execute(db);
    expect(rows.map((r) => r.column_name)).toEqual([
      'created_at',
      'duration_ms',
      'estimated_cost_usd',
      'feature',
      'id',
      'input_tokens',
      'location_id',
      'model',
      'org_id',
      'outcome',
      'output_tokens',
    ]);
    const s = await site();
    const { ai } = service({ answer: () => '{"insurer": "Made-up Mutual Insurance Co"}' });
    await ai.read(db, reading(s, { file: JPEG }));
    const stored = JSON.stringify(await usage(s.orgId));
    for (const text of ['Made-up Mutual', ...METADATA_MARKERS]) expect(stored).not.toContain(text);
  });

  it('logs only feature, location, model, outcome, tokens and duration', async () => {
    const s = await site();
    const lines: unknown[] = [];
    const log: AiLog = {
      info: (data) => lines.push(data),
      warn: (data) => lines.push(data),
    };
    const { ai } = service({ log, answer: () => '{"insurer": "Made-up Mutual"}' });
    await ai.read(db, reading(s, { file: JPEG }));
    expect(lines).toEqual([
      {
        ai: {
          feature: 'coi_reading',
          locationId: s.locationId,
          model: 'fake-model',
          outcome: 'read',
          inputTokens: 1000,
          outputTokens: 100,
          durationMs: expect.any(Number) as number,
        },
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain('Made-up Mutual');
  });
});

describe('the switch', () => {
  it('without the key (no service) the session says AI reading is off, so its buttons stay hidden; with it, on', async () => {
    const off = await buildServer({ db, logLevel: 'silent' });
    const on = await buildServer({ db, logLevel: 'silent', ai: service().ai });
    for (const [app, expected] of [
      [off, false],
      [on, true],
    ] as const) {
      const { cookie } = await signUpAndSignIn(app);
      const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
      expect(me.json<{ aiReading: boolean }>().aiReading).toBe(expected);
      await app.close();
    }
  });
});
