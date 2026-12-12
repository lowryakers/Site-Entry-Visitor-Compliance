// Every request that changes something must come from our own site. Browsers
// send an Origin header on every such request; one from another site (a page
// trying to sign a staff member's browser out, or in, or to submit a form) is
// refused before any route runs. Together with SameSite cookies this is the
// product's protection against cross-site request forgery. The only exception
// is a webhook that proves itself by signature (route config signedWebhook).
// A form on the public website (websiteForm) may also come from the website's
// own origin, entrisa.com, which this same service serves.
import type { FastifyInstance } from 'fastify';
import { COMPANY } from '@app/shared/legal';
import { HttpError } from './http-error.ts';

/** The public website's origin (https://entrisa.com), for its own forms. */
const WEBSITE_ORIGIN = new URL(COMPANY.website).origin;

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireSameOrigin(app: FastifyInstance, publicUrl: string): void {
  const origin = new URL(publicUrl).origin;
  app.addHook('onRequest', (request, _reply, done) => {
    if (
      SAFE.has(request.method) ||
      request.headers.origin === origin ||
      (request.routeOptions.config.websiteForm === true &&
        request.headers.origin === WEBSITE_ORIGIN) ||
      request.routeOptions.config.signedWebhook
    ) {
      done();
      return;
    }
    done(new HttpError(403, 'forbidden', 'This request must come from the site itself.'));
  });
}
