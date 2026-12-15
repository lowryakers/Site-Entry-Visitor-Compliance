// Translation for the auditor's page (decision 0082): its own catalog, plus
// every visitor-flow key. Imported only by the lazily loaded auditor chunk.
import { useMemo } from 'react';
import { useI18n } from './i18n.tsx';
import type { MessageKey } from './en.ts';
import { auditorEn, type AuditorMessageKey } from './auditor-en.ts';
import { auditorEs } from './auditor-es.ts';

export type AnyAuditorKey = MessageKey | AuditorMessageKey;
export type AuditorTranslate = (
  key: AnyAuditorKey,
  values?: Record<string, string | number>,
) => string;

const isAuditorKey = (key: AnyAuditorKey): key is AuditorMessageKey => key in auditorEn;

export function useAuditorI18n() {
  const base = useI18n();
  return useMemo(() => {
    const catalog = base.language === 'es' ? auditorEs : auditorEn;
    const t: AuditorTranslate = (key, values) =>
      isAuditorKey(key)
        ? catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
            values?.[name] === undefined ? match : String(values[name]),
          )
        : base.t(key, values);
    return { ...base, t };
  }, [base]);
}
