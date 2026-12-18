// Translation for the safety video (decision 0089): its own catalog, plus every
// visitor-flow key. Imported only by the player's lazily loaded file.
import { useI18n } from './i18n.tsx';
import type { MessageKey } from './en.ts';
import { videoEn, type VideoMessageKey } from './video-en.ts';
import { videoEs } from './video-es.ts';

const isVideoKey = (key: MessageKey | VideoMessageKey): key is VideoMessageKey => key in videoEn;

export function useVideoI18n() {
  const base = useI18n();
  const catalog = base.language === 'es' ? videoEs : videoEn;
  const t = (key: MessageKey | VideoMessageKey, values?: Record<string, string | number>) =>
    isVideoKey(key)
      ? catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
          values?.[name] === undefined ? match : String(values[name]),
        )
      : base.t(key, values);
  return { ...base, t };
}
