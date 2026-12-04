# 0006 Agreement wording, languages and order

**Decided:**

- Customer-written text is `{en, es?}`; English is required. Pack text is
  `{en, es}`; every pack is fully bilingual.
- A visitor sees an agreement in their language when it has that wording,
  otherwise in English, and the signature records the language actually shown.
- The phone receives the content hash of each wording it displays and returns
  it when signing. The database computes the stored hash itself. If the
  agreement was re-issued in between, the sign-in is refused (409) and the phone
  shows the new wording, rather than recording a signature against words the
  visitor never saw.
- Agreements appear in the order the site set, stored as a position.
- A drawn signature is optional only for those who cannot draw: the typed name
  is the signature in every case, and the record says whether it was drawn.

**Why:** The record must prove exactly which words a person agreed to, in which
language. Being able to sign without drawing keeps the flow usable for everyone
(WCAG) without weakening the record.
