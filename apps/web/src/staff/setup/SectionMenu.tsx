// Setup's list of sections beside the page (desktop only), marking the one
// being read. Each item is a plain link to #id, so it works without script.
//
// "Current" is the last section whose top has passed a line 30% down the
// screen; at the very top it is the first, and scrolled to the bottom it is
// the last, even if that one's top never reaches the line. Short sections at
// the end cannot climb to 30% before the page runs out, so over the last half
// screen of scrolling the line slides down to 60%: each of them still has its
// turn. Observers say when to look again (a section crossing the line or
// moving through the screen, the page's end coming into view); there is no
// scroll listener.
import { useEffect, useRef, useState, type MouseEvent } from 'react';

export interface Section {
  id: string;
  label: string;
}

/** Where the line sits, as a share of the screen's height from the top. */
const LINE = 0.3;
/** Where it has slid to just before the page's end. */
const LINE_AT_END = 0.6;
/** Over how much of the screen's height, before the end, it slides. */
const END_STRETCH = 0.5;
/** Steps at which a section moving through the screen calls for a fresh look. */
const STEPS = Array.from({ length: 21 }, (_, i) => i / 20);
/** Longest a click's scroll may hold the marker still, where `scrollend` never comes. */
const HOLD_MS = 1200;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const reloaded = () =>
  (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
    ?.type === 'reload';

/** The section the person is reading now, by the rule above. */
export function currentSection(ids: readonly string[]): string | undefined {
  const root = document.scrollingElement ?? document.documentElement;
  if (window.scrollY <= 0) return ids[0];
  const remaining = root.scrollHeight - (window.innerHeight + window.scrollY);
  if (remaining <= 2) return ids.at(-1);
  const nearEnd = Math.max(0, 1 - remaining / (window.innerHeight * END_STRETCH));
  const line = window.innerHeight * (LINE + nearEnd * (LINE_AT_END - LINE));
  let current = ids[0];
  for (const id of ids) {
    const top = document.getElementById(id)?.getBoundingClientRect().top;
    if (top !== undefined && top <= line) current = id;
  }
  return current;
}

/**
 * Scrolls the page down to a section, and never sideways. scrollIntoView also
 * moves any scrollable box around the page; on an iPhone in Spanish, where the
 * header's tabs are wider than the screen, it shifted the page sideways.
 */
function scrollToSection(section: HTMLElement, behavior: ScrollBehavior) {
  const margin = parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
  window.scrollTo({
    top: section.getBoundingClientRect().top + window.scrollY - margin,
    left: 0,
    behavior,
  });
}

/** Moves focus to a section's heading without scrolling again. */
function focusHeading(section: HTMLElement) {
  const heading = section.querySelector<HTMLElement>('h2');
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
}

export function SectionMenu({
  sections,
  label,
  ready,
}: {
  sections: readonly Section[];
  label: string;
  /** True once every card has loaded: the page is its full height. */
  ready: boolean;
}) {
  const ids = sections.map((s) => s.id);
  const key = ids.join(' ');
  const [current, setCurrent] = useState(() => {
    const hash = window.location.hash.slice(1);
    return ids.includes(hash) ? hash : ids[0];
  });
  // While a clicked item's scroll runs, the observers wait: no flicker
  // through the sections passed on the way.
  const holding = useRef(false);
  // Where a click's scroll came to rest: the clicked section stays current
  // until the page moves from there (a section near the end may never reach
  // the line, and the bottom would otherwise hand the mark to the last one).
  const landed = useRef<number | null>(null);

  useEffect(() => {
    const list = key.split(' ');
    const look = () => {
      if (holding.current) return;
      if (landed.current !== null) {
        if (Math.abs(window.scrollY - landed.current) < 2) return;
        landed.current = null;
      }
      const next = currentSection(list);
      if (next) setCurrent(next);
    };
    const line = new IntersectionObserver(look, {
      rootMargin: `-${String(LINE * 100)}% 0px -${String(100 - LINE * 100)}% 0px`,
    });
    // Sections moving through the screen: near the end the line itself moves.
    const moving = new IntersectionObserver(look, { threshold: STEPS });
    for (const id of list) {
      const el = document.getElementById(id);
      if (el) {
        line.observe(el);
        moving.observe(el);
      }
    }
    // The page's end coming into view (or leaving it), for the bottom rule.
    const end = new IntersectionObserver(look);
    const last = document.getElementById(list.at(-1) ?? '');
    const sentinel = last?.parentElement?.lastElementChild;
    if (sentinel) end.observe(sentinel);
    return () => {
      line.disconnect();
      moving.disconnect();
      end.disconnect();
    };
  }, [key, ready]);

  // Opened at /setup#records: go there once the page is its full height.
  // A reload keeps the position the person had (useScrollRestore).
  const arrived = useRef(false);
  useEffect(() => {
    if (!ready || arrived.current) return;
    arrived.current = true;
    const hash = window.location.hash.slice(1);
    const target = key.split(' ').includes(hash) ? document.getElementById(hash) : null;
    if (!target || reloaded()) return;
    holding.current = true;
    scrollToSection(target, 'instant');
    requestAnimationFrame(() => {
      holding.current = false;
      landed.current = window.scrollY;
      setCurrent(hash);
    });
  }, [ready, key]);

  const go = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const target = document.getElementById(id);
    if (!target || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setCurrent(id);
    holding.current = true;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      holding.current = false;
      landed.current = window.scrollY;
      window.removeEventListener('scrollend', release);
    };
    window.addEventListener('scrollend', release);
    window.setTimeout(release, HOLD_MS);
    scrollToSection(target, reducedMotion() ? 'instant' : 'smooth');
    focusHeading(target);
    window.history.replaceState(window.history.state, '', `#${id}`);
  };

  return (
    <nav aria-label={label} className="hidden lg:sticky lg:top-6 lg:block">
      <ul className="flex flex-col gap-1">
        {sections.map((section) => (
          <li key={section.id}>
            <a
              href={`#${section.id}`}
              aria-current={current === section.id ? 'location' : undefined}
              onClick={(e) => {
                go(e, section.id);
              }}
              className="flex min-h-11 items-center rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-accent/10 hover:text-ink aria-[current=location]:bg-accent aria-[current=location]:font-semibold aria-[current=location]:text-accent-ink"
            >
              {section.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
