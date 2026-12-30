import type { CrewSpecies, CrewSpecialization } from '../data/crewTraits';
import type { UtilityItem } from '../data/utilities';
export type DamageType = 'Physical' | 'Energy' | 'Chemical';
export type TrajectoryType = 'Line' | 'Arch';
export type AmmoType = 'Kinetic Shells' | 'Energy Cells' | 'Biochem Fuel';

export interface WeaponDef {
  id: string;
  name: string;
  damageType: DamageType;
  // Combat Stats
  dpp: number;             // Damage per Projectile (Physical)
  dps: number;             // Damage per Second (Energy beam / Chemical cone)
  fireRate: number;        // Shots per second during a burst (Physical); the gap between shots is 1 / fireRate
  fireDuration: number;    // Seconds a burst lasts; then the mount recharges (reloadTime). Running out of charges ends it early
  projectileSpeed: number; // m/s (Energy beams are instant)
  trajectory: TrajectoryType;
  aoe: number;             // Area of Effect radius (m); Chemical: lingering cloud radius
  aoeFalloff?: number;     // 0-1: share of AoE damage lost at the blast edge vs center for single targets (0 = none, default 0)
  airConeRadius?: number;  // Optional wider traverse cone (same units as coneRadius) used only against flying targets: AA mounts swivel up over the deck
  oneTargetPerBurst?: boolean; // Beam: locks one target (one swarm member) per burst; the burst ends when it dies or slips out of reach
  // UE turret geometry (metric)
  coneRadius: number;      // Cone radius (m) at 1 m from the muzzle -> traverse half-angle = atan(coneRadius). 0 = fixed forward
  shootingArea: number;    // Barrel / muzzle radius (m): cone width at the muzzle, beam width, spray start width
  distance: number;        // Range (m): engagement range and max projectile / beam / spray travel; 0 = infinite (Detection Range merged into it, Dec 2026)
  spreadDeg?: number;      // Uniform aim spread, ± degrees (Physical)
  turnSpeed?: number;      // Turret traverse speed inside the cone (deg/s, default 120)
  duration: number;        // Chemical: lingering cloud duration (s)
  pushback: number;        // Physics impulse applied on hit
  // Resource Management
  ammoType: AmmoType;
  ammoCapacity: number;    // Charges per load: shots (Physical), seconds of fire (Energy), bursts (Chemical); 1 shot = 1 charge
  packName?: string;       // Display name of charges pack (e.g. "Explosive Charges (30 charges)")
  chargesPerPack?: number; // Number of charges replenished per pack
  ammoPerShot: number;     // Consumption per projectile (Physical) or per burst (Chemical); Energy spends 1 per second of fire
  reloadTime: number;      // Recharge (s) after every burst, or when charges run out; refills to ammoCapacity
  powerDraw: number;       // kW drawn from Behemoth grid while operational/charging
  color: string;           // Visual beam/projectile color
}

/** Who attacks whom on sight: matrix[attacker][target]. Keys are entity type ids: 'behemoth' or a creature def id. */
export type HateMatrix = Record<string, Record<string, boolean>>;

/** Saved deck weapon arrangement on the weapon grid: placement key `<bay>@<gridX>,<gridY>,<rotation>` -> weapon id
 *  (engine/weaponGrid.ts). Old fixed-mount keys (port_0..3, starboard_0..3, aft_0..1) still load and are re-fitted. */
export interface DeckLoadoutPreset {
  id: string;
  codeName: string;
  target?: string;   // creature / species id the loadout is meant for (optional)
  note?: string;     // how to play it
  slots: Record<string, string | null>;
}

/** Global combat rules shared by every entity. */
export interface CombatConfig {
  underwaterDamageReduction: number; // 0-1: damage reduction for any entity hit while submerged
  overdrivePowerDraw?: number;       // kW the engine draws at full Overdrive (15 kts); scales from 0 at cruise (10 kts). Default 1000
  aoeHullSafety?: boolean;           // Area weapons hold fire when their blast (aoe radius) would reach the own hull (default true)
  hullHp?: number;                   // Behemoth max hull integrity (default 10000, Dec 11 2026)
}

/** Behavior state derived from the aggression meter. */
export type AggressionState = 'retreat' | 'neutral' | 'pursue';

export type CreatureStage = 'Underwater' | 'Surfacing' | 'Stalking' | 'Charging' | 'Striking' | 'Retreating';

/** What a dangerous creature's strikes damage on the Behemoth */
export type AttackTarget = 'buildings' | 'hull' | 'crew';

/** 'job' abstracts every on-deck work slot (workshops, factories, labs, …). */
export type BuildingCategory = 'job' | 'energy' | 'housing' | 'service';
export type CrewAssignmentRole = 'job' | 'housing' | 'service';

export interface BuildingDef {
  id: string;
  name: string;
  description: string;
  category?: BuildingCategory;
  subCategory?: string;
  tier?: string;
  crewRole?: CrewAssignmentRole;
  maxHealth: number;
  powerBonus: number;      // kW added to total power capacity while operational
  powerDraw: number;       // kW consumed while active
  color: string;
  requiredCrew?: number;   // Minimum crew required to operate (default: 1, 0 for housing)
  maxCrew?: number;        // Maximum crew that can be stationed here (default: 6)
}

export interface BuildingSlot {
  id: string;
  // Deck build grid (Dec 2026, engine/deckGrid.ts): footprint anchor cell and quarter-turn rotation
  gridX: number;
  gridY: number;
  rotation: number;
  utilities: Array<UtilityItem | null>; // housing / workplace utility slots (Personal Defence Kit)
  building: BuildingDef | null;
  health: number;
  maxHealth: number;
  isStunned: boolean;   // Stun mode: inactive and cannot be turned back on
  stunTimer: number;
  isOffline: boolean;   // Off after a stun until crew/power allow it to restart
  assignedCrew: number; // Active crew stationed in this building
  isDiverted?: boolean; // Powered down: its energy is diverted to Overdrive (job / production buildings)
  hitFlashTimer?: number; // Red blink timer when hit by creature
}

/** A swarm encounter size: same creature (stats, behaviour, visuals), different units per wave / wave count. */
export interface SwarmTier {
  id: string;
  name: string;              // e.g. 'Lesser Swarm'
  quantity: number;          // units per wave
  waveCount?: number;        // waves (default: the creature's waveCount)
}

export interface CreatureDef {
  id: string;
  name: string;
  description: string;
  // Balancing Stats
  hp: number;
  physicalArmor: number;     // Armor HP pool
  armorClass: number;        // Flat damage absorption per projectile
  energyResistance: number;  // 0.0 to 1.0 (percentile reduction)
  quantity: number;          // 1 for single behemoth-class, >1 for swarms (swarms with waves: units per wave)
  crewAttackInterval?: number; // s between this creature's attacks on deck crew (strike / snatch); default 1 / crewConfig.damageFrequency
  waveCount?: number;        // swarms: number of waves of `quantity` units (default 1). HP bar covers all waves
  waveTriggerPct?: number;   // swarms: next wave launches when the current units alive drop to this share of `quantity` (0–1, default 0.25)
  swarmTierName?: string;    // swarms: tier label of the default encounter (e.g. 'Dread Swarm'), shown next to the swarm tiers
  swarmTiers?: SwarmTier[];  // swarms: smaller / earlier encounters of the same creature (spawn option); all other stats shared
  crowdDispersion?: number;  // Swarm crowd dispersion / separation distance in m (default: 61.5). Controls spread and AOE exposure (e.g. Grenade Launcher).
  
  // Movement & Kinematics
  movementSpeed: number;     // Knots / px per sec
  acceleration: number;
  deceleration: number;
  turningRate: number;       // Deg / sec
  aggroRadiusMeters?: number;// Distance in meters that triggers pursuit/combat (default: 1000m)
  aggroDropDuration?: number;// Consecutive seconds outside aggro radius to drop attack behavior (default: 10s)
  
  // Behavior Timings (seconds)
  underwaterInterval: number; // Duration staying submerged
  surfaceInterval: number;    // Duration staying on surface
  chargeWindup: number;       // Windup duration before strike/ram
  ramBurstSpeed?: number;     // Ram charge: final-dash speed as a multiple of move speed (default 1.6)
  ramBurstAccel?: number;     // Ram charge: dash acceleration as a multiple of the Acceleration stat (default 1.8)
  chargeRangeMeters?: number; // Ram creatures: hull gap at which the line-up + charge starts (default 320 m)
  strikeDuration: number;     // Exact contact window
  strikeCooldown: number;     // Interval before next charge
  strikeDamageRate: number;   // Damage per strike or % HP loss per second
  strikeStunChance: number;   // 0.0 to 1.0
  strikeStunDuration: number; // Seconds
  strikeRamMass: number;      // Ram impulse factor for Behemoth tilt physics
  canShootDeck?: boolean;     // e.g. Thunder Leviarch ranged deck attacks
  spikeCount?: number;        // Spike volley: projectiles per deck attack (default 5). Each picks a random target: hull or a building (turrets excluded)
  spikeDamage?: number;       // Spike volley: Physical damage per spike (default 30)
  dodgeChance?: number;       // Sidestep (GDD name; fields keep the dodge* prefix). 0-1: chance to sidestep a lobbed shell (any speed) or a straight shot slower than itself. Default 0
  dodgeReactionTime?: number; // s after launch before it can react (default 0.3)
  dodgeSpeedMultiplier?: number; // sidestep speed as a multiple of movement speed (default 1.0)
  scrapeCausesTilt?: boolean;
  // Aggression meter (0-100): < neutralThreshold = Retreat, < pursueThreshold = Neutral, else Pursue
  aggressionStart?: number;      // default 60
  neutralThreshold?: number;     // default 40
  pursueThreshold?: number;      // default 60
  aggressionLocked?: boolean;    // meter never changes on its own (manual slider still works)
  retreatDistanceM?: number;     // Retreat: distance from the Behemoth (m) at which the creature despawns (default 2x aggro radius)
  interestCooldown?: number;     // s the Behemoth stays outside the aggro radius before aggression is halved (default 15; repeats)
  calmDelay?: number;            // s without being hit by Behemoth weapons before aggression starts dropping (default 60 = 1 min)
  calmRatePerMin?: number;       // aggression points lost per minute once calming (default 10)
  // Hull/keel scrape applies friction tilt (default true). Leviarch Keel Scrape: false
  // Power Barrier (GDD): raised when hit; blocks all damage until its charges are spent. One charge absorbs one
  // projectile (any size) or one second of beam / spray damage, so rapid fire strips it fast and heavy shells waste on it
  barrierCharges?: number;   // charges per barrier (0 / unset = no barrier)
  barrierDuration?: number;  // optional time cap (s); 0 / unset = stays up until the charges are spent
  barrierCooldown?: number;  // s after the barrier drops before it can rise again (default 15)
  weaponMultipliers?: Record<string, number>; // Enemy fleet ships only (synthesized defs): incoming damage multiplier by Behemoth weapon id. Creatures don't use it
  attackTarget?: AttackTarget; // Primary strike target (default: hull)
  attackTargets?: AttackTarget[]; // Everything the creature may attack; crew and buildings are separate targets attacked at the same time (default: [attackTarget])
  // Dodge (GDD name; fields keep the spook* prefix): a single hit from a Behemoth weapon of at least spookDamage (raw) makes the creature dash in a circle
  // around the Behemoth at spookRadiusM for spookDuration s, then it resumes its behavior. Unset = never spooked
  spookDamage?: number;
  spookRadiusM?: number;         // circle radius around the Behemoth (default 900 m)
  spookDuration?: number;        // s of circling (default 8)
  spookSpeedMultiplier?: number; // dash speed as a multiple of movement speed (default 2)
  // A spook never interrupts an attack in progress (only while in the tree's initial / stalking state), and after a
  // spook the creature can't be spooked again until it has made its next attack: the player can't spook-lock it
  ramTiltMinDeg?: number;        // Ram: list the ship reaches from upright, random between min and max (deg). Unset = from ram mass x speed
  ramTiltMaxDeg?: number;
  spikeCrewChance?: number;      // Spike volley: 0-1 chance per spike to hit a crew member out on deck instead (Dec 10 2026)
  spikeCrewDamage?: number;      // Spike volley: damage of a spike that hits a crew member (default 30)
  spikeHullDamage?: number;      // Spike volley: damage of a spike that hits the hull (default: spikeDamage, which spikes deal to buildings)
  // 'orbit_drain' = Aetherfin-style Pursue: Charging (orbit, surface/depths cycle) then Attacking (drain buildings)
  pursueStyle?: 'default' | 'orbit_drain';
  chargeStageDuration?: number;   // s, Charging stage length (default 18)
  surfaceDuration?: number;       // s per surface interval while charging (default 3)
  depthsDuration?: number;        // s per depths interval while charging (default 3)
  attackDuration?: number;        // s, Attacking stage length (default 10)
  drainTargetCount?: number;      // buildings drained at once (default 4)
  drainHpPerSec?: number;         // HP each drained target loses per second (Dec 10 2026; replaces drainRatePct)
  drainRatePct?: number;          // legacy: % of max HP per second, used only when drainHpPerSec is missing
  drainStunChance?: number;       // 0-1 chance per second that one drained building is stunned (default 0.10)
  drainStunDuration?: number;     // s a stunned building stays inactive (default 10)
  drainStunCount?: number;        // drained buildings that roll for stun each second (default 1)
  energyWeightDivisor?: number;   // building energy weight is divided by this and rounded up (default 4)
  deckAttackRange?: number;   // Ranged deck attack distance (m)
  // Special behaviour and looks (Dec 30 2026, data/creatureTraits.ts): read instead of the creature's id
  attackStyle?: 'strike' | 'ram' | 'breach'; // default strike
  farPursuit?: 'follow' | 'intercept' | 'regroup'; // once the ship pulls away (default follow)
  appearance?: 'dreadlot' | 'aetherfin' | 'thunder_leviarch' | 'veilfangs'; // drawing, 3D model and portrait (unset = generic)
  nodeSpeedBase?: number;     // behaviour-tree speed that equals cruise speed (default 200)
  nodeKnotsBase?: number;     // tree speeds of 60 or less are knots at this movement speed and scale with it (default: its movementSpeed, i.e. plain knots)
  iconColor: string;
  radius: number;             // Physical collision radius (m)
  emoji?: string;             // Customizable emoji icon for non-swarm creatures (e.g. ⚡, 🦑, 🐉, 🐋, 🦈)
  isFlying?: boolean;         // Flying (renders over boat) vs Non-Flying (renders under water)
  locomotionType?: 'flying' | 'non-flying';
}

/** Weapon mount rows: broadside port/starboard plus two stern (aft) mounts. */
export type WeaponRow = 'port' | 'starboard' | 'aft';

export interface WeaponSlot {
  id: string;
  slotIndex: number;
  row: WeaponRow; // Port (Top) / Starboard (Bottom) / Aft (stern)
  positionX: number;         // Normalized along ship length (0 to 1); footprint centroid on the weapon grid
  /** Weapon grid placement (Dec 13 2026, engine/weaponGrid.ts): bay id, cell, quarter turns (clockwise). */
  bay?: string;
  gridX?: number;
  gridY?: number;
  rotation?: number;
  /** Footprint centroid across the hull: signed fraction of the half-beam (− = port). */
  lateralFrac?: number;
  weapon: WeaponDef | null;
  currentAmmo: number;
  totalChargesUsed?: number; // Cumulative count of projectile charges fired
  totalPacksLoaded?: number; // Cumulative count of packs/blocks loaded
  isReloading: boolean;
  reloadProgress: number;    // 0 to 1
  cooldownRemaining: number;
  currentAimAngle: number;   // In degrees
  rotationCap?: number;      // Optional per-mount traverse limit in degrees (deck protection); the weapon cone applies otherwise
  beamActive?: boolean;      // Energy/Chemical: currently emitting
  burstAmmoPaid?: boolean;   // Energy/Chemical: ammo already consumed for the current burst
  burstLock?: { creatureId: string; entityIndex: number } | null; // One-target-per-burst beam lock
  trackLock?: { creatureId: string; idx: number; x: number; y: number } | null; // Swarm member a gun is tracking (sticky targeting)
  isFiring: boolean;
  burstRemaining: number;
  // Fire duration & Cooldown duration state
  currentFireDuration: number;       // How long currently fired in active burst
  isStunned: boolean;
  stunTimer: number;
  health: number;
  maxHealth: number;
  powerDrawActive: boolean;
  hitFlashTimer?: number; // Red blink timer when hit by creature
  /** Weapon crew (Dec 30 2026): one crew slot per weapon, a workplace. The crew member's assignedJobSlotId = this mount's
   *  id is the source of truth; these fields are derived every tick (engine.refreshWeaponCrew). */
  crewState?: 'manned' | 'unmanned' | 'away'; // away = the gunner took a PDW (engaged). Only manned weapons fire
  gunnerId?: string | null;
  crewDamageMul?: number;    // raw damage multiplier from the gunner (Defence: 1 + crewConfig.defenceDamageBonus)
}

export interface BehemothState {
  maxHullHp: number;
  hullHp: number;
  hullArmor: number;
  engineHp?: number;         // Engine system (Phase 4): damage lowers the speed cap
  maxEngineHp?: number;
  slowTimer?: number;        // fleet slow effect: s left ...
  slowPct?: number;          // ... and max speed reduction %
  pacifyTimer?: number;      // fleet pacify effect: weapons cannot fire while > 0
  hullHitFlash?: number; // Red blink timer when hull is rammed/damaged
  tiltAngle: number;         // Degrees (-45 to +45)
  tiltVelocity: number;      // Angular velocity
  maxTiltSafe: number;       // 35 degrees -> capsizing warning threshold
  isCapsized: boolean;
  totalPowerCapacity: number;// Max kW
  accumulatorCharge: number; // 0 to 100%
  accumulatorOverloaded: boolean;
  slots: WeaponSlot[];
  buildingSlots: BuildingSlot[];
  crew: number;              // Current living crew
  maxCrew: number;           // Starting crew quantity
  crewMemberHp: number;      // Amount of health per crew member (default: 100 HP)
  inCombat?: boolean;        // a creature hostile to the ship is hunting it (crew run / hide / fight)
  dangerousEvent?: DangerousEventType | null; // current dangerous event (main menu Start Storm), or none. Crew test only
  crewConfig: CrewSimulationConfig;
  // Navigation & Movement state
  heading: number;           // Degrees (0 = East / +X bow facing, 90 = South, etc.)
  speed: number;             // Current speed in Knots (0.0 to 15.0 kts, 1 kt = 8.25 m/s = 825 UU/s)
  targetSpeed: number;       // Commanded speed from speed slider/presets (0.0 to 15.0 Knots)
  turnRate: number;          // Max turning rate in deg/s (default: 15°/s)
  gear: 'forward' | 'reverse'; // Navigation gear: forward (default) or reverse
  isReversing: boolean;      // Whether vessel is actively reversing
  waypoints: Array<{ x: number; y: number }>;
  pathPoints: Array<{ x: number; y: number }>;
  isMoving: boolean;
  justArrivedAtFinalWaypoint?: boolean; // Set to true the frame Behemoth completes its route to final waypoint
  allowNoseAngle?: boolean;  // Whether path exits nose as a direct angle (true, avoids forward hook) or forced curve (false)
}

export type CrewStance = 'neutral' | 'hide' | 'attack';

/** Dangerous events (Dec 8 2026): crew-behaviour conditions outside the combat loop. Only the storm is modelled;
 *  other events (hailstorm, Pulse System, ...) stay abstract. Crew rules read "a dangerous event is on". */
export type DangerousEventType = 'storm';

export interface CrewSimulationConfig {
  minOnDeckPercent: number; // e.g. 25 (%)
  maxOnDeckPercent: number; // e.g. 65 (%)
  instaKillChance: number;  // 0 to 1 (e.g. 0.20 = 20%)
  hurtHiddenChance: number; // 0 to 1 (e.g. 0.30 = 30%)
  damageFrequency: number;  // attacks per second (e.g. 1.0)
  damageAmount: number;     // damage per strike on crew (e.g. 20)
  pdwDamage: number;        // crew PDW damage per shot (preset: 2)
  pdwRange: number;         // crew PDW range in m (preset: 192.3)
  pdwFireRate: number;      // crew PDW shots per second (default: 1.5)
  speciesMix?: Partial<Record<CrewSpecies, number>>; // relative species weights for generated crew (default: all human)
  specializationChance?: number; // chance that a crew member has a specialization, split evenly over the four (default 0.15)
  defenceDamageBonus?: number;   // Defence crew: extra weapon and PDW damage, before armor (default 0.25 = +25%)
  /** Dangerous event (storm) vs combat: true = armed crew shelter too; false / missing = armed crew keep fighting
   *  in combat, everyone else with housing shelters. Default Off (Dec 8 2026). */
  dangerousEventOverridesCombat?: boolean;
}

export type CrewMemberStatus = 'idle' | 'wandering' | 'fleeing' | 'seeking_shelter' | 'hidden' | 'attacking' | 'snatched';

export interface CrewMemberAgent {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  status: CrewMemberStatus;
  targetSlotId: string | null;
  assignedHousingSlotId: string | null;
  assignedJobSlotId: string | null;
  hiddenInSlotId: string | null;
  snatchedByCreatureId: string | null;
  snatchedEntityIndex?: number;
  hp: number;
  maxHp: number;
  attackCooldown: number;
  targetCreatureId: string | null;
  wanderTimer: number;
  // Roster (Dec 2026): identity and the per-member combat toggle
  name: string;
  species: CrewSpecies;
  specialization: CrewSpecialization | null;
  engaged: boolean;          // armed with a Personal Defence Kit charge: fights creatures until the combat ends
  morale: number;            // 0–100 (display only for now)
}

export interface CrewPdwShot {
  id: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  color: string;
  lifetime: number;
  maxLifetime: number;
  sourceLocalX?: number; // shooter's deck-local position (the 3D view draws crew in the ship frame)
  sourceLocalY?: number;
  targetCreatureId?: string; // for the target's height in 3D
}

export interface CreatureRuntimeInstance {
  id: string;
  defId: string;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  targetSlotId: string | null;
  hp: number;
  maxHp: number;
  physicalArmor: number;
  maxPhysicalArmor: number;
  armorClass: number;
  energyResistance: number;
  quantity: number;         // swarms: units per wave (the swarm tier's, if spawned with one)
  swarmTierId?: string;     // swarms: spawned as this tier of the def (swarmTiers)
  waveTotal?: number;       // swarms: total waves of this encounter
  wavesLeft?: number;       // swarms: waves still to come
  waveIndex?: number;       // swarms: current wave (1-based)
  stage: CreatureStage;
  stageTimer: number;
  aggression: number;       // 0 to 100%
  underwater: boolean;      // True = submerged
  depthRatio: number;       // 0 (surface) to 1 (deep)
  stunned: boolean;
  stunTimer: number;
  isSwarm: boolean;
  crowdDispersion?: number; // Swarm crowd separation distance in m (from def)
  swarmEntities: Array<{ x: number; y: number; hp: number; maxHp: number; vx?: number; vy?: number; radius?: number }>;
  // Orbit-drain pursue state (Aetherfin-style)
  pursuePhase?: 'charging' | 'attacking';
  chargeTimer?: number;
  phaseTimer?: number;          // time in current surface/depths interval
  drainTargets?: string[];      // ids of buildings / weapon mounts being drained
  drainSystemCount?: number;    // Behemoth systems drained to cover missing buildings
  drainStunAcc?: number;
  attackTimer?: number;
  drainArrived?: boolean;       // reached the hull; draining has begun
  drainSide?: -1 | 1;           // hull side it latches onto while draining (-1 port, 1 starboard)
  color: string;
  radius: number;
  emoji?: string;               // Customizable emoji icon for non-swarm creatures
  isFlying?: boolean;
  locomotionType?: 'flying' | 'non-flying';
  isBenchmarkTarget?: boolean;
  altitudeRatio?: number;       // 0 (surface) to 1 (aerial jump apex)
  prevAngle?: number;           // For calculating angular turn rate
  turnRate?: number;            // Current turning velocity (deg/sec, signed)
  damagePulseTimer?: number;    // Countdown for attack shockwave pulse VFX
  damagePulseColor?: string;
  splashTimer?: number;         // Countdown for dive/surface splash effect
  splashType?: 'dive' | 'surface';
  lastUnderwater?: boolean;     // Tracks transition to detect dive/surface
  hullScrapeTimer?: number;     // Timer for continuous hull scraping when under vessel
  dodgeVx?: number;             // Active projectile-dodge sidestep velocity (px/s)
  dodgeVy?: number;
  dodgeTimer?: number;          // Remaining sidestep time (s)
  dodgeOffX?: number;           // Current sidestep offset from the behavior path (px)
  dodgeOffY?: number;
  dodgePrevX?: number;          // Previous path position (for measured velocity)
  dodgePrevY?: number;
  isHoveringDeck?: boolean;     // True when airborne over Behemoth deck
  ramPhase?: 'windup' | 'charge'; // Ram creatures: current line-up / dash phase (visuals)
  isScrapingHull?: boolean;     // True when submerged under Behemoth hull
  flareTimer?: number;          // Leviarch Option 2: time spent holding / flaring over deck before forced dive
  flareDirection?: number;      // Leviarch Option 2: bank angle for evasive clear
  outOfAggroTimer?: number;     // Consecutive seconds Behemoth has been outside aggro radius
  spooked?: boolean;            // dashing in a circle after a big hit (see CreatureDef.spookDamage)
  spookTimer?: number;
  spookDir?: number;            // +1 / -1: direction around the Behemoth
  spookArmed?: boolean;         // false after a spook until the creature's next attack (undefined = armed)
  lastBehemothHitTime?: number; // sim time of the last hit by a Behemoth weapon (spawn time until hit): drives calming
  pdwHitThisTick?: boolean;     // set by the crew tick when a crew PDW shot hit this creature (armor, HP or barrier)
  aggressionState?: AggressionState;
  targetKind?: 'behemoth' | 'creature' | null; // current attack target (from the Hate Matrix)
  targetCreatureId?: string | null;
  retaliateKind?: 'behemoth' | 'creature' | null; // Neutral: fights back against its last attacker
  retaliateId?: string | null;
  retaliateTimer?: number;
  hpAggroTriggered?: boolean;   // the >60% HP-lost reduction already applied
  lastAggroHp?: number;         // HP at the last aggression update (damage taken raises aggression)
  escaped?: boolean;            // fled the battle (removed next tick)
  // Fleet units (Phase 4): ships, boarder boats and fireship craft share the creature runtime
  hateId?: string;              // Hate Matrix id (fleet species id); defaults to defId
  hateFactionId?: string;       // fleet units: faction id (more specific Hate Matrix entry)
  fleetId?: string;
  fleetRole?: 'ship' | 'boarder' | 'craft';
  shipTypeId?: string;
  formationIndex?: number;
  parentUnitId?: string;        // orbit_parent ships orbit this unit; boarders/craft return to / come from it
  weaponStates?: FleetWeaponState[];
  invulnerableTimer?: number;   // Power Barrier up (s left; Infinity = until its charges are spent)
  barrierCooldown?: number;
  barrierCharges?: number;      // Power Barrier charges left while it is up
  regenTimer?: number;
  regenCooldown?: number;
  boarderState?: 'crossing' | 'onboard' | 'returning';
  boarderDealt?: number;
  boarderTargetSlotId?: string | null;
  craftExploded?: boolean;
  orbitAngle?: number;
  homeX?: number;
  homeY?: number;
  isAggroed?: boolean;          // True = actively pursuing/attacking; False = dropped attack behavior
  aggroRadiusMeters?: number;   // Configured aggro radius in meters (default: 1000m)
  aggroDropDuration?: number;   // Duration outside aggro radius to drop attack behavior (default: 10.0s)
}

export interface Projectile {
  id: string;
  sourceSlotId: string;
  weaponId?: string;        // Behemoth weapon id (per-target weapon multipliers)
  sourceX: number;
  sourceY: number;
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  vx: number;
  vy: number;
  damageType: DamageType;
  dpp: number;
  pushback: number;
  maxTravelPx?: number;     // Line projectiles: despawn after this distance (weapon Distance)
  traveledPx?: number;
  aoe: number;
  aoeFalloff?: number;      // 0-1 share of damage lost at blast edge (single targets)
  trajectory: TrajectoryType;
  arcProgress: number;      // For Arch trajectory (0 to 1)
  arcHeight: number;
  color: string;
  createdTime: number;
  duration: number;         // For continuous beams or cloud ticks
  isBeam?: boolean;
  beamLifetime?: number;
  isCloud?: boolean;
  cloudRadius?: number;
  cloudDuration?: number;
  cloudMaxDuration?: number;
  flightDuration?: number;
  isExplosion?: boolean;
  explosionRadius?: number;
  explosionLifetime?: number;
}

export interface TTKResult {
  weaponId: string;
  weaponName: string;
  creatureId: string;
  creatureName: string;
  damageType: DamageType;
  timeToKillSeconds: number;
  shotsToKill: number;     // projectiles (Physical) or 0.1 s damage ticks (continuous beams / sprays)
  totalAmmoConsumed: number;
  burstsToKill?: number;     // continuous weapons only: separate bursts (beam blasts / spray bursts) fired
  activeFireSeconds?: number; // continuous weapons only: seconds the beam / spray was emitting (ticks × 0.1 s)
  effectiveDps: number;
  rawDps: number;
  penetrationRatio: number;
  status: 'OPTIMAL' | 'EFFECTIVE' | 'INEFFECTIVE' | 'IMMUNE';

  // Behavior & simulation adjustments
  theoreticalTtkSeconds?: number;
  behaviorTtkSeconds?: number;
  submersionUptimeRatio?: number;
  arcExposureRatio?: number;
  trackingRatio?: number;
  interceptRatio?: number;   // 1 = projectile can intercept; < 1 = projectile slower than target
  behaviorExposureRatio?: number;
  efficiencyRating?: 'EFFICIENT' | 'SEMI_EFFICIENT' | 'INEFFICIENT';
}

export interface TTKThresholds {
  efficient: number;
  inefficient: number;
}

export interface CombatStatsSummary {
  totalDamageDealtToCreatures: number;
  totalDamageTakenByBehemoth: number;
  totalAmmoConsumed: Record<string, number>;
  peakPowerDraw: number;
  rammingEventsCount: number;
  criticalTiltsCount: number;
  crewLost?: number;
  buildingsDestroyed?: number;
  crewSnatched?: number;
  crewSaved?: number;
  projectilesDodged?: number;
}

// ============================================================================
// Fleets (Phase 4): Species = form + behavior + ship types; Faction = numbers per ship type
// ============================================================================

/** Locomotion layer of a fleet ship type. 'diving' ships cruise submerged and surface to use surface-only weapons. */
export type FleetLayer = 'surface' | 'aerial' | 'submerged' | 'diving';

/**
 * Fleet weapon archetypes:
 * cannon   projectile volley (count × damage) at the target
 * beam     continuous dps for `duration` while the target stays in range
 * dot      instant spray hit that leaves damage-over-time (dps for `duration`) on the target
 * pulse    instant area effect around the ship (damage + effects) on everything hated within range
 * melee    contact strike (range = contact distance)
 * boarding launches `count` boarder boats that cross to the deck and attack buildings and crew
 * fireship launches a shootable suicide craft that explodes on contact
 * ram      the ship itself charges the target, hits, then returns to its position (e.g. Auri blocks)
 */
export type FleetWeaponKind = 'cannon' | 'beam' | 'dot' | 'pulse' | 'melee' | 'boarding' | 'fireship' | 'ram';

/** What a hit on the Behemoth damages. 'random' = hull or a random building. */
export type FleetHitTarget = 'hull' | 'buildings' | 'crew' | 'engine' | 'random';

export interface FleetWeaponDef {
  id: string;
  name: string;
  kind: FleetWeaponKind;
  damageType: DamageType;
  damage: number;            // per projectile / strike / explosion; dps for beam and dot
  count?: number;            // projectiles per volley, boarders per launch (default 1)
  rangeM: number;            // engagement range (m)
  cooldown: number;          // s between uses
  duration?: number;         // s: beam length, DoT length, effect length
  projectileSpeed?: number;  // m/s (cannon, fireship craft, ram charge)
  spreadDeg?: number;        // cannon volley spread (±deg)
  target?: FleetHitTarget;   // default 'hull'
  requiresSurface?: boolean; // diving ships must surface to use it
  // Tier 2 effects on the Behemoth
  slowPct?: number;          // Behemoth max speed reduced by this % ...
  slowDuration?: number;     // ... for this many seconds
  shutdownCount?: number;    // systems (weapon mounts / buildings) shut down ...
  shutdownDuration?: number; // ... for this many seconds
  crewDps?: number;          // damage per second to crew on deck for `duration`
  tilt?: number;             // tilt impulse (deg/s) on hit
  pacifyDuration?: number;   // Behemoth weapons cannot fire for this many seconds
  selfSlowPct?: number;      // the firing ship moves slower while the weapon is active
  // Boarding
  boarderHp?: number;
  boarderDamage?: number;    // damage per second to buildings while on deck
  boarderSpeed?: number;     // kts
  boarderRetreatDamage?: number; // a boarder returns after dealing this much damage
  // Fireship / ram
  craftHp?: number;          // fireship craft HP (shootable)
  craftRadiusM?: number;
  aoeM?: number;             // explosion radius (m)
  /** Damage multiplier vs specific targets: keys are faction, species, creature ids or 'behemoth' (most specific wins). */
  targetMultipliers?: Record<string, number>;
}

export type FleetMovement = 'standoff' | 'close' | 'stationary' | 'orbit_parent';

export interface FleetShipTypeDef {
  id: string;
  name: string;
  count: number;             // ships of this type per fleet
  hp: number;
  armor: number;             // armor pool
  armorClass: number;
  energyResistance: number;  // 0-1
  speed: number;             // kts (surface / air)
  speedSubmerged?: number;   // kts while submerged (diving ships)
  radiusM: number;           // collision radius (m)
  layer: FleetLayer;
  movement: FleetMovement;
  preferredRangeM: number;   // standoff distance from the target (standoff) / orbit radius (orbit_parent)
  turnRate?: number;         // deg/s (default 90)
  emoji?: string;
  weaponMultipliers?: Record<string, number>; // incoming damage multiplier by Behemoth weapon id (vulnerability > 1, resistance < 1)
  weapons: FleetWeaponDef[];
  // Abilities
  barrierCharges?: number;   // Power Barrier on hit: absorbs this many hits (1 charge = 1 projectile or 1 s of beam) ...
  barrierDuration?: number;  // ... for at most this long (immobile, no attacks while up) ...
  barrierCooldown?: number;  // ... at most once per cooldown
  regenBelowPct?: number;    // regenerate when HP drops below this % ...
  regenPct?: number;         // ... healing this % of max HP ...
  regenDuration?: number;    // ... over this many seconds ...
  regenCooldown?: number;    // ... at most once per cooldown
  scatterOnHit?: boolean;    // break formation when hit
}

export interface FleetSpeciesDef {
  id: string;                // also the Hate Matrix id
  name: string;
  description: string;
  color: string;
  shipTypes: FleetShipTypeDef[];
  formationSpacingM: number; // spacing between ships in formation
  scatterDuration: number;   // s ships stay scattered after being hit
  routLossFraction: number;  // share of ships lost that triggers a rout (aggression x0.4); 0 = never
  aggroRadiusM: number;
  aggressionStart?: number;
  neutralThreshold?: number;
  pursueThreshold?: number;
  aggressionLocked?: boolean;
  aggressionPerDamagePct?: number;
  retreatMode?: 'leave' | 'stay';
}

/** Per ship type overrides: replaces the species numbers outright. Weapons are overridden per weapon id. */
export type FleetShipTypeOverride = Partial<Omit<FleetShipTypeDef, 'id' | 'weapons' | 'movement' | 'layer'>> & {
  weapons?: Record<string, Partial<Omit<FleetWeaponDef, 'id' | 'kind'>>>;
};

export interface FleetFactionDef {
  id: string;
  name: string;
  speciesId: string;
  color: string;
  overrides: Record<string, FleetShipTypeOverride>; // keyed by ship type id
}

/** Runtime fleet group (the ships themselves live in engine.creatures with fleetId set). */
export interface FleetRuntime {
  id: string;
  speciesId: string;
  factionId: string;
  name: string;
  color: string;
  aggression: number;
  aggressionState: AggressionState;
  initialShips: number;
  hpAggroTriggered: boolean;  // rout reduction already applied
  outOfAggroTimer: number;
  lastHpTotal?: number;
  scatterTimer: number;
  targetKind: 'behemoth' | 'creature' | null;
  targetCreatureId: string | null;
  retaliateKind?: 'behemoth' | 'creature' | null;
  retaliateId?: string | null;
  retaliateTimer?: number;
  formationAngle: number;     // deg, approach bearing of the formation around its target
}

/** Per-ship weapon runtime state. */
export interface FleetWeaponState {
  cooldown: number;
  activeTimer: number;        // beam / self-slow active time left
  rammingPhase?: 'charge' | 'return' | null;
}

export interface FleetShot {
  id: string;
  fleetId: string;
  sourceUnitId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetKind: 'behemoth' | 'creature';
  targetId: string | null;
  targetX: number;
  targetY: number;
  ttl: number;
  weapon: FleetWeaponDef;
  color: string;
}

export interface DeckEvent {
  id: string;
  time: number;
  text: string;
  kind: 'boarding' | 'impact' | 'system' | 'crew' | 'info';
}
