import { DamageType, AttackTarget } from './combat';

export type NodeCategory = 'action' | 'condition' | 'flow' | 'special';

export type ActionNodeType = 
  | 'approach' 
  | 'deal_damage' 
  | 'retreat' 
  | 'run_away' 
  | 'hide' 
  | 'wait_idle' 
  | 'scatter' 
  | 'reform'
  | 'boids_flock'
  | 'split_swarm_groups'
  | 'group_approach_building'
  | 'group_strike_target'
  | 'return_to_swarm'
  | 'charge_orbit'
  | 'short_circuit_drain'
  | 'flock_dissipate_regroup'
  | 'barrel_roll';

export type ConditionNodeType =
  | 'until_dealt_damage'
  | 'until_received_damage'
  | 'until_aggression'
  | 'for_seconds'
  | 'once'
  | 'health_threshold'
  | 'distance_check'
  | 'swarm_size'
  | 'formation_integrity';

export type FlowNodeType =
  | 'repeat'
  | 'branch_switch'
  | 'state_transition'
  | 'parallel_execute';

export type SpecialNodeType =
  | 'swarm_coordination'
  | 'phase_trigger'
  | 'event_listener';

export type BehaviorNodeType = ActionNodeType | ConditionNodeType | FlowNodeType | SpecialNodeType;

export type FormationType = 'grid' | 'circle' | 'wedge' | 'line';
export type ReformCenterPoint = 'leader' | 'target' | 'anchor';
export type ComparisonOp = '<=' | '>=' | '==' | '<' | '>';

export interface BehaviorNode {
  id: string;
  type: BehaviorNodeType;
  category: NodeCategory;
  name: string;
  x: number;
  y: number;
  stateId: string; // Belongs to a named state
  isCollapsed?: boolean;
  
  // Action Params
  speed?: number;             // Knots (Approach, Retreat, Run Away, Scatter, Reform, Barrel Roll)
  isFlying?: boolean;         // true = aerial layer (over deck), false = aquatic/water layer
  underwater?: boolean;       // true = submerged under water / beneath hull
  chance?: number;            // 0-1 (e.g. 0.70 for 70% true branch on branch_switch)
  minDistance?: number;       // m (Approach, Retreat)
  damage?: number;            // HP (Deal Damage)
  spikeCount?: number;        // Spike volley override (Deal Damage on deck-shooting creatures); falls back to creature spikeCount
  spikeDamage?: number;       // Damage per spike override; falls back to creature spikeDamage
  damageType?: DamageType;    // (Deal Damage)
  damageTarget?: AttackTarget; // buildings / hull / crew (Deal Damage); falls back to creature default
  cooldown?: number;          // sec (Deal Damage)
  speedMultiplier?: number;   // Multiplier applied to speed (e.g. 2.0 = 2x speed)
  duration?: number;          // sec (Hide, Wait/Idle, For Seconds, Barrel Roll)
  decayRate?: number;         // aerodynamic drag decay rate for wait_idle / apex glide
  minGlideSpeed?: number;     // kts minimum glide speed maintained during aerial apex hover
  acceleration?: number;      // px/s^2 custom steering acceleration rate
  runUp?: boolean;            // Approach: take-off run - only completes once near full node speed (e.g. Leviarch before a breach)
  distanceMode?: 'center' | 'hull'; // Distance Check / Retreat: measure to the ship centre (default) or edge-to-edge to the hull
  spreadRadius?: number;      // m (Scatter)
  scatterFrom?: 'random' | 'behemoth'; // Scatter direction: random, or straight away from the ship (after a deck strike)
  postAttackScatter?: number; // s (Panic Scatter & Regroup): burst away from the ship after the squad assault, before regrouping (default 1.0)
  ringRadius?: number;        // m (Return to Swarm): radius of the loose disc the swarm reforms in (default 0.75 x crowd dispersion)
  randomDirections?: boolean; // (Scatter)
  scatterSpeed?: number;      // knots (Scatter)
  maxDistance?: number;       // m (Scatter)
  formationType?: FormationType; // (Reform, Swarm Coordination)
  reformSpeed?: number;       // knots (Reform)
  spacing?: number;           // m (Reform, Swarm Coordination)
  centerPoint?: ReformCenterPoint; // (Reform)

  // Swarm Groups & Boids Params
  groupMinSize?: number;      // Entities per group (default: 3)
  groupMaxSize?: number;      // Entities per group (default: 5)
  crewAttackChance?: number;  // 0-1 (e.g. 0.60 for 60% crew bias)
  flockSeparationDist?: number; // m
  targetBuildingSlotId?: string;

  // Reactive Scatter & Regroup Params
  dissipateDuration?: number; // sec (default: 0.8)
  formSquadsBeforeRegroup?: boolean; // Form squads to assault buildings before regrouping (default: true)
  squadAssaultDuration?: number; // sec (default: 2.2)
  regroupDuration?: number;   // sec (default: 2.2)
  reactionCooldown?: number;  // sec (default: 2.0)
  regroupAngleOffset?: number; // deg (default: 150)
  onHitNodeId?: string | null; // optional node branch when struck by weapon fire

  // Aetherfin Orbit & Drain Params
  orbitDirection?: 'counter_clockwise' | 'clockwise' | 'random';
  orbitPattern?: 'circle' | 'figure_eight'; // circle (default) or figure-8 pattern
  orbitRadius?: number;       // m
  surfaceInterval?: number;   // sec
  depthsInterval?: number;    // sec
  stageDuration?: number;     // sec
  drainTargetCount?: number;  // default 4
  drainRatePct?: number;      // default 4% / sec
  stunChance?: number;        // default 0.10 / sec
  stunDuration?: number;      // default 10s
  energyWeightDivisor?: number; // default 4

  // Condition Params
  targetDamage?: number;      // (Until Dealt Damage, Until Received Damage)
  targetAggression?: number;  // 0-100 (Until Aggression)
  aggressionOp?: ComparisonOp;
  executedOnce?: boolean;     // (Once)
  healthPercent?: number;     // 0-100 (Health Threshold)
  healthOp?: ComparisonOp;
  distanceThreshold?: number; // m (Distance Check)
  distanceOp?: ComparisonOp;
  targetSwarmSize?: number;   // (Swarm Size)
  swarmSizeOp?: ComparisonOp;
  targetFormationIntegrity?: number; // 0-100% (Formation Integrity)
  formationIntegrityOp?: ComparisonOp;

  // Flow Params
  repeatCount?: number;       // (Repeat: -1 for infinite, or N)
  isInfiniteRepeat?: boolean;
  targetStateName?: string;   // (State Transition)
  priority?: number;          // State transition priority

  // Special Params
  coherence?: number;         // 0-100% (Swarm Coordination)
  staggerDelay?: number;      // sec (Swarm Coordination)
  targetPhase?: number;       // (Phase Trigger)
  listenEvent?: 'HULL_RAMMED' | 'STUNNED' | 'MODULE_DESTROYED' | 'UNDER_ATTACK' | 'HP_LOW';

  // Connections
  nextNodeId?: string | null;
  trueNodeId?: string | null;
  falseNodeId?: string | null;
  parallelNodeIds?: string[];
}

export interface BehaviorConnection {
  id: string;
  sourceNodeId: string;
  sourceHandle: 'next' | 'true' | 'false' | 'parallel';
  targetNodeId: string;
}

export interface BehaviorState {
  id: string;
  name: string;
  isInitial?: boolean;
  priority: number;
  entryNodeId?: string | null;
  color?: string;
}

export interface CreatureBehaviorTree {
  id: string;
  creatureDefId: string;
  name: string;
  description: string;
  states: BehaviorState[];
  nodes: BehaviorNode[];
  connections: BehaviorConnection[];
}

export interface BehaviorRuntimeState {
  currentStateId: string;
  activeNodeId: string | null;
  activeNodeStartTime: number;
  nodeTimer: number;
  repeatCounters: Record<string, number>;
  dealtDamageCounter: number;
  swarmPursuing?: boolean;          // boids_flock: currently chasing the Behemoth (hysteresis state)
  dealtDamageInCurrentNode?: boolean; // True once damage is dealt on impact in deal_damage node
  chargeNodeId?: string;            // Ram charge: node the phase below belongs to
  chargePhase?: 'cruise' | 'windup' | 'charge';
  /** Dreadlot slide-under after a ram (retreat node): which retreat node it belongs to, the deck side it rammed
   *  (+1 starboard / -1 port, deck-local) and whether it is still under the hull or already heading out. */
  slideNodeId?: string;
  slideSide?: 1 | -1;
  slidePhase?: 'under' | 'out';
  chargeTimer?: number;
  ramBackoff?: boolean;             // Ram charge: backing off to gain run-up room
  receivedDamageCounter: number;
  onceFlags: Record<string, boolean>;
  formationIntegrity: number; // 0 - 100%
  currentPhase: number;
  activeTurnDirection?: 1 | -1; // 1 for clockwise, -1 for counter-clockwise during turnaround
  scatterAngles?: number[];
  parallelActiveNodeIds?: string[];
  executionLog: string[];

  // Swarm Groups & Boids state
  swarmGroups?: Array<{
    id: string;
    entityIndices: number[];
    targetSlotId: string | null;
    targetX?: number;
    targetY?: number;
    state: 'cruising' | 'approaching' | 'striking' | 'returning';
    timer: number;
  }>;
  boidsVelocities?: Array<{ vx: number; vy: number }>;

  // Aetherfin Orbit & Drain state
  orbitAngle?: number;
  orbitSubTimer?: number;
  orbitIsSurfaced?: boolean;
  activeOrbitDirection?: 'counter_clockwise' | 'clockwise';
  drainTimer?: number;
  drainActiveTargets?: string[];
  lastLoggedAction?: string;

  // Reactive Scatter & Regroup state
  lastHitPoint?: { x: number; y: number; time: number } | null;
  lastScatterTime?: number;
  scatterPhase?: 'idle' | 'dissipating' | 'squad_assault' | 'post_scatter' | 'regrouping';
  scatterTimer?: number;
  scatterEpicenter?: { x: number; y: number } | null;
  regroupWaypoint?: { x: number; y: number } | null;
}
