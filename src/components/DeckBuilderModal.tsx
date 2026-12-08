/**
 * Building Mode (Dec 2026), after the in-game Building Mode screen: the Behemoth seen from above with the build grid
 * on its flight deck (bow on the left, as in the game). Pick a building card at the bottom, move over the deck and
 * click to place it; R rotates it clockwise, right-click cancels. Click a placed building to select it, then move,
 * rotate or remove it (bin, or Delete). Esc exits. Edits go straight to the engine; the app saves the layout (onChanged).
 *
 * Screen ↔ grid: the deck is shown with the bow on the left, i.e. the grid turned 180°:
 * screen column = DECK_COLS − 1 − col, screen row = DECK_ROWS − 1 − row (port at the bottom). A half-turn keeps
 * rotation direction, so a clockwise grid rotation is clockwise on screen too.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { RotateCw, Trash2, Move, Home, Briefcase, Zap, HeartHandshake } from 'lucide-react';
import { SimulationEngine } from '../engine/simulation';
import { BuildingDef, BuildingSlot } from '../types/combat';
import { DECK_COLS, DECK_ROWS, footprint, slotCells, canPlaceBuilding, isDeckCell } from '../engine/deckGrid';
import { buildingRole } from '../engine/crewRoster';
import { hashString } from '../data/crewTraits';
import deckTopdownUrl from '../assets/ui/deck-topdown.webp';
import bldHousingUrl from '../assets/ui/buildings/bld-housing.webp';
import bldEnergyUrl from '../assets/ui/buildings/bld-energy.webp';
import bldJob1Url from '../assets/ui/buildings/bld-job1.webp';
import bldJob2Url from '../assets/ui/buildings/bld-job2.webp';
import bldJob3Url from '../assets/ui/buildings/bld-job3.webp';
import bldJob4Url from '../assets/ui/buildings/bld-job4.webp';
import bldJob5Url from '../assets/ui/buildings/bld-job5.webp';

/* Deck art geometry (deck-topdown.webp, 1500 × 540, cut from the game's Building Mode): the grid's top-left
   corner and one cell, in image pixels. */
const IMG_W = 1500, IMG_H = 540, IMG_GRID_X = 311, IMG_GRID_Y = 146, IMG_CELL = 34.5;

const CAT_COLOR: Record<string, string> = { housing: '#2FC372', job: '#0063D6', energy: '#D6A019', service: '#A64DFF' };
const catOf = (b: BuildingDef) => (b.category && CAT_COLOR[b.category] ? b.category : buildingRole(b) ?? 'job');
const JOB_ART = [bldJob1Url, bldJob2Url, bldJob3Url, bldJob4Url, bldJob5Url];
const artOf = (b: BuildingDef) => (catOf(b) === 'housing' ? bldHousingUrl : catOf(b) === 'energy' ? bldEnergyUrl : JOB_ART[hashString(b.id) % JOB_ART.length]);

const GROUPS: Array<{ id: string; label: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'housing', label: 'Housing', Icon: Home },
  { id: 'job', label: 'Workplaces', Icon: Briefcase },
  { id: 'energy', label: 'Energy', Icon: Zap },
  { id: 'service', label: 'Services', Icon: HeartHandshake },
];

/** Grid cell → screen cell (bow on the left). */
const toScreen = (c: number, r: number) => [DECK_COLS - 1 - c, DECK_ROWS - 1 - r] as const;

const MiniFootprint: React.FC<{ buildingId: string; color: string; rotation?: number }> = ({ buildingId, color, rotation = 0 }) => {
  const cells = footprint(buildingId, rotation);
  const w = Math.max(...cells.map((c) => c[0])) + 1, h = Math.max(...cells.map((c) => c[1])) + 1;
  const s = 7;
  // shown as on the deck (turned 180°)
  return (
    <svg width={w * s} height={h * s} className="flex-shrink-0">
      {cells.map(([c, r]) => <rect key={`${c},${r}`} x={(w - 1 - c) * s + 0.5} y={(h - 1 - r) * s + 0.5} width={s - 1} height={s - 1} fill={color} />)}
    </svg>
  );
};

export const DeckBuilderModal: React.FC<{
  engine: SimulationEngine;
  buildings: BuildingDef[];
  onClose: () => void;
  onChanged: () => void;
  onResetDefault: () => void;
}> = ({ engine, buildings, onClose, onChanged, onResetDefault }) => {
  const [, setTick] = useState(0);
  const [group, setGroup] = useState('housing');
  const [placing, setPlacing] = useState<string | null>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rotation, setRotation] = useState(0);
  // Where a picked-up building was grabbed (cell offset from its origin), so it stays under the cursor until rotated
  const [grab, setGrab] = useState<{ dc: number; dr: number; rot: number } | null>(null);
  const [hover, setHover] = useState<{ col: number; row: number } | null>(null); // grid cell
  const [notice, setNotice] = useState<string | null>(null);
  const [vw, setVw] = useState(() => window.innerWidth);

  const refresh = () => setTick((t) => t + 1);
  useEffect(() => { const id = window.setInterval(refresh, 500); return () => window.clearInterval(id); }, []);
  useEffect(() => { if (!notice) return; const id = window.setTimeout(() => setNotice(null), 2500); return () => window.clearTimeout(id); }, [notice]);
  useEffect(() => { const onR = () => setVw(window.innerWidth); window.addEventListener('resize', onR); return () => window.removeEventListener('resize', onR); }, []);

  // Display scale: the ship takes ~78% of the width
  const scale = Math.max(0.45, Math.min(1.25, (vw * 0.78) / IMG_W));
  const CELL = IMG_CELL * scale;
  const gx0 = IMG_GRID_X * scale, gy0 = IMG_GRID_Y * scale;

  const slots = engine.behemoth.buildingSlots.filter((s) => s.building);
  const selected = slots.find((s) => s.id === selectedId) ?? null;
  const moving = slots.find((s) => s.id === movingId) ?? null;
  const ghostId = placing ?? moving?.building?.id ?? null;

  const cancel = () => { setPlacing(null); setMovingId(null); setGrab(null); };
  const pickUp = (s: BuildingSlot) => {
    setSelectedId(s.id);
    setRotation(s.rotation);
    setMovingId(s.id);
    setGrab(hover ? { dc: hover.col - s.gridX, dr: hover.row - s.gridY, rot: s.rotation } : null);
    setNotice(null);
  };
  const removeSelected = () => {
    if (!selected) return;
    const kits = selected.utilities.filter((u) => u).length;
    engine.removeBuilding(selected.id);
    setSelectedId(null);
    setMovingId(null);
    setGrab(null);
    onChanged();
    refresh();
    setNotice(`${selected.building?.name ?? 'Building'} removed${kits ? ` (${kits} kit${kits > 1 ? 's' : ''} lost)` : ''}.`);
  };
  const rotateSelected = () => {
    if (!selected?.building) return;
    for (let k = 1; k < 4; k++) {
      const rot = (selected.rotation + k) % 4;
      if (engine.moveBuilding(selected.id, selected.gridX, selected.gridY, rot)) { onChanged(); refresh(); return; }
    }
    setNotice('No room to rotate it here — move it first.');
  };

  // Keys are taken in the capture phase so the tactical view's hotkeys (R = centre camera, F = stop) don't also fire
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      let handled = true;
      if (e.code === 'KeyR' || e.key === 'r' || e.key === 'R') {
        if (placing || movingId) setRotation((r) => (r + 1) % 4); // clockwise
        else if (selected) rotateSelected();
      } else if (e.key === 'Escape') {
        if (placing || movingId) cancel(); else if (selectedId) setSelectedId(null); else onClose();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId && !placing) {
        removeSelected();
      } else handled = false;
      if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Ghost footprint centred on the hovered cell (grid space)
  const ghost = useMemo(() => {
    if (!ghostId || !hover) return null;
    const fp = footprint(ghostId, rotation);
    const w = Math.max(...fp.map((c) => c[0])) + 1, h = Math.max(...fp.map((c) => c[1])) + 1;
    const held = movingId && grab && grab.rot === rotation;
    const gx = held ? hover.col - grab.dc : hover.col - Math.floor((w - 1) / 2);
    const gy = held ? hover.row - grab.dr : hover.row - Math.floor((h - 1) / 2);
    const ok = canPlaceBuilding(engine.behemoth.buildingSlots, ghostId, gx, gy, rotation, movingId ?? undefined);
    return { cells: fp.map(([c, r]) => [c + gx, r + gy] as [number, number]), gx, gy, ok };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ghostId, hover, rotation, movingId, grab, slots.map((s) => `${s.id}${s.gridX},${s.gridY},${s.rotation}`).join('|')]);

  const clickDeck = () => {
    if (!ghost || !ghostId) { setSelectedId(null); return; }
    if (!ghost.ok) { setNotice('It does not fit there.'); return; }
    if (placing) {
      const slot = engine.placeBuilding(placing, ghost.gx, ghost.gy, rotation);
      if (slot) { setSelectedId(slot.id); onChanged(); }
    } else if (moving) {
      if (engine.moveBuilding(moving.id, ghost.gx, ghost.gy, rotation)) { setMovingId(null); setGrab(null); onChanged(); }
    }
    refresh();
  };

  // Deck outline (screen space): trace the edges of deck cells that border non-deck cells
  const outline = useMemo(() => {
    const segs: string[] = [];
    for (let c = 0; c < DECK_COLS; c++) for (let r = 0; r < DECK_ROWS; r++) {
      if (!isDeckCell(c, r)) continue;
      const [sc, sr] = toScreen(c, r);
      const x = sc * CELL, y = sr * CELL;
      // neighbours in screen space: left = grid c+1, right = grid c-1, up = grid r+1, down = grid r-1
      if (!isDeckCell(c + 1, r)) segs.push(`M${x},${y}V${y + CELL}`);
      if (!isDeckCell(c - 1, r)) segs.push(`M${x + CELL},${y}V${y + CELL}`);
      if (!isDeckCell(c, r + 1)) segs.push(`M${x},${y}H${x + CELL}`);
      if (!isDeckCell(c, r - 1)) segs.push(`M${x},${y + CELL}H${x + CELL}`);
    }
    return segs.join('');
  }, [CELL]);

  const renderSlot = (s: BuildingSlot) => {
    const b = s.building!;
    const color = CAT_COLOR[catOf(b)] ?? '#0063D6';
    const cells = slotCells(s).map(([c, r]) => toScreen(c, r));
    const cx = cells.reduce((a, c) => a + c[0] + 0.5, 0) / cells.length;
    const cy = cells.reduce((a, c) => a + c[1] + 0.5, 0) / cells.length;
    const isSel = s.id === selectedId, isMoving = s.id === movingId;
    const dead = s.health <= 0;
    return (
      <g
        key={s.id}
        opacity={isMoving ? 0.25 : 1}
        className="cursor-pointer"
        onClick={(e) => { e.stopPropagation(); if (!placing && !movingId) pickUp(s); else clickDeck(); }}
      >
        {cells.map(([c, r]) => (
          <rect key={`${c},${r}`} x={c * CELL} y={r * CELL} width={CELL} height={CELL} fill={dead ? '#5C1426' : color} opacity={0.88} />
        ))}
        {isSel && cells.map(([c, r]) => <rect key={`s${c},${r}`} x={c * CELL + 1} y={r * CELL + 1} width={CELL - 2} height={CELL - 2} fill="none" stroke="#ffffff" strokeWidth={2} />)}
        <text x={cx * CELL} y={cy * CELL} textAnchor="middle" dominantBaseline="middle" fontSize={Math.max(8, CELL * 0.28)} fill="#ffffff"
          className="pointer-events-none select-none" style={{ fontFamily: 'Oxanium, sans-serif', paintOrder: 'stroke', stroke: 'rgba(0,0,0,0.6)', strokeWidth: 2 }}>
          {b.name.length > 14 ? `${b.name.slice(0, 13)}…` : b.name}
        </text>
        {s.utilities.some((u) => u) && <circle cx={cells[0][0] * CELL + 6} cy={cells[0][1] * CELL + 6} r={3.5} fill="#E25A73" stroke="#fff" strokeWidth={1} />}
      </g>
    );
  };

  const groupList = buildings.filter((b) => catOf(b) === group);
  const beds = slots.filter((s) => buildingRole(s.building) === 'housing').reduce((n, s) => n + (s.building?.maxCrew ?? 0), 0);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col select-none overflow-hidden" style={{ background: 'radial-gradient(ellipse at center, #0A4A50 0%, #06353A 55%, #042529 100%)' }}>
      {/* Top bar */}
      <div className="relative flex flex-col items-center pt-3">
        <button type="button" onClick={onClose} className="absolute left-4 top-4 text-[11px] px-2 py-1 bg-slate-950/80 border border-slate-600 text-slate-200 hover:text-white uppercase tracking-wide">
          Exit (Esc)
        </button>
        <div className="px-16 py-1" style={{ background: 'linear-gradient(90deg, transparent, rgba(7,11,26,0.75) 20%, rgba(7,11,26,0.75) 80%, transparent)' }}>
          <div className="text-3xl font-semibold tracking-wide text-white uppercase text-center">Building mode</div>
        </div>
        <div className="flex mt-1">
          {['Construction', 'Maintenance', 'Hangar'].map((t) => (
            <button key={t} type="button" disabled={t !== 'Construction'} title={t === 'Construction' ? undefined : 'Out of scope for this prototype'}
              className={`g-tab px-6 py-1 text-[11px] border border-slate-700 ${t === 'Construction' ? 'g-tab-active' : 'opacity-40 cursor-not-allowed'}`}>
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Deck */}
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <div className="relative" style={{ width: IMG_W * scale, height: IMG_H * scale }}>
          <img src={deckTopdownUrl} alt="Behemoth deck" draggable={false} className="absolute inset-0 w-full h-full pointer-events-none" />
          <svg
            className="absolute"
            style={{ left: gx0, top: gy0 }}
            width={DECK_COLS * CELL}
            height={DECK_ROWS * CELL}
            onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
              const sc = Math.floor((e.clientX - r.left) / CELL), sr = Math.floor((e.clientY - r.top) / CELL);
              setHover({ col: DECK_COLS - 1 - sc, row: DECK_ROWS - 1 - sr });
            }}
            onClick={clickDeck}
            onContextMenu={(e) => { e.preventDefault(); if (ghostId) cancel(); else setSelectedId(null); }}
          >
            {/* grid dots on deck cells */}
            {Array.from({ length: DECK_COLS + 1 }).map((_, i) =>
              Array.from({ length: DECK_ROWS + 1 }).map((__, j) => {
                const c = DECK_COLS - i, r = DECK_ROWS - j; // grid cell to the lower-right of this screen corner
                const near = isDeckCell(c, r) || isDeckCell(c - 1, r) || isDeckCell(c, r - 1) || isDeckCell(c - 1, r - 1);
                return near ? <circle key={`${i},${j}`} cx={i * CELL} cy={j * CELL} r={1.3} fill="rgba(255,255,255,0.75)" /> : null;
              }),
            )}
            <path d={outline} stroke="#EEF5F9" strokeWidth={2.5} fill="none" strokeLinecap="square" />
            {slots.map(renderSlot)}
            {ghost && ghost.cells.map(([c, r]) => {
              const [sc, sr] = toScreen(c, r);
              return (
                <rect key={`g${c},${r}`} x={sc * CELL} y={sr * CELL} width={CELL} height={CELL}
                  fill={ghost.ok ? 'rgba(47,195,114,0.55)' : 'rgba(226,90,115,0.55)'} stroke={ghost.ok ? '#2FC372' : '#E25A73'} strokeWidth={1.5} className="pointer-events-none" />
              );
            })}
          </svg>
          {/* Orientation hints */}
          <div className="absolute left-1 top-1/2 -translate-y-1/2 text-[10px] uppercase tracking-widest text-slate-300/70 -rotate-90 origin-left">Bow</div>
        </div>
      </div>

      {/* Selected building / notices */}
      <div className="flex items-center justify-center gap-2 min-h-[30px] text-[11px]">
        {selected?.building && !placing ? (
          <>
            <span className="w-2 h-2" style={{ background: CAT_COLOR[catOf(selected.building)] }} />
            <span className="text-sm text-white">{selected.building.name}</span>
            <span className="text-slate-300 font-mono">
              {Math.round(selected.health)}/{selected.maxHealth} HP · crew {selected.assignedCrew}/{selected.building.maxCrew ?? 6}
              {selected.utilities.length ? ` · kits ${selected.utilities.filter((u) => u).length}/${selected.utilities.length}` : ''}
            </span>
            {movingId ? (
              <span className="text-slate-200 tracking-wide uppercase ml-2">Place [LMB] &nbsp; Rotate [R] &nbsp; Put back [RMB] &nbsp; Remove [Del]</span>
            ) : (
              <>
                <button type="button" className="g-btn px-2 py-0.5 text-[10px]" onClick={() => pickUp(selected)}><Move className="w-3 h-3" /> Move</button>
                <button type="button" className="g-btn px-2 py-0.5 text-[10px]" onClick={rotateSelected}><RotateCw className="w-3 h-3" /> Rotate [R]</button>
              </>
            )}
          </>
        ) : ghostId ? (
          <span className="text-slate-200 tracking-wide uppercase">Rotate [R] &nbsp;&nbsp; Cancel [RMB]</span>
        ) : (
          <span className="text-slate-400">Pick a building below, or click a building on the deck to pick it up and move it.</span>
        )}
        {notice && <span className="text-amber-300 ml-3">{notice}</span>}
      </div>

      {/* Bottom: building cards + categories, bin on the right */}
      <div className="relative flex flex-col items-center gap-1 pb-3">
        <div className="flex gap-1 max-w-[80vw] overflow-x-auto px-1">
          {groupList.map((b) => {
            const active = placing === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => { setMovingId(null); setGrab(null); setSelectedId(null); setRotation(0); setPlacing(active ? null : b.id); }}
                title={`${b.name}: ${b.maxHealth} HP · crew ${b.requiredCrew ?? 0}–${b.maxCrew ?? 6}`}
                className={`relative w-[92px] h-[88px] flex-shrink-0 flex flex-col items-center justify-between p-1 border ${active ? 'border-white bg-cyan-900/70' : 'border-slate-700 bg-slate-950/80 hover:border-cyan-500'}`}
              >
                <span className="absolute left-0 top-0 px-1 text-[10px] font-bold text-slate-950" style={{ background: CAT_COLOR[catOf(b)] }}>{b.maxCrew ?? 6}</span>
                <img src={artOf(b)} alt="" className="h-9 object-contain mt-2" draggable={false} />
                <MiniFootprint buildingId={b.id} color={CAT_COLOR[catOf(b)]} rotation={active ? rotation : 0} />
                <span className="text-[9px] text-slate-200 leading-tight truncate w-full text-center">{b.name}</span>
              </button>
            );
          })}
        </div>
        <div className="flex">
          {GROUPS.map(({ id, label, Icon }) => (
            <button key={id} type="button" onClick={() => setGroup(id)}
              className={`flex items-center gap-2 px-5 py-2 text-sm border border-slate-700 ${group === id ? 'g-tab-active text-white' : 'bg-slate-950/85 text-slate-200 hover:text-white'}`}>
              <span className="w-6 h-6 flex items-center justify-center" style={{ background: CAT_COLOR[id] }}><Icon className="w-4 h-4 text-white" /></span>
              {label}
            </button>
          ))}
        </div>

        {/* Left: deck stats + reset */}
        <div className="absolute left-4 bottom-4 text-[11px] text-slate-300 flex flex-col gap-1">
          <span className="font-mono">{slots.length} buildings · beds {beds} · crew {engine.behemoth.crew}</span>
          <button type="button" className="g-btn g-btn-muted px-2 py-0.5 text-[10px] self-start" onClick={() => { onResetDefault(); setSelectedId(null); cancel(); refresh(); }}>
            Reset to default deck
          </button>
        </div>
        {/* Right: bin (removes the selected building) */}
        <button
          type="button"
          onClick={removeSelected}
          disabled={!selected || !!placing}
          title={selected ? `Remove ${selected.building?.name} (Delete). Its crew lose this home / job; kits on it are lost.` : 'Select a building on the deck to remove it'}
          className="absolute right-6 bottom-4 w-20 h-20 border-2 border-dashed border-slate-500 bg-slate-950/60 flex items-center justify-center text-rose-400 disabled:opacity-40 hover:bg-rose-950/40"
        >
          <Trash2 className="w-9 h-9" />
        </button>
      </div>
    </div>
  );
};
