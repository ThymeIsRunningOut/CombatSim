/**
 * Behemoth Combat Simulator — user guide (Docs button in the navbar).
 *
 * Static sections describe controls, scale and rules. The weapon / creature tables, the node encyclopedia and the
 * stat glossary are generated from the presets, src/data/nodeHelp.ts and src/data/statHelp.ts, so they follow the
 * simulator instead of going stale. Last reviewed: Nov 30 2026.
 */
import { DEFAULT_WEAPONS, DEFAULT_CREATURES } from '../data/presets';
import { NODE_DESCRIPTIONS } from '../data/nodeHelp';
import { STAT_HELP } from '../data/statHelp';
import { CreatureDef, WeaponDef } from '../types/combat';
import { BehaviorNodeType } from '../types/behavior';

const NODE_GROUPS: Array<{ title: string; types: BehaviorNodeType[] }> = [
  { title: 'Action nodes (blue)', types: ['approach', 'deal_damage', 'retreat', 'run_away', 'hide', 'wait_idle', 'scatter', 'reform', 'boids_flock', 'split_swarm_groups', 'group_approach_building', 'group_strike_target', 'return_to_swarm', 'charge_orbit', 'short_circuit_drain', 'flock_dissipate_regroup', 'barrel_roll'] },
  { title: 'Condition nodes (yellow)', types: ['until_dealt_damage', 'until_received_damage', 'until_aggression', 'for_seconds', 'once', 'health_threshold', 'distance_check', 'swarm_size', 'formation_integrity'] },
  { title: 'Flow nodes (green)', types: ['repeat', 'branch_switch', 'state_transition', 'parallel_execute'] },
  { title: 'Special nodes (purple)', types: ['swarm_coordination', 'phase_trigger', 'event_listener'] },
];

const STAT_GROUPS: Array<{ title: string; prefix: string }> = [
  { title: 'Weapons', prefix: 'weapon.' },
  { title: 'Creatures', prefix: 'creature.' },
  { title: 'Buildings', prefix: 'building.' },
  { title: 'Crew', prefix: 'crew.' },
  { title: 'Combat settings', prefix: 'combat.' },
];

const code = (s: string) => '`' + s + '`';
const cell = (s: string) => s.replace(/\|/g, '\\|');
const num = (v: number | undefined, unit = '') => (v === undefined || v === null ? '—' : `${v}${unit}`);

function weaponTable(weapons: WeaponDef[]): string {
  const rows = weapons.map((w) => {
    const dmg = w.damageType === 'Physical' ? `${w.dpp} per hit` : `${w.dps} dps`;
    const burst = `${w.fireDuration ?? '—'} s / ${w.reloadTime ?? '—'} s`;
    const special = [
      w.trajectory === 'Arch' ? 'arching shell' : null,
      w.aoe ? `AoE ${w.aoe} m` : null,
    ].filter(Boolean).join(', ') || '—';
    return `| **${cell(w.name)}** | ${w.damageType} | ${dmg} | ${w.damageType === 'Physical' ? `${w.fireRate}/s` : 'beam'} | ${burst} | ${w.damageType === 'Energy' ? 'instant' : num(w.projectileSpeed, ' m/s')} | ${num(w.turnSpeed, ' °/s')} | ${num(w.distance, ' m')} | ${special} |`;
  });
  return ['| Weapon | Type | Damage | Rate | Burst / recharge | Shot speed | Turn speed | Range | Special |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |', ...rows].join('\n');
}

function creatureTable(creatures: CreatureDef[]): string {
  const rows = creatures.map((c) => {
    const units = c.quantity > 1 ? `${Math.max(1, c.waveCount ?? 1)} × ${c.quantity}` : '1';
    return `| **${cell(c.name)}** | ${units} | ${c.hp}${c.quantity > 1 ? ' each' : ''} | ${c.physicalArmor} | ${c.armorClass} | ${Math.round(c.energyResistance * 100)}% | ${c.movementSpeed} kts | ${num(c.aggroRadiusMeters, ' m')} | ${c.aggressionStart ?? 80} | ${c.dodgeChance ? Math.round(c.dodgeChance * 100) + '%' : '—'} |`;
  });
  return ['| Creature | Units | HP | Armor HP | AC | Energy res. | Speed | Aggro radius | Start aggression | Sidestep |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |', ...rows].join('\n');
}

function nodeEncyclopedia(): string {
  return NODE_GROUPS.map((g) => [
    `### ${g.title}`, '',
    '| Node | What happens |', '| :--- | :--- |',
    ...g.types.map((t) => `| ${code(t)} | ${cell(NODE_DESCRIPTIONS[t])} |`),
  ].join('\n')).join('\n\n');
}

function statGlossary(): string {
  return STAT_GROUPS.map((g) => {
    const entries = Object.entries(STAT_HELP).filter(([k]) => k.startsWith(g.prefix));
    return [`### ${g.title}`, '', '| Stat | Meaning |', '| :--- | :--- |',
      ...entries.map(([k, v]) => `| ${code(k.slice(g.prefix.length))} | ${cell(v)} |`)].join('\n');
  }).join('\n\n');
}

export function generateDocumentationMarkdown(weapons: WeaponDef[] = DEFAULT_WEAPONS, creatures: CreatureDef[] = DEFAULT_CREATURES): string {
  return `# Behemoth Combat Simulator — User Guide

The **Behemoth Combat Simulator** prototypes and balances naval combat between the **Behemoth** (a modular warship) and huge sea creatures before the numbers go into the game. All units are Unreal-friendly (1 UU = 1 cm).

Design goals the numbers are tuned to:
- **Rock-paper-scissors weapons**: against each creature one weapon is efficient, one semi-efficient and one inefficient.
- **Long fights**: efficient deck 1.5–2.25 min, semi-efficient 2.75–3.75 min, inefficient 4–6 min (6 min hard limit).
- **Three pressure points**: hull (sinking and capsizing), deck buildings, and crew.
- **Demo roster**: Dreadlot, Aetherfin, Veilfangs. The Thunder Leviarch is in the full 4-creature roster. Enemy fleets exist but are paused.

---

## Table of contents
1. Workstations
2. Tactical canvas controls
3. World scale & measurements
4. Combat rules
5. Aggression
6. Creatures
7. Weapons & the deck
8. Crew & buildings
9. TTK matrix & measuring
10. Behavior tree nodes
11. Stat glossary
12. Hotkeys

---

## 1. Workstations
- **Radar (Tactical)**: live combat. 2D top-down view or a low-poly **3D** view of the same simulation (toggle in the top-left). Spawn creatures and fleets, steer the ship, watch the log and the Behemoth HUD.
- **AI Tree**: visual behavior-tree editor per creature. Click a node: the inspector shows what the node does, then its settings.
- **Tuning**: every number in the sim, with a small **?** next to each stat that explains it (click to open, click outside or Esc to close). Tabs: Weapons, Creatures, Buildings, Crew & Deck Defense, Relations (who attacks whom, underwater damage, Overdrive power, area-weapon hull safety), Fleets. Save to the project file, export or import JSON. The live TTK matrix and headless runs sit beside it.
- **TTK**: time-to-kill matrix for every weapon against every creature (section 9).
- **Docs**: downloads this guide.

## 2. Tactical canvas controls
- **Add a waypoint**: hold **N** (or W) and left-click. The ship steers from its bow along the route.
- **Rebuild the route**: hold **Shift + N** and left-click; clears the old route and starts a new one (gear resets to FWD unless the first point is astern).
- **Speed**: presets 0 / 2 / 5 / 8 / 10 / 15 kts. 10 kts is cruise, 15 kts is **Overdrive** (draws extra power; production powers down). Gear FWD / REV.
- **Auto Nav** (observation aid): **Circle** laps a circle one world tile across; **Escape** re-plots a route away from the creatures every 10 s. Plotting a waypoint or a full stop turns it off.
- **Full stop**: **F**. **Recenter camera**: **R**. **Pan**: right-mouse drag. **Zoom**: mouse wheel or the zoom buttons. **Follow** keeps the camera on the ship.
- **Overlays**: world tiles, sub-grid, range rings, UE (cm) readouts, Islands (3D view, visual only).
- **Spawning**: pick a creature to replace the current one, or "+" to add another. Each live creature has a strip with its state, target and an **aggression slider**.
- **Deck HUD**: hull, tilt, crew count and status, accumulator (power), the weapon mounts, and **deck loadout presets** (e.g. STANDARD, FLAK-WALL, POINT-DEFENSE).

## 3. World scale & measurements

| Measure | Value | Unreal units |
| :--- | :--- | :--- |
| World tile | 2.5 km | 250,000 UU |
| Sub-grid square | 833 m (tile / 3) | 83,333 UU |
| Behemoth (sim footprint) | 505 × 130 m | 50,500 × 13,000 UU |
| 1 knot | 8.25 m/s | 825 UU/s |
| Behemoth cruise / Overdrive | 10 / 15 kts | 8,250 / 12,375 UU/s |

At 10 kts the ship covers about 2 tiles a minute. Creatures move between 8 and 15 kts (they are huge); the Veilfangs swarm is faster.

## 4. Combat rules
- **Physical hits** (bullets, shells, crew rifles, creature strikes): a submerged target takes 65% less first. Then, **while the target still has armor**, its **Armor Class** is subtracted and the rest chips the **armor pool**. Health is only hit once the armor is gone; after that AC no longer applies. **Every hit deals at least 1.**
- **Energy (beams)**: ignore Armor Class and armor; reduced by **Energy Resistance** (and by 65% under water).
- **Chemical (spray clouds)**: hit everything inside, ignore Armor Class, wear armor faster.
- **Power Barrier** (Leviarch): raised when hit; each projectile or second of beam spends a charge; drops when the charges run out or after its time cap.
- **Area-weapon hull safety**: shells hold fire when the blast would reach the Behemoth.
- **Damage to the ship** goes straight to hull, building or mount health. A destroyed building can't be damaged further.
- **Crew losses**: strike damage on crew builds up, and one crewmember dies per 20 damage.

## 5. Aggression
Every creature has an aggression meter from 0 to 100. It starts at **80** (Dreadlot **100**).
- **≥ 50 Pursue**: hunts the nearest enemy in its aggro radius.
- **30–50 Neutral**: passive, but fights back against whoever hit it last.
- **< 30 Retreat**: leaves the fight.

What lowers it:
- **Not being hit while the ship is in range**: after 60 s, −10 per minute. Any turret hit (even one that only chips armor or is stopped by a barrier) and any crew rifle hit resets the clock.
- **The ship out of range**: −5 every 15 s (−20 per minute). The two never stack.
- **Badly wounded**: at **85% health lost** the creature retreats. Driving a creature off counts as a win.

Taking damage does not make a creature angrier. Fleeing slow creatures is a valid escape (about 4–5 minutes at cruise); the Veilfangs are faster than the ship.

## 6. Creatures

${creatureTable(creatures)}

- **Dreadlot** (demo): armored siege ram. Lines up beside the nearest flank, dashes and rams the hull (tilts the ship 10–15°), then **slides under the keel**, surfaces on the far side and comes back from there, so rams alternate port and starboard. Enraged phase: heavier ram. Best counter: Photon (beams ignore its armor). Inefficient: Gatling (only 1 damage per round on its armor).
- **Aetherfin** (demo): energy parasite. Circles the ship charging (diving in and out), then latches alongside the hull and drains several buildings or weapon mounts at once, with a chance to stun them. Shrugs off most beam damage. Best counter: Grenade Launcher. Inefficient: Photon.
- **Veilfangs** (demo): flying swarm that arrives in **waves**; the next wave flies in when the current one is half gone. Flocks around the ship, scatters when hit, and sends squads diving at buildings and crew. Best counter: Gatling. Inefficient: Photon (its beam only passes through a bat or two).
- **Thunder Leviarch** (full roster): hit-and-run apex. Stalks in a figure-8, breaches over the deck to fire spike volleys at buildings and the hull, scrapes the keel with its tail, sidesteps most slow shells, and Dodges (a short circling dash) when a heavy hit lands. Best counter: Gatling. Inefficient: Grenade Launcher.

## 7. Weapons & the deck

${weaponTable(weapons)}

- **Mounts**: 4 on the port side, 4 on starboard (on the grey sponson bays), 2 on the stern (empty by default). Each mount turns inside its **cone** (Cone Radius 1.0 = ±45° from facing straight out) and has 500 HP.
- **Power**: every weapon draws power; beams and sprays only while firing. Too much draw trips the grid and the guns stop.
- Weapon values above come from the saved presets; open **Tuning → Weapons** for the live numbers.

## 8. Crew & buildings
- **Crew**: 50 crewmembers, 100 HP each, on the flight deck. No stance buttons: when no creature is hunting the ship, crew wander the deck. In combat, crew you **engage** (each spends one Personal Defence Kit charge from their workplace or housing, good for one fight) shoot rifles at creatures near the deck; other crew with housing hide there (they take no damage while it stands, and come out onto the deck if it collapses); crew without housing run around the deck, away from creatures.
- **Weapon crew**: every weapon has one crew slot, which counts as that person's workplace, and **doesn't fire without someone assigned**. New weapons take a free crew member automatically, Defence first. The weapon keeps firing while its gunner shelters at home; if the gunner dies it stops until you assign someone, and if they pick up a PDW it stops until combat ends.
- **Specializations**: 15% of crew have one, split evenly over four. Only **Defence** matters in combat: +25% damage on the weapon they crew and on their PDW, before armor.
- **Storm** (main menu **Start Storm**): every crew member with housing shelters there, even armed crew in combat; they come back out when the storm ends.
- **Creature attacks on crew**: squads and strikes on crew, plus deck attacks every few seconds per creature (set per creature: "Deck crew attack every").
- **Buildings**: 8 slots on the flight deck — housing, jobs (workshops, factories, plants, labs), services (mess, medical, training, social) and energy (generators, reactors). 500 HP each; destroyed buildings stop working.

## 9. TTK matrix & measuring
- **Formula** (default): a quick one-turret estimate. Colours compare each weapon with the fastest one for that creature. Good for a first look; it can't follow behaviors like ramming or dodging well.
- **Measured** (the reference): runs the real simulation — the ALL-<weapon> deck on the weapon grid (9 Gatlings, or 4 Photons / 4 Grenade Launchers: one or two per side bay), 8 seeds, up to 7.5 minutes, with the ship sailing a slow circle (5 kts, turning 1°/s) to stand in for the player's navigation. Fixed bands: **Efficient ≤ 150 s**, **Inefficient > 233 s**. A switch picks the weapon crew: **No specialization** (the baseline the bands are balanced on), **Average** (2 Defence crew on random weapons) and **All specialized** (Defence on every weapon); the last two show the % change and any band change. **Keep deck alive** measures pure kill time (creatures can't burn out mounts).
- **Headless runs** (beside Tuning): batches of real fights per creature and deck, with hull / building / crew damage.

## 10. Behavior tree nodes
Each creature's AI is a tree of states and nodes. Outputs: next, true / false, or parallel branches.

${nodeEncyclopedia()}

## 11. Stat glossary
The same texts as the **?** buttons in Tuning.

${statGlossary()}

## 12. Hotkeys

| Input | Action |
| :--- | :--- |
| **N** (or W) + left click | Add a waypoint |
| **Shift + N** + left click | Rebuild the route from the click |
| **F** | Full stop |
| **R** | Recenter the camera on the Behemoth |
| Right-mouse drag | Pan the camera |
| Mouse wheel | Zoom |
| **Cmd + S** / **Ctrl + S** | Save the balance to the project files |
| **Esc** | Close a stat help popover |

---
*Generated by the Behemoth Combat Simulator.*
`;
}

/**
 * Initiates a browser download of the complete Markdown documentation file.
 */
export function downloadDocumentation(): void {
  try {
    const markdownContent = generateDocumentationMarkdown();
    const blob = new Blob([markdownContent], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `combatsim-documentation-${new Date().toISOString().split('T')[0]}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error('Failed to download simulator documentation:', error);
  }
}
