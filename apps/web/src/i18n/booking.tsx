// Translation for the booking pages: their own catalog, plus every visitor-flow
// key. Imported only by the lazily loaded booking chunk (decision 0047).
import { useI18n } from './i18n.tsx';
import type { MessageKey } from './en.ts';
import { bookingEn, type BookingMessageKey } from './booking-en.ts';
import { bookingEs } from './booking-es.ts';

export type AnyBookingKey = MessageKey | BookingMessageKey;
export type BookingTranslate = (
  key: AnyBookingKey,
  values?: Record<string, string | number>,
) => string;

const isBookingKey = (key: AnyBookingKey): key is BookingMessageKey => key in bookingEn;

export function useBookingI18n() {
  const base = useI18n();
  const catalog = base.language === 'es' ? bookingEs : bookingEn;
  const t: BookingTranslate = (key, values) =>
    isBookingKey(key)
      ? catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
          values?.[name] === undefined ? match : String(values[name]),
        )
      : base.t(key, values);
  return { ...base, t };
}
