import { WeaponDef, CreatureDef, HateMatrix, CombatConfig, CrewSimulationConfig } from '../types/combat';
import { CreatureBehaviorTree } from '../types/behavior';
import { runHeadless } from './headless';
import { CREATURE_AGGRESSION_START, CREATURE_AGGRESSION_THRESHOLDS } from './relations';
import { singleWeaponDeck, parsePlacementKey, SINGLE_WEAPON_DECK_COUNT } from './weaponGrid';
import { CREW_SPECIALIZATION_CHANCE, DEFENCE_DAMAGE_BONUS, expectedDefenceCrew } from '../data/crewTraits';
import { DEFAULT_CREW } from './simulation';

/**
 * Measured TTK matrix: each cell is the real simulation run headless (Behemoth sailing a slow wide circle, see
 * MEASURED_SPEED_KTS / MEASURED_TURN_DEG_PER_S) with a
 * single-weapon deck on the weapon grid (Dec 13 2026, weaponGrid.singleWeaponDeck: 9 Gatlings = 2 per side bay + 1 astern,
 * 4 Photons / 4 Grenade Launchers = 1 per side bay; the ALL GATLINGS / GRENADES / PHOTONS presets) -
 * against one creature, over several seeds.
 * TTK is measured from the first hit to the kill.
 */
export const MEASURED_SEEDS = 8;
export const MEASURED_MAX_SECONDS = 450; // Inefficient band runs to 6 min (fights halved Dec 30 2026; was 900)
/** Cap of the No Weapons row: losing interest wasn't halved with the fights, so it keeps the old 15 min. */
export const GIVE_UP_MAX_SECONDS = 900;
/** Stand-in for the player's navigation: the Behemoth sails a wide circle (MEASURED_SPEED_KTS, turning
 *  MEASURED_TURN_DEG_PER_S; odd seeds clockwise, even seeds counter-clockwise). Without it a creature that keeps
 *  attacking one spot of a stationary ship is covered by a single mount. */
export const MEASURED_TURN_DEG_PER_S = 1;
export const MEASURED_SPEED_KTS = 5;
/** Measurement method version: part of the fingerprint, so results from an older method show as stale. */
const MEASURED_METHOD = 'sailing-v2-weapon-grid';
/**
 * Version of the combat rules / AI code the results were measured with. Bump it whenever a code change alters kill
 * times without changing any stat (damage rules in math.ts, behavior runtime, aggression, measuring method):
 * older runs then show as stale and stop calibrating the Predicted matrix.
 */
export const MEASURED_RULES_VERSION = '2026-12-30'; // weapon crew (Defence bonus before armor), 450 s cap
export const measuredTurnForSeed = (seed: number) => (seed % 2 === 1 ? 1 : -1) * MEASURED_TURN_DEG_PER_S;

/**
 * Crew runs (Dec 30 2026): the same matrix with a different weapon crew. The crew can't die in these runs.
 *  none    = regular crew on every weapon: the baseline the kill-time bands are balanced on
 *  average = the Defence crew an average ship has (50 crew x 15% x 1/4 = 2), on random weapons per seed
 *  all     = a Defence specialist on every weapon (the ceiling)
 */
export type MeasuredCrewRun = 'none' | 'average' | 'all';
export const MEASURED_CREW_RUNS: MeasuredCrewRun[] = ['none', 'average', 'all'];
export const MEASURED_CREW_RUN_LABEL: Record<MeasuredCrewRun, string> = { none: 'No specialization', average: 'Average', all: 'All specialized' };

export function weaponCrewOptions(run: MeasuredCrewRun, crew?: Partial<CrewSimulationConfig>): { defenceGunners: number; defenceDamageBonus: number } {
  const bonus = crew?.defenceDamageBonus ?? DEFENCE_DAMAGE_BONUS;
  if (run === 'none') return { defenceGunners: 0, defenceDamageBonus: 0 };
  if (run === 'all') return { defenceGunners: 999, defenceDamageBonus: bonus };
  return { defenceGunners: expectedDefenceCrew(DEFAULT_CREW, crew?.specializationChance ?? CREW_SPECIALIZATION_CHANCE), defenceDamageBonus: bonus };
}

export interface MeasuredCell {
  weaponId: string;
  creatureId: string;
  runs: number;
  kills: number;
  ttkMean: number | null;   // s, first hit -> kill, over killed runs
  ttkMin: number | null;
  ttkMax: number | null;
}

/** No Weapons row: how long each creature keeps hunting a ship that never fires back (Dec 10 2026). */
export interface MeasuredGiveUp {
  creatureId: string;
  runs: number;
  gaveUp: number;           // runs where the creature dropped into Retreat before the cap
  mean: number | null;      // s from spawn until aggression fell below the Neutral threshold
  min: number | null;
  max: number | null;
}

/** Fights in one Measured run: every weapon x creature x seeds, plus the No Weapons row (no-specialization run only: nothing fires, so crew don't matter). */
export const measuredFightCount = (weapons: number, creatures: number, run: MeasuredCrewRun = 'none') => (weapons + (run === 'none' ? 1 : 0)) * creatures * MEASURED_SEEDS;

/** Rule-of-thumb give-up time (s) with the ship inside the aggro radius the whole time: calming starts after
 *  calmDelay without a hit, then falls calmRatePerMin until aggression is below the Neutral threshold. The Behemoth
 *  leaving the radius drops it faster (-5 / 15 s). */
export function estimateGiveUpSeconds(def: CreatureDef): number {
  const start = def.aggressionStart ?? CREATURE_AGGRESSION_START;
  const neutral = def.neutralThreshold ?? CREATURE_AGGRESSION_THRESHOLDS.neutral;
  const rate = def.calmRatePerMin ?? 10;
  const delay = def.calmDelay ?? 60;
  if (start < neutral) return 0;
  return rate > 0 ? delay + ((start - neutral) / rate) * 60 : Infinity;
}

export interface MeasuredMatrix {
  fingerprint: string;
  ranAt: string;
  cells: Record<string, MeasuredCell>; // key: `${weaponId}|${creatureId}`
  /** Formula (behaviour-adjusted) TTK per cell at run time: calibration = measured / formula. */
  formulaAtRun?: Record<string, number>;
  /** True when the run kept the deck alive (pure kill time; creatures could not burn out mounts / buildings). */
  keepDeckAlive?: boolean;
  /** MEASURED_RULES_VERSION at run time (missing on runs made before Nov 30 2026). */
  rulesVersion?: string;
  /** Codename of the deck used per weapon (ALL GATLINGS ...), or 'default mounts'. */
  decks?: Record<string, string>;
  /** Weapon crew of this run (missing = none) and how many weapons had a Defence specialist (999 = all). */
  crewRun?: MeasuredCrewRun;
  defenceGunners?: number;
  /** No Weapons row, per creature id (no-specialization run only; missing on runs made before Dec 10 2026). */
  giveUp?: Record<string, MeasuredGiveUp>;
}

/** Deck for a weapon: the ALL-<weapon> preset when one exists on the weapon grid (all mounts carry that weapon),
 *  else the standard single-weapon deck (weaponGrid.singleWeaponDeck). */
export function deckForWeapon(weaponId: string, presets: Array<{ id: string; codeName: string; slots: Record<string, string | null> }> = []) {
  const p = presets.find((x) => x.id.startsWith('all_') && Object.entries(x.slots).some(([, v]) => v)
    && Object.entries(x.slots).every(([k, v]) => !v || (v === weaponId && parsePlacementKey(k))));
  const n = SINGLE_WEAPON_DECK_COUNT[weaponId] ?? 4;
  return p ? { slots: p.slots, name: p.codeName } : { slots: singleWeaponSlots(weaponId), name: `${n} mounts (grid)` };
}

export const cellKey = (weaponId: string, creatureId: string) => `${weaponId}|${creatureId}`;

export function singleWeaponSlots(weaponId: string): Record<string, string | null> {
  return singleWeaponDeck(weaponId);
}

/** Fingerprint of every input that changes the outcome (results go stale when it changes). */
export function measuredFingerprint(input: unknown): string {
  const text = JSON.stringify([MEASURED_METHOD, input]);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export interface MeasuredSetup {
  weapons: WeaponDef[];
  creatures: CreatureDef[];
  behaviorTrees?: Record<string, CreatureBehaviorTree>;
  hateMatrix?: HateMatrix;
  combatConfig?: CombatConfig;
}

/** Runs the measured matrix in small time slices so the UI stays responsive. Returns a cancel function. */
export function runMeasuredMatrix(
  setup: MeasuredSetup,
  fingerprint: string,
  onProgress: (done: number, total: number) => void,
  onDone: (m: MeasuredMatrix) => void,
  presets: Array<{ id: string; codeName: string; slots: Record<string, string | null> }> = [],
  keepDeckAlive = false,
  crewRun: MeasuredCrewRun = 'none',
  crewConfig?: Partial<CrewSimulationConfig>
): () => void {
  const weaponCrew = weaponCrewOptions(crewRun, crewConfig);
  const decks = Object.fromEntries(setup.weapons.map((w) => [w.id, deckForWeapon(w.id, presets)]));
  const jobs: Array<{ w: string | null; c: string; seed: number }> = [];
  for (const w of setup.weapons) for (const c of setup.creatures) for (let s = 1; s <= MEASURED_SEEDS; s++) jobs.push({ w: w.id, c: c.id, seed: s });
  // No Weapons row: empty deck, real aggression meter (no lock), same sailing circle; stops when the creature gives up
  if (crewRun === 'none') for (const c of setup.creatures) for (let s = 1; s <= MEASURED_SEEDS; s++) jobs.push({ w: null, c: c.id, seed: s });
  const emptyDeck = singleWeaponSlots('');
  for (const k of Object.keys(emptyDeck)) emptyDeck[k] = null;
  const acc: Record<string, { ttk: number[]; runs: number }> = {};
  const giveUpAcc: Record<string, { t: number[]; runs: number }> = {};
  let i = 0;
  let cancelled = false;
  const step = () => {
    if (cancelled) return;
    const t0 = performance.now();
    while (i < jobs.length && performance.now() - t0 < 40) {
      const j = jobs[i++];
      if (j.w === null) {
        const r = runHeadless(setup, { creatureId: j.c, slots: emptyDeck, seed: j.seed, maxSeconds: GIVE_UP_MAX_SECONDS, fightToDeath: false, stopOnRetreat: true, turnDegPerSec: measuredTurnForSeed(j.seed), speedKts: MEASURED_SPEED_KTS, keepDeckAlive, simulateCrew: false });
        const g = (giveUpAcc[j.c] ||= { t: [], runs: 0 });
        g.runs++;
        if (r.retreatSeconds !== null) g.t.push(r.retreatSeconds);
        continue;
      }
      const r = runHeadless(setup, { creatureId: j.c, slots: decks[j.w].slots, seed: j.seed, maxSeconds: MEASURED_MAX_SECONDS, fightToDeath: true, turnDegPerSec: measuredTurnForSeed(j.seed), speedKts: MEASURED_SPEED_KTS, keepDeckAlive, simulateCrew: false, ...weaponCrew });
      const k = cellKey(j.w, j.c);
      const a = (acc[k] ||= { ttk: [], runs: 0 });
      a.runs++;
      if (r.outcome === 'killed') a.ttk.push(r.seconds - (r.firstHitSeconds ?? 0));
    }
    onProgress(i, jobs.length);
    if (i < jobs.length) { setTimeout(step, 0); return; }
    const cells: Record<string, MeasuredCell> = {};
    for (const [k, a] of Object.entries(acc)) {
      const [weaponId, creatureId] = k.split('|');
      const mean = a.ttk.length ? a.ttk.reduce((x, y) => x + y, 0) / a.ttk.length : null;
      cells[k] = {
        weaponId, creatureId, runs: a.runs, kills: a.ttk.length,
        ttkMean: mean === null ? null : Number(mean.toFixed(1)),
        ttkMin: a.ttk.length ? Number(Math.min(...a.ttk).toFixed(1)) : null,
        ttkMax: a.ttk.length ? Number(Math.max(...a.ttk).toFixed(1)) : null,
      };
    }
    const giveUp: Record<string, MeasuredGiveUp> = {};
    for (const [creatureId, g] of Object.entries(giveUpAcc)) {
      giveUp[creatureId] = {
        creatureId, runs: g.runs, gaveUp: g.t.length,
        mean: g.t.length ? Number((g.t.reduce((x, y) => x + y, 0) / g.t.length).toFixed(1)) : null,
        min: g.t.length ? Math.min(...g.t) : null,
        max: g.t.length ? Math.max(...g.t) : null,
      };
    }
    onDone({ fingerprint, ranAt: new Date().toLocaleString(), rulesVersion: MEASURED_RULES_VERSION, crewRun, defenceGunners: weaponCrew.defenceGunners, cells, giveUp: crewRun === 'none' ? giveUp : undefined, keepDeckAlive, decks: Object.fromEntries(Object.entries(decks).map(([k, d]) => [k, d.name])) });
  };
  setTimeout(step, 0);
  return () => { cancelled = true; };
}
