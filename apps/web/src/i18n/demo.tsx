// Translation for the demo's other tabs (decision 0097): their own catalog,
// plus every visitor-flow key. Imported only by the tabs' lazily loaded file.
import { useI18n } from './i18n.tsx';
import type { MessageKey } from './en.ts';
import { demoEn, type DemoMessageKey } from './demo-en.ts';
import { demoEs } from './demo-es.ts';

const isDemoKey = (key: MessageKey | DemoMessageKey): key is DemoMessageKey => key in demoEn;

export function useDemoI18n() {
  const base = useI18n();
  const catalog = base.language === 'es' ? demoEs : demoEn;
  const t = (key: MessageKey | DemoMessageKey, values?: Record<string, string | number>) =>
    isDemoKey(key)
      ? catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
          values?.[name] === undefined ? match : String(values[name]),
        )
      : base.t(key, values);
  return { ...base, t };
}
