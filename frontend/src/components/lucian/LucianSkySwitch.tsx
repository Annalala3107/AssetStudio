// Lucian UX/UI Prompt #021 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#021
import './lucian-021.css';

interface LucianSkySwitchProps {
  isDark: boolean;
  onToggle: () => void;
  compact?: boolean;
}

export function LucianSkySwitch({ isDark, onToggle, compact = false }: LucianSkySwitchProps) {
  return (
    <div
      className={`ux u021${isDark ? ' is-night' : ''}${compact ? ' is-compact' : ''}`}
      title={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
    >
      <button
        className="u021-sw"
        type="button"
        role="switch"
        aria-checked={isDark}
        aria-label={isDark ? 'Chế độ tối (bấm để chuyển sang sáng)' : 'Chế độ sáng (bấm để chuyển sang tối)'}
        onClick={onToggle}
      >
        <span className="u021-halo" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="u021-stars" aria-hidden="true">
          <i style={{ left: '30px', top: '20px' }} />
          <i style={{ left: '58px', top: '56px', animationDelay: '-.6s', width: '3px', height: '3px' }} />
          <i style={{ left: '86px', top: '26px', animationDelay: '-1.2s' }} />
          <i style={{ left: '44px', top: '72px', animationDelay: '-1.8s', width: '3px', height: '3px' }} />
          <i style={{ left: '110px', top: '60px', animationDelay: '-.9s', width: '2px', height: '2px' }} />
          <i style={{ left: '20px', top: '46px', animationDelay: '-1.5s', width: '2px', height: '2px' }} />
        </span>
        <span className="u021-clouds" aria-hidden="true">
          <i />
          <i />
        </span>
        <span className="u021-knob" aria-hidden="true">
          <span className="u021-moon">
            <i />
            <i />
            <i />
          </span>
        </span>
      </button>
      {!compact && (
        <p className="u021-lab" aria-hidden="true">
          <span>
            Giao diện sáng<small>Day</small>
          </span>
          <span>
            Giao diện tối<small>Night</small>
          </span>
        </p>
      )}
    </div>
  );
}
