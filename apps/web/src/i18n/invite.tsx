// Translation for the invite page and the invited visitor's greeting: their own catalog, plus every visitor-flow
// key. Imported only by the lazily loaded invite and "Welcome back" chunks (decision 0083).
import { useI18n } from './i18n.tsx';
import type { MessageKey } from './en.ts';
import { inviteEn, type InviteMessageKey } from './invite-en.ts';
import { inviteEs } from './invite-es.ts';

export type AnyInviteKey = MessageKey | InviteMessageKey;
export type InviteTranslate = (
  key: AnyInviteKey,
  values?: Record<string, string | number>,
) => string;

const isInviteKey = (key: AnyInviteKey): key is InviteMessageKey => key in inviteEn;

export function useInviteI18n() {
  const base = useI18n();
  const catalog = base.language === 'es' ? inviteEs : inviteEn;
  const t: InviteTranslate = (key, values) =>
    isInviteKey(key)
      ? catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
          values?.[name] === undefined ? match : String(values[name]),
        )
      : base.t(key, values);
  return { ...base, t };
}
