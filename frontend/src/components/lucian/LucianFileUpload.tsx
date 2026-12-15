// Lucian UX/UI Prompt #432 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#432
import { useEffect, useRef } from 'react';
import './lucian-432.css';

interface LucianFileUploadProps {
  onFileSelected: (file: File) => void;
  title?: string;
  subtitle?: string;
  accept?: string;
}

const EXT_COLORS: Record<string, string> = {
  pdf: '#E5484D',
  png: '#8E4EC6',
  jpg: '#0090FF',
  jpeg: '#0090FF',
  webp: '#14B8A6',
  doc: '#2B63D9',
  docx: '#2B63D9',
  zip: '#C27A12',
};

function fmtSize(b: number): string {
  return b < 1048576 ? `${Math.max(1, Math.round(b / 1024))}KB` : `${(b / 1048576).toFixed(1)}MB`;
}

export function LucianFileUpload({
  onFileSelected,
  title = 'Kéo thả ảnh PNG / JPG / WEBP vào đây',
  subtitle = 'hoặc chọn file từ máy · tối đa 20 MB',
  accept = 'image/*',
}: LucianFileUploadProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  const nmRef = useRef<HTMLParagraphElement>(null);
  const tagRef = useRef<SVGRectElement>(null);
  const tagTRef = useRef<SVGTextElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const liveRef = useRef<HTMLParagraphElement>(null);
  const busyRef = useRef(false);
  const dragDepthRef = useRef(0);
  const rafRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  const handleFile = (f: File | undefined) => {
    const root = rootRef.current;
    const ring = ringRef.current;
    const nm = nmRef.current;
    const tag = tagRef.current;
    const tagT = tagTRef.current;
    const live = liveRef.current;
    if (!root || !ring || !nm || !tag || !tagT || !live || busyRef.current || !f) return;

    busyRef.current = true;
    const rm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ext = (/\.([a-z0-9]+)$/i.exec(f.name)?.[1] || 'img').toLowerCase();
    tag.style.setProperty('--c', EXT_COLORS[ext] || '#6B7280');
    tagT.textContent = ext.slice(0, 4).toUpperCase();
    root.classList.remove('is-done', 'is-out', 'is-err', 'is-drag');
    root.classList.add('is-up');
    ring.style.strokeDashoffset = '289';
    const tooBig = f.size > 20 * 1024 * 1024;
    nm.textContent = '';
    const nameSpan = document.createTextNode(`${f.name} `);
    const small = document.createElement('small');
    small.textContent = '· 0%';
    nm.appendChild(nameSpan);
    nm.appendChild(small);

    const t0 = performance.now() + (rm ? 0 : 120);
    const dur = rm ? 120 : 480;
    cancelAnimationFrame(rafRef.current);

    const step = (now: number) => {
      if (!root.isConnected) return;
      const k = Math.max(0, Math.min(1, (now - t0) / dur));
      let e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      if (tooBig) e = Math.min(e, 0.18);
      ring.style.strokeDashoffset = (289 * (1 - e)).toFixed(1);
      small.textContent = `· ${Math.round(e * 100)}%`;
      if (k < 1) {
        rafRef.current = requestAnimationFrame(step);
        return;
      }
      if (tooBig) {
        root.classList.add('is-err');
        small.textContent = '· Quá 20 MB';
        live.textContent = 'File quá 20 MB';
      } else {
        root.classList.add('is-done');
        small.textContent = `· ${fmtSize(f.size)}`;
        live.textContent = `${f.name} đã tải`;
        const doneTimer = window.setTimeout(() => {
          if (root.isConnected) onFileSelected(f);
        }, rm ? 60 : 280);
        timersRef.current.push(doneTimer);
      }

      const outTimer = window.setTimeout(() => {
        if (!root.isConnected) return;
        root.classList.add('is-out');
        const resetTimer = window.setTimeout(() => {
          if (!root.isConnected) return;
          root.classList.remove('is-up', 'is-done', 'is-out', 'is-err');
          busyRef.current = false;
        }, 350);
        timersRef.current.push(resetTimer);
      }, rm ? 400 : 850);
      timersRef.current.push(outTimer);
    };

    rafRef.current = requestAnimationFrame(step);
  };

  return (
    <div ref={rootRef} className="ux u432">
      <div
        className="u432-dz"
        tabIndex={0}
        role="button"
        aria-label={title}
        onClick={(e) => {
          if (!busyRef.current && e.target !== fileRef.current) fileRef.current?.click();
        }}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !busyRef.current) {
            e.preventDefault();
            fileRef.current?.click();
          }
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          dragDepthRef.current += 1;
          if (!busyRef.current) rootRef.current?.classList.add('is-drag');
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={() => {
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (!dragDepthRef.current) rootRef.current?.classList.remove('is-drag');
        }}
        onDrop={(e) => {
          e.preventDefault();
          dragDepthRef.current = 0;
          rootRef.current?.classList.remove('is-drag');
          if (e.dataTransfer?.files?.length) handleFile(e.dataTransfer.files[0]);
        }}
      >
        <div className="u432-idle">
          <span className="u432-ar" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M12 16V5M7 9.5 12 4.5l5 5" />
              <path d="M5 15v2.5A2.5 2.5 0 0 0 7.5 20h9a2.5 2.5 0 0 0 2.5-2.5V15" />
            </svg>
          </span>
          <b>{title}</b>
          <b aria-hidden="true">Thả để nạp ảnh</b>
          <small>
            <button
              type="button"
              className="u432-br"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                if (!busyRef.current) fileRef.current?.click();
              }}
            >
              Chọn file
            </button>{' '}
            {subtitle}
          </small>
        </div>

        <div className="u432-up" aria-hidden="true">
          <div className="u432-st">
            <svg className="u432-ring" viewBox="0 0 100 100">
              <circle className="tk" cx="50" cy="50" r="46" />
              <circle ref={ringRef} className="pg" cx="50" cy="50" r="46" />
            </svg>
            <svg className="u432-doc" viewBox="0 0 50 62">
              <path
                className="pp"
                d="M6 1h26l15 15v39a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6V7a6 6 0 0 1 6-6z"
              />
              <path className="fd" d="M32 1v10a5 5 0 0 0 5 5h10z" />
              <rect className="ln" x="9" y="22" width="24" height="3" rx="1.5" />
              <rect className="ln" x="9" y="29" width="30" height="3" rx="1.5" />
              <rect ref={tagRef} className="tg" x="-4" y="40" width="28" height="14" rx="3.5" />
              <text ref={tagTRef} x="10" y="50" textAnchor="middle">
                PNG
              </text>
            </svg>
            <span className="u432-ok">
              <svg viewBox="0 0 24 24">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            </span>
          </div>
          <p ref={nmRef} className="u432-nm" />
        </div>

        <input
          ref={fileRef}
          className="u432-file"
          type="file"
          accept={accept}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <p ref={liveRef} className="u432-live" role="status" />
    </div>
  );
}
