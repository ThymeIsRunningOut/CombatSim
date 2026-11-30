import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colorize, spike } from './lowpoly';
import { IslandSpec, mulberry32 } from '../../engine/worldgen';

/**
 * Low-poly island meshes for the 3D view, one look per biome (from the island concepts, Nov 27 2026):
 *   Polar     – white slab with pale-blue ice shards (no concept yet)
 *   Rocky     – grey-violet leaning spires on a mossy plateau with a sand beach (concept 1)
 *   Volcanic  – lavender plateau, pink ground, tan crater rims with teal trees (concept 5)
 *   Temperate – crescent cliff plateau, purple cliffs, lime top, orange patches (concept 6)
 *   Tropical  – lime shelf with stacked red-orange rock tiers and dark-green tree clumps (concept 3)
 *   Shallow   – coral-pink mesa with turquoise pools and sand rims (concept 2)
 *   Desert    – orange island with white pillars and purple shrubs (concept 7),
 *               or striped sea stacks with green caps (concept 4)
 *
 * Each island is ONE merged, vertex-coloured, flat-shaded geometry (one draw call), built in local metres
 * around its centre. Visual only: sizes and heights don't exist in the engine.
 */

type Rng = () => number;
type XZ = [number, number];
const C = (hex: string) => new THREE.Color(hex);

export interface IslandMeshSpec { geometry: THREE.BufferGeometry; x: number; z: number; yaw: number; radius: number }

// ---- Geometry helpers ----------------------------------------------------------------------------------

/** Irregular closed outline (n points) around the origin. */
function blob(rng: Rng, r: number, n = 12, rough = 0.28, sx = 1, sz = 1): XZ[] {
  const raw: number[] = [];
  for (let i = 0; i < n; i++) raw.push(1 - rough / 2 + rng() * rough);
  const pts: XZ[] = [];
  for (let i = 0; i < n; i++) {
    const k = (raw[(i + n - 1) % n] + raw[i] * 2 + raw[(i + 1) % n]) / 4; // smoothed
    const a = (i / n) * Math.PI * 2;
    pts.push([Math.cos(a) * r * k * sx, Math.sin(a) * r * k * sz]);
  }
  return pts;
}
const scaleXZ = (pts: XZ[], s: number, dx = 0, dz = 0): XZ[] => pts.map(([x, z]) => [x * s + dx, z * s + dz]);

/** Paint each triangle: fn(faceCentre, normalY, faceIndex) -> colour. Drops uv, adds flat normals. */
function paint(geo: THREE.BufferGeometry, fn: (c: THREE.Vector3, ny: number, i: number) => THREE.Color): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.getAttribute('uv')) g.deleteAttribute('uv');
  const pos = g.getAttribute('position');
  const n = pos.count;
  const col = new Float32Array(n * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ctr = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (let t = 0; t < n; t += 3) {
    a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); c.fromBufferAttribute(pos, t + 2);
    ctr.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    nrm.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
    const color = fn(ctr, nrm.y, t / 3);
    for (let k = 0; k < 3; k++) { col[(t + k) * 3] = color.r; col[(t + k) * 3 + 1] = color.g; col[(t + k) * 3 + 2] = color.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Vertical prism from an outline (concave OK), from y0 to y1. top: colour of up-facing faces; side: fn or colour. */
function slab(pts: XZ[], y0: number, y1: number, top: string, side: string | ((y: number, i: number) => THREE.Color)): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false, steps: 1, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, y0, 0);
  const topC = C(top), sideC = typeof side === 'string' ? C(side) : null;
  return paint(geo, (ctr, ny, i) => (ny > 0.5 ? topC : sideC ?? (side as (y: number, i: number) => THREE.Color)(ctr.y, i)));
}

/** Banded vertical cylinder (stripes by height). */
function stack(x: number, z: number, y0: number, h: number, rBot: number, rTop: number, seg: number, band: (y: number, i: number) => THREE.Color, top: string): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBot, h, seg, Math.max(1, Math.round(h / 14)));
  geo.translate(x, y0 + h / 2, z);
  const topC = C(top);
  return paint(geo, (ctr, ny, i) => (ny > 0.6 ? topC : band(ctr.y - y0, i)));
}

function solid(geo: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = colorize(geo, color);
  g.computeVertexNormals();
  return g;
}
function lump(x: number, y: number, z: number, r: number, color: string, sy = 0.8, detail = 0): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(r, detail);
  geo.scale(1, sy, 1);
  geo.translate(x, y, z);
  return solid(geo, color);
}
function disc(pts: XZ[], y: number, color: string): THREE.BufferGeometry {
  return slab(pts, y - 0.6, y, color, color);
}
/** Random point inside the unit disc scaled by r (uniform-ish). */
function inDisc(rng: Rng, r: number, sx = 1, sz = 1): XZ {
  const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * r;
  return [Math.cos(a) * d * sx, Math.sin(a) * d * sz];
}
const pick = <T,>(rng: Rng, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
const bands = (palette: string[], h: number, rng: Rng) => {
  const cols = palette.map(C);
  const edges: number[] = [];
  let y = 0;
  while (y < 2000) { y += h * (0.6 + rng() * 0.9); edges.push(y); }
  return (yy: number) => {
    let k = 0;
    while (k < edges.length && yy > edges[k]) k++;
    return cols[k % cols.length];
  };
};

/** Light seabed halo under the island (seen through the semi-transparent water) = shallows. */
function shoal(outline: XZ[]): THREE.BufferGeometry[] {
  return [disc(scaleXZ(outline, 1.5), -12, '#2f9a99'), disc(scaleXZ(outline, 1.2), -7, '#6fd8c8')];
}

// ---- Biome builders --------------------------------------------------------------------------------------

function polar(rng: Rng, R: number): THREE.BufferGeometry[] {
  const o = blob(rng, R, 12, 0.35, 1, 0.75);
  const parts = [...shoal(o), slab(o, -12, 24, '#f3f8fb', '#b9d3e2'), slab(blob(rng, R * 0.55, 9), 24, 60, '#ffffff', '#cfe3ee')];
  const n = 8 + Math.floor(rng() * 8);
  for (let i = 0; i < n; i++) {
    const [x, z] = inDisc(rng, R * 0.5, 1, 0.75);
    const h = 30 + rng() * 110;
    parts.push(solid(spike([x, 50, z], [rng() * 0.3 - 0.15, 1, rng() * 0.3 - 0.15], h * 1.4, h * 0.25, 4), pick(rng, ['#d6eef9', '#a7d6ee', '#e9f6fc'])));
  }
  for (let i = 0; i < 6; i++) { // ice floes
    const a = rng() * Math.PI * 2, d = R * (1.15 + rng() * 0.5);
    parts.push(slab(blob(rng, 25 + rng() * 45, 6), -3, 3, '#f7fbfd', '#cfe3ee').translate(Math.cos(a) * d, 0, Math.sin(a) * d));
  }
  return parts;
}

function rocky(rng: Rng, R: number): THREE.BufferGeometry[] {
  const o = blob(rng, R, 13, 0.3, 1.25, 0.8);
  const parts = [...shoal(o), slab(scaleXZ(o, 1.06), -12, 6, '#e9ddb0', '#d8c99a'), slab(o, 6, 45, '#9dbb48', '#5d5470'), slab(scaleXZ(blob(rng, R * 0.6, 9), 1, R * 0.1, -R * 0.1), 45, 85, '#8fb041', '#635a78')];
  const lean = rng() * Math.PI * 2, leanK = 0.25 + rng() * 0.2;
  const n = 10 + Math.floor(rng() * 9);
  for (let i = 0; i < n; i++) {
    const [x, z] = inDisc(rng, R * 0.6, 1.2, 0.75);
    const centre = 1 - Math.hypot(x, z) / (R * 0.9);
    const h = 60 + rng() * 140 + Math.max(0, centre) * 160;
    const dir: [number, number, number] = [Math.cos(lean) * leanK + rng() * 0.1, 1, Math.sin(lean) * leanK + rng() * 0.1];
    const col = pick(rng, ['#6f6a8a', '#87839f', '#5a5472', '#7b7393']);
    parts.push(solid(spike([x, 40, z], dir, h * 1.3, h * 0.17, 5), col));
    if (rng() < 0.6) parts.push(solid(spike([x + h * 0.08, 40, z - h * 0.05], dir, h * 0.7, h * 0.11, 4), col));
  }
  return parts;
}

function volcanic(rng: Rng, R: number): THREE.BufferGeometry[] {
  const o = blob(rng, R, 13, 0.32, 1.3, 0.8);
  const top = 110;
  const parts = [...shoal(o), slab(o, -12, top, '#e48ad8', bands(['#7f6fa3', '#8d7db3', '#a38fb8'], 22, rng)), slab(scaleXZ(blob(rng, R * 0.45, 9), 1, R * 0.55, -R * 0.15), top, top + 90, '#d9bba6', '#b39c8b')];
  const craters = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < craters; i++) {
    const t = craters === 1 ? 0 : i / (craters - 1);
    const x = (t - 0.6) * R * 1.3, z = (rng() - 0.5) * R * 0.35;
    const r = R * (0.16 + rng() * 0.08);
    const rim = new THREE.CylinderGeometry(r, r * 1.3, 26, 12, 1, false);
    rim.translate(x, top + 13, z);
    parts.push(solid(rim, '#c8ad98'));
    const pit = new THREE.CylinderGeometry(r * 0.8, r * 0.8, 2, 12);
    pit.translate(x, top + 26.2, z);
    parts.push(solid(pit, '#5a4e8f'));
    if (rng() < 0.6) for (let k = 0; k < 4; k++) parts.push(lump(x + (rng() - 0.5) * r, top + 32, z + (rng() - 0.5) * r, 14 + rng() * 12, pick(rng, ['#6fd6c0', '#4fb8a8', '#8fe8c8'])));
  }
  // tree band along one edge
  for (let k = 0; k < 14; k++) {
    const x = (rng() - 0.7) * R * 0.9, z = -R * 0.45 + rng() * R * 0.15;
    parts.push(lump(x, top + 15, z, 18 + rng() * 16, pick(rng, ['#6fd6c0', '#56c0b0', '#8fe8c8'])));
  }
  return parts;
}

function temperate(rng: Rng, R: number): THREE.BufferGeometry[] {
  // crescent: outer arc out, inner arc back
  const sweep = Math.PI * (1.45 + rng() * 0.2);
  const ring = (r0: number, r1: number, a0: number, a1: number, n: number): XZ[] => {
    const out: XZ[] = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * (i / n); const k = 0.92 + rng() * 0.16; out.push([Math.cos(a) * r1 * k, Math.sin(a) * r1 * k]); }
    for (let i = n; i >= 0; i--) { const a = a0 + (a1 - a0) * (i / n); const k = 0.92 + rng() * 0.14; out.push([Math.cos(a) * r0 * k + R * 0.12, Math.sin(a) * r0 * k]); }
    return out;
  };
  const o = ring(R * 0.5, R, 0, sweep, 16);
  const top = 150;
  const cliff = bands(['#7b74b8', '#6e67a9', '#8a7ab8'], 18, rng);
  const parts = [...shoal(o), slab(o, -12, top, '#b6cf47', cliff), slab(ring(R * 0.72, R * 0.97, sweep * 0.08, sweep * 0.6, 9), top, top + 55, '#c6da58', '#6d67a8')];
  for (let i = 0; i < 7; i++) {
    const a = rng() * sweep, d = R * (0.62 + rng() * 0.28);
    parts.push(disc(blob(rng, 35 + rng() * 60, 7, 0.6), (a < sweep * 0.6 && d > R * 0.72 ? top + 55 : top) + 0.4, i < 5 ? '#f2a65a' : '#e46fc4').translate(Math.cos(a) * d, 0, Math.sin(a) * d));
  }
  for (let i = 0; i < 5; i++) {
    const a = sweep * (0.65 + rng() * 0.3), d = R * (0.6 + rng() * 0.25);
    const h = 12 + rng() * 25;
    const hill = new THREE.ConeGeometry(h * 2.2, h, 6);
    hill.translate(Math.cos(a) * d, top + h / 2, Math.sin(a) * d);
    parts.push(solid(hill, '#a9c43f'));
  }
  return parts;
}

function tropical(rng: Rng, R: number): THREE.BufferGeometry[] {
  const o = blob(rng, R, 12, 0.25, 1.25, 0.85);
  const parts = [...shoal(o), slab(o, -12, 16, '#d8e47c', '#c2d168')];
  const stripe = bands(['#d8482f', '#ee7a45', '#c93a2a', '#f39256'], 9, rng);
  const blobs = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < blobs; i++) {
    let [x, z] = inDisc(rng, R * 0.45, 1.2, 0.7);
    let y = 16, r = R * (0.2 + rng() * 0.12);
    const levels = 1 + Math.floor(rng() * 3);
    for (let l = 0; l < levels; l++) {
      const h = 55 + rng() * 60;
      const g = new THREE.CylinderGeometry(r * 0.92, r, h, 9, Math.max(1, Math.round(h / 11)));
      g.scale(1.35, 1, 1);
      g.translate(x, y + h / 2, z);
      parts.push(paint(g, (c, ny) => (ny > 0.6 ? C('#f2945a') : stripe(c.y))));
      y += h;
      // tree clumps on top
      const trees = 2 + Math.floor(rng() * 4);
      for (let k = 0; k < trees; k++) {
        const [tx, tz] = inDisc(rng, r * 0.8, 1.3, 1);
        parts.push(lump(x + tx, y + 10, z + tz, 14 + rng() * 14, pick(rng, ['#2f7a4a', '#3f9a52', '#24603e']), 0.9, 0));
      }
      x += (rng() - 0.5) * r * 0.6; z += (rng() - 0.5) * r * 0.6; r *= 0.65;
    }
  }
  // small lime rock off the coast
  const a = rng() * Math.PI * 2;
  parts.push(lump(Math.cos(a) * R * 1.4, 4, Math.sin(a) * R * 1.05, R * 0.12, '#cfe07a', 0.35, 0));
  return parts;
}

function shallow(rng: Rng, R: number): THREE.BufferGeometry[] {
  const o = blob(rng, R, 13, 0.35, 1.2, 0.85);
  const coral = bands(['#d9475f', '#e8697f', '#c9354f'], 14, rng);
  const t1 = 120, t2 = 200;
  const upper = scaleXZ(blob(rng, R * 0.62, 10, 0.4), 1, -R * 0.15, -R * 0.1);
  const parts = [...shoal(o), slab(o, -12, t1, '#e05d76', coral), slab(upper, t1, t2, '#e2667e', coral)];
  for (let i = 0; i < 6; i++) {
    const onUpper = i < 3;
    const [x, z] = onUpper ? inDisc(rng, R * 0.32) : inDisc(rng, R * 0.6, 1.2, 0.8);
    const px = onUpper ? x - R * 0.15 : x, pz = onUpper ? z - R * 0.1 : z;
    if (!onUpper && Math.hypot(px + R * 0.15, pz + R * 0.1) < R * 0.6) continue; // under the upper tier
    const y = onUpper ? t2 : t1;
    const r = 30 + rng() * 55;
    const pool = blob(rng, r, 8, 0.5);
    parts.push(disc(scaleXZ(pool, 1.35, px, pz), y + 0.4, '#f2c96b'));
    parts.push(disc(scaleXZ(pool, 1, px, pz), y + 0.9, rng() < 0.65 ? '#36d6c0' : '#3fa9e0'));
  }
  for (let i = 0; i < 4; i++) {
    const [x, z] = inDisc(rng, R * 0.5, 1.2, 0.8);
    const g = new THREE.BoxGeometry(30 + rng() * 40, 10 + rng() * 14, 20 + rng() * 30);
    g.rotateY(rng() * Math.PI);
    g.translate(x, t2 + 4, z);
    if (Math.hypot(x + R * 0.15, z + R * 0.1) < R * 0.5) parts.push(solid(g, '#c42a48'));
  }
  return parts;
}

function desert(rng: Rng, R: number): THREE.BufferGeometry[] {
  if (rng() < 0.35) return seaStacks(rng, R);
  const o = blob(rng, R, 13, 0.3, 1.3, 0.85);
  const top = 70;
  const cliff = bands(['#a8553f', '#93442f', '#b8644a'], 14, rng);
  const parts = [...shoal(o), slab(o, -12, top, '#e48a4e', cliff)];
  for (let i = 0; i < 6; i++) {
    const [x, z] = inDisc(rng, R * 0.6, 1.2, 0.8);
    parts.push(disc(blob(rng, 30 + rng() * 60, 7, 0.7), top + 0.4, '#f0c64a').translate(x, 0, z));
  }
  // white pillars clustered on one side
  const cx = -R * 0.35, cz = (rng() - 0.5) * R * 0.3;
  const pillars = 5 + Math.floor(rng() * 5);
  const white = C('#eef0f2'), yellow = C('#e8c63c'), blue = C('#3a63c9');
  for (let i = 0; i < pillars; i++) {
    const [dx, dz] = inDisc(rng, R * 0.3);
    const h = 80 + rng() * 220, r = 16 + rng() * 16;
    const g = new THREE.CylinderGeometry(r * 0.85, r, h, 6, Math.max(1, Math.round(h / 20)));
    g.translate(cx + dx, top + h / 2, cz + dz);
    parts.push(paint(g, (_c, ny, k) => { if (ny > 0.6) return white; const hsh = (k * 2654435761) >>> 0; return hsh % 7 === 0 ? yellow : hsh % 19 === 0 ? blue : white; }));
  }
  for (let i = 0; i < 6; i++) { const [x, z] = inDisc(rng, R * 0.6, 1.2, 0.8); parts.push(lump(x, top + 4, z, 8 + rng() * 10, '#eef0f2', 0.7)); }
  // purple shrub clusters
  const clusters = 2 + Math.floor(rng() * 2);
  for (let c = 0; c < clusters; c++) {
    const [ccx, ccz] = inDisc(rng, R * 0.45, 1.2, 0.8);
    for (let k = 0; k < 14; k++) {
      const [dx, dz] = inDisc(rng, R * 0.18, 1.6, 1);
      parts.push(lump(ccx + R * 0.15 + dx, top + 8, ccz + dz, 9 + rng() * 9, pick(rng, ['#7a4fd6', '#6a3fc4', '#8a5fe6']), 0.85));
    }
  }
  return parts;
}

function seaStacks(rng: Rng, R: number): THREE.BufferGeometry[] {
  const o = blob(rng, R * 0.85, 11, 0.35, 1.3, 0.8);
  const parts = [...shoal(o), slab(o, -12, 18, '#b8d84a', '#c0563f')];
  const n = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const x = (t - 0.5) * R * 1.3, z = (rng() - 0.5) * R * 0.5;
    const h = 220 + rng() * 180, r = 60 + rng() * 45;
    const band = bands(['#b8372e', '#f4e9da', '#e8a43a', '#f2c34a', '#d65aa0', '#f4e9da', '#e8933a'], 16, rng);
    parts.push(stack(x, z, 0, h, r * 0.9, r * 1.06, 10, (y) => band(h - y), '#4caf50'));
    parts.push(lump(x, h + 6, z, r * 1.05, pick(rng, ['#4caf50', '#3f9a52', '#5fbf5a']), 0.3, 0));
  }
  return parts;
}

const BUILDERS: Record<string, (rng: Rng, R: number) => THREE.BufferGeometry[]> = {
  Polar: polar, Rocky: rocky, Volcanic: volcanic, Temperate: temperate, Tropical: tropical, Shallow: shallow, Desert: desert,
};

/** Builds one island: placement inside its tile + merged geometry. tileM = world tile side (m). */
export function buildIsland(spec: IslandSpec, tileM: number): IslandMeshSpec {
  const rng = mulberry32(spec.seed);
  const linked = [spec.neighbors & 1, spec.neighbors & 2, spec.neighbors & 4, spec.neighbors & 8].filter(Boolean).length;
  // ~0.65–1.05 km across (Behemoth 505 m); islands in a group are larger and lean toward their neighbours
  const R = tileM * (0.13 + rng() * 0.08) * (linked ? 1.2 : 1);
  let ox = (rng() - 0.5) * tileM * 0.3, oz = (rng() - 0.5) * tileM * 0.3;
  if (spec.neighbors & 1) ox -= tileM * 0.18;
  if (spec.neighbors & 2) ox += tileM * 0.18;
  if (spec.neighbors & 4) oz -= tileM * 0.18;
  if (spec.neighbors & 8) oz += tileM * 0.18;
  const parts = (BUILDERS[spec.biomeName] ?? rocky)(rng, R);
  const geometry = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  if (!geometry) throw new Error('island merge failed');
  geometry.computeBoundingSphere();
  return { geometry, x: spec.x0 + tileM / 2 + ox, z: spec.y0 + tileM / 2 + oz, yaw: rng() * Math.PI * 2, radius: R };
}

/** Minimap colours per biome (index = BIOMES order). */
export const BIOME_MAP_COLORS = ['#e9f6fc', '#7b7393', '#e48ad8', '#b6cf47', '#ee7a45', '#e05d76', '#f0b04a'];
