// Translation for a certificate kept on the visitor's phone: its own catalog
// (decision 0096). Imported only by the kept-file screens' on-demand file.
import { useI18n } from './i18n.tsx';
import { filesEn, type FilesMessageKey } from './files-en.ts';
import { filesEs } from './files-es.ts';

export function useFilesI18n() {
  const { language } = useI18n();
  const catalog = language === 'es' ? filesEs : filesEn;
  return (key: FilesMessageKey, values?: Record<string, string | number>) =>
    catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
      values?.[name] === undefined ? match : String(values[name]),
    );
}
