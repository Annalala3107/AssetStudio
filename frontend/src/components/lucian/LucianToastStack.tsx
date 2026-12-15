// Lucian UX/UI Prompt #070 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#070
import { useEffect, useRef, useState } from 'react';
import './lucian-070.css';

export type ToastKind = 'ok' | 'err' | 'info' | 'wait';

export interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  subtitle?: string;
}

interface LucianToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

const DUR = 4200;

const KIND_COLOR: Record<ToastKind, string> = {
  ok: 'var(--ux-mint)',
  err: 'var(--ux-danger)',
  info: 'var(--ux-accent)',
  wait: 'var(--ux-warn)',
};

function ToastIcon({ kind }: { kind: ToastKind }) {
  if (kind === 'ok') {
    return (
      <svg viewBox="0 0 18 18">
        <path d="M4 9.4l3.2 3.2L14 5.6" />
      </svg>
    );
  }
  if (kind === 'err') {
    return (
      <svg viewBox="0 0 18 18">
        <path d="M9 5v5M9 13h.01" />
      </svg>
    );
  }
  if (kind === 'info') {
    return (
      <svg viewBox="0 0 18 18">
        <path d="M3.5 4.5h11v7h-6l-3 2.5v-2.5h-2z" />
      </svg>
    );
  }
  return <i />;
}

export function LucianToastStack({ toasts, onDismiss }: LucianToastStackProps) {
  const [open, setOpen] = useState(false);
  const [leavingMap, setLeavingMap] = useState<Record<string, number | 0>>({});
  const zoneRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const remainingRef = useRef<Record<string, number>>({});
  const leavingRef = useRef<Set<string>>(new Set());
  const timersRef = useRef<number[]>([]);
  const dragRef = useRef<Record<string, { sx: number; dx: number }>>({});
  const openRef = useRef(open);
  openRef.current = open;
  const toastsRef = useRef(toasts);
  toastsRef.current = toasts;
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const triggerRemove = (id: string, dir = 0) => {
    if (leavingRef.current.has(id)) return;
    leavingRef.current.add(id);
    setLeavingMap((m) => ({ ...m, [id]: dir }));
    const tid = window.setTimeout(() => {
      delete remainingRef.current[id];
      leavingRef.current.delete(id);
      setLeavingMap((m) => {
        const copy = { ...m };
        delete copy[id];
        return copy;
      });
      onDismissRef.current(id);
    }, 380);
    timersRef.current.push(tid);
  };

  useEffect(() => {
    toasts.forEach((t) => {
      if (remainingRef.current[t.id] === undefined) {
        remainingRef.current[t.id] = t.kind === 'wait' ? Infinity : DUR;
      }
    });
  }, [toasts]);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      const dt = now - last;
      last = now;
      if (!openRef.current) {
        const cur = toastsRef.current;
        if (cur.length > 0) {
          const top = cur[0];
          const rem = remainingRef.current[top.id];
          if (rem !== undefined && rem !== Infinity && !leavingRef.current.has(top.id)) {
            const nextRem = rem - dt;
            remainingRef.current[top.id] = nextRem;
            const el = itemRefs.current[top.id];
            if (el) {
              el.style.setProperty('--left', Math.max(0, nextRem / DUR).toFixed(3));
            }
            if (nextRem <= 0) {
              triggerRemove(top.id, 0);
            }
          }
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  if (toasts.length === 0) return null;

  const latestTitle = toasts[0]?.title || '';

  return (
    <div className="ux u070">
      <div
        ref={zoneRef}
        className="u070-zone"
        role="region"
        aria-label="Thông báo"
        tabIndex={-1}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') setOpen(true);
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse' && !zoneRef.current?.contains(document.activeElement)) {
            setOpen(false);
          }
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!zoneRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
        }}
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest('button') && toasts.length > 1) {
            setOpen((v) => !v);
          }
        }}
      >
        {toasts.map((t, i) => {
          const isBack = !open && i > 0;
          const isLeaving = t.id in leavingMap;
          const leaveDir = leavingMap[t.id] || 0;
          const yOffset = open ? -(i * 74) : -(i * 12);
          const scale = open ? 1 : Number((1 - i * 0.055).toFixed(3));
          const opacity = open ? 1 : i > 2 ? 0 : 1;

          return (
            <div
              key={t.id}
              ref={(el) => {
                itemRefs.current[t.id] = el;
              }}
              className={`u070-t${isBack ? ' back' : ''}${isLeaving ? ' leave' : ''}${
                isLeaving && leaveDir !== 0 ? ' side' : ''
              }`}
              style={
                {
                  '--c': KIND_COLOR[t.kind],
                  '--y': `${yOffset}px`,
                  '--s': scale,
                  '--o': opacity,
                  '--dir': leaveDir || 1,
                  zIndex: 50 - i,
                } as React.CSSProperties
              }
              role={t.kind === 'err' ? 'alert' : 'status'}
              onPointerDown={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                dragRef.current[t.id] = { sx: e.clientX, dx: 0 };
                e.currentTarget.setPointerCapture(e.pointerId);
                e.currentTarget.classList.add('drag');
              }}
              onPointerMove={(e) => {
                const st = dragRef.current[t.id];
                if (!st) return;
                st.dx = e.clientX - st.sx;
                e.currentTarget.style.setProperty('--dx', `${st.dx}px`);
                e.currentTarget.style.setProperty(
                  '--o',
                  String(Math.max(0.2, 1 - Math.abs(st.dx) / 260)),
                );
              }}
              onPointerUp={(e) => {
                const st = dragRef.current[t.id];
                if (!st) return;
                delete dragRef.current[t.id];
                e.currentTarget.classList.remove('drag');
                if (Math.abs(st.dx) > 90) {
                  triggerRemove(t.id, st.dx > 0 ? 1 : -1);
                } else {
                  e.currentTarget.style.setProperty('--dx', '0px');
                }
              }}
              onPointerCancel={(e) => {
                delete dragRef.current[t.id];
                e.currentTarget.classList.remove('drag');
                e.currentTarget.style.setProperty('--dx', '0px');
              }}
            >
              <span className="u070-ic" aria-hidden="true">
                <ToastIcon kind={t.kind} />
              </span>
              <span className="u070-tx">
                <b>{t.title}</b>
                {t.subtitle && <small>{t.subtitle}</small>}
              </span>
              <button
                className="u070-x"
                type="button"
                aria-label="Đóng thông báo"
                onClick={() => triggerRemove(t.id, 0)}
              >
                <svg viewBox="0 0 14 14">
                  <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
                </svg>
              </button>
              <span className="u070-bar" aria-hidden="true" />
            </div>
          );
        })}
        <div className="u070-live" aria-live="polite">
          {latestTitle}
        </div>
      </div>
    </div>
  );
}
