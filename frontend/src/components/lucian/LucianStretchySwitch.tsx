// Lucian UX/UI Prompt #013 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#013
import { useEffect, useId, useRef, useState } from 'react';
import './lucian-013.css';

interface LucianStretchySwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hintOff?: string;
  hintOn?: string;
}

export function LucianStretchySwitch({
  checked,
  onChange,
  label,
  hintOff,
  hintOn,
}: LucianStretchySwitchProps) {
  const labId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const swRef = useRef<HTMLButtonElement>(null);
  const knobRef = useRef<HTMLSpanElement>(null);
  const skipClickRef = useRef(false);
  const dragRef = useRef<{ x: number; moved: boolean; start: number } | null>(null);
  const stretchTimerRef = useRef<number | null>(null);
  const [stretching, setStretching] = useState(false);

  useEffect(() => {
    return () => {
      if (stretchTimerRef.current !== null) {
        window.clearTimeout(stretchTimerRef.current);
      }
    };
  }, []);

  const triggerSet = (next: boolean) => {
    onChange(next);
    const rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!rm) {
      setStretching(true);
      if (stretchTimerRef.current !== null) window.clearTimeout(stretchTimerRef.current);
      stretchTimerRef.current = window.setTimeout(() => setStretching(false), 170);
    }
  };

  const endDrag = () => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    rootRef.current?.classList.remove('is-drag');
    const knob = knobRef.current;
    const x = parseFloat(knob?.style.left || (checked ? '72' : '8'));
    if (knob) {
      knob.style.left = '';
      knob.style.width = '';
    }
    if (d.moved) {
      triggerSet(x > 40);
      skipClickRef.current = true;
    }
  };

  return (
    <div
      ref={rootRef}
      className={`ux u013${checked ? ' is-on' : ''}${stretching ? ' is-stretch' : ''}`}
    >
      <div className="u013-txt" onClick={() => triggerSet(!checked)}>
        <b id={labId} className="u013-lab">
          {label}
        </b>
        {(hintOff || hintOn) && (
          <span className="u013-sub" aria-live="polite">
            <span>{hintOff ?? 'Đang tắt'}</span>
            <span>{hintOn ?? 'Đang bật'}</span>
          </span>
        )}
      </div>
      <div className="u013-slot">
        <button
          ref={swRef}
          className="u013-sw"
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={labId}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            dragRef.current = { x: e.clientX, moved: false, start: checked ? 72 : 8 };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const drag = dragRef.current;
            const sw = swRef.current;
            const knob = knobRef.current;
            if (!drag || !sw || !knob) return;
            const k = sw.getBoundingClientRect().width / sw.offsetWidth || 1;
            const dx = (e.clientX - drag.x) / k;
            if (Math.abs(dx) > 4) drag.moved = true;
            if (!drag.moved) return;
            rootRef.current?.classList.add('is-drag');
            const x = Math.max(8, Math.min(72, drag.start + dx));
            knob.style.left = `${x}px`;
            knob.style.width = `${60 + Math.min(18, Math.abs(dx) * 0.25)}px`;
          }}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onClick={() => {
            if (skipClickRef.current) {
              skipClickRef.current = false;
              return;
            }
            triggerSet(!checked);
          }}
        >
          <span ref={knobRef} className="u013-knob" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path className="u013-x" d="M7.5 7.5l9 9M16.5 7.5l-9 9" />
              <path className="u013-v" d="M5.5 12.5l4.5 4.5 8.5-9" />
            </svg>
          </span>
        </button>
      </div>
    </div>
  );
}
