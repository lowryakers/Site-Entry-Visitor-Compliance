// Everyone on site right now: the list a supervisor reads out at the muster
// point. Refreshes itself, prints cleanly, and lets staff close a visit for
// someone who left without signing out.
import type { BillingState, UploadMode, VisitSummary } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { useScrollRestore } from '../ui/useScrollRestore.ts';
import { documentFlags, documentsOk, formatTime } from './format.ts';
import {
  saveOnSite,
  savedOnSite,
  unsentOnThisDevice,
  type SavedList,
  type UnsentPerson,
} from './offline.ts';
import { GettingStarted } from './GettingStarted.tsx';
import { ReviewAsk } from './ReviewAsk.tsx';
import { ShareAsk } from './ShareAsk.tsx';
import { TestimonialAsk } from './TestimonialAsk.tsx';
import { Badge, PageTitle } from './parts.tsx';

const REFRESH_MS = 30_000;
/**
 * The longest the list waits for the prompts above it to take their size: a
 * prompt that hangs never keeps the people on site from showing.
 */
const PROMPTS_WAIT_MS = 3000;

export function OnSitePage({
  canEdit,
  isOwner,
  billing,
  billingFailed = false,
  onRefreshBilling,
  organizationName,
  uploads = 'inline',
  userId,
  locations = null,
}: {
  canEdit: boolean;
  isOwner: boolean;
  billing: BillingState | null;
  /** Billing could not load: the panel is as complete as it will get without it. */
  billingFailed?: boolean;
  /** Reads billing again (after Stripe's Checkout, until the trial shows). */
  onRefreshBilling?: () => Promise<unknown>;
  organizationName: string;
  /** How a file is sent: to the bucket, or inside the request (decision 0058). */
  uploads?: UploadMode;
  /** Whose phone this is: the list is kept for them alone (decision 0071). */
  userId: string;
  /** The names of this person's locations when they have some of them (decision 0106). */
  locations?: string[] | null;
}) {
  const { t, language } = useStaffI18n();
  const [visits, setVisits] = useState<VisitSummary[] | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [failed, setFailed] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  // Until the first visitor ever signs in, owners see what is left to go live.
  const [hadVisitors, setHadVisitors] = useState<boolean | null>(null);
  // The getting-started panel loads its own parts; a reload waits for them too.
  const [startIn, setStartIn] = useState(false);
  const startLoaded = useCallback(() => {
    setStartIn(true);
  }, []);
  const showsStart = canEdit && hadVisitors === false && (visits?.length ?? 0) === 0;
  // The prompts above the list (each its own load): the list shows once each
  // has its final size, so its Sign out buttons never move under a finger.
  const [reviewSettled, setReviewSettled] = useState(false);
  const [testimonialSettled, setTestimonialSettled] = useState(false);
  const [shareSettled, setShareSettled] = useState(false);
  const [waitedEnough, setWaitedEnough] = useState(false);
  const reviewIn = useCallback(() => {
    setReviewSettled(true);
  }, []);
  const testimonialIn = useCallback(() => {
    setTestimonialSettled(true);
  }, []);
  const shareIn = useCallback(() => {
    setShareSettled(true);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      setWaitedEnough(true);
    }, PROMPTS_WAIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  const promptsSettled =
    waitedEnough ||
    ((!isOwner || (reviewSettled && testimonialSettled)) &&
      (!canEdit || hadVisitors === false || (hadVisitors === true && shareSettled)));
  useScrollRestore(
    visits !== null &&
      promptsSettled &&
      (!canEdit || hadVisitors !== null) &&
      (!showsStart || startIn),
  );

  useEffect(() => {
    if (!canEdit) return;
    staffApi.visits({ limit: 1 }).then(
      (v) => {
        setHadVisitors(v.length > 0);
      },
      () => {
        setHadVisitors(true);
      },
    );
  }, [canEdit]);

  // With no signal and nothing loaded yet, the list this phone saved last.
  const [saved, setSaved] = useState<SavedList | null>(null);

  // Kiosk sign-ins kept on this tablet with no signal, not yet sent (decision 0090).
  const [unsent, setUnsent] = useState<UnsentPerson[]>(unsentOnThisDevice);
  useEffect(() => {
    const again = () => {
      setUnsent(unsentOnThisDevice());
    };
    window.addEventListener('storage', again);
    const timer = setInterval(again, REFRESH_MS);
    return () => {
      window.removeEventListener('storage', again);
      clearInterval(timer);
    };
  }, []);

  // Polls can overlap (the 30-second timer, a sign-out's own reload): only the
  // latest one asked is applied, so an older list never brings back someone
  // signed out since, nor is saved for an offline roll call (decision 0128).
  const asked = useRef(0);
  const load = useCallback(() => {
    const mine = ++asked.current;
    staffApi.onSite().then(
      (v) => {
        if (mine !== asked.current) return;
        const now = new Date();
        setVisits(v);
        // Sent ones are now in the server's list: read the tablet's again with it.
        setUnsent(unsentOnThisDevice());
        setUpdatedAt(now);
        setFailed(false);
        setSaved(null);
        // Kept for a roll call started with no signal (decision 0071).
        saveOnSite(userId, v, now);
      },
      () => {
        if (mine !== asked.current) return;
        setFailed(true);
        setSaved(savedOnSite(userId));
      },
    );
  }, [userId]);

  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [load]);

  // The list has loaded and says nobody is here: the only time the roll call
  // button is quiet.
  const nobodyHere = visits !== null && !failed && visits.length === 0 && unsent.length === 0;

  // A sign-out that did not go through: said until dismissed or tried again,
  // never cleared by the next poll (decision 0128).
  const [signOutFailed, setSignOutFailed] = useState<{ id: string; name: string } | null>(null);
  const signOut = async (id: string, name: string) => {
    setSignOutFailed(null);
    await staffApi.signOutVisit(id).catch(() => {
      setSignOutFailed({ id, name });
    });
    setConfirming(null);
    load();
  };

  return (
    <>
      {/* One prompt at a time, decided by the server: the G2 banner (decision
          0064), then the testimonial prompt (0103), both the owner's only, then
          "Tell another plant manager" (0100) for owners and admins once set up,
          never beside Getting Started. */}
      {isOwner && <ReviewAsk onSettled={reviewIn} />}
      {isOwner && <TestimonialAsk onSettled={testimonialIn} />}
      {canEdit && hadVisitors === true && <ShareAsk onSettled={shareIn} />}
      {canEdit && hadVisitors === false && (visits?.length ?? 0) === 0 && (
        <GettingStarted
          billing={billing}
          organizationName={organizationName}
          isOwner={isOwner}
          billingFailed={billingFailed}
          onRefreshBilling={onRefreshBilling}
          onLoaded={startLoaded}
          uploads={uploads}
        />
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title={t('onSite.title')}>
          {locations && (
            <p className="text-ink-muted">
              {t('onSite.yourLocations', { names: locations.join(', ') })}
            </p>
          )}
          {visits && (
            <p className="text-lg text-ink-muted tabular-nums" role="status">
              {t('onSite.count', { n: visits.length + unsent.length })}
              {updatedAt && (
                <span className="text-sm">
                  {' '}
                  · {t('onSite.updated', { time: formatTime(language, updatedAt.toISOString()) })}
                </span>
              )}
            </p>
          )}
        </PageTitle>
        <div className="flex shrink-0 gap-2 print:hidden">
          {/* Always here, for every role (decision 0018). Solid red when anyone
              is on site, or when we cannot tell (loading, or the list failed);
              outlined only when the list says the site is empty. */}
          <Link
            href="/roll-call"
            className={`flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border-2 border-danger px-4 text-sm font-semibold ${
              nobodyHere
                ? 'bg-paper text-danger hover:bg-danger/5'
                : 'bg-danger text-white hover:brightness-110'
            }`}
          >
            {t('rollCall.start')}
          </Link>
          <button
            type="button"
            onClick={() => {
              window.print();
            }}
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line bg-paper px-4 text-sm font-semibold hover:bg-surface active:bg-line"
          >
            {t('onSite.print')}
          </button>
        </div>
      </div>
      {failed && visits === null && saved ? (
        <SavedOnSite saved={saved} />
      ) : (
        failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>
      )}
      {signOutFailed && (
        <Notice tone="warning">
          <div className="flex flex-col items-start gap-3">
            <p className="[overflow-wrap:anywhere]">
              {t('onSite.signOutFailed', { name: signOutFailed.name })}
            </p>
            <div className="flex flex-wrap gap-2 print:hidden">
              <Button
                onClick={() => {
                  void signOut(signOutFailed.id, signOutFailed.name);
                }}
              >
                {t('onSite.signOutRetry')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setSignOutFailed(null);
                }}
              >
                {t('onSite.signOutDismiss')}
              </Button>
            </div>
          </div>
        </Notice>
      )}
      {unsent.length > 0 && <UnsentHere people={unsent} />}
      {visits?.length === 0 && unsent.length === 0 && (
        <div className="flex flex-col items-start gap-3 rounded-(--radius-card) border border-line bg-paper p-6 sm:p-8">
          <p className="text-lg">{t('onSite.empty')}</p>
          <Link
            href="/qr"
            className="flex min-h-(--spacing-touch) items-center font-semibold text-accent underline underline-offset-4 print:hidden"
          >
            {t('onSite.openQr')}
          </Link>
        </div>
      )}
      {visits !== null && visits.length > 0 && promptsSettled && (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper shadow-xs print:rounded-none print:shadow-none">
          {visits.map((v) => (
            <li
              key={v.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6"
            >
              <Link
                href={`/visits/${v.id}`}
                className="min-w-0 [overflow-wrap:anywhere] underline underline-offset-4"
              >
                <p className="text-lg font-semibold">{v.visitorName}</p>
                <p className="text-sm text-ink-muted">
                  {[
                    localize(v.visitorTypeName, language),
                    v.company,
                    v.hostName && `${t('visit.host')}: ${v.hostName}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <p className="text-sm text-ink-muted tabular-nums">
                  {t('onSite.since', { time: formatTime(language, v.signedInAt) })}
                </p>
                {documentFlags(t, v.documents).length > 0 && (
                  <p className="text-sm font-semibold text-danger">
                    {documentFlags(t, v.documents).join(' · ')}
                  </p>
                )}
                {/* Signed in on a kiosk with no signal at a site with a safety video (decision 0090). */}
                {v.videoNotWatched === 'offline' && (
                  <p className="text-sm font-semibold text-danger" data-testid="video-offline">
                    {t('visit.videoOffline')}
                  </p>
                )}
                {/* The host was not told this visitor arrived (decision 0085). */}
                {v.hostAlertFailed && v.hostName && (
                  <p className="text-sm font-semibold text-danger">
                    {t('onSite.alertFailed', { host: v.hostName })}
                  </p>
                )}
                {documentsOk(t, v.documents).map((ok) => (
                  <Badge key={ok}>{ok}</Badge>
                ))}
                {v.bookingStartsAt && (
                  <Badge>
                    {t('onSite.booked', { time: formatTime(language, v.bookingStartsAt) })}
                  </Badge>
                )}
              </Link>
              <div className="flex gap-2 print:hidden">
                {confirming === v.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void signOut(v.id, v.visitorName)}
                      className="min-h-(--spacing-touch) max-w-full rounded-(--radius-control) bg-danger px-4 text-sm font-semibold text-white [overflow-wrap:anywhere]"
                    >
                      {t('onSite.confirmSignOut', { name: v.visitorName })}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirming(null);
                      }}
                      className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 text-sm font-semibold"
                    >
                      {t('pass.cancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(v.id);
                    }}
                    aria-label={`${t('onSite.signOut')}: ${v.visitorName}`}
                    className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 text-sm font-semibold hover:bg-surface active:bg-line"
                  >
                    {t('onSite.signOut')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** The list as this phone last loaded it, with no signal now: plainly dated. */
function SavedOnSite({ saved }: { saved: SavedList }) {
  const { t, language } = useStaffI18n();
  return (
    <>
      <Notice tone="warning">
        {t('onSite.saved', { time: formatTime(language, saved.asOf), n: saved.people.length })}
      </Notice>
      {saved.people.length > 0 && (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper">
          {saved.people.map((p) => (
            <li key={p.visitId} className="px-4 py-3 sm:px-6">
              <p className="text-lg font-semibold [overflow-wrap:anywhere]">{p.visitorName}</p>
              <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
                {[localize(p.visitorTypeName, language), p.company].filter(Boolean).join(' · ')}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A refusal's reason, in plain words: never the server's own text (decision 0124). */
const refusalReason = (refused: NonNullable<UnsentPerson['refused']>) =>
  refused === 'too_large'
    ? ('onSite.refused.reason.tooLarge' as const)
    : refused === 'invalid_request'
      ? ('onSite.refused.reason.form' as const)
      : ('onSite.refused.reason.other' as const);

/**
 * People signed in on this tablet with no signal, not on the server (decision
 * 0090): on the list, plainly tagged. Those still kept and sent again are
 * "Not yet sent"; those refused for good are "Not sent", with why, and never
 * said to be sent when the signal is back (decision 0124). Staff cannot sign
 * them out from here until the server has them.
 */
function UnsentHere({ people }: { people: UnsentPerson[] }) {
  const { t, language } = useStaffI18n();
  const waiting = people.filter((p) => !p.refused);
  const refused = people.filter((p) => p.refused);
  const person = (p: UnsentPerson) => (
    <>
      <p className="text-lg font-semibold [overflow-wrap:anywhere]">{p.visitorName}</p>
      <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
        {[localize(p.visitorTypeName, language), p.company].filter(Boolean).join(' · ')}
      </p>
    </>
  );
  return (
    <>
      {waiting.length > 0 && (
        <ul
          className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-notice-line bg-paper"
          data-testid="not-yet-sent"
        >
          {waiting.map((p) => (
            <li key={p.clientId} className="flex flex-col items-start gap-1 px-4 py-3 sm:px-6">
              {person(p)}
              <p className="text-sm text-ink-muted tabular-nums">
                {t('onSite.notSentNote', { time: formatTime(language, p.recordedAt) })}
              </p>
              <span className="inline-flex items-center rounded-full border border-notice-line bg-notice px-2.5 py-0.5 text-sm font-semibold text-ink">
                {t('onSite.notSent')}
              </span>
            </li>
          ))}
        </ul>
      )}
      {refused.length > 0 && (
        <ul
          className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-danger/40 bg-paper"
          data-testid="not-sent-refused"
        >
          {refused.map((p) => (
            <li key={p.clientId} className="flex flex-col items-start gap-1 px-4 py-3 sm:px-6">
              {person(p)}
              <p className="text-sm text-ink-muted tabular-nums">
                {t('onSite.refusedNote', { time: formatTime(language, p.recordedAt) })}
              </p>
              <span className="inline-flex max-w-full items-center rounded-full border border-danger/40 bg-danger/5 px-2.5 py-0.5 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
                {t('onSite.refused', { reason: t(refusalReason(p.refused ?? 'internal')) })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
