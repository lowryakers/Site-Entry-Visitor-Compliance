// Owners and admins: the site's visitor types and agreements at a glance.
import type { LocationInfo, Role, SiteContent, UploadMode } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useState, type SyntheticEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { ApiError } from '../../api.ts';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { ChoiceGroup, Notice, TextField } from '../../ui/ui.tsx';
import { Card, PageTitle, SaveStatus } from '../parts.tsx';
import { trackSave, useSave } from '../pending-saves.ts';
import { useScrollRestore } from '../../ui/useScrollRestore.ts';
import { BrandingSection } from './BrandingSection.tsx';
import { ContractorEmailsSection } from './ContractorEmailsSection.tsx';
import { EmailsSection } from './EmailsSection.tsx';
import { FieldLabelsSection } from './FieldLabelsSection.tsx';
import { HostsSection } from './HostsSection.tsx';
import { PackUpdateCard } from './PackUpdatePage.tsx';
import { IntegrationsSection } from './IntegrationsSection.tsx';
import { LocationsSection } from './LocationsSection.tsx';
import { PaperSheetsSection } from './PaperSheetsSection.tsx';
import { PreviousRecordsSection } from './PreviousRecordsSection.tsx';
import { SectionMenu } from './SectionMenu.tsx';
import { TeamSection } from './TeamSection.tsx';
import { SchedulingSection } from './SchedulingSection.tsx';
import { SafetyVideoSection } from './SafetyVideoSection.tsx';
import { ReferSection } from './ReferSection.tsx';

export function useSiteContent() {
  const [content, setContent] = useState<SiteContent | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    staffApi.content().then(setContent, () => {
      setFailed(true);
    });
  }, []);
  return { content, setContent, failed };
}

// The same look as Card, for sections that bring their own <section> and heading.
const CARD =
  'flex scroll-mt-6 flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6';

export const failureReason = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export function SetupPage({
  organizationName,
  myRole,
  scheduling = false,
  paperForms = false,
  aiReading = false,
  webhooks = false,
  chatAlerts = false,
  uploads = 'inline',
  locations = null,
}: {
  organizationName: string;
  myRole: Role;
  /** The names of this person's locations when they have some of them (decision 0106). */
  locations?: string[] | null;
  /** How files are sent: straight to the bucket, or inside the request (decision 0058). */
  uploads?: UploadMode;
  scheduling?: boolean;
  /** "Start from your current form" is offered (on with ANTHROPIC_API_KEY, decision 0083). */
  paperForms?: boolean;
  /** Reading paper sheets' names with AI is on (decisions 0108, 0110). */
  aiReading?: boolean;
  /** The server can send sign-ins to a webhook (decision 0077). */
  webhooks?: boolean;
  /** The server can post host alerts to Slack, Teams or Google Chat (decision 0113). */
  chatAlerts?: boolean;
}) {
  const { t, language } = useStaffI18n();
  const [, navigate] = useLocation();
  const { content, setContent, failed } = useSiteContent();
  // The cards below the content load on their own; the page is its full
  // height only when all are in.
  const [lookIn, setLookIn] = useState(false);
  const [teamIn, setTeamIn] = useState(false);
  const [locationsIn, setLocationsIn] = useState(false);
  // The site's locations, as Locations loads them: Team's choices (decision 0106).
  const [siteLocations, setSiteLocations] = useState<LocationInfo[]>([]);
  const locationsLoaded = useCallback(() => {
    setLocationsIn(true);
  }, []);
  const [schedulingIn, setSchedulingIn] = useState(false);
  // Emails are the owner's alone (decision 0085): nobody else loads them.
  const isOwner = myRole === 'owner';
  const [emailsIn, setEmailsIn] = useState(false);
  const emailsLoaded = useCallback(() => {
    setEmailsIn(true);
  }, []);
  // Certificate reminders to contractors (decision 0099): owners and admins.
  const canEmailContractors = myRole === 'owner' || myRole === 'admin';
  const [contractorIn, setContractorIn] = useState(false);
  const contractorLoaded = useCallback(() => {
    setContractorIn(true);
  }, []);
  const lookLoaded = useCallback(() => {
    setLookIn(true);
  }, []);
  const teamLoaded = useCallback(() => {
    setTeamIn(true);
  }, []);
  const schedulingLoaded = useCallback(() => {
    setSchedulingIn(true);
  }, []);
  const [packIn, setPackIn] = useState(false);
  const packLoaded = useCallback(() => {
    setPackIn(true);
  }, []);
  // Integrations: the webhook, and chat alerts for those with every location (decisions 0077, 0113).
  const showChat = chatAlerts && !locations;
  const integrations = webhooks || showChat;
  const [webhooksIn, setWebhooksIn] = useState(false);
  const webhooksLoaded = useCallback(() => {
    setWebhooksIn(true);
  }, []);
  // The video, paper sheets and previous records cards are always shown, so
  // the page waits for them too.
  const [videoIn, setVideoIn] = useState(false);
  const videoLoaded = useCallback(() => {
    setVideoIn(true);
  }, []);
  const [paperIn, setPaperIn] = useState(false);
  const paperLoaded = useCallback(() => {
    setPaperIn(true);
  }, []);
  const [previousIn, setPreviousIn] = useState(false);
  const previousLoaded = useCallback(() => {
    setPreviousIn(true);
  }, []);
  // Refer a plant (decision 0098): Setup is owners' and admins' already.
  const [referIn, setReferIn] = useState(false);
  const referLoaded = useCallback(() => {
    setReferIn(true);
  }, []);
  const allIn =
    lookIn &&
    teamIn &&
    locationsIn &&
    packIn &&
    videoIn &&
    paperIn &&
    previousIn &&
    referIn &&
    (!scheduling || schedulingIn) &&
    (!integrations || webhooksIn) &&
    (!isOwner || emailsIn) &&
    (!canEmailContractors || contractorIn);
  useScrollRestore(content !== null && allIn);
  const [newType, setNewType] = useState('');
  const [error, setError] = useState<string | null>(null);

  const addType = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!newType.trim()) return;
    try {
      const next = await trackSave(() =>
        staffApi.createVisitorType({ name: { en: newType.trim() } }),
      );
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

  // In the order a new site works through them. One card each; on a desktop
  // a list of them stays beside the page, marking the one being read.
  const sections = [
    { id: 'look', label: t('setup.nav.look') },
    { id: 'refer', label: t('refer.title') },
    { id: 'types', label: t('setup.types') },
    { id: 'agreements', label: t('setup.agreements') },
    { id: 'video', label: t('setup.nav.video') },
    { id: 'team', label: t('team.title') },
    { id: 'locations', label: t('locations.title') },
    { id: 'hosts', label: t('setup.nav.hosts') },
    ...(canEmailContractors ? [{ id: 'emails', label: t('setup.nav.emails') }] : []),
    // Only where appointment scheduling is available (decision 0047).
    ...(scheduling ? [{ id: 'scheduling', label: t('scheduling.title') }] : []),
    { id: 'records', label: t('setup.nav.records') },
    { id: 'paper', label: t('setup.nav.paper') },
    { id: 'previous', label: t('setup.nav.previous') },
    // Only where the server has the webhook's or chat alerts' key (decisions 0077, 0113).
    ...(integrations ? [{ id: 'integrations', label: t('setup.nav.integrations') }] : []),
    { id: 'procedure', label: t('setup.nav.procedure') },
  ];

  return (
    <>
      <PageTitle title={t('setup.title')} />
      {/* Setup is the whole site's: someone with some of the locations sees it,
          and the server refuses their changes (decision 0106). */}
      {locations && <Notice>{t('setup.someLocations', { names: locations.join(', ') })}</Notice>}
      {error && <Notice tone="warning">{error}</Notice>}
      {/* A newer version of the site's pack (decision 0078): above the sections, while one waits. */}
      <PackUpdateCard onLoaded={packLoaded} />
      <div className="flex flex-col gap-4 sm:gap-6 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        <SectionMenu sections={sections} label={t('setup.sections')} ready={allIn} />
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <Card id="look" labelledBy="look-title">
            <h2 id="look-title" className="text-xl">
              {t('setup.look')}
            </h2>
            <BrandingSection organizationName={organizationName} onLoaded={lookLoaded} />
          </Card>

          {/* Give a month, get a month (decision 0098). */}
          <section id="refer" aria-labelledby="refer-title" className={CARD}>
            <ReferSection onLoaded={referLoaded} />
          </section>

          <Card id="types" labelledBy="types-title">
            <h2 id="types-title" className="text-xl">
              {t('setup.types')}
            </h2>
            <p className="text-ink-muted">{t('setup.typesHint')}</p>
            <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
              {content.visitorTypes.map((vt) => (
                <li key={vt.id}>
                  <Link
                    href={`/setup/types/${vt.id}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface active:bg-line"
                  >
                    <span>
                      <span className="font-semibold">{localize(vt.name, language)}</span>
                      {!vt.active && (
                        <span className="text-sm text-ink-muted"> · {t('setup.inactive')}</span>
                      )}
                      <span className="block text-sm text-ink-muted">
                        {/* "1 question · 2 agreements": singular and plural in both languages. */}
                        {t(
                          vt.questions.length === 1
                            ? 'setup.countQuestion'
                            : 'setup.countQuestions',
                          {
                            n: vt.questions.length,
                          },
                        )}{' '}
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
                className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 font-semibold hover:bg-surface active:bg-line"
              >
                {t('setup.addType')}
              </button>
            </form>
            {paperForms && (
              <div className="flex flex-col gap-1 border-t border-line pt-3">
                <Link
                  href="/setup/from-form"
                  className="flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4"
                >
                  {t('paperForm.open')}
                </Link>
                <p className="text-sm text-ink-muted">{t('paperForm.openHint')}</p>
              </div>
            )}
            <DocumentSettings content={content} onSaved={setContent} />
            <FieldLabelsSection content={content} onSaved={setContent} />
          </Card>

          <Card id="agreements" labelledBy="agreements-title">
            <h2 id="agreements-title" className="text-xl">
              {t('setup.agreements')}
            </h2>
            <p className="text-ink-muted">{t('setup.agreementsHint')}</p>
            <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
              {content.agreements.map((a) => (
                <li key={a.id}>
                  <Link
                    href={`/setup/agreements/${a.id}`}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface active:bg-line"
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
            <Link
              href="/setup/agreements/new"
              className="flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4"
            >
              {t('setup.addAgreement')}
            </Link>
          </Card>

          {/* The site's safety video (decision 0089). */}
          <section id="video" aria-labelledby="video-title" className={CARD}>
            <SafetyVideoSection onLoaded={videoLoaded} />
          </section>

          <div id="team" className={CARD}>
            <TeamSection
              myRole={myRole}
              allLocations={!locations}
              siteLocations={siteLocations}
              onLoaded={teamLoaded}
            />
          </div>

          {/* Adding a location after sign-up (decision 0095). */}
          <div id="locations" className={CARD}>
            <LocationsSection
              myRole={myRole}
              onLoaded={locationsLoaded}
              onList={setSiteLocations}
            />
          </div>

          <div id="hosts" className={CARD}>
            <HostsSection content={content} onSaved={setContent} />
          </div>

          {canEmailContractors && (
            <div id="emails" className={CARD}>
              {isOwner ? (
                <EmailsSection onLoaded={emailsLoaded} />
              ) : (
                <h2 className="text-xl">{t('emails.title')}</h2>
              )}
              <div className={isOwner ? 'border-t border-line pt-4' : undefined}>
                <ContractorEmailsSection onLoaded={contractorLoaded} />
              </div>
            </div>
          )}

          {scheduling && (
            <div id="scheduling" className={CARD}>
              <SchedulingSection onLoaded={schedulingLoaded} />
            </div>
          )}
          <div id="records" className={CARD}>
            <RetentionSettings content={content} onSaved={setContent} />
          </div>

          {/* Paper sheets added after a paper day (decision 0087); optional. */}
          <div id="paper" className={CARD}>
            <PaperSheetsSection uploads={uploads} aiReading={aiReading} onLoaded={paperLoaded} />
          </div>

          {/* Records from the site's previous system (decision 0060); optional. */}
          <div id="previous" className={CARD}>
            <PreviousRecordsSection onLoaded={previousLoaded} />
          </div>

          {/* Host alerts in chat (decision 0113) and a signed webhook for sign-ins
              and sign-outs (decision 0077); both optional. */}
          {integrations && (
            <div id="integrations" className={CARD}>
              <IntegrationsSection
                webhooks={webhooks}
                chatAlerts={showChat}
                onLoaded={webhooksLoaded}
              />
            </div>
          )}
          {/* Optional text for the plant's own SOPs (decision 0031); nothing depends on it. */}
          <Card id="procedure" labelledBy="procedure-title">
            <h2 id="procedure-title" className="text-xl">
              {t('setup.nav.procedure')}
            </h2>
            <p className="text-ink-muted">{t('setup.procedureHint')}</p>
            <Link
              href="/setup/procedure"
              className="flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4"
            >
              {t('setup.procedureOpen')}
            </Link>
          </Card>
          {/* The page's end: the section menu marks the last section once this is in view. */}
          <div aria-hidden="true" />
        </div>
      </div>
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
  const [failure, setFailure] = useState<string | null>(null);
  const saving = useSave();
  if (!content.visitorTypes.some((v) => v.documents.length > 0)) return null;
  const choose = async (value: string) => {
    if (value !== 'warn' && value !== 'block') return;
    setFailure(null);
    try {
      onSaved(
        await saving.run(() =>
          staffApi.updateSettings({ ...content.settings, expiredDocuments: value }),
        ),
      );
    } catch (err) {
      setFailure(t('setup.saveFailed', { reason: failureReason(err) }));
    }
  };
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-4">
      <ChoiceGroup
        legend={t('settings.title')}
        value={content.settings.expiredDocuments}
        onChange={(v) => void choose(v)}
        options={[
          { value: 'warn', label: t('settings.warn') },
          { value: 'block', label: t('settings.block') },
        ]}
      />
      <SaveStatus save={saving.state} saved="settings" />
      {failure && <Notice tone="warning">{failure}</Notice>}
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
  const [failure, setFailure] = useState<string | null>(null);
  const saving = useSave();
  const choose = async (years: number) => {
    setFailure(null);
    try {
      onSaved(
        await saving.run(() =>
          staffApi.updateSettings({ ...content.settings, retentionYears: years }),
        ),
      );
    } catch (err) {
      setFailure(t('setup.saveFailed', { reason: failureReason(err) }));
    }
  };
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xl">
        <label htmlFor="retention">{t('retention.title')}</label>
      </h2>
      <p className="text-ink-muted">{t('retention.hint')}</p>
      <select
        id="retention"
        value={content.settings.retentionYears}
        onChange={(e) => void choose(Number(e.target.value))}
        className="min-h-(--spacing-touch) w-full max-w-xs rounded-(--radius-control) border border-field bg-paper px-3 text-base"
      >
        {[1, 2, 3, 4, 5, 6, 7].map((y) => (
          <option key={y} value={y}>
            {t(y === 1 ? 'retention.year' : 'retention.years', { n: y })}
            {y === 2 ? ` ${t('retention.default')}` : ''}
          </option>
        ))}
      </select>
      <SaveStatus save={saving.state} saved="settings" />
      {failure && <Notice tone="warning">{failure}</Notice>}
    </section>
  );
}
