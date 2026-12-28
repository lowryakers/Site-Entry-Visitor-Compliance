// Editing an agreement's wording publishes it as the next revision; it never
// changes what anyone already signed. Also: whether it needs a signature, and
// retiring it.
import type { EditableAgreement, LocalizedText, SiteContent } from '@app/shared';
import { localize } from '@app/shared/locale';
import { REUSE_DEFAULT_MONTHS, REUSE_MAX_MONTHS, type AgreementReuse } from '@app/shared/reuse';
import { useId, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, ChoiceGroup, FieldError, Notice } from '../../ui/ui.tsx';
import { SaveRow } from '../parts.tsx';
import { trackSave, useSave } from '../pending-saves.ts';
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
  // How long one signature covers a returning visitor (decision 0035).
  const [reuse, setReuse] = useState<AgreementReuse>(existing?.reuse ?? 'every_visit');
  const [months, setMonths] = useState(String(existing?.reuseMonths ?? REUSE_DEFAULT_MONTHS));
  const monthsValue = Number(months);
  const monthsValid =
    Number.isInteger(monthsValue) && monthsValue >= 1 && monthsValue <= REUSE_MAX_MONTHS;
  /** The rule to send: a rule needs a signature to reuse, so without one it is every visit. */
  const rule = (): { reuse: AgreementReuse; reuseMonths: number | null } =>
    !requireSignature || reuse === 'every_visit'
      ? { reuse: 'every_visit', reuseMonths: null }
      : reuse === 'months'
        ? { reuse, reuseMonths: monthsValue }
        : { reuse, reuseMonths: null };
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const saved = useSave();
  // A new revision only when the words changed: the same text again would be
  // a revision nobody needed to sign. Settings alone are saved, never published.
  const wordingChanged =
    !!existing &&
    (JSON.stringify(cleanText(title)) !== JSON.stringify(cleanText(existing.title)) ||
      JSON.stringify(cleanText(body)) !== JSON.stringify(cleanText(existing.body)));
  const settingsChanged =
    !!existing &&
    (requireSignature !== existing.requireSignature ||
      rule().reuse !== existing.reuse ||
      rule().reuseMonths !== existing.reuseMonths);
  const changed = wordingChanged || settingsChanged;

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
      const next = await saved.run(() =>
        staffApi.createAgreement({
          title: cleanText(title),
          body: cleanText(body),
          requireSignature,
          ...rule(),
        }),
      );
      setContent(next);
      // After the save is answered, so leaving does not ask.
      navigate('/setup');
    });

  const publish = () =>
    run(async () => {
      if (!existing) return;
      // One save, though it may be two requests: "Saving…" until both are answered.
      const next = await saved.run(async () => {
        let latest: SiteContent | null = null;
        if (wordingChanged) {
          latest = await staffApi.reviseAgreement(existing.id, {
            title: cleanText(title),
            body: cleanText(body),
          });
        }
        if (settingsChanged) {
          latest = await staffApi.agreementSettings(existing.id, {
            requireSignature,
            retired: existing.retired,
            ...rule(),
          });
        }
        return latest;
      });
      if (next) setContent(next);
    });

  const setRetired = (retired: boolean) =>
    run(async () => {
      if (!existing) return;
      setContent(
        await trackSave(() =>
          staffApi.agreementSettings(existing.id, {
            requireSignature: existing.requireSignature,
            retired,
            // Retiring keeps the rule as it is.
            reuse: existing.reuse,
            reuseMonths: existing.reuseMonths,
          }),
        ),
      );
    });

  return (
    <>
      <Link href="/setup" className="text-sm font-medium text-accent underline underline-offset-4">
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
      {requireSignature && (
        <ReuseFields
          reuse={reuse}
          onReuse={setReuse}
          months={months}
          onMonths={setMonths}
          monthsError={
            reuse === 'months' && !monthsValid
              ? t('agreement.reuse.monthsInvalid', { max: REUSE_MAX_MONTHS })
              : undefined
          }
        />
      )}

      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      {existing ? (
        <>
          <p className="text-sm text-ink-muted">
            {t('agreement.publishHint', { count: existing.signatureCount })}
          </p>
          <SaveRow changed={changed} save={saved.state}>
            <Button
              onClick={() => void publish()}
              disabled={
                busy || !changed || (reuse === 'months' && requireSignature && !monthsValid)
              }
            >
              {/* A setting alone is saved; only new words are published. */}
              {wordingChanged
                ? t('agreement.publish', { n: existing.revision + 1 })
                : t('agreement.save')}
            </Button>
          </SaveRow>
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <p className="text-sm text-ink-muted">{t('agreement.retireHint')}</p>
            {/* Quieter than Publish: retiring is undone with Restore, so no confirm. */}
            <button
              type="button"
              onClick={() => void setRetired(!existing.retired)}
              disabled={busy}
              className={`min-h-(--spacing-touch) self-start rounded-(--radius-control) border px-4 text-sm font-semibold hover:bg-surface active:bg-line disabled:opacity-60 ${
                existing.retired ? 'border-line text-ink' : 'border-danger/60 text-danger'
              }`}
            >
              {existing.retired ? t('agreement.restore') : t('agreement.retire')}
            </button>
          </div>
        </>
      ) : (
        <Button
          onClick={() => void create()}
          disabled={busy || (reuse === 'months' && requireSignature && !monthsValid)}
        >
          {t('agreement.create')}
        </Button>
      )}
    </>
  );
}

/** "Ask visitors to sign": every visit, once until the wording changes, or every N months. */
function ReuseFields({
  reuse,
  onReuse,
  months,
  onMonths,
  monthsError,
}: {
  reuse: AgreementReuse;
  onReuse: (r: AgreementReuse) => void;
  months: string;
  onMonths: (m: string) => void;
  monthsError: string | undefined;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <ChoiceGroup
        legend={t('agreement.reuse')}
        value={reuse}
        onChange={(v) => {
          onReuse(v as AgreementReuse);
        }}
        options={[
          { value: 'every_visit', label: t('agreement.reuse.every') },
          { value: 'until_changed', label: t('agreement.reuse.once', { max: REUSE_MAX_MONTHS }) },
          { value: 'months', label: t('agreement.reuse.months') },
        ]}
      />
      {reuse === 'months' && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={id} className="text-sm font-medium">
            {t('agreement.reuse.monthsField')}
          </label>
          <input
            id={id}
            type="number"
            inputMode="numeric"
            min={1}
            max={REUSE_MAX_MONTHS}
            value={months}
            onChange={(e) => {
              onMonths(e.target.value);
            }}
            aria-invalid={monthsError ? true : undefined}
            aria-describedby={monthsError ? `${id}-error` : undefined}
            className="min-h-(--spacing-touch) w-28 rounded-(--radius-control) border border-field bg-paper px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 aria-invalid:border-danger"
          />
          <FieldError id={`${id}-error`} message={monthsError} />
        </div>
      )}
      <p className="text-sm text-ink-muted">{t('agreement.reuse.hint')}</p>
    </div>
  );
}
