/**
 * Building utilities (Dec 2026). Housing and workplace (job / energy) buildings have UTILITY_SLOTS slots.
 * The only utility so far is the Personal Defence Kit: each crew member who lives or works in the building spends
 * one charge to arm for one combat when the player engages them (workplace kit first, then housing).
 * Removing a kit voids its remaining charges; a kit with no charges left disappears.
 */

export type UtilityType = 'pdk';

export interface UtilityDef {
  id: UtilityType;
  name: string;
  short: string;
  charges: number;
  description: string;
}

export const UTILITY_SLOTS = 3;

export const UTILITY_DEFS: Record<UtilityType, UtilityDef> = {
  pdk: {
    id: 'pdk',
    name: 'Personal Defence Kit',
    short: 'PDK',
    charges: 10,
    description: 'Arms crew who live or work here. One charge per crew member per combat when you engage them. Removing the kit voids its charges.',
  },
};

export interface UtilityItem {
  type: UtilityType;
  charges: number;
  maxCharges: number;
}

export const newUtility = (type: UtilityType): UtilityItem => ({ type, charges: UTILITY_DEFS[type].charges, maxCharges: UTILITY_DEFS[type].charges });
