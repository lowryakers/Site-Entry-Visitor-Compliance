// The public website: the front page and the legal documents (decision 0020).
// Served by the same service as the app, on every address it answers to: the
// root domain (entrisa.com) and the app's own (app.entrisa.com). Links to
// sign up or sign in always point at the app's address, PUBLIC_URL.
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { LEGAL_DOCUMENTS } from '@app/shared/legal';
import { homePage } from '../site/home.ts';
import { legalPage } from '../site/pages.ts';

export const siteRoutes =
  (publicUrl: string): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const appUrl = publicUrl.replace(/\/+$/, '');
    // Pages change only with a deploy; a short cache keeps them quick without
    // ever showing yesterday's prices for long.
    const html = (body: string) => ({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300',
      body,
    });
    const home = html(homePage(appUrl));
    const legal = Object.fromEntries(
      LEGAL_DOCUMENTS.map((doc) => [doc, html(legalPage(doc, appUrl))]),
    );

    app.get('/', { config: { access: 'public', file: true } }, async (_request, reply) =>
      reply
        .headers({ 'cache-control': home['cache-control'] })
        .type(home['content-type'])
        .send(home.body),
    );

    for (const doc of LEGAL_DOCUMENTS) {
      const page = legal[doc];
      if (!page) continue;
      app.get(`/${doc}`, { config: { access: 'public', file: true } }, async (_request, reply) =>
        reply
          .headers({ 'cache-control': page['cache-control'] })
          .type(page['content-type'])
          .send(page.body),
      );
    }

    done();
  };
