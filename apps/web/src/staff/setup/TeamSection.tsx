// Who can sign in to the site's own screens (decision 0022). Owners and admins
// invite by email; only an owner can make or change an owner; nobody changes
// or removes themselves. An owner can invite Entrisa as a helper for a few
// days (decision 0074); its row says when its access ends.
import type { PeopleListRequest, Role, SetupForm, TeamMember } from '@app/shared';
import { HELPER_DAYS, hasWebAddress } from '@app/shared/rules';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { api } from '../../api.ts';
import { setupHelpApi } from '../setup-help-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { formatDate } from '../format.ts';
import { SetupFormList } from '../SetupHelp.tsx';
import { PeopleListImport } from './PeopleListImport.tsx';
import { failureReason } from './SetupPage.tsx';

// max-w-full: WebKit sizes a select to its longest option, which in Spanish is
// wider than a phone.
const SELECT =
  'min-h-(--spacing-touch) max-w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 text-base';

export function TeamSection({
  myRole,
  onLoaded,
}: {
  myRole: Role;
  /** Called once the team has loaded (or failed to), so the page knows its height. */
  onLoaded?: () => void;
}) {
  const { t, language } = useStaffI18n();
  const [team, setTeam] = useState<TeamMember[] | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('staff');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const roles: Role[] = myRole === 'owner' ? ['owner', 'admin', 'staff'] : ['admin', 'staff'];
  const [forms, setForms] = useState<SetupForm[]>([]);
  const helper = team?.find((m) => m.helperUntil !== null);

  useEffect(() => {
    // Forms sent with "Want us to set this up?", for the helper to find here.
    setupHelpApi.setupForms().then(setForms, () => undefined);
  }, []);

  const sendList = useCallback(async (request: PeopleListRequest) => {
    const { list, team: next } = await setupHelpApi.teamList(request);
    if (list.added) setTeam(next);
    return list;
  }, []);

  useEffect(() => {
    api.team().then(
      (members) => {
        setTeam(members);
        onLoaded?.();
      },
      () => {
        setStatus({ tone: 'warning', text: t('entry.loadFailed') });
        onLoaded?.();
      },
    );
  }, [t, onLoaded]);

  const run = async (work: () => Promise<TeamMember[]>, done?: string) => {
    setBusy(true);
    setStatus(null);
    try {
      setTeam(await work());
      if (done) setStatus({ tone: 'info', text: done });
      return true;
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const invite = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || hasWebAddress(name)) return;
    const ok = await run(
      () =>
        api.invite({
          name: name.trim(),
          email: email.trim(),
          role,
          language,
        }),
      t('team.sent', { email: email.trim() }),
    );
    if (ok) {
      setName('');
      setEmail('');
    }
  };

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-xl">{t('team.title')}</h2>
      <p className="text-ink-muted">{t('team.hint')}</p>
      {team && (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
          {team.map((m) => {
            // An admin cannot touch an owner; nobody can touch themselves.
            const locked = m.you || (m.role === 'owner' && myRole !== 'owner');
            // The helper's access cannot change, only end sooner.
            if (m.helperUntil)
              return (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">{m.name}</span>
                    <span className="block text-sm text-ink-muted">
                      {t('helper.until', { date: formatDate(language, m.helperUntil) })}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => api.removeMember(m.id))}
                    aria-label={t('team.remove', { name: m.name })}
                    className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface active:bg-line"
                  >
                    {t('question.remove')}
                  </button>
                </li>
              );
            return (
              <li
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
              >
                <span className="min-w-0">
                  <span className="block font-semibold">
                    {m.name}
                    {m.you && (
                      <span className="font-normal text-ink-muted"> ({t('team.you')})</span>
                    )}
                  </span>
                  <span className="block text-sm break-all text-ink-muted">
                    {m.email}
                    {m.invited && ` · ${t('team.invited')}`}
                  </span>
                </span>
                {locked ? (
                  <span className="text-sm font-medium">{t(`team.role.${m.role}`)}</span>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`role-${m.id}`}>
                      {t('team.roleOf', { name: m.name })}
                    </label>
                    <select
                      id={`role-${m.id}`}
                      value={m.role}
                      disabled={busy}
                      onChange={(e) =>
                        void run(() => api.changeRole(m.id, { role: e.target.value as Role }))
                      }
                      className={SELECT}
                    >
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {t(`team.role.${r}`)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(() => api.removeMember(m.id))}
                      aria-label={t('team.remove', { name: m.name })}
                      className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface active:bg-line"
                    >
                      {t('question.remove')}
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <form onSubmit={(e) => void invite(e)} className="flex flex-col gap-3">
        <TextField
          label={t('team.name')}
          value={name}
          onChange={setName}
          maxLength={120}
          error={hasWebAddress(name) ? t('names.noLinks') : undefined}
        />
        <TextField
          label={t('team.email')}
          type="email"
          value={email}
          onChange={setEmail}
          maxLength={254}
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="invite-role" className="text-sm font-medium">
            {t('team.newRole')}
          </label>
          {/* The role's name in the list, what it can do under it: Safari draws a
              select as wide as its longest option, and "role · what it can do"
              in Spanish was wider than a phone. */}
          <select
            id="invite-role"
            value={role}
            aria-describedby="invite-role-hint"
            onChange={(e) => {
              setRole(e.target.value as Role);
            }}
            className={SELECT}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {t(`team.role.${r}`)}
              </option>
            ))}
          </select>
          <p id="invite-role-hint" className="text-sm text-ink-muted">
            {t(`team.roleHint.${role}`)}
          </p>
        </div>
        <Button type="submit" variant="secondary" disabled={busy || !name.trim() || !email.trim()}>
          {t('team.invite')}
        </Button>
      </form>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      <PeopleListImport send={sendList} note={t('list.teamNote')} />
      {myRole === 'owner' && team && !helper && (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <h3 className="font-semibold">{t('helper.title')}</h3>
          <p className="text-sm text-ink-muted">{t('helper.hint', { days: HELPER_DAYS })}</p>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const next = await setupHelpApi.inviteHelper();
                const until = next.find((m) => m.helperUntil)?.helperUntil;
                if (until)
                  setStatus({
                    tone: 'info',
                    text: t('helper.sent', { date: formatDate(language, until) }),
                  });
                return next;
              })
            }
          >
            {t('helper.invite')}
          </Button>
        </div>
      )}
      {forms.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <h3 className="font-semibold">{t('setupHelp.formsTitle')}</h3>
          <SetupFormList forms={forms} />
        </div>
      )}
    </section>
  );
}
