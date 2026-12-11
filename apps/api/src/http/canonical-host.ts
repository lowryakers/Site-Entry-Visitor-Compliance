// The public website answers at one address (decision 0043): a request to
// www.<website> moves permanently to the website itself, path and query kept,
// so search engines see one copy of every page.
import type { FastifyInstance } from 'fastify';
import { COMPANY } from '@app/shared/legal';

export function redirectWww(app: FastifyInstance, website = COMPANY.website): void {
  const target = new URL(website);
  const www = `www.${target.hostname}`;
  const origin = target.origin;
  app.addHook('onRequest', (request, reply, done) => {
    if (request.hostname.toLowerCase() !== www) {
      done();
      return;
    }
    void reply.redirect(`${origin}${request.url}`, 301);
  });
}
