// Setup, as staff/setup/SetupPage.tsx lays it out: the section menu beside the
// cards on a large screen, every card below it on a phone. Each card is a
// sample with the real card's labels. Switches, the welcome line's counter and
// the record period change this page only; anything that would save, upload,
// invite or send says it is a sample. The menu never reads or writes the
// address: the demo's tab lives there (#setup).
import type { EntryConfig, EntryVisitorType, Question } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDemoI18n } from '../../i18n/demo.tsx';
import { TextField } from '../../ui/ui.tsx';
import type { StaffGo } from './StaffSample.tsx';
import {
  CARD,
  FIELD,
  LINKISH,
  OUTLINE,
  PageTitle,
  SampleSwitch,
  useSampleNote,
  type T,
} from './parts.tsx';

const SECTIONS = [
  ['look', 'demoStaff.setup.nav.look'],
  ['refer', 'demoStaff.refer.title'],
  ['types', 'demoStaff.setup.types'],
  ['agreements', 'demoStaff.setup.agreements'],
  ['video', 'demoStaff.setup.nav.video'],
  ['team', 'demoStaff.team.title'],
  ['locations', 'demoStaff.locations.title'],
  ['hosts', 'demoStaff.setup.nav.hosts'],
  ['emails', 'demoStaff.setup.nav.emails'],
  ['scheduling', 'demoStaff.scheduling.title'],
  ['records', 'demoStaff.setup.nav.records'],
  ['paper', 'demoStaff.setup.nav.paper'],
  ['previous', 'demoStaff.setup.nav.previous'],
  ['integrations', 'demoStaff.setup.nav.integrations'],
  ['procedure', 'demoStaff.setup.nav.procedure'],
] as const;
type SectionId = (typeof SECTIONS)[number][0];
const sectionId = (id: SectionId) => `demo-setup-${id}`;

/** Where the "current" line sits, as the real menu's: 30% down the screen. */
const LINE = 0.3;
/** Longest a click's scroll may hold the marker still. */
const HOLD_MS = 1200;

export function Setup({ config, go }: { config: EntryConfig; go: StaffGo }) {
  const { t } = useDemoI18n();
  const note = t('demoStaff.x.note');
  return (
    <>
      <PageTitle title={t('demoStaff.setup.title')} />
      <div className="flex flex-col gap-4 sm:gap-6 lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:items-start lg:gap-8">
        <SectionMenu />
        <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
          <SiteLook config={config} note={note} />
          <Refer note={note} />
          <VisitorTypes config={config} note={note} />
          <Agreements config={config} note={note} />
          <SimpleCard
            id="video"
            title={t('demoStaff.setup.nav.video')}
            hint={t('demoStaff.video.setup.intro', { mb: 200 })}
            body={t('demoStaff.video.setup.none')}
            action={t('demoStaff.video.setup.choose')}
            note={note}
          />
          <Team note={note} />
          <Locations config={config} go={go} note={note} />
          <Hosts config={config} note={note} />
          <Emails note={note} />
          <Scheduling note={note} />
          <Records note={note} />
          <SimpleCard
            id="paper"
            title={t('demoStaff.paper.title')}
            hint={t('demoStaff.paper.hint')}
            body={t('demoStaff.paper.empty')}
            action={t('demoStaff.paper.print')}
            note={note}
          />
          <SimpleCard
            id="previous"
            title={t('demoStaff.previous.title')}
            hint={t('demoStaff.previous.hint')}
            body={t('demoStaff.previous.empty')}
            action={t('demoStaff.previous.choose')}
            note={note}
          />
          <Integrations note={note} />
          <SimpleCard
            id="procedure"
            title={t('demoStaff.setup.nav.procedure')}
            hint={t('demoStaff.setup.procedureHint')}
            action={t('demoStaff.setup.procedureOpen')}
            note={note}
          />
        </div>
      </div>
    </>
  );
}

/**
 * The real menu's look (setup/SectionMenu.tsx), on large screens only. A click
 * scrolls to the card, focuses its heading and marks it current; scrolling
 * moves the mark by the real menu's 30% line. Never the address.
 */
function SectionMenu() {
  const { t } = useDemoI18n();
  const [current, setCurrent] = useState<SectionId>('look');
  const menu = useRef<HTMLElement>(null);
  const holding = useRef(false);

  useEffect(() => {
    const look = () => {
      // Hidden (a phone, or another tab): nothing to mark.
      if (holding.current || !menu.current?.offsetParent) return;
      const root = document.scrollingElement ?? document.documentElement;
      const atEnd = root.scrollHeight - (window.innerHeight + window.scrollY) <= 2;
      let next: SectionId = SECTIONS[0][0];
      for (const [id] of SECTIONS) {
        const top = document.getElementById(sectionId(id))?.getBoundingClientRect().top;
        if (top !== undefined && top <= window.innerHeight * LINE) next = id;
      }
      setCurrent(atEnd ? 'procedure' : next);
    };
    window.addEventListener('scroll', look, { passive: true });
    return () => {
      window.removeEventListener('scroll', look);
    };
  }, []);

  const goTo = (id: SectionId) => {
    const target = document.getElementById(sectionId(id));
    if (!target) return;
    setCurrent(id);
    holding.current = true;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      holding.current = false;
      window.removeEventListener('scrollend', release);
    };
    window.addEventListener('scrollend', release);
    window.setTimeout(release, HOLD_MS);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'start' });
    const heading = target.querySelector<HTMLElement>('h2');
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  };

  return (
    <nav
      ref={menu}
      aria-label={t('demoStaff.setup.sections')}
      className="hidden lg:sticky lg:top-24 lg:block"
    >
      <ul className="flex flex-col gap-1">
        {SECTIONS.map(([id, label]) => (
          <li key={id}>
            <button
              type="button"
              aria-current={current === id ? 'location' : undefined}
              onClick={() => {
                goTo(id);
              }}
              className="flex min-h-(--spacing-touch) w-full items-center rounded-(--radius-control) px-3 text-left text-sm font-medium text-ink-muted hover:bg-accent/10 hover:text-ink aria-[current=location]:bg-accent aria-[current=location]:font-semibold aria-[current=location]:text-accent-ink"
            >
              {t(label)}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A card with the real card's id-less look and its heading naming it. */
function Card({ id, title, children }: { id: SectionId; title: string; children: ReactNode }) {
  return (
    <section id={sectionId(id)} aria-labelledby={`${sectionId(id)}-title`} className={CARD}>
      <h2 id={`${sectionId(id)}-title`} className="text-xl [overflow-wrap:anywhere]">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A card with a hint, a line of what is there, and one action that would save or upload. */
function SimpleCard({
  id,
  title,
  hint,
  body,
  action,
  note,
}: {
  id: SectionId;
  title: string;
  hint: string;
  body?: string;
  action: string;
  note: string;
}) {
  const said = useSampleNote();
  return (
    <Card id={id} title={title}>
      <p className="text-ink-muted">{hint}</p>
      {body && <p>{body}</p>}
      <button
        type="button"
        onClick={() => {
          said.show(note);
        }}
        className={`${OUTLINE} self-start text-left`}
      >
        {action}
      </button>
      {said.line}
    </Card>
  );
}

/** A welcome line or fallback sentence, with the real counter under it. */
function Counted({
  label,
  value,
  onChange,
  max,
  count,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  max: number;
  count: (n: number) => string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <TextField
        label={label}
        value={value}
        onChange={onChange}
        maxLength={max}
        autoComplete="off"
      />
      <p className="text-right text-sm text-ink-muted tabular-nums" aria-live="polite">
        {count(value.length)}
      </p>
    </div>
  );
}

function SiteLook({ config, note }: { config: EntryConfig; note: string }) {
  const { t } = useDemoI18n();
  const said = useSampleNote();
  const [hex, setHex] = useState('#036E7E');
  const [welcomeEn, setWelcomeEn] = useState('');
  const [welcomeEs, setWelcomeEs] = useState('');
  const [sentenceEn, setSentenceEn] = useState('');
  const [phone, setPhone] = useState('');
  const [link, setLink] = useState(config.site.entrisaLink);
  const hexValid = /^#[0-9a-f]{6}$/i.test(hex.trim());
  const say = () => {
    said.show(note);
  };
  return (
    <Card id="look" title={t('demoStaff.setup.look')}>
      <h3 className="text-base font-semibold">{t('demoStaff.branding.title')}</h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.branding.hint')}</p>
      <p>{t('demoStaff.branding.none')}</p>
      <button type="button" onClick={say} className={`${OUTLINE} self-start`}>
        {t('demoStaff.branding.choose')}
      </button>

      <h3 className="border-t border-line pt-4 text-base font-semibold">
        {t('demoStaff.branding.color.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.branding.color.hint')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <span
          aria-hidden
          className="size-12 shrink-0 rounded-(--radius-control) border border-field"
          style={{ backgroundColor: hexValid ? hex.trim() : 'transparent' }}
        />
        <div className="min-w-0 flex-1 basis-40">
          <TextField
            label={t('demoStaff.branding.color.hex')}
            value={hex}
            onChange={setHex}
            maxLength={7}
            autoComplete="off"
            spellCheck={false}
            error={hexValid ? undefined : t('demoStaff.branding.color.invalid')}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={say} className={OUTLINE}>
          {t('demoStaff.branding.color.choose')}
        </button>
        <button type="button" onClick={say} className={OUTLINE}>
          {t('demoStaff.branding.color.save')}
        </button>
      </div>

      <h3 className="border-t border-line pt-4 text-base font-semibold">
        {t('demoStaff.branding.welcome.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.branding.welcome.hint')}</p>
      <p className="text-sm text-ink-muted">{t('demoStaff.branding.welcome.legal')}</p>
      <Counted
        label={t('demoStaff.setup.english')}
        value={welcomeEn}
        onChange={setWelcomeEn}
        max={140}
        count={(n) => t('demoStaff.branding.welcome.count', { n })}
      />
      <Counted
        label={t('demoStaff.setup.spanish')}
        value={welcomeEs}
        onChange={setWelcomeEs}
        max={140}
        count={(n) => t('demoStaff.branding.welcome.count', { n })}
      />
      <button type="button" onClick={say} className={`${OUTLINE} self-start`}>
        {t('demoStaff.branding.welcome.save')}
      </button>

      <div className="border-t border-line pt-3">
        <SampleSwitch
          id="demo-setup-link"
          label={t('demoStaff.branding.link.label')}
          hint={t('demoStaff.branding.link.hint')}
          checked={link}
          onChange={setLink}
        />
      </div>

      <h3 className="border-t border-line pt-4 text-base font-semibold">
        {t('demoStaff.branding.fallback.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.branding.fallback.hint')}</p>
      <Counted
        label={t('demoStaff.branding.fallback.sentence')}
        value={sentenceEn}
        onChange={setSentenceEn}
        max={200}
        count={(n) => t('demoStaff.branding.fallback.count', { n })}
      />
      <TextField
        label={t('demoStaff.branding.fallback.phone')}
        hint={t('demoStaff.branding.fallback.phoneHint')}
        type="tel"
        value={phone}
        onChange={setPhone}
        autoComplete="off"
        maxLength={30}
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={say} className={OUTLINE}>
          {t('demoStaff.branding.fallback.save')}
        </button>
        <button type="button" onClick={say} className={OUTLINE}>
          {t('demoStaff.branding.fallback.print')}
        </button>
      </div>
      {said.line}
    </Card>
  );
}

function Refer({ note }: { note: string }) {
  const { t } = useDemoI18n();
  const said = useSampleNote();
  return (
    <Card id="refer" title={t('demoStaff.refer.title')}>
      <button
        type="button"
        onClick={() => {
          said.show(note);
        }}
        className={`${OUTLINE} self-start`}
      >
        {t('demoStaff.refer.link')}
      </button>
      {said.line}
      <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {(
          [
            ['demoStaff.refer.counts.referred', '0'],
            ['demoStaff.refer.counts.paying', '0'],
            ['demoStaff.refer.counts.months', t('demoStaff.refer.monthsOf', { n: 0, cap: 6 })],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="rounded-(--radius-control) border border-line p-3">
            <dt className="text-sm text-ink-muted">{t(label)}</dt>
            <dd className="text-xl font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <h3 className="text-base font-semibold">{t('demoStaff.refer.sitesTitle')}</h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.refer.none')}</p>
    </Card>
  );
}

const questionKind = (t: T, q: Question) =>
  t(
    q.type === 'yes_no'
      ? 'demoTab.setup.yesNo'
      : q.type === 'choice'
        ? 'demoTab.setup.choice'
        : 'demoTab.setup.text',
  );

/** The demo's own agreements, each once, in the order the types use them. */
const agreementsOf = (config: EntryConfig) => {
  const seen = new Map<string, EntryVisitorType['agreements'][number]>();
  for (const vt of config.visitorTypes) for (const a of vt.agreements) seen.set(a.key, a);
  return [...seen.values()];
};

function VisitorTypes({ config, note }: { config: EntryConfig; note: string }) {
  const { t, language } = useDemoI18n();
  const [open, setOpen] = useState<string | null>(null);
  const [newType, setNewType] = useState('');
  const said = useSampleNote();
  return (
    <Card id="types" title={t('demoStaff.setup.types')}>
      <p className="text-ink-muted">{t('demoStaff.setup.typesHint')}</p>
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        {config.visitorTypes.map((vt) => {
          const name = localize(vt.name, language);
          const shown = open === vt.key;
          return (
            <li key={vt.key} className="flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <span className="font-semibold">{name}</span>
                  <span className="block text-sm text-ink-muted">
                    {t(
                      vt.questions.length === 1
                        ? 'demoStaff.setup.countQuestion'
                        : 'demoStaff.setup.countQuestions',
                      { n: vt.questions.length },
                    )}{' '}
                    ·{' '}
                    {t(
                      vt.agreements.length === 1
                        ? 'demoStaff.setup.countAgreement'
                        : 'demoStaff.setup.countAgreements',
                      { n: vt.agreements.length },
                    )}
                  </span>
                </span>
                <button
                  type="button"
                  aria-expanded={shown}
                  aria-controls={`demo-type-${vt.key}`}
                  onClick={() => {
                    setOpen(shown ? null : vt.key);
                  }}
                  className={OUTLINE}
                >
                  {t(shown ? 'demoStaff.x.close' : 'demoStaff.setup.edit')}
                  <span className="sr-only"> {name}</span>
                </button>
              </div>
              {shown && (
                <div
                  id={`demo-type-${vt.key}`}
                  className="flex flex-col gap-3 border-t border-line bg-surface px-4 py-3"
                >
                  <p className="text-sm text-ink-muted">{t('demoStaff.x.readOnly')}</p>
                  <h3 className="font-semibold">{t('demoTab.setup.questions')}</h3>
                  {vt.questions.length === 0 ? (
                    <p className="text-ink-muted">{t('demoTab.setup.noQuestions')}</p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line bg-paper">
                      {vt.questions.map((q) => (
                        <li key={q.key} className="px-4 py-3">
                          <p className="[overflow-wrap:anywhere]">{localize(q.label, language)}</p>
                          <p className="text-sm text-ink-muted">
                            {questionKind(t, q)}
                            {q.type === 'yes_no' &&
                              q.allowedAnswer &&
                              ` · ${t('demoTab.setup.stops')}`}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                  <h3 className="font-semibold">{t('demoTab.setup.agreements')}</h3>
                  <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line bg-paper">
                    {vt.agreements.map((a) => (
                      <li
                        key={a.key}
                        className="flex flex-wrap justify-between gap-x-3 px-4 py-3 [overflow-wrap:anywhere]"
                      >
                        <span className="min-w-0 font-medium">{localize(a.title, language)}</span>
                        <span className="text-sm text-ink-muted">
                          {t(a.requireSignature ? 'demoTab.setup.signed' : 'demoTab.setup.read')}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          said.show(note);
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="min-w-0 flex-1 basis-48">
          <TextField
            label={t('demoStaff.setup.newTypeName')}
            value={newType}
            onChange={setNewType}
            maxLength={80}
            autoComplete="off"
          />
        </div>
        <button type="submit" className={`${OUTLINE} text-base`}>
          {t('demoStaff.setup.addType')}
        </button>
      </form>
      {said.line}
    </Card>
  );
}

/** Made-up signature counts, steady for each agreement. */
const SIGNED = [128, 64, 37, 21, 9];

function Agreements({ config, note }: { config: EntryConfig; note: string }) {
  const { t, language } = useDemoI18n();
  const said = useSampleNote();
  return (
    <Card id="agreements" title={t('demoStaff.setup.agreements')}>
      <p className="text-ink-muted">{t('demoStaff.setup.agreementsHint')}</p>
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        {agreementsOf(config).map((a, i) => {
          const title = localize(a.title, language);
          return (
            <li key={a.key}>
              <details className="group">
                <summary className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-surface">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-semibold">{title}</span>
                    <span className="block text-sm text-ink-muted">
                      {t('demoStaff.setup.revisionCount', {
                        n: 1,
                        count: SIGNED[i % SIGNED.length] ?? 0,
                      })}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-medium text-accent">
                    {t('demoStaff.setup.edit')}
                  </span>
                </summary>
                <p className="px-4 pb-4 text-sm whitespace-pre-line [overflow-wrap:anywhere]">
                  {localize(a.body, language)}
                </p>
              </details>
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() => {
          said.show(note);
        }}
        className={LINKISH}
      >
        {t('demoStaff.setup.addAgreement')}
      </button>
      {said.line}
    </Card>
  );
}

function Team({ note }: { note: string }) {
  const { t } = useDemoI18n();
  const said = useSampleNote();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('staff');
  const team = [
    { name: 'Jordan Lee', email: 'jordan.lee@example.invalid', role: 'owner', you: true },
    { name: 'Avery Brooks', email: 'avery.brooks@example.invalid', role: 'staff', you: false },
  ] as const;
  return (
    <Card id="team" title={t('demoStaff.team.title')}>
      <p className="text-ink-muted">{t('demoStaff.team.hint')}</p>
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        {team.map((p) => (
          <li key={p.email} className="flex flex-col gap-0.5 px-4 py-3 [overflow-wrap:anywhere]">
            <span className="font-semibold">
              {p.name}
              {p.you && (
                <span className="font-normal text-ink-muted"> ({t('demoStaff.team.you')})</span>
              )}
            </span>
            <span className="text-sm break-all text-ink-muted">{p.email}</span>
            <span className="text-sm">{t(`demoStaff.team.role.${p.role}`)}</span>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          said.show(note);
        }}
        className="flex flex-col gap-3"
      >
        <TextField
          label={t('demoStaff.team.name')}
          value={name}
          onChange={setName}
          autoComplete="off"
        />
        <TextField
          label={t('demoStaff.team.email')}
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="off"
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="demo-team-role" className="text-sm font-medium">
            {t('demoStaff.team.newRole')}
          </label>
          <select
            id="demo-team-role"
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
            }}
            className={`${FIELD} max-w-xs`}
          >
            {(['admin', 'staff'] as const).map((r) => (
              <option key={r} value={r}>
                {t(`demoStaff.team.role.${r}`)}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={`${OUTLINE} self-start text-base`}>
          {t('demoStaff.team.invite')}
        </button>
      </form>
      {said.line}
    </Card>
  );
}

function Locations({ config, go, note }: { config: EntryConfig; go: StaffGo; note: string }) {
  const { t, language } = useDemoI18n();
  const said = useSampleNote();
  const [added] = useState(() =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(
      new Date(Date.now() - 40 * 86_400_000),
    ),
  );
  return (
    <Card id="locations" title={t('demoStaff.locations.title')}>
      <p className="text-ink-muted">{t('demoStaff.locations.hint')}</p>
      <p className="text-sm text-ink-muted">{t('demoStaff.locations.countOne', { n: 1 })}</p>
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className="font-semibold">{config.site.locationName}</span>
            <span className="block text-sm text-ink-muted">
              {t('demoStaff.locations.added', { date: added })}
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              go('qr');
            }}
            className={OUTLINE}
          >
            {t('demoStaff.locations.poster')}
          </button>
        </li>
      </ul>
      <button
        type="button"
        onClick={() => {
          said.show(note);
        }}
        className={`${OUTLINE} self-start`}
      >
        {t('demoStaff.locations.add')}
      </button>
      {said.line}
    </Card>
  );
}

function Hosts({ config, note }: { config: EntryConfig; note: string }) {
  const { t } = useDemoI18n();
  const said = useSampleNote();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  return (
    <Card id="hosts" title={t('demoStaff.hosts.title')}>
      <p className="text-ink-muted">{t('demoStaff.hosts.hint')}</p>
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        {config.site.hosts.map((h) => (
          <li
            key={h.id}
            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 [overflow-wrap:anywhere]"
          >
            <span className="min-w-0">
              <span className="font-semibold">{h.name}</span>
              <span className="block text-sm break-all text-ink-muted">host@example.invalid</span>
            </span>
            <button
              type="button"
              onClick={() => {
                said.show(note);
              }}
              className={OUTLINE}
            >
              {t('demoStaff.hosts.remove', { name: h.name })}
            </button>
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          said.show(note);
        }}
        className="flex flex-col gap-3"
      >
        <TextField
          label={t('demoStaff.hosts.name')}
          value={name}
          onChange={setName}
          autoComplete="off"
        />
        <TextField
          label={t('demoStaff.hosts.email')}
          type="email"
          value={email}
          onChange={setEmail}
          autoComplete="off"
        />
        <button type="submit" className={`${OUTLINE} self-start text-base`}>
          {t('demoStaff.hosts.add')}
        </button>
      </form>
      {said.line}
    </Card>
  );
}

function Emails({ note }: { note: string }) {
  const { t } = useDemoI18n();
  const said = useSampleNote();
  const [weekly, setWeekly] = useState(true);
  const [contractor, setContractor] = useState(true);
  const [to, setTo] = useState('');
  return (
    <Card id="emails" title={t('demoStaff.emails.title')}>
      <SampleSwitch
        id="demo-setup-weekly"
        label={t('demoStaff.emails.weekly')}
        hint={t('demoStaff.emails.weeklyHint')}
        checked={weekly}
        onChange={setWeekly}
      />
      <h3 className="border-t border-line pt-4 text-base font-semibold">
        {t('demoStaff.emails.daily')}
      </h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.emails.dailyHint')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          said.show(note);
        }}
        className="flex flex-col gap-3"
      >
        <TextField
          label={t('demoStaff.emails.dailyTo')}
          type="email"
          value={to}
          onChange={setTo}
          autoComplete="off"
        />
        <button type="submit" className={`${OUTLINE} self-start text-base`}>
          {t('demoStaff.emails.dailyStart')}
        </button>
      </form>
      {said.line}
      <div className="border-t border-line pt-3">
        <SampleSwitch
          id="demo-setup-contractor"
          label={t('demoStaff.emails.contractor')}
          hint={t('demoStaff.emails.contractorHint')}
          checked={contractor}
          onChange={setContractor}
        />
      </div>
    </Card>
  );
}

/** Monday to Sunday, open 7:00 to 15:30 on weekdays. */
const HOURS: readonly (readonly [string, string] | null)[] = [
  ['07:00', '15:30'],
  ['07:00', '15:30'],
  ['07:00', '15:30'],
  ['07:00', '15:30'],
  ['07:00', '15:30'],
  null,
  null,
];

function Scheduling({ note }: { note: string }) {
  const { t, language } = useDemoI18n();
  const said = useSampleNote();
  const [on, setOn] = useState(true);
  // A Monday, to name the days in this language.
  const day = (i: number) =>
    new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2026, 0, 5 + i)),
    );
  return (
    <Card id="scheduling" title={t('demoStaff.scheduling.title')}>
      <p className="text-ink-muted">{t('demoStaff.scheduling.intro')}</p>
      <SampleSwitch
        id="demo-setup-bookings"
        label={t('demoStaff.scheduling.enabled')}
        checked={on}
        onChange={setOn}
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="pb-2 text-base font-semibold">{t('demoStaff.scheduling.hours')}</legend>
        <p className="text-sm text-ink-muted">{t('demoStaff.x.readOnly')}</p>
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
          {HOURS.map((h, i) => (
            <li key={day(i)} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2">
              <span className="w-28 font-medium capitalize">{day(i)}</span>
              {h ? (
                <span className="flex flex-wrap gap-2">
                  <input
                    type="time"
                    readOnly
                    value={h[0]}
                    aria-label={t('demoStaff.scheduling.dayOpens', { day: day(i) })}
                    className={`${FIELD} w-32`}
                  />
                  <input
                    type="time"
                    readOnly
                    value={h[1]}
                    aria-label={t('demoStaff.scheduling.dayCloses', { day: day(i) })}
                    className={`${FIELD} w-32`}
                  />
                </span>
              ) : (
                <span className="text-ink-muted">{t('demoStaff.scheduling.closed')}</span>
              )}
            </li>
          ))}
        </ul>
      </fieldset>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          type="button"
          onClick={() => {
            said.show(note);
          }}
          className={`${OUTLINE} text-base`}
        >
          {t('demoStaff.scheduling.save')}
        </button>
        <p className="text-sm text-ink-muted">{t('demoStaff.setup.noChanges')}</p>
      </div>
      {said.line}
    </Card>
  );
}

function Records({ note }: { note: string }) {
  const { t } = useDemoI18n();
  const [years, setYears] = useState(2);
  const [changed, setChanged] = useState(false);
  return (
    <section
      id={sectionId('records')}
      aria-labelledby={`${sectionId('records')}-title`}
      className={CARD}
    >
      <h2 id={`${sectionId('records')}-title`} className="text-xl">
        <label htmlFor="demo-retention">{t('demoStaff.retention.title')}</label>
      </h2>
      <p className="text-ink-muted">{t('demoStaff.retention.hint')}</p>
      <select
        id="demo-retention"
        value={years}
        onChange={(e) => {
          setYears(Number(e.target.value));
          setChanged(true);
        }}
        className={`${FIELD} max-w-xs`}
      >
        {[1, 2, 3, 4, 5, 6, 7].map((y) => (
          <option key={y} value={y}>
            {t(y === 1 ? 'demoStaff.retention.year' : 'demoStaff.retention.years', { n: y })}
            {y === 2 ? ` ${t('demoStaff.retention.default')}` : ''}
          </option>
        ))}
      </select>
      <p role="status" className="text-sm text-ink-muted">
        {changed ? note : ''}
      </p>
    </section>
  );
}

function Integrations({ note }: { note: string }) {
  const { t } = useDemoI18n();
  const said = useSampleNote();
  const [address, setAddress] = useState('');
  return (
    <Card id="integrations" title={t('demoStaff.integrations.title')}>
      <h3 className="text-base font-semibold">{t('demoStaff.chat.title')}</h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.chat.hint')}</p>
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        {(['slack', 'teams', 'google_chat'] as const).map((s) => (
          <li key={s} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <span className="min-w-0">
              <span className="font-semibold">{t(`demoStaff.chat.service.${s}`)}</span>
              <span className="block text-sm text-ink-muted">
                {t('demoStaff.chat.notConnected')}
              </span>
            </span>
            <button
              type="button"
              aria-label={`${t('demoStaff.chat.connect')}: ${t(`demoStaff.chat.service.${s}`)}`}
              onClick={() => {
                said.show(note);
              }}
              className={OUTLINE}
            >
              {t('demoStaff.chat.connect')}
            </button>
          </li>
        ))}
      </ul>
      <h3 className="border-t border-line pt-4 text-base font-semibold">
        {t('demoStaff.integrations.webhookTitle')}
      </h3>
      <p className="text-sm text-ink-muted">{t('demoStaff.integrations.hint')}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          said.show(note);
        }}
        className="flex flex-col gap-3"
      >
        <TextField
          label={t('demoStaff.integrations.address')}
          value={address}
          onChange={setAddress}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className={`${OUTLINE} self-start text-base`}>
          {t('demoStaff.integrations.save')}
        </button>
      </form>
      {said.line}
    </Card>
  );
}
