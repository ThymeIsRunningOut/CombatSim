import {
  CrewMemberAgent,
  CrewPdwShot,
  CrewSimulationConfig,
  CrewStance,
  BuildingSlot,
  CreatureRuntimeInstance,
  CreatureDef,
  BehemothState,
} from '../types/combat';
import { distance, angleBetween, calculateDamageAgainstCreature } from './math';
import { creatureAttackTargets } from './relations';
import { flightDeckBoundsLocal } from './navigation';
import { slotFootprintPos, BuildingFootprintPos, deckOccupancy, approachCells, deckGridGeometry, cellCenter, cellAt, DECK_COLS, DECK_ROWS, isDeckCell } from './deckGrid';
import { random } from './rng';
import { deckLocalToWorld, worldToDeckLocal, weaponSlotLocalPose } from './navigation';
import { metersToPx } from './measurements';
import { initialAssignment, rollCrewTraits, crewMaxHp } from './crewRoster';
import { crewStatMods, defenceDamageMul, CrewSpecies } from '../data/crewTraits';

export type BuildingSlotPos = BuildingFootprintPos;

/** Deck coordinates of a building on the build grid: centroid, bounding box and cell rects (engine/deckGrid.ts). */
export function getBuildingSlotPosition(
  slot: BuildingSlot,
  vesselCenter: { x: number; y: number; width: number; height: number }
): BuildingSlotPos {
  const p = slotFootprintPos(slot, vesselCenter.width, vesselCenter.height);
  return {
    ...p,
    x: vesselCenter.x + p.x,
    y: vesselCenter.y + p.y,
    cells: p.cells.map((c) => ({ ...c, x: vesselCenter.x + c.x, y: vesselCenter.y + c.y })),
  };
}

/** Creates or updates crew agents to match current Behemoth crew count */
export function syncCrewAgents(
  existingAgents: CrewMemberAgent[],
  totalCrew: number,
  crewHp: number,
  vesselCenter: { x: number; y: number; width: number; height: number },
  buildingSlots: BuildingSlot[],
  speciesMix?: Partial<Record<CrewSpecies, number>>,
  specializationChance?: number
): CrewMemberAgent[] {
  const vW = vesselCenter.width;
  const vH = vesselCenter.height;
  // Crew spawn and walk on the flight deck only
  const { minX, maxX, minY, maxY } = flightDeckBoundsLocal(vW, vH);

  const agents: CrewMemberAgent[] = [...existingAgents];

  // Trim excess if casualties occurred
  if (agents.length > totalCrew) {
    agents.length = totalCrew;
  }

  // Populate new agents if crew increased or on startup
  while (agents.length < totalCrew) {
    const idx = agents.length;
    // Spawn across the deck corridors in local coordinates
    const spawnX = minX + random() * (maxX - minX);
    const spawnY = minY + random() * (maxY - minY);

    const agent: CrewMemberAgent = {
      id: `crew_${idx}_${random().toString(36).slice(2, 7)}`,
      x: spawnX,
      y: spawnY,
      vx: (random() - 0.5) * 15,
      vy: (random() - 0.5) * 15,
      status: 'wandering',
      targetSlotId: buildingSlots[0]?.id ?? null,
      assignedHousingSlotId: null,
      assignedJobSlotId: null,
      hiddenInSlotId: null,
      snatchedByCreatureId: null,
      hp: crewHp,
      maxHp: crewHp,
      attackCooldown: random() * 0.8,
      targetCreatureId: null,
      wanderTimer: 2 + random() * 4,
      name: '',
      species: 'human',
      specialization: null,
      engaged: false,
      morale: 50,
    };
    // Identity (deterministic from the id, never uses the engine RNG) and initial staffing: each building gets
    // its required crew, as the slot counts used to start (everyone else unassigned)
    rollCrewTraits(agent, speciesMix, specializationChance);
    agent.maxHp = crewMaxHp(agent, crewHp);
    agent.hp = agent.maxHp;
    initialAssignment(agent, agents, buildingSlots);
    agent.targetSlotId = agent.assignedJobSlotId || agent.assignedHousingSlotId || agent.targetSlotId;
    agents.push(agent);
  }

  return agents;
}

export interface CrewSimulationResult {
  agents: CrewMemberAgent[];
  pdwShots: CrewPdwShot[];
  logs: Array<{ text: string; type: 'info' | 'warn' | 'danger' | 'success' }>;
  casualties: number;
  snatchedCount: number;
  savedCount: number;
}

/** Deck-layout data the crew tick needs (pure function of the layout and the ship size), cached between ticks. */
interface DeckLayoutCache {
  key: string;
  slotPositions: Map<string, BuildingSlotPos>;
  occ: Map<string, string>;
  entryPoints: Map<string, Array<{ x: number; y: number }>>;
  free: Uint8Array;                 // 1 = walkable deck cell (deck cell, no building)
  flow: Map<string, Int16Array>;    // per-building BFS distance maps, filled on demand
}
let deckLayoutCacheEntry: DeckLayoutCache | null = null;

function deckLayoutCache(
  slots: BuildingSlot[],
  localVessel: { x: number; y: number; width: number; height: number },
  grid: ReturnType<typeof deckGridGeometry>
): DeckLayoutCache {
  let key = `${localVessel.width}x${localVessel.height}`;
  for (const s of slots) key += `|${s.id}:${s.building?.id ?? ''}:${s.gridX ?? 0}:${s.gridY ?? 0}:${s.rotation ?? 0}`;
  if (deckLayoutCacheEntry && deckLayoutCacheEntry.key === key) return deckLayoutCacheEntry;
  const occ = deckOccupancy(slots);
  const slotPositions = new Map<string, BuildingSlotPos>();
  const entryPoints = new Map<string, Array<{ x: number; y: number }>>();
  for (const slot of slots) {
    if (!slot.building) continue;
    const pos = getBuildingSlotPosition(slot, localVessel);
    slotPositions.set(slot.id, pos);
    const cells = approachCells(slot, occ).map(([c, r]) => cellCenter(grid, c, r));
    entryPoints.set(slot.id, cells.length ? cells : [{ x: pos.x, y: pos.y }]);
  }
  const free = new Uint8Array(DECK_COLS * DECK_ROWS);
  for (let r = 0; r < DECK_ROWS; r++) for (let c = 0; c < DECK_COLS; c++) free[r * DECK_COLS + c] = isDeckCell(c, r) && !occ.has(`${c},${r}`) ? 1 : 0;
  deckLayoutCacheEntry = { key, slotPositions, occ, entryPoints, free, flow: new Map() };
  return deckLayoutCacheEntry;
}

/** Ticks crew behaviour (wander / shelter / run / fight, storm sheltering), deck navigation, PDW attacks and creature snatches */
export function tickCrewSimulation(
  agents: CrewMemberAgent[],
  behemoth: BehemothState,
  creatures: CreatureRuntimeInstance[],
  creatureDefs: Map<string, CreatureDef>,
  vesselCenter: { x: number; y: number; width: number; height: number },
  dt: number,
  underwaterDamageReduction = 0.65, // CombatConfig: PDW hits on submerged creatures are reduced like turret hits
  /** Engine's per-unit damage path for swarm hits (`applyDamageToCreature`): the shot hits the bat nearest the aim
   *  point, which can die, so waves trigger and the flock scatters. Without it swarms take pool damage (old behaviour). */
  applySwarmHit?: (creature: CreatureRuntimeInstance, rawDamage: number, hitX: number, hitY: number) => void
): CrewSimulationResult {
  const config = behemoth.crewConfig;
  const inCombat = !!behemoth.inCombat;
  const inStorm = !!behemoth.dangerousEvent; // a dangerous event is on (storm): housed crew shelter, unhoused run around
  const eventOverridesCombat = !!config.dangerousEventOverridesCombat; // Tuning: armed crew shelter too (default Off)
  const heading = behemoth.heading || 0;
  const logs: CrewSimulationResult['logs'] = [];
  const pdwShots: CrewPdwShot[] = [];
  let casualties = 0;
  let snatchedCount = 0;
  let savedCount = 0;

  const vW = vesselCenter.width;
  const vH = vesselCenter.height;

  // Deck walking boundaries in local coordinates (origin at vessel center): the flight deck only

  // Building footprints (cell rects), entry points (free cells next to each footprint) and the pathfinding maps depend
  // only on the deck layout: cached across ticks, rebuilt when a building is added, removed, moved or rotated
  const localVessel = { x: 0, y: 0, width: vW, height: vH };
  const grid = deckGridGeometry(vW, vH);
  // Deck walking boundaries in local coordinates: the deck grid's outer edge (notches and hole are blocked cells)
  const minX = grid.x0 + 0.3, maxX = grid.x0 + DECK_COLS * grid.cw - 0.3;
  const minY = grid.y0 + 0.3, maxY = grid.y0 + DECK_ROWS * grid.ch - 0.3;
  const layout = deckLayoutCache(behemoth.buildingSlots, localVessel, grid);
  const { slotPositions, occ, entryPoints } = layout;
  // Grid pathfinding: per-building distance maps over free cells (BFS from its entry cells), built on demand
  const isFree = (c: number, r: number) => c >= 0 && r >= 0 && c < DECK_COLS && r < DECK_ROWS && layout.free[r * DECK_COLS + c] === 1;
  const flowFor = (slotId: string): Int16Array | null => {
    const hit = layout.flow.get(slotId);
    if (hit) return hit;
    const slot = behemoth.buildingSlots.find((b) => b.id === slotId);
    if (!slot?.building) return null;
    const dist = new Int16Array(DECK_COLS * DECK_ROWS).fill(-1);
    const queue: number[] = [];
    for (const [c, r] of approachCells(slot, occ)) { dist[r * DECK_COLS + c] = 0; queue.push(r * DECK_COLS + c); }
    for (let q = 0; q < queue.length; q++) {
      const idx = queue[q], c = idx % DECK_COLS, r = (idx - c) / DECK_COLS;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = c + dc, nr = r + dr;
        if (!isFree(nc, nr) || dist[nr * DECK_COLS + nc] >= 0) continue;
        dist[nr * DECK_COLS + nc] = dist[idx] + 1;
        queue.push(nr * DECK_COLS + nc);
      }
    }
    layout.flow.set(slotId, dist);
    return dist;
  };
  /** Next point toward a building's entrance along free cells; `arrived` once standing in an entry cell. */
  const pathStep = (slotId: string, x: number, y: number): { x: number; y: number; arrived: boolean } | null => {
    const f = flowFor(slotId);
    if (!f) return null;
    let { col, row } = cellAt(grid, x, y);
    col = Math.max(0, Math.min(DECK_COLS - 1, col));
    row = Math.max(0, Math.min(DECK_ROWS - 1, row));
    if (!isFree(col, row)) {
      // Obstacle push leaves crew just outside a footprint edge: use the free cell they're actually standing on
      let bd = 2.5;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const nc = col + dc, nr = row + dr;
        if (!isFree(nc, nr)) continue;
        const rx = grid.x0 + nc * grid.cw, ry = grid.y0 + nr * grid.ch;
        const dd = Math.hypot(Math.max(rx - x, 0, x - (rx + grid.cw)), Math.max(ry - y, 0, y - (ry + grid.ch)));
        if (dd < bd) { bd = dd; col = nc; row = nr; }
      }
    }
    let best = isFree(col, row) && f[row * DECK_COLS + col] >= 0 ? { c: col, r: row, d: f[row * DECK_COLS + col] } : null;
    if (best && best.d === 0) { const p = cellCenter(grid, col, row); return { ...p, arrived: true }; }
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nc = col + dc, nr = row + dr;
      if (!isFree(nc, nr)) continue;
      if (dc && dr && (!isFree(col + dc, row) || !isFree(col, row + dr))) continue; // no corner cutting
      const d = f[nr * DECK_COLS + nc];
      if (d >= 0 && (!best || d < best.d)) best = { c: nc, r: nr, d };
    }
    if (!best && !isFree(col, row)) {
      // Standing inside a footprint or a dead pocket: head for the nearest walkable cell that has a route
      let bd = Infinity;
      for (let rr = Math.max(0, row - 3); rr <= Math.min(DECK_ROWS - 1, row + 3); rr++) {
        for (let cc = Math.max(0, col - 3); cc <= Math.min(DECK_COLS - 1, col + 3); cc++) {
          if (!isFree(cc, rr) || f[rr * DECK_COLS + cc] < 0) continue;
          const dd = (cc - col) ** 2 + (rr - row) ** 2;
          if (dd < bd) { bd = dd; best = { c: cc, r: rr, d: f[rr * DECK_COLS + cc] }; }
        }
      }
    }
    if (!best) return null; // walled in: no route home
    const p = cellCenter(grid, best.c, best.r);
    return { ...p, arrived: false };
  };
  const entryFor = (slotId: string, x: number, y: number) => {
    const list = entryPoints.get(slotId);
    if (!list) return null;
    let best = list[0], bd = Infinity;
    for (const p of list) { const d = distance(x, y, p.x, p.y); if (d < bd) { bd = d; best = p; } }
    return best;
  };

  // Identify active airborne/deck-threatening creatures with local coordinates
  // batLocals: a swarm's live bats in ship-local space (armed crew measure PDW range to the nearest bat, not the flock's centre)
  const deckThreats: { creature: CreatureRuntimeInstance; localPos: { x: number; y: number }; batLocals?: { x: number; y: number }[] }[] = [];
  for (const c of creatures) {
    if (c.hp <= 0) continue;
    const def = creatureDefs.get(c.defId);
    if (!def) continue;

    // Transform creature world coordinates to ship-local space
    const localPos = worldToDeckLocal(c.x, c.y, vesselCenter, heading);
    const distToCenter = distance(c.x, c.y, vesselCenter.x, vesselCenter.y);
    const onDeckProximity = distToCenter <= Math.max(vW, vH) * 0.9;
    const tg = creatureAttackTargets(def);
    const isAttackingDeck = tg.has('crew') || tg.has('buildings');

    if (onDeckProximity || isAttackingDeck) {
      const batLocals = c.isSwarm && c.swarmEntities?.length
        ? c.swarmEntities.filter((ent) => ent.hp > 0).map((ent) => worldToDeckLocal(ent.x, ent.y, vesselCenter, heading))
        : undefined;
      deckThreats.push({ creature: c, localPos, batLocals });
    }
  }

  // Update each crew agent (in ship-local coordinates)
  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i];

    // ---- 1. Handle Snatched Crew ----
    if (agent.status === 'snatched') {
      const kidnapper = creatures.find((c) => c.id === agent.snatchedByCreatureId);

      // Check if kidnapper is neutralized or disappeared
      if (!kidnapper || kidnapper.hp <= 0) {
        // RESCUED! Snatched crewmember dropped back on deck
        agent.status = 'wandering';
        agent.snatchedByCreatureId = null;
        agent.x = Math.max(minX, Math.min(maxX, agent.x));
        agent.y = Math.max(minY, Math.min(maxY, agent.y));
        agent.vx = 0;
        agent.vy = 0;
        savedCount++;
        logs.push({
          text: `RESCUE: Airborne predator neutralized! Crewmember dropped safely back to deck!`,
          type: 'success',
        });
        continue;
      }

      // Track kidnapper location (or specific swarm entity) in world coordinates
      let kidnapperWorldX = kidnapper.x;
      let kidnapperWorldY = kidnapper.y;
      if (kidnapper.isSwarm && kidnapper.swarmEntities && agent.snatchedEntityIndex !== undefined) {
        const ent = kidnapper.swarmEntities[agent.snatchedEntityIndex];
        if (ent && ent.hp > 0) {
          kidnapperWorldX = ent.x;
          kidnapperWorldY = ent.y;
        } else if (ent && ent.hp <= 0) {
          // Specific swarm entity died: rescue!
          agent.status = 'wandering';
          agent.snatchedByCreatureId = null;
          agent.x = Math.max(minX, Math.min(maxX, agent.x));
          agent.y = Math.max(minY, Math.min(maxY, agent.y));
          savedCount++;
          logs.push({
            text: `RESCUE: Swarmer carrying crewmember was shot down! Crewmember saved!`,
            type: 'success',
          });
          continue;
        }
      }

      // Convert kidnapper position to ship-local coordinates
      const kidnapperLocal = worldToDeckLocal(kidnapperWorldX, kidnapperWorldY, vesselCenter, heading);
      agent.x = kidnapperLocal.x;
      agent.y = kidnapperLocal.y;

      // Kidnapper steer outward off the ship in world coordinates
      const angleFromCenter = angleBetween(vesselCenter.x, vesselCenter.y, kidnapperWorldX, kidnapperWorldY);
      const rad = (angleFromCenter * Math.PI) / 180;
      kidnapper.vx += Math.cos(rad) * 45 * dt;
      kidnapper.vy += Math.sin(rad) * 45 * dt;

      // Has the creature carried crew member off the deck into open water?
      const isOffDeck = Math.abs(kidnapperLocal.x) > vW / 2 + 10 || Math.abs(kidnapperLocal.y) > vH / 2 + 10;
      if (isOffDeck) {
        // INSTANT KILL: Dropped off deck into the abyss!
        agent.hp = 0;
        casualties++;
        logs.push({
          text: `DECK CASUALTY: ${kidnapper.name} carried ${agent.name || 'a crewmember'} overboard into the abyss!`,
          type: 'danger',
        });
      }
      continue;
    }

    const mods = crewStatMods(agent.species, agent.specialization);
    const pdwDamage = config.pdwDamage * mods.pdwDamage * defenceDamageMul(agent.specialization, config.defenceDamageBonus); // before armor
    const ownHousing = agent.assignedHousingSlotId
      ? behemoth.buildingSlots.find((b) => b.id === agent.assignedHousingSlotId && b.building && b.health > 0)
      : undefined;
    let fleeingFromThreat = false;
    let chasingThreat = false; // armed crew closing on a creature out of PDW range (skips wandering)
    // Sheltering crew leave through a door of the building they were in (not where they stood when they vanished)
    const stepOut = () => {
      const from = agent.hiddenInSlotId;
      agent.hiddenInSlotId = null;
      const list = from ? entryPoints.get(from) : undefined;
      if (list && list.length) {
        const p = list[Math.floor(random() * list.length)];
        agent.x = p.x + (random() - 0.5) * 2;
        agent.y = p.y + (random() - 0.5) * 2;
        agent.vx = 0; agent.vy = 0;
      }
    };

    if (inStorm && ownHousing && !(agent.engaged && inCombat && !eventOverridesCombat)) {
      // ---- 1b. Storm (dangerous event): crew with living housing shelter there. Armed crew in combat keep fighting
      //      unless "Dangerous event overrides combat" is on (then they shelter, keep their charge, and come back out
      //      to fight if the storm ends first). Same shelter as in combat (no damage while the building stands) ----
      if (agent.status === 'hidden' && agent.hiddenInSlotId === ownHousing.id) continue;
      if (agent.status === 'hidden') stepOut(); // was in another building: leave it first
      agent.status = 'hidden';
      agent.hiddenInSlotId = ownHousing.id;
      agent.targetSlotId = null;
      agent.targetCreatureId = null;
      agent.vx = 0;
      agent.vy = 0;
      continue;
    } else if (!inCombat && !inStorm) {
      // ---- 2. Calm (no combat, no dangerous event): everyone wanders the deck (shelterers step back out) ----
      if (agent.status === 'hidden') stepOut();
      if (agent.status !== 'idle') agent.status = 'wandering';
    } else if (agent.engaged && inCombat) {
      // ---- 3. Armed with a Personal Defence Kit charge and engaged: out on deck, attacking creatures ----
      // Attacking takes priority over sheltering: leave the shelter and drop any walk home
      if (agent.status === 'hidden') stepOut();
      if (agent.status !== 'attacking') { agent.targetSlotId = null; agent.wanderTimer = 0; }
      agent.status = 'attacking';
      if (deckThreats.length > 0) {
        // Nearest creature hunting the ship (any attack target: hull rammers too). Swarms: distance to the nearest live
        // bat (range, closing in and kiting use that bat), not to the flock's centre
        let closestThreatItem: (typeof deckThreats)[number] | null = null;
        let closestPoint: { x: number; y: number } | null = null;
        let closestDist = Infinity;
        for (const threatItem of deckThreats) {
          const points = threatItem.batLocals?.length ? threatItem.batLocals : [threatItem.localPos];
          for (const pt of points) {
            const d = distance(agent.x, agent.y, pt.x, pt.y);
            if (d < closestDist) {
              closestDist = d;
              closestThreatItem = threatItem;
              closestPoint = pt;
            }
          }
        }

        if (closestThreatItem && closestPoint) {
          const closestThreat = closestThreatItem.creature;
          agent.targetCreatureId = closestThreat.id;
          agent.attackCooldown -= dt;

          const pdwRangePx = metersToPx(config.pdwRange * mods.pdwRange);
          if (closestDist > pdwRangePx * 0.85) {
            // Out of range: close in, toward the deck point nearest the creature
            chasingThreat = true;
            agent.targetSlotId = null;
            const tx = Math.max(minX + 2, Math.min(maxX - 2, closestPoint.x));
            const ty = Math.max(minY + 2, Math.min(maxY - 2, closestPoint.y));
            if (distance(agent.x, agent.y, tx, ty) > 4) {
              const rad = (angleBetween(agent.x, agent.y, tx, ty) * Math.PI) / 180;
              const sp = 32 * mods.moveSpeed;
              agent.vx += (Math.cos(rad) * sp - agent.vx) * 3 * dt;
              agent.vy += (Math.sin(rad) * sp - agent.vy) * 3 * dt;
            } else chasingThreat = false; // at the deck edge nearest it: hold and mill
          }
          if (closestDist <= pdwRangePx && agent.attackCooldown <= 0) {
            agent.attackCooldown = 1 / Math.max(0.5, config.pdwFireRate * mods.pdwFireRate);

            // Fire PDW shot on the move!
            const def = creatureDefs.get(closestThreat.defId);
            closestThreat.pdwHitThisTick = true; // counts as a Behemoth hit: keeps the creature from calming
            if (def && (closestThreat.invulnerableTimer ?? 0) > 0) {
              // Power Barrier up: the shot spends one charge instead of dealing damage
              if (closestThreat.barrierCharges !== undefined) {
                closestThreat.barrierCharges -= 1;
                if (closestThreat.barrierCharges <= 0) { closestThreat.barrierCharges = 0; closestThreat.invulnerableTimer = 0; }
              }
            } else if (def) {
              // Shooter position (world space) for the hit and the tracer
              const agentWorld = deckLocalToWorld(agent.x, agent.y, vesselCenter, heading);
              // Aim point: the nearest live bat of a swarm, otherwise a spot on the creature's body
              let aimX = closestThreat.x, aimY = closestThreat.y;
              if (closestThreat.isSwarm && closestThreat.swarmEntities?.length) {
                let bd = Infinity;
                for (const ent of closestThreat.swarmEntities) {
                  if (ent.hp <= 0) continue;
                  const dd = (ent.x - agentWorld.x) ** 2 + (ent.y - agentWorld.y) ** 2;
                  if (dd < bd) { bd = dd; aimX = ent.x; aimY = ent.y; }
                }
              } else {
                const r = (closestThreat.radius || 10) * 0.4;
                aimX += (random() - 0.5) * 2 * r;
                aimY += (random() - 0.5) * 2 * r;
              }
              if (closestThreat.isSwarm && closestThreat.swarmEntities?.length && applySwarmHit) {
                // Swarms: the shot hits the bat it aims at, through the engine's per-bat path (underwater, AC and the
                // minimum 1 are applied there; the bat dies at 0 HP, so later waves trigger)
                applySwarmHit(closestThreat, pdwDamage, aimX, aimY);
              } else {
                const underwater = closestThreat.underwater ? 1 - Math.max(0, Math.min(1, underwaterDamageReduction)) : 1;
                const dmgResult = calculateDamageAgainstCreature(
                  'Physical',
                  pdwDamage * underwater,
                  closestThreat.physicalArmor,
                  closestThreat.armorClass,
                  closestThreat.energyResistance
                );

                if (closestThreat.physicalArmor > 0) {
                  closestThreat.physicalArmor = Math.max(0, closestThreat.physicalArmor - dmgResult.armorDamage);
                }
                closestThreat.hp = Math.max(0, closestThreat.hp - dmgResult.hpDamage);
              }
              // Visual PDW tracer in world space
              pdwShots.push({
                id: `pdw_${Date.now()}_${random()}`,
                sourceX: agentWorld.x,
                sourceY: agentWorld.y,
                targetX: aimX,
                targetY: aimY,
                color: '#7dd3fc',
                lifetime: 0.2,
                maxLifetime: 0.2,
                sourceLocalX: agent.x,
                sourceLocalY: agent.y,
                targetCreatureId: closestThreat.id,
              });
            }
          }

          // If threat gets dangerously close (< 30px), evasively kite away while keeping fire
          if (closestDist < 30) {
            const fleeAngle = angleBetween(closestPoint.x, closestPoint.y, agent.x, agent.y);
            const rad = (fleeAngle * Math.PI) / 180;
            agent.vx += Math.cos(rad) * 45 * dt;
            agent.vy += Math.sin(rad) * 45 * dt;
          }
        }
      }
    } else if (ownHousing && inCombat) {
      // ---- 4. Housed: vanish into own quarters the moment combat starts, for the whole fight
      //      (no damage while the building stands; they come out when it collapses) ----
      if (agent.status === 'hidden' && agent.hiddenInSlotId === ownHousing.id) continue;
      agent.status = 'hidden';
      agent.hiddenInSlotId = ownHousing.id;
      agent.targetSlotId = null;
      agent.vx = 0;
      agent.vy = 0;
      continue;
    } else {
      // ---- 5. Unhoused (or their housing is gone), in combat or a dangerous event: run around the deck, away from
      //      creatures close by (armed crew in a calm storm too) ----
      if (agent.status === 'hidden') {
        stepOut();
        logs.push({ text: `Housing destroyed! ${agent.name || 'A crewmember'} is forced out onto the deck!`, type: 'danger' });
      }
      agent.status = 'fleeing';
      let nearestThreatItem: { creature: CreatureRuntimeInstance; localPos: { x: number; y: number } } | null = null;
      let minThreatDist = 130; // alert radius
      for (const threatItem of deckThreats) {
        const d = distance(agent.x, agent.y, threatItem.localPos.x, threatItem.localPos.y);
        if (d < minThreatDist) { minThreatDist = d; nearestThreatItem = threatItem; }
      }
      if (nearestThreatItem) {
        fleeingFromThreat = true;
        const fleeAngle = angleBetween(nearestThreatItem.localPos.x, nearestThreatItem.localPos.y, agent.x, agent.y);
        const rad = (fleeAngle * Math.PI) / 180;
        agent.vx = Math.cos(rad) * 60 * mods.moveSpeed;
        agent.vy = Math.sin(rad) * 60 * mods.moveSpeed;
      }
    }

    // ---- 5. Boids Flocking & Navigation Along Deck Corridors ----
    // Wandering, armed and running crew move between buildings (running crew at a jog, without a threat close by)
    if (agent.status === 'wandering' || agent.status === 'idle' || (agent.status === 'attacking' && !chasingThreat) || (agent.status === 'fleeing' && !fleeingFromThreat)) {
      agent.wanderTimer -= dt;

      // Pick a new destination along corridors occasionally
      if (agent.wanderTimer <= 0 || !agent.targetSlotId) {
        agent.wanderTimer = (agent.status === 'fleeing' ? 1.5 : 2.5) + random() * 4;
        const randomSlot = behemoth.buildingSlots[Math.floor(random() * behemoth.buildingSlots.length)];
        agent.targetSlotId = randomSlot ? randomSlot.id : null;
      }

      // Steer along corridors toward destination (central avenue or cross-aisles)
      if (agent.targetSlotId) {
        const step = pathStep(agent.targetSlotId, agent.x, agent.y);
        const entry = step && !step.arrived ? step : entryFor(agent.targetSlotId, agent.x, agent.y);
        if (entry) {
          // Waypoint: the free deck cell next to the building nearest to the crew member
          const corridorX = entry.x;
          const corridorY = entry.y;
          const dToTarget = distance(agent.x, agent.y, corridorX, corridorY);
          if (dToTarget > 4) {
            const angle = angleBetween(agent.x, agent.y, corridorX, corridorY);
            const rad = (angle * Math.PI) / 180;
            const wanderSpeed = (agent.status === 'fleeing' ? 44 : agent.status === 'attacking' ? 32 : 24) * mods.moveSpeed;
            agent.vx += (Math.cos(rad) * wanderSpeed - agent.vx) * 3 * dt;
            agent.vy += (Math.sin(rad) * wanderSpeed - agent.vy) * 3 * dt;
          } else {
            // Mill in the corridor
            agent.vx += (random() - 0.5) * 16 * dt;
            agent.vy += (random() - 0.5) * 16 * dt;
          }
        }
      }

      // Boids: Separation & Alignment with nearby crew
      let sepX = 0;
      let sepY = 0;
      let alignVx = 0;
      let alignVy = 0;
      let neighborCount = 0;

      for (let j = 0; j < agents.length; j++) {
        if (i === j) continue;
        const other = agents[j];
        if (other.status === 'hidden' || other.status === 'snatched') continue;

        const d = distance(agent.x, agent.y, other.x, other.y);
        if (d > 0 && d < 12) {
          // Separation
          sepX += (agent.x - other.x) / d;
          sepY += (agent.y - other.y) / d;
          alignVx += other.vx;
          alignVy += other.vy;
          neighborCount++;
        }
      }

      if (neighborCount > 0) {
        agent.vx += (sepX / neighborCount) * 30 * dt;
        agent.vy += (sepY / neighborCount) * 30 * dt;
        agent.vx += ((alignVx / neighborCount) - agent.vx) * 0.8 * dt;
        agent.vy += ((alignVy / neighborCount) - agent.vy) * 0.8 * dt;
      }
    }

    // Road-restoring guidance: gently steer crew back before they reach the flight deck edges
    {
      const softY = maxY * 0.85, softX0 = minX + 4, softX1 = maxX - 4;
      if (agent.y < -softY) agent.vy += 26 * dt;
      else if (agent.y > softY) agent.vy -= 26 * dt;
      if (agent.x < softX0) agent.vx += 26 * dt;
      else if (agent.x > softX1) agent.vx -= 26 * dt;
    }

    // Clamp maximum speed
    const currentSpeed = Math.hypot(agent.vx, agent.vy);
    const maxSpeed = (agent.status === 'fleeing' ? 49 : 32) * mods.moveSpeed;
    if (currentSpeed > maxSpeed) {
      agent.vx = (agent.vx / currentSpeed) * maxSpeed;
      agent.vy = (agent.vy / currentSpeed) * maxSpeed;
    }

    // Apply Velocity
    agent.x += agent.vx * dt;
    agent.y += agent.vy * dt;

    // Hard limit: crew never leave the flight deck (bounce off its edges)
    { // hidden and snatched crew never reach this point
      if (agent.x < minX) { agent.x = minX; agent.vx = Math.abs(agent.vx) * 0.5; }
      else if (agent.x > maxX) { agent.x = maxX; agent.vx = -Math.abs(agent.vx) * 0.5; }
      if (agent.y < minY) { agent.y = minY; agent.vy = Math.abs(agent.vy) * 0.5; }
      else if (agent.y > maxY) { agent.y = maxY; agent.vy = -Math.abs(agent.vy) * 0.5; }
    }

    // Building Obstacle Avoidance & Corridor Wall Collision:
    // Prevent crew from running over buildings
    {

      // Standing on a building cell or a blocked deck cell (hole, bow notches): step onto the nearest free cell.
      // A whole-cell snap, so crew never bounce between two cells of the same footprint.
      let { col, row } = cellAt(grid, agent.x, agent.y);
      col = Math.max(0, Math.min(DECK_COLS - 1, col));
      row = Math.max(0, Math.min(DECK_ROWS - 1, row));
      const ownerId = occ.get(`${col},${row}`);
      const onBlocked = !isDeckCell(col, row) || !!ownerId;
      if (onBlocked) {
        let best: { x: number; y: number } | null = null, bd = Infinity;
        for (let rr = Math.max(0, row - 3); rr <= Math.min(DECK_ROWS - 1, row + 3); rr++) {
          for (let cc = Math.max(0, col - 3); cc <= Math.min(DECK_COLS - 1, col + 3); cc++) {
            if (!isFree(cc, rr)) continue;
            const rx = grid.x0 + cc * grid.cw, ry = grid.y0 + rr * grid.ch;
            const px = Math.max(rx + 0.3, Math.min(rx + grid.cw - 0.3, agent.x));
            const py = Math.max(ry + 0.3, Math.min(ry + grid.ch - 0.3, agent.y));
            const dd = Math.hypot(px - agent.x, py - agent.y);
            if (dd < bd) { bd = dd; best = { x: px, y: py }; }
          }
        }
        if (best) {
          const nx = best.x - agent.x, ny = best.y - agent.y;
          if (Math.abs(nx) > 1e-6) agent.vx = Math.sign(nx) * (Math.abs(agent.vx) * 0.5 + 5);
          if (Math.abs(ny) > 1e-6) agent.vy = Math.sign(ny) * (Math.abs(agent.vy) * 0.5 + 5);
          agent.x = best.x; agent.y = best.y;
        }
      }

      // (Weapon mounts sit on the sponsons / stern outside the flight deck, so crew never meet them.)
    }

    // Hard Boundary Clamp to Deck
    if (agent.x < minX) {
      agent.x = minX;
      agent.vx = Math.abs(agent.vx) * 0.5;
    } else if (agent.x > maxX) {
      agent.x = maxX;
      agent.vx = -Math.abs(agent.vx) * 0.5;
    }

    if (agent.y < minY) {
      agent.y = minY;
      agent.vy = Math.abs(agent.vy) * 0.5;
    } else if (agent.y > maxY) {
      agent.y = maxY;
      agent.vy = -Math.abs(agent.vy) * 0.5;
    }
  }

  // ---- 6. Creature Deck Attack & Snatch Processing ----
  for (const threatItem of deckThreats) {
    const creature = threatItem.creature;
    const def = creatureDefs.get(creature.defId);
    if (!def) continue;

    // Check if creature targets crew or deck buildings
    // Crew is its own target: only creatures that attack crew strike crew (in parallel with any building attacks)
    if (!creatureAttackTargets(def).has('crew')) {
      continue;
    }
    // crewAttackInterval 0 = no timed deck crew attack (e.g. the Leviarch hits crew with its spikes instead)
    if (def.crewAttackInterval === 0) continue;

    // Creature must be in striking / hovering distance of deck
    const distToBehemothCenter = distance(creature.x, creature.y, vesselCenter.x, vesselCenter.y);
    const onDeck = Math.abs(threatItem.localPos.x) <= vW / 2 + 15 && Math.abs(threatItem.localPos.y) <= vH / 2 + 15;

    if (!onDeck && distToBehemothCenter > metersToPx(def.deckAttackRange || 346)) {
      continue;
    }

    // Find available visible crew on deck
    const visibleCrew = agents.filter(
      (a) => a.hp > 0 && a.status !== 'hidden' && a.status !== 'snatched'
    );


    // Attack cooldown/frequency check (driven by damageFrequency)
    // We attach an attack timer to the creature
    const timerKey = '_crewAttackTimer';
    (creature as any)[timerKey] = ((creature as any)[timerKey] || 0) + dt;

    const attackInterval = def.crewAttackInterval ?? (1 / Math.max(0.1, config.damageFrequency));
    if ((creature as any)[timerKey] >= attackInterval) {
      (creature as any)[timerKey] = 0;

      // Check if creature can snatch or strike visible crew
      if (visibleCrew.length > 0) {
        // Find nearest visible crew in local space
        let nearestTarget = visibleCrew[0];
        let minDist = Infinity;
        for (const c of visibleCrew) {
          const d = distance(threatItem.localPos.x, threatItem.localPos.y, c.x, c.y);
          if (d < minDist) {
            minDist = d;
            nearestTarget = c;
          }
        }

        // DIRECT STRIKE (snatching removed Dec 9 2026: deck crew attacks always strike)
        const isInstaKill = random() < config.instaKillChance;
        const dmg = isInstaKill ? nearestTarget.hp : config.damageAmount;
        nearestTarget.hp -= dmg;

        if (isInstaKill || nearestTarget.hp <= 0) {
          nearestTarget.hp = 0;
          casualties++;
          logs.push({
            text: `FATAL STRIKE: ${creature.name} struck and killed ${nearestTarget.name || 'a crewmember'} on deck!`,
            type: 'danger',
          });
        } else {
          logs.push({
            text: `${creature.name} injured ${nearestTarget.name || 'a crewmember'} on deck (${Math.round(nearestTarget.hp)}/${nearestTarget.maxHp} HP).`,
            type: 'warn',
          });
        }
      }
      // Crew sheltering in housing are not targeted: they are hurt only through their building
    }
  }

  // Remove deceased crew
  const livingAgents = agents.filter((a) => a.hp > 0);

  return {
    agents: livingAgents,
    pdwShots,
    logs,
    casualties,
    snatchedCount,
    savedCount,
  };
}
