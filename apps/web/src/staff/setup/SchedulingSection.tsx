// Setup's scheduling section (decision 0047): switch booking on, the hours,
// doors, lengths, notice and approval, then the booking link to share and print.
import type { ScheduleSettings, ScheduleSettingsUpdate, WeekHours } from '@app/shared';
import { useEffect, useId, useState, type SyntheticEvent } from 'react';
import { Link } from 'wouter';
import { schedulingApi } from '../../scheduling-api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice, TextField } from '../../ui/ui.tsx';
import { SaveStatus } from '../parts.tsx';
import { useSave } from '../pending-saves.ts';

const LENGTHS = [0, 15, 30, 45, 60, 90, 120, 180, 240];
const NOTICE_HOURS = [0, 1, 2, 4, 8, 24, 48];
const KINDS = ['delivery', 'pickup', 'visit'] as const;

const field =
  'min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-3 text-base';

/** onLoaded: called once the settings have arrived (or failed), so the page knows its height. */
export function SchedulingSection({ onLoaded }: { onLoaded?: () => void } = {}) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [settings, setSettings] = useState<ScheduleSettings | null>(null);
  const [form, setForm] = useState<ScheduleSettingsUpdate | null>(null);
  const saving = useSave();
  // "Copied" shares the save's status line, until the next save.
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [confirmLink, setConfirmLink] = useState(false);

  const take = (s: ScheduleSettings) => {
    setSettings(s);
    setForm({
      enabled: s.enabled,
      doors: s.doors,
      hours: s.hours,
      minutes: s.minutes,
      minNoticeMinutes: s.minNoticeMinutes,
      requireApproval: s.requireApproval,
      address: s.address ?? '',
      instructions: s.instructions,
    });
  };
  useEffect(() => {
    schedulingApi
      .scheduleSettings()
      .then(take, () => {
        setFailed(true);
      })
      .finally(() => onLoaded?.());
  }, [onLoaded]);

  if (!settings || !form) return <p>{failed ? t('scheduling.failed') : t('common.loading')}</p>;
  const weekday = (i: number) =>
    new Intl.DateTimeFormat(language, { weekday: 'long', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2023, 0, 1 + i)),
    );
  const setHours = (i: number, value: WeekHours[number]) => {
    const hours = [...form.hours];
    hours[i] = value;
    setForm({ ...form, hours });
  };

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    setFailed(false);
    setCopied(false);
    try {
      take(await saving.run(() => schedulingApi.saveScheduleSettings(form)));
    } catch {
      setFailed(true);
    }
  };
  const instructionsEn = form.instructions?.en ?? '';
  const instructionsEs = form.instructions?.es ?? '';
  const setInstructions = (en: string, es: string) => {
    setForm({ ...form, instructions: en.trim() ? { en, ...(es.trim() ? { es } : {}) } : null });
  };

  return (
    <form onSubmit={(e) => void save(e)} noValidate className="flex flex-col gap-4">
      <h2 id="scheduling-title" className="text-xl">
        {t('scheduling.title')}
      </h2>
      <p className="text-ink-muted">{t('scheduling.intro')}</p>
      <label className="flex min-h-(--spacing-touch) items-center gap-3 text-base font-medium">
        <input
          type="checkbox"
          checked={form.enabled}
          onChange={(e) => {
            setForm({ ...form, enabled: e.target.checked });
          }}
          className="size-5 accent-(--color-accent)"
        />
        {t('scheduling.enabled')}
      </label>

      <fieldset className="flex flex-col gap-3">
        <legend className="pb-2 font-medium">{t('scheduling.hours')}</legend>
        {form.hours.map((h, i) => (
          <div key={i} className="flex flex-wrap items-center gap-3">
            <span className="w-28 font-medium">{weekday(i)}</span>
            <label className="flex min-h-(--spacing-touch) items-center gap-2">
              <input
                type="checkbox"
                checked={h === null}
                onChange={(e) => {
                  setHours(i, e.target.checked ? null : { open: '08:00', close: '16:00' });
                }}
                className="size-5 accent-(--color-accent)"
              />
              {t('scheduling.closed')}
            </label>
            {h && (
              <>
                <input
                  type="time"
                  aria-label={t('scheduling.dayOpens', { day: weekday(i) })}
                  value={h.open}
                  onChange={(e) => {
                    setHours(i, { ...h, open: e.target.value });
                  }}
                  className={field}
                />
                <input
                  type="time"
                  aria-label={t('scheduling.dayCloses', { day: weekday(i) })}
                  value={h.close}
                  onChange={(e) => {
                    setHours(i, { ...h, close: e.target.value });
                  }}
                  className={field}
                />
              </>
            )}
          </div>
        ))}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-doors`} className="text-sm font-medium">
          {t('scheduling.doors')}
        </label>
        <select
          id={`${id}-doors`}
          value={form.doors}
          onChange={(e) => {
            setForm({ ...form, doors: Number(e.target.value) });
          }}
          className={field}
        >
          {Array.from({ length: 20 }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
      </div>

      {KINDS.map((k) => (
        <div key={k} className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-${k}`} className="text-sm font-medium">
            {t('scheduling.length', { kind: t(`schedule.kind.${k}`) })}
          </label>
          <select
            id={`${id}-${k}`}
            value={form.minutes[k]}
            onChange={(e) => {
              setForm({ ...form, minutes: { ...form.minutes, [k]: Number(e.target.value) } });
            }}
            className={field}
          >
            {LENGTHS.map((n) => (
              <option key={n} value={n}>
                {n === 0 ? t('scheduling.dontOffer') : t('scheduling.minutes', { n })}
              </option>
            ))}
          </select>
        </div>
      ))}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-notice`} className="text-sm font-medium">
          {t('scheduling.notice')}
        </label>
        <select
          id={`${id}-notice`}
          value={form.minNoticeMinutes / 60}
          onChange={(e) => {
            setForm({ ...form, minNoticeMinutes: Number(e.target.value) * 60 });
          }}
          className={field}
        >
          {NOTICE_HOURS.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? t('scheduling.noticeNone') : t('scheduling.hoursN', { n })}
            </option>
          ))}
        </select>
      </div>

      <label className="flex min-h-(--spacing-touch) items-center gap-3 text-base">
        <input
          type="checkbox"
          checked={form.requireApproval}
          onChange={(e) => {
            setForm({ ...form, requireApproval: e.target.checked });
          }}
          className="size-5 accent-(--color-accent)"
        />
        {t('scheduling.approval')}
      </label>

      <TextField
        label={t('scheduling.address')}
        optional
        value={form.address ?? ''}
        onChange={(v) => {
          setForm({ ...form, address: v });
        }}
        maxLength={300}
      />
      <TextField
        label={t('scheduling.instructions')}
        optional
        value={instructionsEn}
        onChange={(v) => {
          setInstructions(v, instructionsEs);
        }}
        maxLength={500}
      />
      <TextField
        label={t('scheduling.instructionsEs')}
        optional
        value={instructionsEs}
        onChange={(v) => {
          setInstructions(instructionsEn, v);
        }}
        maxLength={500}
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-auto sm:min-w-56">
          <Button type="submit" disabled={saving.state.saving}>
            {t('scheduling.save')}
          </Button>
        </div>
        <SaveStatus save={saving.state} otherwise={copied ? t('scheduling.copied') : ''} />
      </div>
      {failed && <Notice tone="warning">{t('scheduling.failed')}</Notice>}

      <div className="flex flex-col gap-2 border-t border-line pt-4">
        <p className="text-sm font-medium">{t('scheduling.link')}</p>
        <code className="rounded-(--radius-control) bg-surface p-3 text-sm [overflow-wrap:anywhere]">
          {settings.bookingUrl}
        </code>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(settings.bookingUrl).then(() => {
                saving.reset();
                setCopied(true);
              });
            }}
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-4 font-semibold hover:bg-surface"
          >
            {t('scheduling.copy')}
          </button>
          <Link
            href="/schedule/poster"
            className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border border-field bg-paper px-4 font-semibold hover:bg-surface"
          >
            {t('scheduling.print')}
          </Link>
          <button
            type="button"
            onClick={() => {
              setConfirmLink(true);
            }}
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-4 font-semibold hover:bg-surface"
          >
            {t('scheduling.newLink')}
          </button>
        </div>
        {confirmLink && (
          <div role="alertdialog" aria-labelledby={`${id}-newlink`} className="flex flex-col gap-2">
            <p id={`${id}-newlink`}>{t('scheduling.newLinkConfirm')}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmLink(false);
                  void schedulingApi.newBookingLink().then(take);
                }}
                className="min-h-(--spacing-touch) rounded-(--radius-control) bg-danger px-4 font-semibold text-white"
              >
                {t('scheduling.newLinkYes')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmLink(false);
                }}
                className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-4 font-semibold"
              >
                {t('common.back')}
              </button>
            </div>
          </div>
        )}
      </div>
    </form>
  );
}
