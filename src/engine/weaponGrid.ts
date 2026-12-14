/**
 * Weapon build grids (Dec 13 2026), after the Behemoth model's weapon bays: like deck buildings, every weapon mount
 * covers a polyomino footprint on a grid and can be placed, moved, rotated (quarter turns, clockwise) and removed.
 *
 *  - Side bays (the grey wing bays): per side an aft bay of 4 × 2 cells and a fore bay of 7 × 2 cells.
 *  - Stern: one 2 × 2 grid behind the unit parking pad (the big pad itself is for flying units, not weapons).
 *
 * Cells are the flight deck's size along the hull (one deck column, ~11.7 m); bay rows split the bay's width.
 * Grid axes match the deck grid: column 0 at the stern end of the bay, columns grow toward the bow (+x deck-local);
 * row 0 is the port-most row, rows grow toward starboard (+y). Mounts face out of their bay: port 270°,
 * starboard 90°, stern 180° (deck frame).
 *
 * Footprints (from the weapon cards): Gatling = 3-cell L (fits the stern), Photon = 4-cell column with a 2-cell
 * side, Grenade Launcher = two offset 3-cell columns. The 6-cell weapons are 4 cells long, so they only fit the
 * side bays; a 7 × 2 fore bay takes two of them when the second is turned 180° and slotted under the first.
 *
 * Deck loadouts (presets, headless runs) are `Record<key, weaponId | null>`. A placement key is
 * `<bay>@<gridX>,<gridY>,<rotation>`; old fixed-mount keys (`port_0`…`port_3`, `starboard_*`, `aft_0/1`) still load
 * and are re-fitted onto the grid (fitLoadout).
 */
import { FLIGHT_DECK_X0_FRAC, FLIGHT_DECK_X1_FRAC } from './navigation';
import { DECK_COLS } from './deckGrid';

export type WeaponBayId = 'port_aft' | 'port_fore' | 'starboard_aft' | 'starboard_fore' | 'stern';
export type WeaponRowId = 'port' | 'starboard' | 'aft';

export interface WeaponBayDef {
  id: WeaponBayId;
  label: string;
  row: WeaponRowId;      // HUD row and facing side
  cols: number;          // along the hull
  rows: number;          // across
  x0Frac: number;        // stern edge of column 0, fraction of the hull length from the stern
  y0Frac: number;        // port edge of row 0, signed fraction of the half-beam (− = port)
  rowFrac: number;       // one row's width, fraction of the half-beam
  facing: number;        // default facing (deck frame): port 270, starboard 90, stern 180
}

/** One weapon cell along the hull = one flight-deck column. */
export const WEAPON_CELL_X_FRAC = (FLIGHT_DECK_X1_FRAC - FLIGHT_DECK_X0_FRAC) / DECK_COLS;

/** Bay edges measured on the Behemoth model's top view (Dec 13 2026), relative to the deck grid. Dec 14 2026: fitted
 *  inside the 3D model's wing bay floors, clear of the deck-edge clamps and rail: fore bays x0 0.49 -> 0.515, aft
 *  bays x0 0.2777 -> 0.307, both 0.544–0.784 -> 0.62–0.89 of the half-beam. */
const SIDE_INNER = 0.62, SIDE_OUTER = 0.89; // Dec 14 2026: out on the wing floor, clear of the deck-edge rail (was 0.544–0.784)
const SIDE_ROW = (SIDE_OUTER - SIDE_INNER) / 2;
const STERN_ROW = 0.131;
export const WEAPON_BAYS: WeaponBayDef[] = [
  { id: 'port_aft', label: 'Port aft bay', row: 'port', cols: 4, rows: 2, x0Frac: 0.307, y0Frac: -SIDE_OUTER, rowFrac: SIDE_ROW, facing: 270 },
  { id: 'port_fore', label: 'Port fore bay', row: 'port', cols: 7, rows: 2, x0Frac: 0.515, y0Frac: -SIDE_OUTER, rowFrac: SIDE_ROW, facing: 270 },
  { id: 'starboard_aft', label: 'Starboard aft bay', row: 'starboard', cols: 4, rows: 2, x0Frac: 0.307, y0Frac: SIDE_INNER, rowFrac: SIDE_ROW, facing: 90 },
  { id: 'starboard_fore', label: 'Starboard fore bay', row: 'starboard', cols: 7, rows: 2, x0Frac: 0.515, y0Frac: SIDE_INNER, rowFrac: SIDE_ROW, facing: 90 },
  { id: 'stern', label: 'Stern grid', row: 'aft', cols: 2, rows: 2, x0Frac: 0.0867, y0Frac: -STERN_ROW, rowFrac: STERN_ROW, facing: 180 },
];
export const WEAPON_BAY_BY_ID: Record<WeaponBayId, WeaponBayDef> = Object.fromEntries(WEAPON_BAYS.map((b) => [b.id, b])) as Record<WeaponBayId, WeaponBayDef>;
export const isWeaponBay = (id: string): id is WeaponBayId => id in WEAPON_BAY_BY_ID;

/** Weapon footprints (cells as [col, row] offsets, drawn as on the weapon cards). */
export const WEAPON_SHAPES: Record<string, Array<[number, number]>> = {
  gatling_gun: [[1, 0], [0, 1], [1, 1]],
  photon_gun: [[0, 0], [0, 1], [0, 2], [0, 3], [1, 1], [1, 2]],
  grenade_launcher: [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [1, 3]],
};
/** Weapons without a listed shape take a 2 × 2 square. */
export const DEFAULT_WEAPON_SHAPE: Array<[number, number]> = [[0, 0], [1, 0], [0, 1], [1, 1]];
export const weaponShape = (weaponId: string) => WEAPON_SHAPES[weaponId] ?? DEFAULT_WEAPON_SHAPE;

/** Footprint at a rotation (0–3 quarter turns clockwise), normalised to start at (0, 0). Same rule as buildings. */
export function weaponFootprint(weaponId: string, rotation: number): Array<[number, number]> {
  let cells = weaponShape(weaponId).map(([c, r]) => [c, r] as [number, number]);
  for (let k = 0; k < (((rotation % 4) + 4) % 4); k++) cells = cells.map(([c, r]) => [-r, c] as [number, number]);
  const minC = Math.min(...cells.map((p) => p[0]));
  const minR = Math.min(...cells.map((p) => p[1]));
  return cells.map(([c, r]) => [c - minC, r - minR] as [number, number]);
}

export interface WeaponPlacement {
  bay: WeaponBayId;
  gridX: number;
  gridY: number;
  rotation: number;
}
/** A placed weapon (engine mounts and loadout entries both fit this). */
export interface PlacedWeapon extends WeaponPlacement {
  id?: string;
  weaponId: string;
}

export const isBayCell = (bay: WeaponBayId, col: number, row: number) => {
  const b = WEAPON_BAY_BY_ID[bay];
  return !!b && col >= 0 && row >= 0 && col < b.cols && row < b.rows;
};

/** Absolute bay cells a placed weapon covers. */
export const placedCells = (p: PlacedWeapon): Array<[number, number]> =>
  weaponFootprint(p.weaponId, p.rotation).map(([c, r]) => [c + p.gridX, r + p.gridY] as [number, number]);

/** Occupied cells: "bay:col,row" → mount id (or index). */
export function weaponOccupancy(placed: PlacedWeapon[], ignoreId?: string): Map<string, string> {
  const occ = new Map<string, string>();
  placed.forEach((p, i) => {
    if (ignoreId && p.id === ignoreId) return;
    for (const [c, r] of placedCells(p)) occ.set(`${p.bay}:${c},${r}`, p.id ?? String(i));
  });
  return occ;
}

/** True when the weapon fits inside the bay without overlapping another weapon. */
export function canPlaceWeapon(placed: PlacedWeapon[], weaponId: string, at: WeaponPlacement, ignoreId?: string): boolean {
  if (!WEAPON_BAY_BY_ID[at.bay]) return false;
  const occ = weaponOccupancy(placed, ignoreId);
  return weaponFootprint(weaponId, at.rotation).every(([c, r]) => {
    const col = c + at.gridX, row = r + at.gridY;
    return isBayCell(at.bay, col, row) && !occ.has(`${at.bay}:${col},${row}`);
  });
}

/** Free spot for a weapon in one bay (any rotation), nearest a preferred column (default: the bay's middle). */
export function findFreeWeaponSpotInBay(
  placed: PlacedWeapon[], weaponId: string, bay: WeaponBayId, preferCol?: number, ignoreId?: string
): WeaponPlacement | null {
  const b = WEAPON_BAY_BY_ID[bay];
  if (!b) return null;
  const pc = preferCol ?? b.cols / 2;
  let best: (WeaponPlacement & { d: number }) | null = null;
  for (let rot = 0; rot < 4; rot++) {
    const fp = weaponFootprint(weaponId, rot);
    const w = Math.max(...fp.map((p) => p[0])) + 1, h = Math.max(...fp.map((p) => p[1])) + 1;
    for (let gx = 0; gx <= b.cols - w; gx++) for (let gy = 0; gy <= b.rows - h; gy++) {
      const at = { bay, gridX: gx, gridY: gy, rotation: rot };
      if (!canPlaceWeapon(placed, weaponId, at, ignoreId)) continue;
      const d = Math.abs(gx + w / 2 - pc) + gy * 0.001 + rot * 0.0001;
      if (!best || d < best.d) best = { ...at, d };
    }
  }
  return best ? { bay: best.bay, gridX: best.gridX, gridY: best.gridY, rotation: best.rotation } : null;
}

/** Tightest spot (from the stern end of each bay) trying bays in order. */
function packSpot(placed: PlacedWeapon[], weaponId: string, bays: WeaponBayId[]): WeaponPlacement | null {
  for (const bay of bays) {
    const s = findFreeWeaponSpotInBay(placed, weaponId, bay, 0);
    if (s) return s;
  }
  return null;
}

/** Free spot trying bays in order. */
export function findFreeWeaponSpot(placed: PlacedWeapon[], weaponId: string, bays: WeaponBayId[], ignoreId?: string): WeaponPlacement | null {
  for (const bay of bays) {
    const s = findFreeWeaponSpotInBay(placed, weaponId, bay, undefined, ignoreId);
    if (s) return s;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Pose (deck-local px)
// ---------------------------------------------------------------------------------------------------------------

/** Cell rect in deck-local px (x0 / y0 = stern / port corner). */
export function weaponCellRect(bay: WeaponBayId, col: number, row: number, vesselWidth: number, vesselHeight: number) {
  const b = WEAPON_BAY_BY_ID[bay];
  const half = vesselHeight / 2;
  const cw = WEAPON_CELL_X_FRAC * vesselWidth, ch = b.rowFrac * half;
  return { x: -vesselWidth / 2 + (b.x0Frac + col * WEAPON_CELL_X_FRAC) * vesselWidth, y: b.y0Frac * half + row * ch, w: cw, h: ch };
}

/** Footprint centroid of a placed weapon as hull fraction (0 = stern) and signed half-beam fraction (− = port). */
export function placedCentroidFrac(p: PlacedWeapon): { xFrac: number; latFrac: number } {
  const b = WEAPON_BAY_BY_ID[p.bay];
  const cells = placedCells(p);
  const mc = cells.reduce((s, [c]) => s + c + 0.5, 0) / cells.length;
  const mr = cells.reduce((s, [, r]) => s + r + 0.5, 0) / cells.length;
  return { xFrac: b.x0Frac + mc * WEAPON_CELL_X_FRAC, latFrac: b.y0Frac + mr * b.rowFrac };
}

// ---------------------------------------------------------------------------------------------------------------
// Loadouts
// ---------------------------------------------------------------------------------------------------------------

export const placementKey = (p: WeaponPlacement) => `${p.bay}@${p.gridX},${p.gridY},${((p.rotation % 4) + 4) % 4}`;

export function parsePlacementKey(key: string): WeaponPlacement | null {
  const m = /^([a-z_]+)@(-?\d+),(-?\d+),(\d+)$/.exec(key);
  if (!m || !isWeaponBay(m[1])) return null;
  return { bay: m[1] as WeaponBayId, gridX: +m[2], gridY: +m[3], rotation: +m[4] % 4 };
}

/** Old fixed mounts → the bay each one stood on (port_0/1 aft bay, port_2/3 fore bay, aft_* stern). */
const LEGACY_BAY: Record<string, WeaponBayId> = {
  port_0: 'port_aft', port_1: 'port_aft', port_2: 'port_fore', port_3: 'port_fore',
  starboard_0: 'starboard_aft', starboard_1: 'starboard_aft', starboard_2: 'starboard_fore', starboard_3: 'starboard_fore',
  aft_0: 'stern', aft_1: 'stern',
};
const SIDE_BAYS = (row: WeaponRowId): WeaponBayId[] =>
  row === 'port' ? ['port_aft', 'port_fore'] : row === 'starboard' ? ['starboard_aft', 'starboard_fore'] : [];

export interface FitResult {
  placed: PlacedWeapon[];
  dropped: Array<{ key: string; weaponId: string }>; // weapons that found no room
}

/**
 * Turns a loadout into placed weapons. Placement keys are taken as they are (when they fit); old fixed-mount keys
 * are re-fitted: big footprints first, each into its old bay, else the other bay on that side, else any bay with
 * room (stern last for side mounts, the side bays for stern mounts). Weapons with no room are dropped.
 */
export function fitLoadout(loadout: Record<string, string | null>, knownWeapon: (id: string) => boolean = () => true): FitResult {
  const placed: PlacedWeapon[] = [];
  const dropped: FitResult['dropped'] = [];
  const legacy: Array<{ key: string; weaponId: string }> = [];
  for (const [key, wid] of Object.entries(loadout)) {
    if (!wid || !knownWeapon(wid)) continue;
    const at = parsePlacementKey(key);
    if (at) {
      if (canPlaceWeapon(placed, wid, at)) placed.push({ ...at, weaponId: wid });
      else dropped.push({ key, weaponId: wid });
    } else legacy.push({ key, weaponId: wid });
  }
  legacy.sort((a, b) => weaponShape(b.weaponId).length - weaponShape(a.weaponId).length);
  // Pass 1: each weapon on its own side (old bay first), packed from the stern end so 6-cell shapes interlock
  const left: Array<{ key: string; weaponId: string }> = [];
  for (const item of legacy) {
    const home = LEGACY_BAY[item.key];
    const bays = home ? [home, ...SIDE_BAYS(WEAPON_BAY_BY_ID[home].row).filter((b) => b !== home)] : [];
    const spot = packSpot(placed, item.weaponId, bays);
    if (spot) placed.push({ ...spot, weaponId: item.weaponId });
    else left.push(item);
  }
  // Pass 2: whatever is left goes to any bay with room (side bays first, stern last)
  for (const item of left) {
    const spot = packSpot(placed, item.weaponId, ['port_aft', 'port_fore', 'starboard_aft', 'starboard_fore', 'stern']);
    if (spot) placed.push({ ...spot, weaponId: item.weaponId });
    else dropped.push(item);
  }
  return { placed, dropped };
}

export const loadoutFromPlaced = (placed: PlacedWeapon[]): Record<string, string | null> =>
  Object.fromEntries(placed.map((p) => [placementKey(p), p.weaponId]));

/**
 * Single-weapon test decks (MVP, Dec 13 2026): 9 Gatlings (2 per side bay + 1 on the stern grid, Dec 14) or
 * 4 Photons / 4 Grenade Launchers (1 per side bay; they don't fit the stern). Each bay is packed from its bow end, so
 * the aft bay's guns stand where the old stern-side mounts were (port_0) and the fore bay's near the old bow-side
 * mounts (port_3). Kill times move a lot with placement (a fore-bay Grenade 3 cells further aft kills the Dreadlot
 * ~30% faster), so the Measured decks keep this one rule. Used by the Measured TTK runs and the HUD's
 * "Single-weapon deck".
 */
export const SINGLE_WEAPON_DECK_COUNT: Record<string, number> = { gatling_gun: 9, photon_gun: 4, grenade_launcher: 4 };

export function singleWeaponDeck(weaponId: string): Record<string, string | null> {
  const perBay = (SINGLE_WEAPON_DECK_COUNT[weaponId] ?? 4) >= 8 ? 2 : 1;
  const placed: PlacedWeapon[] = [];
  for (const bay of ['port_aft', 'port_fore', 'starboard_aft', 'starboard_fore'] as WeaponBayId[]) {
    const b = WEAPON_BAY_BY_ID[bay];
    for (let i = 0; i < perBay; i++) {
      const spot = findFreeWeaponSpotInBay(placed, weaponId, bay, b.cols); // as far toward the bow as it fits
      if (spot) placed.push({ ...spot, weaponId });
    }
  }
  // Odd count: the extra gun goes on the stern grid (Gatling: 9 = 2 per side bay + 1 astern)
  if ((SINGLE_WEAPON_DECK_COUNT[weaponId] ?? 4) % 2 === 1) {
    const spot = findFreeWeaponSpotInBay(placed, weaponId, 'stern');
    if (spot) placed.push({ ...spot, weaponId });
  }
  return loadoutFromPlaced(placed);
}

/** Most copies of one weapon that fit the whole weapon grid (exhaustive per bay; the bays are tiny). */
export function maxWeaponsOnGrid(weaponId: string): number {
  let total = 0;
  for (const bay of WEAPON_BAYS) {
    const spots: WeaponPlacement[] = [];
    for (let rot = 0; rot < 4; rot++) for (let gx = 0; gx < bay.cols; gx++) for (let gy = 0; gy < bay.rows; gy++) {
      const at = { bay: bay.id, gridX: gx, gridY: gy, rotation: rot };
      if (canPlaceWeapon([], weaponId, at)) spots.push(at);
    }
    let best = 0;
    const go = (i: number, placed: PlacedWeapon[]) => {
      best = Math.max(best, placed.length);
      for (let j = i; j < spots.length; j++) {
        if (canPlaceWeapon(placed, weaponId, spots[j])) go(j + 1, [...placed, { ...spots[j], weaponId }]);
      }
    };
    go(0, []);
    total += best;
  }
  return total;
}
