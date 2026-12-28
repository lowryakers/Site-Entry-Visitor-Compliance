// The handful of building blocks every screen is made of. Phone first: one
// column, large type, touch targets at least 48px, nothing that scrolls sideways.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { contrastRatio, pickTextColor, WHITE } from '@app/shared/brand-color';
import { useI18n } from '../i18n/i18n.tsx';

/**
 * A site's own brand color, for its visitor check-in only. Provided by the
 * visitor flow around its screens; everything else (staff, account, the pass
 * page) has none, so nothing outside the check-in can pick it up by accident.
 */
export interface SiteBrand {
  color: string;
  text: string;
  /** The button's edge is under 3:1 against the white page: outline it. */
  outline: boolean;
}
const SiteBrandContext = createContext<SiteBrand | null>(null);

export function siteBrandOf(color: string | null): SiteBrand | null {
  if (!color) return null;
  return {
    color,
    text: pickTextColor(color).text,
    outline: contrastRatio(color, WHITE) < 3,
  };
}

export function SiteBrandProvider({
  brand,
  children,
}: {
  brand: SiteBrand | null;
  children: ReactNode;
}) {
  return <SiteBrandContext.Provider value={brand}>{children}</SiteBrandContext.Provider>;
}

/**
 * "Visitor sign-in by Entrisa" (decision 0055): where it sits, which is also
 * its link's campaign. Provided by the check-in and the pass only when the
 * site shows it (never on a kiosk); everything else has none.
 */
export type EntrisaLinkPlace = 'check-in' | 'visitor-pass';
const EntrisaLinkContext = createContext<EntrisaLinkPlace | null>(null);

export function EntrisaLinkProvider({
  place,
  children,
}: {
  place: EntrisaLinkPlace | null;
  children: ReactNode;
}) {
  return <EntrisaLinkContext.Provider value={place}>{children}</EntrisaLinkContext.Provider>;
}

/**
 * The same for every visitor and site: nothing about either is in the URL. It
 * goes through the app's own counting redirect, which adds one to that place's
 * count for the day and sends the person on to entrisa.com/for-your-site
 * (decision 0097).
 */
export const entrisaLinkUrl = (place: EntrisaLinkPlace) => `/r/site-link/${place}`;

/**
 * A muted line under everything, outside the footer's buttons and 32px below
 * them, so it is never tapped in place of Sign out. Small text, but a full
 * touch target (--spacing-touch: 48px, 56px on a tablet; Apple HIG, decision
 * 0097). Not printed.
 */
function EntrisaLink({ place }: { place: EntrisaLinkPlace }) {
  const { t } = useI18n();
  return (
    <p data-entrisa-link className="mt-8 text-center text-sm print:hidden">
      <a
        href={entrisaLinkUrl(place)}
        target="_blank"
        rel="noopener"
        className="inline-flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center justify-center px-3 text-ink-muted underline underline-offset-2 hover:text-ink"
      >
        {t('entrisaLink.text')}
        <span className="sr-only"> {t('entrisaLink.newTab')}</span>
      </a>
    </p>
  );
}

export function LanguageToggle({ onBar = false }: { onBar?: boolean }) {
  const { t, language, setLanguage } = useI18n();
  return (
    <button
      type="button"
      onClick={() => {
        setLanguage(language === 'en' ? 'es' : 'en');
      }}
      // The label is written in the language it switches to, and marked so.
      lang={language === 'en' ? 'es' : 'en'}
      className={`min-h-(--spacing-touch) shrink-0 rounded-(--radius-control) px-3 text-sm font-medium ${
        // On a brand bar: the bar's own text color, and a hover of it, light or dark.
        onBar ? 'text-current hover:bg-current/15' : 'text-ink-muted hover:bg-surface'
      }`}
    >
      {t('language.switchTo')}
    </button>
  );
}

/**
 * A new screen in place of the last one (each time `key` changes, never on the
 * first render): back to the top at once, never animated, and the new screen's
 * heading focused so a screen reader says where the visitor is now.
 * `always`: to the top on the first render too (a staff preview, decision 0057).
 */
export function useNewScreen(key: unknown, always = false) {
  const first = useRef(true);
  useEffect(() => {
    const initial = first.current;
    first.current = false;
    if (initial && !always) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    if (!initial) document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    // Only when the screen changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export function Screen({
  eyebrow,
  eyebrowHref,
  logo,
  progress,
  welcome,
  title,
  children,
  footer,
}: {
  /** The site's welcome line, on the first visitor screen only. Plain text. */
  welcome?: string | undefined;
  eyebrow?: string | undefined;
  /** Makes the eyebrow a link, e.g. the product name back to the public site. */
  eyebrowHref?: string | undefined;
  /** A quiet "Step n of total" under the site name, on the visitor's way in. */
  progress?: string | undefined;
  /** The site's logo, shown first so a visitor knows whose sign-in this is. */
  logo?: { src: string; alt: string } | undefined;
  title: string;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const brand = useContext(SiteBrandContext);
  const linkPlace = useContext(EntrisaLinkContext);
  const siteName = (onBar: boolean) =>
    eyebrowHref ? (
      <a href={eyebrowHref} className="min-w-0 truncate py-2 font-semibold text-ink">
        {eyebrow}
      </a>
    ) : (
      <p className={`min-w-0 truncate text-sm ${onBar ? 'text-current' : 'text-ink-muted'}`}>
        {eyebrow}
      </p>
    );
  const headerRow = (onBar: boolean) => (
    <>
      <div className="flex min-w-0 items-center gap-3">
        {logo && (
          <img src={logo.src} alt={logo.alt} className="h-10 max-w-32 shrink-0 object-contain" />
        )}
        {siteName(onBar)}
      </div>
      <LanguageToggle onBar={onBar} />
    </>
  );
  const body = (
    <>
      <main className="flex flex-1 flex-col gap-5 pt-4 md:flex-none">
        {/* Customer text: a text node, never markup. */}
        {welcome && <p className="text-lg text-ink">{welcome}</p>}
        {progress && <p className="-mb-3 text-sm text-ink-muted">{progress}</p>}
        {/* Focusable from code only: a new screen moves focus here (useNewScreen). */}
        <h1
          tabIndex={-1}
          className="text-2xl font-semibold tracking-tight text-balance outline-none"
        >
          {title}
        </h1>
        {children}
      </main>
      {footer && <footer className="flex flex-col gap-3 pt-6">{footer}</footer>}
      {linkPlace && <EntrisaLink place={linkPlace} />}
    </>
  );
  // On a tablet or kiosk (768px and wider): a wider column, 18px text and
  // 56px targets, by resizing the tokens for this screen only. Phones unchanged.
  const sizing = 'md:text-lg md:[--spacing-touch:3.5rem] md:[--text-base:1.125rem]';
  const column = 'mx-auto w-full max-w-md px-5 md:max-w-lg';

  if (brand)
    // The site's color: a header bar across the whole width, its contents
    // still on the column. Everything below is the usual white page.
    return (
      <div className={`flex min-h-dvh flex-col ${sizing}`}>
        <header
          style={{ backgroundColor: brand.color, color: brand.text }}
          className="pt-[env(safe-area-inset-top)]"
        >
          <div className={`${column} flex min-h-14 items-center justify-between gap-3 py-2`}>
            {headerRow(true)}
          </div>
        </header>
        <div
          className={`${column} flex flex-1 flex-col pb-[max(1.25rem,env(safe-area-inset-bottom))]`}
        >
          {body}
        </div>
      </div>
    );

  return (
    <div
      className={`mx-auto flex min-h-dvh max-w-md flex-col px-5 md:max-w-lg ${sizing} pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]`}
    >
      <header className="flex items-center justify-between gap-3">{headerRow(false)}</header>
      {body}
    </div>
  );
}

export function Button({
  children,
  onClick,
  type = 'button',
  variant = 'primary',
  disabled,
  busy,
  form,
  testId,
}: {
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  /**
   * Working on something first (a file still being made ready): the button
   * says so in its words and stays tappable, and a tap acts once it is done.
   */
  busy?: boolean;
  form?: string;
  /** A hook for the browser tests. */
  testId?: string;
}) {
  const brand = useContext(SiteBrandContext);
  // In a site's check-in, its main button takes the site's color.
  const branded = variant === 'primary' && brand !== null;
  const brandStyle: CSSProperties | undefined = branded
    ? {
        backgroundColor: brand.color,
        color: brand.text,
        // A pale button's edge would vanish on the white page (WCAG 1.4.11):
        // outline it in its own text color.
        ...(brand.outline ? { border: `1px solid ${brand.text}` } : {}),
      }
    : undefined;
  const styles = {
    primary: branded
      ? 'enabled:hover:brightness-110 enabled:active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]'
      : 'bg-accent text-accent-ink enabled:hover:bg-accent-strong enabled:active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]',
    secondary:
      'border border-field bg-paper text-ink enabled:hover:bg-surface enabled:active:bg-line',
    danger:
      'bg-danger text-white enabled:hover:brightness-110 enabled:active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]',
  }[variant];
  // Waiting for a change, or for a step to finish: flat and plainly inactive,
  // not a faded copy of the live button. A site's own colored button keeps
  // its color, faded, exactly as before.
  const disabledLook = branded
    ? 'disabled:opacity-60'
    : 'disabled:cursor-not-allowed disabled:border-transparent disabled:bg-line disabled:text-ink-muted';
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy || undefined}
      form={form}
      data-testid={testId}
      style={brandStyle}
      // Pressed: darker, and a pixel down unless the visitor asked for less motion.
      className={`min-h-(--spacing-touch) w-full rounded-(--radius-control) px-5 text-base font-semibold motion-safe:enabled:active:translate-y-px ${styles} ${disabledLook}`}
    >
      {children}
    </button>
  );
}

/**
 * Keeps a typed field's state in step with what is in it (decision 0127).
 *
 * A controlled field shows its state, and React writes that state back into
 * the field on every redraw. React updates the state only for a change it
 * counts: one that reached the field through the value setter it watches
 * (autofill can do this) passes unseen. On iPhone (WebKit) the Setup forms
 * lost typed text this way: the field kept its focus and was not mounted
 * again, its text was gone after the page's late loads redrew it, and its
 * main button stayed off.
 *
 * The returned ref listens for the field's own input events, so every change
 * reaches `onValue`, counted by React or not, and the next redraw writes back
 * what is already there. React's own onChange stays: the two calls carry the
 * same value.
 */
export function useFollowsTyping(onValue: (value: string) => void) {
  const latest = useRef(onValue);
  useLayoutEffect(() => {
    latest.current = onValue;
  });
  return useCallback((field: HTMLInputElement | HTMLTextAreaElement | null) => {
    if (!field) return;
    const follow = () => {
      latest.current(field.value);
    };
    field.addEventListener('input', follow);
    return () => {
      field.removeEventListener('input', follow);
    };
  }, []);
}

/** An <input> whose state follows what is in it (useFollowsTyping). */
export function TypedInput({
  onValue,
  ...props
}: Omit<ComponentProps<'input'>, 'onChange' | 'ref'> & { onValue: (value: string) => void }) {
  const follow = useFollowsTyping(onValue);
  return (
    <input
      {...props}
      ref={follow}
      onChange={(e) => {
        onValue(e.target.value);
      }}
    />
  );
}

/** A <textarea> whose state follows what is in it (useFollowsTyping). */
export function TypedTextarea({
  onValue,
  ...props
}: Omit<ComponentProps<'textarea'>, 'onChange' | 'ref'> & { onValue: (value: string) => void }) {
  const follow = useFollowsTyping(onValue);
  return (
    <textarea
      {...props}
      ref={follow}
      onChange={(e) => {
        onValue(e.target.value);
      }}
    />
  );
}

export function TextField({
  label,
  value,
  onChange,
  optional,
  hint,
  error,
  type = 'text',
  autoComplete,
  maxLength,
  inputMode,
  autoCapitalize,
  spellCheck,
  enterKeyHint,
  invalid,
  describedBy,
  name,
  uncontrolled,
}: {
  label: string;
  /** The field's value; with `uncontrolled`, only its first value. */
  value: string;
  onChange: (value: string) => void;
  optional?: boolean;
  hint?: string;
  error?: string | undefined;
  type?: 'text' | 'email' | 'tel' | 'date';
  autoComplete?: string;
  maxLength?: number;
  inputMode?: 'text' | 'email' | 'tel' | 'numeric';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  spellCheck?: boolean;
  enterKeyHint?: 'next' | 'done' | 'go';
  /** Marked invalid with no message of its own: a group's error says why. */
  invalid?: boolean;
  /** Another element that describes this field, such as a group's error. */
  describedBy?: string | undefined;
  /** The field's name in its form, to read it from the form. */
  name?: string;
  /**
   * The input keeps what is in it: a later render never writes into it. For a
   * form read on submit, whose screen redraws while it is being filled in.
   */
  uncontrolled?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const follow = useFollowsTyping(onChange);
  const described =
    [hint && `${id}-hint`, error && `${id}-error`, describedBy].filter(Boolean).join(' ') ||
    undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-ink-muted"> ({t('common.optional')})</span>}
      </label>
      <input
        ref={follow}
        id={id}
        type={type}
        name={name}
        {...(uncontrolled ? { defaultValue: value } : { value })}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        autoComplete={autoComplete}
        maxLength={maxLength}
        inputMode={inputMode}
        autoCapitalize={autoCapitalize}
        spellCheck={spellCheck}
        enterKeyHint={enterKeyHint}
        aria-invalid={error || invalid ? true : undefined}
        aria-describedby={described}
        className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30 aria-invalid:border-danger"
      />
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-ink-muted">
          {hint}
        </p>
      )}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

export function FieldError({ id, message }: { id?: string; message?: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm font-medium text-danger">
      {message}
    </p>
  );
}

export interface ChoiceOption {
  value: string;
  label: string;
}

/** A set of large tappable options, one of which is chosen. */
export function ChoiceGroup({
  legend,
  options,
  value,
  onChange,
  error,
  layout = 'stack',
}: {
  legend: string;
  options: ChoiceOption[];
  value: string | undefined;
  onChange: (value: string) => void;
  error?: string | undefined;
  layout?: 'stack' | 'row';
}) {
  const name = useId();
  return (
    <fieldset className="flex flex-col gap-2" aria-invalid={error ? true : undefined}>
      <legend className="pb-2 text-base font-medium">{legend}</legend>
      <div className={layout === 'row' ? 'grid grid-cols-2 gap-2' : 'flex flex-col gap-2'}>
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-(--spacing-touch) cursor-pointer items-center gap-3 rounded-(--radius-control) border border-field px-4 py-3 text-base active:bg-line has-checked:border-accent has-checked:bg-accent/5 has-checked:font-semibold has-focus-visible:ring-2 has-focus-visible:ring-accent/40"
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => {
                onChange(o.value);
              }}
              className="size-5 accent-(--color-accent)"
            />
            {o.label}
          </label>
        ))}
      </div>
      <FieldError message={error} />
    </fieldset>
  );
}

export function Notice({
  children,
  tone = 'info',
  fill = false,
}: {
  children: ReactNode;
  /** setup: something still to do (a site not live yet), calm amber, not an error. */
  tone?: 'info' | 'warning' | 'setup';
  /** Fill the space it is given, its text centred top to bottom. */
  fill?: boolean;
}) {
  const styles = {
    info: 'border-line bg-surface',
    warning: 'border-danger/40 bg-danger/5',
    setup: 'border-notice-line bg-notice text-ink',
  }[tone];
  return (
    <div
      role={tone === 'warning' ? 'alert' : 'status'}
      className={`rounded-(--radius-control) border p-4 text-base ${styles} ${fill ? 'flex h-full w-full items-center' : ''}`}
    >
      {children}
    </div>
  );
}
