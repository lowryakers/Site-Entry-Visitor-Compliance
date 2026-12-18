// "Pack update available" (decision 0078): what a newer version of the site's
// pack changes, and what applying does with each change. Nothing reaches the
// site until an owner or admin taps Apply; then new wording is a new revision,
// and anything the site changed itself is kept as it is.
import type { PackChange, PackUpdate } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { ApiError } from '../../api.ts';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice } from '../../ui/ui.tsx';
import { Card, PageTitle } from '../parts.tsx';
import { failureReason } from './SetupPage.tsx';

/** Setup's card, shown while an update is waiting. Nothing when there is none. */
export function PackUpdateCard({ onLoaded }: { onLoaded: () => void }) {
  const { t, language } = useStaffI18n();
  const [update, setUpdate] = useState<PackUpdate | null>(null);
  useEffect(() => {
    // Setup works without it: a failed check shows no card.
    staffApi
      .packUpdate()
      .then(setUpdate, () => undefined)
      .finally(onLoaded);
  }, [onLoaded]);
  if (update?.status !== 'available') return null;
  return (
    <Card labelledBy="pack-update-title">
      <h2 id="pack-update-title" className="text-xl">
        {t('packUpdate.title')}
      </h2>
      <p>
        {t('packUpdate.summary', {
          pack: localize(update.packName, language),
          from: update.fromVersion,
          to: update.toVersion,
        })}
      </p>
      <Link
        href="/setup/pack-update"
        className="flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4"
      >
        {t('packUpdate.see')}
      </Link>
    </Card>
  );
}

function ChangeList({ changes }: { changes: PackChange[] }) {
  const { t, language } = useStaffI18n();
  return (
    <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
      {changes.map((c, i) => (
        <li key={i} className="flex flex-col gap-1 px-4 py-3">
          <span className="font-medium break-words">
            {t(`packUpdate.kind.${c.kind}`, {
              subject: localize(c.subject, language),
              type: c.typeName ? localize(c.typeName, language) : '',
            })}
          </span>
          {c.outcome !== 'apply' && (
            <span className="text-sm text-ink-muted">{t(`packUpdate.outcome.${c.outcome}`)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function PackUpdatePage() {
  const { t, language } = useStaffI18n();
  const [update, setUpdate] = useState<PackUpdate | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  useEffect(() => {
    staffApi.packUpdate().then(setUpdate, () => {
      setFailed(true);
    });
  }, []);

  const apply = async () => {
    if (update?.status !== 'available') return;
    setBusy(true);
    setStatus(null);
    try {
      const done = await staffApi.applyPackUpdate({
        fromVersion: update.fromVersion,
        toVersion: update.toVersion,
      });
      setUpdate(done.update);
      setStatus({
        tone: 'info',
        text: t('packUpdate.applied', { applied: done.applied, kept: done.kept }),
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'pack_update_changed') {
        setUpdate(await staffApi.packUpdate());
        setStatus({ tone: 'warning', text: t('packUpdate.changed') });
      } else {
        setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
      }
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link href="/setup" className="text-sm font-medium text-accent underline underline-offset-4">
      ← {t('setup.back')}
    </Link>
  );
  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!update) return <p>{t('common.loading')}</p>;
  const willChange =
    update.status === 'available' ? update.changes.filter((c) => c.outcome === 'apply') : [];
  const stays =
    update.status === 'available' ? update.changes.filter((c) => c.outcome !== 'apply') : [];
  return (
    <>
      {back}
      <PageTitle title={t('packUpdate.pageTitle')} />
      {status && (
        <div role="status">
          <Notice tone={status.tone}>{status.text}</Notice>
        </div>
      )}
      {update.status === 'unknown' && <p>{t('packUpdate.unknown')}</p>}
      {update.status === 'current' && (
        <p>
          {t('packUpdate.current', {
            pack: localize(update.packName, language),
            version: update.version,
          })}
        </p>
      )}
      {update.status === 'available' && (
        <>
          <p>
            {t('packUpdate.summary', {
              pack: localize(update.packName, language),
              from: update.fromVersion,
              to: update.toVersion,
            })}
          </p>
          <p className="text-ink-muted">{t('packUpdate.intro')}</p>
          {willChange.length > 0 && (
            <section className="flex flex-col gap-2" aria-labelledby="will-change">
              <h2 id="will-change" className="text-lg font-semibold">
                {t('packUpdate.willChange')}
              </h2>
              <ChangeList changes={willChange} />
            </section>
          )}
          {stays.length > 0 && (
            <section className="flex flex-col gap-2" aria-labelledby="stays">
              <h2 id="stays" className="text-lg font-semibold">
                {t('packUpdate.staysYours')}
              </h2>
              <ChangeList changes={stays} />
            </section>
          )}
          <div className="border-t border-line pt-4">
            <Button onClick={() => void apply()} disabled={busy}>
              {t('packUpdate.apply')}
            </Button>
          </div>
        </>
      )}
    </>
  );
}
