// Contractor certificate emails (decision 0099): the page the emailed upload
// link opens, and the location's setting on Setup.
import { z } from 'zod';
import { DocumentKind, Language } from './content.ts';
import { DOCUMENT_MAX_BYTES } from './entry.ts';

/** What the upload page is told: a first name and the site's name, nothing more. */
export const CertificateLinkPage = z.object({
  firstName: z.string(),
  siteName: z.string(),
  kind: DocumentKind,
  /** The language of the person's last visit; the page starts in it. */
  language: Language,
  /** 'used' once a certificate is uploaded through it; 'expired' after its date. */
  state: z.enum(['open', 'used', 'expired']),
  /** The certificate is read as it is chosen, for the person to check (decision 0109). */
  aiReading: z.boolean().default(false),
});
export type CertificateLinkPage = z.infer<typeof CertificateLinkPage>;

export const CertificateLinkUpload = z.strictObject({
  /** The last day the new certificate covers. */
  expiresOn: z.iso.date(),
  /** The file, base64-encoded. Its type is read from its own bytes, not declared. */
  data: z
    .string()
    .max(Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export type CertificateLinkUpload = z.infer<typeof CertificateLinkUpload>;

export const CertificateLinkUploaded = z.object({ expiresOn: z.iso.date() });
export type CertificateLinkUploaded = z.infer<typeof CertificateLinkUploaded>;

/** Per location, on unless an owner or admin turns it off; every location of the site. */
export const ContractorEmailSettings = z.object({
  locations: z.array(
    z.object({ id: z.uuid(), name: z.string(), contractorCertificateEmails: z.boolean() }),
  ),
});
export type ContractorEmailSettings = z.infer<typeof ContractorEmailSettings>;

export const ContractorEmailUpdate = z.strictObject({
  locationId: z.uuid(),
  contractorCertificateEmails: z.boolean(),
});
export type ContractorEmailUpdate = z.infer<typeof ContractorEmailUpdate>;
