// The site's own color and welcome line for its visitor check-in, with a live
// preview. The checks are the shared module's, the same the API applies.
import type { Branding, LocalizedText } from '@app/shared';
import {
  FALLBACK_MAX,
  formatRatio,
  normalizeBrandColor,
  normalizeFallback,
  normalizeFallbackPhone,
  normalizeWelcome,
  pickTextColor,
  suggestBrandColor,
  WELCOME_MAX,
  WHITE,
} from '@app/shared/brand-color';
import { useId, useState } from 'react';
import { staffApi } from '../../staff-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { SaveRow, SaveStatus } from '../parts.tsx';
import { useSave } from '../pending-saves.ts';
import { LocalizedFields, SmallButton } from './fields.tsx';
import { failureReason } from './SetupPage.tsx';

type Save = (work: () => Promise<Branding>) => Promise<boolean>;

/** A small mock of the visitor header bar and main button. */
function BarPreview({
  color,
  logoUrl,
  siteName,
}: {
  color: string;
  logoUrl: string | null;
  siteName: string;
}) {
  const { t } = useStaffI18n();
  const { text, ok } = pickTextColor(color);
  // A refused color is shown without words on it: the preview itself never
  // puts unreadable text on the screen.
  const words = (s: string) =>
    ok ? s : <span aria-hidden className="block h-3 w-20 rounded-full bg-current opacity-70" />;
  return (
    <div
      aria-label={t('branding.preview')}
      role="group"
      className="flex flex-col gap-3 overflow-hidden rounded-(--radius-control) border border-line"
    >
      <div
        style={{ backgroundColor: color, color: text }}
        className="flex min-h-14 items-center justify-between gap-3 px-4 py-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          {logoUrl ? (
            <img src={logoUrl} alt="" className="h-8 max-w-24 shrink-0 object-contain" />
          ) : (
            <span aria-hidden className="size-8 shrink-0 rounded bg-line" />
          )}
          <span className="min-w-0 truncate text-sm">{words(siteName)}</span>
        </div>
        <span className="shrink-0 text-sm font-medium">{words(t('language.switchTo'))}</span>
      </div>
      <div className="px-4 pb-4">
        <span
          style={{ backgroundColor: color, color: text }}
          className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) text-base font-semibold"
        >
          {words(t('common.continue'))}
        </span>
      </div>
    </div>
  );
}

function ColorSettings({
  branding,
  siteName,
  save,
  busy,
}: {
  branding: Branding;
  siteName: string;
  save: Save;
  busy: boolean;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const [text, setTextValue] = useState(branding.brandColor ?? '');
  const saved = useSave();
  const setText = (value: string) => {
    setTextValue(value);
    saved.reset();
  };
  const color = normalizeBrandColor(text);
  // Nothing chosen and nothing saved: an empty swatch, not a made-up color.
  const blank = !text.trim();
  // The picker opens on Entrisa's teal; nothing is saved until Save.
  const startAt = () =>
    getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim();
  const choice = color ? pickTextColor(color) : null;
  const suggested = color && choice && !choice.ok ? suggestBrandColor(color) : null;
  const changed = color !== branding.brandColor;
  // Typed but not yet a color: something is pending, not "no changes".
  const pending = changed || (!blank && !color);
  const status = blank
    ? null
    : !color
      ? t('branding.color.invalid')
      : choice?.ok
        ? t('branding.color.pass', {
            ratio: formatRatio(choice.ratio),
            text: t(choice.text === WHITE ? 'branding.color.textWhite' : 'branding.color.textDark'),
          })
        : t('branding.color.fail', { suggested: suggested ?? '' });

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h3 id={`${id}-title`} className="text-base font-semibold">
        {t('branding.color.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('branding.color.hint')}</p>
      <div className="flex items-end gap-3">
        {blank ? (
          <span
            aria-hidden
            className="flex h-(--spacing-touch) w-16 shrink-0 items-center justify-center rounded-(--radius-control) border-2 border-dashed border-line bg-paper text-xs text-ink-muted"
          >
            {t('branding.color.none')}
          </span>
        ) : (
          <input
            type="color"
            aria-label={t('branding.color.picker')}
            value={color ?? startAt()}
            onChange={(e) => {
              setText(e.target.value.toUpperCase());
            }}
            className="h-(--spacing-touch) w-16 shrink-0 cursor-pointer rounded-(--radius-control) border border-field bg-paper p-1"
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-hex`} className="text-sm font-medium">
            {t('branding.color.hex')}
          </label>
          <input
            id={`${id}-hex`}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
            }}
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            placeholder={t('branding.color.notSet')}
            maxLength={9}
            aria-describedby={status ? `${id}-status` : undefined}
            className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 font-mono text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
          />
        </div>
      </div>
      {blank && !branding.brandColor && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-ink-muted">{t('branding.color.unset')}</p>
          <label className="flex min-h-(--spacing-touch) cursor-pointer items-center rounded-(--radius-control) border border-line bg-paper px-4 text-sm font-semibold hover:bg-surface active:bg-line has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink">
            {t('branding.color.choose')}
            <input
              type="color"
              defaultValue={startAt()}
              onChange={(e) => {
                setText(e.target.value.toUpperCase());
              }}
              className="sr-only"
            />
          </label>
        </div>
      )}
      {color && <BarPreview color={color} logoUrl={branding.logoUrl} siteName={siteName} />}
      {status && (
        <p
          id={`${id}-status`}
          role="status"
          className={`text-sm ${choice?.ok ? 'text-ink-muted' : 'font-medium text-danger'}`}
        >
          {status}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {suggested && (
          <SmallButton
            onClick={() => {
              setText(suggested);
            }}
          >
            {t('branding.color.useSuggested', { suggested })}
          </SmallButton>
        )}
        {branding.brandColor && (
          <SmallButton
            disabled={busy}
            onClick={() =>
              void save(() => saved.run(() => staffApi.saveBranding({ brandColor: null }))).then(
                (ok) => {
                  if (ok) setText('');
                },
              )
            }
          >
            {t('branding.color.reset')}
          </SmallButton>
        )}
      </div>
      <SaveRow changed={pending} save={saved.state}>
        <Button
          disabled={busy || !color || !choice?.ok || !changed}
          onClick={() =>
            void save(() => saved.run(() => staffApi.saveBranding({ brandColor: color })))
          }
        >
          {t('branding.color.save')}
        </Button>
      </SaveRow>
    </section>
  );
}

const WELCOME_ERRORS = {
  plain: 'branding.welcome.plain',
  oneLine: 'branding.welcome.oneLine',
  englishFirst: 'branding.welcome.englishFirst',
  tooLong: 'branding.welcome.plain',
} as const;

function WelcomeSettings({
  branding,
  siteName,
  save,
  busy,
}: {
  branding: Branding;
  siteName: string;
  save: Save;
  busy: boolean;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const [value, setWelcome] = useState<LocalizedText>(branding.welcome ?? { en: '' });
  const savedNow = useSave();
  const setValue = (next: LocalizedText) => {
    setWelcome(next);
    savedNow.reset();
  };
  const checked = normalizeWelcome(value);
  const saved = branding.welcome;
  const changed =
    checked.ok &&
    (checked.value?.en !== saved?.en || (checked.value?.es ?? null) !== (saved?.es ?? null));
  const preview = checked.ok ? checked.value : null;

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h3 id={`${id}-title`} className="text-base font-semibold">
        {t('branding.welcome.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('branding.welcome.hint')}</p>
      <p className="text-sm text-ink-muted">{t('branding.welcome.legal')}</p>
      <LocalizedFields
        legend={t('branding.welcome.title')}
        value={value}
        onChange={setValue}
        maxLength={WELCOME_MAX}
        count={(n) => t('branding.welcome.count', { n })}
      />
      {!checked.ok && (
        <p role="status" className="text-sm font-medium text-danger">
          {t(WELCOME_ERRORS[checked.error])}
        </p>
      )}
      {preview && (
        <div
          role="group"
          aria-label={t('branding.preview')}
          className="flex flex-col gap-3 rounded-(--radius-control) border border-line p-4"
        >
          {(['en', 'es'] as const).map((lang) => {
            const line = lang === 'en' ? preview.en : preview.es;
            return (
              line && (
                <div key={lang} lang={lang} className="flex flex-col gap-1">
                  <p className="text-sm text-ink-muted">{siteName}</p>
                  {/* Customer text: a text node, never markup. */}
                  <p className="text-lg text-ink">{line}</p>
                </div>
              )
            );
          })}
        </div>
      )}
      {saved && (
        <div className="flex flex-wrap gap-2">
          <SmallButton
            disabled={busy}
            onClick={() =>
              void save(() => savedNow.run(() => staffApi.saveBranding({ welcome: null }))).then(
                (ok) => {
                  if (ok) setValue({ en: '' });
                },
              )
            }
          >
            {t('branding.welcome.remove')}
          </SmallButton>
        </div>
      )}
      <SaveRow changed={!checked.ok || changed} save={savedNow.state}>
        <Button
          disabled={busy || !checked.ok || !changed}
          onClick={() =>
            void save(() =>
              savedNow.run(() =>
                staffApi.saveBranding({ welcome: checked.ok ? checked.value : null }),
              ),
            )
          }
        >
          {t('branding.welcome.save')}
        </Button>
      </SaveRow>
    </section>
  );
}

const FALLBACK_ERRORS = {
  plain: 'branding.fallback.plain',
  oneLine: 'branding.fallback.oneLine',
  englishFirst: 'branding.fallback.englishFirst',
  tooLong: 'branding.fallback.plain',
} as const;

/**
 * What a visitor is told when the check-in page cannot load or send within 8
 * seconds (decision 0072): the site's sentence in both languages, a number to
 * call, and the paper sheet that sentence points to.
 */
function FallbackSettings({
  branding,
  save,
  busy,
}: {
  branding: Branding;
  save: Save;
  busy: boolean;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const [value, setSentence] = useState<LocalizedText>(branding.fallback ?? { en: '' });
  const [phone, setPhoneValue] = useState(branding.fallbackPhone ?? '');
  const savedNow = useSave();
  const setValue = (next: LocalizedText) => {
    setSentence(next);
    savedNow.reset();
  };
  const setPhone = (next: string) => {
    setPhoneValue(next);
    savedNow.reset();
  };
  const checked = normalizeFallback(value);
  const checkedPhone = normalizeFallbackPhone(phone);
  const saved = branding.fallback;
  const changed =
    (checked.ok &&
      (checked.value?.en !== saved?.en || (checked.value?.es ?? null) !== (saved?.es ?? null))) ||
    (checkedPhone.ok && checkedPhone.value !== branding.fallbackPhone);
  const valid = checked.ok && checkedPhone.ok;

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h3 id={`${id}-title`} className="text-base font-semibold">
        {t('branding.fallback.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('branding.fallback.hint')}</p>
      <LocalizedFields
        legend={t('branding.fallback.sentence')}
        value={value}
        onChange={setValue}
        maxLength={FALLBACK_MAX}
        count={(n) => t('branding.fallback.count', { n })}
      />
      {!checked.ok && (
        <p role="status" className="text-sm font-medium text-danger">
          {t(FALLBACK_ERRORS[checked.error])}
        </p>
      )}
      <TextField
        label={t('branding.fallback.phone')}
        hint={t('branding.fallback.phoneHint')}
        value={phone}
        onChange={setPhone}
        type="tel"
        inputMode="tel"
        autoComplete="off"
        maxLength={40}
        error={checkedPhone.ok ? undefined : t('branding.fallback.phoneInvalid')}
      />
      <SaveRow changed={!valid || changed} save={savedNow.state}>
        <Button
          disabled={busy || !valid || !changed}
          onClick={() =>
            void save(() =>
              savedNow.run(() =>
                staffApi.saveBranding({
                  fallback: checked.ok ? checked.value : null,
                  fallbackPhone: checkedPhone.ok ? checkedPhone.value : null,
                }),
              ),
            )
          }
        >
          {t('branding.fallback.save')}
        </Button>
      </SaveRow>
      <div className="flex flex-col gap-2 pt-2">
        {/* The site's own sheet, opened as a PDF to print (decision 0072). */}
        <a
          href="/api/staff/paper-sheet.pdf"
          target="_blank"
          rel="noopener"
          data-testid="print-paper-sheet"
          className="flex min-h-(--spacing-touch) items-center justify-center self-start rounded-(--radius-control) border border-field bg-paper px-4 text-base font-semibold text-ink hover:bg-surface active:bg-line"
        >
          {t('branding.fallback.print')}
        </a>
        <p className="text-sm text-ink-muted">{t('branding.fallback.printHint')}</p>
      </div>
    </section>
  );
}

/**
 * "Visitor sign-in by Entrisa" under the visitor screens (decision 0055). A
 * switch, so it saves as soon as it is flipped, through the same save as the
 * color and welcome line.
 */
function EntrisaLinkSetting({
  branding,
  save,
  busy,
}: {
  branding: Branding;
  save: Save;
  busy: boolean;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const savedNow = useSave();
  return (
    <section className="flex flex-col gap-2">
      <label className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-between gap-4">
        <span className="text-base font-semibold">{t('branding.link.label')}</span>
        <input
          type="checkbox"
          role="switch"
          checked={branding.showEntrisaLink}
          disabled={busy}
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            const showEntrisaLink = e.target.checked;
            void save(() => savedNow.run(() => staffApi.saveBranding({ showEntrisaLink })));
          }}
          className="relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full bg-field transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-6 before:rounded-full before:bg-paper before:shadow before:transition-transform checked:bg-accent checked:before:translate-x-5 disabled:cursor-wait disabled:opacity-60"
        />
      </label>
      <p id={`${id}-hint`} className="text-sm text-ink-muted">
        {t('branding.link.hint')}
      </p>
      <SaveStatus save={savedNow.state} />
    </section>
  );
}

/**
 * Below the logo in Setup: the site's color, its welcome line, the Entrisa
 * line, and what visitors are told when the page cannot load (decision 0072).
 */
export function SiteLookSection({
  branding,
  onSaved,
  siteName,
}: {
  branding: Branding;
  onSaved: (b: Branding) => void;
  siteName: string;
}) {
  const { t } = useStaffI18n();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  const save: Save = async (work) => {
    setBusy(true);
    setMessage(null);
    try {
      onSaved(await work());
      return true;
    } catch (err) {
      setMessage({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6 border-t border-line pt-4">
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <ColorSettings branding={branding} siteName={siteName} save={save} busy={busy} />
      <WelcomeSettings branding={branding} siteName={siteName} save={save} busy={busy} />
      <EntrisaLinkSetting branding={branding} save={save} busy={busy} />
      <FallbackSettings branding={branding} save={save} busy={busy} />
    </div>
  );
}
