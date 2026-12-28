// Inputs for text a site writes in English, and optionally in Spanish.
import type { LocalizedText } from '@app/shared';
import { useId } from 'react';
import { useFollowsTyping } from '../../ui/ui.tsx';
import { useStaffI18n } from '../../i18n/staff.tsx';

const inputClass =
  'rounded-(--radius-control) border border-field bg-paper px-3 text-base outline-none focus:border-accent focus:ring-2 focus:ring-accent/30';

/** Empty Spanish is "no Spanish", never an empty string. */
export const cleanText = (v: LocalizedText): LocalizedText =>
  v.es?.trim() ? { en: v.en.trim(), es: v.es.trim() } : { en: v.en.trim() };

export function LocalizedFields({
  legend,
  value,
  onChange,
  multiline = false,
  maxLength,
  count,
}: {
  legend: string;
  value: LocalizedText;
  onChange: (v: LocalizedText) => void;
  multiline?: boolean;
  maxLength: number;
  /** Shows "n/max" under each field, worded by the caller. */
  count?: (n: number) => string;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const followEn = useFollowsTyping((en) => {
    onChange({ ...value, en });
  });
  const followEs = useFollowsTyping((es) => {
    onChange({ ...value, es });
  });
  const field = (lang: 'en' | 'es') => {
    const common = {
      ref: lang === 'en' ? followEn : followEs,
      id: `${id}-${lang}`,
      lang,
      value: (lang === 'en' ? value.en : value.es) ?? '',
      maxLength,
      onChange: (e: { target: { value: string } }) => {
        onChange({ ...value, [lang]: e.target.value });
      },
    };
    return multiline ? (
      <textarea {...common} rows={8} className={`${inputClass} py-2 leading-relaxed`} />
    ) : (
      <input {...common} className={`${inputClass} min-h-(--spacing-touch)`} />
    );
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="pb-1 text-base font-medium">{legend}</legend>
      <label htmlFor={`${id}-en`} className="text-sm text-ink-muted">
        {t('setup.english')}
      </label>
      {field('en')}
      {count && <p className="text-right text-sm text-ink-muted">{count(value.en.length)}</p>}
      <label htmlFor={`${id}-es`} className="text-sm text-ink-muted">
        {t('setup.spanish')}
      </label>
      {field('es')}
      {count && (
        <p className="text-right text-sm text-ink-muted">{count((value.es ?? '').length)}</p>
      )}
    </fieldset>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex min-h-(--spacing-touch) items-center gap-3 text-base">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          onChange(e.target.checked);
        }}
        className="size-5 shrink-0 accent-(--color-accent)"
      />
      {label}
    </label>
  );
}

export function SmallButton({
  children,
  onClick,
  disabled,
  label,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className="min-h-(--spacing-touch) min-w-(--spacing-touch) rounded-(--radius-control) border border-line px-3 text-sm font-medium hover:bg-surface active:bg-line disabled:opacity-40"
    >
      {children}
    </button>
  );
}
