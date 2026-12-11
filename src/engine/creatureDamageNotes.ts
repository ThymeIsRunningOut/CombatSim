import { CreatureDef, CrewSimulationConfig } from '../types/combat';
import { BehaviorNode, CreatureBehaviorTree } from '../types/behavior';
import { creatureAttackTargets } from './relations';

/** Group strike tick interval (behaviorRunner.ts, group_strike_target): each bat hits every 0.8 s. */
const GROUP_STRIKE_TICK_S = 0.8;

export interface DamageNote {
  label: string;
  value: string;
}

const n = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toFixed(2))));
const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * Short, data-driven summary of what one creature deals per hit / per second / per bat / per spike,
 * read from its def and behavior tree (the same values the engine uses). Shown next to each creature
 * in the damage infographic.
 */
export function creatureDamageNotes(
  def: CreatureDef,
  tree: CreatureBehaviorTree | undefined,
  crewConfig: CrewSimulationConfig
): DamageNote[] {
  const notes: DamageNote[] = [];
  const nodes: BehaviorNode[] = tree?.nodes ?? [];
  const targets = creatureAttackTargets(def);
  const isSwarm = (def.quantity ?? 1) > 1;

  if (isSwarm) {
    notes.push({ label: 'Swarm', value: `${def.waveCount ?? 1} wave(s) × ${def.quantity} bats, ${n(def.hp)} HP each` });
  }

  let usesDefaultStrike = false;
  for (const node of nodes) {
    if (node.type === 'deal_damage' && !def.canShootDeck) {
      if (node.damage) notes.push({ label: node.name || 'Strike', value: `${n(node.damage)} per hit` });
      else usesDefaultStrike = true;
    } else if (node.type === 'group_strike_target') {
      const dmg = node.damage || def.strikeDamageRate || 45;
      if (!node.damage) usesDefaultStrike = true;
      const dur = node.duration || 2.0;
      const hits = Math.floor((dur - 1e-6) / GROUP_STRIKE_TICK_S) + 1;
      const split = nodes.find((x) => x.type === 'split_swarm_groups');
      const squad = split ? `${split.groupMinSize ?? 3}–${split.groupMaxSize ?? 5}` : '4';
      notes.push({
        label: 'Squad dive',
        value: `${n(dmg)} per bat per hit, every ${GROUP_STRIKE_TICK_S} s × ${hits} hits; squads of ${squad} bats → ${n(dmg * hits)} per bat per dive; ${pct(node.crewAttackChance ?? 0.6)} on crew`,
      });
    } else if (node.type === 'short_circuit_drain') {
      const count = node.drainTargetCount ?? def.drainTargetCount ?? 4;
      const perSec = def.drainHpPerSec;
      const rate = perSec !== undefined ? `${n(perSec)} HP/s` : `${n(def.drainRatePct ?? 4)}% max HP/s`;
      const dur = node.duration ?? 7;
      const perTarget = perSec !== undefined ? ` → ${n(perSec * dur)} per target, ${n(perSec * dur * count)} total per latch` : '';
      notes.push({
        label: 'Drain',
        value: `${count} targets × ${rate} for ${n(dur)} s${perTarget}; ${pct(node.stunChance ?? def.drainStunChance ?? 0.1)} stun (${n(node.stunDuration ?? def.drainStunDuration ?? 10)} s)`,
      });
    }
  }

  if (def.canShootDeck) {
    const volleyNode = nodes.find((x) => x.type === 'deal_damage' && (x.spikeCount || x.spikeDamage));
    const count = Math.max(1, Math.round(volleyNode?.spikeCount ?? def.spikeCount ?? 5));
    const onBuilding = volleyNode?.spikeDamage ?? def.spikeDamage ?? 30;
    const onHull = def.spikeHullDamage ?? onBuilding;
    const crewChance = targets.has('crew') ? def.spikeCrewChance ?? 0 : 0;
    const crew = crewChance > 0 ? `; ${pct(crewChance)} of spikes hit crew for ${n(def.spikeCrewDamage ?? 30)}` : '';
    notes.push({
      label: 'Spike volley',
      value: `${count} spikes × ${n(onBuilding)} on a building / ${n(onHull)} on the hull (max ${n(count * Math.max(onBuilding, onHull))} per volley)${crew}`,
    });
    // Other deal_damage nodes (e.g. Keel Scrape) still deal their own damage
    for (const node of nodes) {
      if (node.type === 'deal_damage' && node.damage && node !== volleyNode && !/spike/i.test(node.name || '')) {
        notes.push({ label: node.name || 'Strike', value: `${n(node.damage)} per hit` });
      }
    }
  }

  if (usesDefaultStrike) {
    notes.push({ label: 'Default strike', value: `${n(def.strikeDamageRate)} per hit (nodes with no damage of their own)` });
  }

  if (targets.has('crew') && def.crewAttackInterval !== 0) {
    const every = def.crewAttackInterval ?? 1 / Math.max(0.1, crewConfig.damageFrequency);
    notes.push({ label: 'Deck crew attack', value: `${n(crewConfig.damageAmount)} every ${n(every)} s` });
  }

  return notes;
}
