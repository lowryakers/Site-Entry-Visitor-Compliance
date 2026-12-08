// Lead follow-up routes (decision 0023).
import { LeadsConfig } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { escapeHtml, layout } from '../site/pages.ts';
import type { LeadsSettings } from './settings.ts';
import { unsubscribe, verifyUnsubscribeToken } from './unsubscribe.ts';

const TokenParams = z.object({ token: z.string().max(120) });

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
  );
}

export const leadsRoutes =
  (db: Database, settings: LeadsSettings, publicUrl: string): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const appUrl = publicUrl.replace(/\/+$/, '');
    // One-click unsubscribe (RFC 8058) posts a form body; nothing in it is used.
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
    done();
  };
