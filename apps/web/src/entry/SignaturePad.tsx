// Drawing a signature with a finger. Stored as SVG path data (M/L commands in a
// fixed 600×200 box), not an image: small, exact, and safe to render anywhere.
import { SIGNATURE_VIEWBOX } from '@app/shared/locale';
import { useId, useLayoutEffect, useRef } from 'react';

const { width: W, height: H } = SIGNATURE_VIEWBOX;
/** Points closer than this (in box units) add nothing visible and only bloat the path. */
const MIN_STEP = 1.5;

export function SignaturePad({
  label,
  hint,
  clearLabel,
  value,
  onChange,
  invalid,
}: {
  label: string;
  hint: string;
  clearLabel: string;
  value: string;
  onChange: (path: string) => void;
  invalid?: boolean;
}) {
  const id = useId();
  const svg = useRef<SVGSVGElement>(null);
  const path = useRef(value);
  const last = useRef<{ x: number; y: number } | null>(null);
  // Strokes append to the latest path, including one cleared by the parent.
  useLayoutEffect(() => {
    path.current = value;
  }, [value]);

  const toBox = (e: React.PointerEvent) => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));
    return {
      x: clamp(((e.clientX - rect.left) / rect.width) * W, W),
      y: clamp(((e.clientY - rect.top) / rect.height) * H, H),
    };
  };
  const fmt = (p: { x: number; y: number }) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;

  /** The pointer drawing the current stroke, if any. */
  const stroke = useRef<number | null>(null);
  const endStroke = (e: React.PointerEvent) => {
    if (stroke.current === e.pointerId) stroke.current = null;
  };

  const extend = (command: 'M' | 'L', p: { x: number; y: number }) => {
    const next = `${path.current}${path.current ? ' ' : ''}${command}${fmt(p)}`;
    path.current = next;
    last.current = p;
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p id={`${id}-label`} className="text-sm font-medium">
            {label}
          </p>
          <p id={`${id}-hint`} className="text-sm text-ink-muted">
            {hint}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            last.current = null;
            onChange('');
          }}
          className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-accent hover:bg-surface"
        >
          {clearLabel}
        </button>
      </div>
      <svg
        ref={svg}
        role="img"
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-hint`}
        viewBox={`0 0 ${W} ${H}`}
        className={`aspect-[3/1] w-full touch-none rounded-(--radius-control) border bg-surface ${invalid ? 'border-danger' : 'border-field'}`}
        // The stroke in progress is tracked here, not by asking the browser about
        // pointer capture: WebKit (every iPhone) answers that differently.
        // Capture is still requested, so a stroke continues past the edge.
        onPointerDown={(e) => {
          const p = toBox(e);
          if (!p || stroke.current !== null) return;
          e.preventDefault();
          stroke.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Capture is a refinement; drawing works without it.
          }
          extend('M', p);
        }}
        onPointerMove={(e) => {
          if (stroke.current !== e.pointerId) return;
          const p = toBox(e);
          const prev = last.current;
          if (!p || (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < MIN_STEP)) return;
          extend('L', p);
        }}
        onPointerUp={endStroke}
        onPointerCancel={endStroke}
        onLostPointerCapture={endStroke}
      >
        <line x1="30" y1={H - 40} x2={W - 30} y2={H - 40} className="stroke-line" strokeWidth="2" />
        <path
          d={value || undefined}
          fill="none"
          className="stroke-ink"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
