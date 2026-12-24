// The free tools (decision 0053): three pages of files and the QR poster
// maker. Public, on every address the service answers to, like the guides.
// Nothing here reads or writes the database, and nothing a visitor types is
// stored or logged: the logger records the method and path, never a body.
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { healthPage, policyPage, sheetsPage, TOOL_PATHS } from '../site/tools/pages.ts';
import { posterFormPage, posterResultPage, readPosterForm } from '../site/tools/poster.ts';

/**
 * Tool files whose name changed when their words did (they are cached for a
 * year under one name): the old address moves to the new one for good, so a
 * link already shared, printed or indexed keeps working.
 */
export const RENAMED_TOOL_FILES: Readonly<Record<string, string>> = {
  'entrisa-visitor-health-questionnaire-v1.pdf': 'entrisa-visitor-health-questionnaire-v2.pdf',
  'entrisa-visitor-health-questionnaire-v1.png': 'entrisa-visitor-health-questionnaire-v2.png',
};

/** The poster form's body: two short fields and a choice. Anything bigger is refused. */
export const POSTER_BODY_LIMIT = 2048;
/** Posters a minute from one address. */
export const POSTER_RATE_LIMIT = 20;

export const toolsRoutes =
  (
    publicUrl: string,
    options: { demoEnabled?: boolean; schedulingEnabled?: boolean } = {},
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const appUrl = publicUrl.replace(/\/+$/, '');
    const demo = options.demoEnabled === true;
    // The footer lists the dock page while scheduling is on (decision 0047).
    const scheduling = options.schedulingEnabled === true;

    for (const [path, body] of [
      [TOOL_PATHS.sheets, sheetsPage(appUrl, demo, scheduling)],
      [TOOL_PATHS.policy, policyPage(appUrl, demo, scheduling)],
      [TOOL_PATHS.health, healthPage(appUrl, demo, scheduling)],
    ] as const) {
      app.get(path, { config: { access: 'public', file: true } }, async (_request, reply) =>
        reply
          .header('cache-control', 'public, max-age=300')
          .type('text/html; charset=utf-8')
          .send(body),
      );
    }

    for (const [from, to] of Object.entries(RENAMED_TOOL_FILES)) {
      app.get(
        `/tools/${from}`,
        { config: { access: 'public', file: true } },
        async (_request, reply) =>
          reply.header('cache-control', 'public, max-age=86400').redirect(`/tools/${to}`, 301),
      );
    }

    // The poster maker's empty form. Its result is never at an address of its own.
    const form = posterFormPage(appUrl, demo, undefined, scheduling);
    app.get(
      TOOL_PATHS.poster,
      { config: { access: 'public', file: true } },
      async (_request, reply) =>
        reply
          .header('cache-control', 'public, max-age=300')
          .type('text/html; charset=utf-8')
          .send(form),
    );

    // The form's body, read as text and parsed by readPosterForm; only here.
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: POSTER_BODY_LIMIT },
      (_request, body, next) => {
        next(null, body);
      },
    );

    app.post(
      TOOL_PATHS.poster,
      {
        bodyLimit: POSTER_BODY_LIMIT,
        config: {
          access: 'public',
          file: true,
          websiteForm: true,
          rateLimit: { max: POSTER_RATE_LIMIT, timeWindow: '1 minute' },
        },
      },
      async (request, reply) => {
        const body = typeof request.body === 'string' ? request.body : '';
        const result = readPosterForm(body);
        // Made for this one request: never cached, never indexed.
        void reply
          .header('cache-control', 'no-store')
          .header('x-robots-tag', 'noindex')
          .type('text/html; charset=utf-8');
        if (!result.ok)
          return reply.code(400).send(posterFormPage(appUrl, demo, result, scheduling));
        return reply.send(posterResultPage(appUrl, result.poster, demo, scheduling));
      },
    );

    done();
  };
