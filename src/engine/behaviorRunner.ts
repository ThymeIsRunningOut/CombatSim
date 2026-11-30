import {
  CreatureBehaviorTree,
  BehaviorNode,
  BehaviorRuntimeState,
  FormationType,
} from '../types/behavior';
import { CreatureRuntimeInstance, CreatureDef, WeaponSlot, AttackTarget, BuildingSlot } from '../types/combat';
import { random } from './rng';
import { distance, angleBetween } from './math';
import { creatureAccelToPxPerSec2, knotsSpeedToPxPerSec, normalizeSpeedToKnots, getCreatureBaselineSpeedKnots, metersToPx, LEGACY_PX_SPEED_RESCALE, CROWD_DISPERSION_DEFAULT_M } from './measurements';
import { CREATURE_AGGRESSION_THRESHOLDS } from './relations';
import { isPointOverDeck, worldToDeckLocal, deckLocalToWorld } from './navigation';

/**
 * Motion rate scale. Steering/turn/blend/drag rates below were authored for the 4.29 px/s-per-knot scale
 * (1 kt = 8.25 m/s), which is the current scale again, so MRS = 1. If the knot changes, every velocity
 * time-constant (1/s) scales by MRS and every px/s² push by MRS² so the authored paths (orbits, approaches,
 * swarm formations) stay geometrically identical. Timers (durations, cooldowns, depth/formation rates) are NOT scaled.
 */
const MRS = LEGACY_PX_SPEED_RESCALE;

/** Node distance params are authored in meters; the runner works in canvas px. `||` keeps 0/unset -> default. */
const nodeDistPx = (meters: number | undefined, defaultMeters: number): number => metersToPx(meters || defaultMeters);

/** Swarm (Veilfangs) ring around the Behemoth, in px (300 px ≈ 577 m). Keep these mutually consistent. */
const SWARM_ORBIT_RADIUS = 300;
const SWARM_PURSUE_EXIT = 260;   // chasing swarm resumes orbiting once inside this
const SWARM_PURSUE_ENTER = 340;  // orbiting swarm starts chasing once beyond this
const SWARM_SQUAD_ABORT = 380;   // squad assault aborts if the vessel pulls this far away

export interface BehaviorRunnerTickResult {
  creature: CreatureRuntimeInstance;
  runtimeState: BehaviorRuntimeState;
  events: Array<{
    type: 'STRIKE_HULL' | 'SHOOT_DECK' | 'SUBMERGED' | 'SURFACED' | 'RAM_IMPACT' | 'HULL_SCRAPE' | 'SHORT_CIRCUIT_DRAIN' | 'GROUP_STRIKE';
    target?: AttackTarget;
    targetSlotId?: string;
    damage: number;
    stunChance: number;
    stunDuration: number;
    ramMass: number;
    strikeSide?: 'port' | 'starboard';
    isCrewStrike?: boolean;
    groupStrikeLog?: string;
    spikeCount?: number;   // SHOOT_DECK spike volley: number of spikes
    spikeDamage?: number;  // SHOOT_DECK spike volley: damage per spike
  }>;
}

export function createInitialBehaviorRuntimeState(
  tree: CreatureBehaviorTree
): BehaviorRuntimeState {
  const initial = tree.states.find((s) => s.isInitial) || tree.states[0];
  const initialStateId = initial ? initial.id : 'root';
  const entryNode = initial?.entryNodeId
    ? tree.nodes.find((n) => n.id === initial.entryNodeId)
    : tree.nodes.find((n) => n.stateId === initialStateId) || tree.nodes[0];

  return {
    currentStateId: initialStateId,
    activeNodeId: entryNode ? entryNode.id : null,
    activeNodeStartTime: 0,
    nodeTimer: 0,
    repeatCounters: {},
    dealtDamageCounter: 0,
    receivedDamageCounter: 0,
    onceFlags: {},
    formationIntegrity: 100,
    currentPhase: 1,
    scatterAngles: [],
    scatterPhase: 'idle',
    scatterTimer: 0,
    lastHitPoint: null,
    scatterEpicenter: null,
    regroupWaypoint: null,
    executionLog: ['Behavior initialized: ' + (initial ? initial.name : 'Default State')],
  };
}

/**
 * Calculates target formation offset for a swarmer entity based on formation template
 */
export function getFormationOffset(
  index: number,
  total: number,
  formationType: FormationType,
  spacing: number = 20
): { x: number; y: number } {
  switch (formationType) {
    case 'circle': {
      const radius = Math.max(20, Math.sqrt(total) * spacing * 0.7);
      const angle = (index * (360 / Math.max(1, total))) * (Math.PI / 180);
      return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
    }
    case 'wedge': {
      // V-shaped wedge formation
      const side = index % 2 === 0 ? 1 : -1;
      const rank = Math.floor((index + 1) / 2);
      const angle = (145 * Math.PI) / 180;
      return {
        x: -Math.cos(angle) * (rank * spacing),
        y: side * (rank * spacing * 0.9),
      };
    }
    case 'line': {
      // Perpendicular line abreast
      const side = index % 2 === 0 ? 1 : -1;
      const rank = Math.floor((index + 1) / 2);
      return { x: 0, y: side * rank * spacing };
    }
    case 'grid':
    default: {
      const cols = Math.ceil(Math.sqrt(total));
      const col = index % cols;
      const row = Math.floor(index / cols);
      const offsetX = (col - (cols - 1) / 2) * spacing;
      const offsetY = (row - (Math.ceil(total / cols) - 1) / 2) * spacing;
      return { x: offsetX, y: offsetY };
    }
  }
}

/**
 * Smoothly steers an aquatic or aerial creature towards a target angle and speed.
 * Rather than instantly flipping 180 degrees, the creature swims forward while turning,
 * carving an organic circular turning arc (small circle loop) as natural sea animals do.
 */
export function steerAquaticCreature(
  creature: CreatureRuntimeInstance,
  def: CreatureDef,
  targetAngle: number,
  targetSpeed: number,
  dt: number,
  behemothCenter?: { x: number; y: number },
  runtimeState?: BehaviorRuntimeState,
  accelMultiplier: number = 1
): void {
  const currentAngle = creature.angle ?? 0;
  let angleDiff = (targetAngle - currentAngle) % 360;
  if (angleDiff > 180) angleDiff -= 360;
  if (angleDiff < -180) angleDiff += 360;

  // Disambiguate turnaround maneuvers (e.g. retreating after a ram or doubling back)
  // so the creature banks away from the vessel hull in a consistent, graceful small circle
  let turnDir: 1 | -1 = angleDiff >= 0 ? 1 : -1;
  if (Math.abs(angleDiff) >= 165) {
    if (runtimeState?.activeTurnDirection) {
      turnDir = runtimeState.activeTurnDirection;
    } else {
      if (behemothCenter) {
        const curRad = (currentAngle * Math.PI) / 180;
        const forwardX = Math.cos(curRad);
        const forwardY = Math.sin(curRad);
        const toBehX = behemothCenter.x - creature.x;
        const toBehY = behemothCenter.y - creature.y;
        // 2D cross product: forward x toBehemoth
        const cross = forwardX * toBehY - forwardY * toBehX;
        // Turn away from the ship to carve an open-water arc
        turnDir = cross >= 0 ? -1 : 1;
      } else {
        turnDir = 1;
      }
      if (runtimeState) {
        runtimeState.activeTurnDirection = turnDir;
      }
    }
  } else if (Math.abs(angleDiff) < 20 && runtimeState) {
    runtimeState.activeTurnDirection = undefined;
  }

  // Turning rate: When performing a turnaround (> 45 deg), boost turning rate
  // so the creature executes a compact, tight "small circle around" without wandering off screen
  const baseRate = def.turningRate || 85 * MRS;
  const turnRate = Math.abs(angleDiff) > 45 ? Math.max(baseRate * 1.8, 140 * MRS) : baseRate;
  const maxTurnThisFrame = turnRate * dt;
  const turnStep = (turnDir || 1) * Math.min(Math.abs(angleDiff), maxTurnThisFrame);
  const newAngle = (currentAngle + turnStep + 360) % 360;

  // Forward swimming speed during turn:
  // Slight hydrodynamic curve-braking tightens the turning radius R = v / w
  const turnBrake = Math.abs(angleDiff) > 30 ? (0.7 + 0.3 * Math.max(0, Math.cos((angleDiff * Math.PI) / 180))) : 1.0;
  const forwardSpeed = targetSpeed * turnBrake;

  // Forward thrust vector along the body orientation
  const currentRad = (newAngle * Math.PI) / 180;
  const forwardVx = Math.cos(currentRad) * forwardSpeed;
  const forwardVy = Math.sin(currentRad) * forwardSpeed;

  const accelStat = def.acceleration ?? 0;
  if (accelStat >= 5) {
    // Speed changes at the creature's acceleration / deceleration stats; velocity follows the body heading
    const accel = creatureAccelToPxPerSec2(accelStat) * accelMultiplier;
    const decel = creatureAccelToPxPerSec2(def.deceleration || accelStat) * accelMultiplier;
    const cur = Math.hypot(creature.vx || 0, creature.vy || 0);
    const rate = forwardSpeed > cur ? accel : decel;
    const next = cur + Math.max(-rate * dt, Math.min(rate * dt, forwardSpeed - cur));
    creature.vx = Math.cos(currentRad) * next;
    creature.vy = Math.sin(currentRad) * next;
  } else {
    // Hydrodynamic inertia blending (no acceleration stat)
    const blend = Math.min(1.0, 9.0 * MRS * dt);
    creature.vx = (creature.vx || 0) * (1 - blend) + forwardVx * blend;
    creature.vy = (creature.vy || 0) * (1 - blend) + forwardVy * blend;
  }
  creature.angle = newAngle;
}

/** Edge-to-edge gap (px) between a creature's hit circle and the Behemoth's hull rectangle (0 or less = contact). */
export function hullGapPx(
  x: number, y: number, radius: number,
  behemothCenter: { x: number; y: number; width: number; height: number; heading?: number }
): number {
  const l = worldToDeckLocal(x, y, behemothCenter, behemothCenter.heading ?? 0);
  const dx = Math.max(0, Math.abs(l.x) - behemothCenter.width / 2);
  const dy = Math.max(0, Math.abs(l.y) - behemothCenter.height / 2);
  return Math.hypot(dx, dy) - radius;
}

/**
 * Ticks creature AI according to the user-designed Behavior Tree & State Machine
 */
export function tickCreatureBehavior(
  creature: CreatureRuntimeInstance,
  def: CreatureDef,
  tree: CreatureBehaviorTree,
  state: BehaviorRuntimeState,
  behemothCenter: { x: number; y: number; width: number; height: number; heading?: number; speed?: number },
  slots: WeaponSlot[],
  dt: number,
  simTime: number,
  buildingSlots?: BuildingSlot[]
): BehaviorRunnerTickResult {
  const updatedCreature = { ...creature };
  const updatedState: BehaviorRuntimeState = {
    ...state,
    nodeTimer: state.nodeTimer + dt,
    repeatCounters: { ...state.repeatCounters },
    onceFlags: { ...state.onceFlags },
    executionLog: [...state.executionLog],
  };
  const events: BehaviorRunnerTickResult['events'] = [];

  // Base speed scaled from canonical Knots to simulation pixels/second
  const baseSpeedPx = knotsSpeedToPxPerSec(def.movementSpeed);
  const baselineKnots = getCreatureBaselineSpeedKnots(def.id, def.movementSpeed);
  const currentKnots = normalizeSpeedToKnots(def.movementSpeed);
  const speedScaleRatio = baselineKnots > 0 ? (currentKnots / baselineKnots) : 1.0;

  // Map legacy pixel base speeds to calculate accurate relative ratios
  const LEGACY_CREATURE_BASE_SPEEDS: Record<string, number> = {
    thunder_leviarch: 300,
    dreadlot: 120,
    veilfangs: 200,
    aetherfin: 165,
  };

  const resolveSpeedPx = (nodeSpeed?: number, fallbackMultiplier: number = 1.0): number => {
    if (nodeSpeed !== undefined && nodeSpeed !== null) {
      if (nodeSpeed > 60) {
        // Legacy px/s value: convert to relative ratio against legacy baseline, then scale by current baseSpeedPx
        const legacyBase = LEGACY_CREATURE_BASE_SPEEDS[def.id] || 200;
        const ratio = nodeSpeed / legacyBase;
        return baseSpeedPx * ratio;
      }
      // Modern Knots value: scale by canonical speed
      const basePx = knotsSpeedToPxPerSec(nodeSpeed);
      return basePx * speedScaleRatio;
    }
    return baseSpeedPx * fallbackMultiplier;
  };

  // Check if current active node exists
  let currentNode: BehaviorNode | undefined = tree.nodes.find(
    (n) => n.id === updatedState.activeNodeId
  );

  // If active node is missing or finished, find entry node for current state
  if (!currentNode) {
    const currentState = tree.states.find((s) => s.id === updatedState.currentStateId);
    if (currentState && currentState.entryNodeId) {
      currentNode = tree.nodes.find((n) => n.id === currentState.entryNodeId);
    } else {
      currentNode = tree.nodes.find((n) => n.stateId === updatedState.currentStateId) || tree.nodes[0];
    }
    if (currentNode) {
      updatedState.activeNodeId = currentNode.id;
      updatedState.nodeTimer = 0;
      updatedState.activeNodeStartTime = simTime;
    }
  }

  if (!currentNode) {
    return { creature: updatedCreature, runtimeState: updatedState, events };
  }

  // Locomotion flying state override
  if (currentNode.isFlying !== undefined) {
    updatedCreature.isFlying = currentNode.isFlying;
    updatedCreature.locomotionType = currentNode.isFlying ? 'flying' : 'non-flying';
  }

  // Locomotion underwater state override
  let divingDelayedByDeck = false;
  if (updatedCreature.defId === 'thunder_leviarch' && currentNode.underwater && !updatedCreature.underwater) {
    const heading = behemothCenter.heading || 0;
    const overDeck = isPointOverDeck(updatedCreature.x, updatedCreature.y, behemothCenter, heading, 25);
    if (overDeck) {
      updatedCreature.flareTimer = (updatedCreature.flareTimer || 0) + dt;
      if (updatedCreature.flareTimer < 2.5) {
        divingDelayedByDeck = true;
        // Prevent diving into deck: force airborne
        updatedCreature.underwater = false;
        updatedCreature.isFlying = true;
        updatedCreature.depthRatio = 0.0;

        // Turn a bit and accelerate back into open water instead of spinning over the turning deck
        const currentAngle = updatedCreature.angle ?? heading;
        const candidateAngles = [
          heading,
          (heading + 90) % 360,
          (heading - 90 + 360) % 360,
          (heading + 180) % 360,
        ];
        let bestExitAngle = candidateAngles[0];
        let minDiff = 999;
        for (const cand of candidateAngles) {
          const diff = Math.abs(((cand - currentAngle + 540) % 360) - 180);
          if (diff < minDiff) {
            minDiff = diff;
            bestExitAngle = cand;
          }
        }

        // Turn smoothly (a bit, max 55 deg/s) towards best exit angle to avoid spinning jitter
        const diff = ((bestExitAngle - currentAngle + 540) % 360) - 180;
        const turnStep = Math.sign(diff) * Math.min(Math.abs(diff), 55 * MRS * dt);
        updatedCreature.angle = (currentAngle + turnStep + 360) % 360;

        // Accelerate strongly towards exit to clear deck and splash into water
        // Flare exit speed as a multiple of cruise speed (was 330/250 px/s at the legacy 35 kt / 150 px/s baseline)
        const flareSpeed = baseSpeedPx * (updatedCreature.flareTimer >= 1.5 ? 2.2 : 1.67);
        const rad = (updatedCreature.angle * Math.PI) / 180;
        const blend = Math.min(1.0, 7.0 * MRS * dt);
        const targetVx = Math.cos(rad) * flareSpeed;
        const targetVy = Math.sin(rad) * flareSpeed;
        updatedCreature.vx = (updatedCreature.vx || 0) * (1 - blend) + targetVx * blend;
        updatedCreature.vy = (updatedCreature.vy || 0) * (1 - blend) + targetVy * blend;
        updatedCreature.x += updatedCreature.vx * dt;
        updatedCreature.y += updatedCreature.vy * dt;
      } else {
        // Phase 3 (2.5s cap): Forced emergency dive
        updatedCreature.flareTimer = 0;
        updatedCreature.underwater = true;
        updatedCreature.isFlying = false;
      }
    } else {
      // Deck already cleared (or Behemoth moved away): dive immediately into water!
      updatedCreature.flareTimer = 0;
      updatedCreature.underwater = true;
      updatedCreature.isFlying = false;
    }
  }

  if (!divingDelayedByDeck) {
    if (currentNode.underwater !== undefined) {
      updatedCreature.underwater = currentNode.underwater;
      if (currentNode.underwater) {
        updatedCreature.depthRatio = Math.min(1.0, (updatedCreature.depthRatio ?? 0) + dt * 2.5);
      } else {
        updatedCreature.depthRatio = Math.max(0, updatedCreature.depthRatio - dt * 1.5);
      }
    } else if (updatedCreature.defId === 'dreadlot' && updatedCreature.underwater &&
      (currentNode.type === 'deal_damage' || currentNode.type === 'retreat')) {
      // Post-ram drift under the hull: the retreat node resurfaces it once clear of the hull
    } else if (currentNode.type !== 'hide') {
      updatedCreature.underwater = false;
      updatedCreature.depthRatio = Math.max(0, updatedCreature.depthRatio - dt * 1.5);
    }
  }

  // Calculate distance & heading to Behemoth center
  const distToBehemoth = distance(updatedCreature.x, updatedCreature.y, behemothCenter.x, behemothCenter.y);
  const angleToBehemoth = angleBetween(updatedCreature.x, updatedCreature.y, behemothCenter.x, behemothCenter.y);

  // Function to advance to next node
  const advanceTo = (nextNodeId: string | null | undefined, reason?: string) => {
    let targetId = nextNodeId;
    if (!targetId) {
      // Safe fallback if designer rewired or left node unlinked:
      // Return to current state's entry node, or first node of state, or first node of tree
      const currNode = tree.nodes.find((n) => n.id === updatedState.activeNodeId);
      const currState = currNode ? tree.states.find((s) => s.id === currNode.stateId) : null;
      targetId = currState?.entryNodeId || tree.nodes.find((n) => n.stateId === currNode?.stateId && n.id !== currNode?.id)?.id || tree.nodes[0]?.id;
    }
    if (!targetId) return;

    const nextNode = tree.nodes.find((n) => n.id === targetId);
    if (nextNode) {
      updatedState.activeNodeId = nextNode.id;
      updatedState.nodeTimer = 0;
      updatedState.dealtDamageInCurrentNode = false;
      updatedState.activeNodeStartTime = simTime;
      if (reason) {
        updatedState.executionLog.unshift(`[${simTime.toFixed(1)}s] -> ${nextNode.name} (${reason})`);
        if (updatedState.executionLog.length > 20) updatedState.executionLog.pop();
      }
    }
  };

  // Function to switch state
  const transitionToState = (stateName: string, reason?: string) => {
    const targetState = tree.states.find((s) => s.name.toLowerCase() === stateName.toLowerCase());
    if (targetState) {
      updatedState.currentStateId = targetState.id;
      const entryNode = targetState.entryNodeId
        ? tree.nodes.find((n) => n.id === targetState.entryNodeId)
        : tree.nodes.find((n) => n.stateId === targetState.id);
      if (entryNode) {
        updatedState.activeNodeId = entryNode.id;
        updatedState.nodeTimer = 0;
        updatedState.dealtDamageInCurrentNode = false;
        updatedState.activeNodeStartTime = simTime;
        updatedState.executionLog.unshift(`[${simTime.toFixed(1)}s] JUMP TO STATE: ${targetState.name} (${reason || 'Rule'})`);
        if (updatedState.executionLog.length > 20) updatedState.executionLog.pop();
      }
    }
  };

  // General reactive on-hit trigger check (e.g. Leviarch barrel roll evasion or panic scatter)
  if (currentNode.onHitNodeId) {
    const isHitRecent = updatedState.lastHitPoint && (simTime - updatedState.lastHitPoint.time <= 0.35);
    const cooldown = currentNode.reactionCooldown ?? 6.0;
    const cooldownPassed = (simTime - (updatedState.lastScatterTime ?? -999)) >= cooldown;
    if (isHitRecent && cooldownPassed) {
      updatedState.lastScatterTime = simTime;
      advanceTo(currentNode.onHitNodeId, `Struck while exposed - triggering reaction (${cooldown}s cooldown)`);
      return { creature: updatedCreature, runtimeState: updatedState, events };
    }
  }

  // -------------------------------------------------------------
  // THUNDER LEVIARCH: PREDICTIVE APEX INTERCEPT PURSUIT
  // -------------------------------------------------------------
  // When Behemoth is outside Leviarch's aggro radius (2km = 1040px at 0.52 px/m),
  // Leviarch enters Predictive Apex Intercept pursuit: calculates Behemoth lead position along its heading/speed,
  // dives deep (+40% sprint speed), and cuts off Behemoth's forward bow instead of trailing astern.
  // Once Behemoth is in its aggro radius (<= 2km), Leviarch returns to its usual attacking behavior (Stalking Orbit & Attack Tree).
  if (updatedCreature.defId === 'thunder_leviarch') {
    const aggroRadiusM = updatedCreature.aggroRadiusMeters ?? def.aggroRadiusMeters ?? 2000;
    const aggroRadiusPx = metersToPx(aggroRadiusM);

    const isMidAirStrike = updatedCreature.isHoveringDeck ||
      currentNode.id === 'node_tl_apex_glide' ||
      currentNode.id === 'node_tl_fire_spikes' ||
      divingDelayedByDeck;

    if (!isMidAirStrike && distToBehemoth > aggroRadiusPx) {
      const shipHeading = behemothCenter.heading || 0;
      const shipHeadRad = (shipHeading * Math.PI) / 180;
      const shipSpeedPx = knotsSpeedToPxPerSec(behemothCenter.speed || 0);
      const halfLength = (behemothCenter.width || 262.6) / 2;

      // Bow position
      const bowX = behemothCenter.x + (halfLength + 35) * Math.cos(shipHeadRad);
      const bowY = behemothCenter.y + (halfLength + 35) * Math.sin(shipHeadRad);

      const sprintSpeed = resolveSpeedPx(currentNode.speed, 1.4);
      const leadTime = Math.min(3.5, Math.max(0.6, distToBehemoth / Math.max(20, sprintSpeed)));
      const targetInterceptX = bowX + Math.cos(shipHeadRad) * (shipSpeedPx * leadTime);
      const targetInterceptY = bowY + Math.sin(shipHeadRad) * (shipSpeedPx * leadTime);

      const distToIntercept = distance(updatedCreature.x, updatedCreature.y, targetInterceptX, targetInterceptY);

      if (distToIntercept > 60 && distToBehemoth > aggroRadiusPx * 0.95) {
        // Submerged Apex Intercept Sprint
        updatedCreature.underwater = true;
        updatedCreature.isFlying = false;
        updatedCreature.depthRatio = Math.min(1.0, (updatedCreature.depthRatio ?? 0) + dt * 3.0);
        updatedCreature.stage = 'Underwater';

        const interceptAngle = angleBetween(updatedCreature.x, updatedCreature.y, targetInterceptX, targetInterceptY);
        const rad = (interceptAngle * Math.PI) / 180;
        updatedCreature.angle = interceptAngle;
        updatedCreature.vx = Math.cos(rad) * sprintSpeed;
        updatedCreature.vy = Math.sin(rad) * sprintSpeed;
        updatedCreature.x += updatedCreature.vx * dt;
        updatedCreature.y += updatedCreature.vy * dt;

        return { creature: updatedCreature, runtimeState: updatedState, events };
      } else {
        // Arrived within 2km aggro radius of Behemoth!
        // Surface aggressively into usual attacking behavior (Stalking Orbit)
        updatedCreature.underwater = false;
        updatedCreature.depthRatio = 0.0;
        updatedCreature.stage = 'Surfacing';
        advanceTo('node_tl_stalk_orbit', 'Behemoth reached 2km aggro radius: Returning to usual attacking behavior (Stalking Orbit)');
      }
    }
  }

  // -------------------------------------------------------------
  // VEILFANGS: SWARM FORMATION PURSUIT
  // -------------------------------------------------------------
  // When Behemoth moves away (beyond SWARM_SQUAD_ABORT), Veilfangs chase Behemoth
  // in their cohesive Boids swarm formation, rather than getting scattered in 3-5 squad assaults.
  // (Was 280px — inside the 300px orbit ring, so squads aborted instantly once the ring was held.)
  if (updatedCreature.defId === 'veilfangs') {
    if (distToBehemoth > SWARM_SQUAD_ABORT) {
      if (updatedState.currentStateId === 'state_group_assault' || (updatedState.swarmGroups && updatedState.swarmGroups.length > 0)) {
        transitionToState('Cruising Swarm', 'Behemoth outdistanced assault squads - regrouping into full swarm pursuit');
        updatedState.activeNodeId = 'node_v1';
        updatedState.swarmGroups = [];
        updatedState.nodeTimer = 0;
      }
    }
  }

  // EXECUTE CURRENT NODE LOGIC ACCORDING TO TYPE
  switch (currentNode.type) {
    // -------------------------------------------------------------
    // ACTION NODES (BLUE)
    // -------------------------------------------------------------
    case 'approach': {
      let targetSpeed = resolveSpeedPx(currentNode.speed, 1.0);
      const minDistance = nodeDistPx(currentNode.minDistance, 86.5);

      // DREADLOT RAM: cruise in, line up (slow, head down) for chargeWindup s, then accelerate into the hull.
      // The node completes the moment the body touches the hull, so the ram lands on contact.
      if (updatedCreature.defId === 'dreadlot') {
        if (updatedState.chargeNodeId !== currentNode.id) {
          updatedState.chargeNodeId = currentNode.id;
          updatedState.chargePhase = 'cruise';
          updatedState.chargeTimer = 0;
        }
        updatedState.chargeTimer = (updatedState.chargeTimer ?? 0) + dt;
        const gap = hullGapPx(updatedCreature.x, updatedCreature.y, updatedCreature.radius, behemothCenter);
        if (gap <= 4) {
          updatedCreature.ramPhase = undefined;
          updatedState.chargePhase = undefined;
          updatedState.chargeNodeId = undefined;
          advanceTo(currentNode.nextNodeId, 'Hull contact - ram lands');
          break;
        }
        const chargeRange = metersToPx(def.chargeRangeMeters ?? 320);
        const ramSpeed = Math.max(baseSpeedPx, targetSpeed) * (def.ramBurstSpeed ?? 1.6);
        let aimAngle = angleToBehemoth;
        let abeam = true;
        // Aim for the nearest flank (broadside ram tilts the ship); swings around the bow/stern instead of hitting the tip
        {
          const heading = behemothCenter.heading ?? 0;
          const l = worldToDeckLocal(updatedCreature.x, updatedCreature.y, behemothCenter, heading);
          const flankHalf = behemothCenter.width * 0.35;
          const side = l.y >= 0 ? 1 : -1;
          abeam = Math.abs(l.x) <= behemothCenter.width * 0.5;
          const cx = Math.max(-flankHalf, Math.min(flankHalf, l.x));
          // Too close alongside to build a run-up: back straight off until there is room, then turn in
          if (updatedState.chargePhase === 'cruise') {
            if (abeam && gap < chargeRange * 0.55) updatedState.ramBackoff = true;
            else if (gap >= chargeRange * 0.8) updatedState.ramBackoff = false;
          } else {
            updatedState.ramBackoff = false;
          }
          if (updatedState.ramBackoff) {
            const hullPt = deckLocalToWorld(
              Math.max(-behemothCenter.width / 2, Math.min(behemothCenter.width / 2, l.x)), side * behemothCenter.height / 2,
              behemothCenter, heading);
            aimAngle = angleBetween(hullPt.x, hullPt.y, updatedCreature.x, updatedCreature.y);
          } else {
            // Ahead of / behind the flank: head for a point off the beam first, then turn in
            const cy = abeam || updatedState.chargePhase !== 'cruise'
              ? side * behemothCenter.height / 2
              : side * (behemothCenter.height / 2 + chargeRange * 0.9);
            const w = deckLocalToWorld(cx, cy, behemothCenter, heading);
            aimAngle = angleBetween(updatedCreature.x, updatedCreature.y, w.x, w.y);
          }
        }
        if (updatedState.chargePhase === 'cruise') {
          if (!updatedState.ramBackoff && gap <= chargeRange && gap >= chargeRange * 0.55 && abeam) {
            updatedState.chargePhase = 'windup';
            updatedState.chargeTimer = 0;
          }
          updatedCreature.ramPhase = undefined;
          steerAquaticCreature(updatedCreature, def, aimAngle, targetSpeed, dt, behemothCenter, updatedState);
        } else if (updatedState.chargePhase === 'windup') {
          // Line up: brake hard (head down) so the dash reads as a real burst of speed
          updatedCreature.ramPhase = 'windup';
          steerAquaticCreature(updatedCreature, def, aimAngle, baseSpeedPx * 0.3, dt, behemothCenter, updatedState, 2);
          if (updatedState.chargeTimer >= Math.max(0, def.chargeWindup ?? 0.8)) {
            updatedState.chargePhase = 'charge';
            updatedState.chargeTimer = 0;
          }
        } else {
          // Dash: explosive acceleration into the hull, well past cruising speed
          updatedCreature.ramPhase = 'charge';
          steerAquaticCreature(updatedCreature, def, aimAngle, ramSpeed, dt, behemothCenter, updatedState, def.ramBurstAccel ?? 1.8);
          // Missed (ship slipped away): fall back to cruising and line up again
          if (gap > chargeRange * 1.6) { updatedState.chargePhase = 'cruise'; updatedState.chargeTimer = 0; }
        }
        break;
      }

      // RUN-UP (e.g. Leviarch before a breach): accelerate on the node speed and only take off near full speed
      if (currentNode.runUp) {
        const curSpeed = Math.hypot(updatedCreature.vx || 0, updatedCreature.vy || 0);
        const atSpeed = curSpeed >= targetSpeed * 0.92;
        // Already inside the take-off distance: keep the current line (gently curving in) so there is room to accelerate
        const tooClose = distToBehemoth <= minDistance;
        const brakeTime = currentNode.duration ?? 0.5; // short dip/brake before the run (manta gathers itself)
        if (updatedState.nodeTimer < brakeTime) {
          updatedCreature.ramPhase = 'windup';
          steerAquaticCreature(updatedCreature, def, angleToBehemoth, targetSpeed * 0.3, dt, behemothCenter, updatedState);
        } else if ((tooClose && atSpeed) || updatedState.nodeTimer > brakeTime + 5) {
          updatedCreature.ramPhase = undefined;
          advanceTo(currentNode.nextNodeId, `Run-up complete at ${Math.round((curSpeed / Math.max(1e-6, targetSpeed)) * 100)}% speed - take-off`);
        } else {
          updatedCreature.ramPhase = 'charge';
          let aim = angleToBehemoth;
          if (tooClose) {
            const cur = updatedCreature.angle ?? aim;
            let diff = ((aim - cur + 540) % 360) - 180;
            diff = Math.max(-35, Math.min(35, diff));
            aim = (cur + diff + 360) % 360;
          }
          steerAquaticCreature(updatedCreature, def, aim, targetSpeed, dt, behemothCenter, updatedState);
        }
        break;
      }

      // AIRBORNE LEAP from the water (Leviarch breach): no thrust in the air - carries take-off speed and glides
      if (currentNode.isFlying && !def.isFlying) {
        const curSpeed = Math.hypot(updatedCreature.vx || 0, updatedCreature.vy || 0);
        targetSpeed = Math.max(targetSpeed * 0.6, curSpeed * (1 - 0.04 * dt));
      }

      // Airborne approaches (e.g. Leviarch deck breach) arrive once over the deck footprint. At real speeds
      // (1 kt = 45 m/s) a fast flyer's turning radius can exceed a small minDistance, so it would orbit forever.
      const isAirborneApproach = !!(currentNode.isFlying || updatedCreature.isFlying);
      const reachedDeck = isAirborneApproach &&
        isPointOverDeck(updatedCreature.x, updatedCreature.y, behemothCenter, behemothCenter.heading ?? 0, 10);

      if (distToBehemoth > minDistance && !reachedDeck) {
        steerAquaticCreature(updatedCreature, def, angleToBehemoth, targetSpeed, dt, behemothCenter, updatedState);
      } else {
        // Reached target distance
        const drag = Math.exp(-3.0 * MRS * dt);
        updatedCreature.vx *= drag;
        updatedCreature.vy *= drag;
        advanceTo(currentNode.nextNodeId, 'Target distance reached');
      }
      break;
    }

    case 'deal_damage': {
      // Execute attack strike immediately on impact
      const strikeDmg = currentNode.damage || def.strikeDamageRate;
      const strikeCooldown = currentNode.cooldown ?? 1.5;

      // Dreadlot coasts under the hull after the ram (slow water drag)
      if (updatedCreature.defId === 'dreadlot' && !updatedCreature.isFlying) {
        const drag = Math.exp(-0.6 * dt);
        updatedCreature.vx *= drag;
        updatedCreature.vy *= drag;
        updatedCreature.depthRatio = Math.min(1, (updatedCreature.depthRatio ?? 0) + dt * 2.5);
      }

      // Flying creatures retain smooth coasting drift while delivering payload
      if (updatedCreature.isFlying) {
        const drag = Math.exp(-1.5 * MRS * dt);
        updatedCreature.vx *= drag;
        updatedCreature.vy *= drag;
      }

      // Deal damage the EXACT MOMENT the creature rams / impacts into Behemoth
      if (!updatedState.dealtDamageInCurrentNode) {
        updatedState.dealtDamageInCurrentNode = true;

        // Dreadlot: the impact sheds most of its speed, then momentum carries it down and under the hull
        if (updatedCreature.defId === 'dreadlot') {
          updatedCreature.vx *= 0.5;
          updatedCreature.vy *= 0.5;
          updatedCreature.underwater = true;
          updatedCreature.ramPhase = undefined;
        }

        // Leviarch rules: hits buildings when hovering over deck, scrapes hull when under it
        const isHoveringDeck = updatedCreature.isFlying || (updatedCreature.altitudeRatio !== undefined && updatedCreature.altitudeRatio > 0.4);
        const isUnderVessel = updatedCreature.underwater || !updatedCreature.isFlying;

        let strikeTarget = currentNode.damageTarget || def.attackTarget || 'hull';
        if (updatedCreature.defId === 'thunder_leviarch') {
          if (isHoveringDeck) {
            strikeTarget = 'buildings';
          } else if (isUnderVessel) {
            strikeTarget = 'hull';
          }
        }

        // Dreadlot's ram is a ram (tilt impulse) even though it dives under the hull right after impact
        const evType = updatedCreature.defId === 'dreadlot' ? 'RAM_IMPACT'
          : isUnderVessel ? 'HULL_SCRAPE' : (def.canShootDeck || isHoveringDeck ? 'SHOOT_DECK' : 'RAM_IMPACT');

        // Deck-shooting creatures (Leviarch) fire a spike volley: N spikes, each hitting a random hull/building target
        const isSpikeVolley = evType === 'SHOOT_DECK' && !!def.canShootDeck;
        const spikeCount = isSpikeVolley ? Math.max(1, Math.round(currentNode.spikeCount ?? def.spikeCount ?? 5)) : undefined;
        const spikeDamage = isSpikeVolley ? (currentNode.spikeDamage ?? def.spikeDamage ?? 30) : undefined;
        const eventDamage = isSpikeVolley ? spikeCount! * spikeDamage! : strikeDmg;

        events.push({
          type: evType,
          target: strikeTarget,
          damage: eventDamage,
          spikeCount,
          spikeDamage,
          stunChance: currentNode.stunChance ?? def.strikeStunChance ?? 0.1,
          stunDuration: currentNode.stunDuration ?? def.strikeStunDuration ?? 1.5,
          ramMass: def.strikeRamMass,
          strikeSide: updatedCreature.y < behemothCenter.y ? 'port' : 'starboard',
        });
        updatedState.dealtDamageCounter += eventDamage;
      }

      // After recovery window / cooldown has elapsed, proceed to next node
      if (updatedState.nodeTimer >= strikeCooldown) {
        advanceTo(currentNode.nextNodeId, `Ram/Strike completed (${strikeDmg} damage to ${currentNode.damageTarget || def.attackTarget || 'hull'})`);
      }
      break;
    }

    case 'retreat': {
      const retreatSpeed = resolveSpeedPx(currentNode.speed, 1.0);
      const retreatDist = nodeDistPx(currentNode.minDistance, 673);
      const retreatMeasured = currentNode.distanceMode === 'hull'
        ? hullGapPx(updatedCreature.x, updatedCreature.y, updatedCreature.radius, behemothCenter)
        : distToBehemoth;

      // DREADLOT SLIDE-UNDER (matches the game's animation cycle): after the ram it keeps going, slides under the keel
      // to the opposite side, surfaces once clear of the hull and swims straight out to the retreat distance, so the
      // next ram comes from that side. Worked out in deck-local space so it holds while the Behemoth moves and turns.
      if (updatedCreature.defId === 'dreadlot' && behemothCenter.width && behemothCenter.height) {
        const heading = behemothCenter.heading ?? 0;
        const l = worldToDeckLocal(updatedCreature.x, updatedCreature.y, behemothCenter, heading);
        if (updatedState.slideNodeId !== currentNode.id) {
          updatedState.slideNodeId = currentNode.id;
          updatedState.slideSide = l.y >= 0 ? 1 : -1; // side it rammed
          updatedState.slidePhase = 'under';
          updatedCreature.underwater = true;
        }
        const exitSide = -(updatedState.slideSide ?? 1); // opposite side of the hull
        const halfBeam = behemothCenter.height / 2;
        const clearance = updatedCreature.radius + metersToPx(15);
        const alongX = Math.max(-behemothCenter.width * 0.4, Math.min(behemothCenter.width * 0.4, l.x));
        if (updatedState.slidePhase === 'under') {
          updatedCreature.depthRatio = Math.min(1, (updatedCreature.depthRatio ?? 0) + dt * 2.5);
          // Fully past the far side of the hull (or otherwise clear of it, e.g. fell behind the stern): surface and head out
          const clearOfHull = updatedState.nodeTimer > 1.0 &&
            hullGapPx(updatedCreature.x, updatedCreature.y, updatedCreature.radius, behemothCenter) > metersToPx(15);
          if (l.y * exitSide > halfBeam + clearance || clearOfHull) {
            updatedState.slidePhase = 'out';
            updatedCreature.underwater = false;
          }
        } else {
          updatedCreature.depthRatio = Math.max(0, (updatedCreature.depthRatio ?? 0) - dt * 1.5);
        }
        if (updatedState.slidePhase === 'out' && retreatMeasured >= retreatDist) {
          updatedState.slideNodeId = undefined;
          updatedState.slidePhase = undefined;
          advanceTo(currentNode.nextNodeId, 'Slid under the hull and cleared the far side');
          break;
        }
        // Aim straight across (under) and then straight out on the far side, holding the fore-aft position
        const aimLocalY = exitSide * (halfBeam + clearance + (updatedState.slidePhase === 'out' ? retreatDist + clearance : 0));
        const aim = deckLocalToWorld(alongX, aimLocalY, behemothCenter, heading);
        const aimAngle = (Math.atan2(aim.y - updatedCreature.y, aim.x - updatedCreature.x) * 180) / Math.PI;
        // At least cruising speed: the node speed was tuned for backing off and can't make headway under a moving ship
        const slideSpeed = Math.max(retreatSpeed, baseSpeedPx);
        steerAquaticCreature(updatedCreature, def, (aimAngle + 360) % 360, slideSpeed, dt, behemothCenter, updatedState);
        break;
      }

      if (retreatMeasured < retreatDist) {
        if (updatedCreature.defId === 'thunder_leviarch' && divingDelayedByDeck) {
          // Deck escape active: handled smoothly by deck exit acceleration to avoid spinning over turning hull
        } else {
          // Smoothly bank and carve a small turning circle away from the Behemoth
          const awayAngle = (angleToBehemoth + 180) % 360;
          steerAquaticCreature(updatedCreature, def, awayAngle, retreatSpeed, dt, behemothCenter, updatedState);
        }
      } else {
        // Keep momentum: the next node turns the creature around without a dead stop
        advanceTo(currentNode.nextNodeId, 'Safe retreat distance reached');
      }
      break;
    }

    case 'run_away': {
      // Full escape acceleration away along an organic turn
      const escapeSpeed = resolveSpeedPx(currentNode.speed, 1.5);
      const awayAngle = (angleToBehemoth + 180) % 360;
      steerAquaticCreature(updatedCreature, def, awayAngle, escapeSpeed, dt, behemothCenter, updatedState);

      if (distToBehemoth > 750) {
        advanceTo(currentNode.nextNodeId, 'Escaped combat zone');
      }
      break;
    }

    case 'hide': {
      // Submerge underwater (hides hitbox / dampens damage)
      const hideDuration = currentNode.duration || def.underwaterInterval;
      updatedCreature.underwater = true;
      updatedCreature.depthRatio = Math.min(1.0, updatedCreature.depthRatio + dt * 2.0);

      if (updatedState.nodeTimer >= hideDuration) {
        updatedCreature.underwater = false;
        events.push({
          type: 'SURFACED',
          damage: 0,
          stunChance: 0,
          stunDuration: 0,
          ramMass: 0,
        });
        advanceTo(currentNode.nextNodeId, `Surfaced after ${hideDuration}s`);
      }
      break;
    }

    case 'wait_idle': {
      const waitDuration = currentNode.duration || 1.5;
      const isFlying = updatedCreature.isFlying || def.isFlying;

      if (isFlying) {
        // Smooth aerodynamic glide deceleration rather than an abrupt brick-wall stop
        const decayRate = currentNode.decayRate ?? 1.8;
        const drag = Math.exp(-decayRate * MRS * dt);
        updatedCreature.vx *= drag;
        updatedCreature.vy *= drag;

        // If Thunder Leviarch is hovering over the deck during Behemoth turns, turn slightly and accelerate off the deck
        if (updatedCreature.defId === 'thunder_leviarch') {
          const heading = behemothCenter.heading || 0;
          const overDeck = isPointOverDeck(updatedCreature.x, updatedCreature.y, behemothCenter, heading, 25);
          if (overDeck) {
            const currentAngle = updatedCreature.angle ?? heading;
            const candidateAngles = [
              heading,
              (heading + 90) % 360,
              (heading - 90 + 360) % 360,
              (heading + 180) % 360,
            ];
            let bestExitAngle = candidateAngles[0];
            let minDiff = 999;
            for (const cand of candidateAngles) {
              const diff = Math.abs(((cand - currentAngle + 540) % 360) - 180);
              if (diff < minDiff) {
                minDiff = diff;
                bestExitAngle = cand;
              }
            }

            const diff = ((bestExitAngle - currentAngle + 540) % 360) - 180;
            const turnStep = Math.sign(diff) * Math.min(Math.abs(diff), 50 * MRS * dt);
            updatedCreature.angle = (currentAngle + turnStep + 360) % 360;

            const escapeSpeed = resolveSpeedPx(def.movementSpeed, 1.3);
            const rad = (updatedCreature.angle * Math.PI) / 180;
            const blend = Math.min(1.0, 6.0 * MRS * dt);
            updatedCreature.vx = (updatedCreature.vx || 0) * (1 - blend) + Math.cos(rad) * escapeSpeed * blend;
            updatedCreature.vy = (updatedCreature.vy || 0) * (1 - blend) + Math.sin(rad) * escapeSpeed * blend;
          }
        }

        // Preserve a subtle forward aerodynamic coast so the creature doesn't freeze dead in mid-air
        const curSpeed = Math.hypot(updatedCreature.vx, updatedCreature.vy);
        const minGlideSpeed = knotsSpeedToPxPerSec(currentNode.minGlideSpeed ?? 15.2) * speedScaleRatio; // node value in kts
        if (curSpeed > 0 && curSpeed < minGlideSpeed && updatedState.nodeTimer < waitDuration * 0.8) {
          const boost = minGlideSpeed / curSpeed;
          updatedCreature.vx *= boost;
          updatedCreature.vy *= boost;
        }
      } else {
        const drag = Math.exp(-3.5 * MRS * dt);
        updatedCreature.vx *= drag;
        updatedCreature.vy *= drag;
      }

      if (updatedState.nodeTimer >= waitDuration) {
        advanceTo(currentNode.nextNodeId, `Wait ${waitDuration}s complete`);
      }
      break;
    }

    case 'scatter': {
      // Swarm dispersal from center point
      const spreadRadius = nodeDistPx(currentNode.spreadRadius, 230.8);
      const scatterSpeed = resolveSpeedPx(currentNode.scatterSpeed, 1.2);
      const duration = currentNode.duration || 2.5;

      // Drop formation integrity
      updatedState.formationIntegrity = Math.max(15, updatedState.formationIntegrity - dt * 45);

      if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
        // New directions on every entry. scatterFrom 'behemoth': each bat bursts straight away from the ship
        // (after a deck strike), otherwise in a random direction.
        if (updatedState.nodeTimer <= dt * 1.5 || !updatedState.scatterAngles || updatedState.scatterAngles.length !== updatedCreature.swarmEntities.length) {
          updatedState.scatterAngles = updatedCreature.swarmEntities.map((ent) =>
            currentNode.scatterFrom === 'behemoth'
              ? Math.atan2(ent.y - behemothCenter.y, ent.x - behemothCenter.x) + (random() - 0.5) * 1.0
              : random() * Math.PI * 2
          );
        }

        for (let i = 0; i < updatedCreature.swarmEntities.length; i++) {
          const ent = updatedCreature.swarmEntities[i];
          if (ent.hp <= 0) continue;
          const baseDir = updatedState.scatterAngles[i] || (i * (Math.PI * 2) / updatedCreature.swarmEntities.length);
          const flutter = Math.sin(simTime * 12 + i * 2.3) * 0.45;
          const dir = baseDir + flutter;
          const speedVariance = 0.75 + ((i * 37) % 50) / 100; // 0.75 to 1.25 variance
          const speed = scatterSpeed * speedVariance;
          ent.vx = Math.cos(dir) * speed;
          ent.vy = Math.sin(dir) * speed;
          ent.x += ent.vx * dt * 0.85;
          ent.y += ent.vy * dt * 0.85;
        }
      }

      if (updatedState.nodeTimer >= duration) {
        advanceTo(currentNode.nextNodeId, `Scatter complete (${spreadRadius}px spread)`);
      }
      break;
    }

    case 'reform': {
      // Return swarm entities to structured formation
      const formation = currentNode.formationType || 'circle';
      const reformSpeed = resolveSpeedPx(currentNode.reformSpeed, 1.0);
      const dispersionScale = (def.crowdDispersion ?? updatedCreature.crowdDispersion ?? CROWD_DISPERSION_DEFAULT_M) / CROWD_DISPERSION_DEFAULT_M;
      const spacing = nodeDistPx(currentNode.spacing, 38.5) * dispersionScale;

      // Rise formation integrity
      updatedState.formationIntegrity = Math.min(100, updatedState.formationIntegrity + dt * 35);

      if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
        const total = updatedCreature.swarmEntities.length;
        for (let i = 0; i < total; i++) {
          const ent = updatedCreature.swarmEntities[i];
          if (ent.hp <= 0) continue;
          const targetOffset = getFormationOffset(i, total, formation, spacing);
          const targetX = updatedCreature.x + targetOffset.x;
          const targetY = updatedCreature.y + targetOffset.y;

          // Interpolate towards formation slot
          const step = reformSpeed * dt * 0.6;
          ent.x += (targetX - ent.x) * Math.min(1.0, step * 0.1);
          ent.y += (targetY - ent.y) * Math.min(1.0, step * 0.1);
        }
      }

      if (updatedState.formationIntegrity >= 85 || updatedState.nodeTimer >= 3.5) {
        advanceTo(currentNode.nextNodeId, `Formation reformed (${formation.toUpperCase()} at ${Math.round(updatedState.formationIntegrity)}%)`);
      }
      break;
    }

    // -------------------------------------------------------------
    // SWARM & APEX PREDATOR CUSTOM ACTION NODES
    // -------------------------------------------------------------
    case 'charge_orbit': {
      // Charging or stalking orbit: circles Behemoth in true tangential orbit, alternating submerged (depths) and surface
      const speed = resolveSpeedPx(currentNode.speed, 1.0);
      const radius = nodeDistPx(currentNode.orbitRadius, 500);
      
      // Determine orbit direction (supports 'random', 'counter_clockwise', or 'clockwise')
      if (updatedState.activeOrbitDirection === undefined || updatedState.nodeTimer <= dt) {
        if (currentNode.orbitDirection === 'random') {
          updatedState.activeOrbitDirection = random() < 0.5 ? 'clockwise' : 'counter_clockwise';
        } else {
          updatedState.activeOrbitDirection = (currentNode.orbitDirection as 'clockwise' | 'counter_clockwise') || 'counter_clockwise';
        }
      }
      const isCCW = updatedState.activeOrbitDirection === 'counter_clockwise';

      const surfaceInt = currentNode.surfaceInterval ?? def.surfaceDuration ?? 3.0;
      const depthsInt = currentNode.depthsInterval ?? def.depthsDuration ?? 3.0;
      const cycleTotal = surfaceInt + depthsInt;
      const stageDuration = currentNode.stageDuration ?? def.chargeStageDuration ?? 18.0;

      updatedCreature.pursuePhase = 'charging';

      if (updatedState.orbitAngle === undefined || updatedState.nodeTimer <= dt) {
        updatedState.orbitAngle = angleBetween(behemothCenter.x, behemothCenter.y, updatedCreature.x, updatedCreature.y);
      }

      const isFigureEight =
        currentNode.orbitPattern === 'figure_eight' ||
        def.id === 'thunder_leviarch' ||
        updatedCreature.defId === 'thunder_leviarch';

      let targetX: number;
      let targetY: number;
      let targetOrbitHeading: number;

      if (isFigureEight) {
        // Figure-8 (lemniscate) pattern looping around Behemoth bow, stern, port, and starboard
        const Rx = radius * 1.35; // Stretches along ship length
        const Ry = radius * 0.85; // Curves along ship beam
        const t = (updatedState.orbitAngle * Math.PI) / 180;

        // Parametric Lemniscate of Gerono: x = center + Rx*sin(t), y = center + Ry*sin(2t)
        targetX = behemothCenter.x + Math.sin(t) * Rx;
        targetY = behemothCenter.y + Math.sin(2 * t) * Ry;

        // Tangent velocity derivatives for smooth heading
        const dx = Rx * Math.cos(t);
        const dy = 2 * Ry * Math.cos(2 * t);
        const tangentRad = Math.atan2(dy, dx);
        targetOrbitHeading = ((tangentRad * 180) / Math.PI + (isCCW ? 180 : 0) + 360) % 360;

        // Progress angle normalized by curve velocity
        const curveSpeed = Math.max(90, Math.hypot(dx, dy));
        const deltaDeg = (speed / curveSpeed) * (180 / Math.PI) * dt;
        updatedState.orbitAngle = isCCW
          ? (updatedState.orbitAngle - deltaDeg + 360) % 360
          : (updatedState.orbitAngle + deltaDeg) % 360;
      } else {
        // Standard circular orbit
        const angularSpeed = (speed / radius) * (180 / Math.PI) * dt;
        updatedState.orbitAngle = isCCW
          ? (updatedState.orbitAngle - angularSpeed + 360) % 360
          : (updatedState.orbitAngle + angularSpeed) % 360;

        const orbitRad = (updatedState.orbitAngle * Math.PI) / 180;
        targetX = behemothCenter.x + Math.cos(orbitRad) * radius;
        targetY = behemothCenter.y + Math.sin(orbitRad) * radius;

        targetOrbitHeading = isCCW
          ? (updatedState.orbitAngle - 90 + 360) % 360
          : (updatedState.orbitAngle + 90) % 360;
      }

      // Intercept orbit ring smoothly, then lock onto tangent trajectory
      const dToOrbit = distance(updatedCreature.x, updatedCreature.y, targetX, targetY);
      if (dToOrbit > 35) {
        const toOrbitAngle = angleBetween(updatedCreature.x, updatedCreature.y, targetX, targetY);
        steerAquaticCreature(updatedCreature, def, toOrbitAngle, speed, dt, behemothCenter, updatedState);
      } else {
        // Locked into perfect tangential orbit
        const tangentRad = (targetOrbitHeading * Math.PI) / 180;
        updatedCreature.vx = Math.cos(tangentRad) * speed;
        updatedCreature.vy = Math.sin(tangentRad) * speed;
        // Softly correct radial displacement onto exact orbit path without double-adding velocity
        updatedCreature.x += (targetX - updatedCreature.x) * Math.min(1.0, 10 * MRS * dt);
        updatedCreature.y += (targetY - updatedCreature.y) * Math.min(1.0, 10 * MRS * dt);
        // Smoothly rotate heading to match tangent rather than snapping
        let angleDiff = (targetOrbitHeading - (updatedCreature.angle ?? 0)) % 360;
        if (angleDiff > 180) angleDiff -= 360;
        if (angleDiff < -180) angleDiff += 360;
        const maxTurn = (def.turningRate || 85 * MRS) * dt * 2.5;
        const step = Math.sign(angleDiff) * Math.min(Math.abs(angleDiff), maxTurn);
        updatedCreature.angle = ((updatedCreature.angle ?? 0) + step + 360) % 360;
      }

      // Alternate between depths (first) and surface with smooth depth transition
      const cyclePos = updatedState.nodeTimer % cycleTotal;
      const inDepths = cyclePos < depthsInt;

      if (inDepths) {
        updatedCreature.underwater = true;
        updatedCreature.depthRatio = Math.min(1.0, updatedCreature.depthRatio + dt * 2.5);
      } else {
        updatedCreature.underwater = false;
        updatedCreature.depthRatio = Math.max(0, updatedCreature.depthRatio - dt * 2.5);
      }

      if (updatedState.nodeTimer >= stageDuration) {
        advanceTo(currentNode.nextNodeId, `Orbit phase complete (${stageDuration}s accumulated)`);
      }
      break;
    }

    case 'short_circuit_drain': {
      // Approach the hull and latch onto its side (in reach of that broadside's turrets), then drain
      const drainSpeed = baseSpeedPx * 0.75;
      const duration = currentNode.duration || def.attackDuration || 10.0;

      updatedCreature.pursuePhase = 'attacking';
      updatedCreature.underwater = true;
      updatedCreature.depthRatio = 1.0;

      // Latch point: on the side of the hull it approaches from, alongside the deck (deck-local, follows the ship)
      const hullHeading = behemothCenter.heading || 0;
      const localPos = worldToDeckLocal(updatedCreature.x, updatedCreature.y, behemothCenter, hullHeading);
      if (!updatedCreature.drainSide) updatedCreature.drainSide = localPos.y < 0 ? -1 : 1;
      const halfLen = behemothCenter.width / 2 - 30;
      const latchLocalX = Math.max(-halfLen, Math.min(halfLen, localPos.x));
      const latchLocalY = updatedCreature.drainSide * (behemothCenter.height / 2 + updatedCreature.radius * 0.6);
      const latch = deckLocalToWorld(latchLocalX, latchLocalY, behemothCenter, hullHeading);
      const distToLatch = distance(updatedCreature.x, updatedCreature.y, latch.x, latch.y);
      if (!updatedCreature.drainArrived && distToLatch > 14) {
        steerAquaticCreature(updatedCreature, def, angleBetween(updatedCreature.x, updatedCreature.y, latch.x, latch.y), drainSpeed, dt, behemothCenter, updatedState);
      } else {
        // Latched onto the hull side - follow the vessel so a moving Behemoth doesn't leave the creature behind
        updatedCreature.x += (latch.x - updatedCreature.x) * Math.min(1.0, 8 * MRS * dt);
        updatedCreature.y += (latch.y - updatedCreature.y) * Math.min(1.0, 8 * MRS * dt);
        updatedCreature.vx = 0;
        updatedCreature.vy = 0;
        updatedCreature.angle = hullHeading;
        updatedCreature.drainArrived = true;
      }

      // Emit short circuit event for simulation engine
      events.push({
        type: 'SHORT_CIRCUIT_DRAIN',
        damage: 0,
        stunChance: currentNode.stunChance ?? def.drainStunChance ?? 0.10,
        stunDuration: currentNode.stunDuration ?? def.drainStunDuration ?? 10.0,
        ramMass: 0,
      });

      if (updatedState.nodeTimer >= duration) {
        updatedCreature.drainArrived = false;
        updatedCreature.drainSide = undefined;
        advanceTo(currentNode.nextNodeId, `Attack short-circuit stage finished (${duration}s)`);
      }
      break;
    }

    case 'split_swarm_groups': {
      // Partitions swarm entities into groups safely without infinite loop risk
      const rawMin = currentNode.groupMinSize || 3;
      const rawMax = currentNode.groupMaxSize || 5;
      const minSize = Math.max(1, Math.min(rawMin, rawMax));
      const maxSize = Math.max(minSize, Math.max(rawMin, rawMax));

      if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
        const livingIndices = updatedCreature.swarmEntities
          .map((e, idx) => ({ e, idx }))
          .filter((item) => item.e.hp > 0)
          .map((item) => item.idx);

        const groups: Array<{
          id: string;
          entityIndices: number[];
          targetSlotId: string | null;
          state: 'cruising' | 'approaching' | 'striking' | 'returning';
          timer: number;
        }> = [];

        let i = 0;
        let grpNum = 1;
        while (i < livingIndices.length) {
          const remaining = livingIndices.length - i;
          const range = Math.max(1, maxSize - minSize + 1);
          const randSize = Math.floor(random() * range) + minSize;
          const targetGrpSize = Math.max(1, Math.min(remaining, randSize));
          const chunk = livingIndices.slice(i, i + targetGrpSize);
          groups.push({
            id: `pack_${grpNum++}`,
            entityIndices: chunk,
            targetSlotId: null,
            state: 'approaching',
            timer: 0,
          });
          i += targetGrpSize;
        }

        updatedState.swarmGroups = groups;
      }
      advanceTo(currentNode.nextNodeId, `Swarm partitioned into ${updatedState.swarmGroups?.length || 1} strike squads (${minSize}-${maxSize} entities)`);
      break;
    }

    case 'boids_flock': {
      // Craig Reynolds Boids flocking (Separation, Alignment, Cohesion) with full cruising speed
      const duration = currentNode.duration || 3.5;
      const dispersion = def.crowdDispersion ?? updatedCreature.crowdDispersion ?? CROWD_DISPERSION_DEFAULT_M; // meters
      const sepDist = currentNode.flockSeparationDist
        ? nodeDistPx(currentNode.flockSeparationDist, 46.2) * (dispersion / CROWD_DISPERSION_DEFAULT_M)
        : metersToPx(dispersion);
      const speed = resolveSpeedPx(currentNode.speed, 1.0);

      // Reactive scatter check if hit occurred and onHitNodeId or trueNodeId is configured
      const isHitRecent = updatedState.lastHitPoint && (simTime - updatedState.lastHitPoint.time <= 0.35);
      const cooldownPassed = (simTime - (updatedState.lastScatterTime ?? -999)) >= (currentNode.reactionCooldown ?? 2.0);
      if (isHitRecent && cooldownPassed && (currentNode.trueNodeId || currentNode.onHitNodeId)) {
        advanceTo(currentNode.trueNodeId || currentNode.onHitNodeId, 'Flock member hit by weapon fire - triggering reactive scatter');
        break;
      }

      // Roaming orbit anchor around Behemoth center (radius: 300px), or direct vessel center when chasing
      const distToVessel = distance(updatedCreature.x, updatedCreature.y, behemothCenter.x, behemothCenter.y);
      // Hysteresis around the orbit ring: start chasing beyond 340px, resume orbiting inside 260px.
      // (A single 260px threshold inside the ring made the swarm flicker between chase/orbit at real speeds.)
      const wasPursuing = updatedState.swarmPursuing ?? true;
      const isPursuingSwarm = wasPursuing ? distToVessel > SWARM_PURSUE_EXIT : distToVessel > SWARM_PURSUE_ENTER;
      updatedState.swarmPursuing = isPursuingSwarm;

      if (updatedState.orbitAngle === undefined) {
        updatedState.orbitAngle = angleBetween(behemothCenter.x, behemothCenter.y, updatedCreature.x, updatedCreature.y);
      }
      updatedState.orbitAngle = (updatedState.orbitAngle + (speed / SWARM_ORBIT_RADIUS) * (180 / Math.PI) * dt) % 360;
      const centerRad = (updatedState.orbitAngle * Math.PI) / 180;
      const anchorX = isPursuingSwarm ? behemothCenter.x : (behemothCenter.x + Math.cos(centerRad) * SWARM_ORBIT_RADIUS);
      const anchorY = isPursuingSwarm ? behemothCenter.y : (behemothCenter.y + Math.sin(centerRad) * SWARM_ORBIT_RADIUS);

      // Tangential cruising velocity along the orbit path (or direct chase vector toward vessel when pursuing)
      let tangentVx = -Math.sin(centerRad) * speed;
      let tangentVy = Math.cos(centerRad) * speed;
      if (isPursuingSwarm) {
        const chaseAngle = angleBetween(updatedCreature.x, updatedCreature.y, behemothCenter.x, behemothCenter.y);
        const cRad = (chaseAngle * Math.PI) / 180;
        tangentVx = Math.cos(cRad) * speed;
        tangentVy = Math.sin(cRad) * speed;
      }

      if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
        const entities = updatedCreature.swarmEntities;
        const total = entities.length;

        for (let i = 0; i < total; i++) {
          const a = entities[i];
          if (a.hp <= 0) continue;

          // Initialize entity velocities if needed
          if (a.vx === undefined || a.vy === undefined || (a.vx === 0 && a.vy === 0)) {
            a.vx = tangentVx + (random() - 0.5) * 40 * MRS;
            a.vy = tangentVy + (random() - 0.5) * 40 * MRS;
          }

          let sepX = 0, sepY = 0;
          let alignX = 0, alignY = 0;
          let cohX = 0, cohY = 0;
          let neighborCount = 0;

          for (let j = 0; j < total; j++) {
            if (i === j) continue;
            const b = entities[j];
            if (b.hp <= 0) continue;
            const d = distance(a.x, a.y, b.x, b.y);

            // 1. Separation force: actively drives swarm members away from each other up to sepDist
            if (d < sepDist && d > 0) {
              const diffX = (a.x - b.x) / d;
              const diffY = (a.y - b.y) / d;
              const forceScale = Math.max(1.0, dispersion / 25);
              sepX += diffX * (sepDist - d) * forceScale;
              sepY += diffY * (sepDist - d) * forceScale;
            }

            // 2. Alignment & 3. Cohesion
            const cohRadius = Math.max(80, sepDist * 3.2);
            if (d < cohRadius) {
              alignX += b.vx || 0;
              alignY += b.vy || 0;
              cohX += b.x;
              cohY += b.y;
              neighborCount++;
            }
          }

          if (neighborCount > 0) {
            alignX /= neighborCount;
            alignY /= neighborCount;
            cohX = (cohX / neighborCount) - a.x;
            cohY = (cohY / neighborCount) - a.y;
          } else {
            alignX = a.vx;
            alignY = a.vy;
          }

          // Anchor pull steering towards roaming orbit path
          const toAnchorX = anchorX - a.x;
          const toAnchorY = anchorY - a.y;

          // Combine flocking + orbit pull + tangent cruise into desired velocity direction
          const sepWeight = 2.5 * Math.max(0.8, dispersion / 32);
          const cohWeight = 0.15 * Math.min(1.2, 32 / Math.max(16, dispersion));
          // Velocity terms (tangent, alignment; px/s) are mixed with distance terms (anchor, separation, cohesion; px)
          // before normalizing. Velocity terms are expressed in legacy units (/ MRS) so the mix — and the orbit shape —
          // stays as authored at the 45 m/s knot scale.
          const steerX = (tangentVx * 0.75 + alignX * 0.35) / MRS + toAnchorX * 0.8 + sepX * sepWeight + cohX * cohWeight;
          const steerY = (tangentVy * 0.75 + alignY * 0.35) / MRS + toAnchorY * 0.8 + sepY * sepWeight + cohY * cohWeight;
          const steerLen = Math.hypot(steerX, steerY) || 1;

          // Desired velocity maintains full cruising speed
          const desiredVx = (steerX / steerLen) * speed;
          const desiredVy = (steerY / steerLen) * speed;

          // Smoothly steer velocity without velocity decay
          const steerFactor = Math.min(1.0, dt * 5.0 * MRS);
          a.vx = (a.vx || 0) + (desiredVx - (a.vx || 0)) * steerFactor;
          a.vy = (a.vy || 0) + (desiredVy - (a.vy || 0)) * steerFactor;

          // Integrate position
          a.x += a.vx * dt;
          a.y += a.vy * dt;
        }
      }

      if (isPursuingSwarm) {
        updatedCreature.stage = 'Stalking';
        updatedState.nodeTimer = 0; // Hold cohesive full swarm formation while pursuing Behemoth
      } else if (updatedState.nodeTimer >= duration) {
        advanceTo(currentNode.nextNodeId, `Boids cruising complete (${duration}s)`);
      }
      break;
    }

    case 'group_approach_building': {
      // Directs strike groups towards chosen building slot with smooth flight
      const distToVessel = distance(updatedCreature.x, updatedCreature.y, behemothCenter.x, behemothCenter.y);
      if (distToVessel > SWARM_SQUAD_ABORT) {
        // Vessel outran the attack squads - abort squad assault and return to full swarm pursuit
        transitionToState('Cruising Swarm', 'Vessel outran attack squads - regrouping into full swarm pursuit');
        updatedState.activeNodeId = 'node_v1';
        updatedState.swarmGroups = [];
        updatedState.nodeTimer = 0;
        break;
      }

      const speed = resolveSpeedPx(currentNode.speed, 1.0);
      const bSlots = buildingSlots || [];

      // Pick building slots that are alive (or fallback to any building slot)
      const validSlots = bSlots.filter((b) => b.building && b.health > 0);
      const pool = validSlots.length > 0 ? validSlots : bSlots;

      if (pool.length === 0) {
        advanceTo(currentNode.nextNodeId, 'No valid building targets available on Behemoth');
        break;
      }

      // Auto-partition into squads if swarmGroups is uninitialized or empty
      if (!updatedState.swarmGroups || updatedState.swarmGroups.length === 0) {
        const livingIndices = updatedCreature.swarmEntities
          ? updatedCreature.swarmEntities.map((e, idx) => ({ e, idx })).filter((item) => item.e.hp > 0).map((item) => item.idx)
          : [];
        const groups: NonNullable<BehaviorRuntimeState['swarmGroups']> = [];
        let i = 0;
        let grpNum = 1;
        while (i < livingIndices.length) {
          const chunk = livingIndices.slice(i, i + 4);
          const chosenSlot = pool[(grpNum - 1) % pool.length];
          groups.push({
            id: `pack_${grpNum++}`,
            entityIndices: chunk,
            targetSlotId: chosenSlot?.id || null,
            state: 'approaching',
            timer: 0,
          });
          i += 4;
        }
        updatedState.swarmGroups = groups;
      }

      // Assign or refresh target building per group if destroyed or unassigned
      if (updatedState.swarmGroups) {
        for (let gIdx = 0; gIdx < updatedState.swarmGroups.length; gIdx++) {
          const grp = updatedState.swarmGroups[gIdx];
          const currSlot = bSlots.find((s) => s.id === grp.targetSlotId);
          const isTargetAlive = currSlot && currSlot.building && currSlot.health > 0;
          if ((!grp.targetSlotId || !isTargetAlive) && pool.length > 0) {
            const manned = pool.filter((s) => s.assignedCrew > 0);
            const targetPool = manned.length > 0 ? manned : pool;
            const chosen = targetPool[gIdx % targetPool.length];
            grp.targetSlotId = chosen?.id || pool[0]?.id || null;
          }
        }
      }

      // Move group entities towards the deck position of target building
      let allReached = true;
      if (updatedCreature.isSwarm && updatedCreature.swarmEntities && updatedState.swarmGroups) {
        for (const grp of updatedState.swarmGroups) {
          const slot = bSlots.find((s) => s.id === grp.targetSlotId);
          let targetX = behemothCenter.x;
          let targetY = behemothCenter.y;
          if (slot) {
            const rowOffset = slot.row === 'misc_a' ? -22 : 22;
            const colOffset = (slot.slotIndex - 1.5) * 35;
            targetX = behemothCenter.x + colOffset;
            targetY = behemothCenter.y + rowOffset;
          }

          for (const eIdx of grp.entityIndices) {
            const ent = updatedCreature.swarmEntities[eIdx];
            if (!ent || ent.hp <= 0) continue;
            const d = distance(ent.x, ent.y, targetX, targetY);

            if (d > 35) {
              allReached = false;
              const angle = angleBetween(ent.x, ent.y, targetX, targetY);
              const rad = (angle * Math.PI) / 180;
              const targetVx = Math.cos(rad) * speed;
              const targetVy = Math.sin(rad) * speed;
              const blendFactor = Math.min(1.0, 8.0 * MRS * dt);
              ent.vx = ((ent.vx || 0) + (targetVx - (ent.vx || 0)) * blendFactor);
              ent.vy = ((ent.vy || 0) + (targetVy - (ent.vy || 0)) * blendFactor);
            } else {
              // Arrived near building
              const brakeFactor = Math.exp(-4.0 * MRS * dt);
              ent.vx = (ent.vx || 0) * brakeFactor;
              ent.vy = (ent.vy || 0) * brakeFactor;
            }
            ent.x += (ent.vx || 0) * dt;
            ent.y += (ent.vy || 0) * dt;
          }
        }
      }

      if (allReached || updatedState.nodeTimer >= 3.5) {
        advanceTo(currentNode.nextNodeId, 'Strike groups reached target buildings');
      }
      break;
    }

    case 'group_strike_target': {
      // Attacks building or assigned crew member (60% crew chance) over sustained duration
      const strikeDuration = currentNode.duration || 2.0;
      const crewChance = currentNode.crewAttackChance ?? 0.60;
      const strikeDmg = currentNode.damage || def.strikeDamageRate || 45;
      const bSlots = buildingSlots || [];

      // Valid alive buildings
      const validSlots = bSlots.filter((b) => b.building && b.health > 0);
      const pool = validSlots.length > 0 ? validSlots : bSlots;

      // Auto-partition into squads if swarmGroups is uninitialized or empty
      if (!updatedState.swarmGroups || updatedState.swarmGroups.length === 0) {
        const livingIndices = updatedCreature.swarmEntities
          ? updatedCreature.swarmEntities.map((e, idx) => ({ e, idx })).filter((item) => item.e.hp > 0).map((item) => item.idx)
          : [];
        const groups: NonNullable<BehaviorRuntimeState['swarmGroups']> = [];
        let i = 0;
        let grpNum = 1;
        while (i < livingIndices.length) {
          const chunk = livingIndices.slice(i, i + 4);
          const chosenSlot = pool[(grpNum - 1) % pool.length];
          groups.push({
            id: `pack_${grpNum++}`,
            entityIndices: chunk,
            targetSlotId: chosenSlot?.id || null,
            state: 'approaching',
            timer: 0,
          });
          i += 4;
        }
        updatedState.swarmGroups = groups;
      }

      if (updatedCreature.isSwarm && updatedCreature.swarmEntities && updatedState.swarmGroups) {
        // Strike tick interval (every ~0.8s)
        const isStrikeTick = updatedState.nodeTimer % 0.8 < dt || updatedState.nodeTimer < dt;

        for (let gIdx = 0; gIdx < updatedState.swarmGroups.length; gIdx++) {
          const grp = updatedState.swarmGroups[gIdx];
          let slot = bSlots.find((s) => s.id === grp.targetSlotId);

          // If target building died mid-assault, retarget to another active building
          if ((!slot || !slot.building || slot.health <= 0) && pool.length > 0) {
            const manned = pool.filter((s) => s.assignedCrew > 0);
            const targetPool = manned.length > 0 ? manned : pool;
            const chosen = targetPool[gIdx % targetPool.length];
            grp.targetSlotId = chosen?.id || pool[0]?.id || null;
            slot = chosen || pool[0];
          }

          const hasCrew = slot && slot.assignedCrew > 0;

          let targetX = behemothCenter.x;
          let targetY = behemothCenter.y;
          if (slot) {
            const hRad = ((behemothCenter.heading || 0) * Math.PI) / 180;
            const rowOffset = slot.row === 'misc_a' ? -12 : 12;
            const colOffset = -behemothCenter.width / 2 + 46 + slot.slotIndex * 52;
            targetX = behemothCenter.x + colOffset * Math.cos(hRad) - rowOffset * Math.sin(hRad);
            targetY = behemothCenter.y + colOffset * Math.sin(hRad) + rowOffset * Math.cos(hRad);
          }

          for (const eIdx of grp.entityIndices) {
            const ent = updatedCreature.swarmEntities[eIdx];
            if (!ent || ent.hp <= 0) continue;

            // Frenzied swirling hover motion firmly tethered to moving & turning deck building
            const swirlAngle = (updatedState.nodeTimer * 6.0 + eIdx) % (Math.PI * 2);
            const swirlRadius = 14;
            const desiredX = targetX + Math.cos(swirlAngle) * swirlRadius;
            const desiredY = targetY + Math.sin(swirlAngle) * swirlRadius;
            ent.x += (desiredX - ent.x) * Math.min(1.0, dt * 15.0 * MRS);
            ent.y += (desiredY - ent.y) * Math.min(1.0, dt * 15.0 * MRS);
            ent.vx = (desiredX - ent.x) / dt;
            ent.vy = (desiredY - ent.y) / dt;

            if (isStrikeTick) {
              const targetCrew = hasCrew && random() < crewChance;
              events.push({
                type: 'GROUP_STRIKE',
                target: targetCrew ? 'crew' : 'buildings',
                targetSlotId: grp.targetSlotId || undefined,
                isCrewStrike: targetCrew,
                damage: strikeDmg / Math.max(1, grp.entityIndices.length), // no rounding: small per-unit damage must still count
                stunChance: def.strikeStunChance || 0.1,
                stunDuration: def.strikeStunDuration || 1.5,
                ramMass: 0.5,
                groupStrikeLog: targetCrew
                  ? `Veilfangs swarm entity struck assigned crewmember in ${slot?.building?.name || 'Building'}!`
                  : `Veilfangs swarm entity assaulted ${slot?.building?.name || 'Building'} structure!`,
              });
              updatedState.dealtDamageCounter += strikeDmg;
            }
          }
        }
      }

      if (updatedState.nodeTimer >= strikeDuration) {
        advanceTo(currentNode.nextNodeId, `Group strike cycle complete (${Math.round(crewChance * 100)}% crew bias)`);
      }
      break;
    }

    case 'return_to_swarm': {
      // Groups disengage from deck and fly smoothly outward back to cruising orbit
      const returnSpeed = resolveSpeedPx(currentNode.speed, 1.05);
      let allRejoined = true;

      // Cruising staging waypoint outside the ship (distance 300px from vessel center)
      const orbitAng = ((updatedState.orbitAngle ?? 0) * Math.PI) / 180;
      const stagingX = behemothCenter.x + Math.cos(orbitAng) * 300;
      const stagingY = behemothCenter.y + Math.sin(orbitAng) * 300;

      if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
        const total = updatedCreature.swarmEntities.length;
        // Loose disc around the staging waypoint, sized by crowd dispersion (no tight ball)
        const dispersionM = def.crowdDispersion ?? updatedCreature.crowdDispersion ?? CROWD_DISPERSION_DEFAULT_M;
        const discRadius = nodeDistPx(currentNode.ringRadius, Math.max(70, dispersionM * 0.75));
        for (let i = 0; i < total; i++) {
          const ent = updatedCreature.swarmEntities[i];
          if (ent.hp <= 0) continue;

          // Sunflower spread: even density across the disc
          const offsetAngle = i * 2.39996;
          const offsetR = discRadius * Math.sqrt((i + 0.5) / Math.max(1, total));
          const targetX = stagingX + Math.cos(offsetAngle) * offsetR;
          const targetY = stagingY + Math.sin(offsetAngle) * offsetR;

          const d = distance(ent.x, ent.y, targetX, targetY);
          if (d > 50) {
            allRejoined = false;
            const angle = angleBetween(ent.x, ent.y, targetX, targetY);
            const rad = (angle * Math.PI) / 180;
            const targetVx = Math.cos(rad) * returnSpeed;
            const targetVy = Math.sin(rad) * returnSpeed;
            const blendFactor = Math.min(1.0, 8.0 * MRS * dt);
            ent.vx = ((ent.vx || 0) + (targetVx - (ent.vx || 0)) * blendFactor);
            ent.vy = ((ent.vy || 0) + (targetVy - (ent.vy || 0)) * blendFactor);
          } else {
            const brakeFactor = Math.exp(-3.0 * MRS * dt);
            ent.vx = (ent.vx || 0) * brakeFactor;
            ent.vy = (ent.vy || 0) * brakeFactor;
          }
          ent.x += (ent.vx || 0) * dt;
          ent.y += (ent.vy || 0) * dt;
        }
      }

      if (allRejoined || updatedState.nodeTimer >= 3.0) {
        if (updatedState.swarmGroups) {
          updatedState.swarmGroups = [];
        }
        advanceTo(currentNode.nextNodeId, 'Disengaged from deck and returned to main flock');
      }
      break;
    }

    case 'flock_dissipate_regroup': {
      // Reactive Swarm Scatter & Regroup:
      // When entered, flock members immediately dissipate away from weapon impact (or current centroid)
      // at high speed, then form separate squads to assault Behemoth buildings/crew,
      // and finally regroup at an orbital sector 120°-180° away.
      const scatterSpeed = resolveSpeedPx(currentNode.scatterSpeed, 1.1);
      const cruiseSpeed = resolveSpeedPx(currentNode.speed, 1.0);
      const dissipateDuration = currentNode.dissipateDuration ?? 0.8;
      const formSquadsBeforeRegroup = currentNode.formSquadsBeforeRegroup !== false;
      const squadAssaultDuration = currentNode.squadAssaultDuration ?? 2.2;
      const regroupDuration = currentNode.regroupDuration ?? 2.2;
      const angleOffset = currentNode.regroupAngleOffset ?? 150;
      const postAttackScatter = currentNode.postAttackScatter ?? 1.0; // s bursting away from the ship after a squad assault
      const regroupDispersionM = def.crowdDispersion ?? updatedCreature.crowdDispersion ?? CROWD_DISPERSION_DEFAULT_M;
      const regroupDiscPx = nodeDistPx(currentNode.ringRadius, Math.max(70, regroupDispersionM * 0.75));
      const crewChance = currentNode.crewAttackChance ?? 0.60;
      const strikeDmg = currentNode.damage || def.strikeDamageRate || 45;
      const bSlots = buildingSlots || [];

      // If just entered or in idle phase, immediately initialize dissipation!
      if (!updatedState.scatterPhase || updatedState.scatterPhase === 'idle') {
        updatedState.scatterPhase = 'dissipating';
        updatedState.scatterTimer = 0;
        updatedState.lastScatterTime = simTime;
        // Epicenter is recent hit point, or fallback to creature centroid
        const epiX = updatedState.lastHitPoint?.x ?? updatedCreature.x;
        const epiY = updatedState.lastHitPoint?.y ?? updatedCreature.y;
        updatedState.scatterEpicenter = { x: epiX, y: epiY };

        // Clear any old squad allocations so all entities participate
        updatedState.swarmGroups = [];

        if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
          for (let i = 0; i < updatedCreature.swarmEntities.length; i++) {
            const ent = updatedCreature.swarmEntities[i];
            if (ent.hp <= 0) continue;
            // Wider chaotic dispersal angles (+/- 65 deg with randomized evasion tangents)
            const baseAngle = angleBetween(epiX, epiY, ent.x, ent.y);
            const jitter = (random() - 0.5) * 130;
            const rad = ((baseAngle + jitter) * Math.PI) / 180;
            const speedVar = 0.65 + random() * 0.60;
            ent.vx = Math.cos(rad) * scatterSpeed * speedVar;
            ent.vy = Math.sin(rad) * scatterSpeed * speedVar;
          }
        }
        updatedState.executionLog.push('[SCATTER] Flock member struck! Cruising swarmers dissipating in chaotic spread!');
      }

      if (updatedState.scatterPhase === 'dissipating') {
        updatedState.scatterTimer = (updatedState.scatterTimer || 0) + dt;

        if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
          for (let i = 0; i < updatedCreature.swarmEntities.length; i++) {
            const ent = updatedCreature.swarmEntities[i];
            if (ent.hp <= 0) continue;

            // Chaotic aerodynamic flutter and lateral jinking per frame
            const flutter = Math.sin(simTime * 14 + i * 2.1) * 75 + Math.cos(simTime * 8 + i * 1.7) * 40;
            const currentSpeed = Math.hypot(ent.vx || 0, ent.vy || 0) || scatterSpeed;
            const currentAngle = Math.atan2(ent.vy || 0, ent.vx || 0);
            const perpAngle = currentAngle + Math.PI / 2;

            // Lateral flutter steering
            ent.vx = (ent.vx || 0) + Math.cos(perpAngle) * flutter * dt;
            ent.vy = (ent.vy || 0) + Math.sin(perpAngle) * flutter * dt;

            // Soft orbit envelope tethering (keeps scattering bats close: 210px - 330px from Behemoth)
            const distToBeh = distance(ent.x, ent.y, behemothCenter.x, behemothCenter.y);
            if (distToBeh > 330) {
              const toCenterAng = angleBetween(ent.x, ent.y, behemothCenter.x, behemothCenter.y);
              const toCenterRad = (toCenterAng * Math.PI) / 180;
              ent.vx += Math.cos(toCenterRad) * 180 * MRS * MRS * dt;
              ent.vy += Math.sin(toCenterRad) * 180 * MRS * MRS * dt;
            } else if (distToBeh < 210) {
              const fromCenterAng = angleBetween(behemothCenter.x, behemothCenter.y, ent.x, ent.y);
              const fromCenterRad = (fromCenterAng * Math.PI) / 180;
              ent.vx += Math.cos(fromCenterRad) * 160 * MRS * MRS * dt;
              ent.vy += Math.sin(fromCenterRad) * 160 * MRS * MRS * dt;
            }

            // Tether distance from scatter epicenter so they don't blow away endlessly
            if (updatedState.scatterEpicenter) {
              const dispersionScale = (def.crowdDispersion ?? updatedCreature.crowdDispersion ?? CROWD_DISPERSION_DEFAULT_M) / CROWD_DISPERSION_DEFAULT_M;
              const maxScatterDist = nodeDistPx(currentNode.spreadRadius, 250) * dispersionScale;
              const distFromEpicenter = distance(ent.x, ent.y, updatedState.scatterEpicenter.x, updatedState.scatterEpicenter.y);
              if (distFromEpicenter > maxScatterDist) {
                const toEpiAng = angleBetween(ent.x, ent.y, updatedState.scatterEpicenter.x, updatedState.scatterEpicenter.y);
                const toEpiRad = (toEpiAng * Math.PI) / 180;
                ent.vx += Math.cos(toEpiRad) * 120 * MRS * MRS * dt;
                ent.vy += Math.sin(toEpiRad) * 120 * MRS * MRS * dt;
              }
            }

            // Normalize velocity to maintain organic speed
            const newSpeed = Math.hypot(ent.vx, ent.vy) || 1;
            const boundedSpeed = Math.max(100 * LEGACY_PX_SPEED_RESCALE, Math.min(scatterSpeed * 1.25, currentSpeed));
            ent.vx = (ent.vx / newSpeed) * boundedSpeed;
            ent.vy = (ent.vy / newSpeed) * boundedSpeed;

            ent.x += ent.vx * dt;
            ent.y += ent.vy * dt;
          }
        }

        if (updatedState.scatterTimer >= dissipateDuration) {
          if (formSquadsBeforeRegroup) {
            // Partition all living entities into separate strike squads before regrouping
            updatedState.scatterPhase = 'squad_assault';
            updatedState.scatterTimer = 0;

            const livingIndices: number[] = [];
            if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
              for (let idx = 0; idx < updatedCreature.swarmEntities.length; idx++) {
                if (updatedCreature.swarmEntities[idx].hp > 0) {
                  livingIndices.push(idx);
                }
              }
            }

            // Shuffle living indices for randomized squad compositions
            for (let s = livingIndices.length - 1; s > 0; s--) {
              const r = Math.floor(random() * (s + 1));
              [livingIndices[s], livingIndices[r]] = [livingIndices[r], livingIndices[s]];
            }

            const minSize = Math.max(1, currentNode.groupMinSize ?? 3);
            const maxSize = Math.max(minSize, currentNode.groupMaxSize ?? 5);
            const groups: NonNullable<BehaviorRuntimeState['swarmGroups']> = [];
            const validSlots = bSlots.filter((b) => b.building && b.health > 0);
            const targetPool = validSlots.length > 0 ? validSlots : bSlots;

            let i = 0;
            let grpNum = 1;
            while (i < livingIndices.length) {
              const remaining = livingIndices.length - i;
              const range = Math.max(1, maxSize - minSize + 1);
              const randSize = Math.floor(random() * range) + minSize;
              const targetGrpSize = Math.max(1, Math.min(remaining, randSize));
              const chunk = livingIndices.slice(i, i + targetGrpSize);

              // Assign building target slot
              const assignedSlot = targetPool.length > 0 ? targetPool[(grpNum - 1) % targetPool.length] : null;

              groups.push({
                id: `scatter_squad_${grpNum++}`,
                entityIndices: chunk,
                targetSlotId: assignedSlot?.id || null,
                state: 'approaching',
                timer: 0,
              });
              i += targetGrpSize;
            }

            // Fallback: if no groups could be created (e.g. 0 living), advance directly to regrouping
            if (groups.length === 0 && livingIndices.length > 0) {
              groups.push({
                id: 'scatter_squad_1',
                entityIndices: livingIndices,
                targetSlotId: targetPool[0]?.id || null,
                state: 'approaching',
                timer: 0,
              });
            }

            updatedState.swarmGroups = groups;
            updatedState.executionLog.push(`[SQUAD ASSAULT] Scattered bats formed ${groups.length} squads targeting Behemoth structures!`);
          } else {
            // Transition directly to regrouping
            updatedState.scatterPhase = 'regrouping';
            updatedState.scatterTimer = 0;

            const currentAngle = angleBetween(behemothCenter.x, behemothCenter.y, updatedCreature.x, updatedCreature.y);
            const newOrbitAngle = (currentAngle + angleOffset) % 360;
            updatedState.orbitAngle = newOrbitAngle;
            const rad = (newOrbitAngle * Math.PI) / 180;
            updatedState.regroupWaypoint = {
              x: behemothCenter.x + Math.cos(rad) * 300,
              y: behemothCenter.y + Math.sin(rad) * 300,
            };
            updatedState.executionLog.push(`[REGROUP] Flock regrouping at opposite orbital sector (${Math.round(newOrbitAngle)}°)!`);
          }
        }
      } else if (updatedState.scatterPhase === 'squad_assault') {
        updatedState.scatterTimer = (updatedState.scatterTimer || 0) + dt;
        const validSlots = bSlots.filter((b) => b.building && b.health > 0);
        const pool = validSlots.length > 0 ? validSlots : bSlots;
        const isStrikeTick = (updatedState.scatterTimer % 0.8 < dt) || (updatedState.scatterTimer < dt);

        // Keep track of which entities are actively moved by a group
        const movedIndices = new Set<number>();

        if (updatedCreature.isSwarm && updatedCreature.swarmEntities && updatedState.swarmGroups && updatedState.swarmGroups.length > 0) {
          for (let gIdx = 0; gIdx < updatedState.swarmGroups.length; gIdx++) {
            const grp = updatedState.swarmGroups[gIdx];
            let slot = bSlots.find((s) => s.id === grp.targetSlotId);

            // If target building destroyed, retarget to another building
            if ((!slot || !slot.building || slot.health <= 0) && pool.length > 0) {
              const manned = pool.filter((s) => s.assignedCrew > 0);
              const candidatePool = manned.length > 0 ? manned : pool;
              const chosen = candidatePool[gIdx % candidatePool.length];
              grp.targetSlotId = chosen?.id || pool[0]?.id || null;
              slot = chosen || pool[0];
            }

            const hasCrew = slot && slot.assignedCrew > 0;
            let targetX = behemothCenter.x;
            let targetY = behemothCenter.y;
            if (slot) {
              const hRad = ((behemothCenter.heading || 0) * Math.PI) / 180;
              const rowOffset = slot.row === 'misc_a' ? -12 : 12;
              const colOffset = -behemothCenter.width / 2 + 46 + slot.slotIndex * 52;
              targetX = behemothCenter.x + colOffset * Math.cos(hRad) - rowOffset * Math.sin(hRad);
              targetY = behemothCenter.y + colOffset * Math.sin(hRad) + rowOffset * Math.cos(hRad);
            }

            for (const eIdx of grp.entityIndices) {
              movedIndices.add(eIdx);
              const ent = updatedCreature.swarmEntities[eIdx];
              if (!ent || ent.hp <= 0) continue;

              const dToTarget = distance(ent.x, ent.y, targetX, targetY);
              if (dToTarget > 35) {
                // Fly smoothly towards target building at cruising pace
                const angle = angleBetween(ent.x, ent.y, targetX, targetY);
                const rad = (angle * Math.PI) / 180;
                const targetVx = Math.cos(rad) * (cruiseSpeed * 1.05);
                const targetVy = Math.sin(rad) * (cruiseSpeed * 1.05);
                ent.vx = (ent.vx || 0) + (targetVx - (ent.vx || 0)) * Math.min(1.0, dt * 6.0 * MRS);
                ent.vy = (ent.vy || 0) + (targetVy - (ent.vy || 0)) * Math.min(1.0, dt * 6.0 * MRS);
                ent.x += (ent.vx || 0) * dt;
                ent.y += (ent.vy || 0) * dt;
              } else {
                // Swirling strike attack firmly tethered to moving & turning deck building
                const swirlAngle = (updatedState.scatterTimer * 6.0 + eIdx) % (Math.PI * 2);
                const swirlRadius = 14;
                const desiredX = targetX + Math.cos(swirlAngle) * swirlRadius;
                const desiredY = targetY + Math.sin(swirlAngle) * swirlRadius;
                ent.x += (desiredX - ent.x) * Math.min(1.0, dt * 15.0 * MRS);
                ent.y += (desiredY - ent.y) * Math.min(1.0, dt * 15.0 * MRS);
                ent.vx = (desiredX - ent.x) / dt;
                ent.vy = (desiredY - ent.y) / dt;
              }

              if (dToTarget <= 70 && isStrikeTick) {
                const targetCrew = hasCrew && random() < crewChance;
                events.push({
                  type: 'GROUP_STRIKE',
                  target: targetCrew ? 'crew' : (slot ? 'buildings' : 'hull'),
                  targetSlotId: grp.targetSlotId || undefined,
                  isCrewStrike: targetCrew,
                  damage: strikeDmg / Math.max(1, grp.entityIndices.length), // no rounding: small per-unit damage must still count
                  stunChance: def.strikeStunChance || 0.1,
                  stunDuration: def.strikeStunDuration || 1.5,
                  ramMass: 0.5,
                  groupStrikeLog: targetCrew
                    ? `Veilfangs assault squad struck assigned crewmember in ${slot?.building?.name || 'Building'}!`
                    : slot
                      ? `Veilfangs assault squad assaulted ${slot?.building?.name || 'Building'} structure!`
                      : `Veilfangs assault squad struck Behemoth deck!`,
                });
                updatedState.dealtDamageCounter += strikeDmg;
              }
            }
          }
        }

        // Safe fallback for any living entity not assigned to a group: fly toward Behemoth center
        if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
          for (let i = 0; i < updatedCreature.swarmEntities.length; i++) {
            if (movedIndices.has(i)) continue;
            const ent = updatedCreature.swarmEntities[i];
            if (ent.hp <= 0) continue;
            const toCenter = angleBetween(ent.x, ent.y, behemothCenter.x, behemothCenter.y);
            const rad = (toCenter * Math.PI) / 180;
            ent.vx = Math.cos(rad) * cruiseSpeed;
            ent.vy = Math.sin(rad) * cruiseSpeed;
            ent.x += ent.vx * dt;
            ent.y += ent.vy * dt;
          }
        }

        // Once squad assault duration finishes (or if no squads existed), scatter off the deck, then regroup
        if (updatedState.scatterTimer >= squadAssaultDuration || !updatedState.swarmGroups || updatedState.swarmGroups.length === 0) {
          const hadSquads = !!updatedState.swarmGroups && updatedState.swarmGroups.length > 0;
          updatedState.scatterPhase = hadSquads && postAttackScatter > 0 ? 'post_scatter' : 'regrouping';
          updatedState.scatterTimer = 0;
          updatedState.swarmGroups = [];
          if (updatedCreature.swarmEntities) {
            // Each bat bursts straight away from the ship (with jitter) before the swarm reforms
            updatedState.scatterAngles = updatedCreature.swarmEntities.map((ent) =>
              Math.atan2(ent.y - behemothCenter.y, ent.x - behemothCenter.x) + (random() - 0.5) * 1.0
            );
          }

          // Pick opposite orbital sector (120°-180° offset from current angle)
          const currentAngle = angleBetween(behemothCenter.x, behemothCenter.y, updatedCreature.x, updatedCreature.y);
          const newOrbitAngle = (currentAngle + angleOffset) % 360;
          updatedState.orbitAngle = newOrbitAngle;
          const rad = (newOrbitAngle * Math.PI) / 180;
          updatedState.regroupWaypoint = {
            x: behemothCenter.x + Math.cos(rad) * 300,
            y: behemothCenter.y + Math.sin(rad) * 300,
          };
          updatedState.executionLog.push(`[REGROUP] Assault squads disengaging from deck and regrouping at opposite sector (${Math.round(newOrbitAngle)}°)!`);
        }
      } else if (updatedState.scatterPhase === 'post_scatter') {
        // Scatter off the deck after the assault so the squads don't funnel straight into one ball
        updatedState.scatterTimer = (updatedState.scatterTimer || 0) + dt;
        if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
          for (let i = 0; i < updatedCreature.swarmEntities.length; i++) {
            const ent = updatedCreature.swarmEntities[i];
            if (ent.hp <= 0) continue;
            const dir = ((updatedState.scatterAngles && updatedState.scatterAngles[i]) || 0) + Math.sin(simTime * 10 + i * 2.1) * 0.35;
            const speed = scatterSpeed * (0.8 + ((i * 37) % 40) / 100);
            ent.vx = (ent.vx || 0) + (Math.cos(dir) * speed - (ent.vx || 0)) * Math.min(1.0, dt * 6 * MRS);
            ent.vy = (ent.vy || 0) + (Math.sin(dir) * speed - (ent.vy || 0)) * Math.min(1.0, dt * 6 * MRS);
            ent.x += ent.vx * dt;
            ent.y += ent.vy * dt;
          }
        }
        if (updatedState.scatterTimer >= postAttackScatter) {
          updatedState.scatterPhase = 'regrouping';
          updatedState.scatterTimer = 0;
        }
      } else if (updatedState.scatterPhase === 'regrouping') {
        updatedState.scatterTimer = (updatedState.scatterTimer || 0) + dt;
        const waypoint = updatedState.regroupWaypoint || {
          x: behemothCenter.x + 300,
          y: behemothCenter.y,
        };

        let allRegrouped = true;
        if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
          const total = updatedCreature.swarmEntities.length;
          for (let i = 0; i < total; i++) {
            const ent = updatedCreature.swarmEntities[i];
            if (ent.hp <= 0) continue;

            const d = distance(ent.x, ent.y, waypoint.x, waypoint.y);
            if (d > regroupDiscPx + 25) {
              allRegrouped = false;
            }

            // Loose disc sized by crowd dispersion (sunflower spread) instead of a tight 30 px ring
            const offsetAng = i * 2.39996;
            const offsetR = regroupDiscPx * Math.sqrt((i + 0.5) / Math.max(1, total));
            const targetX = waypoint.x + Math.cos(offsetAng) * offsetR;
            const targetY = waypoint.y + Math.sin(offsetAng) * offsetR;

            // Chaotic swirling convergence instead of rigid lines
            const convergeFlutter = Math.sin(simTime * 8 + i * 1.6) * 30;
            const toAngle = angleBetween(ent.x, ent.y, targetX, targetY) + convergeFlutter;
            const rad = (toAngle * Math.PI) / 180;
            const targetVx = Math.cos(rad) * cruiseSpeed;
            const targetVy = Math.sin(rad) * cruiseSpeed;

            ent.vx = (ent.vx || 0) + (targetVx - (ent.vx || 0)) * Math.min(1.0, dt * 4.5 * MRS);
            ent.vy = (ent.vy || 0) + (targetVy - (ent.vy || 0)) * Math.min(1.0, dt * 4.5 * MRS);
            ent.x += ent.vx * dt;
            ent.y += ent.vy * dt;
          }
        }

        if (allRegrouped || updatedState.scatterTimer >= regroupDuration) {
          updatedState.scatterPhase = 'idle';
          updatedState.scatterEpicenter = null;
          updatedState.regroupWaypoint = null;
          updatedState.swarmGroups = [];
          advanceTo(currentNode.nextNodeId, `Dissipated away from weapon strike, executed squad building assault, and successfully regrouped at ${Math.round(updatedState.orbitAngle ?? 0)}°`);
        }
      }
      break;
    }

    case 'barrel_roll': {
      // Rapid evasive maneuver: 60-90° vector deviation away from Behemoth with controlled burst speed
      const mult = currentNode.speedMultiplier ?? 1.2;
      const baseRollSpeed = resolveSpeedPx(currentNode.speed, mult);
      const rollSpeed = currentNode.speedMultiplier ? baseRollSpeed * (currentNode.speed ? (currentNode.speedMultiplier / 1.0) : 1.0) : baseRollSpeed;
      const rollDuration = currentNode.duration ?? 1.0;

      // Calculate tangential/away vector (perpendicular to Behemoth with outward bias)
      const evadeAngle = (angleToBehemoth + 90 + Math.sin(simTime * 8) * 20) % 360;
      steerAquaticCreature(updatedCreature, def, evadeAngle, rollSpeed, dt, behemothCenter, updatedState);

      if (updatedState.nodeTimer >= rollDuration) {
        // Damp burst momentum upon dodge completion so Leviarch stays in active engagement range
        updatedCreature.vx *= 0.5;
        updatedCreature.vy *= 0.5;
        advanceTo(currentNode.nextNodeId, `Completed ${rollDuration}s evasive barrel roll`);
      }
      break;
    }

    // -------------------------------------------------------------
    // CONDITION NODES (YELLOW)
    // -------------------------------------------------------------
    case 'until_dealt_damage': {
      const threshold = currentNode.targetDamage || 300;
      if (updatedState.dealtDamageCounter >= threshold) {
        updatedState.dealtDamageCounter = 0;
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Dealt ${threshold} threshold reached`);
      } else if (currentNode.falseNodeId && updatedState.nodeTimer > 10.0) {
        advanceTo(currentNode.falseNodeId, 'Damage timeout');
      }
      break;
    }

    case 'until_received_damage': {
      const threshold = currentNode.targetDamage || 150;
      if (updatedState.receivedDamageCounter >= threshold) {
        updatedState.receivedDamageCounter = 0;
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Took ${threshold} damage counter`);
      } else if (currentNode.falseNodeId && updatedState.nodeTimer > 8.0) {
        advanceTo(currentNode.falseNodeId, 'Received damage check passed');
      }
      break;
    }

    case 'until_aggression': {
      const targetAggro = currentNode.targetAggression || (def.pursueThreshold ?? CREATURE_AGGRESSION_THRESHOLDS.pursue);
      const op = currentNode.aggressionOp || '>=';
      let satisfied = false;
      if (op === '>=') satisfied = updatedCreature.aggression >= targetAggro;
      else if (op === '<=') satisfied = updatedCreature.aggression <= targetAggro;
      else if (op === '>') satisfied = updatedCreature.aggression > targetAggro;
      else if (op === '<') satisfied = updatedCreature.aggression < targetAggro;
      else satisfied = Math.abs(updatedCreature.aggression - targetAggro) < 5;

      if (satisfied) {
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Aggression ${op} ${targetAggro}`);
      } else if (currentNode.falseNodeId) {
        advanceTo(currentNode.falseNodeId, 'Aggression check false');
      }
      break;
    }

    case 'for_seconds': {
      const duration = currentNode.duration || 3.0;
      if (updatedState.nodeTimer >= duration) {
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Timer elapsed: ${duration}s`);
      }
      break;
    }

    case 'once': {
      const flagKey = currentNode.id;
      if (!updatedState.onceFlags[flagKey]) {
        updatedState.onceFlags[flagKey] = true;
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, 'Executed once flag');
      } else if (currentNode.falseNodeId) {
        advanceTo(currentNode.falseNodeId, 'Already executed once');
      }
      break;
    }

    case 'health_threshold': {
      const targetHpPercent = currentNode.healthPercent || 50;
      const op = currentNode.healthOp || '<=';
      const currentHpPercent = (updatedCreature.hp / updatedCreature.maxHp) * 100;
      let satisfied = false;
      if (op === '<=') satisfied = currentHpPercent <= targetHpPercent;
      else if (op === '>=') satisfied = currentHpPercent >= targetHpPercent;
      else if (op === '<') satisfied = currentHpPercent < targetHpPercent;

      if (satisfied) {
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `HP ${op} ${targetHpPercent}%`);
      } else if (currentNode.falseNodeId) {
        advanceTo(currentNode.falseNodeId, `HP above ${targetHpPercent}%`);
      }
      break;
    }

    case 'distance_check': {
      const targetDist = nodeDistPx(currentNode.distanceThreshold, 480.8);
      const op = currentNode.distanceOp || '<=';
      const measured = currentNode.distanceMode === 'hull'
        ? Math.max(0, hullGapPx(updatedCreature.x, updatedCreature.y, updatedCreature.radius, behemothCenter))
        : distToBehemoth;
      let satisfied = false;
      if (op === '<=') satisfied = measured <= targetDist;
      else if (op === '>=') satisfied = measured >= targetDist;
      else if (op === '<') satisfied = measured < targetDist;
      else if (op === '>') satisfied = measured > targetDist;

      if (satisfied) {
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Distance ${op} ${targetDist}px`);
      } else if (currentNode.falseNodeId) {
        advanceTo(currentNode.falseNodeId, `Distance check false`);
      }
      break;
    }

    case 'swarm_size': {
      const aliveCount = updatedCreature.swarmEntities
        ? updatedCreature.swarmEntities.filter((e) => e.hp > 0).length
        : updatedCreature.quantity;
      const targetSize = currentNode.targetSwarmSize || 5;
      const op = currentNode.swarmSizeOp || '<=';
      let satisfied = false;
      if (op === '<=') satisfied = aliveCount <= targetSize;
      else if (op === '>=') satisfied = aliveCount >= targetSize;

      if (satisfied) {
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Swarm size ${op} ${targetSize}`);
      } else if (currentNode.falseNodeId) {
        advanceTo(currentNode.falseNodeId, 'Swarm size check false');
      }
      break;
    }

    case 'formation_integrity': {
      const targetIntegrity = currentNode.targetFormationIntegrity || 80;
      const op = currentNode.formationIntegrityOp || '>=';
      let satisfied = false;
      if (op === '>=') satisfied = updatedState.formationIntegrity >= targetIntegrity;
      else if (op === '<=') satisfied = updatedState.formationIntegrity <= targetIntegrity;

      if (satisfied) {
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Integrity ${op} ${targetIntegrity}%`);
      } else if (currentNode.falseNodeId) {
        advanceTo(currentNode.falseNodeId, 'Integrity check false');
      }
      break;
    }

    // -------------------------------------------------------------
    // FLOW CONTROL NODES (GREEN)
    // -------------------------------------------------------------
    case 'repeat': {
      const maxCount = currentNode.repeatCount || 3;
      const isInfinite = currentNode.isInfiniteRepeat || maxCount < 0;
      const counterKey = currentNode.id;
      const currentCount = (updatedState.repeatCounters[counterKey] || 0) + 1;
      updatedState.repeatCounters[counterKey] = currentCount;

      if (isInfinite || currentCount <= maxCount) {
        advanceTo(currentNode.trueNodeId || currentNode.nextNodeId, `Loop iteration ${currentCount}`);
      } else {
        updatedState.repeatCounters[counterKey] = 0;
        advanceTo(currentNode.falseNodeId, 'Loop finished');
      }
      break;
    }

    case 'branch_switch': {
      // Conditional routing based on random probability chance or Aggression
      if (currentNode.chance !== undefined) {
        const roll = random();
        if (roll <= currentNode.chance) {
          advanceTo(currentNode.trueNodeId, `Probability branch (${Math.round(currentNode.chance * 100)}% roll: ${(roll * 100).toFixed(0)}%)`);
        } else {
          advanceTo(currentNode.falseNodeId, `Alternate branch (fell into ${(100 - Math.round(currentNode.chance * 100))}% window)`);
        }
      } else {
        const branchOnAggro = updatedCreature.aggressionState
          ? updatedCreature.aggressionState === 'pursue'
          : updatedCreature.aggression >= (def.pursueThreshold ?? CREATURE_AGGRESSION_THRESHOLDS.pursue);
        if (branchOnAggro) {
          advanceTo(currentNode.trueNodeId, 'High Aggression branch');
        } else {
          advanceTo(currentNode.falseNodeId, 'Low Aggression branch');
        }
      }
      break;
    }

    case 'state_transition': {
      if (currentNode.targetStateName) {
        transitionToState(currentNode.targetStateName, 'State Transition node');
      } else {
        advanceTo(currentNode.nextNodeId);
      }
      break;
    }

    case 'parallel_execute': {
      // Advances to primary branch and records secondary branches
      advanceTo(currentNode.nextNodeId, 'Parallel execute start');
      break;
    }

    // -------------------------------------------------------------
    // SPECIAL NODES (PURPLE)
    // -------------------------------------------------------------
    case 'swarm_coordination': {
      updatedState.formationIntegrity = currentNode.coherence || 95;
      advanceTo(currentNode.nextNodeId, 'Swarm synchronized');
      break;
    }

    case 'phase_trigger': {
      updatedState.currentPhase = (currentNode.targetPhase || updatedState.currentPhase + 1);
      advanceTo(currentNode.nextNodeId, `Triggered Boss Phase ${updatedState.currentPhase}`);
      break;
    }

    case 'event_listener': {
      advanceTo(currentNode.nextNodeId, 'Event listened');
      break;
    }

    default:
      advanceTo(currentNode.nextNodeId);
      break;
  }

  // Update position based on velocity / swarm centroid
  if (updatedCreature.isSwarm && updatedCreature.swarmEntities) {
    let sumX = 0, sumY = 0, aliveCount = 0;
    for (const ent of updatedCreature.swarmEntities) {
      if (ent.hp > 0) {
        if (isNaN(ent.x)) ent.x = updatedCreature.x || (behemothCenter.x + 300);
        if (isNaN(ent.y)) ent.y = updatedCreature.y || behemothCenter.y;
        sumX += ent.x;
        sumY += ent.y;
        aliveCount++;
      }
    }
    if (aliveCount > 0) {
      updatedCreature.x = sumX / aliveCount;
      updatedCreature.y = sumY / aliveCount;
    }
  } else {
    updatedCreature.x += updatedCreature.vx * dt;
    updatedCreature.y += updatedCreature.vy * dt;
  }

  return { creature: updatedCreature, runtimeState: updatedState, events };
}
