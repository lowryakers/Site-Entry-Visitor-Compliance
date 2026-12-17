// Translation for a kiosk tablet with no signal: its own catalog (decision
// 0090). Imported only by the kiosk's on-demand file.
import { useI18n } from './i18n.tsx';
import { kioskEn, type KioskMessageKey } from './kiosk-en.ts';
import { kioskEs } from './kiosk-es.ts';

export function useKioskI18n() {
  const { language } = useI18n();
  const catalog = language === 'es' ? kioskEs : kioskEn;
  return (key: KioskMessageKey, values?: Record<string, string | number>) =>
    catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
      values?.[name] === undefined ? match : String(values[name]),
    );
}
