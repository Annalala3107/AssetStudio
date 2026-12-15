// Lucian UX/UI Prompt #039 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#039
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import './lucian-039.css';

export interface PillTabItem {
  id: string;
  label: string;
  icon?: ReactNode;
}

interface LucianPillTabsProps {
  items: PillTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  compact?: boolean;
}

export function LucianPillTabs({
  items,
  activeId,
  onChange,
  ariaLabel,
  compact = false,
}: LucianPillTabsProps) {
  const pillRef = useRef<HTMLSpanElement>(null);
  const tablistRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const hasMountedRef = useRef(false);

  const curIdx = Math.max(
    0,
    items.findIndex((it) => it.id === activeId),
  );

  const movePill = (animate: boolean) => {
    const pill = pillRef.current;
    const t = tabRefs.current[curIdx];
    if (!pill || !t) return;
    if (!animate) pill.style.transition = 'none';
    pill.style.setProperty('--x', `${t.offsetLeft}px`);
    pill.style.setProperty('--w', `${t.offsetWidth}px`);
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = '';
    }
  };

  useLayoutEffect(() => {
    movePill(hasMountedRef.current);
    hasMountedRef.current = true;
  }, [curIdx, items.length, compact]);

  useEffect(() => {
    const el = tablistRef.current;
    if (!el) return;
    const onResize = () => movePill(false);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(el);
    window.addEventListener('resize', onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [curIdx, items.length]);

  const select = (idx: number, focus: boolean) => {
    const target = items[idx];
    if (!target) return;
    if (focus) tabRefs.current[idx]?.focus();
    onChange(target.id);
  };

  return (
    <div className={`ux u039${compact ? ' is-compact' : ''}`}>
      <div ref={tablistRef} className="u039-tabs" role="tablist" aria-label={ariaLabel}>
        <span ref={pillRef} className="u039-pill" aria-hidden="true" />
        {items.map((item, i) => {
          const isSelected = i === curIdx;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[i] = el;
              }}
              className="u039-tab"
              type="button"
              role="tab"
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => select(i, false)}
              onKeyDown={(e) => {
                const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                if (d) {
                  e.preventDefault();
                  select((i + d + items.length) % items.length, true);
                }
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
