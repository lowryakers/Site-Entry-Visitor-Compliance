// Who can sign in to the site's own screens (decision 0022). Owners and admins
// invite by email; only an owner can make or change an owner; nobody changes
// or removes themselves.
import type { Role, TeamMember } from '@app/shared';
import { hasWebAddress } from '@app/shared/rules';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { api } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { failureReason } from './SetupPage.tsx';

const SELECT =
  'min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-3 text-base';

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
          {/* The options are the role names; what the chosen one may do is said
              below it. WebKit (iPhone) sizes a select to its longest option, and
              with the hints inside, the Spanish ones made Setup wider than the
              screen. */}
          <select
            id="invite-role"
            value={role}
            onChange={(e) => {
              setRole(e.target.value as Role);
            }}
            aria-describedby="invite-role-hint"
            className={`${SELECT} w-full`}
          >
            {roles.map((r) => (
              <option key={r} value={r}>
                {t(`team.role.${r}`)}
              </option>
            ))}
          </select>
          <p id="invite-role-hint" className="text-sm text-ink-muted">
            {t(`team.role.${role}`)} · {t(`team.roleHint.${role}`)}
          </p>
        </div>
        <Button type="submit" variant="secondary" disabled={busy || !name.trim() || !email.trim()}>
          {t('team.invite')}
        </Button>
      </form>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
    </section>
  );
}
