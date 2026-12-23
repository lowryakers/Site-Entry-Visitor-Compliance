// The public website: the front page, the legal documents (decision 0020), and
// help and the guides (decision 0039).
// Served by the same service as the app, on every address it answers to: the
// root domain (entrisa.com) and the app's own (app.entrisa.com). Links to
// sign up or sign in always point at the app's address, PUBLIC_URL.
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { COMPANY, LEGAL_DOCUMENTS } from '@app/shared/legal';
import { homePage } from '../site/home.ts';
import { comparePages } from '../site/compare.ts';
import { costGuidePages } from '../site/cost-guide.ts';
import { matrixJson, matrixMarkdown, matrixPages } from '../site/compare-matrix.ts';
import { FOR_YOUR_SITE_PATH, MATRIX_DOWNLOADS } from '../site/registry.ts';
import { forYourSitePage } from '../site/for-your-site.ts';
import { quickstartPage, securityPage } from '../site/guides.ts';
import { escapeHtml, legalPage, notFoundPage } from '../site/pages.ts';
import { publicPagesFor } from '../site/registry.ts';
import { SOLUTIONS, solutionPage, solutionsFor } from '../site/solutions.ts';
import { llmsTxt } from '../site/llms.ts';
import { AGENTS_PATHS, agentsMarkdown, agentsPage } from '../site/agents.ts';
import { supportPage } from '../site/support.ts';
import { ABOUT_PATH, aboutPage } from '../site/about.ts';
import { plainTermsPage } from '../site/plain-terms.ts';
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
    // The video's cut, and every page's footer, follow the scheduling switch
    // (decisions 0050, 0047): the footer lists the dock page while it is on.
    const scheduling = options.schedulingEnabled === true;
    const home = html(homePage(appUrl, { demo, scheduling }));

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
    // /pricing is the front page's pricing section (decision 0107): a
    // permanent redirect with no body, the query kept. Not a page of its own,
    // so in no list.
    for (const path of ['/pricing', '/pricing/']) {
      app.get(path, { config: { access: 'public', file: true } }, async (request, reply) => {
        const query = request.url.indexOf('?');
        return reply
          .header('cache-control', 'public, max-age=3600')
          .redirect(`/${query < 0 ? '' : request.url.slice(query)}#pricing`, 301);
      });
    }
    const legal = Object.fromEntries(
      LEGAL_DOCUMENTS.map((doc) => [doc, html(legalPage(doc, appUrl, demo, scheduling))]),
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
      ['/support', supportPage(appUrl, undefined, demo, scheduling)],
      ['/quickstart', quickstartPage(appUrl, demo, scheduling)],
      ['/security', securityPage(appUrl, demo, scheduling)],
      ['/plain-terms', plainTermsPage(appUrl, demo, scheduling)],
      [AGENTS_PATHS.page, agentsPage(appUrl, demo, scheduling)],
      [ABOUT_PATH, aboutPage(appUrl, demo, scheduling)],
    ] as const) {
      const page = html(body);
      app.get(path, { config: { access: 'public', file: true } }, async (_request, reply) =>
        reply
          .headers({ 'cache-control': page['cache-control'] })
          .type(page['content-type'])
          .send(page.body),
      );
    }

    // The comparison pages (decision 0052), the cost guide (0063) and the
    // feature comparison (0066), limited like /try: they are read by crawlers
    // more than by people.
    for (const [path, body] of [
      ...comparePages(appUrl, demo, scheduling),
      ...costGuidePages(appUrl, demo, scheduling),
      ...matrixPages(appUrl, demo, scheduling),
    ]) {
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

    // Where "Visitor sign-in by Entrisa" leads (decision 0097): a page like the
    // others, kept out of search, rate-limited like the pages above.
    const forYourSite = html(forYourSitePage(appUrl, demo, scheduling));
    app.get(
      FOR_YOUR_SITE_PATH,
      { config: { access: 'public', file: true, rateLimit: { max: 60, timeWindow: '1 minute' } } },
      async (_request, reply) =>
        reply
          .headers({ 'cache-control': forYourSite['cache-control'], 'x-robots-tag': 'noindex' })
          .type(forYourSite['content-type'])
          .send(forYourSite.body),
    );

    // The feature comparison's data (decision 0066), for people and AI tools:
    // readable from any site, limited like the pages.
    for (const [path, type, body] of [
      [
        MATRIX_DOWNLOADS.json,
        'application/json; charset=utf-8',
        `${JSON.stringify(matrixJson(), null, 2)}\n`,
      ],
      [MATRIX_DOWNLOADS.md, 'text/markdown; charset=utf-8', matrixMarkdown()],
      // The setup guide for AI assistants, as Markdown.
      [AGENTS_PATHS.md, 'text/markdown; charset=utf-8', agentsMarkdown(appUrl, demo)],
    ] as const) {
      app.get(
        path,
        {
          config: { access: 'public', file: true, rateLimit: { max: 60, timeWindow: '1 minute' } },
        },
        async (_request, reply) =>
          reply
            .headers({
              'cache-control': 'public, max-age=3600',
              'access-control-allow-origin': '*',
            })
            .type(type)
            .send(body),
      );
    }

    // The solution pages (decision 0051), rate-limited like /try. The dock page
    // is the ordinary 404 unless scheduling is on, as /try is for the demo.
    const notFound = notFoundPage(appUrl, demo, scheduling);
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
    const llms = llmsTxt({ scheduling, appUrl, demo });
    const robots = `User-agent: *\nAllow: /\nSitemap: ${website}/sitemap.xml\n`;
    app.get('/robots.txt', { config: { access: 'public', file: true } }, async (_request, reply) =>
      reply
        .headers({ 'cache-control': 'public, max-age=3600' })
        .type('text/plain; charset=utf-8')
        .send(robots),
    );
    // Every registry page that answers (decision 0054): a row whose page is not
    // served, or not served here, is left out rather than listed as a dead link.
    // Each row's lastmod is the day its words last changed (decision 0107),
    // never the deploy's date. Worked out once, on the first request, when
    // every route is registered.
    let sitemap: Promise<string> | undefined;
    const buildSitemap = async () => {
      const urls: string[] = [];
      // A switched page (the dock page) is a row only while its switch is on.
      for (const page of publicPagesFor({ scheduling })) {
        const res = await app.inject({ method: 'GET', url: page.path });
        if (res.statusCode !== 200) continue;
        urls.push(
          `  <url><loc>${escapeHtml(`${website}${page.path}`)}</loc><lastmod>${page.lastmod}</lastmod></url>`,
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
