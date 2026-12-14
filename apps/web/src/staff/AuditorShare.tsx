// "Share with an auditor" (decision 0078): a link to the dates already chosen
// above, working 7 days unless changed (30 at most). One tap makes it; it is
// shown once. The links still working are listed, each with a way to stop it.
import type { AuditorLink } from '@app/shared';
import { AUDITOR_LINK_DAYS, AUDITOR_LINK_MAX_DAYS } from '@app/shared/rules';
import { useEffect, useState } from 'react';
import { auditorApi } from '../auditor-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';

/** A calendar date on this device, as YYYY-MM-DD. */
const localDay = (d: Date) => new Intl.DateTimeFormat('en-CA').format(d);
const inDays = (n: number) => localDay(new Date(Date.now() + n * 86_400_000));

export function AuditorShare({ from, to, valid }: { from: string; to: string; valid: boolean }) {
  const { t } = useStaffI18n();
  const [until, setUntil] = useState(() => inDays(AUDITOR_LINK_DAYS));
  const [links, setLinks] = useState<AuditorLink[]>([]);
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const untilValid = until >= inDays(0) && until <= inDays(AUDITOR_LINK_MAX_DAYS);

  useEffect(() => {
    let current = true;
    auditorApi.links().then(
      (r) => {
        if (current) setLinks(r.links);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, []);

  const create = async () => {
    setBusy(true);
    setFailed(false);
    setCopied(false);
    try {
      const created = await auditorApi.share({ from, to, until });
      setMade(created.url);
      setLinks((list) => [created.link, ...list]);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setFailed(false);
    try {
      setLinks((await auditorApi.revoke(id)).links);
    } catch {
      setFailed(true);
    }
  };

  const copy = async () => {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made);
      setCopied(true);
    } catch {
      // No clipboard (an old browser, or not allowed): the link is selectable as text.
    }
  };

  return (
    <div className="flex flex-col gap-3 border-t border-line pt-4">
      <h3 id="share-title" className="text-base font-semibold">
        {t('share.title')}
      </h3>
      <p className="text-sm text-ink-muted">{t('share.intro')}</p>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor="share-until" className="text-sm font-medium">
          {t('share.until')}
        </label>
        <input
          id="share-until"
          type="date"
          value={until}
          min={inDays(0)}
          max={inDays(AUDITOR_LINK_MAX_DAYS)}
          onChange={(e) => {
            setUntil(e.target.value);
          }}
          aria-describedby={untilValid ? undefined : 'share-until-error'}
          className="min-h-(--spacing-touch) w-full rounded-(--radius-control) border border-field bg-paper px-3 text-base"
        />
        {!untilValid && (
          <p id="share-until-error" role="alert" className="text-sm font-medium text-danger">
            {t('share.untilInvalid', { max: AUDITOR_LINK_MAX_DAYS })}
          </p>
        )}
      </div>
      <Button
        variant="secondary"
        disabled={!valid || !untilValid || busy}
        onClick={() => void create()}
        testId="share-create"
      >
        {t('share.create')}
      </Button>
      {failed && <Notice tone="warning">{t('share.failed')}</Notice>}
      {made && (
        <div className="flex flex-col gap-2 rounded-(--radius-control) bg-surface p-3">
          <p role="status" className="text-sm font-medium">
            {t('share.made')}
          </p>
          <label htmlFor="share-link" className="sr-only">
            {t('share.link')}
          </label>
          <input
            id="share-link"
            readOnly
            value={made}
            onFocus={(e) => {
              e.target.select();
            }}
            className="min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 font-mono text-sm"
          />
          <Button variant="secondary" onClick={() => void copy()}>
            {copied ? t('share.copied') : t('share.copy')}
          </Button>
        </div>
      )}
      {links.length > 0 && (
        <>
          <h4 className="text-sm font-semibold">{t('share.active')}</h4>
          <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
            {links.map((l) => (
              <li
                key={l.id}
                className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="flex min-w-0 flex-col text-sm tabular-nums [overflow-wrap:anywhere]">
                  <span className="font-medium">
                    {t('share.item', {
                      from: l.from,
                      to: l.to,
                      until: localDay(new Date(Date.parse(l.expiresAt) - 1)),
                    })}
                  </span>
                  <span className="text-ink-muted">
                    {t('share.byOpened', { name: l.createdBy, n: l.opened })}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={t('share.revokeLabel', { from: l.from, to: l.to })}
                  onClick={() => void revoke(l.id)}
                  className="min-h-(--spacing-touch) shrink-0 rounded-(--radius-control) border border-field bg-paper px-4 text-sm font-semibold text-danger hover:bg-surface active:bg-line"
                >
                  {t('share.revoke')}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
