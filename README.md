# Behemoth Combat Simulator (CombatSim)

A real-time 2D/3D combat simulator and balancing workbench for asymmetrical naval combat: the **Behemoth** (a modular warship with weapon mounts, deck buildings and crew) against huge sea creatures. Numbers are tuned here first, then moved into the game. Units are Unreal-friendly (1 UU = 1 cm, real seconds, metric speeds).

> Full user guide: click **Docs** in the app (it is generated from the live presets, so tables are always current). Agent / engineer notes: `AGENT_CONTEXT.md`. Behavior-node reference: `behavior_node_system_docu….pdf`.

---

## Quick start

**From Finder (no terminal):** open the `CombatSim` folder and double-click **`Start-Simulator.command`** (or **`Launch CombatSim.command`**). It starts the local server and opens `http://localhost:5173/`.
If macOS blocks the script the first time, Control-click it → **Open** → confirm.

**From a terminal:**
```bash
cd /path/to/CombatSim
npm install      # first time only
npm run dev      # opens on http://localhost:5173/
```

---

## Workstations

| Mode | What it is for |
| :--- | :--- |
| **Radar (Tactical)** | Live combat in a 2D top-down view or a low-poly 3D view. Spawn creatures, steer the ship with waypoints and speed presets (0–15 kts, 15 = Overdrive), Auto Nav (circle / escape), deck loadout presets, crew panel (Combat / Calm / Storm status), combat log. |
| **AI Tree** | Visual behavior-tree editor per creature. Each node shows a short description of what it does in the inspector. |
| **Tuning** | Every stat for weapons, creatures, buildings, crew, relations and fleets. Click the **?** next to a stat for an explanation. Save to the project files (Cmd/Ctrl + S), export / import JSON. Includes headless batch runs. |
| **TTK** | Time-to-kill matrix, every weapon vs every creature: a quick **Formula** estimate, or **Measured** from real simulated fights. |

Main hotkeys: **N** + click add waypoint · **Shift + N** + click rebuild route · **F** full stop · **R** recenter · right-drag pan · wheel zoom.

---

## Combat model in short

- **Kill-time targets** (5 mounts of one weapon): efficient 3–4.5 min, semi-efficient 5.5–7.5 min, inefficient 8–12 min (12 min hard limit).
- **Physical hits**: −65% if the target is submerged, then, while armor remains, Armor Class is subtracted and the rest chips the armor pool. Health is hit only once the armor is gone. Minimum 1 damage per hit.
- **Energy beams** ignore armor and AC, reduced by Energy Resistance. **Chemical** sprays hit everything in the cloud.
- **Aggression** 0–100 (starts at 80, Dreadlot 100): ≥ 50 pursue, 30–50 neutral (fights back), < 30 retreat. Drops when the ship stops shooting it (after 60 s, −10/min) or leaves its range (−5 per 15 s); the two never stack. Retreats at 85% health lost. Driving a creature off counts as a win.
- **Three pressure points**: hull (rams and tilt / capsize risk), deck buildings, crew.

## Creatures and their counters

| Creature | Role | Efficient | Semi | Inefficient |
| :--- | :--- | :--- | :--- | :--- |
| **Dreadlot** | Armored siege ram; rams the flank, slides under the keel, rams the other side | Photon | Grenade | Gatling |
| **Aetherfin** | Energy parasite; circles, latches on and drains buildings / mounts | Grenade | Gatling | Photon |
| **Veilfangs** | Flying swarm in waves; dives at buildings and crew | Gatling | Grenade | Photon |
| **Thunder Leviarch** | Hit-and-run apex; breaches over the deck, Power Barrier, dodges shells | Gatling | Photon | Grenade |

The demo roster is Dreadlot, Aetherfin and Veilfangs. Enemy fleets exist in the code but are paused.

## Weapons

| Weapon | Type | Role |
| :--- | :--- | :--- |
| **Gatling Gun** | Physical, fast bullets | Saturation fire; shreds swarms and unarmored targets, weak against high Armor Class |
| **Photon Gun** | Energy beam | Ignores armor; weak against energy-resistant scales and swarms (pierces few targets) |
| **Grenade Launcher** | Physical, arching AoE shells | Area damage; slow turret (10°/s), shells can be dodged by fast creatures |

Mounts: 4 per side plus 2 at the stern. Each turns inside its own cone (Cone Radius 1.0 = ±45°) instead of a fixed traverse cap. Live numbers are in **Tuning** and in the **Docs** download.

## Ship, crew and buildings

- Behemoth footprint 505 × 130 m; world tile 2.5 km; 1 kt = 8.25 m/s; cruise 10 kts.
- 50 crew on the flight deck, no stance buttons. Calm: they wander. Combat: crew you engage spend a Personal Defence Kit charge and shoot rifles at creatures near the deck; other crew with housing hide there; crew without housing run around the deck.
- **Start Storm** (main menu): every crew member with housing shelters there, even armed crew in combat.
- Deck build grid: housing, jobs, services and energy buildings placed as polyomino footprints. Destroyed buildings stop working and take no more damage.

---

## Exporting

- **Tuning → Export JSON / Import JSON** for whole balance presets.
- **Save** (Cmd/Ctrl + S) writes `src/data/saved_presets.json` and regenerates `src/data/presets.ts`.
- **Docs** downloads a Markdown user guide built from the current presets, node descriptions and stat help.
