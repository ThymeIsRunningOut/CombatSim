/** A clone (Tuning → Clone) is the same creature under another id: it must fight exactly like the original. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runHeadless } from '../src/engine/headless';
import { deckOf, fightSetup, presets } from './helpers';

for (const source of presets.creatures) for (const weapon of [null, 'photon_gun']) test(`${source.id} clone, ${weapon ?? 'no weapons'}`, () => {
  const id = 'creature_with_another_name';
  const base = fightSetup();
  const setup = { ...base, creatures: [...base.creatures, { ...structuredClone(source), id }], behaviorTrees: { ...base.behaviorTrees, [id]: { ...structuredClone(base.behaviorTrees![source.id]), creatureDefId: id } } };
  const fight = (creatureId: string) => ({ ...runHeadless(setup, { creatureId, slots: deckOf(weapon), seed: 1, maxSeconds: 150, speedKts: 5, turnDegPerSec: 1, simulateCrew: false }), creatureId: '' });
  assert.deepEqual(fight(id), fight(source.id));
});
