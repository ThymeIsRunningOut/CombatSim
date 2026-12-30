import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BuildingDef, CombatConfig, CreatureDef, CrewSimulationConfig, DeckLoadoutPreset, HateMatrix, WeaponDef } from '../types/combat';
import { CreatureBehaviorTree } from '../types/behavior';
import { DeckLayoutEntry } from '../engine/deckGrid';
import { SimulationEngine } from '../engine/simulation';
import {
  DamageBand, DamageCell, DamageReport, DAMAGE_BANDS, DAMAGE_SEEDS,
  damageCellKey, damageFightCount, damageFingerprint, runDamageReport,
} from '../engine/damageReport';
import { MEASURED_MAX_SECONDS, GIVE_UP_MAX_SECONDS, MEASURED_RULES_VERSION, MEASURED_SPEED_KTS } from '../engine/measuredMatrix';
import { GamePortrait, creaturePortrait, creaturePortraitFraming } from './ui/Game';
import { creatureDamageNotes } from '../engine/creatureDamageNotes';

/* ---------- Simple vector illustrations (flat, use currentColor) ---------- */

/** The Behemoth, top-down: pointed bow (left) with two round towers, deck, stern pad and bridge tower (right). */
export const BehemothIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 120 44" className={className} fill="none" aria-hidden>
    <path d="M4 22 L26 6 H104 Q116 6 116 18 V26 Q116 38 104 38 H26 Z" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    <rect x="40" y="13" width="44" height="18" rx="2" stroke="currentColor" strokeWidth="1.5" opacity="0.7" />
    <path d="M48 13 V31 M58 13 V31 M68 13 V31 M76 13 V31" stroke="currentColor" strokeWidth="1" opacity="0.35" />
    <circle cx="27" cy="15" r="4" fill="currentColor" opacity="0.8" />
    <circle cx="27" cy="29" r="4" fill="currentColor" opacity="0.8" />
    <rect x="92" y="11" width="8" height="8" rx="1.5" fill="currentColor" opacity="0.8" />
    <circle cx="104" cy="28" r="5" stroke="currentColor" strokeWidth="1.5" opacity="0.7" />
  </svg>
);

/** A deck building: block with a roof vent and lit windows. */
export const BuildingIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden>
    <rect x="8" y="16" width="32" height="26" rx="2" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="2" />
    <path d="M6 17 L24 6 L42 17" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    <rect x="14" y="22" width="6" height="6" rx="1" fill="currentColor" opacity="0.85" />
    <rect x="28" y="22" width="6" height="6" rx="1" fill="currentColor" opacity="0.85" />
    <rect x="21" y="32" width="6" height="10" rx="1" fill="currentColor" opacity="0.6" />
  </svg>
);

/** A crew member: head, shoulders, rifle sling. */
export const CrewIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 48 48" className={className} fill="none" aria-hidden>
    <circle cx="24" cy="14" r="7" fill="currentColor" opacity="0.85" />
    <path d="M10 42 V36 Q10 25 24 25 Q38 25 38 36 V42 Z" fill="currentColor" opacity="0.18" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    <path d="M15 27 L33 41" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity="0.6" />
  </svg>
);

/* ---------- Helpers ---------- */

const STORAGE_KEY = 'combatsim_damage_report_v1';
const WORKER_COUNT = typeof navigator !== 'undefined' ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;

const BAND_STYLE: Record<DamageBand, { label: string; text: string; bar: string; border: string; bg: string }> = {
  efficient: { label: 'Efficient', text: 'text-emerald-400', bar: 'bg-emerald-400', border: 'border-emerald-700/60', bg: 'bg-emerald-950/20' },
  semi: { label: 'Semi-efficient', text: 'text-yellow-400', bar: 'bg-yellow-400', border: 'border-yellow-700/60', bg: 'bg-yellow-950/20' },
  inefficient: { label: 'Inefficient', text: 'text-rose-400', bar: 'bg-rose-400', border: 'border-rose-700/60', bg: 'bg-rose-950/20' },
  bored: { label: 'No weapons · bored', text: 'text-slate-300', bar: 'bg-slate-400', border: 'border-slate-600/60', bg: 'bg-slate-900/40' },
};

const fmtTime = (s: number) => (s >= 90 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);
const fmt = (n: number) => Math.round(n).toLocaleString();
const pct = (part: number, whole: number) => (whole > 0 ? Math.min(100, (part / whole) * 100) : 0);

const Bar: React.FC<{ value: number; className: string }> = ({ value, className }) => (
  <div className="h-1.5 w-full bg-slate-800 rounded overflow-hidden">
    <div className={`h-full ${className}`} style={{ width: `${Math.max(value > 0 ? 2 : 0, value)}%` }} />
  </div>
);

interface DamageInfographicProps {
  weapons: WeaponDef[];
  creatures: CreatureDef[];
  buildings: BuildingDef[];
  crewConfig: CrewSimulationConfig;
  deckLayout: DeckLayoutEntry[] | null;
  hateMatrix?: HateMatrix;
  combatConfig?: CombatConfig;
  trees?: Record<string, CreatureBehaviorTree>;
  deckPresets?: DeckLoadoutPreset[];
}

export const DamageInfographic: React.FC<DamageInfographicProps> = ({
  weapons, creatures, buildings, crewConfig, deckLayout, hateMatrix, combatConfig, trees, deckPresets = [],
}) => {
  const allDecks = deckPresets.filter((p) => p.id.startsWith('all_'));
  const fingerprint = damageFingerprint([weapons, creatures, buildings, crewConfig, deckLayout, trees, hateMatrix, combatConfig, allDecks]);
  const [report, setReport] = useState<DamageReport | null>(() => {
    try { const s = localStorage.getItem(STORAGE_KEY); return s ? JSON.parse(s) : null; } catch { return null; }
  });
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  const fresh = !!report && report.fingerprint === fingerprint && report.rulesVersion === MEASURED_RULES_VERSION;

  // The ship's pools right now (before any run): a throwaway engine with the current deck layout
  const livePools = useMemo(() => {
    try {
      const e = new SimulationEngine(weapons, creatures);
      e.setBuildingCatalog(buildings);
      e.applyDeckLayout(deckLayout);
      const b = e.behemoth.buildingSlots.filter((s) => s.building);
      return {
        hull: e.behemoth.maxHullHp,
        buildingCount: b.length,
        buildingHp: b.reduce((a, s) => a + s.maxHealth, 0),
        mountHp: e.behemoth.slots[0]?.maxHealth ?? 0,
        crewCount: e.crewAgents.length,
        crewHp: e.crewAgents.reduce((a, c) => a + c.maxHp, 0),
      };
    } catch {
      return null;
    }
  }, [weapons, creatures, buildings, deckLayout]);
  const pools = report && fresh ? report.pools : null;
  const hullPool = pools?.hull ?? livePools?.hull ?? 0;
  const buildingCount = pools?.buildingCount ?? livePools?.buildingCount ?? 0;
  const buildingPool = pools?.buildingHp ?? livePools?.buildingHp ?? 0;
  const perBuilding = buildingCount ? buildingPool / buildingCount : 0;
  const crewCount = pools?.crewCount ?? livePools?.crewCount ?? 0;
  const crewPool = pools?.crewHp ?? livePools?.crewHp ?? 0;
  const perCrew = crewCount ? crewPool / crewCount : 0;
  const perMount = pools && pools.mountCount ? pools.mountHp / pools.mountCount : livePools?.mountHp ?? 0;

  const start = () => {
    cancelRef.current?.();
    setProgress({ done: 0, total: damageFightCount(weapons.length, creatures.length) });
    cancelRef.current = runDamageReport(
      { weapons, creatures, behaviorTrees: trees, hateMatrix, combatConfig, crewConfig, buildings, deckLayout },
      allDecks,
      fingerprint,
      (done, total) => setProgress({ done, total }),
      (r) => {
        setReport(r);
        setProgress(null);
        cancelRef.current = null;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(r)); } catch {}
      },
      typeof Worker !== 'undefined' ? () => new Worker(new URL('../engine/crewPdwWorker.ts', import.meta.url), { type: 'module' }) : undefined,
      WORKER_COUNT
    );
  };
  const cancel = () => { cancelRef.current?.(); cancelRef.current = null; setProgress(null); };

  const weaponName = (id: string | null) => (id ? weapons.find((w) => w.id === id)?.name ?? id : 'No weapons');

  const renderCell = (c: CreatureDef, band: DamageBand) => {
    const cell: DamageCell | undefined = report?.cells[damageCellKey(c.id, band)];
    const st = BAND_STYLE[band];
    if (!cell) {
      return (
        <div key={band} className={`rounded-lg border ${st.border} ${st.bg} p-3 flex flex-col gap-2 min-w-0`}>
          <div className={`text-[11px] font-bold uppercase tracking-wider ${st.text}`}>{st.label}</div>
          <div className="text-[11px] text-slate-500">Not run yet</div>
        </div>
      );
    }
    const bored = band === 'bored';
    const unfinished = cell.runs - cell.finished;
    const crewOnDeckShare = pct(cell.crewHp, crewPool);
    return (
      <div key={band} className={`rounded-lg border ${st.border} ${st.bg} p-3 flex flex-col gap-2.5 min-w-0 ${!fresh ? 'opacity-40 grayscale' : ''}`}>
        <div>
          <div className={`text-[11px] font-bold uppercase tracking-wider ${st.text}`}>{st.label}</div>
          <div className="text-[11px] text-slate-300 truncate">{weaponName(cell.weaponId)}</div>
          <div className="text-[10px] text-slate-500">
            {bored ? `gives up after ${fmtTime(cell.seconds)}` : `kill in ${fmtTime(cell.seconds)}`}
            {unfinished > 0 && <span className="text-amber-300"> · {unfinished}/{cell.runs} {bored ? 'still hunting' : 'not killed'} at {(bored ? GIVE_UP_MAX_SECONDS : MEASURED_MAX_SECONDS) / 60} min</span>}
          </div>
        </div>

        {/* Hull */}
        <div className="flex items-center gap-2">
          <BehemothIcon className="w-9 h-4 text-sky-300 flex-shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400">Hull</span>
              <span className="text-slate-100 font-bold">{fmt(cell.hull)} <span className="text-slate-500 font-normal">({Math.round(pct(cell.hull, hullPool))}%)</span></span>
            </div>
            <Bar value={pct(cell.hull, hullPool)} className={st.bar} />
          </div>
        </div>

        {/* Buildings */}
        <div className="flex items-center gap-2">
          <BuildingIcon className="w-5 h-5 text-amber-300 flex-shrink-0 mx-2" />
          <div className="flex-1 min-w-0">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400">Buildings</span>
              <span className="text-slate-100 font-bold">{fmt(cell.buildings)} <span className="text-slate-500 font-normal">({Math.round(pct(cell.buildings, buildingPool))}%)</span></span>
            </div>
            <Bar value={pct(cell.buildings, buildingPool)} className={st.bar} />
            <div className="text-[10px] text-slate-500 mt-0.5">
              ≈ {fmt(buildingCount ? cell.buildings / buildingCount : 0)} per building · {cell.buildingsDestroyed} destroyed
              {!bored && cell.mounts > 0 && <> · mounts {fmt(cell.mounts)}</>}
            </div>
          </div>
        </div>

        {/* Crew */}
        <div className="flex items-center gap-2">
          <CrewIcon className="w-5 h-5 text-rose-300 flex-shrink-0 mx-2" />
          <div className="flex-1 min-w-0">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400">Crew</span>
              <span className="text-slate-100 font-bold">{cell.crewLost} lost <span className="text-slate-500 font-normal">of {crewCount}</span></span>
            </div>
            <Bar value={crewOnDeckShare} className={st.bar} />
            <div className="text-[10px] text-slate-500 mt-0.5">{fmt(cell.crewHp)} HP lost incl. wounds ({Math.round(crewOnDeckShare)}%)</div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Run controls */}
      <div className="flex flex-wrap items-center gap-3 text-xs font-mono bg-slate-900/80 border border-slate-800 rounded-xl px-4 py-2.5">
        <span className="text-cyan-300 font-bold">📊 DAMAGE REPORT</span>
        {progress ? (
          <>
            <div className="w-48 h-1.5 bg-slate-800 rounded overflow-hidden">
              <div className="h-full bg-cyan-400" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
            </div>
            <span className="text-slate-400">{progress.done}/{progress.total} fights</span>
            <button type="button" onClick={cancel} className="px-2 py-0.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800">Cancel</button>
          </>
        ) : (
          <button type="button" onClick={start} className="px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold">
            {report ? 'Re-run' : 'Run'} ({damageFightCount(weapons.length, creatures.length)} fights)
          </button>
        )}
        {report && !progress && (
          <span className={fresh ? 'text-slate-400' : 'text-amber-300'}>
            {fresh ? `Up to date · ${report.ranAt}` : `Stale: stats changed since ${report.ranAt}. Re-run to refresh.`}
          </span>
        )}
        {!report && !progress && <span className="text-slate-500">Not run yet. Takes a minute or two; the page stays usable.</span>}
      </div>

      <p className="text-xs text-slate-400 -mt-2">
        Average damage the ship takes in one encounter, {DAMAGE_SEEDS} seeds each. Weapon columns: the ALL-&lt;weapon&gt; deck, ship sailing the slow circle ({MEASURED_SPEED_KTS} kts), fought until the kill (max {MEASURED_MAX_SECONDS / 60} min); bands rank each creature's weapons by kill time. No weapons: empty deck, real aggression meter, until the creature loses interest. Crew are simulated (housed crew shelter, the rest run around the deck), nobody is armed.
      </p>

      {/* HP pools */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 flex items-center gap-4">
          <BehemothIcon className="w-28 h-11 text-sky-300 flex-shrink-0" />
          <div>
            <div className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">Behemoth hull</div>
            <div className="text-2xl font-black text-sky-300">{fmt(hullPool)} <span className="text-xs font-normal text-slate-400">HP</span></div>
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 flex items-center gap-4">
          <BuildingIcon className="w-12 h-12 text-amber-300 flex-shrink-0" />
          <div>
            <div className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">Building</div>
            <div className="text-2xl font-black text-amber-300">{fmt(perBuilding)} <span className="text-xs font-normal text-slate-400">HP each</span></div>
            <div className="text-[11px] text-slate-500">{buildingCount} on deck · {fmt(buildingPool)} HP total{perMount ? ` · mounts ${fmt(perMount)} HP each` : ''}</div>
          </div>
        </div>
        <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 flex items-center gap-4">
          <CrewIcon className="w-12 h-12 text-rose-300 flex-shrink-0" />
          <div>
            <div className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">Crew member</div>
            <div className="text-2xl font-black text-rose-300">{fmt(perCrew)} <span className="text-xs font-normal text-slate-400">HP each</span></div>
            <div className="text-[11px] text-slate-500">{crewCount} crew · {fmt(crewPool)} HP total</div>
          </div>
        </div>
      </div>

      {/* Per creature */}
      {creatures.map((c) => (
        <div key={c.id} className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
          <div className="flex items-center gap-2 mb-3">
            {creaturePortrait(c.appearance)
              ? <GamePortrait src={creaturePortrait(c.appearance)!} alt={c.name} size={28} hostile contain imgStyle={creaturePortraitFraming(c.appearance)} />
              : <span className="w-3 h-3 rounded-full" style={{ backgroundColor: c.iconColor }} />}
            <span className="text-sm font-bold text-slate-100">{c.name}</span>
            {c.quantity > 1 && <span className="text-[11px] text-slate-500">{c.swarmTierName ?? 'swarm'} · {c.waveCount ?? 1} × {c.quantity}</span>}
          </div>
          {(() => {
            const notes = creatureDamageNotes(c, trees?.[c.id], crewConfig);
            return notes.length > 0 ? (
              <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono">
                {notes.map((note, i) => (
                  <span key={i} className="text-slate-400">
                    <span className="text-slate-500">{note.label}:</span> <span className="text-amber-300">{note.value}</span>
                  </span>
                ))}
              </div>
            ) : null;
          })()}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {DAMAGE_BANDS.map((band) => renderCell(c, band))}
          </div>
        </div>
      ))}
    </div>
  );
};
