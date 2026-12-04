// Builds a valid sign-in for any visitor type straight from the entry config, so
// tests cover whatever a pack defines without knowing its contents.
import type { EntryConfig, EntryVisitorType, Language, SignInRequest } from '@app/shared';

export function answerFor(q: EntryVisitorType['questions'][number]): string {
  switch (q.type) {
    case 'text':
      return 'Line 3';
    case 'yes_no':
      return q.allowedAnswer ?? 'no';
    case 'choice':
      return q.options[0]?.value ?? '';
  }
}

export function validSignIn(
  type: EntryVisitorType,
  language: Language,
  person: SignInRequest['person'] = { firstName: 'Ana', lastName: 'Ruiz' },
): SignInRequest {
  return {
    visitorTypeId: type.id,
    language,
    person,
    answers: Object.fromEntries(type.questions.map((q) => [q.key, answerFor(q)])),
    signatures: type.agreements.map((a) => ({
      revisionId: a.revisionId,
      contentHash: (language === 'es' ? a.contentHash.es : undefined) ?? a.contentHash.en ?? '',
      signedName: `${person.firstName} ${person.lastName}`,
    })),
  };
}

export function typeByKey(config: EntryConfig, key: string): EntryVisitorType {
  const t = config.visitorTypes.find((v) => v.key === key);
  if (!t) throw new Error(`no visitor type ${key}`);
  return t;
}

/** The first element, or a clear failure instead of a non-null assertion. */
export function first<T>(items: readonly T[]): T {
  const item = items[0];
  if (item === undefined) throw new Error('expected at least one item');
  return item;
}
