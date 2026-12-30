/**
 * Replays a fixed set of fights and compares every result with the saved ones: a refactor must not move a single number.
 * Meant to change fights? Check the differences, then `npm run test:save`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { runHeadless, type HeadlessRunOptions } from '../src/engine/headless';
import { MEASURED_SPEED_KTS, measuredTurnForSeed } from '../src/engine/measuredMatrix';
import { deckOf, fightSetup, presets } from './helpers';

const setup = fightSetup();
const fights: Array<{ name: string; opts: HeadlessRunOptions }> = [];
const add = (name: string, opts: Omit<HeadlessRunOptions, 'speedKts' | 'turnDegPerSec'>) =>
  fights.push({ name, opts: { speedKts: MEASURED_SPEED_KTS, turnDegPerSec: measuredTurnForSeed(opts.seed), ...opts } });
for (const c of presets.creatures) {
  for (const w of presets.weapons) for (const seed of [1, 2]) add(`${c.id} · ${w.id} · seed ${seed}`, { creatureId: c.id, slots: deckOf(w.id), seed, maxSeconds: 450, simulateCrew: false });
  add(`${c.id} · Defence crew on 2 weapons`, { creatureId: c.id, slots: deckOf('gatling_gun'), seed: 3, maxSeconds: 300, simulateCrew: false, defenceGunners: 2 });
  add(`${c.id} · no weapons, crew on deck`, { creatureId: c.id, slots: {}, seed: 4, maxSeconds: 120, simulateCrew: true });
  add(`${c.id} · until it loses interest`, { creatureId: c.id, slots: {}, seed: 5, maxSeconds: 900, simulateCrew: false, fightToDeath: false, stopOnRetreat: true });
}
for (const t of ['lesser', 'greater']) add(`veilfangs ${t} · grenade_launcher`, { creatureId: 'veilfangs', swarmTierId: t, slots: deckOf('grenade_launcher'), seed: 1, maxSeconds: 300, simulateCrew: false });
for (const c of ['veilfangs', 'thunder_leviarch']) add(`${c} · 30 armed crew`, { creatureId: c, slots: {}, seed: 1, maxSeconds: 200, simulateCrew: true, armedCrew: 30 });

// Sine / cosine differ in the last digit between processors and Node versions, and a fight amplifies that: one file per kind of machine
const machine = `${process.arch}-v8-${process.versions.v8.split('.').slice(0, 2).join('.')}`;
const file = `tests/saved-fights/${machine}.json`;

if (process.env.SAVE_FIGHTS) {
  test(`save ${fights.length} fights`, () => {
    const out = Object.fromEntries(fights.map((f) => [f.name, runHeadless(setup, f.opts)]));
    mkdirSync('tests/saved-fights', { recursive: true });
    writeFileSync(file, JSON.stringify(out, null, 1));
    console.log(`Saved to ${file}`);
  });
} else if (!existsSync(file)) {
  test('replayed fights', (t) => t.skip(`no saved fights for this machine (${machine}). On code you trust, run: npm run test:save`));
} else {
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  for (const f of fights) test(f.name, () => {
    assert.ok(saved[f.name], 'new fight: run npm run test:save');
    assert.deepEqual(JSON.parse(JSON.stringify(runHeadless(setup, f.opts))), saved[f.name]);
  });
}
