// The public sample audit packet (decision 0070): the PDF a site downloads for
// its auditor, filled with a made-up week at the demo site, for the pricing
// page to link to. A public GET, rate-limited, kept out of search results.
import type { Language, Pack } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { DEMO_PACK } from '../domain/demo.ts';
import { visitsPdf } from '../exports/pdf.ts';
import { SAMPLE_GENERATED_AT, sampleRecords } from '../exports/sample.ts';
import { SAMPLE_PACKET_PATHS } from '../site/registry.ts';

/** The sample packet in one language. It reads no database (see exports/sample.ts). */
export const samplePacket = (pack: Pack, language: Language): Promise<Buffer> =>
  visitsPdf(sampleRecords(pack), language, [], { sample: true, createdAt: SAMPLE_GENERATED_AT });

export const samplePacketRoutes =
  (packs: ReadonlyMap<string, Pack>): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    const pack = packs.get(DEMO_PACK);
    // Made once per language on first request, then served from memory: it never changes.
    const made = new Map<Language, Promise<Buffer>>();
    const packet = (language: Language) => {
      if (!pack) throw new Error(`the sample packet needs the ${DEMO_PACK} pack`);
      let pdf = made.get(language);
      if (!pdf) {
        pdf = samplePacket(pack, language);
        made.set(language, pdf);
        // A failure is not kept: the next request tries again.
        pdf.catch(() => made.delete(language));
      }
      return pdf;
    };
    for (const language of ['en', 'es'] as const) {
      app.get(
        SAMPLE_PACKET_PATHS[language],
        {
          config: { access: 'public', file: true, rateLimit: { max: 30, timeWindow: '1 minute' } },
        },
        async (_request, reply) =>
          reply
            .type('application/pdf')
            .header(
              'content-disposition',
              `inline; filename="entrisa-sample-audit-packet${language === 'es' ? '-es' : ''}.pdf"`,
            )
            .header('cache-control', 'public, max-age=3600')
            // Linked from the pricing page; not a page of its own in search results.
            .header('x-robots-tag', 'noindex')
            .send(await packet(language)),
      );
    }
    done();
  };
