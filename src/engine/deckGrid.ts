/**
 * Flight deck build grid (Dec 2026), after the in-game Building Mode: DECK_COLS × DECK_ROWS cells (~11.7 m along the
 * hull × ~8.5 m across in the sim; square in the game art). Not a full rectangle: the bow end is a narrower
 * 3-column extension (rows 1–5) and the deck elevator takes a 3 × 3 hole in the middle (isDeckCell). Every deck
 * building covers a polyomino footprint (its shape comes from the building id) at a grid position and a
 * quarter-turn rotation (clockwise seen from above).
 *
 * Grid axes: column 0 is at the stern end of the flight deck and columns grow toward the bow (+x deck-local);
 * row 0 is the port edge and rows grow toward starboard (+y deck-local). All positions here are deck-local px
 * (origin at the vessel centre), the space the crew sim and the canvas already use.
 */
import { BuildingSlot } from '../types/combat';
import { FLIGHT_DECK_X0_FRAC, FLIGHT_DECK_X1_FRAC, FLIGHT_DECK_LATERAL_FRAC } from './navigation';

export const DECK_COLS = 20;
export const DECK_ROWS = 7;

/** Bow extension: the last BOW_EXT_COLS columns only have rows BOW_EXT_ROW0..BOW_EXT_ROW1. */
export const BOW_EXT_COLS = 3;
export const BOW_EXT_ROW0 = 1;
export const BOW_EXT_ROW1 = 5;
/** Deck elevator hole (no building, no walking): columns / rows inclusive. */
export const DECK_HOLE = { c0: 7, c1: 9, r0: 2, r1: 4 };

/** True for a buildable / walkable deck cell. */
export function isDeckCell(col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= DECK_COLS || row >= DECK_ROWS) return false;
  if (col >= DECK_COLS - BOW_EXT_COLS && (row < BOW_EXT_ROW0 || row > BOW_EXT_ROW1)) return false;
  if (col >= DECK_HOLE.c0 && col <= DECK_HOLE.c1 && row >= DECK_HOLE.r0 && row <= DECK_HOLE.r1) return false;
  return true;
}

/** Cells inside the grid's bounding box that are not deck (the elevator hole and the corners beside the bow extension). */
export function nonDeckCells(): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let c = 0; c < DECK_COLS; c++) for (let r = 0; r < DECK_ROWS; r++) if (!isDeckCell(c, r)) out.push([c, r]);
  return out;
}

/** Polyomino footprints (cells as [col, row] offsets). Order matters: a building id hashes to an index. */
export const BUILDING_SHAPES: Array<Array<[number, number]>> = [
  [[0, 0], [1, 0], [2, 0], [3, 0]], // I
  [[0, 0], [1, 0], [0, 1], [1, 1]], // O
  [[0, 0], [1, 0], [2, 0], [1, 1]], // T
  [[0, 0], [1, 0], [2, 0], [2, 1]], // L
  [[0, 0], [1, 0], [2, 0], [0, 1]], // J
  [[1, 0], [2, 0], [0, 1], [1, 1]], // S
  [[0, 0], [1, 0], [1, 1], [2, 1]], // Z
  [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2]], // P (pentomino)
  [[0, 0], [1, 0], [2, 0], [1, 1], [1, 2]], // T5
  [[0, 0], [0, 1], [1, 1], [2, 1], [2, 0]], // U
];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** Shape index for a building id (same mapping the 3D view has always used). */
export const buildingShapeIndex = (buildingId: string): number => hash(buildingId) % BUILDING_SHAPES.length;

/** Hand-picked footprints for specific buildings (everything else takes a shape from `BUILDING_SHAPES` by id hash). */
export const BUILDING_SHAPE_OVERRIDES: Record<string, Array<[number, number]>> = {
  // Short L (3 cells)
  basic_living_quarters: [[0, 0], [1, 0], [0, 1]],
  // Socket: three pairs, the middle pair offset by one cell
  advanced_living_quarters: [[0, 0], [1, 0], [1, 1], [2, 1], [0, 2], [1, 2]],
};

/** Base (unrotated) footprint cells for a building id. */
export const buildingShape = (buildingId: string): Array<[number, number]> =>
  BUILDING_SHAPE_OVERRIDES[buildingId] ?? BUILDING_SHAPES[buildingShapeIndex(buildingId)];

/** Footprint cells for a building at a rotation (0–3 quarter turns clockwise), normalised to start at (0, 0). */
export function footprint(buildingId: string, rotation: number): Array<[number, number]> {
  let cells = buildingShape(buildingId).map(([c, r]) => [c, r] as [number, number]);
  for (let k = 0; k < (((rotation % 4) + 4) % 4); k++) cells = cells.map(([c, r]) => [-r, c] as [number, number]);
  const minC = Math.min(...cells.map((p) => p[0]));
  const minR = Math.min(...cells.map((p) => p[1]));
  return cells.map(([c, r]) => [c - minC, r - minR] as [number, number]);
}

/** Absolute grid cells a slot's building covers (empty when the slot has no building). */
export function slotCells(slot: Pick<BuildingSlot, 'building' | 'gridX' | 'gridY' | 'rotation'>): Array<[number, number]> {
  if (!slot.building) return [];
  return footprint(slot.building.id, slot.rotation ?? 0).map(([c, r]) => [c + (slot.gridX ?? 0), r + (slot.gridY ?? 0)] as [number, number]);
}

export interface DeckGridGeometry {
  x0: number; // deck-local px of the stern edge of column 0
  y0: number; // deck-local px of the port edge of row 0
  cw: number; // cell length along the hull (px)
  ch: number; // cell width across the deck (px)
}

/** Cell geometry for a vessel footprint (the flight deck exactly, edge to edge). */
export function deckGridGeometry(vesselWidth: number, vesselHeight: number): DeckGridGeometry {
  const x0 = -vesselWidth / 2 + FLIGHT_DECK_X0_FRAC * vesselWidth;
  const x1 = -vesselWidth / 2 + FLIGHT_DECK_X1_FRAC * vesselWidth;
  const halfW = FLIGHT_DECK_LATERAL_FRAC * (vesselHeight / 2);
  return { x0, y0: -halfW, cw: (x1 - x0) / DECK_COLS, ch: (2 * halfW) / DECK_ROWS };
}

export function cellCenter(g: DeckGridGeometry, col: number, row: number) {
  return { x: g.x0 + (col + 0.5) * g.cw, y: g.y0 + (row + 0.5) * g.ch };
}

/** Grid cell under a deck-local point (may be outside the grid). */
export function cellAt(g: DeckGridGeometry, x: number, y: number) {
  return { col: Math.floor((x - g.x0) / g.cw), row: Math.floor((y - g.y0) / g.ch) };
}

export interface BuildingFootprintPos {
  id: string;
  x: number;       // centroid (deck-local px)
  y: number;
  width: number;   // bounding box
  height: number;
  cells: Array<{ x: number; y: number; w: number; h: number }>; // cell rects (top-left, deck-local px)
}

/** Centroid, bounding box and cell rects of a slot's building. */
export function slotFootprintPos(slot: BuildingSlot, vesselWidth: number, vesselHeight: number): BuildingFootprintPos {
  const g = deckGridGeometry(vesselWidth, vesselHeight);
  const cells = slotCells(slot);
  if (cells.length === 0) {
    const c = cellCenter(g, slot.gridX ?? 0, slot.gridY ?? 0);
    return { id: slot.id, x: c.x, y: c.y, width: g.cw, height: g.ch, cells: [] };
  }
  const rects = cells.map(([c, r]) => ({ x: g.x0 + c * g.cw, y: g.y0 + r * g.ch, w: g.cw, h: g.ch }));
  const minX = Math.min(...rects.map((r) => r.x)), maxX = Math.max(...rects.map((r) => r.x + r.w));
  const minY = Math.min(...rects.map((r) => r.y)), maxY = Math.max(...rects.map((r) => r.y + r.h));
  const cx = rects.reduce((s, r) => s + r.x + r.w / 2, 0) / rects.length;
  const cy = rects.reduce((s, r) => s + r.y + r.h / 2, 0) / rects.length;
  return { id: slot.id, x: cx, y: cy, width: maxX - minX, height: maxY - minY, cells: rects };
}

/** Occupied cells: "col,row" → slot id. */
export function deckOccupancy(slots: BuildingSlot[], ignoreSlotId?: string): Map<string, string> {
  const occ = new Map<string, string>();
  for (const s of slots) {
    if (s.id === ignoreSlotId) continue;
    for (const [c, r] of slotCells(s)) occ.set(`${c},${r}`, s.id);
  }
  return occ;
}

/** True when the footprint fits inside the grid and overlaps no other building. */
export function canPlaceBuilding(
  slots: BuildingSlot[],
  buildingId: string,
  gridX: number,
  gridY: number,
  rotation: number,
  ignoreSlotId?: string
): boolean {
  const occ = deckOccupancy(slots, ignoreSlotId);
  return footprint(buildingId, rotation).every(([c, r]) => {
    const col = c + gridX, row = r + gridY;
    return isDeckCell(col, row) && !occ.has(`${col},${row}`);
  });
}

/** Nearest free placement (any rotation) to a preferred cell, or null when the deck is full for that shape. */
export function findFreeSpot(
  slots: BuildingSlot[],
  buildingId: string,
  preferCol = DECK_COLS / 2,
  preferRow = DECK_ROWS / 2,
  ignoreSlotId?: string
): { gridX: number; gridY: number; rotation: number } | null {
  let best: { gridX: number; gridY: number; rotation: number; d: number } | null = null;
  for (let rot = 0; rot < 4; rot++) {
    const fp = footprint(buildingId, rot);
    const w = Math.max(...fp.map((p) => p[0])) + 1, h = Math.max(...fp.map((p) => p[1])) + 1;
    for (let gx = 0; gx <= DECK_COLS - w; gx++) {
      for (let gy = 0; gy <= DECK_ROWS - h; gy++) {
        if (!canPlaceBuilding(slots, buildingId, gx, gy, rot, ignoreSlotId)) continue;
        const d = Math.hypot(gx + w / 2 - preferCol, gy + h / 2 - preferRow) + rot * 0.01;
        if (!best || d < best.d) best = { gridX: gx, gridY: gy, rotation: rot, d };
      }
    }
  }
  return best ? { gridX: best.gridX, gridY: best.gridY, rotation: best.rotation } : null;
}

/** Free cells next to a building's footprint (where crew walk up to it), nearest first to a point. */
export function approachCells(slot: BuildingSlot, occ: Map<string, string>): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const own = new Set(slotCells(slot).map(([c, r]) => `${c},${r}`));
  for (const [c, r] of slotCells(slot)) {
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const col = c + dc, row = r + dr;
      const k = `${col},${row}`;
      if (!isDeckCell(col, row) || own.has(k) || occ.has(k)) continue;
      if (!out.some(([a, b]) => a === col && b === row)) out.push([col, row]);
    }
  }
  return out;
}

/** Saved deck layout entry (presets): which building where, plus its utility loadout. */
export interface DeckLayoutEntry {
  buildingId: string;
  gridX: number;
  gridY: number;
  rotation: number;
  utilities?: Array<string | null>; // utility type ids per slot (e.g. 'pdk'); charges start full
}

/** Default deck: the eight buildings the sim always started with, placed around the elevator (stern half, bow half). */
export const DEFAULT_DECK_BUILDINGS: Array<{ buildingId: string; col: number; row: number }> = [
  { buildingId: 'basic_living_quarters', col: 1.5, row: 1 },
  { buildingId: 'fuel_generator', col: 5, row: 1 },
  { buildingId: 'medbay', col: 12, row: 1 },
  { buildingId: 'base_material_workshop', col: 16, row: 1 },
  { buildingId: 'biochem_plant', col: 1.5, row: 5 },
  { buildingId: 'consumer_factory', col: 5, row: 5 },
  { buildingId: 'academy', col: 12, row: 5 },
  { buildingId: 'social_dome', col: 16, row: 5 },
];
