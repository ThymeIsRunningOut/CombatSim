/**
 * Crew species and specializations (Dec 2026). Stat multipliers are all 1.0 (the crew sim already reads them: HP, PDW
 * damage / range / fire rate, move speed). The one specialization with an effect is Defence (Dec 30 2026): +25% damage
 * on the weapon they crew and on their PDW, before armor (crewConfig.defenceDamageBonus). The other three work outside
 * combat, so they stay labels in the sim.
 */

export type CrewSpecies = 'human' | 'crabari' | 'nasobi' | 'knidaria' | 'auri' | 'aetherids';
export type CrewSpecialization = 'defence' | 'engineering' | 'research' | 'service';

/** Per-trait stat multipliers (1 = no change). Species and specialization multiply together. */
export interface CrewStatMods {
  hp: number;
  pdwDamage: number;
  pdwRange: number;
  pdwFireRate: number;
  moveSpeed: number;
}

export const NEUTRAL_MODS: CrewStatMods = { hp: 1, pdwDamage: 1, pdwRange: 1, pdwFireRate: 1, moveSpeed: 1 };

export interface CrewSpeciesDef {
  id: CrewSpecies;
  name: string;
  /** Badge colour when there is no portrait art yet. */
  color: string;
  mods: CrewStatMods;
}

export interface CrewSpecializationDef {
  id: CrewSpecialization;
  name: string;
  color: string;
  mods: CrewStatMods;
}

export const CREW_SPECIES: CrewSpeciesDef[] = [
  { id: 'human', name: 'Human', color: '#C9A15A', mods: { ...NEUTRAL_MODS } },
  { id: 'crabari', name: 'Crabari', color: '#B5553A', mods: { ...NEUTRAL_MODS } },
  { id: 'nasobi', name: 'Nasobi', color: '#6E8F4E', mods: { ...NEUTRAL_MODS } },
  { id: 'knidaria', name: 'Knidaria', color: '#B07CC6', mods: { ...NEUTRAL_MODS } },
  { id: 'auri', name: 'Auri', color: '#D6A019', mods: { ...NEUTRAL_MODS } },
  { id: 'aetherids', name: 'Aetherids', color: '#4F7FC2', mods: { ...NEUTRAL_MODS } },
];

export const CREW_SPECIALIZATIONS: CrewSpecializationDef[] = [
  { id: 'defence', name: 'Defence', color: '#E25A73', mods: { ...NEUTRAL_MODS } },
  { id: 'engineering', name: 'Engineering', color: '#D6A019', mods: { ...NEUTRAL_MODS } },
  { id: 'research', name: 'Research', color: '#0FAFC1', mods: { ...NEUTRAL_MODS } },
  { id: 'service', name: 'Service', color: '#2FC372', mods: { ...NEUTRAL_MODS } },
];

/** Chance that a crew member has a specialization (picked evenly among the four); crewConfig.specializationChance. */
export const CREW_SPECIALIZATION_CHANCE = 0.15;
/** Extra raw damage of a weapon crewed by a Defence specialist, and of their PDW; crewConfig.defenceDamageBonus. */
export const DEFENCE_DAMAGE_BONUS = 0.25;

/** Defence crew expected on a ship of this size: 50 x 15% x 1/4 = 1.9 -> 2 (the Average run of the Measured TTK matrix). */
export const expectedDefenceCrew = (crew: number, chance: number = CREW_SPECIALIZATION_CHANCE) =>
  Math.round((crew * chance) / CREW_SPECIALIZATIONS.length);

/** Raw damage multiplier of a crew member's weapon or PDW. */
export const defenceDamageMul = (spec: CrewSpecialization | null | undefined, bonus: number = DEFENCE_DAMAGE_BONUS) =>
  (spec === 'defence' ? 1 + Math.max(0, bonus) : 1);

/** Default crew: all humans. Weights are relative (they don't have to add up to 1). */
export const DEFAULT_SPECIES_MIX: Partial<Record<CrewSpecies, number>> = { human: 1 };

export const speciesDef = (id: CrewSpecies | undefined): CrewSpeciesDef =>
  CREW_SPECIES.find((s) => s.id === id) ?? CREW_SPECIES[0];

export const specializationDef = (id: CrewSpecialization | null | undefined): CrewSpecializationDef | undefined =>
  id ? CREW_SPECIALIZATIONS.find((s) => s.id === id) : undefined;

/** Combined multipliers for one crew member. */
export function crewStatMods(species: CrewSpecies | undefined, spec: CrewSpecialization | null | undefined): CrewStatMods {
  const a = speciesDef(species).mods;
  const b = specializationDef(spec)?.mods ?? NEUTRAL_MODS;
  return {
    hp: a.hp * b.hp,
    pdwDamage: a.pdwDamage * b.pdwDamage,
    pdwRange: a.pdwRange * b.pdwRange,
    pdwFireRate: a.pdwFireRate * b.pdwFireRate,
    moveSpeed: a.moveSpeed * b.moveSpeed,
  };
}

/* ---------- Deterministic trait rolls (never touch the engine RNG, so seeded runs replay the same) ---------- */

/** 32-bit string hash (FNV-1a). */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** mulberry32 stream seeded from a string. */
export function traitRng(seed: string): () => number {
  let a = hashString(seed) || 1;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pickSpecies(mix: Partial<Record<CrewSpecies, number>> | undefined, r: number): CrewSpecies {
  const entries = Object.entries(mix && Object.keys(mix).length ? mix : DEFAULT_SPECIES_MIX)
    .filter(([, w]) => (w ?? 0) > 0) as Array<[CrewSpecies, number]>;
  const total = entries.reduce((s, [, w]) => s + w, 0);
  if (total <= 0) return 'human';
  let x = r * total;
  for (const [id, w] of entries) { x -= w; if (x < 0) return id; }
  return entries[entries.length - 1][0];
}

export function rollSpecialization(r1: number, r2: number, chance: number = CREW_SPECIALIZATION_CHANCE): CrewSpecialization | null {
  if (r1 >= chance) return null;
  return CREW_SPECIALIZATIONS[Math.min(CREW_SPECIALIZATIONS.length - 1, Math.floor(r2 * CREW_SPECIALIZATIONS.length))].id;
}

const NAMES: Record<CrewSpecies, { first: string[]; last: string[] }> = {
  human: {
    first: ['Valar', 'Mira', 'Oren', 'Lena', 'Tomas', 'Ilya', 'Sana', 'Dario', 'Yuki', 'Ada', 'Nikolai', 'Rhea', 'Jonah', 'Esme', 'Kofi', 'Petra'],
    last: ['Morghulis', 'Kessler', 'Okafor', 'Varga', 'Lindqvist', 'Moreau', 'Tanaka', 'Novak', 'Haldane', 'Ruiz', 'Brannigan', 'Sato', 'Iversen', 'Castellan'],
  },
  crabari: { first: ['Krrak', 'Shell', 'Tzor', 'Hask', 'Brakk', 'Quell', 'Grith', 'Pinch'], last: ['of the Reef', 'Deepclaw', 'Saltback', 'Tidebreaker', 'Coralborn', 'Hardshell'] },
  nasobi: { first: ['Nasu', 'Obbo', 'Snif', 'Ruun', 'Hollo', 'Moba', 'Tumm', 'Pell'], last: ['Longnose', 'Mudwalker', 'Fernsnout', 'Broadhorn', 'Reedtrunk', 'Bogmoss'] },
  knidaria: { first: ['Aelis', 'Vuun', 'Lirra', 'Shae', 'Ommi', 'Thal', 'Neyu', 'Pelagi'], last: ['Bloomdrift', 'Of Seven Fronds', 'Stingveil', 'Tidepetal', 'Glowmantle', 'Deepbell'] },
  auri: { first: ['Aurel', 'Sol', 'Ilia', 'Kaen', 'Vesh', 'Ora', 'Tain', 'Lume'], last: ['Brightwing', 'Sunmote', 'Goldcrest', 'Dawnspire', 'Glimmer', 'Halo'] },
  aetherids: { first: ['Fin', 'Glub', 'Ixi', 'Moru', 'Vel', 'Quo', 'Siba', 'Nuu'], last: ['Gillwhisper', 'Stormfin', 'Bluegill', 'Waverider', 'Sparkfin', 'Driftcurrent'] },
};

export function crewName(species: CrewSpecies, seed: string): string {
  const r = traitRng(`name:${seed}`);
  const n = NAMES[species] ?? NAMES.human;
  return `${n.first[Math.floor(r() * n.first.length)]} ${n.last[Math.floor(r() * n.last.length)]}`;
}
