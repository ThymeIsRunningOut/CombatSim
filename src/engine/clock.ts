/**
 * Live clock (Dec 30 2026): the engine always moves in steps of 1/60 s, like the headless runs, whatever the frame rate or
 * sim speed. Bigger steps change fights (a ram tilts the ship less) and, past about 0.4 s, make the tilt spring blow up.
 */
export const SIM_STEP_S = 1 / 60;
/** Time one frame may spend on simulation. On a slow computer a high sim speed then runs slower instead of less accurately. */
const FRAME_BUDGET_MS = 24;

export interface LiveClock {
  /** Runs the steps due after `elapsedS` of real time at `speed`; returns how many ran. */
  advance(elapsedS: number, speed: number): number;
}

export function createLiveClock(tick: (dt: number) => void, now: () => number = () => performance.now()): LiveClock {
  let due = 0; // simulated seconds not run yet
  return {
    advance(elapsedS, speed) {
      due += Math.min(0.1, Math.max(0, elapsedS)) * speed; // a hidden tab doesn't have to catch up
      const start = now();
      let steps = 0;
      while (due >= SIM_STEP_S - 1e-9) {
        if (steps > 0 && now() - start > FRAME_BUDGET_MS) { due = 0; break; }
        tick(SIM_STEP_S);
        due -= SIM_STEP_S;
        steps++;
      }
      return steps;
    },
  };
}
