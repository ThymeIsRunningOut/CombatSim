import React, { useState } from 'react';

/**
 * Slider with a typed number box (and, for lengths / speeds, a second box in Unreal Units).
 * Drop-in for <input type="range">: `onChange` gets `{ target: { value } }` in the stat's own unit.
 *
 * Typed values commit on Enter / Tab / click away (Esc reverts, ↑ / ↓ step), so half-typed numbers never reach the sim.
 * They aren't rounded to the slider step and may go past the slider's max, unless `typedMax` sets a hard cap.
 */
interface SliderInputProps {
  min: number | string;
  max: number | string;
  step: number | string;
  value: number;
  onChange: (e: { target: { value: string } }) => void;
  className?: string;
  disabled?: boolean;
  /** Unit label after the box. */
  unit?: string;
  /** Lowest typed value (default: the slider's min). */
  typedMin?: number;
  /** Highest typed value (default: none; shares are always capped at the slider's max). */
  typedMax?: number;
  /** The stat is a 0–1 share: the box reads and takes percent. */
  percent?: boolean;
  /** Whole numbers only (counts). */
  integer?: boolean;
  /** Unreal Units per stat unit (100 for m and m/s): adds a UU box. */
  uuScale?: number;
  uuUnit?: string;
}

const tidy = (n: number) => Number(n.toFixed(6));

/** "120,000", "120000.0" and "1200 m" all parse; anything else is null. */
const parseTyped = (s: string): number | null => {
  const m = s.replace(/[,\s_]/g, '').match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)[^\d]*$/i);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) ? n : null;
};

const NumberBox: React.FC<{
  value: number; step: number; unit?: string; width: string; disabled?: boolean; title: string;
  onCommit: (n: number) => void;
}> = ({ value, step, unit, width, disabled, title, onCommit }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = parseTyped(draft);
    setDraft(null);
    if (n !== null && n !== tidy(value)) onCommit(n);
  };
  return (
    <span className="flex items-center gap-1 flex-shrink-0">
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        title={title}
        aria-label={title}
        value={draft ?? String(tidy(value))}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commit(); }
          else if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const base = (draft !== null ? parseTyped(draft) : null) ?? value;
            setDraft(null);
            onCommit(tidy(base + (e.key === 'ArrowUp' ? step : -step)));
          }
        }}
        className={`${width} bg-slate-900 border border-slate-700 focus:border-cyan-400 px-1.5 py-0.5 text-xs font-mono font-bold text-right text-slate-100 outline-none disabled:text-slate-600`}
      />
      {unit && <span className="text-[10px] font-mono text-slate-500">{unit}</span>}
    </span>
  );
};

export const SliderInput: React.FC<SliderInputProps> = ({
  min, max, step, value, onChange, className = '', disabled, unit, typedMin, typedMax, percent, integer, uuScale, uuUnit = 'UU',
}) => {
  const lo = typedMin ?? Number(min);
  const hi = typedMax ?? (percent ? Number(max) : Infinity);
  const st = Number(step);
  const commit = (n: number) => {
    const v = Math.max(lo, Math.min(hi, integer ? Math.round(n) : n));
    onChange({ target: { value: String(tidy(v)) } });
  };
  const k = percent ? 100 : 1;
  const range = (scale: number) => Number.isFinite(hi)
    ? `${tidy(lo * scale).toLocaleString()} to ${tidy(hi * scale).toLocaleString()}`
    : `${tidy(lo * scale).toLocaleString()} or more`;
  return (
    <div className={`flex items-center justify-end gap-2 w-full ${uuScale ? 'flex-wrap' : ''}`}>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={(e) => onChange(e)} className={`${className} flex-1 ${uuScale ? 'min-w-[7rem]' : 'min-w-0'}`} />
      <NumberBox value={value * k} step={st * k} unit={percent ? '%' : unit} width="w-16" disabled={disabled}
        title={`Type a value: ${range(k)}`} onCommit={(n) => commit(n / k)} />
      {uuScale && (
        <NumberBox value={value * uuScale} step={st * uuScale} unit={uuUnit} width="w-20" disabled={disabled}
          title={`Type a value in ${uuUnit}: ${range(uuScale)}`} onCommit={(n) => commit(n / uuScale)} />
      )}
    </div>
  );
};
