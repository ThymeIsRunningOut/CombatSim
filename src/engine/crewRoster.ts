/**
 * Crew roster (Dec 2026): who lives and works where, individual crew damage, and roster edits from the
 * Crew Management screen. Each crew member's own housing / workplace is the source of truth; building slots'
 * `assignedCrew` counts are derived from it (`syncAssignedCounts`) so manning, targeting and the HUD keep working.
 * Services stay count-only (out of the prototype's scope).
 * Weapons (Dec 30 2026): every mount has one crew slot and counts as a workplace, so a gunner's `assignedJobSlotId`
 * is the mount's id. One job per person: a building or a weapon.
 */
import { BuildingDef, BuildingSlot, CrewMemberAgent, CrewAssignmentRole, BehemothState, WeaponSlot } from '../types/combat';
import { distance } from './math';
import { CrewSpecies, crewName, pickSpecies, rollSpecialization, traitRng, crewStatMods } from '../data/crewTraits';

/** Housing, job (workplace, incl. energy) or service — same rule the engine has always used. */
export function buildingRole(def: BuildingDef | null | undefined): CrewAssignmentRole | null {
  if (!def) return null;
  if (def.crewRole) return def.crewRole;
  if (def.category === 'housing') return 'housing';
  if (def.category === 'service') return 'service';
  return 'job';
}

export const slotRole = (slot: BuildingSlot): CrewAssignmentRole | null => buildingRole(slot.building);

export const slotCapacity = (slot: BuildingSlot): number => slot.building?.maxCrew ?? 6;

/** Agent's slot id for a role (services are count-only, so null). */
export function agentSlotFor(agent: CrewMemberAgent, role: CrewAssignmentRole): string | null {
  if (role === 'housing') return agent.assignedHousingSlotId;
  if (role === 'job') return agent.assignedJobSlotId;
  return null;
}

function setAgentSlot(agent: CrewMemberAgent, role: CrewAssignmentRole, slotId: string | null) {
  if (role === 'housing') agent.assignedHousingSlotId = slotId;
  else if (role === 'job') agent.assignedJobSlotId = slotId;
}

/** Fills in name / species / specialization for a new crew member (deterministic from its id). */
export function rollCrewTraits(agent: CrewMemberAgent, speciesMix: Partial<Record<CrewSpecies, number>> | undefined, specializationChance?: number) {
  const r = traitRng(`traits:${agent.id}`);
  agent.species = pickSpecies(speciesMix, r());
  agent.specialization = rollSpecialization(r(), r(), specializationChance);
  agent.name = crewName(agent.species, agent.id);
  agent.engaged = agent.engaged ?? false;
  agent.morale = 35 + Math.round(r() * 40); // display only for now (35–75)
}

/** Re-rolls species (and the matching name) for every crew member from a new mix; keeps specializations. */
export function applySpeciesMix(agents: CrewMemberAgent[], speciesMix: Partial<Record<CrewSpecies, number>> | undefined) {
  for (const a of agents) {
    const r = traitRng(`traits:${a.id}`);
    a.species = pickSpecies(speciesMix, r());
    a.name = crewName(a.species, a.id);
  }
}

/** Re-rolls specializations for a new chance (same rolls per crew member, so raising the chance only adds specialists). */
export function applySpecializationChance(agents: CrewMemberAgent[], chance: number | undefined) {
  for (const a of agents) {
    const r = traitRng(`traits:${a.id}`);
    r(); // species
    a.specialization = rollSpecialization(r(), r(), chance);
  }
}

/**
 * Clears assignments to slots that are gone or changed role, then derives each housing / job slot's
 * assignedCrew from the agents. Service slots keep their own counts.
 */
export function syncAssignedCounts(behemoth: BehemothState, agents: CrewMemberAgent[]) {
  const byId = new Map(behemoth.buildingSlots.map((s) => [s.id, s]));
  const weaponIds = new Set(behemoth.slots.filter((w) => w.weapon).map((w) => w.id));
  const counts = new Map<string, number>();
  for (const a of agents) {
    for (const role of ['housing', 'job'] as const) {
      const id = agentSlotFor(a, role);
      if (!id) continue;
      if (role === 'job' && weaponIds.has(id)) continue; // gunner: the weapon is their workplace
      const slot = byId.get(id);
      if (!slot || slotRole(slot) !== role) { setAgentSlot(a, role, null); continue; }
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  for (const s of behemoth.buildingSlots) {
    const role = slotRole(s);
    if (role === 'housing' || role === 'job') s.assignedCrew = counts.get(s.id) ?? 0;
    else if (!s.building) s.assignedCrew = 0;
  }
}

/** Moves one crew member into a building (or out of its housing / workplace when slotId is null). */
export function assignCrewMember(
  behemoth: BehemothState,
  agents: CrewMemberAgent[],
  agentId: string,
  role: 'housing' | 'job',
  slotId: string | null
): boolean {
  const agent = agents.find((a) => a.id === agentId);
  if (!agent) return false;
  if (slotId === null) { setAgentSlot(agent, role, null); syncAssignedCounts(behemoth, agents); return true; }
  const slot = behemoth.buildingSlots.find((s) => s.id === slotId);
  if (!slot || slotRole(slot) !== role) return false;
  if (agentSlotFor(agent, role) === slotId) return true;
  const used = agents.filter((a) => agentSlotFor(a, role) === slotId).length;
  if (used >= slotCapacity(slot)) return false;
  setAgentSlot(agent, role, slotId);
  syncAssignedCounts(behemoth, agents);
  return true;
}

/** The crew member assigned to a weapon (one slot per weapon). */
export const gunnerOf = (agents: CrewMemberAgent[], weaponSlotId: string): CrewMemberAgent | undefined =>
  agents.find((a) => a.assignedJobSlotId === weaponSlotId);

/** Puts a crew member on a weapon; whoever held that slot loses their workplace. Leaves any building job. */
export function assignGunner(behemoth: BehemothState, agents: CrewMemberAgent[], agentId: string, weaponSlotId: string): boolean {
  const agent = agents.find((a) => a.id === agentId);
  if (!agent || !behemoth.slots.some((s) => s.id === weaponSlotId && s.weapon)) return false;
  for (const a of agents) if (a !== agent && a.assignedJobSlotId === weaponSlotId) a.assignedJobSlotId = null;
  agent.assignedJobSlotId = weaponSlotId;
  syncAssignedCounts(behemoth, agents);
  return true;
}

/**
 * Crews empty weapons with crew who have no workplace, Defence specialists first. `freshCrew` (reset, new deck layout:
 * nobody was placed by the player yet) also moves Defence crew out of building jobs, with a jobless crew member taking over.
 */
export function crewWeapons(behemoth: BehemothState, agents: CrewMemberAgent[], opts: { slots?: WeaponSlot[]; freshCrew?: boolean } = {}) {
  syncAssignedCounts(behemoth, agents); // frees the gunners of weapons that are gone
  const taken = new Set(agents.map((a) => a.assignedJobSlotId));
  const able = agents.filter((a) => a.hp > 0 && a.status !== 'snatched');
  const isDefence = (a: CrewMemberAgent) => a.specialization === 'defence';
  for (const s of opts.slots ?? behemoth.slots) {
    if (!s.weapon || taken.has(s.id)) continue;
    const free = able.filter((a) => !a.assignedJobSlotId);
    let pick = free.find(isDefence);
    if (!pick && opts.freshCrew) {
      const specialist = able.find((a) => isDefence(a) && a.assignedJobSlotId && !behemoth.slots.some((w) => w.id === a.assignedJobSlotId));
      if (specialist && free.length) { free[0].assignedJobSlotId = specialist.assignedJobSlotId; pick = specialist; }
    }
    pick ??= free[0];
    if (!pick) break; // nobody left
    pick.assignedJobSlotId = s.id;
  }
  syncAssignedCounts(behemoth, agents);
}

/** HUD +/- : add the first unassigned crew members to a slot, or release the last ones. */
export function adjustSlotCrew(behemoth: BehemothState, agents: CrewMemberAgent[], slotId: string, delta: number, absolute = false) {
  const slot = behemoth.buildingSlots.find((s) => s.id === slotId);
  const role = slot ? slotRole(slot) : null;
  if (!slot || (role !== 'housing' && role !== 'job')) return false;
  const here = agents.filter((a) => agentSlotFor(a, role) === slotId);
  const target = Math.max(0, Math.min(slotCapacity(slot), absolute ? delta : here.length + delta));
  if (target > here.length) {
    for (const a of agents) {
      if (here.length >= target) break;
      if (!agentSlotFor(a, role)) { setAgentSlot(a, role, slotId); here.push(a); }
    }
  } else {
    for (let i = here.length - 1; i >= target; i--) setAgentSlot(here[i], role, null);
  }
  syncAssignedCounts(behemoth, agents);
  return true;
}

/** Fills every housing / job slot with unassigned crew, up to capacity (jobs: required crew first, then the rest). */
export function autoAssign(behemoth: BehemothState, agents: CrewMemberAgent[], role: 'housing' | 'job') {
  const slots = behemoth.buildingSlots.filter((s) => slotRole(s) === role && s.health > 0);
  const free = agents.filter((a) => !agentSlotFor(a, role) && a.status !== 'snatched');
  const count = (s: BuildingSlot) => agents.filter((a) => agentSlotFor(a, role) === s.id).length;
  if (role === 'job') {
    for (const s of slots) while (free.length && count(s) < (s.building?.requiredCrew ?? 1)) setAgentSlot(free.shift()!, role, s.id);
  }
  for (const s of slots) while (free.length && count(s) < slotCapacity(s)) setAgentSlot(free.shift()!, role, s.id);
  syncAssignedCounts(behemoth, agents);
}

/** Initial placement for a newly created crew member: staff buildings up to their required crew (as before). */
export function initialAssignment(agent: CrewMemberAgent, agents: CrewMemberAgent[], buildingSlots: BuildingSlot[]) {
  for (const role of ['job', 'housing'] as const) {
    for (const s of buildingSlots) {
      if (slotRole(s) !== role) continue;
      // Workplaces: staff up to required crew. Housing: any free bed (so crew can shelter in combat)
      const need = role === 'job' ? (s.building?.requiredCrew ?? 1) : slotCapacity(s);
      const have = agents.filter((a) => a !== agent && agentSlotFor(a, role) === s.id).length;
      if (have < need) { setAgentSlot(agent, role, s.id); break; }
    }
  }
}

/** Max HP for a crew member: the ship's crew HP × species / specialization multiplier. */
export const crewMaxHp = (agent: CrewMemberAgent, baseHp: number) =>
  Math.max(1, Math.round(baseHp * crewStatMods(agent.species, agent.specialization).hp));

export interface CrewDamageResult {
  killed: CrewMemberAgent[];
  injured: CrewMemberAgent[];
}

/**
 * Damages individual crew members out on deck (not hidden, not snatched), nearest to the strike point first;
 * damage beyond a member's HP carries on to the next nearest. Crew sheltering in housing are only hurt through
 * their building (engine.buildingCrewCasualties). Dead crew are removed from `agents` (in place). Ship-local positions.
 */
export function damageCrew(
  agents: CrewMemberAgent[],
  damage: number,
  at: { x: number; y: number } | null
): CrewDamageResult {
  const result: CrewDamageResult = { killed: [], injured: [] };
  if (damage <= 0 || agents.length === 0) return result;
  const pool = agents.filter((a) => a.hp > 0 && a.status !== 'hidden' && a.status !== 'snatched');
  if (pool.length === 0) return result;
  if (at) pool.sort((p, q) => distance(p.x, p.y, at.x, at.y) - distance(q.x, q.y, at.x, at.y));
  let left = damage;
  for (const a of pool) {
    if (left <= 0) break;
    const dealt = Math.min(a.hp, left);
    a.hp -= dealt;
    left -= dealt;
    if (a.hp <= 1e-6) { a.hp = 0; result.killed.push(a); } else result.injured.push(a);
  }
  if (result.killed.length) {
    const dead = new Set(result.killed);
    for (let i = agents.length - 1; i >= 0; i--) if (dead.has(agents[i])) agents.splice(i, 1);
  }
  return result;
}

/** Kills up to `count` crew members inside / attached to a building (those hiding in it first). Removes them in place. */
export function killCrewInBuilding(agents: CrewMemberAgent[], slotId: string, count: number): CrewMemberAgent[] {
  if (count <= 0) return [];
  const inside = agents.filter((a) => a.hiddenInSlotId === slotId && a.status === 'hidden');
  const attached = agents.filter((a) => !inside.includes(a) && a.status !== 'snatched' && (a.assignedJobSlotId === slotId || a.assignedHousingSlotId === slotId));
  const victims = [...inside, ...attached].slice(0, count);
  const dead = new Set(victims);
  for (let i = agents.length - 1; i >= 0; i--) if (dead.has(agents[i])) { agents[i].hp = 0; agents.splice(i, 1); }
  return victims;
}
