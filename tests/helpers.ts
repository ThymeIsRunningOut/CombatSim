import { readFileSync } from 'node:fs';
import { SimulationEngine } from '../src/engine/simulation';
import { singleWeaponDeck } from '../src/engine/weaponGrid';
import { migratePresetSnapshot } from '../src/data/migrations';
import type { HeadlessSetup } from '../src/engine/headless';

/** Balance values frozen on Dec 30 2026: the checks look for changes in the code, not in the numbers being tuned. */
export const presets: any = migratePresetSnapshot(JSON.parse(readFileSync('tests/frozen-presets.json', 'utf8')));

export const fightSetup = (): HeadlessSetup => ({
  weapons: presets.weapons, creatures: presets.creatures, behaviorTrees: presets.behaviorTrees,
  hateMatrix: presets.hateMatrix, combatConfig: presets.combatConfig,
  crewConfig: presets.crewConfig, buildings: presets.buildings, deckLayout: presets.deckLayout,
});

export const deckOf = (weaponId: string | null) => (weaponId ? singleWeaponDeck(weaponId) : {});

/** A live ship (real crew), as in the Tactical view. */
export function ship(seed = 1, crew: Record<string, unknown> = {}): SimulationEngine {
  const e = new SimulationEngine(presets.weapons, presets.creatures);
  for (const [id, tree] of Object.entries(presets.behaviorTrees)) e.behaviorTrees.set(id, tree as any);
  e.setHateMatrix(presets.hateMatrix);
  e.setCombatConfig(presets.combatConfig);
  e.updateCrewConfig({ ...presets.crewConfig, ...crew });
  e.setBuildingCatalog(presets.buildings);
  e.setSimulationSeed(seed);
  e.applyDeckLayout(presets.deckLayout);
  return e;
}

/** Runs up to `seconds`; stops early (and returns true) once `until` is true. */
export function run(e: SimulationEngine, seconds: number, until?: () => boolean | void): boolean {
  for (let i = 0; i < seconds * 60; i++) { e.tick(1 / 60); if (until?.()) return true; }
  return false;
}
