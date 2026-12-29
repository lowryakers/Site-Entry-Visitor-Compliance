// The dock's day (decision 0047): each booking by time, with its door, its
// status and what the carrier sent. Any staff member runs it, like roll call.
import type { ScheduleAction, ScheduleDay, StaffBooking } from '@app/shared';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { schedulingApi } from '../scheduling-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice } from '../ui/ui.tsx';
import { Badge, Card } from './parts.tsx';
import { BTN_DANGER, BTN_ROW, LABEL, PageHeader } from './screen-parts.tsx';

const REFRESH_MS = 30_000;

const shiftDate = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Text and color, never color alone. */
const STATUS_STYLE: Record<StaffBooking['status'], string> = {
  booked: 'border-accent/40 bg-accent/5 text-ink',
  requested: 'border-notice-line bg-notice text-ink',
  arrived: 'border-line bg-mint-100 text-accent-strong',
  no_show: 'border-danger/40 bg-danger/5 text-danger',
  canceled: 'border-line bg-surface text-ink-muted line-through',
};

const actionButton = `btn btn-secondary ${BTN_ROW}`;

export function SchedulePage({ canEdit }: { canEdit: boolean }) {
  const { t, language } = useStaffI18n();
  const [date, setDate] = useState<string | undefined>();
  const [day, setDay] = useState<ScheduleDay | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const load = useCallback(() => {
    schedulingApi.schedule(date).then(
      (d) => {
        setDay(d);
        setFailed(false);
      },
      () => {
        setFailed(true);
      },
    );
  }, [date]);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [load]);

  const act = async (id: string, action: ScheduleAction) => {
    setConfirming(null);
    try {
      await schedulingApi.scheduleAction(id, action);
      load();
    } catch {
      setFailed(true);
    }
  };
  const door = async (id: string, value: string) => {
    try {
      await schedulingApi.setBookingDoor(id, value ? Number(value) : null);
      load();
    } catch {
      setFailed(true);
    }
  };

  if (!day) return <p>{failed ? t('schedule.failed') : t('common.loading')}</p>;
  const time = (iso: string) =>
    new Intl.DateTimeFormat(language, {
      timeZone: day.timezone,
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(iso));
  const heading = new Intl.DateTimeFormat(language, {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(new Date(`${day.date}T12:00:00Z`));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: day.timezone }).format(new Date());

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      <PageHeader
        title={t('schedule.title')}
        actions={
          <nav aria-label={t('schedule.title')} className="flex flex-wrap gap-2">
            <button
              type="button"
              className={actionButton}
              onClick={() => {
                setDate(shiftDate(day.date, -1));
              }}
            >
              {t('schedule.prev')}
            </button>
            <button
              type="button"
              className={actionButton}
              disabled={day.date === today}
              onClick={() => {
                setDate(undefined);
              }}
            >
              {t('schedule.today')}
            </button>
            <button
              type="button"
              className={actionButton}
              onClick={() => {
                setDate(shiftDate(day.date, 1));
              }}
            >
              {t('schedule.next')}
            </button>
          </nav>
        }
      >
        <p className="text-ink-muted">{heading}</p>
      </PageHeader>
      {failed && <Notice tone="warning">{t('schedule.failed')}</Notice>}
      {day.bookings.length === 0 ? (
        <Card>
          <p>{day.date === today ? t('schedule.emptyToday') : t('schedule.emptyDay')}</p>
          {canEdit && (
            <Link
              href="/setup#scheduling"
              className="link inline-flex min-h-(--spacing-touch) items-center self-start"
            >
              {t('schedule.share')}
            </Link>
          )}
        </Card>
      ) : (
        <ol className="flex flex-col gap-3">
          {day.bookings.map((b) => {
            const open = b.status === 'booked' || b.status === 'requested';
            const doorId = `door-${b.id}`;
            return (
              <li key={b.id}>
                <Card>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <p className="text-heading font-semibold tabular-nums">{time(b.startsAt)}</p>
                    <Badge>{t(`schedule.kind.${b.kind}`)}</Badge>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-sm font-semibold ${STATUS_STYLE[b.status]}`}
                    >
                      {t(`schedule.status.${b.status}`)}
                    </span>
                  </div>
                  <p className="font-semibold [overflow-wrap:anywhere]">
                    {b.company} · {b.bookerName}
                  </p>
                  <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
                    {[
                      t('schedule.code', { code: b.code }),
                      b.reference ? t('schedule.reference', { reference: b.reference }) : null,
                      b.driverName ? t('schedule.driver', { name: b.driverName }) : null,
                      b.driverPhone,
                      b.trailer ? t('schedule.trailer', { trailer: b.trailer }) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  {b.detailsPending && open && (
                    <p className="text-sm text-ink-muted">{t('schedule.pending')}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    {b.kind !== 'visit' &&
                      (b.status === 'canceled' || b.status === 'no_show') &&
                      b.door !== null && (
                        <p className="text-sm">{t('schedule.doorIs', { door: b.door })}</p>
                      )}
                    {b.kind !== 'visit' && b.status !== 'canceled' && b.status !== 'no_show' && (
                      <>
                        <label htmlFor={doorId} className={LABEL}>
                          {t('schedule.door')}
                        </label>
                        <select
                          id={doorId}
                          aria-label={t('schedule.doorFor', { company: b.company })}
                          value={b.door ?? ''}
                          onChange={(e) => {
                            void door(b.id, e.target.value);
                          }}
                          className="field"
                        >
                          <option value="">{t('schedule.noDoor')}</option>
                          {Array.from({ length: day.doors }, (_, i) => (
                            <option key={i + 1} value={i + 1}>
                              {i + 1}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    {!b.files[0] && b.pendingFiles[0] && (
                      <span
                        data-testid="doc-upload-status"
                        data-status={b.pendingFiles[0].status}
                        className={
                          b.pendingFiles[0].status === 'not_received'
                            ? 'font-semibold text-danger'
                            : 'text-ink-muted'
                        }
                      >
                        {t(
                          b.pendingFiles[0].status === 'waiting'
                            ? 'schedule.bolWaiting'
                            : 'schedule.bolNotReceived',
                        )}
                      </span>
                    )}
                    {b.files[0] && (
                      <a
                        href={`/api/staff/booking-files/${b.files[0].id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="link inline-flex min-h-(--spacing-touch) items-center"
                      >
                        {t('schedule.bol')}
                      </a>
                    )}
                    {b.visitId && (
                      <Link
                        href={`/visits/${b.visitId}`}
                        className="link inline-flex min-h-(--spacing-touch) items-center"
                      >
                        {t('schedule.openVisit')}
                      </Link>
                    )}
                  </div>
                  {open && confirming !== b.id && (
                    <div className="flex flex-wrap gap-2 border-t border-line pt-4">
                      {b.status === 'requested' ? (
                        <>
                          <button
                            type="button"
                            className={actionButton}
                            onClick={() => void act(b.id, 'approve')}
                          >
                            {t('schedule.approve')}
                          </button>
                          <button
                            type="button"
                            className={actionButton}
                            onClick={() => void act(b.id, 'decline')}
                          >
                            {t('schedule.decline')}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className={actionButton}
                            onClick={() => void act(b.id, 'arrived')}
                          >
                            {t('schedule.arrived')}
                          </button>
                          <button
                            type="button"
                            className={actionButton}
                            onClick={() => void act(b.id, 'no-show')}
                          >
                            {t('schedule.noShow')}
                          </button>
                          <button
                            type="button"
                            className={actionButton}
                            onClick={() => {
                              setConfirming(b.id);
                            }}
                          >
                            {t('schedule.cancel')}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {confirming === b.id && (
                    <div
                      role="alertdialog"
                      aria-labelledby={`cancel-${b.id}`}
                      className="flex flex-col gap-3 border-t border-line pt-4"
                    >
                      <p id={`cancel-${b.id}`}>
                        {t('schedule.cancelConfirm', { company: b.company })}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className={`${BTN_DANGER} ${BTN_ROW}`}
                          onClick={() => void act(b.id, 'cancel')}
                        >
                          {t('schedule.cancelYes')}
                        </button>
                        <button
                          type="button"
                          className={actionButton}
                          onClick={() => {
                            setConfirming(null);
                          }}
                        >
                          {t('schedule.keep')}
                        </button>
                      </div>
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
