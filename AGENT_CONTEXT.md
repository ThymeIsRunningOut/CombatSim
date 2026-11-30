# CombatSim — AI Agent System Context & Knowledge Base
_Last updated: Nov 30 2026. Current balance numbers live in `saved_presets.json` (summary: project doc `claude/BALANCE_current_values.md`); design decisions and change history: `claude/PROPOSAL_ttk_damage_aggression.md`._

## 1. Project Purpose
CombatSim is a real-time, browser-based 2D tactical naval combat simulator and closed-form balancing workbench built with React, TypeScript, TailwindCSS and HTML5 Canvas (Vite), with an optional low-poly 3D view (three.js) over the same engine.
It balances, tests and visualizes asymmetrical engagements between a player-controlled warship (the **Behemoth**) and biological apex predators / swarms (and enemy fleets, currently paused), keeping all units Unreal-friendly (1 UU = 1 cm, 1 m = 100 UU).

Design pillars: rock-paper-scissors weapon counters (each creature has one efficient, one semi-efficient and one inefficient weapon), long fights (efficient 3–4.5 min, semi 5.5–7.5, inefficient 8–12, 12 min hard limit), and simultaneous pressure on hull, deck buildings and crew. Demo roster: **Dreadlot, Aetherfin, Veilfangs**; the **Thunder Leviarch** is in the 4-creature roster. Fleets are paused (Nov 18 2026: focus on creature combat). Creatures move between 8 and 15 kts (Veilfangs excepted), because in the game they are huge.

---

## 2. Architecture & Core Functionality

### 2.1 Simulation Engine (`src/engine/simulation.ts`)
* Fixed-timestep loop at 60 Hz (`dt = 1/60`). All randomness goes through the seeded RNG in `src/engine/rng.ts` (`random()`); `reset()` reseeds, so identical inputs replay identically.
* Projectiles (Line, Arch), hit detection, module damage, armor / HP pools, stun, ship tilt, power grid, crew, creature AI and fleets.
* Power grid: weapons draw `powerDraw` continuously, except continuous weapons (beams, sprays), which draw only while emitting. Overdrive draws `combatConfig.overdrivePowerDraw`. Over capacity → the accumulator trips and weapons stop.
* `engine.activeWeaponId` / `damageSource` identify who deals damage (used for calming, Neutral retaliation and fleet weapon multipliers). Use `withDamageSource()` when applying damage from outside the turret loop.
* Behavior motion constants in `behaviorRunner.ts` scale with `MRS` (= 1 at the 8.25 m/s knot); timers do not scale.

### 2.2 Units, Scale & Navigation (`src/engine/measurements.ts`, `src/engine/navigation.ts`)
* **World tile** 2.5 km (250,000 UU); sub-grid = tile / 3 (833 m). Canvas: 1 px ≈ 1.923 m (1 m ≈ 0.52 px); tile = 1,300 px.
* **Behemoth** sim footprint 505 × 130 m (50,500 × 13,000 UU, ≈ 263 × 68 px). The 3D model draws the concept's 505 × 184 m and stretches deck-local lateral positions by `LATERAL_SCALE` (184/130).
* **Knot** = 8.25 m/s = 825 UU/s = 4.29 px/s. Behemoth 10 kts cruise, 15 kts Overdrive; speed cap × `fleets.speedMultiplier()` (fleet slows, engine damage).
* **Units (metric-v2)**: definitions are authored in metric — weapon `distance` / `detectionRange` / `shootingArea` / `aoe` (m), `coneRadius` (m at 1 m), `projectileSpeed` (m/s); creature `radius`, `crowdDispersion`, `deckAttackRange`, `aggroRadiusMeters`, `retreatDistanceM` (m); crew `pdwRange` (m); behavior-node distances (m). Speeds stay in knots. The engine runs in px and converts with `metersToPx`. `src/data/migrations.ts` converts older px presets (`units: 'metric-v2'`).
* **Orientation**: the bow is the pointed end with the two round towers; the stern is the end with the unit parking pad and the bridge tower. Positive tilt = starboard down.
* **Weapon mount pose**: `weaponSlotLocalPose(slot, vesselWidth)` is the single source for mount position (deck-local px, +x = bow, +y = starboard) and default facing (port 270°, starboard 90°, aft 180°). Side mounts sit on the grey sponson bays, 2 per bay (`SIDE_MOUNT_POSITIONS_X` 0.3246 / 0.3707 / 0.5511 / 0.6413 from the stern, lateral 0.752 × half-beam); aft mounts on the stern tip (`AFT_MOUNT_POSITION_X` 0.034, lateral 0.224 × half-beam).
* **Building slots**: `buildingSlotLocalPose` — 8 slots on the flight deck (4 columns over 0.307–0.812 of the hull length from the stern; `misc_a` port / `misc_b` starboard at 0.3 × half-beam).
* **Navigation**: waypoint pure-pursuit steering from the bow, `FWD` / `REV` gears, turn rate 15 °/s. Auto Nav (observation aid): `circle` (laps a circle one tile across) or `escape` (re-plots away from creatures every 10 s).

### 2.3 Behavior Tree Runtime (`src/engine/behaviorRunner.ts`)
* Executes hierarchical state-machine behavior trees per creature per tick (not used by fleets).
* **Node types** — Action: `approach`, `deal_damage`, `retreat`, `run_away`, `hide`, `wait_idle`, `scatter`, `reform`, `boids_flock`, `split_swarm_groups`, `group_approach_building`, `group_strike_target`, `return_to_swarm`, `charge_orbit`, `short_circuit_drain`, `flock_dissipate_regroup`, `barrel_roll`. Condition: `until_dealt_damage`, `until_received_damage`, `until_aggression`, `for_seconds`, `once`, `health_threshold`, `distance_check`, `swarm_size`, `formation_integrity`. Flow: `repeat`, `branch_switch`, `state_transition`, `parallel_execute`. Special: `swarm_coordination`, `phase_trigger`, `event_listener`.
* One-paragraph description per node type: `src/data/nodeHelp.ts` (`NODE_DESCRIPTIONS`, typed against `BehaviorNodeType`), shown in the node inspector.
* Node `damage` overrides the creature's `strikeDamageRate` (0 / empty falls back). Thresholds in `until_aggression` / `branch_switch` default to the creature's Pursue threshold.
* **Dreadlot ram cycle** (`approach` → `distance_check` → `deal_damage` → `retreat`): cruise in, line up beside the nearest flank (`chargeWindup`), dash (`ramBurstSpeed`) and ram on contact; the impact halves its speed and it dives; the `retreat` node then **slides under the keel** to the opposite side (deck-local, at least cruise speed; state `slideNodeId` / `slideSide` / `slidePhase`), surfaces once clear of the far side and swims straight out to the retreat distance, so rams alternate port / starboard. Loop ≈ 18 s.

### 2.4 UI Workstations (`src/components/`)
* **Tactical** (`TacticalCanvas.tsx`): 2D top-down canvas; **2D / 3D** toggle; Follow camera; Islands; tile / sub-grid / range-ring / UE overlays; zoom; creature spawner (replace or "+" add) and fleet spawner; live strip per creature / fleet (state, target, aggression slider); deck-event toasts; Behemoth HUD (`BehemothHUD.tsx`: hull, tilt, crew & stance, accumulator, mounts, deck loadout presets); combat log; speed presets 0 / 2 / 5 / 8 / 10 / 15 kts; Auto Nav.
* **3D view** (`three/Tactical3DView.tsx`): pure renderer over the same engine — never ticks or mutates the sim. Low-poly models (`three/lowpoly.ts`, `behemothModel.ts`, `creatureModels.ts`, `buildingShapes.ts`), semi-transparent water, firing cones, aggro rings, route line. Heights are visual only (flying 45 m, breach apex 140 m, max depth 35 m).
* **Islands (3D, visual only)**: `src/engine/worldgen.ts` is a lite port of WorldGen (spec `WorldGen_islands_biomes_spec.md`): mulberry32 / UE Perlin / `mapSeeds`, island noise (threshold 0.5), biome heat map, majority biome per 4-connected group, on a 10 × 10 window of 2.5 km tiles from the centre of the original 100 × 100 map (start tile and its 3 × 3 ring kept clear). Never uses the engine RNG; no collision. `three/islandModels.ts` builds one merged mesh per island. Toolbar Islands toggle + map index; minimap. Preview: `Claude outputs/island-preview.html`.
* **AI Tree** (`behavior/NodeCanvas.tsx`, `NodePropertiesInspector.tsx`): visual graph editor; the inspector shows the node type and its description under the header.
* **Tuning** (`BalancingPanel.tsx`): weapons, creatures (incl. waves, aggression, barrier, tilt, drain, crew attack interval), buildings, crew & deck defense, Relations (Hate Matrix, underwater reduction, Overdrive draw, AoE hull safety), Fleets (`FleetEditor.tsx`); save to project file / export / import JSON; side panels with the live TTK matrix and Headless runs. Every stat has a click-to-open "?" (`StatHelp.tsx`, texts in `src/data/statHelp.ts`, keys `weapon.*`, `creature.*`, `building.*`, `crew.*`, `combat.*`).
* **TTK** (`TTKMatrix.tsx`): see 2.7.
* **Docs** button (`Navbar.tsx` → `src/utils/documentation.ts`): downloads the user guide; node, stat, weapon and creature sections are generated from `nodeHelp.ts`, `statHelp.ts` and the presets.
* **Unreal export** (`UnrealExportModal.tsx`, `src/engine/unrealExport.ts`).

### 2.5 Relations & Aggression (`src/engine/relations.ts`)
* **Hate Matrix** (`hateMatrix[attacker][target]`, ids `behemoth`, creature def ids, fleet species ids). Missing entries: the Behemoth and every creature / fleet hate each other; creatures and fleets ignore each other. Runtime ids via `engine.hateIdOf(c)`.
* **Creature aggression** (0–100): start `aggressionStart` (default `CREATURE_AGGRESSION_START` 80; Dreadlot 100). Bands `CREATURE_AGGRESSION_THRESHOLDS`: **< 30 Retreat**, **30–50 Neutral** (passive; fights back against its last attacker for 10 s), **≥ 50 Pursue** (nearest hated entity in aggro radius, sticky). Per-creature `neutralThreshold` / `pursueThreshold` override. No ferocity: attack rate doesn't depend on aggression.
  * **Calming** (in range only): not hit by a Behemoth weapon for `calmDelay` (60 s) → −`calmRatePerMin` (10) / min. Any turret hit counts — armor-only, stopped by AC, or blocked by a barrier — and crew PDW hits too (`pdwHitThisTick`).
  * **Out of range**: every `interestCooldown` (15 s) outside the aggro radius → −`OUT_OF_RADIUS_AGGRESSION_DROP` (5) (= −20 / min). Never stacks with calming.
  * **Retreat at 85% HP lost** (`CREATURE_RETREAT_HP_LOSS`): aggression drops below the Neutral threshold; the creature leaves (`retreatMode` `leave`: despawns beyond `retreatDistanceM`, default 2 × aggro radius). A drive-off counts as a win. Swarms: HP covers all waves.
  * Taking damage does not raise creature aggression (GDD). `aggressionLocked` freezes the meter (live slider still works; used for pure kill-time tests).
* **Fleet aggression** (unchanged): start 60, 40 / 60 bands, +0.25 per 1% HP lost, ×0.4 at `routLossFraction` ships lost, ×0.5 per 15 s out of radius.
* **Creature vs creature**: trees steer toward a virtual deck centred on the target creature; attack events become Physical damage.

### 2.6 Fleets (`src/engine/fleets.ts`, `FleetSystem` at `engine.fleets`) — paused
* `FleetSpeciesDef` (form, behavior, aggression, ship types) + `FleetFactionDef` (per-ship-type overrides, weapons). Defaults `src/data/fleetSeed.ts`; live values in `saved_presets.json` (`fleetSpecies` / `fleetFactions`). Each ship / boarder / craft is a `CreatureRuntimeInstance` with `fleetId` / `fleetRole` and a synthesized def `fleet:<factionId>:<shipTypeId>`; `FleetSystem.update()` drives them. Not run in benchmark mode.
* Weapons: cannon, beam, dot, pulse, melee, boarding, fireship, ram; Tier 2 effects (slow, system shutdown, crew area damage, tilt, pacify, barrier, regen). Engine system: `engineHp` 1500, speed cap 0.35 + 0.65 × engine share. Ship `weaponMultipliers` (fleets only — creatures get no per-weapon multipliers by design).

### 2.7 TTK tools (`src/engine/analytics.ts`, `measuredMatrix.ts`, `headless.ts`)
* **Formula** (default tab): analytic one-turret estimate with behaviour factors (counts every swarm wave); per-column ratio bands (Efficient ≤ 1.3 × fastest, Semi ≤ 3 ×). A rough preview — it can't follow ramming, sailing or dodging well. Becomes "Predicted" once calibrated by measured runs.
* **Measured** (reference): the real sim run headless — ALL-<weapon> deck (5 mounts: `port_0`, `port_3`, `starboard_0`, `starboard_3`, `aft_0`), 8 seeds, 900 s cap, Behemoth **sailing a slow circle** (`MEASURED_SPEED_KTS` 5, `MEASURED_TURN_DEG_PER_S` 1, direction alternating by seed; a stationary ship let creatures sit in a single mount's arc). Fixed bands `DEFAULT_TTK_THRESHOLDS`: **Efficient ≤ 300 s, Inefficient > 465 s**. Option **Keep deck alive (pure TTK)** restores buildings and mounts every tick (`keepDeckAlive`). Method version is part of the fingerprint, so results from an older method show as stale. Each run also stores `MEASURED_RULES_VERSION` (measuredMatrix.ts): **bump it whenever a code change alters kill times without changing any stat** (damage rules, behavior runtime, aggression). Runs from another rules version are greyed out with a "Re-run needed" banner and are ignored by the Predicted calibration.
* **Headless runs** panel: `runHeadless(setup, { creatureId, slots, seed, maxSeconds, fightToDeath, turnDegPerSec?, speedKts?, keepDeckAlive? })` (the panel itself runs stationary). Hull never sinks in headless runs (damage is measured over the whole fight).

---

## 3. Entities & Rules

### 3.1 The Behemoth (`src/types/combat.ts`)
* **Hull** `hullHp` / `maxHullHp` 1000, `tiltAngle` (capsize at 35°), `speed`, `heading`, `gear`. **Engine** 1500 (fleet weapons).
* **Weapon mounts** (`slots`): Port 4, Starboard 4, Aft 2 (`aft_0` / `aft_1`, empty by default); 250 HP each; cones, turn speed, ammo, reload, power. Deck loadout presets (`deckPresets`, e.g. STANDARD, FLAK-WALL, …) in the HUD.
* **Building slots**: 8 on the flight deck; categories `housing`, `job`, `service`, `energy`; 100–240 HP; crew assigned; can be damaged, destroyed (then can't be damaged further), stunned or drained.
* **Crew** (`crewAgents`, `src/engine/crew.ts`): 50 × 20 HP, confined to the flight deck. Stances: `neutral` (wander / work, scatter when hit), `hide` (shelter in housing; can still be hurt by `hurtHiddenChance`; ejected if the housing collapses), `attack` (PDWs: `pdwDamage`, `pdwRange`, `pdwFireRate`; Physical hits). A hierarchical crew state machine (Out of Combat / Dangerous Event / In Combat) is being designed (Nov 30 2026).
* **Crew losses**: strike damage on crew builds up in `crewDamagePool`; one crewmember dies per `crewMemberHp` (20) accumulated (no more "at least one death per strike"). Creatures that attack crew make deck crew attacks every `crewAttackInterval` s (default 1 / `crewConfig.damageFrequency`); flying crew attackers can snatch (40%).

### 3.2 Damage Rules (`src/engine/math.ts` → `calculateDamageAgainstCreature`)
* **Physical** (projectiles, shells, PDW, strikes): first the underwater reduction (`combatConfig.underwaterDamageReduction`, 0.65), then, **while Armor HP > 0**, minus Armor Class; the rest chips Armor HP. HP is untouched while armor is left; the part of the hit beyond the last Armor HP carries over to HP. Armor HP 0 = torn down: AC no longer applies. **Every discrete Physical hit deals at least 1** (`discreteHit`; `applyDamageToCreature` passes `barrierCost >= 1`, so drains, fleet DoT and beam ticks have no minimum).
* **Energy**: ignores AC and armor (no wear), × (1 − Energy Resistance), and the underwater reduction.
* **Chemical**: bypasses AC; wears 35% extra into armor; lingering cloud.
* **Power Barrier** (creatures with `barrierCharges`): raised when hit; 1 charge per projectile / 1 s of beam; drops when charges run out or after `barrierDuration` (0 = until spent); `barrierCooldown` while down.
* **AoE hull safety** (`combatConfig.aoeHullSafety`): shells / clouds hold fire when the blast would reach the Behemoth.
* Creature / fleet damage to the Behemoth goes straight to hull / building / engine HP (no hull armor). Destroyed buildings can't be damaged or destroyed again; swarm strikes on a destroyed target fall back to a living building.

### 3.3 Weapons (`WeaponDef`, UE turret model — `src/engine/weapons.ts`)
* **Cone Radius** (m at 1 m): traverse envelope, half-angle = atan(coneRadius) (1.0 = ±45°); optional `airConeRadius` vs flying targets. **Shooting Area** = barrel radius (beam width / spray start / muzzle spread). **Distance** (0 = infinite), **Detection Range**.
* **Physical** (`dpp`, `fireRate`, ±`spreadDeg`): Line shots despawn at Distance; Arch shells land on a predicted point (`aoe`, `aoeFalloff`).
* **Energy** (`dps`): continuous beam; `pierceCount` targets per beam (only matters vs swarms); optional `oneTargetPerBurst`; ammo per burst.
* **Chemical** (`dps`): fills the cone, hits everything inside, lingering clouds (`aoe`, `duration`).
* RPS intent: **Gatling** (5 dpp, fast) — swarms and the Leviarch; **Photon** (100 dps beam) — the armored Dreadlot (ignores armor); **Grenade** (50 dpp, 300 m/s arch, 60 m AoE, turn 10 °/s) — the Aetherfin. Values: `saved_presets.json` → `weapons`.

### 3.4 Creatures (`CreatureDef`) — values in `saved_presets.json` → `creatures`
1. **Dreadlot** (`dreadlot`, demo): armored submersible siege ram; 11 kts, radius 70 m. Ram cycle in 2.3 (alternating sides; ram 25, enraged heavy ram 34; tilt 10–15° per ram). Efficient: Photon · Semi: Grenade · Inefficient: Gatling (AC 4 → 1 armor per round).
2. **Aetherfin** (`aetherfin`, demo): energy parasite; 12 kts; `pursueStyle: orbit_drain` — charging orbit (18 s) alternating surface / depths, then latches alongside the hull and drains 4 buildings / mounts (`drainRatePct` % max HP/s, 10% stun for 10 s); missing targets drain Behemoth systems (hull). High energy resistance. Efficient: Grenade · Semi: Gatling · Inefficient: Photon.
3. **Veilfangs** (`veilfangs`, demo): aerial swarm; 20 kts; **waves** (`waveCount` 3 × `quantity` 115 bats, next wave at `waveTriggerPct` 50% alive; new waves fly in from the spawn ring; HP / armor pools cover all waves). Boids flocking, panic scatter on hit, squads dive at buildings and crew (squad strike damage split among the squad, `crewAttackChance` 20%), regroup opposite. Dodge 70%. Efficient: Gatling · Semi: Grenade · Inefficient: Photon.
4. **Thunder Leviarch** (`thunder_leviarch`, 4-creature roster): hit-and-run apex; 14.5 kts; figure-8 stalking, breaches over the deck; Spike Volley (`spikeCount` × `spikeDamage` on buildings, `spikeHullDamage` on the hull), Keel Scrape (node damage, no tilt), barrel roll; Power Barrier 6 charges with a 4 s cap; dodge 95%. Efficient: Gatling · Semi: Photon · Inefficient: Grenade.

---

## 4. Key Files
* `src/data/saved_presets.json`: persisted balance (weapons, creatures, buildings, crew, Hate Matrix, combat config, fleets, deck presets, behavior trees). Loaded on page load; **the running app autosaves the whole file 2 s after any UI change**, so an app open with older values overwrites edits made on disk — reload it first.
* `src/data/presets.ts`: code-level defaults, regenerated from `saved_presets.json` by the save endpoint (`vite.config.ts`) — edit both together. Behavior trees live in `saved_presets.json` → `behaviorTrees` and `src/data/behaviorTemplates.ts` (keep in sync).
* `src/data/statHelp.ts`, `src/data/nodeHelp.ts`: help texts (Tuning "?" and node inspector).
* `src/data/fleetSeed.ts`, `src/data/deckPresetsSeed.ts`, `src/data/migrations.ts`.
* `src/engine/measurements.ts` (scales), `rng.ts`, `weapons.ts`, `math.ts` (damage rules), `relations.ts` (Hate Matrix, aggression constants), `crew.ts`, `fleets.ts`, `analytics.ts` (formula TTK, bands), `measuredMatrix.ts`, `headless.ts`, `worldgen.ts`, `unrealExport.ts`.
* `src/utils/documentation.ts`: in-app user guide (Docs button).
