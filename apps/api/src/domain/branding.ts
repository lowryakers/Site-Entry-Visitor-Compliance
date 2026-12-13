// A site's own brand color and welcome line for its visitor check-in.
// Separate from the logo (logo.ts) because it is plain settings, not a file.
// Validation is the shared module's, the same code the browser previews with.
import type { BrandingUpdate, LocalizedText } from '@app/shared';
import {
  normalizeBrandColor,
  normalizeWelcome,
  pickTextColor,
  suggestBrandColor,
  WELCOME_MAX,
  type WelcomeError,
} from '@app/shared/brand-color';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest } from '../http/http-error.ts';

export interface SiteBranding {
  brandColor: string | null;
  welcome: LocalizedText | null;
  /** "Visitor sign-in by Entrisa" under the visitor screens (decision 0055). */
  showEntrisaLink: boolean;
}

export async function getBranding(tx: TenantTx): Promise<SiteBranding> {
  const row = await tx
    .selectFrom('org_branding')
    .select(['brand_color', 'welcome', 'show_entrisa_link'])
    .executeTakeFirst();
  return {
    brandColor: row?.brand_color ?? null,
    welcome: (row?.welcome as LocalizedText | null | undefined) ?? null,
    // No row: every default, and the link's default is on.
    showEntrisaLink: row?.show_entrisa_link ?? true,
  };
}

const WELCOME_MESSAGES: Record<WelcomeError, string> = {
  plain: 'The welcome line is plain text: no links or HTML.',
  oneLine: 'Keep the welcome line on one line.',
  englishFirst: 'Write the welcome line in English first.',
  tooLong: `Keep the welcome line to ${String(WELCOME_MAX)} characters.`,
};

/** The color as stored, or a 400 saying why not. */
export function checkBrandColor(input: string | null): string | null {
  if (input === null) return null;
  const color = normalizeBrandColor(input);
  if (!color) throw badRequest('Enter a color like #1A73E8.');
  if (!pickTextColor(color).ok)
    throw badRequest(
      `This color is hard to read with either white or dark text. Try ${suggestBrandColor(color)}, or pick a darker or lighter shade.`,
    );
  return color;
}

const sameWelcome = (a: LocalizedText | null, b: LocalizedText | null) =>
  a?.en === b?.en && (a?.es ?? null) === (b?.es ?? null);

/**
 * Saves what was sent (a field left out stays as it is), writes one audit row
 * per real change, and deletes the row once every setting is back at its default.
 */
export async function saveBranding(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  input: BrandingUpdate,
): Promise<SiteBranding> {
  const before = await getBranding(tx);
  const brandColor =
    input.brandColor === undefined ? before.brandColor : checkBrandColor(input.brandColor);
  let welcome = before.welcome;
  if (input.welcome !== undefined) {
    const checked = normalizeWelcome(input.welcome);
    if (!checked.ok) throw badRequest(WELCOME_MESSAGES[checked.error]);
    welcome = checked.value;
  }
  const showEntrisaLink = input.showEntrisaLink ?? before.showEntrisaLink;

  const audit = (action: string, data?: object) =>
    tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action,
        ...(data ? { data: JSON.stringify(data) } : {}),
      })
      .execute();

  if (brandColor !== before.brandColor) {
    if (brandColor) await audit('brand_color.changed', { from: before.brandColor, to: brandColor });
    else await audit('brand_color.reset', { from: before.brandColor });
  }
  if (!sameWelcome(welcome, before.welcome)) {
    // Which languages it is in, never the words: customer text stays out of the log.
    if (welcome) await audit('welcome.changed', { languages: welcome.es ? ['en', 'es'] : ['en'] });
    else await audit('welcome.reset');
  }
  if (showEntrisaLink !== before.showEntrisaLink)
    await audit('entrisa_link.changed', { from: before.showEntrisaLink, to: showEntrisaLink });

  if (brandColor === null && welcome === null && showEntrisaLink) {
    await tx.deleteFrom('org_branding').execute();
  } else {
    const values = {
      brand_color: brandColor,
      welcome: welcome ? JSON.stringify(welcome) : null,
      show_entrisa_link: showEntrisaLink,
      updated_at: new Date(),
    };
    await tx
      .insertInto('org_branding')
      .values({ org_id: actor.orgId, ...values })
      .onConflict((oc) => oc.column('org_id').doUpdateSet(values))
      .execute();
  }
  return { brandColor, welcome, showEntrisaLink };
}
