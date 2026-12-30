/**
 * Creature special behaviour and looks as settings (Dec 30 2026). The engine and the views read these, never a creature's
 * id, so a clone or a new creature behaves and looks the way its settings say:
 *   attackStyle    ram = lines up, dashes into the hull and slides under it; breach = leaps over the deck and scrapes the keel
 *   farPursuit     what it does once the ship pulls away: intercept = cuts off the bow, regroup = back to one swarm
 *   appearance     which drawing, 3D model and portrait it uses
 *   nodeSpeedBase  behaviour-tree speed that equals its cruise speed (tree speeds are on this scale, not in knots)
 *   nodeKnotsBase  the same for tree speeds of 60 or less, which are knots at this movement speed
 */
import type { CreatureDef } from '../types/combat';

type Traits = Pick<CreatureDef, 'attackStyle' | 'farPursuit' | 'appearance' | 'nodeSpeedBase' | 'nodeKnotsBase' | 'aggroRadiusMeters'>;

/** Tree speed scale of a creature without its own nodeSpeedBase. */
export const DEFAULT_NODE_SPEED_BASE = 200;

/** Values for creatures saved before these settings existed (the only place that still goes by id). */
const LEGACY_TRAITS: Record<string, Traits> = {
  dreadlot: { attackStyle: 'ram', appearance: 'dreadlot', nodeSpeedBase: 120, nodeKnotsBase: 5.1 },
  thunder_leviarch: { attackStyle: 'breach', farPursuit: 'intercept', appearance: 'thunder_leviarch', nodeSpeedBase: 300, nodeKnotsBase: 20, aggroRadiusMeters: 2000 },
  veilfangs: { farPursuit: 'regroup', appearance: 'veilfangs', nodeSpeedBase: 200, nodeKnotsBase: 24 },
  aetherfin: { appearance: 'aetherfin', nodeSpeedBase: 165, nodeKnotsBase: 14 },
};

/** Fills in missing trait settings of an older saved creature, clones ("dreadlot_clone_…") included. */
export function withCreatureTraits<T extends CreatureDef>(def: T): T {
  if (!def?.id || def.appearance) return def; // already has them
  const key = Object.keys(LEGACY_TRAITS).find((k) => def.id === k || def.id.startsWith(`${k}_clone`));
  return key ? { ...LEGACY_TRAITS[key], ...def } : def;
}
