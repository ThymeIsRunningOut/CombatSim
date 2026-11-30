import React, { useEffect, useRef, useState } from 'react';
import { STAT_HELP } from '../data/statHelp';

/**
 * Tiny "?" next to a stat label: click to open a short explanation, click again / outside or press Esc to close.
 * Pass `k` (a key from STAT_HELP) or the text directly. Renders nothing when there is no text.
 */
export const StatHelp: React.FC<{ k?: string; text?: string }> = ({ k, text }) => {
  const body = text ?? (k ? STAT_HELP[k] : undefined);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (!body) return null;
  return (
    <span ref={ref} className="relative inline-flex align-middle ml-1">
      <button
        type="button"
        aria-label="What is this?"
        aria-expanded={open}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}
        className={`w-3.5 h-3.5 rounded-full border text-[9px] leading-none font-bold flex items-center justify-center transition-colors ${
          open ? 'border-cyan-400 text-cyan-300' : 'border-slate-600 text-slate-500 hover:text-cyan-300 hover:border-cyan-400'
        }`}
      >
        ?
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute left-0 top-full mt-1 z-50 w-60 rounded-md border border-slate-700 bg-slate-900 p-2 text-[11px] leading-snug font-sans font-normal normal-case tracking-normal text-slate-200 shadow-xl whitespace-normal text-left"
        >
          {body}
        </span>
      )}
    </span>
  );
};

export default StatHelp;
