// The public website: the front page, the legal documents (decision 0020), and
// help and the guides (decision 0039).
// Served by the same service as the app, on every address it answers to: the
// root domain (entrisa.com) and the app's own (app.entrisa.com). Links to
// sign up or sign in always point at the app's address, PUBLIC_URL.
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { COMPANY, LEGAL_DOCUMENTS } from '@app/shared/legal';
import { homePage } from '../site/home.ts';
import { comparePages } from '../site/compare.ts';
import { quickstartPage, securityPage } from '../site/guides.ts';
import { escapeHtml, legalPage, notFoundPage } from '../site/pages.ts';
import { publicPagesFor } from '../site/registry.ts';
import { SOLUTIONS, solutionPage, solutionsFor } from '../site/solutions.ts';
import { llmsTxt } from '../site/llms.ts';
import { supportPage } from '../site/support.ts';
import { videoCheckPage } from '../site/video-check.ts';
import { DEMO_ENTRY_TOKEN } from '../domain/demo.ts';

export const siteRoutes =
  (
    publicUrl: string,
    options: { demoEnabled?: boolean; schedulingEnabled?: boolean } = {},
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const appUrl = publicUrl.replace(/\/+$/, '');
    // Pages change only with a deploy; a short cache keeps them quick without
    // ever showing yesterday's prices for long.
    const html = (body: string) => ({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=300',
      body,
    });
    const demo = options.demoEnabled === true;
    // The video's cut follows the scheduling switch (decision 0050).
    const home = html(homePage(appUrl, { demo, scheduling: options.schedulingEnabled === true }));

    // The live demo (decision 0049): /try sends to the demo site's check-in on
    // the app's address. While the demo is off it is the ordinary 404 page.
    app.get(
      '/try',
      { config: { access: 'public', file: true, rateLimit: { max: 60, timeWindow: '1 minute' } } },
      async (_request, reply) => {
        if (!demo) {
          reply.callNotFound();
          return reply;
        }
        return reply
          .header('cache-control', 'no-store')
          .redirect(`${appUrl}/e/${DEMO_ENTRY_TOKEN}`, 302);
      },
    );
    // The temporary video diagnostic pages: not linked, noindex, not in the
    // sitemap. /video-check-nocsp is the same page with no CSP header.
    for (const [path, withCsp] of [
      ['/video-check', true],
      ['/video-check-nocsp', false],
    ] as const) {
      const body = videoCheckPage(withCsp);
      app.get(
        path,
        {
          config: {
            access: 'public',
            file: true,
            rateLimit: { max: 60, timeWindow: '1 minute' },
            ...(withCsp ? {} : { noContentSecurityPolicy: true as const }),
          },
        },
        async (_request, reply) =>
          reply
            .headers({ 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' })
            .type('text/html; charset=utf-8')
            .send(body),
      );
    }
    const legal = Object.fromEntries(
      LEGAL_DOCUMENTS.map((doc) => [doc, html(legalPage(doc, appUrl, demo))]),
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

    // Help and the guides (decision 0039), on every address, like the legal pages.
    for (const [path, body] of [
      ['/support', supportPage(appUrl, undefined, demo)],
      ['/quickstart', quickstartPage(appUrl, demo)],
      ['/security', securityPage(appUrl, demo)],
    ] as const) {
      const page = html(body);
      app.get(path, { config: { access: 'public', file: true } }, async (_request, reply) =>
        reply
          .headers({ 'cache-control': page['cache-control'] })
          .type(page['content-type'])
          .send(page.body),
      );
    }

    // The comparison pages (decision 0052), limited like /try: they are read
    // by crawlers more than by people.
    for (const [path, body] of comparePages(appUrl, demo)) {
      const page = html(body);
      app.get(
        path,
        {
          config: { access: 'public', file: true, rateLimit: { max: 60, timeWindow: '1 minute' } },
        },
        async (_request, reply) =>
          reply
            .headers({ 'cache-control': page['cache-control'] })
            .type(page['content-type'])
            .send(page.body),
      );
    }

    // The solution pages (decision 0051), rate-limited like /try. The dock page
    // is the ordinary 404 unless scheduling is on, as /try is for the demo.
    const scheduling = options.schedulingEnabled === true;
    const notFound = notFoundPage(appUrl, demo);
    const served = new Set(solutionsFor({ scheduling }).map((s) => s.path));
    for (const solution of SOLUTIONS) {
      const page = served.has(solution.path)
        ? html(solutionPage(solution, appUrl, { demo, scheduling }))
        : null;
      app.get(
        solution.path,
        {
          config: {
            access: 'public',
            file: true,
            rateLimit: { max: 60, timeWindow: '1 minute' },
          },
        },
        async (_request, reply) => {
          // The site's own 404 page, as for any address it does not have (not
          // callNotFound, which answers the API's JSON 404).
          if (!page) {
            return reply
              .code(404)
              .header('cache-control', 'no-cache')
              .type('text/html; charset=utf-8')
              .send(notFound);
          }
          return reply
            .headers({ 'cache-control': page['cache-control'] })
            .type(page['content-type'])
            .send(page.body);
        },
      );
    }

    // For search engines: everything may be read, and the sitemap says what
    // there is. Both name the public website (entrisa.com), never the app's
    // address, so search engines index the site people should find (decision 0034).
    const website = COMPANY.website.replace(/\/+$/, '');
    const llms = llmsTxt({ scheduling });
    const robots = `User-agent: *\nAllow: /\nSitemap: ${website}/sitemap.xml\n`;
    app.get('/robots.txt', { config: { access: 'public', file: true } }, async (_request, reply) =>
      reply
        .headers({ 'cache-control': 'public, max-age=3600' })
        .type('text/plain; charset=utf-8')
        .send(robots),
    );
    // Every registry page that answers (decision 0054): a row whose page is not
    // served, or not served here, is left out rather than listed as a dead link.
    // The pages change only with a deploy, so the deploy's date is when each
    // one last changed, unless its row says otherwise. Worked out once, on the
    // first request, when every route is registered.
    const deployed = new Date().toISOString().slice(0, 10);
    let sitemap: Promise<string> | undefined;
    const buildSitemap = async () => {
      const urls: string[] = [];
      // A switched page (the dock page) is a row only while its switch is on.
      for (const page of publicPagesFor({ scheduling })) {
        const res = await app.inject({ method: 'GET', url: page.path });
        if (res.statusCode !== 200) continue;
        urls.push(
          `  <url><loc>${escapeHtml(`${website}${page.path}`)}</loc><lastmod>${page.lastmod ?? deployed}</lastmod></url>`,
        );
      }
      return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
    };
    app.get('/sitemap.xml', { config: { access: 'public', file: true } }, async (_request, reply) =>
      reply
        .headers({ 'cache-control': 'public, max-age=3600' })
        .type('application/xml; charset=utf-8')
        .send(
          await (sitemap ??= buildSitemap().catch((error: unknown) => {
            sitemap = undefined;
            throw error;
          })),
        ),
    );

    // A short summary of the site for language-model tools (llmstxt.org). Not
    // a ranking lever: search engines ignore it (decision 0043).
    app.get('/llms.txt', { config: { access: 'public', file: true } }, async (_request, reply) =>
      reply
        .headers({ 'cache-control': 'public, max-age=3600' })
        .type('text/plain; charset=utf-8')
        .send(llms),
    );

    done();
  };
