import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Play, Square, Users } from 'lucide-react';
import { BuildingDef, CombatConfig, CreatureDef, CrewSimulationConfig, HateMatrix, WeaponDef } from '../types/combat';
import { CreatureBehaviorTree } from '../types/behavior';
import { DeckLayoutEntry } from '../engine/deckGrid';
import { MEASURED_RULES_VERSION, MEASURED_SPEED_KTS, MEASURED_TURN_DEG_PER_S } from '../engine/measuredMatrix';
import {
  CREW_PDW_COUNTS, CREW_PDW_MAX_SECONDS, CrewPdwResults, crewPdwCellKey, crewPdwEncounters, crewPdwFingerprint, runCrewPdwMatrix,
} from '../engine/crewPdwMatrix';
import { StatHelp } from './StatHelp';

/**
 * Crew PDW workstation (Dec 9 2026): PDW stats plus a measured matrix of armed crew alone (no turrets) against every
 * creature that attacks crew (each swarm tier its own row), for 10 / 20 / 30 / 40 armed crew.
 */
interface CrewPdwPanelProps {
  weapons: WeaponDef[];
  creatures: CreatureDef[];
  buildings: BuildingDef[];
  crewConfig: CrewSimulationConfig;
  setCrewConfig: (c: CrewSimulationConfig) => void;
  deckLayout: DeckLayoutEntry[] | null;
  hateMatrix?: HateMatrix;
  combatConfig?: CombatConfig;
  getBehaviorTrees?: () => Record<string, CreatureBehaviorTree>;
}

const STORAGE_KEY = 'combatsim_crew_pdw_v1';
// Reference: the turret TTK bands (Efficient <= 300 s, Inefficient > 465 s)
const BAND_EFF = 300;
const BAND_INEFF = 465;

const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

export const CrewPdwPanel: React.FC<CrewPdwPanelProps> = ({
  weapons, creatures, buildings, crewConfig, setCrewConfig, deckLayout, hateMatrix, combatConfig, getBehaviorTrees,
}) => {
  const encounters = useMemo(() => crewPdwEncounters(creatures), [creatures]);
  const [seeds, setSeeds] = useState<number>(4);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const isOn = (k: string) => selected[k] !== false;
  const trees = getBehaviorTrees?.();
  const fingerprint = crewPdwFingerprint([creatures, crewConfig, buildings, deckLayout, trees, hateMatrix, combatConfig, weapons]);
  const [results, setResults] = useState<CrewPdwResults | null>(() => {
    try { const raw = localStorage.getItem(STORAGE_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
  });
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);

  const fresh = !!results && results.fingerprint === fingerprint && results.rulesVersion === MEASURED_RULES_VERSION;
  const dps = crewConfig.pdwDamage * crewConfig.pdwFireRate;
  const setStat = (key: 'pdwDamage' | 'pdwFireRate' | 'pdwRange', v: number) => {
    if (!Number.isFinite(v)) return;
    setCrewConfig({ ...crewConfig, [key]: v });
  };

  const start = () => {
    cancelRef.current?.();
    const encs = encounters.filter((e) => isOn(e.key));
    if (!encs.length) return;
    setProgress({ done: 0, total: encs.length * CREW_PDW_COUNTS.length * seeds });
    cancelRef.current = runCrewPdwMatrix(
      { weapons, creatures, behaviorTrees: trees, hateMatrix, combatConfig, crewConfig, buildings, deckLayout },
      encs, CREW_PDW_COUNTS, seeds, fingerprint,
      (done, total) => setProgress({ done, total }),
      (r) => {
        setResults(r);
        setProgress(null);
        cancelRef.current = null;
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(r)); } catch {}
      }
    );
  };
  const cancel = () => { cancelRef.current?.(); cancelRef.current = null; setProgress(null); };

  const timeClass = (s: number | null, timedOut: boolean) =>
    timedOut || s === null ? 'text-rose-400' : s <= BAND_EFF ? 'text-emerald-400' : s > BAND_INEFF ? 'text-rose-400' : 'text-amber-300';

  return (
    <div className="h-full flex flex-col p-6 overflow-y-auto bg-slate-950 gap-5">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold uppercase tracking-wider text-white flex items-center gap-2">
            <Crosshair className="w-5 h-5 text-cyan-400" /> CREW PDW BALANCING
          </h2>
          <p className="text-xs text-slate-400 mt-1 max-w-3xl">
            Armed crew on their own (no turrets) against every creature that attacks crew, each swarm tier separately.
            Real simulation run headless: ship sailing the Measured circle ({MEASURED_SPEED_KTS} kts, {MEASURED_TURN_DEG_PER_S}°/s), creature fights to the death,
            a Personal Defence Kit in every utility slot, current deck layout, crew of {Math.max(50, ...CREW_PDW_COUNTS)}. Time is from spawn to kill.
          </p>
        </div>
      </div>

      {/* PDW stats (live crew config: same values as Tuning → Crew) */}
      <div className="g-panel p-4">
        <div className="g-section mb-3 text-xs font-semibold uppercase tracking-wider text-cyan-400">PDW stats</div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs font-mono">
          <label className="flex flex-col gap-1">
            <span className="text-slate-300">Damage per shot<StatHelp k="crew.pdwDamage" /></span>
            <input type="number" min="0" step="0.5" value={crewConfig.pdwDamage}
              onChange={(e) => setStat('pdwDamage', Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 px-2 py-1 text-cyan-400 font-bold" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-slate-300">Fire rate (shots/s)</span>
            <input type="number" min="0.1" step="0.1" value={crewConfig.pdwFireRate}
              onChange={(e) => setStat('pdwFireRate', Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 px-2 py-1 text-cyan-400 font-bold" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-slate-300">Range (m)</span>
            <input type="number" min="10" step="1" value={crewConfig.pdwRange}
              onChange={(e) => setStat('pdwRange', Number(e.target.value))}
              className="bg-slate-900 border border-slate-700 px-2 py-1 text-cyan-400 font-bold" />
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-slate-300">Damage per second (before AC / underwater)</span>
            <span className="text-white font-bold py-1">
              {dps.toFixed(1)} per crew · {CREW_PDW_COUNTS.map((n) => `${n}: ${Math.round(dps * n)}`).join(' · ')}
            </span>
          </div>
        </div>
        <p className="text-[11px] text-slate-500 mt-3">
          Physical hits: Armor Class applies, minimum 1 per shot; hits on submerged creatures take the underwater reduction. Swarm bats don't dodge PDW shots.
        </p>
      </div>

      {/* Run controls */}
      <div className="g-panel p-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span className="text-slate-300 uppercase tracking-wider font-semibold">Encounters</span>
          {encounters.map((e) => (
            <label key={e.key} className="flex items-center gap-1.5 text-slate-300">
              <input type="checkbox" checked={isOn(e.key)} onChange={(ev) => setSelected({ ...selected, [e.key]: ev.target.checked })} />
              {e.label}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
          <span className="text-slate-300">Seeds</span>
          {[2, 4, 8].map((n) => (
            <button key={n} type="button" onClick={() => setSeeds(n)} className={`g-tab px-2 py-0.5 ${seeds === n ? 'g-tab-active' : ''}`}>{n}</button>
          ))}
          {progress ? (
            <>
              <button type="button" onClick={cancel} className="g-btn g-btn-crimson px-3 py-1 flex items-center gap-1.5"><Square className="w-3.5 h-3.5" /> Cancel</button>
              <div className="flex-1 min-w-[160px] h-2 bg-slate-800">
                <div className="h-2 bg-cyan-400" style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
              </div>
              <span className="text-slate-400">{progress.done} / {progress.total} fights</span>
            </>
          ) : (
            <button type="button" onClick={start} className="g-btn px-3 py-1 flex items-center gap-1.5"><Play className="w-3.5 h-3.5" /> Run crew fights</button>
          )}
          {results && !progress && (
            <span className={fresh ? 'text-slate-500' : 'text-amber-300'}>
              {fresh ? `Measured ${results.ranAt}` : 'Stale: stats, layout or rules changed since this run — re-run'}
              {' '}· PDW {results.pdw.damage} dmg × {results.pdw.fireRate}/s, {results.seeds} seeds
            </span>
          )}
        </div>
      </div>

      {/* Results */}
      {results && (
        <div className={`g-panel p-4 overflow-x-auto ${fresh ? '' : 'opacity-60'}`}>
          <table className="w-full text-xs font-mono border-collapse">
            <thead>
              <tr className="text-slate-400 uppercase tracking-wider">
                <th className="text-left p-2">Encounter</th>
                {results.counts.map((n) => (
                  <th key={n} className="text-left p-2"><span className="inline-flex items-center gap-1"><Users className="w-3.5 h-3.5" /> {n} armed</span></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {results.encounters.map((enc) => (
                <tr key={enc.key} className="border-t border-slate-800 align-top">
                  <td className="p-2 text-slate-200 font-semibold whitespace-nowrap">{enc.label}</td>
                  {results.counts.map((n) => {
                    const c = results.cells[crewPdwCellKey(enc.key, n)];
                    if (!c) return <td key={n} className="p-2 text-slate-600">—</td>;
                    const timedOut = c.kills < c.runs;
                    return (
                      <td key={n} className="p-2">
                        <div className={`text-sm font-bold ${timeClass(c.ttkMean, timedOut)}`}>
                          {c.ttkMean !== null ? `${fmtTime(c.ttkMean)}` : `>${fmtTime(CREW_PDW_MAX_SECONDS)}`}
                          {c.ttkMean !== null && <span className="text-[10px] text-slate-500 font-normal"> {Math.round(c.ttkMean)} s ({Math.round(c.ttkMin ?? 0)}–{Math.round(c.ttkMax ?? 0)})</span>}
                        </div>
                        {timedOut && <div className="text-rose-300">{c.kills}/{c.runs} killed · {c.hpLeftMean}% left on the rest</div>}
                        <div className="text-slate-300">Crew lost <span className="text-white font-bold">{c.crewLostMean}</span> <span className="text-slate-500">(armed {c.armedLostMean})</span></div>
                        <div className="text-slate-300">Deck damage <span className="text-white font-bold">{c.deckDamageMean}</span>{c.hullDamageMean > 0 && <span className="text-slate-500"> · hull {c.hullDamageMean}</span>}</div>
                        {c.armedMean < n - 0.5 && <div className="text-amber-300">only {c.armedMean} could reach a kit</div>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-slate-500 mt-3">
            Time colour uses the turret TTK bands for reference (green ≤ {BAND_EFF} s, amber, red &gt; {BAND_INEFF} s). Crew lost = whole ship (killed + snatched),
            including unarmed crew without housing who run around the deck. Deck damage = buildings + weapon mounts.
          </p>
        </div>
      )}
    </div>
  );
};
