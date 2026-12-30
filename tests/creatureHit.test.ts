/** Every hit on a creature follows the same rules, whether it comes from a turret or a crew PDW. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SimulationEngine } from '../src/engine/simulation';
import { run, ship } from './helpers';

/** One crew member shoots the creature with their PDW until something changes. */
function pdwShot(e: SimulationEngine) {
  const c = e.creatures[0];
  const home = e.behemoth.buildingSlots.find((b) => b.building?.category === 'housing')!;
  if (!home.utilities.some((u) => u)) e.addUtility(home.id, 'pdk', 0);
  e.engageCrew([e.crewAgents.find((a) => a.assignedHousingSlotId === home.id)!.id]);
  const before = c.hp + c.physicalArmor, charges = c.barrierCharges;
  assert.ok(run(e, 60, () => c.hp + c.physicalArmor < before || c.barrierCharges !== charges), 'the PDW never hit');
}
const turretHit = (e: SimulationEngine) => { const c = e.creatures[0]; e.applyDamageToCreature(c, 'Physical', 2, 0, c.x, c.y, 0, false); };

/** A calm, surfaced Aetherfin beside the ship, weapons removed. */
function scene(change: Record<string, unknown> = {}) {
  const e = ship(1, { specializationChance: 0 });
  e.applyDeckLoadout({}, []);
  Object.assign(e.creatureDefs.get('aetherfin')!, { physicalArmor: 0, armorClass: 0, barrierCharges: 0, ...change });
  e.spawnCreature('aetherfin', true, { x: 500, y: 360 });
  run(e, 0.5);
  return e;
}

for (const [who, hit] of [['turret', turretHit], ['PDW', pdwShot]] as const) {
  test(`${who}: counts in total damage and resets the calming clock`, () => {
    const e = scene();
    const c = e.creatures[0], hp = c.hp;
    hit(e);
    assert.ok(c.hp < hp);
    assert.ok(Math.abs(e.stats.totalDamageDealtToCreatures - (hp - c.hp)) < 1e-9);
    assert.ok(e.timeElapsed - c.lastBehemothHitTime! < 0.05);
  });

  test(`${who}: a Neutral creature fights back`, () => {
    const e = scene({ aggressionLocked: true });
    const c = e.creatures[0];
    if (who === 'PDW') { // armed while it hunts, then it turns Neutral
      const home = e.behemoth.buildingSlots.find((b) => b.building?.category === 'housing')!;
      if (!home.utilities.some((u) => u)) e.addUtility(home.id, 'pdk', 0);
      e.engageCrew([e.crewAgents.find((a) => a.assignedHousingSlotId === home.id)!.id]);
    }
    e.setCreatureAggression(c.id, 40);
    c.retaliateTimer = 0;
    const hp = c.hp;
    if (who === 'turret') hit(e); else assert.ok(run(e, 60, () => c.hp < hp), 'the PDW never hit');
    run(e, 0.1);
    assert.equal(c.targetKind, 'behemoth');
  });

  test(`${who}: raises the Power Barrier, then spends its charges`, () => {
    const e = scene({ barrierCharges: 3 });
    const c = e.creatures[0];
    hit(e);
    assert.equal(c.barrierCharges, 3);
    const hp = c.hp;
    hit(e);
    assert.equal(c.barrierCharges, 2);
    assert.equal(c.hp, hp);
  });

  test(`${who}: armor takes the hit first, minus Armor Class, at least 1`, () => {
    const e = scene({ physicalArmor: 50, armorClass: 4 });
    const c = e.creatures[0], hp = c.hp;
    hit(e);
    assert.equal(c.physicalArmor, 49);
    assert.equal(c.hp, hp);
  });
}
