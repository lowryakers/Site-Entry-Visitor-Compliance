// A site's logo: uploaded by owners and admins, shown to staff, and to visitors
// through their QR link.
import { Branding, BrandingUpdate } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  getLogo,
  LOGO_MAX_BYTES,
  LOGO_TYPES,
  logoPath,
  logoVersion,
  removeLogo,
  setLogo,
} from '../domain/logo.ts';
import { getBranding, saveBranding } from '../domain/branding.ts';
import { entryOf } from '../http/entry-auth.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;
const EntryParams = z.object({ entryToken: z.string() });

export const brandingRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // The image arrives as the raw request body. The declared type only
    // routes it here; setLogo checks the bytes themselves.
    app.addContentTypeParser(
      [...LOGO_TYPES],
      { parseAs: 'buffer', bodyLimit: LOGO_MAX_BYTES + 1 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    const branding = async (orgId: string) =>
      withTenant(db, orgId, async (tx) => {
        const version = await logoVersion(tx);
        return {
          logoUrl: version ? logoPath('/api/staff/logo', version) : null,
          ...(await getBranding(tx)),
        };
      });

    app.get(
      '/api/staff/branding',
      { config: { access: 'user' }, schema: { response: { 200: Branding } } },
      async (request) => branding(userOf(request).orgId),
    );

    // The brand color and welcome line. A field left out stays as it is.
    app.put(
      '/api/staff/branding',
      { config: editors, schema: { body: BrandingUpdate, response: { 200: Branding } } },
      async (request) => {
        const { orgId, userId } = userOf(request);
        await withTenant(db, orgId, (tx) => saveBranding(tx, { orgId, userId }, request.body));
        return branding(orgId);
      },
    );

    app.put(
      '/api/staff/logo',
      { config: editors, schema: { response: { 200: Branding } } },
      async (request) => {
        const { orgId, userId } = userOf(request);
        if (!Buffer.isBuffer(request.body))
          throw badRequest('Send the logo as a PNG, JPEG or WebP image');
        const data = request.body;
        await withTenant(db, orgId, (tx) => setLogo(tx, { orgId, userId }, data));
        return branding(orgId);
      },
    );

    app.delete(
      '/api/staff/logo',
      { config: editors, schema: { response: { 200: Branding } } },
      async (request) => {
        const { orgId, userId } = userOf(request);
        await withTenant(db, orgId, (tx) => removeLogo(tx, { orgId, userId }));
        return branding(orgId);
      },
    );

    app.get(
      '/api/staff/logo',
      { config: { access: 'user', file: true } },
      async (request, reply) => {
        const logo = await withTenant(db, userOf(request).orgId, getLogo);
        if (!logo) throw notFound('No logo');
        return reply
          .type(logo.content_type)
          .header('cache-control', 'private, max-age=86400')
          .send(logo.data);
      },
    );

    app.get(
      '/api/entry/:entryToken/logo',
      {
        config: { access: 'entry', file: true, rateLimit: { max: 120, timeWindow: '1 minute' } },
        schema: { params: EntryParams },
      },
      async (request, reply) => {
        const entry = entryOf(request);
        const logo = await withTenant(db, entry.orgId, getLogo);
        if (!logo) throw notFound('No logo');
        // The URL carries the logo's version, so it can be cached for a long time.
        return reply
          .type(logo.content_type)
          .header('cache-control', 'public, max-age=604800')
          .send(logo.data);
      },
    );

    done();
  };
