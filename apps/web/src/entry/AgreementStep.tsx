// Reading and signing one agreement. Its own
// download: it is never the first screen, and a sign-in fetches it early
// (EntryPage.tsx). The invite page uses it too.
import type { EntryAgreement } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, Notice, Screen, TextField } from '../ui/ui.tsx';
import { AlreadySignedNotes, type Signature, type SiteLogo } from './EntryPage.tsx';
import type { CoveredNote } from './pass-store.ts';
import { SignaturePad } from './SignaturePad.tsx';

export function AgreementStep({
  eyebrow,
  logo,
  progress,
  agreement,
  alreadySigned,
  formOf,
  saved,
  initial,
  submitting,
  notice,
  trouble,
  onBack,
  onSign,
}: {
  eyebrow: string;
  logo: SiteLogo;
  progress: string | undefined;
  agreement: EntryAgreement;
  alreadySigned: CoveredNote[];
  /** "Form 2 of 3", while more than one agreement is left to sign. */
  formOf?: string | undefined;
  /** The agreement before this one was just signed: said so, by its title. */
  saved?: string | undefined;
  initial: Signature;
  submitting: boolean;
  notice: string | null;
  /** The sign-in is slow or failed: the site's sentence and number (decision 0072). */
  trouble?: ReactNode;
  onBack: () => void;
  onSign: (s: Signature) => void;
}) {
  const { t, language } = useI18n();
  const [signature, setSignature] = useState<Signature>(initial);
  const [showErrors, setShowErrors] = useState(false);
  // An agreement with no Spanish wording is shown, and signed, in English.
  const shownIn = language === 'es' && agreement.body.es !== undefined ? 'es' : 'en';
  const hasStroke = /L/.test(signature.drawing);
  // Wording taller than its box says so, until the visitor reaches the end.
  // Signing never waits for scrolling.
  const box = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => {
      setMoreBelow(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
    };
    check();
    el.addEventListener('scroll', check, { passive: true });
    const resized = new ResizeObserver(check);
    resized.observe(el);
    return () => {
      el.removeEventListener('scroll', check);
      resized.disconnect();
    };
  }, []);
  const errors = {
    name: signature.signedName.trim() ? undefined : t('agreement.nameRequired'),
    drawing: signature.typedOnly || hasStroke ? undefined : t('agreement.drawingRequired'),
  };

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (errors.name || errors.drawing) {
      setShowErrors(true);
      return;
    }
    onSign(signature);
  };

  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      progress={progress}
      title={localize(agreement.title, shownIn)}
      footer={
        <>
          {trouble}
          <Button type="submit" form="agreement" disabled={submitting}>
            {t(submitting ? 'signIn.submitting' : 'agreement.sign')}
          </Button>
          <Button variant="secondary" onClick={onBack}>
            {t('common.back')}
          </Button>
        </>
      }
    >
      {formOf && <p className="-mt-3 text-sm font-medium text-ink-muted">{formOf}</p>}
      {saved && <Notice>{saved}</Notice>}
      {notice && <Notice tone="warning">{notice}</Notice>}
      <AlreadySignedNotes notes={alreadySigned} />
      <div className="flex flex-col gap-1">
        <div className="relative">
          <div
            ref={box}
            lang={shownIn}
            className="max-h-[45dvh] overflow-y-auto rounded-(--radius-control) border border-line bg-surface p-4 text-base leading-relaxed whitespace-pre-line"
            tabIndex={0}
          >
            {localize(agreement.body, shownIn)}
          </div>
          {moreBelow && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-px bottom-px h-12 rounded-b-(--radius-control) bg-linear-to-t from-surface to-transparent"
            />
          )}
        </div>
        {moreBelow && (
          <p className="text-sm font-medium text-ink-muted">↓ {t('agreement.scrollHint')}</p>
        )}
      </div>
      <form id="agreement" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <TextField
          label={t('agreement.typeName')}
          value={signature.signedName}
          onChange={(signedName) => {
            setSignature({ ...signature, signedName });
          }}
          autoComplete="name"
          maxLength={160}
          error={showErrors ? errors.name : undefined}
        />
        {!signature.typedOnly && (
          <SignaturePad
            label={t('agreement.draw')}
            hint={t('agreement.drawHint')}
            clearLabel={t('agreement.clear')}
            value={signature.drawing}
            invalid={showErrors && !!errors.drawing}
            onChange={(drawing) => {
              setSignature((s) => ({ ...s, drawing }));
            }}
          />
        )}
        <label className="flex min-h-(--spacing-touch) items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={signature.typedOnly}
            onChange={(e) => {
              setSignature({ ...signature, typedOnly: e.target.checked });
            }}
            className="size-5 shrink-0 accent-(--color-accent)"
          />
          {t('agreement.typedOnly')}
        </label>
        {showErrors && errors.drawing && (
          <p className="text-sm font-medium text-danger">{errors.drawing}</p>
        )}
      </form>
    </Screen>
  );
}
