// Translation for a certificate's reading (decision 0109): its own catalog,
// imported by the reading's on-demand screen alone.
import { useI18n } from './i18n.tsx';
import { readingEn, type ReadingMessageKey } from './reading-en.ts';
import { readingEs } from './reading-es.ts';

export function useReadingI18n() {
  const { language } = useI18n();
  const catalog = language === 'es' ? readingEs : readingEn;
  return (key: ReadingMessageKey, values?: Record<string, string | number>) =>
    catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
      values?.[name] === undefined ? match : String(values[name]),
    );
}
