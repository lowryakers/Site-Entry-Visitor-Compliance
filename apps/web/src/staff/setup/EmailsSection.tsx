// Emails (decision 0085), the owner's alone: the weekly line to the owners,
// and the daily on-site log to an address the owner types. That address may
// be outside the team, so it is always shown in full while the log is on.
import type { StaffEmailSettings } from '@app/shared';
import { useEffect, useId, useState, type SyntheticEvent } from 'react';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { SaveStatus } from '../parts.tsx';
import { useSave } from '../pending-saves.ts';
import { staffEmailsApi } from '../staff-emails-api.ts';
import { failureReason } from './SetupPage.tsx';

export function EmailsSection({ onLoaded }: { onLoaded: () => void }) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [settings, setSettings] = useState<StaffEmailSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [address, setAddress] = useState('');
  // Through the save tracker (decision 0086): "Saving…" and "Saved" come from it,
  // and leaving mid-save warns.
  const saving = useSave();
  const busy = saving.state.saving;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    staffEmailsApi
      .settings()
      .then(setSettings, () => {
        setFailed(true);
      })
      .finally(onLoaded);
  }, [onLoaded]);

  const save = async (next: StaffEmailSettings) => {
    setError(null);
    try {
      setSettings(await saving.run(() => staffEmailsApi.save({ ...next, language })));
      return true;
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
      return false;
    }
  };

  const start = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!settings || !address.trim()) return;
    if (await save({ ...settings, dailyLogTo: address.trim() })) setAddress('');
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl">{t('emails.title')}</h2>
      {failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>}
      {settings && (
        <>
          <label className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-between gap-4">
            <span className="text-base font-semibold">{t('emails.weekly')}</span>
            <input
              type="checkbox"
              role="switch"
              checked={settings.weeklySummary}
              disabled={busy}
              aria-describedby={`${id}-weekly`}
              onChange={(e) => {
                void save({ ...settings, weeklySummary: e.target.checked });
              }}
              className="relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-field transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-6 before:rounded-full before:bg-paper before:shadow before:transition-transform checked:bg-accent checked:before:translate-x-5 disabled:cursor-wait disabled:opacity-60"
            />
          </label>
          <p id={`${id}-weekly`} className="-mt-2 text-sm text-ink-muted">
            {t('emails.weeklyHint')}
          </p>

          <h3 className="border-t border-line pt-4 text-base font-semibold">{t('emails.daily')}</h3>
          <p className="text-sm text-ink-muted">{t('emails.dailyHint')}</p>
          {settings.dailyLogTo ? (
            <div className="flex flex-col gap-3">
              <p>
                {t('emails.dailyOn')}{' '}
                <strong className="[overflow-wrap:anywhere]">{settings.dailyLogTo}</strong>
              </p>
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => void save({ ...settings, dailyLogTo: null })}
              >
                {t('emails.dailyStop')}
              </Button>
            </div>
          ) : (
            <form onSubmit={(e) => void start(e)} className="flex flex-col gap-3">
              <TextField
                label={t('emails.dailyTo')}
                type="email"
                value={address}
                onChange={setAddress}
                autoComplete="email"
                maxLength={254}
              />
              <Button type="submit" variant="secondary" disabled={busy || !address.trim()}>
                {t('emails.dailyStart')}
              </Button>
            </form>
          )}
          <SaveStatus save={saving.state} saved="settings" />
          {error && <Notice tone="warning">{error}</Notice>}
        </>
      )}
    </section>
  );
}
