// Reading a certificate of insurance (decision 0109): the words beside the
// file once it has been read, for the contractor at sign-in, through the
// reminder link, and for staff. Its own catalog, loaded with the reading's
// screen alone, never in the first download. The Spanish has every key.
export const readingEn = {
  'reading.reading': 'Reading the certificate…',
  'reading.title': 'Read from the certificate, please check',
  'reading.intro':
    'Change anything that is wrong. What could not be read is left blank: fill it in if you can.',
  'reading.expiresRead': 'Filled in from the certificate, please check',
  'reading.unclear': 'Couldn’t read this, please check',
  'reading.insured': 'Insured (policy holder)',
  'reading.insurer': 'Insurance company',
  'reading.coverage': 'Coverage {n}',
  'reading.type': 'Type of coverage',
  'reading.policyNumber': 'Policy number',
  'reading.effectiveOn': 'Starts',
  'reading.expiresOn': 'Expires',
  'reading.file': 'The certificate',
  'reading.fileAlt': 'The certificate you chose',
  'reading.pdf': 'PDF file',
  'reading.openFile': 'Open the file',
} as const;

export type ReadingMessageKey = keyof typeof readingEn;
