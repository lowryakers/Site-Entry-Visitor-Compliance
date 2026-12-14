// Never on a public page, PDF or file (Lowry's rule 1, decisions 0053 and 0054).
// The approved phrasing is "helps you keep the visitor records SQF auditors ask
// for". One list, for the site tests (seo.test.ts) and the free tools' files.
export const BANNED =
  /SQF compliant|\bcertified\b|compliant with|guarantees compliance|audit-proof|approved by|\battorney|\blawyer|legal review|\bCPA\b|reviewed by counsel/i;
