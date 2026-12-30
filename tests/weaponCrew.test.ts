/** Weapon crew rules (Dec 30 2026): one gunner per weapon, no gunner = no fire, Defence +25% before armor. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SimulationEngine } from '../src/engine/simulation';
import type { CrewSpecialization } from '../src/data/crewTraits';
import type { WeaponSlot } from '../src/types/combat';
import { deckOf, presets, run, ship } from './helpers';

const gunner = (e: SimulationEngine, s: WeaponSlot) => e.crewAgents.find((a) => a.assignedJobSlotId === s.id)!;
const housing = (e: SimulationEngine) => e.behemoth.buildingSlots.find((b) => b.building?.category === 'housing')!;
/** Raw damage of every hit that reaches a creature. */
const recordHits = (e: SimulationEngine) => {
  const hits: number[] = [];
  const real = e.applyDamageToCreature.bind(e);
  e.applyDamageToCreature = ((c: any, type: any, raw: number, ...rest: any[]) => { hits.push(raw); return (real as any)(c, type, raw, ...rest); }) as any;
  return hits;
};

test('a new ship and every loaded deck are fully crewed, one job per person', () => {
  const e = ship();
  for (const deck of [null, 'gatling_gun', 'photon_gun']) {
    if (deck) e.applyDeckLoadout(deckOf(deck), presets.weapons);
    assert.ok(e.behemoth.slots.length > 0 && e.behemoth.slots.every((s) => s.crewState === 'manned'));
    const jobs = e.crewAgents.map((a) => a.assignedJobSlotId).filter((j) => j?.startsWith('wpn_'));
    assert.equal(new Set(jobs).size, e.behemoth.slots.length);
  }
});

test('Defence crew are about 3.75% of the crew and go to the weapons first', () => {
  let defence = 0, crew = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const e = ship(seed);
    const d = e.crewAgents.filter((a) => a.specialization === 'defence');
    defence += d.length; crew += e.crewAgents.length;
    assert.equal(e.behemoth.slots.filter((s) => gunner(e, s).specialization === 'defence').length, Math.min(d.length, e.behemoth.slots.length));
  }
  assert.ok(Math.abs(defence / crew - 0.0375) < 0.006, `${(100 * defence) / crew}%`);
});

for (const w of ['gatling_gun', 'photon_gun', 'grenade_launcher']) test(`${w}: +25% raw damage with a Defence gunner, silent without one`, () => {
  const meanHit = (who: CrewSpecialization | null | 'nobody') => {
    const e = ship(3, { specializationChance: 0 });
    e.applyDeckLoadout({ [w === 'gatling_gun' ? 'port_fore@3,0,0' : 'port_fore@3,0,1']: w }, presets.weapons);
    const g = gunner(e, e.behemoth.slots[0]);
    if (who === 'nobody') e.assignCrewMemberTo(g.id, 'job', null); else g.specialization = who;
    e.crewSimEnabled = false;
    e.spawnCreature('dreadlot', true, { x: 500, y: 60 });
    const hits = recordHits(e);
    run(e, 12);
    return hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : 0;
  };
  const regular = meanHit(null);
  assert.ok(regular > 0);
  assert.ok(Math.abs(meanHit('defence') / regular - 1.25) < 1e-6);
  assert.equal(meanHit('engineering'), regular);
  assert.equal(meanHit('nobody'), 0);
});

test('a dead gunner leaves the weapon unmanned until someone is assigned', () => {
  const e = ship(2);
  const s = e.behemoth.slots[0], g = gunner(e, s);
  e.crewAgents = e.crewAgents.filter((a) => a !== g);
  e.behemoth.crew--;
  run(e, 3);
  assert.equal(s.crewState, 'unmanned');
  assert.ok(e.logMessages.some((l) => l.text.includes('lost its gunner')));
  e.assignGunnerTo(e.crewAgents.find((a) => !a.assignedJobSlotId)!.id, s.id);
  assert.equal(s.crewState, 'manned');
});

test('weapons fire while their gunner shelters; a gunner with a PDW leaves the weapon until combat ends', () => {
  const e = ship(4);
  e.applyDeckLoadout(deckOf('gatling_gun'), presets.weapons);
  e.spawnCreature('veilfangs', true);
  assert.ok(run(e, 120, () => e.behemoth.slots.some((s) => s.isFiring && gunner(e, s)?.status === 'hidden')));
  if (!housing(e).utilities.some((u) => u)) e.addUtility(housing(e).id, 'pdk', 0);
  const s = e.behemoth.slots.find((x) => gunner(e, x)?.assignedHousingSlotId)!;
  e.engageCrew([gunner(e, s).id]);
  assert.equal(s.crewState, 'away');
  assert.ok(!run(e, 10, () => s.isFiring));
  e.despawnEnemies();
  run(e, 1);
  assert.equal(s.crewState, 'manned');
});

test('kits: healthiest crew first, Defence on a tie', () => {
  const e = ship(6, { specializationChance: 0 });
  const h = housing(e);
  const oneKit = () => { h.utilities = h.utilities.map(() => null); e.addUtility(h.id, 'pdk', 0); h.utilities[0]!.charges = 1; };
  const house = e.crewAgents.filter((a) => a.assignedHousingSlotId === h.id && !e.behemoth.buildingSlots.some((b) => b.id === a.assignedJobSlotId && b.utilities.some((u) => u)));
  const d = house[house.length - 1];
  d.specialization = 'defence';
  oneKit(); e.engageCrew(house.map((a) => a.id));
  assert.deepEqual(house.filter((a) => a.engaged), [d]);
  e.standDownCrew([d.id]);
  d.hp = 50;
  oneKit(); e.engageCrew(house.map((a) => a.id));
  assert.equal(d.engaged, false);
});
