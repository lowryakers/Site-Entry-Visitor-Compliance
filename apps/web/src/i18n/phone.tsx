// Translation for a visitor's own phone with no signal: its own catalog
// (decision 0091). Imported only by the phone's on-demand files.
import { useI18n } from './i18n.tsx';
import { phoneEn, type PhoneMessageKey } from './phone-en.ts';
import { phoneEs } from './phone-es.ts';

export function usePhoneI18n() {
  const { language } = useI18n();
  const catalog = language === 'es' ? phoneEs : phoneEn;
  return (key: PhoneMessageKey, values?: Record<string, string | number>) =>
    catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
      values?.[name] === undefined ? match : String(values[name]),
    );
}
