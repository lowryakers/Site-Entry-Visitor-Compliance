// Invite a visitor before they arrive (decision 0088): their name, email,
// visitor type and day, and the list of who is invited, with where each
// stands. Any staff member can invite, as a host would. The day is today and
// a site with one visitor type has it chosen: name, email, Send.
import type { InviteList, InviteSummary, Language } from '@app/shared';
import { localize } from '@app/shared/locale';
import { looksLikeEmail } from '@app/shared/rules';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { Link } from 'wouter';
import { ApiError } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { inviteApi } from '../invite-api.ts';
import { Button, ChoiceGroup, Notice, TextField } from '../ui/ui.tsx';
import { Badge, Card, PageTitle } from './parts.tsx';
import { BTN_ROW, ROW, SECTION_TITLE } from './screen-parts.tsx';
import { trackSave } from './pending-saves.ts';

const showDay = (language: string, day: string) =>
  new Intl.DateTimeFormat(language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));

export function InvitesPage() {
  const { t, language } = useStaffI18n();
  const [list, setList] = useState<InviteList | null>(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', visitorTypeId: '', visitOn: '' });
  const [emailLanguage, setEmailLanguage] = useState<Language>(language);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);

  const load = () =>
    inviteApi.list().then(
      (l) => {
        setList(l);
        setForm((f) => ({
          ...f,
          visitOn: f.visitOn || l.today,
          visitorTypeId:
            f.visitorTypeId || (l.visitorTypes.length === 1 ? (l.visitorTypes[0]?.id ?? '') : ''),
        }));
      },
      () => {
        setFailed(true);
      },
    );
  useEffect(() => {
    void load();
  }, []);

  if (failed) return <Notice tone="warning">{t('invites.failed')}</Notice>;
  if (!list) return <PageTitle title={t('invites.title')} />;

  const errors = {
    name: form.name.trim() ? undefined : t('invites.nameRequired'),
    email: looksLikeEmail(form.email.trim()) ? undefined : t('details.emailInvalid'),
    visitorTypeId: form.visitorTypeId ? undefined : t('common.required'),
    visitOn: form.visitOn >= list.today ? undefined : t('invites.dayInvalid'),
  };

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (Object.values(errors).some(Boolean)) {
      setShowErrors(true);
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      // Counted while on its way: leaving mid-send asks first (decision 0086).
      const sent = await trackSave(() =>
        inviteApi.create({
          name: form.name,
          email: form.email,
          visitorTypeId: form.visitorTypeId,
          visitOn: form.visitOn,
          language: emailLanguage,
        }),
      );
      setNotice({ tone: 'info', text: t('invites.sent', { email: sent.email }) });
      setForm((f) => ({ ...f, name: '', email: '' }));
      setShowErrors(false);
      await load();
    } catch (err) {
      setNotice({
        tone: 'warning',
        text: err instanceof ApiError && err.status === 400 ? err.message : t('invites.failed'),
      });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (invite: InviteSummary) => {
    await trackSave(() => inviteApi.cancel(invite.id)).catch(() => undefined);
    await load();
  };

  return (
    <>
      <PageTitle title={t('invites.title')} />
      <Card labelledBy="invite-form-title">
        <h2 id="invite-form-title" className="sr-only">
          {t('invites.title')}
        </h2>
        <p className="text-ink-muted">{t('invites.intro')}</p>
        {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <TextField
            label={t('invites.name')}
            value={form.name}
            onChange={(name) => {
              setForm({ ...form, name });
            }}
            autoComplete="off"
            maxLength={161}
            error={showErrors ? errors.name : undefined}
          />
          <TextField
            label={t('invites.email')}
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
          {list.visitorTypes.length > 1 && (
            <ChoiceGroup
              legend={t('invites.type')}
              options={list.visitorTypes.map((v) => ({
                value: v.id,
                label: localize(v.name, language),
              }))}
              value={form.visitorTypeId}
              onChange={(visitorTypeId) => {
                setForm({ ...form, visitorTypeId });
              }}
              error={showErrors ? errors.visitorTypeId : undefined}
            />
          )}
          <TextField
            label={t('invites.day')}
            hint={t('invites.dayHint')}
            type="date"
            value={form.visitOn}
            onChange={(visitOn) => {
              setForm({ ...form, visitOn });
            }}
            error={showErrors ? errors.visitOn : undefined}
          />
          <ChoiceGroup
            legend={t('invites.language')}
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
          <div className="sm:max-w-sm">
            <Button type="submit" disabled={busy}>
              {t(busy ? 'invites.sending' : 'invites.send')}
            </Button>
          </div>
        </form>
      </Card>
      <Card labelledBy="invite-list-title">
        <h2 id="invite-list-title" className={SECTION_TITLE}>
          {t('invites.listTitle')}
        </h2>
        {list.invites.length === 0 ? (
          <p className="text-ink-muted">{t('invites.none')}</p>
        ) : (
          <ul className="-mx-5 flex flex-col divide-y divide-line border-t border-line sm:-mx-7">
            {list.invites.map((i) => (
              <li key={i.id} className={ROW} data-testid="invite-row">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-semibold break-words">{i.name}</p>
                  <p className="text-sm break-all text-ink-muted">{i.email}</p>
                  <p className="text-sm">
                    {t('invites.on', {
                      day: showDay(language, i.visitOn),
                      type: localize(i.visitorTypeName, language),
                    })}
                  </p>
                  <p className="pt-1">
                    <Badge tone={i.status === 'sent' || i.status === 'ready' ? 'ok' : 'neutral'}>
                      {t(`invites.status.${i.status}`)}
                    </Badge>
                  </p>
                </div>
                {(i.visitId || i.status === 'sent' || i.status === 'ready') && (
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {i.visitId && (
                      <Link
                        href={`/visits/${i.visitId}`}
                        className="link inline-flex min-h-(--spacing-touch) items-center text-sm"
                      >
                        {t('invites.openVisit')}
                      </Link>
                    )}
                    {(i.status === 'sent' || i.status === 'ready') && (
                      <button
                        type="button"
                        onClick={() => void cancel(i)}
                        className={`btn btn-secondary ${BTN_ROW}`}
                      >
                        {t('invites.cancel', { name: i.name })}
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
