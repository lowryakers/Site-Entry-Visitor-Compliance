// Owners and admins: the site's visitor types and agreements at a glance.
import type { Role, SiteContent } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useState, type SyntheticEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { api, ApiError } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { ChoiceGroup, Notice, TextField } from '../../ui/ui.tsx';
import { BrandingSection } from './BrandingSection.tsx';
import { HostsSection } from './HostsSection.tsx';
import { TeamSection } from './TeamSection.tsx';

export function useSiteContent() {
  const [content, setContent] = useState<SiteContent | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api.content().then(setContent, () => {
      setFailed(true);
    });
  }, []);
  return { content, setContent, failed };
}

export const failureReason = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export function SetupPage({
  organizationName,
  myRole,
}: {
  organizationName: string;
  myRole: Role;
}) {
  const { t, language } = useStaffI18n();
  const [, navigate] = useLocation();
  const { content, setContent, failed } = useSiteContent();
  const [newType, setNewType] = useState('');
  const [error, setError] = useState<string | null>(null);

  const addType = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!newType.trim()) return;
    try {
      const next = await api.createVisitorType({ name: { en: newType.trim() } });
      setContent(next);
      setNewType('');
      const created = next.visitorTypes.at(-1);
      if (created) navigate(`/setup/types/${created.id}`);
    } catch (err) {
      setError(t('setup.saveFailed', { reason: failureReason(err) }));
    }
  };

  if (failed) return <Notice tone="warning">{t('entry.loadFailed')}</Notice>;
  if (!content) return <p>{t('common.loading')}</p>;

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">{t('setup.title')}</h1>
      {error && <Notice tone="warning">{error}</Notice>}
      <BrandingSection organizationName={organizationName} />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t('setup.types')}</h2>
        <p className="text-ink-muted">{t('setup.typesHint')}</p>
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
          {content.visitorTypes.map((vt) => (
            <li key={vt.id}>
              <Link
                href={`/setup/types/${vt.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface"
              >
                <span>
                  <span className="font-semibold">{localize(vt.name, language)}</span>
                  {!vt.active && (
                    <span className="text-sm text-ink-muted"> · {t('setup.inactive')}</span>
                  )}
                  <span className="block text-sm text-ink-muted">
                    {/* "1 question · 2 agreements": singular and plural in both languages. */}
                    {t(vt.questions.length === 1 ? 'setup.countQuestion' : 'setup.countQuestions', {
                      n: vt.questions.length,
                    })}{' '}
                    ·{' '}
                    {t(
                      vt.agreementIds.length === 1
                        ? 'setup.countAgreement'
                        : 'setup.countAgreements',
                      { n: vt.agreementIds.length },
                    )}
                  </span>
                </span>
                <span className="text-sm font-medium text-accent">{t('setup.edit')}</span>
              </Link>
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => void addType(e)} className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <TextField
              label={t('setup.newTypeName')}
              value={newType}
              onChange={setNewType}
              maxLength={80}
            />
          </div>
          <button
            type="submit"
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 font-semibold hover:bg-surface"
          >
            {t('setup.addType')}
          </button>
        </form>
      </section>

      <TeamSection myRole={myRole} />

      <HostsSection content={content} onSaved={setContent} />

      <DocumentSettings content={content} onSaved={setContent} />

      <RetentionSettings content={content} onSaved={setContent} />

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t('setup.agreements')}</h2>
        <p className="text-ink-muted">{t('setup.agreementsHint')}</p>
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
          {content.agreements.map((a) => (
            <li key={a.id}>
              <Link
                href={`/setup/agreements/${a.id}`}
                className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface"
              >
                <span>
                  <span className="font-semibold">{localize(a.title, language)}</span>
                  {a.retired && (
                    <span className="text-sm text-ink-muted"> · {t('setup.retired')}</span>
                  )}
                  <span className="block text-sm text-ink-muted">
                    {t('setup.revisionCount', { n: a.revision, count: a.signatureCount })}
                  </span>
                </span>
                <span className="text-sm font-medium text-accent">{t('setup.edit')}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link href="/setup/agreements/new" className="self-start font-semibold text-accent">
          {t('setup.addAgreement')}
        </Link>
      </section>
    </>
  );
}

/** Shown once any visitor type asks for a document: what an expired or missing one does. */
function DocumentSettings({
  content,
  onSaved,
}: {
  content: SiteContent;
  onSaved: (content: SiteContent) => void;
}) {
  const { t } = useStaffI18n();
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  if (!content.visitorTypes.some((v) => v.documents.length > 0)) return null;
  const choose = async (value: string) => {
    if (value !== 'warn' && value !== 'block') return;
    setStatus(null);
    try {
      onSaved(await api.updateSettings({ ...content.settings, expiredDocuments: value }));
      setStatus({ tone: 'info', text: t('settings.saved') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    }
  };
  return (
    <section className="flex flex-col gap-3">
      <ChoiceGroup
        legend={t('settings.title')}
        value={content.settings.expiredDocuments}
        onChange={(v) => void choose(v)}
        options={[
          { value: 'warn', label: t('settings.warn') },
          { value: 'block', label: t('settings.block') },
        ]}
      />
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
    </section>
  );
}

/** How long this site keeps visit records and signed agreements (decision 0021). */
function RetentionSettings({
  content,
  onSaved,
}: {
  content: SiteContent;
  onSaved: (content: SiteContent) => void;
}) {
  const { t } = useStaffI18n();
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const choose = async (years: number) => {
    setStatus(null);
    try {
      onSaved(await api.updateSettings({ ...content.settings, retentionYears: years }));
      setStatus({ tone: 'info', text: t('settings.saved') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    }
  };
  return (
    <section className="flex flex-col gap-2">
      <label htmlFor="retention" className="text-lg font-semibold">
        {t('retention.title')}
      </label>
      <p className="text-ink-muted">{t('retention.hint')}</p>
      <select
        id="retention"
        value={content.settings.retentionYears}
        onChange={(e) => void choose(Number(e.target.value))}
        className="min-h-(--spacing-touch) w-full max-w-xs rounded-(--radius-control) border border-line bg-paper px-3 text-base"
      >
        {[1, 2, 3, 4, 5, 6, 7].map((y) => (
          <option key={y} value={y}>
            {t(y === 1 ? 'retention.year' : 'retention.years', { n: y })}
            {y === 2 ? ` ${t('retention.default')}` : ''}
          </option>
        ))}
      </select>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
    </section>
  );
}
