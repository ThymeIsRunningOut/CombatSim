/**
 * Headless seeded runs: one Behemoth (stationary, given deck loadout) vs one creature, simulated without
 * rendering. Used by the in-app "Headless runs" table and by offline scripts (same engine, same results).
 */
import { SimulationEngine } from './simulation';
import { knotsSpeedToPxPerSec } from './measurements';
import { WeaponDef, CreatureDef, HateMatrix, CombatConfig, BuildingDef, CrewSimulationConfig } from '../types/combat';
import { DeckLayoutEntry } from './deckGrid';
import { CreatureBehaviorTree } from '../types/behavior';
import { DEFENCE_DAMAGE_BONUS } from '../data/crewTraits';

export interface HeadlessSetup {
  weapons: WeaponDef[];
  creatures: CreatureDef[];
  behaviorTrees?: Record<string, CreatureBehaviorTree>;
  hateMatrix?: HateMatrix;
  combatConfig?: CombatConfig;
  /** Crew runs: the live crew config (PDW stats), building catalog and deck layout (default deck when missing). */
  crewConfig?: CrewSimulationConfig;
  buildings?: BuildingDef[];
  deckLayout?: DeckLayoutEntry[] | null;
}

export interface HeadlessRunOptions {
  creatureId: string;
  slots: Record<string, string | null>; // deck loadout (slot id -> weapon id)
  seed: number;
  maxSeconds?: number;      // default 240
  fightToDeath?: boolean;   // lock aggression so the creature never retreats (pure kill time). Default true
  /** Simple stand-in for the player's navigation: the Behemoth holds `speedKts` and turns at `turnDegPerSec`
   *  (+ = clockwise), sailing a wide circle, so creatures don't keep hitting the same spot and every mount gets to
   *  face them. Both 0 / undefined = stationary. */
  turnDegPerSec?: number;
  speedKts?: number;
  /** Restore every deck building and weapon mount to full health each tick: pure kill time, without the creature
   *  burning out the deck (the hull never sinks either way). */
  keepDeckAlive?: boolean;
  /** Simulate crew (default true). false = weapons vs creature only: crew are static targets, never engage or fire
   *  PDWs, never shelter or get snatched (Measured TTK runs; also several times faster). */
  simulateCrew?: boolean;
  /** Swarms: spawn this tier of the creature (CreatureDef.swarmTiers) instead of the default encounter. */
  swarmTierId?: string;
  /** Crew size (default: the ship's default crew). */
  crewTotal?: number;
  /** Arm this many crew when combat starts (Personal Defence Kit in every utility slot; crew who can't reach a kit
   *  stay unarmed). Undefined = nobody is engaged. */
  armedCrew?: number;
  /** End the run the moment the creature's aggression drops into Retreat (it has lost interest); the time is
   *  `retreatSeconds`. Used by the No Weapons row of the Measured matrix. */
  stopOnRetreat?: boolean;
  /** Weapon crew (Dec 30 2026). Every weapon in a headless run has a crew member who can't die; this many weapons (picked at
   *  random per seed) have a Defence specialist. Default 0 = no specialization, the balance baseline. */
  defenceGunners?: number;
  /** Damage bonus of those weapons (crewConfig.defenceDamageBonus). */
  defenceDamageBonus?: number;
}

export type HeadlessOutcome = 'killed' | 'escaped' | 'timeout';

export interface HeadlessRunResult {
  creatureId: string;
  seed: number;
  outcome: HeadlessOutcome;
  seconds: number;           // time of kill / escape / cap
  firstHitSeconds: number | null;
  creatureHpLeftPct: number; // 0 when killed
  hullDamage: number;
  buildingDamage: number;    // total damage to the Behemoth minus hull damage
  buildingsDestroyed: number;
  crewLost: number;
  crewSnatched: number;
  ramsTaken: number;
  peakTiltDeg: number;
  peakPowerDraw: number;
  gridTrips: number;
  ammoUsed: number;
  crewArmed: number;         // crew actually engaged (armedCrew runs)
  armedLost: number;         // of those, killed or snatched
  /** First time the creature's aggression fell into Retreat (lost interest / driven off), or null. */
  retreatSeconds: number | null;
  /** Exact HP lost per pool over the run (Dec 10 2026, Damage tab): sums of max - current at the end, so
   *  overkill is not counted and crew strikes never count as building damage. Crew = HP lost incl. the dead. */
  hullHpLost: number;
  buildingHpLost: number;
  mountHpLost: number;
  crewHpLost: number;
  /** The ship's pools at the start of the run (real hull max, before headless makes it unsinkable). */
  pools: { hull: number; buildingCount: number; buildingHp: number; mountCount: number; mountHp: number; crewCount: number; crewHp: number };
}

const DT = 1 / 60;

/** Runs one seeded headless engagement. Deterministic for identical inputs. */
export function runHeadless(setup: HeadlessSetup, opts: HeadlessRunOptions): HeadlessRunResult {
  const maxSeconds = opts.maxSeconds ?? 240;
  const fightToDeath = opts.fightToDeath ?? true;
  const creatures = setup.creatures.map((c) => (c.id === opts.creatureId && fightToDeath ? { ...c, aggressionLocked: true } : c));
  const e = new SimulationEngine(setup.weapons, creatures);
  // Fixed weapon crew instead of real gunners (set first, so building staff aren't reshuffled around the guns)
  const weaponCrew = { defence: opts.defenceGunners ?? 0, bonus: opts.defenceDamageBonus ?? DEFENCE_DAMAGE_BONUS, seed: opts.seed };
  e.testWeaponCrew = weaponCrew;
  if (setup.behaviorTrees) for (const [k, t] of Object.entries(setup.behaviorTrees)) e.behaviorTrees.set(k, t);
  if (setup.hateMatrix) e.setHateMatrix(setup.hateMatrix);
  if (setup.combatConfig) e.setCombatConfig(setup.combatConfig);
  if (setup.crewConfig) e.updateCrewConfig(setup.crewConfig);
  if (setup.buildings?.length) e.setBuildingCatalog(setup.buildings);
  if (opts.crewTotal) { e.behemoth.maxCrew = opts.crewTotal; e.behemoth.crew = opts.crewTotal; }
  e.setSimulationSeed(opts.seed); // reseeds and resets
  if (setup.deckLayout?.length) e.applyDeckLayout(setup.deckLayout);
  e.applyDeckLoadout(opts.slots, setup.weapons);
  e.setTestWeaponCrew(weaponCrew);
  for (const a of e.crewAgents) a.specialization = null; // baseline: nobody else is specialized (PDW runs included)
  // Armed crew: everyone housed / employed where possible, a kit in every utility slot, the first N with kit access
  const armedTarget = opts.armedCrew ?? 0;
  let armCandidates: string[] = [];
  if (armedTarget > 0) {
    e.autoAssignCrew('housing');
    e.autoAssignCrew('job');
    for (const s of e.behemoth.buildingSlots) {
      if (!s.utilities?.length) continue;
      s.utilities = s.utilities.map(() => null);
      for (let k = 0; k < s.utilities.length; k++) e.addUtility(s.id, 'pdk', k);
    }
    armCandidates = e.crewAgents.filter((a) => e.findKitFor(a)).map((a) => a.id).slice(0, armedTarget);
  }
  let armedIds: string[] = [];
  e.crewSimEnabled = opts.simulateCrew ?? true;
  e.behemoth.dangerousEvent = null; // headless / Measured runs never have a dangerous event (storm: crew test only)
  const realHullMax = e.behemoth.maxHullHp;
  const liveBuildings0 = e.behemoth.buildingSlots.filter((b) => b.building);
  const liveMounts0 = e.behemoth.slots.filter((w) => w.weapon);
  const crewHp0 = e.crewAgents.reduce((a, c) => a + c.hp, 0);
  const pools = {
    hull: realHullMax,
    buildingCount: liveBuildings0.length,
    buildingHp: liveBuildings0.reduce((a, b) => a + b.maxHealth, 0),
    mountCount: liveMounts0.length,
    mountHp: liveMounts0.reduce((a, w) => a + w.maxHealth, 0),
    crewCount: e.crewAgents.length,
    crewHp: crewHp0,
  };
  const hull0 = e.behemoth.maxHullHp = 1e9;
  e.behemoth.hullHp = hull0; // never sink: measure damage over the whole engagement
  e.spawnCreature(opts.creatureId, true, undefined, opts.swarmTierId);
  const target = e.creatures[0];
  const maxHp = target ? target.maxHp + target.maxPhysicalArmor : 1;

  let firstHit: number | null = null;
  let peakTilt = 0;
  let trips = 0;
  let wasTripped = false;
  let outcome: HeadlessOutcome = 'timeout';
  let retreatAt: number | null = null;
  let escapedFlag = false;
  const origLog = e.addLog.bind(e);
  e.addLog = (text, type) => {
    if (text.startsWith('[ESCAPED]')) escapedFlag = true;
    return origLog(text, type);
  };

  const steps = Math.round(maxSeconds / DT);
  let i = 0;
  const turn = opts.turnDegPerSec ?? 0;
  const sailKts = opts.speedKts ?? 0;
  const sailPx = knotsSpeedToPxPerSec(sailKts) * DT;
  for (; i < steps; i++) {
    if (turn !== 0 || sailKts > 0) {
      // No waypoints: the engine's own navigation idles, so the course is applied here
      e.behemoth.heading = (e.behemoth.heading + turn * DT + 360) % 360;
      e.vesselCenter.heading = e.behemoth.heading;
      e.behemoth.speed = sailKts;
      e.vesselCenter.speed = sailKts;
      const h = (e.behemoth.heading * Math.PI) / 180;
      e.vesselCenter.x += Math.cos(h) * sailPx;
      e.vesselCenter.y += Math.sin(h) * sailPx;
    }
    e.tick(DT);
    if (armCandidates.length && !armedIds.length && e.behemoth.inCombat) {
      e.engageCrew(armCandidates);
      armedIds = armCandidates.filter((id) => e.crewAgents.some((a) => a.id === id && a.engaged));
    }
    if (opts.keepDeckAlive) {
      for (const b of e.behemoth.buildingSlots) b.health = b.maxHealth;
      for (const w of e.behemoth.slots) w.health = w.maxHealth;
    }
    const c = e.creatures[0];
    if (firstHit === null && c && (c.hp + c.physicalArmor) < maxHp) firstHit = e.timeElapsed;
    if (retreatAt === null && c && c.aggressionState === 'retreat') {
      retreatAt = e.timeElapsed;
      if (opts.stopOnRetreat) { outcome = 'escaped'; break; }
    }
    peakTilt = Math.max(peakTilt, Math.abs(e.behemoth.tiltAngle));
    if (e.behemoth.accumulatorOverloaded && !wasTripped) trips++;
    wasTripped = e.behemoth.accumulatorOverloaded;
    if (e.creatures.length === 0) {
      outcome = escapedFlag ? 'escaped' : 'killed';
      // A creature can drop into Retreat and flee within the same tick: count its escape as giving up
      if (escapedFlag && retreatAt === null) retreatAt = e.timeElapsed;
      break;
    }
  }
  const left = e.creatures[0];
  const hullDamage = hull0 - e.behemoth.hullHp;
  const ammo = Object.values(e.stats.totalAmmoConsumed).reduce((a, b) => a + b, 0);
  return {
    creatureId: opts.creatureId,
    seed: opts.seed,
    outcome,
    seconds: Number(e.timeElapsed.toFixed(1)),
    firstHitSeconds: firstHit === null ? null : Number(firstHit.toFixed(1)),
    creatureHpLeftPct: outcome === 'killed' ? 0 : left ? Math.round(((left.hp + left.physicalArmor) / maxHp) * 100) : 0,
    hullDamage: Math.round(hullDamage),
    buildingDamage: Math.round(Math.max(0, e.stats.totalDamageTakenByBehemoth - hullDamage)),
    buildingsDestroyed: e.stats.buildingsDestroyed ?? 0,
    crewLost: e.stats.crewLost ?? 0,
    crewSnatched: e.stats.crewSnatched ?? 0,
    ramsTaken: e.stats.rammingEventsCount,
    peakTiltDeg: Number(peakTilt.toFixed(1)),
    peakPowerDraw: Math.round(e.stats.peakPowerDraw),
    gridTrips: trips,
    ammoUsed: ammo,
    crewArmed: armedIds.length,
    armedLost: armedIds.filter((id) => !e.crewAgents.some((a) => a.id === id)).length,
    retreatSeconds: retreatAt === null ? null : Number(retreatAt.toFixed(1)),
    hullHpLost: Math.round(hullDamage),
    buildingHpLost: Math.round(e.behemoth.buildingSlots.filter((b) => b.building).reduce((a, b) => a + Math.max(0, b.maxHealth - b.health), 0)),
    mountHpLost: Math.round(e.behemoth.slots.filter((w) => w.weapon).reduce((a, w) => a + Math.max(0, w.maxHealth - w.health), 0)),
    crewHpLost: Math.round(crewHp0 - e.crewAgents.reduce((a, c) => a + Math.max(0, c.hp), 0)),
    pools,
  };
}

export interface HeadlessSummary {
  creatureId: string;
  loadoutId: string;
  loadoutName: string;
  runs: number;
  kills: number;
  escapes: number;
  timeouts: number;
  ttkMean: number | null;    // over kills only
  ttkMin: number | null;
  ttkMax: number | null;
  hullDamageMean: number;
  buildingsDestroyedMean: number;
  crewLostMean: number;
  ramsMean: number;
  peakTiltMax: number;
}

export function summarizeRuns(creatureId: string, loadoutId: string, loadoutName: string, runs: HeadlessRunResult[]): HeadlessSummary {
  const kills = runs.filter((r) => r.outcome === 'killed');
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const t = kills.map((r) => r.seconds);
  return {
    creatureId, loadoutId, loadoutName,
    runs: runs.length,
    kills: kills.length,
    escapes: runs.filter((r) => r.outcome === 'escaped').length,
    timeouts: runs.filter((r) => r.outcome === 'timeout').length,
    ttkMean: t.length ? Number(mean(t).toFixed(1)) : null,
    ttkMin: t.length ? Math.min(...t) : null,
    ttkMax: t.length ? Math.max(...t) : null,
    hullDamageMean: Math.round(mean(runs.map((r) => r.hullDamage))),
    buildingsDestroyedMean: Number(mean(runs.map((r) => r.buildingsDestroyed)).toFixed(1)),
    crewLostMean: Number(mean(runs.map((r) => r.crewLost)).toFixed(1)),
    ramsMean: Number(mean(runs.map((r) => r.ramsTaken)).toFixed(1)),
    peakTiltMax: Math.max(0, ...runs.map((r) => r.peakTiltDeg)),
  };
}
