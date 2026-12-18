// The contractor's certificate upload page, from the expiry email (decision
// 0097). Its own catalog, loaded only with that on-demand page, so the visitor
// check-in's first download does not grow. The Spanish has every key.
export const certificateEn = {
  'certificate.notFound':
    "This link isn't valid. Bring your new certificate of insurance to your next visit.",
  'certificate.title': 'Your new certificate of insurance',
  'certificate.hello':
    'Hi {name}. Your certificate of insurance at {site} expires soon. Upload the new one here.',
  'certificate.onlyThis': 'This page only takes the new certificate. It does not sign you in.',
  'certificate.save': 'Upload certificate',
  'certificate.saving': 'Uploading…',
  'certificate.failed': 'That did not upload. Check your connection and try again.',
  'certificate.refused':
    'That was not accepted. Check that it is a photo or PDF of the new certificate, and that the date is its expiration date.',
  'certificate.datePassed': 'That date has passed. Enter the new certificate’s expiration date.',
  'certificate.done.title': 'Thank you, {name}',
  'certificate.done.body': '{site} has your new certificate. It is good until {date}.',
  'certificate.done.next':
    'On the phone you signed in with before, it will be offered at your next sign-in.',
  'certificate.used.title': 'This link has been used',
  'certificate.used.body':
    'Your new certificate is on file. To change it, bring it to your next visit.',
  'certificate.expired.title': 'This link has expired',
  'certificate.expired.body': 'Bring your new certificate to your next visit.',
} as const;

export type CertificateMessageKey = keyof typeof certificateEn;
