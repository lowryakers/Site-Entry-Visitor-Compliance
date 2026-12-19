// Sign-up, sign-in links and sessions.
import {
  ConsumeLinkRequest,
  hasLeanSetup,
  LinkSent,
  LoginRequest,
  PackChoices,
  type Pack,
  SessionInfo,
  SignedOut,
  SignUpRequest,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { withTenant } from '../db/tenant.ts';
import {
  endSession,
  requestLogin,
  sessionInfo,
  SESSION_DAYS,
  signUp,
  useLoginLink,
  type AccountsContext,
} from '../domain/accounts.ts';
import { SlidingWindow } from '../domain/sliding-window.ts';
import { HttpError } from '../http/http-error.ts';
import { SESSION_COOKIE, userOf } from '../http/user-auth.ts';
import { captureLead, leadContactOf } from '../leads/capture.ts';
import type { LeadsSettings } from '../leads/settings.ts';

// The general sign-up option, offered after the industry packs (decision 0032).
const GENERAL_PACK = 'starter';

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export const authRoutes =
  (
    ctx: AccountsContext,
    packs: ReadonlyMap<string, Pack>,
    leads: { settings: LeadsSettings; onQueued: () => void },
    signupMaxPerHour: number | null = null,
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // All new customers together, an hour at a time: a flood of sign-ups from
    // many addresses stops here, before anything is created (the Dec 11 audit).
    const signups =
      signupMaxPerHour === null ? null : new SlidingWindow(signupMaxPerHour, 60 * 60 * 1000);
    const secure = new URL(ctx.publicUrl).protocol === 'https:';
    const cookie = { path: '/', httpOnly: true, sameSite: 'lax' as const, secure };

    app.get(
      '/api/packs',
      { config: { access: 'public' }, schema: { response: { 200: PackChoices } } },
      () =>
        [...packs.values()]
          // Industry packs first, the general option last (decision 0032).
          .sort(
            (a, b) =>
              Number(a.id === GENERAL_PACK) - Number(b.id === GENERAL_PACK) ||
              a.id.localeCompare(b.id),
          )
          .map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            hasLean: hasLeanSetup(p),
          })),
    );

    app.post(
      '/api/signup',
      {
        config: { access: 'public', ...limit(5) },
        schema: { body: SignUpRequest, response: { 200: LinkSent } },
      },
      async (request) => {
        if (signups?.full()) {
          if (signups.firstRefusal())
            request.log.warn(
              { max: signups.max },
              'sign-up cap reached: new sign-ups refused for the rest of the hour',
            );
          throw new HttpError(
            429,
            'rate_limited',
            'Too many requests. Wait a moment and try again.',
          );
        }
        // Checked first: a bad number or stale consent wording creates nothing.
        const contact = leadContactOf(request.body, leads.settings);
        const { orgId } = await signUp({ ...ctx, log: request.log }, packs, request.body);
        if (orgId !== null) signups?.record();
        // An address that already owns a site was sent a sign-in link: no new lead.
        if (orgId === null) return { sent: true as const };
        // After the sign-up has committed, and never a reason for it to fail.
        try {
          const captured = await captureLead(ctx.db, leads.settings, {
            orgId,
            name: request.body.name,
            email: request.body.email,
            language: request.body.language,
            timezone: request.body.timezone,
            company: request.body.organizationName,
            contact,
          });
          if (captured === 'captured') leads.onQueued();
        } catch (err) {
          request.log.error({ err }, 'lead capture failed; sign-up went ahead');
        }
        return { sent: true as const };
      },
    );

    app.post(
      '/api/auth/login',
      {
        config: { access: 'public', ...limit(5) },
        schema: { body: LoginRequest, response: { 200: LinkSent } },
      },
      async (request) => {
        await requestLogin(ctx, request.body.email, request.body.language);
        return { sent: true as const };
      },
    );

    app.post(
      '/api/auth/consume',
      {
        config: { access: 'public', ...limit(10) },
        schema: { body: ConsumeLinkRequest, response: { 200: SessionInfo } },
      },
      async (request, reply) => {
        const { sessionToken, info } = await useLoginLink(
          ctx.db,
          request.body.token,
          ctx.schedulingEnabled === true,
        );
        reply.setCookie(SESSION_COOKIE, sessionToken, { ...cookie, maxAge: SESSION_DAYS * 86_400 });
        return {
          ...info,
          uploads: ctx.uploads ?? 'inline',
          paperFormDrafts: ctx.paperFormDrafts === true,
          aiReading: ctx.aiReading === true,
          webhooks: ctx.webhooks === true,
          chatAlerts: ctx.chatAlerts === true,
        };
      },
    );

    app.get(
      '/api/me',
      { config: { access: 'user' }, schema: { response: { 200: SessionInfo } } },
      async (request) => {
        const user = userOf(request);
        const info = await withTenant(ctx.db, user.orgId, (tx) =>
          sessionInfo(tx, user.userId, ctx.schedulingEnabled === true),
        );
        return {
          ...info,
          uploads: ctx.uploads ?? 'inline',
          paperFormDrafts: ctx.paperFormDrafts === true,
          aiReading: ctx.aiReading === true,
          webhooks: ctx.webhooks === true,
          chatAlerts: ctx.chatAlerts === true,
        };
      },
    );

    app.post(
      '/api/auth/logout',
      { config: { access: 'user', locations: 'scoped' }, schema: { response: { 200: SignedOut } } },
      async (request, reply) => {
        const user = userOf(request);
        await withTenant(ctx.db, user.orgId, (tx) => endSession(tx, user.sessionId, user.userId));
        reply.clearCookie(SESSION_COOKIE, cookie);
        return { signedOut: true as const };
      },
    );

    done();
  };
