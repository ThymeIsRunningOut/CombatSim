import { BehaviorNodeType } from '../types/behavior';

/** One-paragraph explanation of what happens in each behavior-tree node, shown at the top of the node inspector. */
export const NODE_DESCRIPTIONS: Record<BehaviorNodeType, string> = {
  // ---- Actions ----
  approach: 'Moves toward the Behemoth at the node speed until within Min Distance, then continues to the next node. The Dreadlot uses it for its ram: cruise in, line up beside the hull, then dash and complete the node on contact.',
  deal_damage: 'Delivers one attack (Damage, or the creature\'s Strike Damage if empty) to the chosen target: hull, buildings or crew. Counts toward "until dealt damage". The Dreadlot coasts under the hull right after its ram.',
  retreat: 'Backs away from the Behemoth (or its hull, in hull mode) until Min Distance is reached, then continues. A submerged Dreadlot first slides out from under the hull and resurfaces once clear.',
  run_away: 'Flees at full speed along a curving path away from the Behemoth, diving underwater to cut incoming damage.',
  hide: 'Submerges: the creature takes reduced damage while hidden and can\'t be targeted by everything.',
  wait_idle: 'Holds position, gliding to a stop instead of halting abruptly, for the node duration.',
  scatter: 'Swarm only: units burst away from the swarm centre (or straight away from the ship) and formation integrity drops.',
  reform: 'Swarm only: units pull back into a formation (grid, circle, wedge or line) around the leader, target or anchor, raising formation integrity.',
  boids_flock: 'Swarm only: cruises as a flock (separation, alignment, cohesion) around the ship. If hit, can branch to a scatter reaction.',
  split_swarm_groups: 'Swarm only: splits the swarm into small squads (e.g. 3–5 units) for deck attacks.',
  group_approach_building: 'Swarm only: each squad flies to its chosen deck building. Aborts back to full pursuit if the ship outruns the squads.',
  group_strike_target: 'Swarm only: squads hover over their building and strike every 0.8 s for the duration, hitting the building or crew (Crew Attack Chance). Damage is split among the squad.',
  return_to_swarm: 'Swarm only: squads leave the deck and fly back out to a cruising disc beside the ship to regroup.',
  charge_orbit: 'Circles the Behemoth in a tangential orbit, alternating between the surface and the depths: the Aetherfin\'s charging stage before a drain, or the Leviarch\'s stalking orbit before a breach.',
  short_circuit_drain: 'Approaches the hull, latches onto its side next to the deck, and drains several buildings / mounts at once (Drain %/s), with a chance to stun them.',
  flock_dissipate_regroup: 'Swarm only: when hit, units scatter away from the impact at high speed, form squads that dive at buildings and crew, then regroup on the opposite side of the ship.',
  barrel_roll: 'Leviarch: quick evasive sprint 60–90° away from the ship at burst speed, then slows so it stays in the fight.',
  // ---- Conditions ----
  until_dealt_damage: 'Waits until the creature has dealt the target amount of damage, then takes the true branch. Takes the false branch after 10 s if one is connected.',
  until_received_damage: 'Waits until the creature has taken the target amount of damage, then takes the true branch. Takes the false branch after 8 s if one is connected.',
  until_aggression: 'Checks the creature\'s aggression against the target value (default: its Pursue threshold) and branches true / false.',
  for_seconds: 'Waits for the duration (s), then continues.',
  once: 'Takes the true branch the first time it is reached, the false branch every time after.',
  health_threshold: 'Compares current HP % with the target % and branches true / false (e.g. enrage below 50%).',
  distance_check: 'Compares the distance to the Behemoth (centre, or hull gap in hull mode) with the threshold and branches true / false.',
  swarm_size: 'Swarm only: compares the number of living units with the target size and branches true / false.',
  formation_integrity: 'Swarm only: compares formation integrity % with the target and branches true / false.',
  // ---- Flow ----
  repeat: 'Loops its branch the set number of times (or forever), then takes the false branch.',
  branch_switch: 'Picks a branch by random chance, or by aggression (Pursue level or above takes the true branch).',
  state_transition: 'Moves the tree into another state (group of nodes) and continues from its entry.',
  parallel_execute: 'Starts the primary branch and records the secondary branches to run alongside it.',
  // ---- Special ----
  swarm_coordination: 'Swarm only: sets formation integrity (coherence) and continues; used to sync squads.',
  phase_trigger: 'Advances the creature to a boss phase (or the next one) and continues.',
  event_listener: 'Placeholder that passes straight through to the next node.',
};
