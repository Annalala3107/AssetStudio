import { useEffect, useRef, useState } from 'react';
import { Lasso, Magnet, Pentagon } from 'lucide-react';

export type LassoMode = 'lasso_free' | 'lasso_poly' | 'lasso_magnetic';

interface PhotopeaLassoMenuProps {
  activeMode: LassoMode;
  isToolActive: boolean;
  onSelectMode: (mode: LassoMode) => void;
  align?: 'right' | 'down';
}

const LASSO_OPTIONS: {
  id: LassoMode;
  label: string;
  desc: string;
  shortcut: string;
  Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}[] = [
  {
    id: 'lasso_free',
    label: 'Chọn vùng tự do',
    desc: 'Kéo chuột vẽ đường chọn',
    shortcut: 'L',
    Icon: Lasso,
  },
  {
    id: 'lasso_poly',
    label: 'Chọn vùng theo nét',
    desc: 'Click từng đỉnh góc cạnh',
    shortcut: 'L',
    Icon: Pentagon,
  },
  {
    id: 'lasso_magnetic',
    label: 'Chọn vùng nhanh',
    desc: 'Nam châm tự hít mép ảnh',
    shortcut: 'L',
    Icon: Magnet,
  },
];

export function PhotopeaLassoMenu({
  activeMode,
  isToolActive,
  onSelectMode,
  align = 'right',
}: PhotopeaLassoMenuProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const current = LASSO_OPTIONS.find((o) => o.id === activeMode) || LASSO_OPTIONS[0];
  const ActiveIcon = current.Icon;

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative w-full">
      <button
        type="button"
        aria-label={`${current.label} (${current.shortcut}) — nhấn chuột phải hoặc mũi tên để đổi kiểu chọn`}
        aria-pressed={isToolActive}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${current.label} (L) — bấm lại hoặc chuột phải để đổi kiểu`}
        onClick={() => {
          if (isToolActive) {
            setOpen((v) => !v);
          } else {
            onSelectMode(activeMode);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setOpen((v) => !v);
        }}
        className={`${
          isToolActive ? 'studio-btn-primary' : 'studio-btn-secondary'
        } relative w-full min-h-[44px] py-2 px-2 flex flex-col items-center justify-center gap-0.5 text-[10px]`}
      >
        <ActiveIcon className="w-4 h-4" aria-hidden={true} />
        <span className="truncate max-w-full leading-tight">
          {activeMode === 'lasso_free' ? 'Tự do' : activeMode === 'lasso_poly' ? 'Theo nét' : 'Nhanh'}
        </span>
        {/* Photopea-style tiny corner triangle flyout indicator */}
        <span
          aria-hidden="true"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((v) => !v);
          }}
          className="absolute right-0.5 bottom-0.5 w-3.5 h-3.5 flex items-end justify-end p-0.5 rounded cursor-pointer"
        >
          <span
            className="block w-0 h-0"
            style={{
              borderStyle: 'solid',
              borderWidth: '0 0 5px 5px',
              borderColor: 'transparent transparent currentColor transparent',
              opacity: 0.85,
            }}
          />
        </span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Chọn công cụ vùng chọn"
          className={`absolute z-50 w-60 rounded-xl p-1.5 border ${
            align === 'right'
              ? 'left-0 xl:left-full top-full xl:top-0 mt-1.5 xl:mt-0 xl:ml-2'
              : 'left-0 top-full mt-1.5'
          }`}
          style={{
            background: 'var(--ux-surface)',
            borderColor: 'var(--ux-line-2)',
            boxShadow: '0 18px 40px -16px var(--ux-shadow-strong)',
          }}
        >
          {LASSO_OPTIONS.map(({ id, label, desc, shortcut, Icon }) => {
            const selected = id === activeMode;
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                onClick={() => {
                  onSelectMode(id);
                  setOpen(false);
                }}
                className="w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition cursor-pointer"
                style={{
                  background: selected ? 'var(--ux-accent-soft)' : 'transparent',
                  color: selected ? 'var(--ux-ink)' : 'var(--ux-ink-2)',
                }}
                onMouseEnter={(e) => {
                  if (!selected) e.currentTarget.style.background = 'var(--ux-surface-2)';
                }}
                onMouseLeave={(e) => {
                  if (!selected) e.currentTarget.style.background = 'transparent';
                }}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className="w-4 h-4 shrink-0"
                    aria-hidden={true}
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-semibold leading-tight">{label}</span>
                    <span className="block text-[10.5px] studio-muted leading-tight mt-0.5">
                      {desc}
                    </span>
                  </span>
                </span>
                <kbd
                  className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0"
                  style={{
                    background: 'var(--ux-surface-3)',
                    color: 'var(--ux-ink-2)',
                  }}
                >
                  {shortcut}
                </kbd>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
