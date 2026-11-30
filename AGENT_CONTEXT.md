# CombatSim — AI Agent System Context & Knowledge Base

## 1. Project Purpose
CombatSim is a real-time, browser-based 2D tactical naval combat simulator and closed-form balancing workbench built with React, TypeScript, TailwindCSS, and HTML5 Canvas (Vite bundled).
Its primary purpose is balancing, testing, and visualizing asymmetrical engagements between a player-controlled massive warship (the **Behemoth**) and biological marine apex predators / swarms, while keeping all kinematic units, coordinate scales, and balancing values Unreal-friendly ($1\text{ UU} = 1\text{ cm}$, $1\text{ m} = 100\text{ UU}$).

---

## 2. Architecture & Core Functionality

### 2.1 Simulation Engine (`src/engine/simulation.ts`)
* Fixed-timestep physics and combat loop running at $60\text{ Hz}$ (`dt = 1/60`).
* Behavior motion constants in `behaviorRunner.ts` scale with `MRS` (= 5.45, legacy→45 m/s knot) so authored px geometry (orbits, approaches, swarm ring) holds at real speeds; timers do not scale. Creature `turningRate` values were scaled so turning circles match the original tuning (Leviarch 199°/s, Dreadlot 142, Veilfangs 447, Aetherfin 284).
* Veilfangs swarm ring constants: `SWARM_ORBIT_RADIUS` 300 px, pursue hysteresis 260/340 px, squad abort 380 px.
* All engine randomness goes through the seeded RNG in `src/engine/rng.ts` (`random()`); `reset()` reseeds, so identical inputs replay identically.
* Calculates projectile trajectories (Line, Arc), hit detection, collision, module damage, health pools, penetration, stun, and ship tilt dynamics.
* Manages runtime state: Behemoth, weapon slots, building slots, active creature instances, crew agents, PDW projectiles, and battle logs.

### 2.2 Navigation & Coordinate Systems (`src/engine/measurements.ts`, `src/engine/navigation.ts`)
* **Scale**: Canonical Behemoth length = $500\text{ m}$ ($50,000\text{ UU}$ / Game Units). On canvas = $260\text{ px}$.
  * $1\text{ px} \approx 1.923\text{ m} = 192.3\text{ UU}$. $1\text{ m} \approx 0.520\text{ px}$.
  * $1\text{ Knot (speed)} = 1\text{ tile/min} = 45\text{ m/s} = 4{,}500\text{ UU/s} = 23.4\text{ px/s}$ (unified Nov 2026; legacy 825 UU/s scale removed).
  * Behemoth: 10 kts regular, 15 kts Overdrive.
* **Units (metric-v2)**: all definitions are authored in metric — weapon `distance`/`detectionRange`/`shootingArea`/`aoe` (m), `coneRadius` (m at 1 m), `projectileSpeed` (m/s); creature `radius`, `crowdDispersion`, `deckAttackRange`, `aggroRadiusMeters` (m); crew `pdwRange` (m); behavior-node distances (m) and `minGlideSpeed` (kts). Speeds stay in knots. The engine runs in canvas px internally and converts with `metersToPx` where definition values enter. `src/data/migrations.ts` converts older px-based presets / imports / stored trees (snapshots tagged `units: 'metric-v2'`; behavior trees keep `metric-v1`).
* **Navigation**: Waypoint-based pure pursuit steering originated from Behemoth forward bow arrow. Supports Forward (`FWD`) and Reverse (`REV`) transmission gears.

### 2.3 Behavior Tree Runtime (`src/engine/behaviorRunner.ts`)
* Executes hierarchical state-machine behavior trees per creature per tick.
* **Node Types**:
  * **Action**: `approach`, `deal_damage`, `retreat`, `run_away`, `hide`, `wait_idle`, `scatter`, `reform`, `boids_flock`, `split_swarm_groups`, `group_approach_building`, `group_strike_target`, `return_to_swarm`, `charge_orbit`, `short_circuit_drain`, `flock_dissipate_regroup`, `barrel_roll`.
  * **Condition**: `until_dealt_damage`, `until_received_damage`, `until_aggression`, `for_seconds`, `once`, `health_threshold`, `distance_check`, `swarm_size`, `formation_integrity`.
  * **Flow**: `repeat`, `branch_switch`, `state_transition`, `parallel_execute`.
  * **Special**: `swarm_coordination`, `phase_trigger`, `event_listener`.
* Supports dynamic runtime overrides: tunable speeds, durations, speed multipliers, and reactive on-hit branching.

### 2.4 UI Workstations (`src/components/`)
* **Mode 1: Tactical Canvas** (`TacticalCanvas.tsx`): 2D top-down canvas, waypoint plotting, real-time telemetry, threat spawner, combat log.
* **Islands (3D view, visual only)**: `src/engine/worldgen.ts` is a lite port of WorldGen (spec: `WorldGen_islands_biomes_spec.md`): same mulberry32 / UE Perlin / `mapSeeds`, island noise (threshold 0.5) + biome heat map (Polar…Desert intervals) + majority biome per 4-connected group, evaluated only on a 10×10 window of 2.5 km tiles cut from the centre of the original 100×100 map (start tile = world tile [0, 2500) m, its 3×3 ring kept clear), so tiles match the original map for the same index. No 2×2 stamps, water objects or island clusters (they need the full map). Never uses the engine RNG; no collision. `three/islandModels.ts` builds one merged low-poly mesh per island (~0.65–1.05 km across, cliffs 25–200 m) with a look per biome from the Nov 27 2026 concepts. Toolbar: **Islands** toggle + map index (default 5, localStorage); minimap bottom-right. Preview gallery: `Claude outputs/island-preview.html` via the dev server.
* **Mode 2: Behavior Tree Editor** (`behavior/NodeCanvas.tsx`, `NodePropertiesInspector.tsx`): Visual graph node editor to create, connect, inspect, and tune creature AI trees.
* **Mode 3: TTK Matrix** (`TTKMatrix.tsx`): Analytical Time-To-Kill matrix across all weapon/target combinations.
* **Mode 4: Balancing Panel** (`BalancingPanel.tsx`): Live tweaking of weapon attributes, creature stats, crew parameters, and instant JSON/TS export.

---

### 2.5 Relations & Aggression (`src/engine/relations.ts`)
* **Hate Matrix** (`hateMatrix[attacker][target]`, type ids `behemoth` or creature def ids): who attacks whom on sight. Missing entries default to the Behemoth and creatures hating each other, creatures ignoring each other. The Behemoth row filters turret and crew targets. Edited in Balancing → Relations; saved in `saved_presets.json` / `presets.ts`.
* **Aggression** (0–100, start 60): < 40 Retreat (flees; leaves the battle beyond 2× aggro radius), 40–60 Neutral (passive, fights back against its last attacker for 10 s), ≥ 60 Pursue (nearest hated entity in aggro radius, sticky; keeps hunting the Behemoth if hated). Multiplicative reductions: > 60% HP lost → ×0.4 (once); Behemoth outside aggro radius 15 s → ×0.5 (repeats). `aggressionLocked` disables reductions. Live slider per creature on the Tactical canvas.
* **Creature vs creature**: behavior trees steer toward a virtual deck centred on the target creature; attack events become Physical damage (drains: `drainRatePct`% of target max HP/s).
* **Underwater**: submerged entities are targetable; all damage to them is reduced by `combatConfig.underwaterDamageReduction` (default 50%).

## 3. Main Entities & Data Models

### 3.1 The Behemoth (`src/types/combat.ts`)
The centerpiece warship operated by the player/AI.
* **Hull**: `hullHp`, `maxHullHp`, `tilt` (capsizing inclinometer in degrees), `tiltVelocity`, `speed`, `heading`, `gear` (`FWD`/`REV`).
* **Weapon Mounts (`slots: WeaponSlot[]`)**:
  * 2 rows: Port (Row 1) and Starboard (Row 2).
  * Clamped traverse shooting arcs, rotation speeds, ammo capacities, power draw, and reload timers.
* **Building Slots (`buildingSlots: BuildingSlot[]`)**:
  * Modular deck installations categorized as `housing`, `job` (abstracts all on-deck work slots: workshops, factories, …), `service`, or `energy`.
  * Manned by assigned crew; can be damaged, destroyed, or short-circuited/stunned.
* **Crew System (`crewAgents: CrewAgent[]`, `src/engine/crew.ts`)**:
  * Stances: `neutral` (wander deck, scatter if hit), `hide` (shelter inside housing quarters, mitigates direct damage), `attack` (draw Personal Defense Weapons / PDWs to shoot aerial/boarding threats).
  * Crew lethality: Direct strikes, snatch attacks (by aerial predators), and housing shrapnel/penetration.

### 3.2 Damage Rules (`src/engine/math.ts`)
* **Physical** (Nov 26 2026): while Armor HP > 0, each hit is reduced by Armor Class and the rest chips Armor HP (AC 4, 5-dmg round → 1 Armor HP); every Physical hit deals at least 1 (after underwater reduction and AC; beams / clouds excluded). HP is untouched while armor is left; what the reduced hit has beyond the last Armor HP goes to HP. Armor HP 0 = torn down: AC no longer applies, full hits go to HP. Underwater reduction is applied before the AC reduction.
* **Energy**: bypasses Armor Class and the armor pool (no armor wear); reduced by Energy Resistance %.
* **Chemical**: bypasses Armor Class; wears 35% extra into the armor pool; lingering cloud.

### 3.3 Weapon Definitions (`WeaponDef`, UE turret model — `src/engine/weapons.ts`)
* **Cone Radius** (m at 1 m from the muzzle): traverse envelope, half-angle = atan(coneRadius). The turret rotates inside it at `turnSpeed`. Mounts can narrow it further (`slot.rotationCap`, deck protection).
* **Shooting Area** (m): barrel radius — cone width at the muzzle, beam width, spray start width. **Distance** (m, 0 = infinite): max travel. **Detection Range** (m): engagement range.
* **Physical** (`dpp`, `fireRate`): projectiles with uniform ±`spreadDeg`, launched across the barrel width; Line shots despawn at Distance; Arch shells land on a predicted point (`aoe`, `aoeFalloff`).
* **Energy** (`dps`): continuous line beam (width = barrel), damages the first target only; one ammo unit per burst (`fireDuration` / `cooldownDuration`).
* **Chemical** (`dps`): fills the cone trapezoid, damages every target inside, drops lingering clouds (radius `aoe`, `duration`).
* Current presets (UE values): Gatling 5 dpp, 6.5/s, 1000 m/s, ±45°, 300 rounds; Grenade 150 dpp, Arch 750 m/s, AoE 200 m (30% edge falloff), ±45°; Photon beam 150 dps, ±36.9°, 6 s burst / 8 s cooldown, 12 battery blocks. Distance and detection 1200 m. Barrel radius 2 m (assumed).

### 3.4 Creature Threats (`CreatureDef`)
Hostile marine and aerial entities with distinct AI trees, locomotion layers, and resistances:
1. **Thunder Leviarch (`thunder_leviarch`)**:
   * *Role*: Solitary apex hit-and-run bio-titan.
   * *Layer*: Hybrid (submerged stalking $\leftrightarrow$ airborne breach).
   * *Speed*: 20 kts (900 m/s).
   * *Behaviors*: Lemniscate (Figure-8) stalking orbit, vulnerable surface venting ($3.2\text{s}$) vs deep untargetable submersion ($1.5\text{s}$), reactive evasive barrel-roll sprint ($2.0\times$ speed, $1.0\text{s}$ duration).
   * *Attacks*: **Spike Volley** — `spikeCount` (5) × `spikeDamage` (30) Physical, each spike picks a random target among hull + deck buildings (turrets excluded). **Keel Scrape** — tail scrape under the hull, Physical hull damage, no tilt (`scrapeCausesTilt: false`).
   * *Special Logic*: Out-of-range Predictive Apex Intercept pursuit (leads vessel bow along vector if $> 2,000\text{ m}$); anti-deck collision failsafe on dive.
2. **Veilfangs (`veilfangs`)**:
   * *Role*: Micro-swarm harasser (30 units, 30 HP each).
   * *Layer*: Low aerial flying.
   * *Behaviors*: 3-factor Craig Reynolds Boids simulation (separation, alignment, cohesion) anchored to orbit; on-hit panic dissipation (bursts radially away from impact), partitions into 3–5 unit squads to dive-bomb deck (60% crew / 40% building bias), then regroups at $+150^\circ$ opposite orbital sector.
3. **Aetherfin (`aetherfin`)**:
   * *Role*: Orbital energy parasite / disabler ($500\text{ HP}$, $14\text{ kts}$).
   * *Layer*: Aquatic submerged.
   * *Behaviors*: 96% Energy damage absorption; alternates between 18s charging orbit and under-keel short-circuit drain targeting 4 modules simultaneously (4% HP/s drain, 10% stun chance).
4. **Dreadlot (`dreadlot`)**:
   * *Role*: Armored submersible siege ram ($800\text{ HP}$, $500$ Armor pool, AC 15).
   * *Layer*: Aquatic / submerged.
   * *Behaviors*: Heavy ramming mass ($28\text{ mass}$), bull-rushes Behemoth hull to deal catastrophic kinetic impact damage and severe listing/capsizing tilt impulses, followed by standoff disengage.

---

## 4. Key Configuration & Data Files
* `src/data/presets.ts`: Default code-level weapon, creature, building, and crew presets.
* `src/data/saved_presets.json`: Persisted project balance presets, loaded automatically by the application.
* `src/data/behaviorTemplates.ts`: Pre-authored Behavior Tree graphs for each creature.
* `src/engine/measurements.ts`: Canonical scales, conversions (Knots, Game Units, Pixels, Meters, UU/s).
* `src/engine/rng.ts`: Seeded deterministic RNG for the engine.
* `src/data/presets.ts` is regenerated from `saved_presets.json` by the app's save endpoint (`vite.config.ts`) — edit both together.
* `src/utils/documentation.ts`: In-app exportable user documentation markdown.
