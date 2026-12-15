// Text for the auditor's page (decision 0082): a link a site shares with its
// auditor. Loaded only with that page, so a visitor's check-in never downloads
// it. Use {name} for values.
export const auditorEn = {
  'auditor.title': 'Records shared with you',
  'auditor.intro':
    '{site} shared its visitor records from {from} to {to}. You can read, search and check them here. Nothing can be changed.',
  'auditor.until': 'This link works until {date}.',
  'auditor.packet': 'Download the audit packet (PDF)',
  'auditor.packetNote':
    'Every visit in these dates, with signatures, documents and the exact wording signed.',
  'auditor.seal.title': 'Records seal',
  'auditor.seal.newest': 'Newest seal, for {day}:',
  'auditor.seal.none': 'No seal yet. The first is made the night after the site’s first day.',
  'auditor.seal.note':
    'Each night the day’s signatures, agreement wording, documents, paper sheets added and audit log get a SHA-256 fingerprint, chained to the day before. A record changed afterwards would no longer match its seal: the records are tamper-evident. Unless they turn it off, the site’s owners get the week’s seals by email each Monday: a copy kept outside Entrisa.',
  'auditor.check.title': 'Check this record',
  'auditor.check.intro':
    'Works out every fingerprint again from the records as they are now, and compares.',
  'auditor.check.button': 'Check this record',
  'auditor.check.running': 'Checking…',
  'auditor.check.wordingsOk':
    'Every wording signed in these dates matches its fingerprint ({n} wordings).',
  'auditor.check.wordingBad': '{title}, revision {revision}: does not match its fingerprint.',
  'auditor.check.noWordings': 'No agreements were signed in these dates.',
  'auditor.check.sealsOk': '{n} sealed days worked out again: each matches its seal.',
  'auditor.check.sealsBroken':
    'Records changed after they were sealed: {n} days from {day} no longer match their seals.',
  'auditor.check.noSeals': 'No day in these dates is sealed yet.',
  'auditor.check.unsealed': '{n} days in these dates are not sealed yet.',
  'auditor.check.pastPeriod':
    '{n} sealed days are older than the site keeps records, so only their chain was checked.',
  'auditor.check.failed': 'The check didn’t finish. Try again.',
  'auditor.visits.title': 'Visits',
  'auditor.search': 'Search by name or company',
  'auditor.visits.none': 'No visits match.',
  'auditor.visits.more': 'Showing the newest {n}. Search to find others.',
  'auditor.visit.out': 'Signed out {at}',
  'auditor.visit.stillIn': 'No sign-out recorded',
  'auditor.visit.signatures': 'Signatures: {n}',
  'auditor.ended': 'This link has ended',
  'auditor.endedNote':
    'It was stopped, its time ran out, or it was copied wrong. Ask the site for a new one.',
  'auditor.loadFailed': 'The records didn’t load. Check your connection and try again.',
  'auditor.retry': 'Try again',
} as const;

export type AuditorMessageKey = keyof typeof auditorEn;
