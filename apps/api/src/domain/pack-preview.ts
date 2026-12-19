// "See what visitors will see" on the sign-up pack choice (decision 0078): the
// visitor screens for an industry pack, built from the pack file alone. There
// is no site, no database read and nothing written: the pack is turned into
// the same EntryConfig a phone gets from a real site, and the walk-through's
// last step runs the same answer checks as a real sign-in, in memory.
//
// It works with the live demo switched off, and for every pack sign-up offers,
// in the lean or full setup the person has chosen.
import { createHash } from 'node:crypto';
import {
  localize,
  packContent,
  type EntryConfig,
  type Language,
  type LocalizedText,
  type Pack,
  type PreviewSignInData,
  type PreviewSignInResponse,
  type ScreeningData,
  type ScreeningResponse,
  type Setup,
} from '@app/shared';
import { badRequest } from '../http/http-error.ts';
import { checkAnswers, stopMessage } from './visits.ts';

/** A stable id for a pack item, so a walk-through can be sent back and checked. */
function idFor(pack: Pack, what: string): string {
  const h = createHash('sha256').update(`${pack.id}:${pack.version}:${what}`).digest('hex');
  // Shaped as a version 5, RFC 9562 UUID.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** The same hash a site's agreement revision has (app.revision_content_hash). */
function contentHash(title: LocalizedText, body: LocalizedText, language: Language): string {
  return createHash('sha256')
    .update(`${localize(title, language)}\n\n${localize(body, language)}`, 'utf8')
    .digest('hex');
}

export function packPreviewConfig(source: Pack, setup: Setup): EntryConfig {
  const pack = packContent(source, setup);
  const agreements = new Map(pack.agreements.map((a) => [a.key, a]));
  return {
    site: {
      // The screens name the site; the page fills in "Your site" in the visitor's language.
      organizationName: '',
      locationName: '',
      logoUrl: null,
      brandColor: null,
      welcome: null,
      kiosk: false,
      expiredDocuments: 'warn',
      hosts: [],
      bookings: false,
      demo: false,
      uploads: 'inline',
      entrisaLink: true,
      fieldLabels: {},
      // No site, so no site's own sentence or number: the default sentence.
      safetyVideo: null,
      fallback: { sentence: null, phone: null },
      // No site, so no site's zone; a preview keeps no files and offers none.
      timezone: 'UTC',
      aiReading: false,
    },
    visitorTypes: pack.visitorTypes.map((t) => ({
      id: idFor(pack, `type:${t.key}`),
      key: t.key,
      name: t.name,
      questions: t.questions.map(({ essential: _essential, ...q }) => q),
      documents: t.documents,
      agreements: t.agreements.flatMap((key) => {
        const a = agreements.get(key);
        return a
          ? [
              {
                revisionId: idFor(pack, `agreement:${key}`),
                key,
                requireSignature: a.requireSignature,
                title: a.title,
                body: a.body,
                contentHash: {
                  en: contentHash(a.title, a.body, 'en'),
                  es: contentHash(a.title, a.body, 'es'),
                },
                // No returning visitors in a preview.
                reusable: false,
              },
            ]
          : [];
      }),
    })),
  };
}

/** The stop at the questions (decision 0091), as in a pack's preview. Nothing is kept. */
export function packPreviewScreening(
  source: Pack,
  setup: Setup,
  request: Pick<ScreeningData, 'visitorTypeId' | 'answers'>,
): ScreeningResponse {
  const type = packPreviewConfig(source, setup).visitorTypes.find(
    (t) => t.id === request.visitorTypeId,
  );
  if (!type) throw badRequest('That visitor type is not available here');
  const { blockedBy } = checkAnswers(type.questions, request.answers);
  return blockedBy
    ? { outcome: 'blocked', message: stopMessage(blockedBy) }
    : { outcome: 'passed' };
}

/** The pass a visitor would get, or the pack's stop message. Nothing is kept. */
export function packPreviewSignIn(
  source: Pack,
  setup: Setup,
  request: PreviewSignInData,
  now = new Date(),
): PreviewSignInResponse {
  const config = packPreviewConfig(source, setup);
  const type = config.visitorTypes.find((t) => t.id === request.visitorTypeId);
  if (!type) throw badRequest('That visitor type is not available here');
  if (request.hostId) throw badRequest('This preview has no list of people to choose from');
  const { blockedBy } = checkAnswers(type.questions, request.answers);
  if (blockedBy) return { outcome: 'blocked', message: stopMessage(blockedBy) };
  for (const a of type.agreements) {
    const signed = request.signatures.find((s) => s.revisionId === a.revisionId);
    if (signed && signed.contentHash !== a.contentHash[request.language])
      throw badRequest(`Please read again: ${localize(a.title, request.language)}`);
    if (a.requireSignature && !signed)
      throw badRequest(`Please sign: ${localize(a.title, request.language)}`);
  }
  return {
    outcome: 'preview',
    pass: {
      visitorName: `${request.person.firstName} ${request.person.lastName}`,
      company: request.person.company ?? null,
      visitorTypeName: type.name,
      organizationName: '',
      locationName: '',
      hostName: request.hostName ?? null,
      signedInAt: now.toISOString(),
      signedOutAt: null,
      entrisaLink: true,
    },
  };
}
