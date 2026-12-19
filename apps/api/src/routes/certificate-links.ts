// Contractor certificate emails (decision 0099): the upload page's API, the
// opt-out page (and the email's one-click unsubscribe), and the location's
// setting on Setup.
import {
  CertificateLinkPage,
  CertificateLinkUpload,
  CertificateLinkUploaded,
  ContractorEmailSettings,
  ContractorEmailUpdate,
  DOCUMENT_MAX_BYTES,
  type Language,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import {
  certificateLinkPage,
  contractorEmailsSettings,
  openUploadLink,
  resolveCertificateLink,
  saveContractorEmailsSetting,
  stopCertificateEmails,
  stopLinkView,
  uploadThroughLink,
} from '../domain/certificate-links.ts';
import { userOf } from '../http/user-auth.ts';
import { escapeHtml, layout } from '../site/pages.ts';

const TokenParams = z.object({ token: z.string().max(120) });
// The certificate inline (a third larger in base64) and its date.
const UPLOAD_BODY_LIMIT = Math.ceil((DOCUMENT_MAX_BYTES * 4) / 3) + 16 * 1024;
const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });
const ownersAndAdmins = { access: 'user', roles: ['owner', 'admin'] } as const;

const STOP_TEXT = {
  title: { en: 'Stop certificate emails', es: 'Dejar de recibir avisos de certificados' },
  ask: {
    en: (site: string) =>
      `Stop emails from ${site} about your certificate of insurance expiring? The site can still ask for it when you sign in.`,
    es: (site: string) =>
      `¿Dejar de recibir correos de ${site} sobre el vencimiento de su certificado de seguro? El sitio puede pedírselo igualmente al registrarse.`,
  },
  button: { en: 'Stop these emails', es: 'Dejar de recibirlos' },
  doneTitle: { en: 'You’re unsubscribed', es: 'Se dio de baja' },
  done: {
    en: (site: string) =>
      `You won’t get any more certificate emails from ${site}. When you sign in there, it may still ask for your certificate.`,
    es: (site: string) =>
      `No recibirá más correos de certificados de ${site}. Cuando se registre allí, es posible que le pidan su certificado.`,
  },
  invalid: {
    en: 'This link isn’t valid. Ask the site you visit to stop these emails.',
    es: 'Este enlace no es válido. Pida al sitio que visita que deje de enviarle estos correos.',
  },
} as const;

/** A page with one button and no script: opening it changes nothing. */
function stopPage(
  appUrl: string,
  view: { siteName: string; language: Language } | null,
  action: string | null,
  done: boolean,
): string {
  const lang = view?.language ?? 'en';
  const site = escapeHtml(view?.siteName ?? '');
  // es: needs a native read (every Spanish line in STOP_TEXT)
  const body = !view
    ? `<p>${STOP_TEXT.invalid.en}</p>\n<p lang="es">${STOP_TEXT.invalid.es}</p>`
    : done
      ? `<p>${STOP_TEXT.done[lang](site)}</p>`
      : `<p>${STOP_TEXT.ask[lang](site)}</p>
<form method="post" action="${escapeHtml(action ?? '')}"><button class="cta" type="submit">${STOP_TEXT.button[lang]}</button></form>`;
  return layout(
    `${STOP_TEXT.title[lang]} · Entrisa`,
    STOP_TEXT.title[lang],
    appUrl,
    `<main class="doc"><h1>${done ? STOP_TEXT.doneTitle[lang] : STOP_TEXT.title[lang]}</h1>\n${body}</main>`,
    '',
    { menuScript: false, lang },
  );
}

export const certificateLinkRoutes =
  (o: {
    db: Database;
    publicUrl: string;
    billingEnabled: boolean;
    documentsMaxPerDay: number | null;
    /** AI reading is on (decision 0108): the certificate is read as it is chosen (0109). */
    aiReading?: boolean;
  }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const { db } = o;
    const appUrl = o.publicUrl.replace(/\/+$/, '');
    // Mail apps' one-click unsubscribe (RFC 8058) posts a form body, nothing in it used.
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 4096 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    // ── The upload page ───────────────────────────────────────────────────
    app.get(
      '/api/certificate-links/:token',
      {
        config: { access: 'public', ...limit(60) },
        schema: { params: TokenParams, response: { 200: CertificateLinkPage } },
      },
      async (request) => {
        const found = await openUploadLink(db, request.params.token, o.billingEnabled);
        const page = await withTenant(db, found.orgId, (tx) =>
          certificateLinkPage(tx, found.linkId),
        );
        return { ...page, aiReading: o.aiReading === true };
      },
    );

    app.post(
      '/api/certificate-links/:token',
      {
        config: { access: 'public', ...limit(10) },
        bodyLimit: UPLOAD_BODY_LIMIT,
        schema: {
          params: TokenParams,
          body: CertificateLinkUpload,
          response: { 200: CertificateLinkUploaded },
        },
      },
      async (request) => {
        const found = await openUploadLink(db, request.params.token, o.billingEnabled);
        return withTenant(db, found.orgId, (tx) =>
          uploadThroughLink(tx, found.linkId, request.body, o.documentsMaxPerDay),
        );
      },
    );

    // ── The opt-out ───────────────────────────────────────────────────────
    // The email's footer link: a page with one button, in the email's language.
    app.get(
      '/certificates/stop/:token',
      { config: { access: 'public', file: true, ...limit(60) }, schema: { params: TokenParams } },
      async (request, reply) => {
        const found = await resolveCertificateLink(db, request.params.token, 'stop');
        const view = found
          ? await withTenant(db, found.orgId, (tx) => stopLinkView(tx, found.linkId))
          : null;
        return reply
          .code(view ? 200 : 404)
          .header('cache-control', 'no-store')
          .header('x-robots-tag', 'noindex')
          .type('text/html; charset=utf-8')
          .send(stopPage(appUrl, view, view ? request.url : null, false));
      },
    );

    // The page's button, and mail apps' one-click unsubscribe, which post from
    // elsewhere: the token is the proof, as a webhook's signature is.
    app.post(
      '/certificates/stop/:token',
      {
        config: { access: 'public', file: true, signedWebhook: true, ...limit(30) },
        schema: { params: TokenParams },
      },
      async (request, reply) => {
        const found = await resolveCertificateLink(db, request.params.token, 'stop');
        const view = found
          ? await withTenant(db, found.orgId, async (tx) => {
              await stopCertificateEmails(tx, found.linkId);
              return stopLinkView(tx, found.linkId);
            })
          : null;
        return reply
          .code(view ? 200 : 404)
          .header('cache-control', 'no-store')
          .header('x-robots-tag', 'noindex')
          .type('text/html; charset=utf-8')
          .send(stopPage(appUrl, view, null, view !== null));
      },
    );

    // ── The setting (Setup, Emails): every location, each with its own switch ──
    app.get(
      '/api/staff/contractor-emails',
      { config: ownersAndAdmins, schema: { response: { 200: ContractorEmailSettings } } },
      async (request) => withTenant(db, userOf(request).orgId, contractorEmailsSettings),
    );

    app.put(
      '/api/staff/contractor-emails',
      {
        // A per-location setting: a scoped admin sets it for their own locations (decision 0106).
        config: { ...ownersAndAdmins, locations: 'scoped' },
        schema: { body: ContractorEmailUpdate, response: { 200: ContractorEmailSettings } },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) =>
          saveContractorEmailsSetting(tx, { orgId, userId }, request.body),
        );
      },
    );

    done();
  };
