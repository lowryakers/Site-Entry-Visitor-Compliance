// Puts a reloaded page back where the person was. The browser restores the
// scroll position itself, but against the page as first painted: a screen that
// grows once its data arrives (sign-up's industries, the visit log) is still
// short then, so the position is clamped to the top. This waits for the data.
//
// The position is saved when the page is left (pagehide), per path, and used
// only on a reload of that same path, once, when `ready` first turns true.
import { useEffect, useRef } from 'react';

const keyOf = (path: string) => `scroll:${path}`;

/** How long a restore may wait for its page's data before it stops holding the page still. */
const GIVE_UP_MS = 8000;

/** Frames the restored position is held for, while the page finishes its layout. */
const HOLD_FRAMES = 3;

/** Whether this document was opened by reloading the given path. */
function reloadedAt(path: string): boolean {
  const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  // In a single-page app the navigation entry describes the document's first
  // load, so a later in-app move to another path is not a reload of it.
  return nav?.type === 'reload' && new URL(nav.name).pathname === path;
}

export function useScrollRestore(ready: boolean): void {
  const path = window.location.pathname;
  const done = useRef(false);

  // While a restore waits, content arriving above the top of the screen must
  // not move it (scroll anchoring would carry the position down with it).
  useEffect(() => {
    if (!reloadedAt(path)) return;
    const root = document.documentElement;
    root.style.overflowAnchor = 'none';
    // A page whose data never all arrives (a load failed) never restores:
    // after a while, give the browser its scroll anchoring back.
    const giveUp = window.setTimeout(() => {
      if (!done.current) root.style.overflowAnchor = '';
    }, GIVE_UP_MS);
    return () => {
      window.clearTimeout(giveUp);
      root.style.overflowAnchor = '';
    };
  }, [path]);

  useEffect(() => {
    const before = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    const save = () => {
      try {
        sessionStorage.setItem(keyOf(path), String(Math.round(window.scrollY)));
      } catch {
        // Storage can be full or off (private modes): the page just opens at the top.
      }
    };
    window.addEventListener('pagehide', save);
    return () => {
      window.removeEventListener('pagehide', save);
      history.scrollRestoration = before;
    };
  }, [path]);

  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    if (!reloadedAt(path)) return;
    const anchorBack = () => {
      document.documentElement.style.overflowAnchor = '';
    };
    let saved: number;
    try {
      saved = Number(sessionStorage.getItem(keyOf(path)));
      sessionStorage.removeItem(keyOf(path));
    } catch {
      anchorBack();
      return;
    }
    if (!Number.isFinite(saved) || saved <= 0) {
      anchorBack();
      return;
    }
    // Put the position back, and hold it for a few frames: a last part of the
    // page can still lay itself out just after the data is in. Anchoring stays
    // off meanwhile, and the person scrolling ends the hold at once.
    let frames = HOLD_FRAMES;
    let moved = false;
    const stop = () => {
      moved = true;
    };
    const touch = { passive: true, once: true } as const;
    window.addEventListener('wheel', stop, touch);
    window.addEventListener('touchstart', stop, touch);
    window.addEventListener('keydown', stop, { once: true });
    const hold = () => {
      if (!moved && Math.abs(window.scrollY - saved) > 1) window.scrollTo(0, saved);
      if (moved || --frames <= 0) {
        window.removeEventListener('wheel', stop);
        window.removeEventListener('touchstart', stop);
        window.removeEventListener('keydown', stop);
        anchorBack();
        return;
      }
      requestAnimationFrame(hold);
    };
    requestAnimationFrame(() => {
      window.scrollTo(0, saved);
      requestAnimationFrame(hold);
    });
  }, [ready, path]);
}
