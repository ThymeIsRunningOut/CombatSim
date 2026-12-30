import { HeadlessRunOptions, HeadlessRunResult, HeadlessSetup, runHeadless } from './headless';
import {
  deckForWeapon, measuredFingerprint, measuredTurnForSeed,
  MEASURED_MAX_SECONDS, GIVE_UP_MAX_SECONDS, MEASURED_RULES_VERSION, MEASURED_SPEED_KTS,
} from './measuredMatrix';

/**
 * Damage report (Dec 10 2026, TTK workstation → Damage tab): what each creature costs the ship, per efficiency band
 * plus "bored" (no weapons, until it loses interest). Same course as Measured (slow circle), but crew ARE simulated
 * (they shelter, run, get hit), nobody is armed, and the deck is destructible.
 *  - Efficient / Semi / Inefficient: one ALL-<weapon> deck per weapon, fought to the death (aggression locked, cap
 *    MEASURED_MAX_SECONDS); the bands are the creature's weapons ranked by mean kill time (fastest = Efficient).
 *  - Bored: empty deck, real aggression meter, stops when the creature drops into Retreat.
 */
export const DAMAGE_SEEDS = 4;
const DAMAGE_METHOD = 'damage-v1';

export type DamageBand = 'efficient' | 'semi' | 'inefficient' | 'bored';
export const DAMAGE_BANDS: DamageBand[] = ['efficient', 'semi', 'inefficient', 'bored'];

export interface DamagePools {
  hull: number;
  buildingCount: number;
  buildingHp: number;   // all buildings together
  mountCount: number;   // mounts on the ALL-<weapon> decks
  mountHp: number;
  crewCount: number;
  crewHp: number;       // all crew together
}

export interface DamageCell {
  creatureId: string;
  band: DamageBand;
  weaponId: string | null;   // null = no weapons (bored)
  runs: number;
  finished: number;          // kills (weapon bands) or give-ups (bored) before the cap
  seconds: number;           // mean fight length (kill / give-up / cap)
  hull: number;              // mean HP lost
  buildings: number;
  buildingsDestroyed: number;
  mounts: number;
  crewHp: number;
  crewLost: number;
}

export interface DamageReport {
  fingerprint: string;
  ranAt: string;
  rulesVersion: string;
  seeds: number;
  pools: DamagePools;
  cells: Record<string, DamageCell>; // key: `${creatureId}|${band}`
}

export const damageCellKey = (creatureId: string, band: DamageBand) => `${creatureId}|${band}`;
export const damageFingerprint = (input: unknown) => measuredFingerprint([DAMAGE_METHOD, MEASURED_RULES_VERSION, input]);
export const damageFightCount = (weapons: number, creatures: number) => (weapons + 1) * creatures * DAMAGE_SEEDS;

type Job = { creatureId: string; weaponId: string | null; opts: HeadlessRunOptions };

/** Runs the report in a pool of Web Workers (browser) or in small slices on the calling thread. Returns a cancel function. */
export function runDamageReport(
  setup: HeadlessSetup,
  deckPresets: Array<{ id: string; codeName: string; slots: Record<string, string | null> }>,
  fingerprint: string,
  onProgress: (done: number, total: number) => void,
  onDone: (r: DamageReport) => void,
  makeWorker?: () => Worker,
  workerCount = 1
): () => void {
  const emptyDeck: Record<string, string | null> = {};
  for (const id of ['port_0', 'port_1', 'port_2', 'port_3', 'starboard_0', 'starboard_1', 'starboard_2', 'starboard_3', 'aft_0', 'aft_1']) emptyDeck[id] = null;
  const jobs: Job[] = [];
  for (const c of setup.creatures) {
    for (const w of setup.weapons) {
      const deck = deckForWeapon(w.id, deckPresets);
      for (let s = 1; s <= DAMAGE_SEEDS; s++) {
        jobs.push({ creatureId: c.id, weaponId: w.id, opts: {
          creatureId: c.id, slots: deck.slots, seed: s, maxSeconds: MEASURED_MAX_SECONDS, fightToDeath: true,
          turnDegPerSec: measuredTurnForSeed(s), speedKts: MEASURED_SPEED_KTS, simulateCrew: true,
        } });
      }
    }
    for (let s = 1; s <= DAMAGE_SEEDS; s++) {
      jobs.push({ creatureId: c.id, weaponId: null, opts: {
        creatureId: c.id, slots: emptyDeck, seed: s, maxSeconds: GIVE_UP_MAX_SECONDS, fightToDeath: false, stopOnRetreat: true,
        turnDegPerSec: measuredTurnForSeed(s), speedKts: MEASURED_SPEED_KTS, simulateCrew: true,
      } });
    }
  }

  const results: Array<HeadlessRunResult | null> = jobs.map(() => null);
  let done = 0;
  let cancelled = false;
  let finished = false;

  const finish = () => {
    if (finished || cancelled) return;
    finished = true;
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const r1 = (x: number) => Math.round(x * 10) / 10;
    const groups = new Map<string, { creatureId: string; weaponId: string | null; rs: HeadlessRunResult[] }>();
    jobs.forEach((j, i) => {
      const k = `${j.creatureId}|${j.weaponId ?? ''}`;
      const g = groups.get(k) ?? { creatureId: j.creatureId, weaponId: j.weaponId, rs: [] };
      if (results[i]) g.rs.push(results[i]!);
      groups.set(k, g);
    });
    const summarize = (g: { creatureId: string; weaponId: string | null; rs: HeadlessRunResult[] }, band: DamageBand): DamageCell => {
      const rs = g.rs;
      const bored = g.weaponId === null;
      return {
        creatureId: g.creatureId, band, weaponId: g.weaponId, runs: rs.length,
        finished: rs.filter((r) => (bored ? r.retreatSeconds !== null : r.outcome === 'killed')).length,
        seconds: r1(mean(rs.map((r) => (bored && r.retreatSeconds !== null ? r.retreatSeconds : r.seconds)))),
        hull: Math.round(mean(rs.map((r) => r.hullHpLost))),
        buildings: Math.round(mean(rs.map((r) => r.buildingHpLost))),
        buildingsDestroyed: r1(mean(rs.map((r) => r.buildingsDestroyed))),
        mounts: Math.round(mean(rs.map((r) => r.mountHpLost))),
        crewHp: Math.round(mean(rs.map((r) => r.crewHpLost))),
        crewLost: r1(mean(rs.map((r) => r.crewLost))),
      };
    };
    const cells: Record<string, DamageCell> = {};
    for (const c of setup.creatures) {
      // Rank the creature's weapons by mean kill time (a run that hit the cap counts as the cap)
      const weaponGroups = setup.weapons
        .map((w) => groups.get(`${c.id}|${w.id}`))
        .filter((g): g is NonNullable<typeof g> => !!g && g.rs.length > 0)
        .sort((a, b) => mean(a.rs.map((r) => r.seconds)) - mean(b.rs.map((r) => r.seconds)));
      const order: DamageBand[] = ['efficient', 'semi', 'inefficient'];
      weaponGroups.slice(0, 3).forEach((g, i) => { cells[damageCellKey(c.id, order[i])] = summarize(g, order[i]); });
      const bored = groups.get(`${c.id}|`);
      if (bored && bored.rs.length) cells[damageCellKey(c.id, 'bored')] = summarize(bored, 'bored');
    }
    // Pools from the first weapon run (mounted deck); buildings and crew are the same for every run
    const firstArmed = results.find((r, i) => r && jobs[i].weaponId !== null) ?? results.find((r) => r);
    const p = firstArmed?.pools;
    const pools: DamagePools = p
      ? { hull: p.hull, buildingCount: p.buildingCount, buildingHp: p.buildingHp, mountCount: p.mountCount, mountHp: p.mountHp, crewCount: p.crewCount, crewHp: p.crewHp }
      : { hull: 0, buildingCount: 0, buildingHp: 0, mountCount: 0, mountHp: 0, crewCount: 0, crewHp: 0 };
    onDone({ fingerprint, ranAt: new Date().toLocaleString(), rulesVersion: MEASURED_RULES_VERSION, seeds: DAMAGE_SEEDS, pools, cells });
  };

  const record = (index: number, r: HeadlessRunResult) => {
    if (cancelled || results[index]) return;
    results[index] = r;
    done++;
  };

  let mainStarted = false;
  const runOnMainThread = () => {
    if (mainStarted) return;
    mainStarted = true;
    let i = 0;
    const step = () => {
      if (cancelled) return;
      const t0 = performance.now();
      while (i < jobs.length && performance.now() - t0 < 40) {
        const idx = i++;
        if (!results[idx]) record(idx, runHeadless(setup, jobs[idx].opts));
      }
      onProgress(done, jobs.length);
      if (i < jobs.length) { setTimeout(step, 0); return; }
      finish();
    };
    setTimeout(step, 0);
  };

  const workers: Worker[] = [];
  const stopWorkers = () => { for (const w of workers) w.terminate(); workers.length = 0; };
  if (makeWorker && jobs.length) {
    try {
      let next = 0;
      const feed = (w: Worker) => {
        if (cancelled) return;
        while (next < jobs.length && results[next]) next++;
        if (next < jobs.length) { const index = next++; w.postMessage({ type: 'job', index, opts: jobs[index].opts }); }
      };
      const fail = () => { if (cancelled || finished) return; stopWorkers(); runOnMainThread(); };
      for (let k = 0; k < Math.max(1, Math.min(workerCount, jobs.length)); k++) {
        const w = makeWorker();
        workers.push(w);
        w.onmessage = (ev: MessageEvent) => {
          const msg = ev.data as { type: string; index: number; result: HeadlessRunResult };
          if (msg.type !== 'result') return;
          record(msg.index, msg.result);
          onProgress(done, jobs.length);
          if (done >= jobs.length) { stopWorkers(); finish(); return; }
          feed(w);
        };
        w.onerror = fail;
        w.onmessageerror = fail;
        w.postMessage({ type: 'init', setup });
        feed(w);
      }
    } catch {
      stopWorkers();
      runOnMainThread();
    }
  } else {
    runOnMainThread();
  }
  return () => { cancelled = true; stopWorkers(); };
}
