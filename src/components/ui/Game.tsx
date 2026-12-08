/**
 * Game UI building blocks — matched to the in-game Building pop-up (Dec 2026).
 * Styles live in src/index.css (.g-* classes) and the GAME_* palettes in tailwind.config.js.
 */
import React from 'react';
import { X } from 'lucide-react';

import crewPortraitUrl from '../../assets/ui/crew-portrait.webp';
import weaponTurretUrl from '../../assets/ui/weapon-turret.webp';
import ammoPackUrl from '../../assets/ui/ammo-pack.webp';
import deckGridUrl from '../../assets/ui/deck-grid.webp';
import creatureAetherfinUrl from '../../assets/ui/creature-aetherfin.webp';
import creatureDreadlotUrl from '../../assets/ui/creature-dreadlot.webp';
import creatureVeilfangsUrl from '../../assets/ui/creature-veilfangs.webp';
import creatureLeviarchUrl from '../../assets/ui/creature-leviarch.webp';

/** Game art from the pop-up mockup (resized). */
export const GAME_ART = {
  crewPortrait: crewPortraitUrl,
  weaponTurret: weaponTurretUrl,
  ammoPack: ammoPackUrl,
  deckGrid: deckGridUrl,
  creatureAetherfin: creatureAetherfinUrl,
  creatureDreadlot: creatureDreadlotUrl,
  creatureVeilfangs: creatureVeilfangsUrl,
  creatureLeviarch: creatureLeviarchUrl,
} as const;

/** Creature portraits by creature def id (cut-outs of the concept renders on transparent backgrounds). */
const CREATURE_PORTRAITS: Record<string, string> = {
  dreadlot: creatureDreadlotUrl,
  aetherfin: creatureAetherfinUrl,
  veilfangs: creatureVeilfangsUrl,
  thunder_leviarch: creatureLeviarchUrl,
};

/** Per-creature framing inside the round portrait (replaces the default 125% zoom). */
const CREATURE_PORTRAIT_FRAMING: Record<string, React.CSSProperties> = {
  thunder_leviarch: { transform: 'translate(-26%, -4%) scale(1.46)' }, // shifted left onto the face
};

const portraitBaseId = (defId: string): string | undefined =>
  CREATURE_PORTRAITS[defId] ? defId : Object.keys(CREATURE_PORTRAITS).find((k) => defId.startsWith(`${k}_`) || defId.startsWith(`${k}-`));

/** Portrait for a creature def id; clones ("dreadlot_…") reuse their base creature's art. */
export function creaturePortrait(defId: string | undefined): string | undefined {
  const base = defId ? portraitBaseId(defId) : undefined;
  return base ? CREATURE_PORTRAITS[base] : undefined;
}

/** Image framing for a creature's portrait, if it has a custom one. */
export function creaturePortraitFraming(defId: string | undefined): React.CSSProperties | undefined {
  const base = defId ? portraitBaseId(defId) : undefined;
  return base ? CREATURE_PORTRAIT_FRAMING[base] : undefined;
}

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

export type GameAccent = 'cyan' | 'gold' | 'purple' | 'green' | 'crimson' | 'muted';

/** Window / panel with the pop-up frame (2px dark outer frame + cyan hairline). */
export const GamePanel: React.FC<React.HTMLAttributes<HTMLDivElement> & { flat?: boolean }> = ({ flat, className, children, ...rest }) => (
  <div className={cx(flat ? 'g-panel-flat' : 'g-panel', className)} {...rest}>
    {children}
  </div>
);

/** Window title bar: uppercase centred title, optional square close button on the right. */
export const GameTitleBar: React.FC<{
  title: React.ReactNode;
  onClose?: () => void;
  left?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
}> = ({ title, onClose, left, right, className }) => (
  <div className={cx('flex items-stretch gap-0.5', className)}>
    <div className="g-titlebar flex-1 min-w-0 flex items-center gap-2 px-3 py-2">
      {left && <div className="flex items-center gap-2 flex-shrink-0">{left}</div>}
      <div className="flex-1 min-w-0 truncate text-center text-base">{title}</div>
      {right && <div className="flex items-center gap-2 flex-shrink-0">{right}</div>}
    </div>
    {onClose && (
      <button type="button" onClick={onClose} className="g-close w-10 flex-shrink-0" title="Close" aria-label="Close">
        <X className="w-5 h-5" />
      </button>
    )}
  </div>
);

/** Section header: "— LABEL ———————— right" with the second teal rule underneath. */
export const GameSectionHeader: React.FC<{
  label: React.ReactNode;
  right?: React.ReactNode;
  utility?: boolean;
  rule?: boolean;
  className?: string;
}> = ({ label, right, utility, rule = true, className }) => (
  <div className={cx('flex flex-col gap-1', className)}>
    <div className="flex items-center gap-2">
      <div className={cx('g-section flex-1 min-w-0', utility && 'g-section-utility')}>
        <span className="truncate">{label}</span>
      </div>
      {right && <div className="flex-shrink-0 text-[11px] font-mono text-cyan-400">{right}</div>}
    </div>
    {rule && !utility && <div className="g-section-rule" />}
  </div>
);

/** Hatched strip header (ASSIGN CREW / ASSIGN DRONES style). */
export const GameStrip: React.FC<{ children: React.ReactNode; accent?: 'cyan' | 'gold'; className?: string }> = ({ children, accent = 'cyan', className }) => (
  <div className={cx('g-strip px-2 py-1 text-xs', accent === 'gold' && 'g-strip-gold', className)}>{children}</div>
);

const ACCENT_BTN: Record<GameAccent, string> = {
  cyan: '',
  gold: 'g-btn-gold',
  purple: 'g-btn-purple',
  green: 'g-btn-green',
  crimson: 'g-btn-crimson',
  muted: 'g-btn-muted',
};

/** Chamfered outline button (AUTO ASSIGN style). `solid` fills it with the accent. */
export const GameButton: React.FC<React.ButtonHTMLAttributes<HTMLButtonElement> & { accent?: GameAccent; solid?: boolean; size?: 'xs' | 'sm' | 'md' }> = ({
  accent = 'cyan',
  solid,
  size = 'sm',
  className,
  children,
  type = 'button',
  ...rest
}) => (
  <button
    type={type}
    className={cx(
      'g-btn',
      ACCENT_BTN[accent],
      solid && 'g-btn-solid',
      size === 'xs' && 'px-1.5 py-0.5 text-[10px] [--g-chamfer:4px]',
      size === 'sm' && 'px-2.5 py-1 text-[11px]',
      size === 'md' && 'px-4 py-1.5 text-sm',
      className,
    )}
    {...rest}
  >
    {children}
  </button>
);

/** Stat bar card: icon + LABEL on the left, value on the right, flat green bar below. */
export const GameStatBar: React.FC<{
  label: React.ReactNode;
  value: number;
  max: number;
  icon?: React.ReactNode;
  valueText?: React.ReactNode;
  color?: string;
  className?: string;
}> = ({ label, value, max, icon, valueText, color, className }) => {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className={cx('g-bar-card', className)}>
      <div className="flex items-center justify-between gap-2 text-[11px] uppercase tracking-wide">
        <span className="flex items-center gap-1 text-white font-medium min-w-0 truncate">
          {icon}
          {label}
        </span>
        <span className="font-mono text-white flex-shrink-0">
          {valueText ?? (
            <>
              {Math.round(value)}
              <span className="text-slate-400">/{Math.round(max)}</span>
            </>
          )}
        </span>
      </div>
      <div className="g-bar-track mt-1">
        <div className="g-bar-fill" style={{ width: `${pct * 100}%`, ...(color ? { background: color } : null) }} />
      </div>
    </div>
  );
};

/** Square slot: empty "+" box, accent-outlined, or an item tile. */
export const GameSlot: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & { accent?: 'cyan' | 'gold' | 'purple' | 'empty' | 'item'; size?: number }
> = ({ accent = 'cyan', size = 40, className, style, children, type = 'button', ...rest }) => (
  <button
    type={type}
    className={cx(
      'g-slot relative flex-shrink-0',
      accent === 'gold' && 'g-slot-gold',
      accent === 'purple' && 'g-slot-purple',
      accent === 'empty' && 'g-slot-empty',
      accent === 'item' && 'g-slot-item',
      className,
    )}
    style={{ width: size, height: size, ...style }}
    {...rest}
  >
    {children}
  </button>
);

/** Round portrait (crew, creatures). */
export const GamePortrait: React.FC<{ src: string; alt: string; size?: number; hostile?: boolean; contain?: boolean; imgStyle?: React.CSSProperties; className?: string }> = ({ src, alt, size = 40, hostile, contain, imgStyle, className }) => (
  <div className={cx('g-portrait flex-shrink-0', hostile && 'g-portrait-hostile', className)} style={{ width: size, height: size }}>
    <img src={src} alt={alt} className={cx('w-full h-full', contain ? (imgStyle ? 'object-contain' : 'object-contain scale-125') : 'object-cover')} style={imgStyle} draggable={false} />
  </div>
);
