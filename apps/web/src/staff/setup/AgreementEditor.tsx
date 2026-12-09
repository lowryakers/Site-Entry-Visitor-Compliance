// Editing an agreement's wording publishes it as the next revision; it never
// changes what anyone already signed. Also: whether it needs a signature, and
// retiring it.
import type { EditableAgreement, LocalizedText, SiteContent } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { api } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice } from '../../ui/ui.tsx';
import { SaveRow } from '../parts.tsx';
import { Checkbox, cleanText, LocalizedFields } from './fields.tsx';
import { failureReason, useSiteContent } from './SetupPage.tsx';

export function AgreementEditor({ agreementId }: { agreementId: string | null }) {
  const { t } = useStaffI18n();
  const { content, setContent, failed } = useSiteContent();
  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!content) return <p>{t('common.loading')}</p>;
  const existing = agreementId ? content.agreements.find((a) => a.id === agreementId) : undefined;
  if (agreementId && !existing) return <Notice tone="warning">{t('notFound.title')}</Notice>;
  return <AgreementForm existing={existing} setContent={setContent} />;
}

/** The form itself: starts from the current wording (or empty, for a new agreement). */
function AgreementForm({
  existing,
  setContent,
}: {
  existing: EditableAgreement | undefined;
  setContent: (c: SiteContent) => void;
}) {
  const { t, language } = useStaffI18n();
  const [, navigate] = useLocation();
  const [title, setTitle] = useState<LocalizedText>(existing?.title ?? { en: '' });
  const [body, setBody] = useState<LocalizedText>(existing?.body ?? { en: '' });
  const [requireSignature, setRequireSignature] = useState(existing?.requireSignature ?? true);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  // A new revision only when the words or the signature rule changed: the
  // same text again would be a revision nobody needed to sign.
  const changed =
    !!existing &&
    (JSON.stringify(cleanText(title)) !== JSON.stringify(cleanText(existing.title)) ||
      JSON.stringify(cleanText(body)) !== JSON.stringify(cleanText(existing.body)) ||
      requireSignature !== existing.requireSignature);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setStatus(null);
    try {
      await work();
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const create = () =>
    run(async () => {
      const next = await api.createAgreement({
        title: cleanText(title),
        body: cleanText(body),
        requireSignature,
      });
      setContent(next);
      navigate('/setup');
    });

  const publish = () =>
    run(async () => {
      if (!existing) return;
      let next = await api.reviseAgreement(existing.id, {
        title: cleanText(title),
        body: cleanText(body),
      });
      if (requireSignature !== existing.requireSignature) {
        next = await api.agreementSettings(existing.id, {
          requireSignature,
          retired: existing.retired,
        });
      }
      setContent(next);
      setJustSaved(true);
    });

  const setRetired = (retired: boolean) =>
    run(async () => {
      if (!existing) return;
      setContent(
        await api.agreementSettings(existing.id, {
          requireSignature: existing.requireSignature,
          retired,
        }),
      );
    });

  return (
    <>
      <Link href="/setup" className="text-sm font-medium text-accent">
        ← {t('setup.back')}
      </Link>
      <h1 className="text-[1.75rem] leading-tight sm:text-[2rem]">
        {existing ? localize(existing.title, language) : t('setup.addAgreement')}
      </h1>
      {existing && (
        <p className="text-ink-muted">
          {t('setup.revisionCount', { n: existing.revision, count: existing.signatureCount })}
        </p>
      )}

      <LocalizedFields
        legend={t('agreement.titleLabel')}
        value={title}
        maxLength={200}
        onChange={setTitle}
      />
      <LocalizedFields
        legend={t('agreement.wording')}
        value={body}
        maxLength={20_000}
        multiline
        onChange={setBody}
      />
      <Checkbox
        label={t('agreement.requireSignature')}
        checked={requireSignature}
        onChange={setRequireSignature}
      />

      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      {existing ? (
        <>
          <p className="text-sm text-ink-muted">
            {t('agreement.publishHint', { count: existing.signatureCount })}
          </p>
          <SaveRow changed={changed} saved={justSaved}>
            <Button onClick={() => void publish()} disabled={busy || !changed}>
              {t('agreement.publish', { n: existing.revision + 1 })}
            </Button>
          </SaveRow>
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <p className="text-sm text-ink-muted">{t('agreement.retireHint')}</p>
            {/* Quieter than Publish: retiring is undone with Restore, so no confirm. */}
            <button
              type="button"
              onClick={() => void setRetired(!existing.retired)}
              disabled={busy}
              className={`min-h-(--spacing-touch) self-start rounded-(--radius-control) border px-4 text-sm font-semibold hover:bg-surface disabled:opacity-60 ${
                existing.retired ? 'border-line text-ink' : 'border-danger/60 text-danger'
              }`}
            >
              {existing.retired ? t('agreement.restore') : t('agreement.retire')}
            </button>
          </div>
        </>
      ) : (
        <Button onClick={() => void create()} disabled={busy}>
          {t('agreement.create')}
        </Button>
      )}
    </>
  );
}
