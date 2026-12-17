// Who visitors can say they are here to see. Each gets an email when someone
// arrives for them (decision 0017). The owner is on the list from sign-up.
import type { Language, PeopleListRequest, SiteContent } from '@app/shared';
import { useCallback, useState, type SyntheticEvent } from 'react';
import { staffApi } from '../../staff-api.ts';
import { setupHelpApi } from '../setup-help-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, ChoiceGroup, Notice, TextField } from '../../ui/ui.tsx';
import { PeopleListImport } from './PeopleListImport.tsx';
import { failureReason } from './SetupPage.tsx';

export function HostsSection({
  content,
  onSaved,
}: {
  content: SiteContent;
  onSaved: (content: SiteContent) => void;
}) {
  const { t, language: uiLanguage } = useStaffI18n();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [language, setLanguage] = useState<Language>(uiLanguage);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<SiteContent>) => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await work());
      return true;
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
      return false;
    } finally {
      setBusy(false);
    }
  };

  // "Add a list" (decision 0074): the section shows the hosts the list added.
  const sendList = useCallback(
    async (request: PeopleListRequest) => {
      const { list, content: next } = await setupHelpApi.hostList(request);
      if (list.added) onSaved(next);
      return list;
    },
    [onSaved],
  );

  const add = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim()) return;
    if (await run(() => staffApi.addHost({ name: name.trim(), email: email.trim(), language }))) {
      setName('');
      setEmail('');
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl">{t('hosts.title')}</h2>
      <p className="text-ink-muted">{t('hosts.hint')}</p>
      {content.hosts.length === 0 ? (
        <p className="rounded-(--radius-control) border border-dashed border-line p-4 text-ink-muted">
          {t('hosts.empty')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
          {content.hosts.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span className="min-w-0">
                <span className="block font-semibold">{h.name}</span>
                <span className="block text-sm break-all text-ink-muted">
                  {h.email} · {t(`visit.language.${h.language}`)}
                </span>
                {/* The newest alert to this address did not go through (decision 0085). */}
                {h.alertFailed && (
                  <span className="block text-sm font-semibold text-danger">
                    {t('hosts.alertFailed')}
                  </span>
                )}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => staffApi.removeHost(h.id))}
                aria-label={t('hosts.remove', { name: h.name })}
                className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface active:bg-line"
              >
                {t('question.remove')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={(e) => void add(e)} className="flex flex-col gap-3">
        <TextField label={t('hosts.name')} value={name} onChange={setName} maxLength={120} />
        <TextField
          label={t('hosts.email')}
          type="email"
          value={email}
          onChange={setEmail}
          maxLength={254}
        />
        <ChoiceGroup
          legend={t('hosts.language')}
          layout="row"
          value={language}
          onChange={(v) => {
            if (v === 'en' || v === 'es') setLanguage(v);
          }}
          options={[
            { value: 'en', label: t('visit.language.en') },
            { value: 'es', label: t('visit.language.es') },
          ]}
        />
        <Button type="submit" variant="secondary" disabled={busy || !name.trim() || !email.trim()}>
          {t('hosts.add')}
        </Button>
      </form>
      {error && <Notice tone="warning">{error}</Notice>}
      <PeopleListImport send={sendList} />
    </section>
  );
}
