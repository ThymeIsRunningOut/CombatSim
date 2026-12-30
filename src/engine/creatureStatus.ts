/** What a creature is doing right now, for the 2D and 3D views. */
import type { SimulationEngine } from './simulation';
import type { CreatureRuntimeInstance } from '../types/combat';
import type { BehaviorNode } from '../types/behavior';

/** The behaviour-tree node the creature is on. */
export function activeBehaviorNode(engine: SimulationEngine, c: CreatureRuntimeInstance): BehaviorNode | undefined {
  const id = engine.behaviorRuntimeStates.get(c.id)?.activeNodeId;
  return id ? engine.behaviorTrees.get(c.defId)?.nodes.find((n) => n.id === id) : undefined;
}

/** Status chip: [label, colour], or null when it is just swimming. */
export function creatureStatusChip(engine: SimulationEngine, c: CreatureRuntimeInstance): [string, string] | null {
  const def = engine.creatureDefs.get(c.defId);
  if (c.stunned) return ['STUNNED', '#facc15'];
  if (activeBehaviorNode(engine, c)?.type === 'barrel_roll') return ['BARREL ROLL', '#c4b5fd'];
  if (c.spooked) return ['DODGE', '#fbbf24'];
  if ((c.dodgeTimer ?? 0) > 0) return ['SIDESTEP', '#c4b5fd'];
  if (c.ramPhase === 'windup') return [def?.attackStyle === 'ram' ? 'LINING UP' : 'GATHERING', '#fbbf24'];
  if (c.ramPhase === 'charge') return [def?.attackStyle === 'ram' ? 'RAM DASH' : 'TAKE-OFF RUN', '#f97316'];
  if (c.isHoveringDeck) return ['OVER DECK', '#e7dcc4'];
  if (c.isFlying && !def?.isFlying) return ['AIRBORNE', '#e7dcc4'];
  if (c.drainArrived) return ['DRAINING', '#a78bfa'];
  if (c.underwater) return ['SUBMERGED', '#38bdf8'];
  return null;
}
