// A screen whose code is fetched when it is needed, not in the first download,
// and fetched early: `prefetch` when the browser is idle. Until it has arrived
// the visitor sees "Loading…"; if it cannot be fetched (weak signal) they see
// Try again, and Back where the screen has one. Never a blank screen. What
// the visitor entered lives above this component, so nothing is lost either way.
import { useEffect, useState, type ComponentType } from 'react';
import { useI18n } from '../i18n/i18n.tsx';
import { Button, Notice, Screen } from './ui.tsx';

/** The parts of a screen's props its stand-in reuses, so the page does not jump. */
interface Chrome {
  eyebrow?: string | undefined;
  logo?: { src: string; alt: string } | undefined;
  progress?: string | undefined;
  onBack?: (() => void) | undefined;
}

export function onDemand<P extends object>(load: () => Promise<ComponentType<P>>) {
  let fetched: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  // A failed fetch is forgotten, so the next try fetches again.
  const fetchIt = () =>
    (pending ??= load().then(
      (component) => (fetched = component),
      (error: unknown) => {
        pending = null;
        throw error;
      },
    ));

  function OnDemand(props: P) {
    const { t } = useI18n();
    const [state, setState] = useState<'loading' | 'failed' | 'ready'>(
      fetched ? 'ready' : 'loading',
    );
    useEffect(() => {
      if (state !== 'loading') return;
      let live = true;
      fetchIt().then(
        () => {
          if (live) setState('ready');
        },
        () => {
          if (live) setState('failed');
        },
      );
      return () => {
        live = false;
      };
    }, [state]);

    const Loaded = fetched;
    if (state === 'ready' && Loaded) return <Loaded {...props} />;
    const { eyebrow, logo, progress, onBack } = props as Chrome;
    return (
      <Screen
        eyebrow={eyebrow}
        logo={logo}
        progress={progress}
        title={t('common.loading')}
        footer={
          state === 'failed' && (
            <>
              <Button
                onClick={() => {
                  setState('loading');
                }}
              >
                {t('common.retry')}
              </Button>
              {onBack && (
                <Button variant="secondary" onClick={onBack}>
                  {t('common.back')}
                </Button>
              )}
            </>
          )
        }
      >
        {state === 'failed' ? (
          <Notice tone="warning">{t('onDemand.failed')}</Notice>
        ) : (
          <p role="status" className="sr-only">
            {t('common.loading')}
          </p>
        )}
      </Screen>
    );
  }

  return {
    Component: OnDemand,
    /** Fetches the code now, quietly, so it is there when the screen is reached. */
    prefetch: () => {
      fetchIt().catch(() => undefined);
    },
  };
}

/** Runs when the browser has nothing else to do (Safari has no requestIdleCallback). */
export function whenIdle(work: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(work, { timeout: 2000 });
    return () => {
      window.cancelIdleCallback(id);
    };
  }
  const id = window.setTimeout(work, 200);
  return () => {
    window.clearTimeout(id);
  };
}
