// Leaving the staff app while a save is on its way would drop the edit while
// the screen said nothing of it. While any save is in flight (pending-saves.ts),
// every way out asks first: a reload, closing the tab or going to another site
// get the browser's own prompt (beforeunload); the app's own links, its
// navigate() calls and the Back and Forward buttons get a small dialog in the
// staff member's language. With nothing in flight, nothing is asked.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { navigate as browserNavigate } from 'wouter/use-browser-location';
import { Router, useRouter, type AroundNavHandler } from 'wouter';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button } from '../ui/ui.tsx';
import { savesInFlight } from './pending-saves.ts';

// The staff app's own view of the address. Back and Forward change the
// address before popstate fires, and wouter's own popstate listener is
// registered before this code ever loads, so it cannot be stopped in time.
// Instead the staff router reads the address from here, and hears a Back only
// once leaving is allowed; a refused one is put back before it renders.
type Place = { url: string; state: unknown };
const placeNow = (): Place => ({ url: location.href, state: history.state as unknown });
let here = placeNow();
/** Set while the guard is mounted: asks, and runs `go` on "Leave anyway". */
let askToLeave: ((go: () => void) => void) | null = null;
const heard = new Set<() => void>();
const moved = () => {
  here = placeNow();
  heard.forEach((notify) => {
    notify();
  });
};
const onPopState = () => {
  if (savesInFlight() === 0 || !askToLeave) {
    moved();
    return;
  }
  const there = placeNow();
  history.pushState(here.state, '', here.url);
  askToLeave(() => {
    history.pushState(there.state, '', there.url);
  });
};
// wouter announces its own moves as pushState and replaceState events.
const EVENTS = ['pushState', 'replaceState', 'hashchange'] as const;
function subscribe(notify: () => void) {
  if (heard.size === 0) {
    here = placeNow();
    addEventListener('popstate', onPopState);
    EVENTS.forEach((type) => {
      addEventListener(type, moved);
    });
  }
  heard.add(notify);
  return () => {
    heard.delete(notify);
    if (heard.size > 0) return;
    removeEventListener('popstate', onPopState);
    EVENTS.forEach((type) => {
      removeEventListener(type, moved);
    });
  };
}
const pathname = () => location.pathname;
const useGuardedLocation = (): [string, typeof browserNavigate] => [
  useSyncExternalStore(subscribe, pathname),
  browserNavigate,
];

export function LeaveGuard({ children }: { children: ReactNode }) {
  // The move waiting on an answer: made on "Leave anyway", dropped on "Stay".
  const [asking, setAsking] = useState<{ go: () => void } | null>(null);
  // A router with its own location hook starts from wouter's defaults: keep
  // the base the staff app is mounted under.
  const { base } = useRouter();

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (savesInFlight() > 0) event.preventDefault();
    };
    askToLeave = (go) => {
      setAsking({ go });
    };
    addEventListener('beforeunload', onBeforeUnload);
    return () => {
      askToLeave = null;
      removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  // Every Link and navigate() inside the staff app goes through here.
  const aroundNav = useCallback<AroundNavHandler>((navigate, to, options) => {
    if (savesInFlight() === 0) navigate(to, options);
    else
      setAsking({
        go: () => {
          navigate(to, options);
        },
      });
  }, []);

  return (
    <Router hook={useGuardedLocation} base={base} aroundNav={aroundNav}>
      {children}
      {asking && (
        <LeaveDialog
          onStay={() => {
            setAsking(null);
          }}
          onLeave={() => {
            setAsking(null);
            asking.go();
          }}
        />
      )}
    </Router>
  );
}

/**
 * "Still saving": a modal the browser keeps focus inside, Escape is Stay, and
 * Stay comes first, so the safe answer is the one a tap or Enter gives.
 */
function LeaveDialog({ onStay, onLeave }: { onStay: () => void; onLeave: () => void }) {
  const { t } = useStaffI18n();
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-body`}
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-(--radius-card) border border-line bg-paper p-5 text-ink shadow-lg backdrop:bg-ink/40"
    >
      <div className="flex flex-col gap-3">
        <h2 id={`${id}-title`} className="text-xl">
          {t('leaveWhileSaving.title')}
        </h2>
        <p id={`${id}-body`} className="text-ink-muted">
          {t('leaveWhileSaving.body')}
        </p>
        <div className="flex flex-col gap-2 pt-1">
          <Button onClick={onStay}>{t('leaveWhileSaving.stay')}</Button>
          <Button variant="secondary" onClick={onLeave}>
            {t('leaveWhileSaving.leave')}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
