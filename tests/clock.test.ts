/** The live view must run the same fight at every sim speed and frame rate. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLiveClock } from '../src/engine/clock';
import { ship } from './helpers';

/** 40 s of a Dreadlot attack, played live at a sim speed and frame rate. */
function play(speed: number, fps: number) {
  const e = ship(1);
  e.spawnCreature('dreadlot', true);
  let steps = 0, maxTilt = 0;
  const clock = createLiveClock((dt) => { if (steps < 2400) { e.tick(dt); steps++; maxTilt = Math.max(maxTilt, Math.abs(e.behemoth.tiltAngle)); } }, () => 0);
  while (steps < 2400) clock.advance(1 / fps, speed);
  const c = e.creatures[0];
  return { hull: e.behemoth.hullHp, maxTilt, rams: e.stats.rammingEventsCount, x: c?.x, y: c?.y, hp: c?.hp };
}

const normal = play(1, 60);
test('a ram tilts the ship by the 10–15° it is set to', () => {
  assert.ok(normal.rams > 0);
  assert.ok(normal.maxTilt > 9.5 && normal.maxTilt < 15.5, `${normal.maxTilt}°`);
});
for (const [speed, fps] of [[0.5, 60], [2, 60], [4, 60], [4, 8], [1, 120], [1, 144]]) test(`same fight at ${speed}X, ${fps} fps`, () => assert.deepEqual(play(speed, fps), normal));

test('sim time keeps up with real time × speed', () => {
  let t = 0;
  const clock = createLiveClock((dt) => { t += dt; }, () => 0);
  for (let i = 0; i < 600; i++) clock.advance(1 / 60, 2);
  assert.ok(Math.abs(t - 20) < 0.05, `${t} s`);
});

test('a slow computer gets slower time, not a growing backlog', () => {
  let ms = 0, steps = 0;
  const clock = createLiveClock(() => { ms += 30; steps++; }, () => ms); // each step costs 30 ms
  for (let i = 0; i < 100; i++) clock.advance(0.1, 4);
  assert.equal(steps, 100);
});
