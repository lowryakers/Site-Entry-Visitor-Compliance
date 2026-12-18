// What a visitor's own phone says about sign-ins and sign-outs kept with no
// signal (decision 0094): plainly, on the check-in page and the pass, while
// anything waits to be sent, and once anything was given up unsent. Never in
// the first download.
import { OFFLINE_EXPIRE_DAYS } from '@app/shared/rules';
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n/i18n.tsx';
import { usePhoneI18n } from '../i18n/phone.tsx';
import { Button } from '../ui/ui.tsx';
import { kept } from './kiosk-queue.ts';
import { dismissUnsent, keptSignOuts, subscribe, unsent, type Unsent } from './phone-offline.ts';

/** Re-reads what the phone keeps whenever it changes, here or in another tab. */
export function useKeptOnPhone(token: string) {
  const read = () => ({
    signIns: kept(token),
    signOuts: keptSignOuts(token),
    unsent: unsent(token),
  });
  const [state, setState] = useState(read);
  useEffect(
    () => {
      const update = () => {
        setState(read());
      };
      const stop = subscribe(update);
      // A change between this component's first read and this subscription
      // would otherwise never reach it: read once more now.
      update();
      // No timer (decision 0094, a phone's battery): read again when the page
      // is shown again, since the browser may have cleared its data or another
      // tab changed it while it was away.
      const shown = () => {
        if (document.visibilityState === 'visible') update();
      };
      window.addEventListener('pageshow', update);
      window.addEventListener('focus', update);
      document.addEventListener('visibilitychange', shown);
      return () => {
        stop();
        window.removeEventListener('pageshow', update);
        window.removeEventListener('focus', update);
        document.removeEventListener('visibilitychange', shown);
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read depends on token only
    [token],
  );
  return state;
}

function useWhen() {
  const { language } = useI18n();
  return (iso: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(iso),
    );
}

/**
 * Above the screens: what waits to be sent, and what was not sent. Each in
 * words a visitor reads at a gate: what, from when, and what to do.
 */
export function PhoneStatus({
  token,
  hideUnsent = false,
}: {
  token: string;
  /** The "Not sent" page says it in its own body, under its one heading. */
  hideUnsent?: boolean;
}) {
  const t = usePhoneI18n();
  const when = useWhen();
  const { signIns, signOuts, unsent: given } = useKeptOnPhone(token);
  const waitingIn = signIns.some((k) => !k.refused);
  const waitingOut = signOuts.length > 0;
  // A sign-in the site would not take is still on the phone until it expires: said now.
  const notSent: Unsent[] = hideUnsent
    ? []
    : [
        ...given,
        ...signIns.flatMap((k) =>
          k.refused
            ? [
                {
                  what: 'signIn' as const,
                  recordedAt: k.request.recordedAt,
                  why: 'refused' as const,
                },
              ]
            : [],
        ),
      ];
  if (!waitingIn && !waitingOut && !notSent.length) return null;
  return (
    <div className="flex flex-col">
      {notSent.length > 0 && (
        <div
          role="alert"
          data-testid="phone-not-sent"
          className="flex flex-col gap-2 border-b border-danger/40 bg-danger/5 px-5 py-3 text-ink"
        >
          <p className="font-semibold">{t('phone.notSent.title')}</p>
          {notSent.map((u) => (
            <p key={`${u.what}${u.recordedAt}`}>
              {t(`phone.notSent.${u.what}.${u.why}`, {
                time: when(u.recordedAt),
                days: OFFLINE_EXPIRE_DAYS,
              })}
            </p>
          ))}
          {given.length > 0 && (
            <Button
              variant="secondary"
              onClick={() => {
                dismissUnsent(token);
              }}
            >
              {t('phone.ok')}
            </Button>
          )}
        </div>
      )}
      {(waitingIn || waitingOut) && (
        <div
          role="status"
          data-testid="phone-waiting"
          className="flex flex-col gap-1 border-b border-notice-line bg-notice px-5 py-2 text-center text-sm text-ink"
        >
          {waitingIn && <p>{t('phone.waiting.signIn')}</p>}
          {waitingOut && <p>{t('phone.waiting.signOut')}</p>}
          <p>{t('phone.waiting.keep')}</p>
        </div>
      )}
    </div>
  );
}

/** What was given up unsent, said on the "Not sent" page itself: what, from when, and why. */
export function UnsentList({ token }: { token: string }) {
  const t = usePhoneI18n();
  const when = useWhen();
  const { unsent: given } = useKeptOnPhone(token);
  return (
    <div data-testid="phone-not-sent" className="flex flex-col gap-3 text-lg">
      {given.map((u) => (
        <p key={`${u.what}${u.recordedAt}`}>
          {t(`phone.notSent.${u.what}.${u.why}`, {
            time: when(u.recordedAt),
            days: OFFLINE_EXPIRE_DAYS,
          })}
        </p>
      ))}
    </div>
  );
}

/**
 * The pass page opened for something this phone kept, which is no longer on
 * the phone and the site does not have: the browser's data was cleared before
 * it could be sent (Safari may also clear it after 7 days without a visit).
 * 'unknown': no signal to ask the site.
 */
export function NotSentNote({ what }: { what: 'signIn.cleared' | 'signOut.cleared' | 'unknown' }) {
  const t = usePhoneI18n();
  return (
    <div
      role="alert"
      data-testid="phone-not-sent"
      className="rounded-(--radius-control) border border-danger/40 bg-danger/5 p-4 text-base"
    >
      {t(what === 'unknown' ? 'phone.notSent.unknown' : `phone.notSent.${what}`)}
    </div>
  );
}

/** A kept sign-in at a site with a safety video: see the front desk (decisions 0089, 0090). */
export function VideoMissedNote() {
  const t = usePhoneI18n();
  return (
    <div
      role="alert"
      data-testid="phone-video-missed"
      className="rounded-(--radius-control) border border-danger/40 bg-danger/5 p-4 text-base"
    >
      {t('phone.video.missed')}
    </div>
  );
}

/** After a sign-in that was not sent: the form again, from the start. */
export function SignInAgain({ onClick }: { onClick: () => void }) {
  const t = usePhoneI18n();
  return <Button onClick={onClick}>{t('phone.signInAgain')}</Button>;
}
