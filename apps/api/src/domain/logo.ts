// A site's logo: one small raster image per organization.
import { createHash } from 'node:crypto';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest } from '../http/http-error.ts';

export const LOGO_MAX_BYTES = 300 * 1024;
export const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

/** The image type from the file's own first bytes; the declared type is never trusted. */
export function detectImageType(data: Buffer): LogoType | null {
  if (
    data.length >= 8 &&
    data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return 'image/jpeg';
  if (
    data.length >= 12 &&
    data.toString('latin1', 0, 4) === 'RIFF' &&
    data.toString('latin1', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/** Where a page loads the logo from, versioned so a new logo is never hidden by a cached old one. */
export const logoPath = (base: string, sha256: string) => `${base}?v=${sha256.slice(0, 16)}`;

export async function logoVersion(tx: TenantTx): Promise<string | null> {
  const row = await tx.selectFrom('org_logos').select('sha256').executeTakeFirst();
  return row?.sha256 ?? null;
}

export async function getLogo(tx: TenantTx) {
  return tx.selectFrom('org_logos').select(['content_type', 'data', 'sha256']).executeTakeFirst();
}

export async function setLogo(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  data: Buffer,
): Promise<void> {
  if (data.length === 0 || data.length > LOGO_MAX_BYTES)
    throw badRequest('The logo must be an image of 300 KB or less');
  const contentType = detectImageType(data);
  if (!contentType) throw badRequest('The logo must be a PNG, JPEG or WebP image');
  const sha256 = createHash('sha256').update(data).digest('hex');
  await tx
    .insertInto('org_logos')
    .values({ org_id: actor.orgId, content_type: contentType, data, sha256 })
    .onConflict((oc) =>
      oc
        .column('org_id')
        .doUpdateSet({ content_type: contentType, data, sha256, updated_at: new Date() }),
    )
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'logo.changed',
      data: JSON.stringify({ sha256, contentType, bytes: data.length }),
    })
    .execute();
}

export async function removeLogo(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
): Promise<void> {
  const removed = await tx.deleteFrom('org_logos').executeTakeFirst();
  if (Number(removed.numDeletedRows) > 0) {
    await tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action: 'logo.removed',
      })
      .execute();
  }
}
