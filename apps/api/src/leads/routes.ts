// Lead follow-up routes (decision 0023).
import { LeadsConfig } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { notFound } from '../http/http-error.ts';
import { escapeHtml, layout } from '../site/pages.ts';
import type { LeadsSettings } from './settings.ts';
import { InboundEmail, receiveReply, secretMatches } from './inbound-email.ts';
import { receiveSms } from './sms/inbound.ts';
import type { SmsProvider } from './sms/provider.ts';
import { unsubscribe, verifyUnsubscribeToken } from './unsubscribe.ts';

const TokenParams = z.object({ token: z.string().max(120) });

/** For logs: the reply webhook's path secret, masked. */
export const redactPathSecrets = (url: string): string =>
  url
    .replace(/(\/api\/leads\/email\/inbound\/)[^/?#]+/, '$1[redacted]')
    // An invite link (decision 0088): the page and its API calls.
    .replace(/^(\/i\/|\/api\/invites\/)[^/?#]+/, '$1[redacted]')
    // A safety video watch ticket's link (decision 0089): the page and its API calls.
    .replace(/^(\/w\/|\/api\/video-tickets\/)[^/?#]+/, '$1[redacted]')
    // A contractor's certificate links (decision 0099): the upload page, its API, the opt-out.
    .replace(/^(\/c\/|\/api\/certificate-links\/|\/certificates\/stop\/)[^/?#]+/, '$1[redacted]');

function unsubscribePage(appUrl: string, action: string | null, done: boolean): string {
  const body = done
    ? `<p>You won't get any more of these emails. Sign-in links and account emails still arrive.</p>
<p lang="es">No recibirá más de estos correos. Los enlaces para entrar y los correos de su cuenta siguen llegando.</p>`
    : action
      ? `<p>Stop the follow-up emails from Lowry at Entrisa? Sign-in links and account emails still arrive.</p>
<p lang="es">¿Dejar de recibir los correos de seguimiento de Lowry de Entrisa? Los enlaces para entrar y los correos de su cuenta siguen llegando.</p>
<form method="post" action="${escapeHtml(action)}"><button class="cta" type="submit">Unsubscribe · Darse de baja</button></form>`
      : `<p>This unsubscribe link isn't valid. Write to <a href="mailto:hello@entrisa.com">hello@entrisa.com</a> and we'll take you off the list.</p>`;
  return layout(
    'Unsubscribe · Entrisa',
    'Stop follow-up emails from Entrisa.',
    appUrl,
    `<main class="doc"><h1>${done ? 'You’re unsubscribed' : 'Unsubscribe'}</h1>\n${body}</main>`,
    '',
    // Opening this page must change nothing and run nothing; its menu still
    // opens and closes without script (decision 0029).
    { menuScript: false },
  );
}

export const leadsRoutes =
  (
    db: Database,
    settings: LeadsSettings,
    publicUrl: string,
    sms: SmsProvider,
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const appUrl = publicUrl.replace(/\/+$/, '');
    // One-click unsubscribe (RFC 8058) posts a form body, nothing in it used;
    // the SMS provider posts one too, read as parameters.
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 4096 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    // Whether the sign-up form offers the optional mobile number. Off until
    // LEADS_PHONE_CAPTURE is set, so the field stays hidden in production.
    app.get(
      '/api/leads/config',
      { config: { access: 'public' }, schema: { response: { 200: LeadsConfig } } },
      () => ({ phoneCapture: settings.enabled && settings.phoneCapture }),
    );

    // The link in every follow-up's footer: a page with one button, no script.
    // It works even with lead follow-up switched off since.
    app.get(
      '/leads/unsubscribe/:token',
      { config: { access: 'public', file: true }, schema: { params: TokenParams } },
      async (request, reply) => {
        const valid = verifyUnsubscribeToken(settings.signingSecret, request.params.token);
        return reply
          .code(valid ? 200 : 404)
          .header('cache-control', 'no-store')
          .type('text/html; charset=utf-8')
          .send(unsubscribePage(appUrl, valid ? request.url : null, false));
      },
    );

    // The page's button, and mail apps' one-click unsubscribe, which post from
    // elsewhere: the signed token is the proof, as a webhook's signature is.
    app.post(
      '/leads/unsubscribe/:token',
      {
        config: {
          access: 'public',
          file: true,
          signedWebhook: true,
          rateLimit: { max: 30, timeWindow: '1 minute' },
        },
        schema: { params: TokenParams },
      },
      async (request, reply) => {
        const hash = verifyUnsubscribeToken(settings.signingSecret, request.params.token);
        if (hash) await unsubscribe(db, hash, new Date());
        return reply
          .code(hash ? 200 : 404)
          .header('cache-control', 'no-store')
          .type('text/html; charset=utf-8')
          .send(unsubscribePage(appUrl, null, hash !== null));
      },
    );
    // A reply to a follow-up, forwarded by the Reply-To address's mail host.
    // Off (404) unless LEADS_INBOUND_SECRET is set; the secret in the path is
    // its proof, as a signature is a webhook's.
    app.post(
      '/api/leads/email/inbound/:secret',
      {
        config: {
          access: 'public',
          signedWebhook: true,
          rateLimit: { max: 120, timeWindow: '1 minute' },
        },
        schema: {
          params: z.object({ secret: z.string().max(200) }),
          body: InboundEmail,
          response: { 200: z.object({ received: z.literal(true) }) },
        },
        // Before the body is read or checked: without the secret, the route
        // is not there.
        onRequest: (request, _reply, next) => {
          const { secret } = request.params as { secret?: string };
          next(secretMatches(settings.inboundSecret, secret ?? '') ? undefined : notFound());
        },
      },
      async (request) => {
        const outcome = await receiveReply(db, request.body, new Date());
        request.log.info({ outcome }, 'lead reply received');
        return { received: true as const };
      },
    );
    // Texts back to Lowry's number, from the SMS provider. Its signature is
    // its proof: unsigned requests are refused with 403.
    app.post(
      '/api/leads/sms/inbound',
      {
        config: {
          access: 'public',
          file: true,
          signedWebhook: true,
          rateLimit: { max: 120, timeWindow: '1 minute' },
        },
      },
      async (request, reply) => {
        const params = Object.fromEntries(
          new URLSearchParams(typeof request.body === 'string' ? request.body : ''),
        );
        const message = sms.verifyInbound({
          url: `${appUrl}${request.url}`,
          headers: request.headers,
          params,
        });
        if (!message) return reply.code(403).type('text/plain').send('Signature does not match');
        const outcome = await receiveSms(db, message, new Date(), {
          providerHandlesKeywords: settings.providerHandlesKeywords,
        });
        request.log.info({ outcome: outcome.kind }, 'lead text received');
        const answer = outcome.kind === 'help' && outcome.reply ? outcome.reply : null;
        return reply
          .type('text/xml')
          .send(
            answer
              ? `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escapeHtml(answer)}</Message></Response>`
              : '<?xml version="1.0" encoding="UTF-8"?><Response/>',
          );
      },
    );
    done();
  };
