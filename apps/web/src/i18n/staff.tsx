// Translation for the staff and account screens: their own catalog, plus every
// visitor-flow key. Imported only by lazily loaded screens.
import { useMemo } from 'react';
import { useI18n } from './i18n.tsx';
import type { MessageKey } from './en.ts';
import { staffEn, type StaffMessageKey } from './staff-en.ts';
import { staffEs } from './staff-es.ts';

export type AnyMessageKey = MessageKey | StaffMessageKey;
export type StaffTranslate = (
  key: AnyMessageKey,
  values?: Record<string, string | number>,
) => string;

const isStaffKey = (key: AnyMessageKey): key is StaffMessageKey => key in staffEn;

// The same `t` (and the same object) on every render until the language
// changes, like useI18n's: a screen may list it in an effect's dependencies,
// and a new one each render would run that effect again after every render.
export function useStaffI18n() {
  const base = useI18n();
  return useMemo(() => {
    const catalog = base.language === 'es' ? staffEs : staffEn;
    const t: StaffTranslate = (key, values) =>
      isStaffKey(key)
        ? catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
            values?.[name] === undefined ? match : String(values[name]),
          )
        : base.t(key, values);
    return { ...base, t };
  }, [base]);
}
