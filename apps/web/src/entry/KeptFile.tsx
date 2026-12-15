// The screens of a certificate kept on a visitor's own phone (decision 0092):
// the offer at another site, the note on the pass when one is kept, and
// "Forget my files". Never in the first download, never on a kiosk.
import type { DocumentKind } from '@app/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/i18n.tsx';
import { useFilesI18n } from '../i18n/files.tsx';
import { Button, Notice, Screen } from '../ui/ui.tsx';
import { forgetFiles, keptAt, type KeptFile } from './kept-files.ts';

export { forgetFiles, offerable, type KeptFile } from './kept-files.ts';

const showDate = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/**
 * "Use the insurance certificate from last time?": one tap sends it to this
 * site as its own copy, in place of choosing a file and typing its date.
 */
export function KeptOffer({
  eyebrow,
  logo,
  progress,
  kept,
  busy,
  notice,
  onUse,
  onOther,
  onForget,
  onBack,
}: {
  eyebrow: string;
  logo: { src: string; alt: string } | undefined;
  progress: string | undefined;
  kept: KeptFile;
  busy: boolean;
  notice?: ReactNode;
  onUse: () => void;
  onOther: () => void;
  onForget: () => void;
  onBack: () => void;
}) {
  const { t, language } = useI18n();
  const f = useFilesI18n();
  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      progress={progress}
      title={t(`document.${kept.kind}.title`)}
      footer={
        <>
          <Button onClick={onUse} disabled={busy}>
            {f('files.use')}
          </Button>
          <Button variant="secondary" onClick={onOther} disabled={busy}>
            {f('files.other')}
          </Button>
          <Button variant="secondary" onClick={onForget} disabled={busy}>
            {f('files.forget')}
          </Button>
          <Button variant="secondary" onClick={onBack}>
            {t('common.back')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {notice && <Notice tone="warning">{notice}</Notice>}
        <Notice tone="info">
          <p className="text-lg">
            {f(`files.${kept.kind}.offer`, { date: showDate(language, kept.expiresOn) })}
          </p>
        </Notice>
        <p>{f('files.howKept')}</p>
      </div>
    </Screen>
  );
}

/** Said where the offer was, once the visitor tapped "Forget my files". */
export function Forgotten() {
  const f = useFilesI18n();
  return <Notice tone="info">{f('files.forgotten')}</Notice>;
}

/**
 * On the pass of the sign-in that kept a file: what is kept, and a visible
 * "Forget my files". Nothing when nothing was kept.
 */
export function KeptNote({ passToken }: { passToken: string }) {
  const f = useFilesI18n();
  const [kinds, setKinds] = useState<DocumentKind[]>([]);
  const [forgotten, setForgotten] = useState(false);
  useEffect(() => {
    let current = true;
    void keptAt(passToken).then((k) => {
      if (current) setKinds(k);
    });
    return () => {
      current = false;
    };
  }, [passToken]);
  if (forgotten) return <Forgotten />;
  if (!kinds.length) return null;
  return (
    <section className="flex flex-col gap-3 rounded-(--radius-control) border border-line bg-surface p-4">
      {kinds.map((k) => (
        <p key={k}>{f(`files.${k}.kept`)}</p>
      ))}
      <p className="text-sm">{f('files.howKept')}</p>
      <Button
        variant="secondary"
        onClick={() => {
          void forgetFiles().then(() => {
            setForgotten(true);
          });
        }}
      >
        {f('files.forget')}
      </Button>
    </section>
  );
}
