import { CreatureDef } from '../types/combat';
import { creatureAttackTargets } from './relations';
import { HeadlessSetup, runHeadless } from './headless';
import { DEFAULT_CREW } from './simulation';
import { MEASURED_RULES_VERSION, MEASURED_SPEED_KTS, measuredTurnForSeed, measuredFingerprint } from './measuredMatrix';

/**
 * Crew PDW matrix (Dec 9 2026): armed crew alone (no turrets) vs every creature that attacks crew, per swarm tier,
 * for several armed-crew counts. The real simulation run headless, like the Measured TTK matrix: Behemoth sailing the
 * slow circle, aggression locked (fight to the death), Personal Defence Kits in every utility slot, the live deck
 * layout and crew config. Time is measured from spawn to kill (crew can't reach a creature before it closes in).
 */
export const CREW_PDW_COUNTS = [10, 20, 30, 40];
export const CREW_PDW_MAX_SECONDS = 900;
const CREW_PDW_METHOD = 'crew-pdw-v1';

export interface CrewPdwEncounter {
  key: string;            // `${creatureId}` or `${creatureId}:${tierId}`
  creatureId: string;
  tierId?: string;
  label: string;          // e.g. 'Veilfangs · Lesser Swarm (3 × 35)'
}

export interface CrewPdwCell {
  runs: number;
  kills: number;
  ttkMean: number | null; // s from spawn, over kills
  ttkMin: number | null;
  ttkMax: number | null;
  hpLeftMean: number;     // % of the creature left on timed-out runs (0 when every run killed it)
  crewLostMean: number;   // whole ship (killed + snatched)
  armedLostMean: number;  // of the armed crew
  armedMean: number;      // crew actually armed (kit access limits it)
  deckDamageMean: number; // buildings + weapon mounts
  hullDamageMean: number;
}

export interface CrewPdwResults {
  fingerprint: string;
  ranAt: string;
  rulesVersion: string;
  seeds: number;
  crewTotal: number;
  pdw: { damage: number; fireRate: number; range: number };
  encounters: CrewPdwEncounter[];
  counts: number[];
  cells: Record<string, CrewPdwCell>; // key: `${encounterKey}|${armed}`
}

export const crewPdwCellKey = (encounterKey: string, armed: number) => `${encounterKey}|${armed}`;

/** Creatures that attack crew on deck, with every swarm tier as its own row (smallest first, default last). */
export function crewPdwEncounters(creatures: CreatureDef[]): CrewPdwEncounter[] {
  const out: CrewPdwEncounter[] = [];
  for (const c of creatures) {
    if (!creatureAttackTargets(c).has('crew')) continue;
    if (c.quantity > 1) {
      const waves = (w?: number) => Math.max(1, Math.round(w ?? c.waveCount ?? 1));
      for (const t of [...(c.swarmTiers ?? [])].sort((a, b) => a.quantity - b.quantity)) {
        out.push({ key: `${c.id}:${t.id}`, creatureId: c.id, tierId: t.id, label: `${c.name} · ${t.name} (${waves(t.waveCount)} × ${t.quantity})` });
      }
      out.push({ key: c.id, creatureId: c.id, label: `${c.name}${c.swarmTierName ? ` · ${c.swarmTierName}` : ''} (${waves()} × ${c.quantity})` });
    } else {
      out.push({ key: c.id, creatureId: c.id, label: c.name });
    }
  }
  return out;
}

export function crewPdwFingerprint(input: unknown): string {
  return measuredFingerprint([CREW_PDW_METHOD, MEASURED_RULES_VERSION, input]);
}

/** Runs the matrix in small time slices so the UI stays responsive. Returns a cancel function. */
export function runCrewPdwMatrix(
  setup: HeadlessSetup,
  encounters: CrewPdwEncounter[],
  counts: number[],
  seeds: number,
  fingerprint: string,
  onProgress: (done: number, total: number) => void,
  onDone: (r: CrewPdwResults) => void
): () => void {
  const crewTotal = Math.max(DEFAULT_CREW, ...counts);
  const emptyDeck: Record<string, string | null> = {};
  for (const id of ['port_0', 'port_1', 'port_2', 'port_3', 'starboard_0', 'starboard_1', 'starboard_2', 'starboard_3', 'aft_0', 'aft_1']) emptyDeck[id] = null;
  const jobs: Array<{ enc: CrewPdwEncounter; armed: number; seed: number }> = [];
  for (const enc of encounters) for (const armed of counts) for (let s = 1; s <= seeds; s++) jobs.push({ enc, armed, seed: s });
  const acc: Record<string, { ttk: number[]; hpLeft: number[]; lost: number[]; armedLost: number[]; armed: number[]; deck: number[]; hull: number[] }> = {};
  let i = 0;
  let cancelled = false;
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const step = () => {
    if (cancelled) return;
    const t0 = performance.now();
    while (i < jobs.length && performance.now() - t0 < 40) {
      const j = jobs[i++];
      const r = runHeadless(setup, {
        creatureId: j.enc.creatureId, swarmTierId: j.enc.tierId, slots: emptyDeck, seed: j.seed,
        maxSeconds: CREW_PDW_MAX_SECONDS, fightToDeath: true, turnDegPerSec: measuredTurnForSeed(j.seed), speedKts: MEASURED_SPEED_KTS,
        simulateCrew: true, crewTotal, armedCrew: j.armed,
      });
      const a = (acc[crewPdwCellKey(j.enc.key, j.armed)] ||= { ttk: [], hpLeft: [], lost: [], armedLost: [], armed: [], deck: [], hull: [] });
      if (r.outcome === 'killed') a.ttk.push(r.seconds); else a.hpLeft.push(r.creatureHpLeftPct);
      a.lost.push(r.crewLost + r.crewSnatched);
      a.armedLost.push(r.armedLost);
      a.armed.push(r.crewArmed);
      a.deck.push(r.buildingDamage);
      a.hull.push(r.hullDamage);
    }
    onProgress(i, jobs.length);
    if (i < jobs.length) { setTimeout(step, 0); return; }
    const cells: Record<string, CrewPdwCell> = {};
    for (const [k, a] of Object.entries(acc)) {
      const runs = a.ttk.length + a.hpLeft.length;
      cells[k] = {
        runs, kills: a.ttk.length,
        ttkMean: a.ttk.length ? Number(mean(a.ttk).toFixed(1)) : null,
        ttkMin: a.ttk.length ? Number(Math.min(...a.ttk).toFixed(1)) : null,
        ttkMax: a.ttk.length ? Number(Math.max(...a.ttk).toFixed(1)) : null,
        hpLeftMean: Math.round(mean(a.hpLeft)),
        crewLostMean: Number(mean(a.lost).toFixed(1)),
        armedLostMean: Number(mean(a.armedLost).toFixed(1)),
        armedMean: Number(mean(a.armed).toFixed(1)),
        deckDamageMean: Math.round(mean(a.deck)),
        hullDamageMean: Math.round(mean(a.hull)),
      };
    }
    const cc = setup.crewConfig;
    onDone({
      fingerprint, ranAt: new Date().toLocaleString(), rulesVersion: MEASURED_RULES_VERSION, seeds, crewTotal,
      pdw: { damage: cc?.pdwDamage ?? 0, fireRate: cc?.pdwFireRate ?? 0, range: cc?.pdwRange ?? 0 },
      encounters, counts, cells,
    });
  };
  setTimeout(step, 0);
  return () => { cancelled = true; };
}
