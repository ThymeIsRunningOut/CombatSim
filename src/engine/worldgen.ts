/**
 * Island & biome world generation (lite port of WorldGen 1.0.0 / simulation_v3 — see
 * WorldGen_islands_biomes_spec.md).
 *
 * Kept simple and memory-light: instead of the full 100x100 map we evaluate only a GRID x GRID window
 * (default 10x10) of world tiles centred on the start tile. Noise uses the *global* tile coordinates of the
 * original map, so every tile in the window is the same tile as in the original game for the same mapIndex.
 *
 * Implemented from the spec: mulberry32, UE Perlin (same PERM), octave layers, mapSeeds, step 1 (island
 * noise, start zone clear), step 2 (biome heat map + intervals), step 4-style group biome (4-connected
 * groups take the majority biome; ties -> lower biome index, no RNG).
 * Not implemented (they need the whole 100x100 map): 2x2 big-island stamps, water objects, island clusters
 * (groupIslands removes lone islands there, so the window can show a few islands the full pipeline drops).
 *
 * Pure and deterministic. It never touches the engine RNG (src/engine/rng.ts), so sim replays and TTK runs
 * are unaffected. Islands are visual only for now (no collision).
 */
import { METERS_PER_TILE } from './measurements';

// ---- RNG ---------------------------------------------------------------------------------------
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Perlin (FMath::PerlinNoise2D) ---------------------------------------------------------------
const BASE = [
  151, 160, 137, 91, 90, 15, 131, 13, 201, 95, 96, 53, 194, 233, 7, 225, 140, 36, 103, 30, 69, 142, 8, 99, 37, 240, 21, 10,
  23, 190, 6, 148, 247, 120, 234, 75, 0, 26, 197, 62, 94, 252, 219, 203, 117, 35, 11, 32, 57, 177, 33, 88, 237, 149, 56, 87,
  174, 20, 125, 136, 171, 168, 68, 175, 74, 165, 71, 134, 139, 48, 27, 166, 77, 146, 158, 231, 83, 111, 229, 122, 60, 211,
  133, 230, 220, 105, 92, 41, 55, 46, 245, 40, 244, 102, 143, 54, 65, 25, 63, 161, 1, 216, 80, 73, 209, 76, 132, 187, 208,
  89, 18, 169, 200, 196, 135, 130, 116, 188, 159, 86, 164, 100, 109, 198, 173, 186, 3, 64, 52, 217, 226, 250, 124, 123, 5,
  202, 38, 147, 118, 126, 255, 82, 85, 212, 207, 206, 59, 227, 47, 16, 58, 17, 182, 189, 28, 42, 223, 183, 170, 213, 119,
  248, 152, 2, 44, 154, 163, 70, 221, 153, 101, 155, 167, 43, 172, 9, 129, 22, 39, 253, 19, 98, 108, 110, 79, 113, 224, 232,
  178, 185, 112, 104, 218, 246, 97, 228, 251, 34, 242, 193, 238, 210, 144, 12, 191, 179, 162, 241, 81, 51, 145, 235, 249,
  14, 239, 107, 49, 192, 214, 31, 181, 199, 106, 157, 184, 84, 204, 176, 115, 121, 50, 45, 127, 4, 150, 254, 138, 236, 205,
  93, 222, 114, 67, 29, 24, 72, 243, 141, 128, 195, 78, 66, 215, 61, 156, 180,
];
const PERM = new Uint8Array(512);
for (let i = 0; i < 512; i++) PERM[i] = BASE[i & 255];

const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
function grad2(hash: number, x: number, y: number): number {
  switch (hash & 7) {
    case 0: return x;
    case 1: return x + y;
    case 2: return y;
    case 3: return -x + y;
    case 4: return -x;
    case 5: return -x - y;
    case 6: return -y;
    default: return x - y;
  }
}

export function perlin(x: number, y: number): number {
  const xfl = Math.floor(x), yfl = Math.floor(y);
  const X = x - xfl, Y = y - yfl;
  const xi = xfl & 255, yi = yfl & 255;
  const U = smooth(X), V = smooth(Y);
  const AA = PERM[xi] + yi, AB = AA + 1;
  const BA = PERM[xi + 1] + yi, BB = BA + 1;
  const a = grad2(PERM[AA], X, Y), b = grad2(PERM[BA], X - 1, Y);
  const c = grad2(PERM[AB], X, Y - 1), d = grad2(PERM[BB], X - 1, Y - 1);
  const top = a + U * (b - a), bottom = c + U * (d - c);
  return top + V * (bottom - top);
}

export interface NoiseLayer { patternScale: number; noiseScale: number; octaves: number; offset: number; multiplier: number; seed: number }

/** Raw octave sum (before multiplier/offset). x, y are integer tile indices of the original map. */
function layerSum(L: NoiseLayer, x: number, y: number): number {
  const oct = Math.max(0, Math.min(24, Math.floor(L.octaves)));
  const ns = Math.max(1e-8, L.noiseScale);
  let sum = 0;
  for (let o = 0; o < oct; o++) {
    const shift = 2 ** o;
    const sx = x * L.patternScale * (shift / ns) + L.seed;
    const sy = y * L.patternScale * (shift / ns) + L.seed;
    sum += perlin(sx, sy) / shift;
  }
  return sum;
}
export const valueAt = (L: NoiseLayer, x: number, y: number) => layerSum(L, x, y) * L.multiplier + L.offset;
/** Spec 2.4: compare the raw sum, strict >. */
function isAbove(L: NoiseLayer, x: number, y: number, threshold: number): boolean {
  if (L.multiplier > 0) return layerSum(L, x, y) > (threshold - L.offset) / L.multiplier;
  return valueAt(L, x, y) > threshold;
}

// ---- Layer seeds (spec 3) ------------------------------------------------------------------------
const LAYER_SCRAMBLE: Array<[number, number]> = [[1, 0], [167, 71], [29, 113], [101, 13], [57, 199], [211, 37], [83, 151], [139, 89], [45, 3], [233, 181], [119, 57], [7, 229]];
export function mapSeeds(index: number): { islands: number; biomes: number; sub: number; water: number[] } {
  if (index < 256) {
    const s = (L: number) => (((index * LAYER_SCRAMBLE[L][0] + LAYER_SCRAMBLE[L][1]) % 256) + 256) % 256;
    return { islands: s(0), biomes: s(1), sub: s(2), water: [s(3), s(4), s(5)] };
  }
  const r = mulberry32(1337 * 97 + index * 7919);
  const f = () => Math.floor(r() * 256);
  return { islands: f(), biomes: f(), sub: f(), water: [f(), f(), f()] };
}

// ---- Biomes ([Map.Biomes]) -----------------------------------------------------------------------
export const BIOMES = [
  { name: 'Polar', min: -1, max: -0.7 },
  { name: 'Rocky', min: -0.7, max: -0.4 },
  { name: 'Volcanic', min: -0.4, max: -0.2 },
  { name: 'Temperate', min: -0.2, max: 0.1 },
  { name: 'Tropical', min: 0.1, max: 0.4 },
  { name: 'Shallow', min: 0.4, max: 0.7 },
  { name: 'Desert', min: 0.7, max: 1 },
] as const;
export type BiomeName = (typeof BIOMES)[number]['name'];

/** First interval with lo <= v < hi; otherwise the nearest by edge distance (ties -> first). */
export function biomeOf(v: number): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < BIOMES.length; i++) {
    const lo = Math.min(BIOMES[i].min, BIOMES[i].max), hi = Math.max(BIOMES[i].min, BIOMES[i].max);
    if (lo === hi) continue;
    if (v >= lo && v < hi) return i;
    const d = v < lo ? lo - v : v - hi;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

// ---- Settings ------------------------------------------------------------------------------------
export interface WorldGenSettings {
  mapIndex: number;
  /** Window side in tiles (memory-light: GRID*GRID tiles). */
  grid: number;
  /** Size of the original map the window is cut from (start tile = its centre). */
  sourceSize: number;
  startClear: number;
  islandThreshold: number;
}
export const DEFAULT_WORLDGEN: WorldGenSettings = { mapIndex: 5, grid: 10, sourceSize: 100, startClear: 1, islandThreshold: 0.5 };

export interface IslandSpec {
  id: number;
  /** Window tile (0..grid-1) and original-map tile. */
  gx: number; gy: number; mapX: number; mapY: number;
  biome: number;
  biomeName: BiomeName;
  group: number;
  /** Land neighbours (4-connected): bit 0 left, 1 right, 2 up, 3 down. */
  neighbors: number;
  /** Per-island seed for the visual shape. */
  seed: number;
  /** Tile bounds in world metres (x east, y south = engine y / 3D z). The start tile is [0, TILE) on both axes. */
  x0: number; y0: number;
}

export interface WorldMap {
  settings: WorldGenSettings;
  tileM: number;
  /** Original-map tile of window cell (0,0). */
  originX: number; originY: number;
  land: Uint8Array;  // grid*grid
  biome: Uint8Array; // grid*grid, every tile (water too)
  islands: IslandSpec[];
}

export function generateWorld(partial: Partial<WorldGenSettings> = {}): WorldMap {
  const s: WorldGenSettings = { ...DEFAULT_WORLDGEN, ...partial };
  const G = Math.max(3, Math.floor(s.grid));
  const startMap = Math.floor(s.sourceSize / 2);
  const startCell = Math.floor(G / 2);
  const originX = startMap - startCell, originY = startMap - startCell;
  const seeds = mapSeeds(s.mapIndex);
  const islandLayer: NoiseLayer = { patternScale: 1, noiseScale: 1.4, octaves: 12, offset: 0, multiplier: 1, seed: seeds.islands };
  const biomeLayer: NoiseLayer = { patternScale: 0.5, noiseScale: 8, octaves: 4, offset: 0, multiplier: 1, seed: seeds.biomes };

  const land = new Uint8Array(G * G);
  const biome = new Uint8Array(G * G);
  for (let gy = 0; gy < G; gy++) {
    for (let gx = 0; gx < G; gx++) {
      const mx = originX + gx, my = originY + gy;
      const i = gy * G + gx;
      biome[i] = biomeOf(valueAt(biomeLayer, mx, my));
      const inStart = Math.max(Math.abs(mx - startMap), Math.abs(my - startMap)) <= s.startClear;
      land[i] = !inStart && isAbove(islandLayer, mx, my, s.islandThreshold) ? 1 : 0;
    }
  }

  // Groups (4-connected) take their majority biome
  const group = new Int32Array(G * G).fill(-1);
  let groupCount = 0;
  for (let i = 0; i < G * G; i++) {
    if (!land[i] || group[i] >= 0) continue;
    const id = groupCount++;
    const stack = [i];
    const tiles: number[] = [];
    group[i] = id;
    while (stack.length) {
      const t = stack.pop()!;
      tiles.push(t);
      const x = t % G, y = (t / G) | 0;
      const nb = [x > 0 ? t - 1 : -1, x < G - 1 ? t + 1 : -1, y > 0 ? t - G : -1, y < G - 1 ? t + G : -1];
      for (const n of nb) if (n >= 0 && land[n] && group[n] < 0) { group[n] = id; stack.push(n); }
    }
    if (tiles.length > 1) {
      const counts = new Array(BIOMES.length).fill(0);
      for (const t of tiles) counts[biome[t]]++;
      let win = 0;
      for (let b = 1; b < counts.length; b++) if (counts[b] > counts[win]) win = b;
      for (const t of tiles) biome[t] = win;
    }
  }

  const tileM = METERS_PER_TILE;
  const islands: IslandSpec[] = [];
  for (let i = 0; i < G * G; i++) {
    if (!land[i]) continue;
    const gx = i % G, gy = (i / G) | 0;
    const has = (x: number, y: number) => x >= 0 && y >= 0 && x < G && y < G && land[y * G + x] === 1;
    const neighbors = (has(gx - 1, gy) ? 1 : 0) | (has(gx + 1, gy) ? 2 : 0) | (has(gx, gy - 1) ? 4 : 0) | (has(gx, gy + 1) ? 8 : 0);
    islands.push({
      id: islands.length, gx, gy, mapX: originX + gx, mapY: originY + gy,
      biome: biome[i], biomeName: BIOMES[biome[i]].name, group: group[i], neighbors,
      seed: (Math.imul(s.mapIndex + 1, 73856093) ^ Math.imul(originX + gx, 19349663) ^ Math.imul(originY + gy, 83492791)) >>> 0,
      x0: (gx - startCell) * tileM, y0: (gy - startCell) * tileM,
    });
  }
  return { settings: s, tileM, originX, originY, land, biome, islands };
}
