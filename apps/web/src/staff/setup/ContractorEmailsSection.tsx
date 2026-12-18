// Certificate reminders to contractors (decision 0099): per location, on
// until an owner or admin turns it off. The owners' own list is not changed.
import type { ContractorEmailSettings, ContractorEmailUpdate } from '@app/shared';
import { useEffect, useId, useState } from 'react';
import { call } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Notice } from '../../ui/ui.tsx';
import { SaveStatus } from '../parts.tsx';
import { useSave } from '../pending-saves.ts';
import { failureReason } from './SetupPage.tsx';

const PATH = '/api/staff/contractor-emails';

export function ContractorEmailsSection({ onLoaded }: { onLoaded: () => void }) {
  const { t } = useStaffI18n();
  const id = useId();
  const [settings, setSettings] = useState<ContractorEmailSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const saving = useSave();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<ContractorEmailSettings>('GET', PATH)
      .then(setSettings, () => {
        setFailed(true);
      })
      .finally(onLoaded);
  }, [onLoaded]);

  const save = async (next: ContractorEmailUpdate) => {
    setError(null);
    try {
      setSettings(await saving.run(() => call<ContractorEmailSettings>('PUT', PATH, next)));
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    }
  };

  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!settings) return null;
  // One location: the switch is the setting. Several: a heading, then one
  // switch per location, named by it.
  const several = settings.locations.length > 1;
  return (
    <div className="flex flex-col gap-3">
      {several && <h3 className="text-base font-semibold">{t('emails.contractor')}</h3>}
      {settings.locations.map((location) => (
        <label
          key={location.id}
          className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-between gap-4"
        >
          <span
            className={`min-w-0 [overflow-wrap:anywhere] ${several ? 'text-base' : 'text-base font-semibold'}`}
          >
            {several ? location.name : t('emails.contractor')}
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={location.contractorCertificateEmails}
            disabled={saving.state.saving}
            aria-describedby={`${id}-hint`}
            onChange={(e) => {
              void save({ locationId: location.id, contractorCertificateEmails: e.target.checked });
            }}
            className="relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-field transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-6 before:rounded-full before:bg-paper before:shadow before:transition-transform checked:bg-accent checked:before:translate-x-5 disabled:cursor-wait disabled:opacity-60 motion-reduce:transition-none motion-reduce:before:transition-none"
          />
        </label>
      ))}
      <p
        id={`${id}-hint`}
        className={several ? 'text-sm text-ink-muted' : '-mt-2 text-sm text-ink-muted'}
      >
        {t('emails.contractorHint')}
      </p>
      <SaveStatus save={saving.state} saved="settings" />
      {error && <Notice tone="warning">{error}</Notice>}
    </div>
  );
}
