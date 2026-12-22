// Invites, as staff/InvitesPage.tsx lays it out: the form, checked as the real
// one checks it, then who is invited. Sending adds a sample invite to this
// page's list and says no email went out; cancelling changes only this page.
import type { EntryConfig, Language } from '@app/shared';
import { localize } from '@app/shared/locale';
import { looksLikeEmail } from '@app/shared/rules';
import { useState, type Dispatch, type SetStateAction, type SyntheticEvent } from 'react';
import { useDemoI18n } from '../../i18n/demo.tsx';
import { Button, ChoiceGroup, TextField } from '../../ui/ui.tsx';
import type { Invite } from './data.ts';
import { CARD, PageTitle, localDay } from './parts.tsx';

const showDay = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));

/** Two made-up invites, for the demo's own visitor types. */
export function sampleInvites(config: EntryConfig, now: number): Invite[] {
  const types = config.visitorTypes;
  const first = types[0]?.key ?? 'visitor';
  const contractor = types.find((v) => v.key === 'contractor')?.key ?? first;
  return [
    {
      id: 'i1',
      name: 'Sam Park',
      email: 'sam.park@example.invalid',
      typeKey: first,
      day: localDay(new Date(now + 86_400_000)),
      status: 'sent',
    },
    {
      id: 'i2',
      name: 'Robin Diaz',
      email: 'robin.diaz@example.invalid',
      typeKey: contractor,
      day: localDay(new Date(now + 2 * 86_400_000)),
      status: 'ready',
    },
  ];
}

export function Invites({
  config,
  invites,
  setInvites,
  now,
}: {
  config: EntryConfig;
  invites: Invite[];
  setInvites: Dispatch<SetStateAction<Invite[]>>;
  now: number;
}) {
  const { t, language } = useDemoI18n();
  const types = config.visitorTypes;
  const today = localDay(new Date(now));
  const [form, setForm] = useState({
    name: '',
    email: '',
    typeKey: types.length === 1 ? (types[0]?.key ?? '') : '',
    day: today,
  });
  const [emailLanguage, setEmailLanguage] = useState<Language>(language);
  const [showErrors, setShowErrors] = useState(false);
  const [added, setAdded] = useState('');

  const errors = {
    name: form.name.trim() ? undefined : t('demoStaff.invites.nameRequired'),
    email: looksLikeEmail(form.email.trim()) ? undefined : t('details.emailInvalid'),
    typeKey: form.typeKey ? undefined : t('common.required'),
    day: form.day >= today ? undefined : t('demoStaff.invites.dayInvalid'),
  };
  const typeName = (key: string) => {
    const type = types.find((v) => v.key === key);
    return type ? localize(type.name, language) : key;
  };

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (Object.values(errors).some(Boolean)) {
      setShowErrors(true);
      setAdded('');
      return;
    }
    const name = form.name.trim();
    setInvites((list) => [
      {
        id: `new-${String(list.length + 1)}`,
        name,
        email: form.email.trim(),
        typeKey: form.typeKey,
        day: form.day,
        status: 'sent',
      },
      ...list,
    ]);
    setAdded(t('demoStaff.x.inviteAdded', { name }));
    setForm((f) => ({ ...f, name: '', email: '' }));
    setShowErrors(false);
  };

  return (
    <>
      <PageTitle title={t('demoStaff.invites.title')} />
      <section aria-labelledby="demo-invite-form-title" className={CARD}>
        <h2 id="demo-invite-form-title" className="sr-only">
          {t('demoStaff.invites.title')}
        </h2>
        <p className="text-ink-muted">{t('demoStaff.invites.intro')}</p>
        <p role="status" className="text-base font-medium empty:hidden">
          {added}
        </p>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <TextField
            label={t('demoStaff.invites.name')}
            value={form.name}
            onChange={(name) => {
              setForm({ ...form, name });
            }}
            autoComplete="off"
            maxLength={161}
            error={showErrors ? errors.name : undefined}
          />
          <TextField
            label={t('demoStaff.invites.email')}
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            value={form.email}
            onChange={(email) => {
              setForm({ ...form, email });
            }}
            autoComplete="off"
            maxLength={254}
            error={showErrors ? errors.email : undefined}
          />
          {types.length > 1 && (
            <ChoiceGroup
              legend={t('demoStaff.invites.type')}
              options={types.map((v) => ({ value: v.key, label: localize(v.name, language) }))}
              value={form.typeKey}
              onChange={(typeKey) => {
                setForm({ ...form, typeKey });
              }}
              error={showErrors ? errors.typeKey : undefined}
            />
          )}
          <TextField
            label={t('demoStaff.invites.day')}
            hint={t('demoStaff.invites.dayHint')}
            type="date"
            value={form.day}
            onChange={(day) => {
              setForm({ ...form, day });
            }}
            error={showErrors ? errors.day : undefined}
          />
          <ChoiceGroup
            legend={t('demoStaff.invites.language')}
            layout="row"
            options={[
              { value: 'en', label: 'English' },
              { value: 'es', label: 'Español' },
            ]}
            value={emailLanguage}
            onChange={(v) => {
              setEmailLanguage(v as Language);
            }}
          />
          <Button type="submit">{t('demoStaff.invites.send')}</Button>
        </form>
      </section>
      <section aria-labelledby="demo-invite-list-title" className={CARD}>
        <h2 id="demo-invite-list-title" className="text-lg font-semibold">
          {t('demoStaff.invites.listTitle')}
        </h2>
        {invites.length === 0 ? (
          <p className="text-ink-muted">{t('demoStaff.invites.none')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line">
            {invites.map((i) => (
              <li key={i.id} className="flex min-w-0 flex-col gap-1 py-3" data-testid="invite-row">
                <p className="font-semibold break-words">{i.name}</p>
                <p className="text-sm break-all text-ink-muted">{i.email}</p>
                <p className="text-sm">
                  {t('demoStaff.invites.on', {
                    day: showDay(language, i.day),
                    type: typeName(i.typeKey),
                  })}
                </p>
                <p className="text-sm font-medium">{t(`demoStaff.invites.status.${i.status}`)}</p>
                {i.status !== 'canceled' && (
                  <div>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setInvites((list) =>
                          list.map((o) => (o.id === i.id ? { ...o, status: 'canceled' } : o)),
                        );
                      }}
                    >
                      {t('demoStaff.invites.cancel', { name: i.name })}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
