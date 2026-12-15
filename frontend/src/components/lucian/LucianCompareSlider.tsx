// Lucian UX/UI Prompt #060 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#060
import { useEffect, useRef } from 'react';
import './lucian-060.css';

interface LucianCompareSliderProps {
  beforeSrc: string;
  afterSrc: string;
  beforeLabel?: string;
  afterLabel?: string;
}

export function LucianCompareSlider({
  beforeSrc,
  afterSrc,
  beforeLabel = 'Ảnh gốc',
  afterLabel = 'Đã xử lý',
}: LucianCompareSliderProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const tagDRef = useRef<HTMLSpanElement>(null);
  const tagNRef = useRef<HTMLSpanElement>(null);
  const pctRef = useRef<HTMLDivElement>(null);
  const xRef = useRef(50);
  const rafRef = useRef(0);
  const dragRef = useRef(false);

  const applyPos = (v: number) => {
    const x = Math.max(0, Math.min(100, v));
    xRef.current = x;
    const root = rootRef.current;
    if (!root) return;
    root.style.setProperty('--x', `${x.toFixed(2)}%`);
    root.setAttribute('aria-valuenow', String(Math.round(100 - x)));
    root.setAttribute('aria-valuetext', `${afterLabel} ${Math.round(100 - x)}%`);
    if (pctRef.current) {
      pctRef.current.textContent = `${beforeLabel} ${Math.round(x)}% · ${afterLabel} ${100 - Math.round(x)}%`;
    }
    tagDRef.current?.classList.toggle('fade', x < 28);
    tagNRef.current?.classList.toggle('fade', x > 72);
  };

  const glide = (to: number) => {
    cancelAnimationFrame(rafRef.current);
    const rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (rm) {
      applyPos(to);
      return;
    }
    let vel = 0;
    const step = () => {
      if (!rootRef.current?.isConnected) return;
      const a = (to - xRef.current) * 0.14 - vel * 0.38;
      vel += a;
      applyPos(xRef.current + vel);
      if (Math.abs(to - xRef.current) > 0.05 || Math.abs(vel) > 0.05) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        applyPos(to);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  };

  const pctAt = (clientX: number) => {
    const root = rootRef.current;
    if (!root) return 50;
    const r = root.getBoundingClientRect();
    return ((clientX - r.left) / Math.max(1, r.width)) * 100;
  };

  useEffect(() => {
    applyPos(50);
    return () => cancelAnimationFrame(rafRef.current);
  }, [beforeSrc, afterSrc]);

  return (
    <div
      ref={rootRef}
      className="ux u060 checkerboard"
      tabIndex={0}
      role="slider"
      aria-label="So sánh trước và sau"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={50}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        dragRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add('drag');
        glide(pctAt(e.clientX));
      }}
      onPointerMove={(e) => {
        if (!dragRef.current) return;
        cancelAnimationFrame(rafRef.current);
        applyPos(pctAt(e.clientX));
      }}
      onPointerUp={(e) => {
        dragRef.current = false;
        e.currentTarget.classList.remove('drag');
      }}
      onPointerCancel={(e) => {
        dragRef.current = false;
        e.currentTarget.classList.remove('drag');
      }}
      onDoubleClick={() => glide(50)}
      onKeyDown={(e) => {
        const d = e.key === 'ArrowRight' ? 5 : e.key === 'ArrowLeft' ? -5 : 0;
        if (e.key === 'Home') {
          e.preventDefault();
          glide(0);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          glide(100);
          return;
        }
        if (d) {
          e.preventDefault();
          glide(xRef.current + d);
        }
      }}
    >
      <div className="u060-l u060-day" aria-hidden="true">
        <img src={beforeSrc} alt={beforeLabel} draggable={false} />
      </div>
      <div className="u060-l u060-night checkerboard" aria-hidden="true">
        <img src={afterSrc} alt={afterLabel} draggable={false} />
      </div>
      <span className="u060-line" aria-hidden="true" />
      <span className="u060-hd" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M9 6l-5 6 5 6M15 6l5 6-5 6" />
        </svg>
      </span>
      <span ref={tagDRef} className="u060-tag d" aria-hidden="true">
        {beforeLabel}
      </span>
      <span ref={tagNRef} className="u060-tag n" aria-hidden="true">
        {afterLabel}
      </span>
      <div ref={pctRef} className="u060-cap" aria-hidden="true">
        {beforeLabel} 50% · {afterLabel} 50%
      </div>
    </div>
  );
}
