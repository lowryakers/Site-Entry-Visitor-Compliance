// Translation for the contractor's certificate upload page (decision 0099):
// its own catalog, plus every visitor-flow key. Imported only by that page's
// on-demand file.
import { useI18n } from './i18n.tsx';
import type { MessageKey } from './en.ts';
import { certificateEn, type CertificateMessageKey } from './certificate-en.ts';
import { certificateEs } from './certificate-es.ts';

export type AnyCertificateKey = MessageKey | CertificateMessageKey;

const isCertificateKey = (key: AnyCertificateKey): key is CertificateMessageKey =>
  key in certificateEn;

export function useCertificateI18n() {
  const base = useI18n();
  const catalog = base.language === 'es' ? certificateEs : certificateEn;
  const t = (key: AnyCertificateKey, values?: Record<string, string | number>) =>
    isCertificateKey(key)
      ? catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
          values?.[name] === undefined ? match : String(values[name]),
        )
      : base.t(key, values);
  return { ...base, t };
}
