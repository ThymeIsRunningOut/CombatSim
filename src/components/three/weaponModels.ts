import * as THREE from 'three';
import { Part, mergeParts, box, V3 } from './lowpoly';
import { weaponFootprint } from '../../engine/weaponGrid';

/**
 * Low-poly weapon mounts on the weapon grid (Dec 14 2026), after the weapon renders: a platform covering the weapon's
 * footprint cells, deck props on the cells away from the turret (Gatling twin drums, Photon battery racks, Grenade
 * ammo crates) and a turret head that turns with the aim (barrels along +X).
 *
 * Colours: light hull plates with the red-orange accent of the renders, dark steel for mechanisms. Each part list
 * is split into `neutral` (vertex colours, tinted only by state: hit / stun / destroyed) and `accent` (white vertex
 * colours, the material carries the weapon colour) so the weapon stays readable at a glance.
 */

const WHITE = '#e6e9ed';
const LIGHT = '#c5cbd3';
const STEEL = '#59616d';
const DARK = '#2d333c';
const ORANGE = '#c8503a';
const GLOW = '#9fe8ff';

export const WEAPON_BASE_H = 2.4; // platform height (m)

function cyl(center: V3, r: number, h: number, sides = 8, axis: 'x' | 'y' | 'z' = 'y'): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, h, sides);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(...center);
  return g;
}

export interface WeaponMountGeometry {
  base: THREE.BufferGeometry;        // platform + props (neutral, vertex colours)
  baseAccent: THREE.BufferGeometry;  // platform trim in the weapon colour
  head: THREE.BufferGeometry;        // turret (neutral)
  headAccent: THREE.BufferGeometry;  // turret panels in the weapon colour
  radius: number;                    // footprint half-size, for the selection ring
}

const cache = new Map<string, WeaponMountGeometry>();

/**
 * Geometry for one weapon at a rotation, centred on its footprint centroid. cellX / cellZ = cell size (m) along
 * the hull (+X) and across (+Z, toward starboard).
 */
export function weaponMountGeometry(weaponId: string, rotation: number, cellX: number, cellZ: number): WeaponMountGeometry {
  const key = `${weaponId}|${rotation}|${cellX.toFixed(2)}|${cellZ.toFixed(2)}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const cells = weaponFootprint(weaponId, rotation);
  const cx = cells.reduce((a, c) => a + c[0] + 0.5, 0) / cells.length;
  const cz = cells.reduce((a, c) => a + c[1] + 0.5, 0) / cells.length;
  const centers = cells.map(([i, j]) => [(i + 0.5 - cx) * cellX, (j + 0.5 - cz) * cellZ] as [number, number]);
  const H = WEAPON_BASE_H;

  // ---- Platform: one plate per cell, trimmed in the weapon colour ----
  const base: Part[] = [];
  const baseAccent: Part[] = [];
  for (const [x, z] of centers) {
    base.push({ geo: box([x, H / 2, z], [cellX * 0.96, H, cellZ * 0.96]), color: STEEL });
    baseAccent.push({ geo: box([x, H + 0.08, z], [cellX * 0.84, 0.16, cellZ * 0.84]), color: WHITE }); // footprint in the weapon colour
    baseAccent.push({ geo: box([x, H * 0.55, z], [cellX * 0.98, 0.5, cellZ * 0.98]), color: WHITE });
  }
  // Props on the cells farthest from the turret (sorted far -> near)
  const far = centers.map((c) => ({ c, d: Math.hypot(c[0], c[1]) })).sort((a, b) => b.d - a.d).map((o) => o.c);
  const s = Math.min(cellX, cellZ);

  // ---- Turret head (barrels along +X), sitting on the platform ----
  const head: Part[] = [];
  const headAccent: Part[] = [];
  const y0 = H;

  if (weaponId === 'gatling_gun') {
    // Twin ammo drums on the far cell
    const [x, z] = far[0];
    const across = cellZ >= cellX; // line the drums up along the longer side
    for (const k of [-1, 1]) {
      const dx = across ? 0 : k * s * 0.22, dz = across ? k * s * 0.22 : 0;
      base.push({ geo: cyl([x + dx, H + 3.2, z + dz], s * 0.2, 6.4, 10), color: WHITE });
      base.push({ geo: cyl([x + dx, H + 6.5, z + dz], s * 0.12, 0.6, 10), color: DARK });
      base.push({ geo: box([x + dx, H + 4.6, z + dz], [s * 0.2, 0.9, s * 0.42]), color: ORANGE });
    }
    // Pedestal, armoured box, rotary barrel cluster
    head.push({ geo: cyl([0, y0 + 1.5, 0], 4.6, 3, 8), color: DARK });
    head.push({ geo: box([0, y0 + 6, 0], [9, 6, 8]), color: WHITE });
    headAccent.push({ geo: box([0.5, y0 + 6.2, 4.15], [6, 3, 0.5]), color: WHITE });
    headAccent.push({ geo: box([0.5, y0 + 6.2, -4.15], [6, 3, 0.5]), color: WHITE });
    head.push({ geo: cyl([6, y0 + 6, 0], 2.2, 3, 8, 'x'), color: STEEL });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      head.push({ geo: box([13, y0 + 6 + Math.sin(a) * 1.3, Math.cos(a) * 1.3], [12, 0.7, 0.7]), color: DARK });
    }
    head.push({ geo: cyl([18.6, y0 + 6, 0], 2, 1.2, 8, 'x'), color: STEEL });
  } else if (weaponId === 'photon_gun') {
    // Battery racks: a row of capsules on the two farthest cells
    for (const [x, z] of far.slice(0, 2)) {
      base.push({ geo: box([x, H + 0.8, z], [cellX * 0.8, 1.6, cellZ * 0.8]), color: DARK });
      const alongX = cellX >= cellZ;
      for (const k of [-1, 0, 1]) {
        const off = k * s * 0.26;
        base.push({
          geo: cyl([x + (alongX ? 0 : off), H + 2.8, z + (alongX ? off : 0)], s * 0.12, s * 0.62, 8, alongX ? 'x' : 'z'),
          color: WHITE,
        });
      }
      base.push({ geo: box([x, H + 2.8, z], [alongX ? 0.6 : cellX * 0.8, 0.6, alongX ? cellZ * 0.8 : 0.6]), color: GLOW });
    }
    // Heavy housing, long emitter barrel with a glowing tip
    head.push({ geo: box([0, y0 + 2, 0], [12, 4, 10]), color: DARK });
    head.push({ geo: box([-0.5, y0 + 7, 0], [11, 6, 8.5]), color: WHITE });
    headAccent.push({ geo: box([-1, y0 + 10.3, 0], [8, 0.8, 6]), color: WHITE });
    headAccent.push({ geo: box([-0.5, y0 + 7, 4.4], [8, 2.2, 0.4]), color: WHITE });
    headAccent.push({ geo: box([-0.5, y0 + 7, -4.4], [8, 2.2, 0.4]), color: WHITE });
    head.push({ geo: box([13, y0 + 7.5, 0], [16, 1.8, 1.8]), color: LIGHT });
    head.push({ geo: box([9, y0 + 7.5, 0], [4, 3, 3]), color: STEEL });
    head.push({ geo: cyl([21.3, y0 + 7.5, 0], 1.4, 1, 8, 'x'), color: GLOW });
    head.push({ geo: box([-7, y0 + 7, 0], [3, 4, 6]), color: STEEL });
  } else if (weaponId === 'grenade_launcher') {
    // Ammo crates on the two farthest cells
    for (const [x, z] of far.slice(0, 2)) {
      base.push({ geo: box([x - s * 0.15, H + 1.6, z], [s * 0.4, 3.2, s * 0.5]), color: STEEL });
      base.push({ geo: box([x + s * 0.2, H + 1.2, z + s * 0.1], [s * 0.3, 2.4, s * 0.35]), color: ORANGE });
      base.push({ geo: box([x - s * 0.15, H + 3.3, z], [s * 0.42, 0.25, s * 0.52]), color: LIGHT });
    }
    // Rotating ring, round drum, triple short tubes
    headAccent.push({ geo: cyl([0, y0 + 1.4, 0], 8, 2.8, 12), color: WHITE });
    head.push({ geo: cyl([0, y0 + 3.2, 0], 6.5, 1, 12), color: DARK });
    head.push({ geo: box([0, y0 + 7, 0], [10, 6.5, 10]), color: WHITE });
    head.push({ geo: box([-1, y0 + 10.8, 0], [6, 1.2, 6]), color: LIGHT });
    for (const z of [-2.7, 0, 2.7]) {
      head.push({ geo: box([8, y0 + 7.4, z], [7, 2.3, 2.3]), color: DARK });
      head.push({ geo: box([11.6, y0 + 7.4, z], [0.4, 2.7, 2.7]), color: STEEL });
    }
  } else {
    // Any other weapon: generic box turret with one barrel
    head.push({ geo: cyl([0, y0 + 1.5, 0], 5, 3, 8), color: DARK });
    head.push({ geo: box([0, y0 + 6, 0], [10, 6, 9]), color: WHITE });
    head.push({ geo: box([10, y0 + 6.5, 0], [12, 2, 2]), color: STEEL });
    headAccent.push({ geo: box([0, y0 + 9.2, 0], [8, 0.6, 7]), color: WHITE });
  }

  const xs = centers.map((c) => Math.abs(c[0]) + cellX / 2), zs = centers.map((c) => Math.abs(c[1]) + cellZ / 2);
  const out: WeaponMountGeometry = {
    base: mergeParts(base),
    baseAccent: mergeParts(baseAccent),
    head: mergeParts(head),
    headAccent: mergeParts(headAccent),
    radius: Math.max(...xs, ...zs),
  };
  cache.set(key, out);
  return out;
}
