// The site's safety video (decision 0089): the owner's upload (inline here,
// and straight to a bucket below), captions, the "at the gate" switch, the
// playback links, and when a watch counts at sign-in: a full watch at the
// gate, the invite's watch, an earlier visit with the same phone; never a
// replaced version's; never at the gate when the site has turned that off.
import { readFileSync } from 'node:fs';
import {
  EntryConfig,
  EntryPointInfos,
  ErrorResponse,
  InviteCheckResponse,
  InvitePage,
  InviteSubmitResponse,
  InviteSummary,
  SafetyVideoPlayback,
  SafetyVideoSettings,
  SafetyVideoWatchResponse,
  SignInResponse,
  UploadTicket,
  VideoTicket,
  VideoTicketPage,
  VideoTicketStatus,
  VisitDetail,
  type EntryVisitorType,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { isMp4, PLAYBACK_TTL_SECONDS } from '../../src/domain/safety-video.ts';
import { loadExport } from '../../src/exports/records.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { redactPathSecrets } from '../../src/leads/routes.ts';
import { buildServer } from '../../src/server.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { answersFor, typeByKey, validSignIn } from '../support/sign-in.ts';
import { htmlOf, pdfOf, putTo, sha256 } from '../support/uploads.ts';

const MP4 = readFileSync(new URL('../fixtures/safety-video.mp4', import.meta.url));
const VTT_EN = 'WEBVTT\n\n00:00.000 --> 00:02.000\nWear your hard hat.\n';
const VTT_ES = 'WEBVTT\n\n00:00.000 --> 00:02.000\nUse su casco.\n';

let db: Database;
let admin: pg.Client;
let app: FastifyInstance;
let mock: S3Mock;
let bucketApp: FastifyInstance;
const quiet = { info: () => undefined, warn: () => undefined };

// The purge works across every organization: this file has its own database.
isolatedDatabase('safety_video');

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
  mock = await startS3Mock();
  bucketApp = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    storage: s3Storage(settingsFor(mock), quiet),
  });
});
afterAll(async () => {
  await app.close();
  await bucketApp.close();
  await mock.close();
  await db.destroy();
  await admin.end();
  await closeOutbox();
});

const send = (
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  o: {
    payload?: object | Buffer | string;
    cookie?: string;
    type?: string;
    server?: FastifyInstance;
    headers?: Record<string, string>;
  } = {},
): Promise<LightMyRequestResponse> =>
  (o.server ?? app).inject({
    method,
    url,
    headers: {
      ...fromOurSite,
      ...(o.cookie ? { cookie: o.cookie } : {}),
      ...(o.type ? { 'content-type': o.type } : {}),
      ...o.headers,
    },
    remoteAddress: nextIp(),
    ...(o.payload !== undefined ? { payload: o.payload } : {}),
  });
const code = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;

let n = 0;
const uniqueEmail = () => `watcher-${Date.now()}-${++n}@example.com`;
const denverToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(new Date());

const configOf = async (site: SignedUp, server = app) =>
  EntryConfig.parse((await send('GET', `/api/entry/${site.entryToken}`, { server })).json());

async function upload(site: SignedUp, body = MP4) {
  const res = await send('POST', '/api/staff/safety-video', {
    payload: body,
    type: 'video/mp4',
    cookie: site.cookie,
  });
  return res;
}

async function siteWithVideo() {
  const site = await signUpAndSignIn(app, 'Video Foods', 'food_plant');
  const res = await upload(site);
  expect(res.statusCode, res.body).toBe(200);
  const config = await configOf(site);
  const contractor = typeByKey(config, 'contractor');
  const video = config.site.safetyVideo;
  if (!video) throw new Error('no video');
  return { site, contractor, video };
}

const signIn = (
  site: SignedUp,
  type: EntryVisitorType,
  extra: Partial<SignInRequest> & { email?: string } = {},
) => {
  const { email, ...rest } = extra;
  return send('POST', `/api/entry/${site.entryToken}/visits`, {
    payload: {
      ...validSignIn(type, 'en', {
        firstName: 'Ana',
        lastName: 'Ruiz',
        email: email ?? uniqueEmail(),
      }),
      ...rest,
    },
  });
};

const detail = async (site: SignedUp, visitId: string) =>
  VisitDetail.parse(
    (await send('GET', `/api/staff/visits/${visitId}`, { cookie: site.cookie })).json(),
  );

async function visitIdOf(site: SignedUp, res: LightMyRequestResponse) {
  const signed = SignInResponse.parse(res.json());
  if (signed.outcome !== 'signed_in') throw new Error('not signed in');
  const { rows } = await admin.query<{ id: string }>(
    `SELECT id FROM visits WHERE pass_token_hash = encode(sha256($1::bytea), 'hex')`,
    [signed.passToken],
  );
  return { visitId: rows[0]?.id ?? '', signed };
}

describe('the owner’s video', () => {
  it('knows an MP4 by its own first bytes', () => {
    expect(isMp4(MP4.subarray(0, 4096))).toBe(true);
    expect(isMp4(pdfOf().subarray(0, 4096))).toBe(false);
    expect(isMp4(htmlOf().subarray(0, 4096))).toBe(false);
    // A QuickTime movie names no MP4 brand.
    const mov = Buffer.from(MP4);
    mov.write('qt  ', 8, 'latin1');
    mov.write('qt  qt  qt  qt  ', 16, 'latin1');
    expect(isMp4(mov.subarray(0, 4096))).toBe(false);
  });

  it('takes an MP4, numbers its versions, and refuses anything else or too large', async () => {
    const site = await signUpAndSignIn(app, 'Upload Foods', 'food_plant');
    const none = SafetyVideoSettings.parse(
      (await send('GET', '/api/staff/safety-video', { cookie: site.cookie })).json(),
    );
    expect(none).toMatchObject({ video: null, atGate: true, uploads: 'inline' });
    expect(none.maxBytes).toBe(20 * 1024 * 1024);
    expect((await configOf(site)).site.safetyVideo).toBeNull();

    const first = SafetyVideoSettings.parse((await upload(site)).json());
    expect(first.video).toMatchObject({ version: 1, sizeBytes: MP4.length });
    const second = SafetyVideoSettings.parse((await upload(site)).json());
    expect(second.video?.version).toBe(2);
    const { rows } = await admin.query<{
      version: number;
      replaced: boolean;
      sha256: string;
      bytes: boolean;
    }>(
      `SELECT version, replaced_at IS NOT NULL AS replaced, sha256, data IS NOT NULL AS bytes
         FROM safety_videos v JOIN organizations o ON o.id = v.org_id
        WHERE o.name = 'Upload Foods' AND v.id IN ($1, $2) ORDER BY version`,
      [first.video?.id, second.video?.id],
    );
    // The replaced version keeps its number and fingerprint, not its file.
    expect(rows).toEqual([
      { version: 1, replaced: true, sha256: sha256(MP4), bytes: false },
      { version: 2, replaced: false, sha256: sha256(MP4), bytes: true },
    ]);

    const pdf = await upload(site, pdfOf());
    expect(pdf.statusCode).toBe(400);
    // One byte over: the plain message (anything larger is the framework's 413).
    const big = await upload(
      site,
      Buffer.concat([MP4, Buffer.alloc(20 * 1024 * 1024 + 1 - MP4.length)]),
    );
    expect(big.statusCode).toBe(400);
    expect(big.body).toContain('20 MB');
  });

  it('takes captions in English and Spanish, and serves them as text from this origin', async () => {
    const { site } = await siteWithVideo();
    const put = (language: string, body: string) =>
      send('PUT', `/api/staff/safety-video/captions/${language}`, {
        payload: body,
        type: 'text/vtt',
        cookie: site.cookie,
      });
    expect((await put('en', VTT_EN)).statusCode).toBe(200);
    const both = SafetyVideoSettings.parse((await put('es', VTT_ES)).json());
    expect(both.video?.captions).toEqual({ en: true, es: true });
    expect((await put('en', '<html>not captions</html>')).statusCode).toBe(400);

    const play = SafetyVideoPlayback.parse(
      (await send('GET', `/api/entry/${site.entryToken}/safety-video`)).json(),
    );
    expect(play.captions.map((c) => c.language)).toEqual(['en', 'es']);
    const track = await send('GET', play.captions[1]?.url ?? '');
    expect(track.statusCode).toBe(200);
    expect(track.headers['content-type']).toBe('text/vtt; charset=utf-8');
    expect(track.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(track.headers['x-content-type-options']).toBe('nosniff');
    expect(track.body).toBe(VTT_ES);
  });

  it('is only for signed-in owners and admins', async () => {
    const res = await send('GET', '/api/staff/safety-video');
    expect(res.statusCode).toBe(401);
  });
});

describe('playing it', () => {
  it('without a bucket, serves byte ranges with the document’s sandboxed headers', async () => {
    const { site } = await siteWithVideo();
    const play = SafetyVideoPlayback.parse(
      (await send('GET', `/api/entry/${site.entryToken}/safety-video`)).json(),
    );
    expect(play.url).toBe(`/api/entry/${site.entryToken}/safety-video/file`);
    const part = await send('GET', play.url, { headers: { range: 'bytes=0-99' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-99/${String(MP4.length)}`);
    expect(part.rawPayload.equals(MP4.subarray(0, 100))).toBe(true);
    expect(part.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(part.headers['cache-control']).toBe('private, no-store');
    const rest = await send('GET', play.url, { headers: { range: 'bytes=100-' } });
    expect(rest.rawPayload.equals(MP4.subarray(100))).toBe(true);
    const bad = await send('GET', play.url, { headers: { range: `bytes=${String(MP4.length)}-` } });
    expect(bad.statusCode).toBe(416);
  });

  it('with a bucket, the signed link works for 20 minutes and then expires', async () => {
    const site = await signUpAndSignIn(bucketApp, 'Bucket Foods', 'food_plant');
    const ticket = await send('POST', '/api/staff/safety-video/uploads', {
      server: bucketApp,
      cookie: site.cookie,
      payload: { contentType: 'video/mp4', size: MP4.length },
    });
    expect(ticket.statusCode, ticket.body).toBe(200);
    const t = UploadTicket.parse(ticket.json());
    expect((await putTo(t, MP4)).status).toBe(200);
    const saved = await send('POST', '/api/staff/safety-video', {
      server: bucketApp,
      cookie: site.cookie,
      payload: { uploadId: t.uploadId },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(SafetyVideoSettings.parse(saved.json()).video?.version).toBe(1);
    // Only the checked copy is kept, hashed by the server.
    const { rows } = await admin.query<{ storage_key: string; sha256: string }>(
      `SELECT storage_key, sha256 FROM safety_videos WHERE id = $1`,
      [SafetyVideoSettings.parse(saved.json()).video?.id],
    );
    expect(rows[0]?.sha256).toBe(sha256(MP4));
    expect(mock.objects.get(rows[0]?.storage_key ?? '')?.body.equals(MP4)).toBe(true);

    const play = SafetyVideoPlayback.parse(
      (
        await send('GET', `/api/entry/${site.entryToken}/safety-video`, { server: bucketApp })
      ).json(),
    );
    const url = new URL(play.url);
    expect(url.searchParams.get('X-Amz-Expires')).toBe(String(PLAYBACK_TTL_SECONDS));
    expect(PLAYBACK_TTL_SECONDS).toBe(1200);
    expect(url.searchParams.get('response-content-type')).toBe('video/mp4');
    const part = await fetch(play.url, { headers: { range: 'bytes=0-' } });
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer()).equals(MP4)).toBe(true);
    // 21 minutes on, the same link is refused; a new one works.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 21 * 60_000 });
    try {
      expect((await fetch(play.url, { headers: { range: 'bytes=0-99' } })).status).toBe(403);
      const fresh = SafetyVideoPlayback.parse(
        (
          await send('GET', `/api/entry/${site.entryToken}/safety-video`, { server: bucketApp })
        ).json(),
      );
      expect((await fetch(fresh.url, { headers: { range: 'bytes=0-99' } })).status).toBe(206);
    } finally {
      vi.useRealTimers();
    }
  });

  it('with a bucket, refuses a file that is not an MP4 and deletes it; a replaced file is listed for deletion', async () => {
    const site = await signUpAndSignIn(bucketApp, 'Bucket Swap Foods', 'food_plant');
    const sendFile = async (body: Buffer) => {
      const t = UploadTicket.parse(
        (
          await send('POST', '/api/staff/safety-video/uploads', {
            server: bucketApp,
            cookie: site.cookie,
            payload: { contentType: 'video/mp4', size: body.length },
          })
        ).json(),
      );
      expect((await putTo(t, body)).status).toBe(200);
      return {
        t,
        res: await send('POST', '/api/staff/safety-video', {
          server: bucketApp,
          cookie: site.cookie,
          payload: { uploadId: t.uploadId },
        }),
      };
    };
    const html = await sendFile(htmlOf());
    expect(html.res.statusCode).toBe(400);
    const first = await sendFile(MP4);
    expect(first.res.statusCode).toBe(200);
    const { rows: before } = await admin.query<{ storage_key: string }>(
      `SELECT storage_key FROM safety_videos WHERE id = $1`,
      [SafetyVideoSettings.parse(first.res.json()).video?.id],
    );
    const oldKey = before[0]?.storage_key ?? '';
    expect((await sendFile(MP4)).res.statusCode).toBe(200);
    const { rows } = await admin.query(`SELECT 1 FROM storage.deletions WHERE storage_key = $1`, [
      oldKey,
    ]);
    expect(rows).toHaveLength(1);
  });
});

describe('a watch at the gate', () => {
  it('a full watch counts: without one the sign-in asks for it, with one the record shows it', async () => {
    const { site, contractor, video } = await siteWithVideo();
    expect(video).toMatchObject({ version: 1, atGate: true });
    const none = await signIn(site, contractor);
    expect(none.statusCode).toBe(409);
    expect(code(none)).toBe('video_needed');
    const watched = await signIn(site, contractor, { safetyVideoWatched: video.id });
    expect(watched.statusCode, watched.body).toBe(200);
    const { visitId } = await visitIdOf(site, watched);
    const record = await detail(site, visitId);
    expect(record.safetyVideo).toMatchObject({ version: 1, place: 'gate', earlierVisit: false });
  });

  it('skipping ahead does not count: the player never reports the watch, so the site has none', async () => {
    // The player sends the video's id only after "ended" with nothing skipped
    // (apps/web/src/entry/watch-tracker.ts; its browser test seeks ahead). A
    // sign-in with another id, or none, is a sign-in without a watch.
    const { site, contractor } = await siteWithVideo();
    const res = await signIn(site, contractor, {
      safetyVideoWatched: '00000000-0000-4000-8000-000000000000',
    });
    expect(code(res)).toBe('video_needed');
  });

  it('a returning phone is covered by its earlier watch, until the video is replaced', async () => {
    const { site, contractor, video } = await siteWithVideo();
    const email = uniqueEmail();
    const first = await signIn(site, contractor, { email, safetyVideoWatched: video.id });
    const { signed } = await visitIdOf(site, first);
    if (!signed.returningToken) throw new Error('no token');
    const again = await signIn(site, contractor, { email, returningToken: signed.returningToken });
    expect(again.statusCode, again.body).toBe(200);
    const { visitId } = await visitIdOf(site, again);
    expect((await detail(site, visitId)).safetyVideo).toMatchObject({
      version: 1,
      place: 'gate',
      earlierVisit: true,
    });

    // A replaced video needs a fresh watch: neither the earlier watch nor the old id counts.
    expect((await upload(site)).statusCode).toBe(200);
    const v2 = (await configOf(site)).site.safetyVideo;
    expect(v2?.version).toBe(2);
    const old = await signIn(site, contractor, {
      email,
      returningToken: signed.returningToken,
      safetyVideoWatched: video.id,
    });
    expect(code(old)).toBe('video_needed');
    const fresh = await signIn(site, contractor, {
      email,
      returningToken: signed.returningToken,
      safetyVideoWatched: v2?.id ?? '',
    });
    expect(fresh.statusCode, fresh.body).toBe(200);
    const { visitId: freshId } = await visitIdOf(site, fresh);
    expect((await detail(site, freshId)).safetyVideo).toMatchObject({ version: 2, place: 'gate' });
  });

  it('with the switch off, an unwatched visitor is stopped at the gate and told to watch before signing in', async () => {
    const { site, contractor, video } = await siteWithVideo();
    const off = await send('PUT', '/api/staff/safety-video/at-gate', {
      cookie: site.cookie,
      payload: { atGate: false },
    });
    expect(SafetyVideoSettings.parse(off.json()).atGate).toBe(false);
    expect((await configOf(site)).site.safetyVideo?.atGate).toBe(false);
    const none = await signIn(site, contractor);
    expect(none.statusCode).toBe(409);
    expect(code(none)).toBe('video_before_arrival');
    // Playing it at the gate anyway does not count while the switch is off.
    const atGate = await signIn(site, contractor, { safetyVideoWatched: video.id });
    expect(code(atGate)).toBe('video_before_arrival');
    const { rows } = await admin.query(
      `SELECT 1 FROM visits v JOIN entry_points e ON e.id = v.entry_point_id
        JOIN locations l ON l.id = e.location_id WHERE l.id = (
          SELECT location_id FROM safety_videos WHERE id = $1)`,
      [video.id],
    );
    expect(rows).toHaveLength(0);
  });
});

describe('a watch before arriving, through the invite', () => {
  async function invited() {
    const { site, contractor, video } = await siteWithVideo();
    const email = uniqueEmail();
    const made = await send('POST', '/api/staff/invites', {
      cookie: site.cookie,
      payload: { name: 'Ana Ruiz', email, visitorTypeId: contractor.id, visitOn: denverToday() },
    });
    expect(made.statusCode, made.body).toBe(200);
    InviteSummary.parse(made.json());
    const sent = (await emailsTo(email)).find((e) => e.template === 'visitor_invite');
    const token = new URL(String(sent?.data.link)).pathname.split('/').at(-1) ?? '';
    const ready = await send('POST', `/api/invites/${token}`, {
      payload: {
        language: 'en',
        person: { firstName: 'Ana', lastName: 'Ruiz' },
        signatures: contractor.agreements.map((a) => ({
          revisionId: a.revisionId,
          contentHash: a.contentHash.en ?? '',
          signedName: 'Ana Ruiz',
        })),
        documents: [],
      },
    });
    expect(ready.statusCode, ready.body).toBe(200);
    InviteSubmitResponse.parse(ready.json());
    return { site, contractor, video, email, token };
  }
  const gate = (o: Awaited<ReturnType<typeof invited>>, extra: Partial<SignInRequest> = {}) =>
    send('POST', `/api/entry/${o.site.entryToken}/visits`, {
      payload: {
        visitorTypeId: o.contractor.id,
        language: 'en',
        person: { firstName: 'Ana', lastName: 'Ruiz', email: o.email },
        answers: answersFor(o.contractor),
        signatures: [],
        documents: [],
        inviteToken: o.token,
        ...extra,
      },
    });

  it('the invite page offers the video, records a full watch, and the gate takes it', async () => {
    const o = await invited();
    const page = InvitePage.parse((await send('GET', `/api/invites/${o.token}`)).json());
    if (page.state !== 'open') throw new Error('not open');
    expect(page.safetyVideo).toMatchObject({ id: o.video.id, version: 1 });
    expect(page.videoWatched).toBe(false);
    const play = SafetyVideoPlayback.parse(
      (await send('GET', `/api/invites/${o.token}/safety-video`)).json(),
    );
    expect(play.url).toBe(`/api/invites/${o.token}/safety-video/file`);
    const watched = await send('POST', `/api/invites/${o.token}/safety-video/watched`, {
      payload: { videoId: o.video.id },
    });
    expect(watched.statusCode, watched.body).toBe(200);
    const w = SafetyVideoWatchResponse.parse(watched.json());
    expect(w.version).toBe(1);
    // The same watch again is the same answer, never a second row.
    const twice = SafetyVideoWatchResponse.parse(
      (
        await send('POST', `/api/invites/${o.token}/safety-video/watched`, {
          payload: { videoId: o.video.id },
        })
      ).json(),
    );
    expect(twice.watchedAt).toBe(w.watchedAt);
    const check = InviteCheckResponse.parse(
      (
        await send('POST', `/api/entry/${o.site.entryToken}/invite`, {
          payload: { token: o.token, visitorTypeId: o.contractor.id },
        })
      ).json(),
    );
    expect(check.videoWatched).toBe(true);

    const res = await gate(o);
    expect(res.statusCode, res.body).toBe(200);
    const { visitId } = await visitIdOf(o.site, res);
    const record = await detail(o.site, visitId);
    expect(record.safetyVideo).toMatchObject({ version: 1, place: 'invite', earlierVisit: false });
    expect(record.safetyVideo?.watchedAt).toBe(w.watchedAt);
    // The audit packet carries it too.
    const { rows } = await admin.query<{ org_id: string }>(
      'SELECT org_id FROM visits WHERE id = $1',
      [visitId],
    );
    const records = await withTenant(db, rows[0]?.org_id ?? '', (tx) =>
      loadExport(tx, { from: denverToday(), to: denverToday() }, { name: 'Test auditor' }),
    );
    expect(records.visits.find((v) => v.id === visitId)?.safetyVideo).toMatchObject({
      version: 1,
      place: 'invite',
    });
  });

  it('a watch of a replaced version needs a fresh one; the switch off accepts only the invite’s watch', async () => {
    const o = await invited();
    expect(
      (
        await send('POST', `/api/invites/${o.token}/safety-video/watched`, {
          payload: { videoId: o.video.id },
        })
      ).statusCode,
    ).toBe(200);
    expect((await upload(o.site)).statusCode).toBe(200);
    const page = InvitePage.parse((await send('GET', `/api/invites/${o.token}`)).json());
    if (page.state !== 'open') throw new Error('not open');
    expect(page.safetyVideo?.version).toBe(2);
    expect(page.videoWatched).toBe(false);
    // The old version's id is refused on the invite page too.
    const stale = await send('POST', `/api/invites/${o.token}/safety-video/watched`, {
      payload: { videoId: o.video.id },
    });
    expect(code(stale)).toBe('video_needed');
    await send('PUT', '/api/staff/safety-video/at-gate', {
      cookie: o.site.cookie,
      payload: { atGate: false },
    });
    expect(code(await gate(o))).toBe('video_before_arrival');
    expect(
      (
        await send('POST', `/api/invites/${o.token}/safety-video/watched`, {
          payload: { videoId: page.safetyVideo?.id },
        })
      ).statusCode,
    ).toBe(200);
    const res = await gate(o);
    expect(res.statusCode, res.body).toBe(200);
  });
});

describe('a walk-in with "at the gate" off: watched on their own phone, from the gate’s code', () => {
  async function switchedOff() {
    const o = await siteWithVideo();
    await send('PUT', '/api/staff/safety-video/at-gate', {
      cookie: o.site.cookie,
      payload: { atGate: false },
    });
    return o;
  }
  const ticketFor = async (site: SignedUp) => {
    const res = await send('POST', `/api/entry/${site.entryToken}/safety-video/tickets`);
    expect(res.statusCode, res.body).toBe(200);
    return VideoTicket.parse(res.json());
  };
  const status = async (site: SignedUp, token: string) =>
    VideoTicketStatus.parse(
      (
        await send('POST', `/api/entry/${site.entryToken}/safety-video/tickets/status`, {
          payload: { token },
        })
      ).json(),
    ).state;

  it('phone watch, then sign-in at the gate succeeds; without the watch it is still refused', async () => {
    const { site, contractor, video } = await switchedOff();
    const ticket = await ticketFor(site);
    expect(await status(site, ticket.token)).toBe('waiting');
    // Not watched yet: the sign-in with the ticket is refused as before.
    const early = await signIn(site, contractor, { safetyVideoTicket: ticket.token });
    expect(code(early)).toBe('video_before_arrival');

    // On the visitor's own phone: the page, the video, played to the end.
    const page = VideoTicketPage.parse(
      (await send('GET', `/api/video-tickets/${ticket.token}`)).json(),
    );
    expect(page).toMatchObject({ state: 'open', safetyVideo: { id: video.id, version: 1 } });
    const play = SafetyVideoPlayback.parse(
      (await send('GET', `/api/video-tickets/${ticket.token}/safety-video`)).json(),
    );
    expect((await send('GET', play.url, { headers: { range: 'bytes=0-9' } })).statusCode).toBe(206);
    const watched = await send('POST', `/api/video-tickets/${ticket.token}/watched`, {
      payload: { videoId: video.id },
    });
    expect(watched.statusCode, watched.body).toBe(200);
    expect(await status(site, ticket.token)).toBe('watched');

    const res = await signIn(site, contractor, { safetyVideoTicket: ticket.token });
    expect(res.statusCode, res.body).toBe(200);
    const { visitId } = await visitIdOf(site, res);
    expect((await detail(site, visitId)).safetyVideo).toMatchObject({
      version: 1,
      place: 'phone',
      earlierVisit: false,
    });
    // Taken once: the same ticket covers no one else, and the gate sees it ended.
    expect(code(await signIn(site, contractor, { safetyVideoTicket: ticket.token }))).toBe(
      'video_before_arrival',
    );
    expect(await status(site, ticket.token)).toBe('ended');
    // Without any watch, a walk-in is still refused.
    expect(code(await signIn(site, contractor))).toBe('video_before_arrival');
  });

  it('a ticket counts only at its own site, for the current version, and runs out', async () => {
    const a = await switchedOff();
    const b = await switchedOff();
    const ticket = await ticketFor(a.site);
    await send('POST', `/api/video-tickets/${ticket.token}/watched`, {
      payload: { videoId: a.video.id },
    });
    // Another site's gate sees nothing and takes nothing.
    expect(await status(b.site, ticket.token)).toBe('ended');
    expect(code(await signIn(b.site, b.contractor, { safetyVideoTicket: ticket.token }))).toBe(
      'video_before_arrival',
    );
    // Replaced after the watch: the ticket counts for nothing.
    expect((await upload(a.site)).statusCode).toBe(200);
    expect(await status(a.site, ticket.token)).toBe('ended');
    expect(code(await signIn(a.site, a.contractor, { safetyVideoTicket: ticket.token }))).toBe(
      'video_before_arrival',
    );
    // An hour on, an unwatched ticket's link has ended.
    const late = await ticketFor(a.site);
    await admin.query(
      `UPDATE video_watch_tickets SET created_at = now() - interval '61 minutes'
        WHERE token_hash = encode(sha256($1::bytea), 'hex')`,
      [late.token],
    );
    expect(await status(a.site, late.token)).toBe('ended');
    const v2 = (await configOf(a.site)).site.safetyVideo;
    const res = await send('POST', `/api/video-tickets/${late.token}/watched`, {
      payload: { videoId: v2?.id },
    });
    expect(res.statusCode).toBe(410);
  });

  it('keeps the link’s token out of the logs, and only its hash in the database', async () => {
    const { site } = await switchedOff();
    const ticket = await ticketFor(site);
    expect(redactPathSecrets(`/w/${ticket.token}`)).toBe('/w/[redacted]');
    expect(redactPathSecrets(`/api/video-tickets/${ticket.token}/safety-video`)).toBe(
      '/api/video-tickets/[redacted]/safety-video',
    );
    const { rows } = await admin.query(
      `SELECT * FROM video_watch_tickets WHERE token_hash = encode(sha256($1::bytea), 'hex')`,
      [ticket.token],
    );
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0])).not.toContain(ticket.token);
  });
});

describe('at every location (decision 0095)', () => {
  /** A second location, added from Setup; its own "Main entrance" gate, signed in as the same owner. */
  async function secondGate(site: SignedUp): Promise<SignedUp> {
    const added = await send('POST', '/api/locations', {
      cookie: site.cookie,
      payload: { key: crypto.randomUUID(), name: 'Dock B', timezone: 'America/Chicago' },
    });
    expect(added.statusCode, added.body).toBe(200);
    const points = EntryPointInfos.parse(
      (await send('GET', '/api/staff/entry-points', { cookie: site.cookie })).json(),
    );
    const dock = points.find((p) => p.kind === 'qr' && p.locationName === 'Dock B');
    const token = dock?.url ? new URL(dock.url).pathname.split('/').at(-1) : undefined;
    if (!token) throw new Error('no QR code at the new location');
    expect(token).not.toBe(site.entryToken);
    return { ...site, entryToken: token };
  }

  it('a visitor at the second location is asked for the site’s video, cannot skip it, and a full watch counts', async () => {
    const { site, contractor, video } = await siteWithVideo();
    const dock = await secondGate(site);
    // The same video, the same switch, and it plays from the new gate.
    expect((await configOf(dock)).site.safetyVideo).toEqual(video);
    const play = SafetyVideoPlayback.parse(
      (await send('GET', `/api/entry/${dock.entryToken}/safety-video`)).json(),
    );
    expect(play).toMatchObject({ videoId: video.id, version: 1 });
    expect((await send('GET', play.url, { headers: { range: 'bytes=0-9' } })).statusCode).toBe(206);

    // Not watched, or "watched" with any other id (skipping ahead never reports one): refused.
    expect(code(await signIn(dock, contractor))).toBe('video_needed');
    expect(
      code(
        await signIn(dock, contractor, {
          safetyVideoWatched: '00000000-0000-4000-8000-000000000000',
        }),
      ),
    ).toBe('video_needed');

    const watched = await signIn(dock, contractor, { safetyVideoWatched: video.id });
    expect(watched.statusCode, watched.body).toBe(200);
    const { visitId } = await visitIdOf(dock, watched);
    const record = await detail(site, visitId);
    expect(record.locationName).toBe('Dock B');
    expect(record.safetyVideo).toMatchObject({ version: 1, place: 'gate', earlierVisit: false });
  });

  it('a watch at one location covers the same phone at the other, until the video is replaced', async () => {
    const { site, contractor, video } = await siteWithVideo();
    const dock = await secondGate(site);
    const email = uniqueEmail();
    const first = await signIn(site, contractor, { email, safetyVideoWatched: video.id });
    const { signed } = await visitIdOf(site, first);
    if (!signed.returningToken) throw new Error('no token');
    const again = await signIn(dock, contractor, { email, returningToken: signed.returningToken });
    expect(again.statusCode, again.body).toBe(200);
    const { visitId } = await visitIdOf(dock, again);
    expect((await detail(site, visitId)).safetyVideo).toMatchObject({
      version: 1,
      earlierVisit: true,
    });
    // Replaced: the new version, at both gates, and the earlier watch no longer counts.
    expect((await upload(site)).statusCode).toBe(200);
    const v2 = (await configOf(dock)).site.safetyVideo;
    expect(v2?.version).toBe(2);
    expect((await configOf(site)).site.safetyVideo).toEqual(v2);
    expect(
      code(await signIn(dock, contractor, { email, returningToken: signed.returningToken })),
    ).toBe('video_needed');
  });

  it('the gate rules hold at the second location: switch off, the walk-in’s own phone, its own gate’s code', async () => {
    const { site, contractor, video } = await siteWithVideo();
    const dock = await secondGate(site);
    await send('PUT', '/api/staff/safety-video/at-gate', {
      cookie: site.cookie,
      payload: { atGate: false },
    });
    expect((await configOf(dock)).site.safetyVideo?.atGate).toBe(false);
    // Off: nobody unwatched gets in, and playing it at the gate does not count.
    expect(code(await signIn(dock, contractor))).toBe('video_before_arrival');
    expect(code(await signIn(dock, contractor, { safetyVideoWatched: video.id }))).toBe(
      'video_before_arrival',
    );

    // The walk-in's code from this gate, watched on their own phone, then signed in here.
    const made = await send('POST', `/api/entry/${dock.entryToken}/safety-video/tickets`);
    expect(made.statusCode, made.body).toBe(200);
    const ticket = VideoTicket.parse(made.json());
    expect(
      (
        await send('POST', `/api/video-tickets/${ticket.token}/watched`, {
          payload: { videoId: video.id },
        })
      ).statusCode,
    ).toBe(200);
    // Another gate of the same site does not take this gate's code.
    expect(code(await signIn(site, contractor, { safetyVideoTicket: ticket.token }))).toBe(
      'video_before_arrival',
    );
    const res = await signIn(dock, contractor, { safetyVideoTicket: ticket.token });
    expect(res.statusCode, res.body).toBe(200);
    const { visitId } = await visitIdOf(dock, res);
    expect((await detail(site, visitId)).safetyVideo).toMatchObject({ version: 1, place: 'phone' });
  });
});

describe('retention', () => {
  it('a visit’s watch goes with its visit, and an unused invite’s with its invite', async () => {
    const { site, contractor, video } = await siteWithVideo();
    const res = await signIn(site, contractor, { safetyVideoWatched: video.id });
    const { visitId } = await visitIdOf(site, res);
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(
      `UPDATE visits SET signed_in_at = now() - interval '30 years', signed_out_at = now() - interval '30 years', signed_out_method = 'self' WHERE id = $1`,
      [visitId],
    );
    await admin.query('COMMIT');
    const email = uniqueEmail();
    const made = InviteSummary.parse(
      (
        await send('POST', '/api/staff/invites', {
          cookie: site.cookie,
          payload: { name: 'Bo Diaz', email, visitorTypeId: contractor.id, visitOn: denverToday() },
        })
      ).json(),
    );
    const sent = (await emailsTo(email)).find((e) => e.template === 'visitor_invite');
    const token = new URL(String(sent?.data.link)).pathname.split('/').at(-1) ?? '';
    await send('POST', `/api/invites/${token}/safety-video/watched`, {
      payload: { videoId: video.id },
    });
    await admin.query(`UPDATE invites SET visit_on = current_date - 91 WHERE id = $1`, [made.id]);

    await admin.query('SELECT app.purge_expired_records()');
    const left = await admin.query(
      `SELECT (SELECT count(*)::int FROM visit_video_watches WHERE visit_id = $1) AS visit,
              (SELECT count(*)::int FROM invite_video_watches WHERE invite_id = $2) AS invite,
              (SELECT count(*)::int FROM visits WHERE id = $1) AS visits`,
      [visitId, made.id],
    );
    expect(left.rows[0]).toEqual({ visit: 0, invite: 0, visits: 0 });
  });
});
