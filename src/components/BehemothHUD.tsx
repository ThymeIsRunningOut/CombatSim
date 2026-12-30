import React, { useState } from 'react';
import { traverseArcDeg } from '../engine/weapons';
import { BehemothState, WeaponSlot, WeaponDef, BuildingDef, BuildingSlot, DeckLoadoutPreset } from '../types/combat';
import { Users, Shield, Zap, AlertTriangle, RefreshCw, X, Heart } from 'lucide-react';
import { GameStatBar, GamePortrait, GAME_ART } from './ui/Game';

interface BehemothHUDProps {
  onOpenDeckBuilder?: () => void;
  onOpenWeaponGrid?: () => void;
  onOpenCrewManagement?: () => void;
  behemoth: BehemothState;
  weapons: WeaponDef[];
  onSelectSlot?: (slot: WeaponSlot) => void;
  selectedSlotId?: string;
  onAssignWeaponToSlot: (slotId: string, weaponId: string | null) => void;
  onClearAllSlots?: () => void;
  onAutoFillSlots?: (weaponId: string) => void;
  buildings?: BuildingDef[];
  onAssignBuildingToSlot?: (slotId: string, buildingId: string | null) => void;
  onSetCrew?: (crew: number) => void;
  onSetCrewMemberHp?: (hp: number) => void;
  onAssignCrewToBuilding?: (slotId: string, delta: number) => void;
  onLoadCharges?: (slotId?: string) => void;
  onUpdateBuildingSlotHealth?: (slotId: string, health: number) => void;
  onSetAllBuildingsHealth?: (maxHealth: number) => void;
  onUpdateSlotRotationCap?: (slotId: string, cap: number) => void;
  onUpdateAllRotationCaps?: (cap: number) => void;
  deckPresets?: DeckLoadoutPreset[];
  onLoadDeckPreset?: (id: string) => void;
  onSaveDeckPreset?: (codeName: string, note?: string, overwriteId?: string) => string;
  onDeleteDeckPreset?: (id: string) => void;
  onResetBehemoth?: () => void;
}

export const BehemothHUD: React.FC<BehemothHUDProps> = ({
  behemoth,
  weapons,
  onSelectSlot,
  selectedSlotId,
  onAssignWeaponToSlot,
  onClearAllSlots,
  onAutoFillSlots,
  buildings = [],
  onAssignBuildingToSlot,
  onSetCrew,
  onSetCrewMemberHp,
  onAssignCrewToBuilding,
  onLoadCharges,
  onUpdateBuildingSlotHealth,
  onSetAllBuildingsHealth,
  onUpdateSlotRotationCap,
  onUpdateAllRotationCaps,
  deckPresets = [],
  onLoadDeckPreset,
  onSaveDeckPreset,
  onDeleteDeckPreset,
  onResetBehemoth,
  onOpenCrewManagement,
  onOpenDeckBuilder,
  onOpenWeaponGrid,
}) => {
  // Deck loadout presets
  const [presetId, setPresetId] = useState<string>('');
  const [savingName, setSavingName] = useState<string | null>(null);
  const activePreset = deckPresets.find((p) => p.id === presetId);
  const [collapsed, setCollapsed] = useState(false);
  const [globalRotationCap, setGlobalRotationCap] = useState<number>(225);

  const hullPercent = Math.max(0, Math.min(100, (behemoth.hullHp / behemoth.maxHullHp) * 100));
  const tiltAbs = Math.abs(behemoth.tiltAngle);
  const isListingHeavy = tiltAbs > 20;
  const isCapsizing = tiltAbs >= behemoth.maxTiltSafe;

  const portSlots = behemoth.slots.filter((s) => s.row === 'port');
  const starboardSlots = behemoth.slots.filter((s) => s.row === 'starboard');
  const aftSlots = behemoth.slots.filter((s) => s.row === 'aft');

  const deckBuildings = behemoth.buildingSlots.filter((b) => b.building);
  const crewPercent = behemoth.maxCrew > 0 ? Math.max(0, Math.min(100, (behemoth.crew / behemoth.maxCrew) * 100)) : 0;

  // 3-Track Crew Allocation: Each crew member can be assigned to 1 Housing, 1 Job, and 1 Service
  const housingAssigned = behemoth.buildingSlots
    .filter((b) => b.building && (b.building.crewRole === 'housing' || b.building.category === 'housing'))
    .reduce((sum, b) => sum + (b.assignedCrew || 0), 0);
  const jobsAssigned = behemoth.buildingSlots
    .filter((b) => b.building && (b.building.crewRole === 'job' || (!b.building.crewRole && b.building.category !== 'housing' && b.building.category !== 'service')))
    .reduce((sum, b) => sum + (b.assignedCrew || 0), 0)
    + behemoth.slots.filter((s) => s.weapon && s.gunnerId).length; // weapon crew: the weapon is their workplace
  const serviceAssigned = behemoth.buildingSlots
    .filter((b) => b.building && (b.building.crewRole === 'service' || b.building.category === 'service'))
    .reduce((sum, b) => sum + (b.assignedCrew || 0), 0);

  const unassignedHousing = Math.max(0, behemoth.crew - housingAssigned);
  const unassignedJobs = Math.max(0, behemoth.crew - jobsAssigned);
  const unassignedService = Math.max(0, behemoth.crew - serviceAssigned);

  // Building groupings for organized dropdown selection
  const jobBuildings = buildings.filter((b) => b.category === 'job');
  const energyBuildings = buildings.filter((b) => b.category === 'energy');
  const housingBuildings = buildings.filter((b) => b.category === 'housing');
  const serviceBuildings = buildings.filter((b) => b.category === 'service');
  const otherBuildings = buildings.filter((b) => !b.category || (!['job', 'energy', 'housing', 'service'].includes(b.category)));

  const renderBuildingCard = (slot: BuildingSlot) => {
    const b = slot.building;
    const hpPct = slot.maxHealth > 0 ? (slot.health / slot.maxHealth) * 100 : 0;
    const destroyed = !!b && slot.health <= 0;
    const requiredCrew = b?.requiredCrew ?? (b?.category === 'housing' ? 0 : 1);
    const maxCrew = b?.maxCrew ?? 6;
    const assigned = slot.assignedCrew || 0;
    const isUnmanned = !!b && !destroyed && requiredCrew > 0 && assigned < requiredCrew;
    const role: 'housing' | 'job' | 'service' = b?.crewRole || (b?.category === 'housing' ? 'housing' : b?.category === 'service' ? 'service' : 'job');
    const unassignedInRole = role === 'housing' ? unassignedHousing : role === 'service' ? unassignedService : unassignedJobs;
    const isSelected = selectedSlotId === slot.id;

    const roleBadge = role === 'housing'
      ? { label: 'HOUSING', color: 'bg-sky-500/20 text-sky-300 border-sky-500/30' }
      : role === 'service'
      ? { label: 'SERVICE', color: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' }
      : { label: 'JOB', color: 'bg-amber-500/20 text-amber-300 border-amber-500/30' };

    return (
      <div
        key={slot.id}
        onClick={() => {
          if (onSelectSlot) onSelectSlot({ id: slot.id } as any);
        }}
        title={
          b
            ? `[${roleBadge.label}] ${b.name} (${b.subCategory || b.tier || b.category || ''}): ${Math.round(slot.health)}/${slot.maxHealth} HP | Crew: ${assigned}/${maxCrew} (req: ${requiredCrew})${
                destroyed
                  ? ' (DESTROYED)'
                  : slot.isStunned
                  ? ` (STUNNED ${slot.stunTimer.toFixed(1)}s)`
                  : isUnmanned
                  ? ' (UNMANNED - INACTIVE)'
                  : slot.isOffline
                  ? ' (OFFLINE)'
                  : slot.isDiverted
                  ? ' (POWERED DOWN: energy diverted to Overdrive)'
                  : ''
              }`
            : 'Empty building slot'
        }
        className={`px-1.5 py-1 rounded border flex flex-col gap-1 transition-all cursor-pointer relative ${
          isSelected
            ? 'border-cyan-400 bg-cyan-950/60 ring-2 ring-cyan-400/70 shadow-[0_0_15px_rgba(6,182,212,0.4)] scale-[1.01]'
            : b && !destroyed && (slot.isStunned || slot.isOffline)
            ? 'border-amber-500/60 bg-amber-950/20 animate-pulse'
            : b && !destroyed && slot.isDiverted
            ? 'border-violet-500/60 bg-violet-950/30 opacity-70'
            : isUnmanned
            ? 'border-rose-500/50 bg-rose-950/20'
            : destroyed
            ? 'border-rose-900/60 bg-rose-950/20'
            : b
            ? 'border-slate-800 bg-slate-900/90 hover:border-slate-700'
            : 'border-dashed border-slate-800/80 bg-slate-950/40 hover:border-slate-700'
        }`}
      >
        {/* Slot ID and Badges */}
        <div className="flex items-center justify-between gap-1">
          <span className={`text-[10px] font-mono font-bold ${isSelected ? 'text-cyan-300' : 'text-slate-400'}`}>
            {deckBuildings.indexOf(slot) + 1}
          </span>
          <div className="flex items-center gap-1">
            {b && (
              <span className={`text-[9px] px-1 py-0.2 border rounded font-mono font-bold flex-shrink-0 ${roleBadge.color}`}>
                {roleBadge.label}
              </span>
            )}
            {isUnmanned && (
              <span className="text-[9px] px-1 bg-rose-500/20 text-rose-300 font-bold rounded flex-shrink-0">UNMANNED</span>
            )}
          </div>
        </div>

        {/* Building selector dropdown - full width */}
        <select
          value={b ? b.id : ''}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onAssignBuildingToSlot && onAssignBuildingToSlot(slot.id, e.target.value || null)}
          className={`w-full bg-slate-950/80 border border-slate-800 rounded px-1 py-0.5 text-[10px] font-mono outline-none truncate ${
            destroyed ? 'text-rose-400 line-through' : b ? 'text-slate-200' : 'text-slate-500'
          }`}
        >
          <option value="" className="bg-slate-900 text-slate-400">Empty Slot</option>
          {jobBuildings.length > 0 && (
            <optgroup label="🏭 Job" className="bg-slate-900 text-amber-300 font-bold">
              {jobBuildings.map((bd) => (
                <option key={bd.id} value={bd.id} className="bg-slate-900 text-slate-200 font-normal">
                  {bd.name} ({bd.maxCrew}p)
                </option>
              ))}
            </optgroup>
          )}
          {energyBuildings.length > 0 && (
            <optgroup label="⚡ Energy & Utility" className="bg-slate-900 text-yellow-300 font-bold">
              {energyBuildings.map((bd) => (
                <option key={bd.id} value={bd.id} className="bg-slate-900 text-slate-200 font-normal">
                  {bd.name} ({bd.maxCrew}p)
                </option>
              ))}
            </optgroup>
          )}
          {housingBuildings.length > 0 && (
            <optgroup label="🏠 Housing" className="bg-slate-900 text-sky-300 font-bold">
              {housingBuildings.map((bd) => (
                <option key={bd.id} value={bd.id} className="bg-slate-900 text-slate-200 font-normal">
                  {bd.name} ({bd.maxCrew} cap)
                </option>
              ))}
            </optgroup>
          )}
          {serviceBuildings.length > 0 && (
            <optgroup label="🛎️ Service" className="bg-slate-900 text-emerald-300 font-bold">
              {serviceBuildings.map((bd) => (
                <option key={bd.id} value={bd.id} className="bg-slate-900 text-slate-200 font-normal">
                  {bd.name} ({bd.maxCrew}p)
                </option>
              ))}
            </optgroup>
          )}
          {otherBuildings.length > 0 && (
            <optgroup label="📦 Custom" className="bg-slate-900 text-purple-300 font-bold">
              {otherBuildings.map((bd) => (
                <option key={bd.id} value={bd.id} className="bg-slate-900 text-slate-200 font-normal">
                  {bd.name} ({bd.maxCrew}p)
                </option>
              ))}
            </optgroup>
          )}
        </select>

        <div className="h-0.5 bg-slate-800 rounded-full overflow-hidden">
          {b && <div className="h-full" style={{ width: `${hpPct}%`, backgroundColor: b.color }} />}
        </div>

        {/* Health Display & Quick Assignment */}
        {b && (
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span className="flex items-center gap-0.5">
              <Heart className="w-2.5 h-2.5 text-emerald-400" />
              <span>HP:</span>
            </span>
            {onUpdateBuildingSlotHealth ? (
              <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                <input
                  type="number"
                  min={1}
                  max={2000}
                  value={Math.round(slot.health)}
                  onChange={(e) => onUpdateBuildingSlotHealth(slot.id, Math.max(1, Number(e.target.value) || 1))}
                  className="w-9 bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded px-0.5 py-0 text-emerald-300 font-bold text-right text-[10px] outline-none"
                  title="Assign / edit health for this building slot"
                />
                <span className="text-slate-500 font-bold">/{slot.maxHealth}</span>
              </div>
            ) : (
              <span className="text-emerald-300 font-bold">{Math.round(slot.health)}/{slot.maxHealth}</span>
            )}
          </div>
        )}

        {/* Crew Station Assignment Controls */}
        {b && !destroyed && (
          <div className="flex items-center justify-between text-[10px] font-mono bg-slate-950/60 rounded px-1 py-0.5 border border-slate-800/70">
            <span className="text-slate-400 flex items-center gap-0.5">
              <Users className="w-2.5 h-2.5 text-emerald-400" />
              <span>CREW:</span>
            </span>
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => onAssignCrewToBuilding && onAssignCrewToBuilding(slot.id, -1)}
                disabled={assigned <= 0}
                className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-slate-800 text-slate-200 font-bold"
                title="Remove 1 crew member"
              >
                -
              </button>
              <span className={`font-bold ${isUnmanned ? 'text-rose-400' : 'text-cyan-300'}`}>
                {assigned}/{maxCrew}
              </span>
              <button
                type="button"
                onClick={() => onAssignCrewToBuilding && onAssignCrewToBuilding(slot.id, 1)}
                disabled={unassignedInRole <= 0 || assigned >= maxCrew}
                className="w-4 h-4 flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-slate-800 text-slate-200 font-bold"
                title={`Assign 1 crew member (${unassignedInRole} unassigned in ${role.toUpperCase()})`}
              >
                +
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderSlotCard = (slot: WeaponSlot, prefix: string, accentColor: string) => {
    const isSelected = selectedSlotId === slot.id;
    const hasWeapon = slot.weapon !== null;
    const ammoPercent = hasWeapon && slot.weapon!.ammoCapacity > 0
      ? (slot.currentAmmo / slot.weapon!.ammoCapacity) * 100
      : 0;

    return (
      <div
        key={slot.id}
        onClick={() => {
          if (onSelectSlot) onSelectSlot(slot);
        }}
        className={`p-1.5 rounded-lg border transition-all cursor-pointer relative ${
          isSelected
            ? `${accentColor === 'cyan' ? 'border-cyan-400 bg-cyan-950/50' : 'border-blue-400 bg-blue-950/50'} ring-2 ring-cyan-400/70 shadow-lg`
            : slot.isStunned
            ? 'border-amber-500/50 bg-amber-950/20'
            : hasWeapon
            ? 'border-slate-800 bg-slate-900/90 hover:border-slate-700'
            : 'border-dashed border-slate-800/80 bg-slate-950/40 hover:border-slate-700'
        }`}
      >
        {/* Slot Header */}
        <div className="flex items-center justify-between mb-0.5">
          <span className="text-[10px] font-mono font-bold text-slate-400">
            {prefix}-{slot.slotIndex + 1}
          </span>

          <div className="flex items-center gap-1">
            {slot.isStunned ? (
              <span className="text-[10px] px-1 bg-amber-500/20 text-amber-300 rounded font-mono animate-pulse">STUN</span>
            ) : slot.isReloading ? (
              <span className="text-[10px] px-1 bg-cyan-500/20 text-cyan-300 rounded font-mono flex items-center gap-0.5">
                <RefreshCw className="w-2 h-2 animate-spin" /> RLD
              </span>
            ) : hasWeapon && slot.crewState === 'unmanned' ? (
              <span className="text-[10px] px-1 bg-rose-600 text-white rounded font-mono font-bold" title="No crew member assigned: this weapon doesn't fire">UNMANNED</span>
            ) : hasWeapon && slot.crewState === 'away' ? (
              <span className="text-[10px] px-1 bg-amber-500/20 text-amber-300 rounded font-mono" title="Its gunner is fighting with a PDW: this weapon doesn't fire until combat ends or they stand down">GUNNER AWAY</span>
            ) : hasWeapon ? (
              <span className={`text-[10px] font-mono ${slot.isFiring ? 'text-emerald-400 font-bold' : 'text-slate-500'}`}>
                {slot.isFiring ? 'FIRING' : 'READY'}
              </span>
            ) : (
              <span className="text-[10px] font-mono text-slate-600 font-bold">EMPTY</span>
            )}

            {/* Quick Remove Button */}
            {hasWeapon && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onAssignWeaponToSlot(slot.id, null);
                }}
                className="p-0.5 text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 rounded transition-all"
                title="Remove weapon from this slot"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        </div>

        {/* Slot Weapon Dropdown - Actually drops down cleanly */}
        <div className="flex items-center gap-1 my-0.5">
          {hasWeapon && (
            <span
              className="w-2 h-2 rounded-full flex-shrink-0"
              style={{ backgroundColor: slot.weapon!.color }}
              title={`${slot.weapon!.name} (${slot.weapon!.damageType})`}
            />
          )}
          <select
            value={slot.weapon?.id || ''}
            onChange={(e) => {
              const val = e.target.value || null;
              if (onSelectSlot) onSelectSlot(slot);
              onAssignWeaponToSlot(slot.id, val);
            }}
            onClick={(e) => e.stopPropagation()}
            className={`flex-1 min-w-0 bg-slate-950/90 border rounded px-1.5 py-0.5 text-[10px] font-semibold outline-none transition-colors cursor-pointer truncate ${
              hasWeapon
                ? 'border-slate-800 hover:border-slate-600 text-slate-200'
                : 'border-dashed border-slate-700/80 hover:border-slate-500 text-slate-400'
            }`}
            title="Click to select or equip weapon"
          >
            <option value="" className="bg-slate-900 text-slate-400">
              {hasWeapon ? 'Empty Slot (Unequip)' : 'Equip Weapon...'}
            </option>
            {weapons.map((w) => (
              <option key={w.id} value={w.id} className="bg-slate-900 text-slate-200">
                {w.name} ({w.damageType})
              </option>
            ))}
          </select>
        </div>

        {/* Ammo & Charge Supply Bar */}
        {hasWeapon && (
          <div className="mt-1 flex flex-col gap-0.5">
            <div className="flex justify-between items-center text-[10px] font-mono text-slate-400">
              <span className="truncate">{slot.weapon!.ammoType}</span>
              <span className="text-cyan-300 font-bold">{Math.ceil(slot.currentAmmo)}/{slot.weapon!.ammoCapacity}{slot.weapon!.damageType === 'Energy' ? ' s' : ''}</span>
            </div>
            <div className="h-0.5 bg-slate-800 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all ${accentColor === 'cyan' ? 'bg-cyan-500' : 'bg-blue-500'}`}
                style={{ width: `${ammoPercent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[9px] font-mono text-slate-500">
              <span title={`Total projectile charges consumed by this mount: ${slot.totalChargesUsed ?? 0}`}>
                Used: <span className="text-amber-400/90 font-bold">{slot.totalChargesUsed ?? 0}</span>
              </span>
              {onLoadCharges && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onLoadCharges(slot.id);
                  }}
                  className="px-1 py-0.2 bg-cyan-950/70 hover:bg-cyan-900 border border-cyan-800/60 rounded text-cyan-300 text-[9px] font-bold transition-colors"
                  title={`Load new ${slot.weapon?.packName || 'supply pack'}`}
                >
                  + Pack
                </button>
              )}
            </div>
          </div>
        )}

        {/* Weapon crew: one slot per weapon (assigned in Crew Management) */}
        {hasWeapon && (
          <div className="mt-0.5 flex items-center justify-between text-[10px] font-mono">
            <span className="text-slate-500">
              Crew:{' '}
              {!slot.crewState || slot.crewState === 'unmanned' ? <span className="text-rose-300 font-bold">none</span>
                : (slot.crewDamageMul ?? 1) > 1 ? <span className="text-emerald-300 font-bold">Defence +{Math.round((slot.crewDamageMul! - 1) * 100)}%</span>
                : <span className="text-slate-300">regular</span>}
            </span>
            {onOpenCrewManagement && (
              <button type="button" onClick={(e) => { e.stopPropagation(); onOpenCrewManagement(); }} className="text-cyan-300 hover:text-white" title="Assign weapon crew in Crew Management → Workplace">
                {slot.crewState === 'unmanned' ? 'Assign' : 'Change'}
              </button>
            )}
          </div>
        )}

        {/* Mount Traverse Cap Control */}
        {hasWeapon && onUpdateSlotRotationCap && (
          <div
            className="mt-0.5 flex items-center justify-between text-[9px] font-mono text-slate-400"
            onClick={(e) => e.stopPropagation()}
          >
            <span title="Optional per-mount traverse limit (deck protection). The weapon cone applies when it is narrower.">Limit:</span>
            <div className="flex items-center gap-1">
              <input
                type="range"
                min="10"
                max="360"
                step="5"
                value={slot.rotationCap ?? (slot.weapon ? Math.round(traverseArcDeg(slot.weapon)) : 360)}
                onChange={(e) => onUpdateSlotRotationCap(slot.id, Number(e.target.value))}
                className="w-10 h-0.5 accent-cyan-400 bg-slate-800"
              />
              <span className="text-cyan-300 font-bold w-5 text-right">
                {slot.weapon ? Math.round(traverseArcDeg(slot.weapon, slot)) : 0}°
              </span>
            </div>
          </div>
        )}
      </div>
    );
  };

  if (collapsed) {
    return (
      <div className="bg-slate-900/95 border-t border-slate-800 shadow-[0_-2px_0_rgba(13,22,36,0.95)] px-4 py-1.5 select-none flex items-center justify-between text-xs font-mono">
        <div className="flex items-center gap-4 text-slate-300">
          <span>HULL <span className="text-cyan-300">{Math.round(hullPercent)}%</span></span>
          <span>CREW <span className="text-emerald-300">{behemoth.crew}/{behemoth.maxCrew}</span></span>
          <span>LIST <span className="text-slate-200">{behemoth.tiltAngle.toFixed(1)}°</span></span>
        </div>
        <div className="flex items-center gap-1.5">
          {onResetBehemoth && (
            <button
              onClick={onResetBehemoth}
              title="Full health, clear stuns, default crew"
              className="g-btn g-btn-green px-2 py-0.5 text-[10px] [--g-chamfer:4px]"
            >
              ↺ Reset Behemoth
            </button>
          )}
          <button
            onClick={() => setCollapsed(false)}
            className="g-btn px-2 py-0.5 text-[10px] [--g-chamfer:4px]"
          >
            Show Deck ▲
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-slate-900/95 border-t border-slate-800 shadow-[0_-2px_0_rgba(13,22,36,0.95)] px-3 py-1.5 select-none relative max-h-[36vh] overflow-y-auto">
      <div className="absolute right-3 top-1 z-10 flex items-center gap-1.5">
        {onResetBehemoth && (
          <button
            onClick={onResetBehemoth}
            title="Full health for hull, engine, turrets and buildings; clears all stuns; default crew count and assignments. Keeps position, route, ammo and creatures."
            className="g-btn g-btn-green px-2 py-0.5 text-[10px] [--g-chamfer:4px]"
          >
            ↺ Reset Behemoth
          </button>
        )}
        <button
          onClick={() => setCollapsed(true)}
          className="g-btn g-btn-muted px-2 py-0.5 text-[10px] [--g-chamfer:4px]"
        >
          Hide Deck ▼
        </button>
      </div>
      <div className="w-full flex flex-col xl:flex-row items-stretch xl:items-start gap-3 pr-24 xl:pr-56">
        
        {/* Vessel Vital Gauges - Compact layout */}
        <div className="w-full lg:w-60 flex-shrink-0 flex flex-col gap-1.5">
          {/* Hull HP Bar */}
          <GameStatBar
            label="Hull Integrity"
            icon={<Shield className="w-3 h-3 text-white" />}
            value={behemoth.hullHp}
            max={behemoth.maxHullHp}
            color={hullPercent < 25 ? '#C73A5A' : hullPercent < 55 ? '#D6A019' : '#2FC372'}
            valueText={
              <span className={hullPercent < 30 ? 'text-rose-400 animate-pulse' : ''}>
                {Math.round(behemoth.hullHp)}<span className="text-slate-400">/{behemoth.maxHullHp}</span>
              </span>
            }
          />

          {/* Inclinometer Tilt Gauge */}
          <div className="bg-slate-900/90 rounded-lg p-1.5 border border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <div className={`p-1 rounded ${isCapsizing ? 'bg-red-500/20 text-red-400 animate-bounce' : isListingHeavy ? 'bg-amber-500/20 text-amber-400' : 'bg-slate-800 text-slate-400'}`}>
                <AlertTriangle className="w-3.5 h-3.5" />
              </div>
              <div>
                <div className="text-[10px] font-mono text-slate-400">LIST</div>
                <div className="text-[10px] font-mono font-bold text-slate-200">
                  {behemoth.tiltAngle > 0 ? `STBD +${behemoth.tiltAngle.toFixed(1)}°` : `PORT ${behemoth.tiltAngle.toFixed(1)}°`}
                </div>
              </div>
            </div>

            {/* Graphic Tilt Needle */}
            <div className="relative w-14 h-6 bg-slate-950 rounded border border-slate-800 flex items-center justify-center overflow-hidden">
              <div className="absolute left-1 top-0 bottom-0 w-0.5 bg-rose-600/60" title="Port 35° threshold" />
              <div className="absolute right-1 top-0 bottom-0 w-0.5 bg-rose-600/60" title="Starboard 35° threshold" />
              <div
                className="w-10 h-1 bg-cyan-400 rounded transition-transform duration-75 shadow-[0_0_8px_rgba(34,211,238,0.8)]"
                style={{ transform: `rotate(${behemoth.tiltAngle}deg)` }}
              />
            </div>
          </div>

          {/* Crew */}
          <div className="bg-slate-900/80 px-2.5 py-1.5 rounded border border-slate-800 flex flex-col gap-1">
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="flex items-center gap-1.5 text-white uppercase tracking-wide">
                <GamePortrait src={GAME_ART.crewPortrait} alt="Crew" size={22} />
                <Users className="w-3 h-3 text-cyan-400" /> Crew
                {onOpenCrewManagement && (
                  <button type="button" onClick={onOpenCrewManagement} className="g-btn px-1.5 py-0 text-[9px] ml-1 [--g-chamfer:3px]" title="Open Crew Management">
                    Manage
                  </button>
                )}
              </span>
              <span className="flex items-center gap-1">
                <span className={behemoth.crew <= 0 ? 'text-rose-400 font-bold' : 'text-emerald-300'}>{behemoth.crew}</span>
                <span className="text-slate-500">/</span>
                {onSetCrew ? (
                  <input
                    type="number"
                    min={0}
                    max={1000}
                    value={behemoth.maxCrew}
                    onChange={(e) => onSetCrew(Math.max(0, Math.min(1000, Math.round(Number(e.target.value) || 0))))}
                    title="Starting crew quantity"
                    className="w-12 bg-slate-950 border border-slate-700 rounded px-1 text-emerald-300 text-right outline-none text-[10px]"
                  />
                ) : (
                  <span className="text-slate-300">{behemoth.maxCrew}</span>
                )}
              </span>
            </div>
            <div className="g-bar-track">
              <div className="g-bar-fill" style={{ width: `${crewPercent}%` }} />
            </div>

            {/* Crew Health & Assigned vs Unassigned Subrow */}
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 pt-0.5 border-t border-slate-800/80">
              <div className="flex items-center gap-1" title="Health points per individual crew member">
                <Heart className="w-2.5 h-2.5 text-rose-400" />
                <span>HP/CREW:</span>
                {onSetCrewMemberHp ? (
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={behemoth.crewMemberHp || 100}
                    onChange={(e) => onSetCrewMemberHp(Math.max(1, Math.round(Number(e.target.value) || 1)))}
                    className="w-9 bg-slate-950 border border-slate-700 rounded px-0.5 text-rose-300 text-right font-bold outline-none text-[10px]"
                  />
                ) : (
                  <span className="text-rose-300 font-bold">{behemoth.crewMemberHp || 100}</span>
                )}
              </div>
            </div>

            {/* 3-Track Crew Allocation: 1 Housing, 1 Job, 1 Service per Crew */}
            <div className="pt-0.5 border-t border-slate-800/80 flex flex-col gap-0.5 text-[10px] font-mono">
              <div className="grid grid-cols-3 gap-1">
                <div className="bg-slate-950/80 px-1 py-0.5 rounded border border-slate-800 flex flex-col items-center" title="Housing / Living Quarters Capacity">
                  <span className="text-[9px] text-sky-400 font-bold">HOUSING</span>
                  <span className="text-slate-200 font-bold text-[10px]">{housingAssigned}/{behemoth.crew}</span>
                </div>
                <div className="bg-slate-950/80 px-1 py-0.5 rounded border border-slate-800 flex flex-col items-center" title="Jobs: Job & Energy Personnel">
                  <span className="text-[9px] text-amber-400 font-bold">JOBS</span>
                  <span className="text-slate-200 font-bold text-[10px]">{jobsAssigned}/{behemoth.crew}</span>
                </div>
                <div className="bg-slate-950/80 px-1 py-0.5 rounded border border-slate-800 flex flex-col items-center" title="Services: Healthcare, Training, Dining, Social">
                  <span className="text-[9px] text-emerald-400 font-bold">SERVICES</span>
                  <span className="text-slate-200 font-bold text-[10px]">{serviceAssigned}/{behemoth.crew}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Power Grid & Accumulator */}
          <div className="flex items-center justify-between text-[11px] font-mono bg-slate-900/80 px-2.5 py-1 rounded border border-slate-800">
            <span className="flex items-center gap-1 text-slate-300">
              <Zap className="w-3 h-3 text-yellow-400" /> ACCUMULATOR
            </span>
            <span className={behemoth.accumulatorOverloaded ? 'text-red-400 font-bold animate-pulse' : 'text-emerald-400'}>
              {behemoth.accumulatorOverloaded ? 'TRIP' : `${Math.round(behemoth.accumulatorCharge)}%`}
            </span>
          </div>
        </div>

        {/* 2-Row Modular Weapon Deck */}
        <div className="flex-1 w-full bg-slate-950/80 rounded-xl p-2 border border-slate-800 flex flex-col gap-1.5">
          {/* Deck Toolbar */}
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 px-1">
            <div className="flex items-center gap-2">
              <span className="text-cyan-400 font-bold">PORT ({portSlots.length})</span>
              <span className="text-slate-600">|</span>
              <span className="text-blue-400 font-bold">STARBOARD ({starboardSlots.length})</span>
              <span className="text-slate-600">|</span>
              <span className="text-slate-300 font-bold">STERN ({aftSlots.length})</span>
              {onOpenWeaponGrid && (
                <button type="button" onClick={onOpenWeaponGrid} className="g-btn px-1.5 py-0 text-[10px] [--g-chamfer:3px]" title="Place, move, rotate and remove weapons on the weapon grid (side bays and stern)">
                  Edit weapon grid
                </button>
              )}
            </div>

            {/* Build Quick Actions */}
            <div className="flex items-center gap-1.5">
              {onUpdateAllRotationCaps && (
                <div
                  className="flex items-center gap-1 px-1.5 py-0.5 bg-slate-900 rounded border border-slate-700/60 text-[10px] text-slate-300"
                  title="Adjust traverse rotation cap for all deck mounts (limits inward traverse)"
                >
                  <span className="text-slate-400">Cap:</span>
                  <input
                    type="range"
                    min="90"
                    max="360"
                    step="5"
                    value={globalRotationCap}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setGlobalRotationCap(val);
                      onUpdateAllRotationCaps(val);
                    }}
                    className="w-12 h-0.5 accent-cyan-400"
                  />
                  <span className="text-cyan-300 font-bold w-6 text-right">{globalRotationCap}°</span>
                </div>
              )}

              {/* Deck loadout presets: code name + arrangement, saved with the project presets */}
              {onLoadDeckPreset && (
                <div className="flex items-center gap-1">
                  <select
                    value={presetId}
                    onChange={(e) => setPresetId(e.target.value)}
                    className="bg-slate-900 text-[10px] text-amber-200 font-mono rounded px-1 py-0.5 outline-none border border-slate-700 max-w-[170px]"
                    title={activePreset?.note || 'Deck loadout presets'}
                  >
                    <option value="">Loadout preset…</option>
                    {(() => {
                      const groups: Array<[string, DeckLoadoutPreset[]]> = [];
                      const add = (label: string, list: DeckLoadoutPreset[]) => { if (list.length) groups.push([label, list]); };
                      add('General', deckPresets.filter((p) => !p.target && !p.id.startsWith('all_')));
                      add('Single weapon', deckPresets.filter((p) => !p.target && p.id.startsWith('all_')));
                      const targets = Array.from(new Set(deckPresets.map((p) => p.target).filter(Boolean))) as string[];
                      for (const t of targets) add(`vs ${t.replace('thunder_', '').replace(/^./, (c) => c.toUpperCase())}`, deckPresets.filter((p) => p.target === t));
                      return groups.map(([label, list]) => (
                        <optgroup key={label} label={label}>
                          {list.map((p) => <option key={p.id} value={p.id}>{p.codeName}</option>)}
                        </optgroup>
                      ));
                    })()}
                  </select>
                  <button
                    type="button"
                    disabled={!activePreset}
                    onClick={() => activePreset && onLoadDeckPreset(activePreset.id)}
                    className="px-1.5 py-0.5 bg-amber-950/50 hover:bg-amber-900/60 disabled:opacity-40 text-amber-200 rounded border border-amber-800/50 text-[10px] font-mono"
                    title="Install this loadout on deck"
                  >
                    Load
                  </button>
                  {onSaveDeckPreset && savingName === null && (
                    <>
                      <button
                        type="button"
                        onClick={() => setSavingName(activePreset ? `${activePreset.codeName}-2` : '')}
                        className="px-1.5 py-0.5 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded border border-slate-700 text-[10px] font-mono"
                        title="Save the current deck arrangement as a new preset"
                      >
                        Save as…
                      </button>
                      {activePreset && (
                        <button
                          type="button"
                          onClick={() => onSaveDeckPreset(activePreset.codeName, activePreset.note, activePreset.id)}
                          className="px-1.5 py-0.5 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded border border-slate-700 text-[10px] font-mono"
                          title={`Overwrite ${activePreset.codeName} with the current deck arrangement`}
                        >
                          Update
                        </button>
                      )}
                    </>
                  )}
                  {onSaveDeckPreset && savingName !== null && (
                    <>
                      <input
                        autoFocus
                        value={savingName}
                        placeholder="CODE-NAME"
                        onChange={(e) => setSavingName(e.target.value.toUpperCase())}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter' && savingName.trim()) { setPresetId(onSaveDeckPreset(savingName)); setSavingName(null); }
                          if (e.key === 'Escape') setSavingName(null);
                        }}
                        className="w-28 bg-slate-950 border border-amber-700/60 rounded px-1 py-0.5 text-[10px] font-mono text-amber-100 outline-none"
                      />
                      <button
                        type="button"
                        disabled={!savingName.trim()}
                        onClick={() => { setPresetId(onSaveDeckPreset(savingName)); setSavingName(null); }}
                        className="px-1.5 py-0.5 bg-amber-900/60 disabled:opacity-40 text-amber-100 rounded border border-amber-700/60 text-[10px] font-mono"
                      >
                        Save
                      </button>
                      <button type="button" onClick={() => setSavingName(null)} className="px-1 text-slate-500 hover:text-slate-200 text-[10px] font-mono">✕</button>
                    </>
                  )}
                  {onDeleteDeckPreset && activePreset && savingName === null && (
                    <button
                      type="button"
                      onClick={() => { onDeleteDeckPreset(activePreset.id); setPresetId(''); }}
                      className="px-1 py-0.5 text-rose-400 hover:text-rose-200 text-[10px] font-mono"
                      title={`Delete ${activePreset.codeName}`}
                    >
                      Delete
                    </button>
                  )}
                </div>
              )}

              {weapons.length > 0 && onAutoFillSlots && (
                <div className="flex items-center gap-1">
                  <select
                    onChange={(e) => {
                      if (e.target.value) {
                        onAutoFillSlots(e.target.value);
                        e.target.value = '';
                      }
                    }}
                    defaultValue=""
                    className="bg-slate-900 text-[10px] text-cyan-300 font-mono rounded px-1 py-0.5 outline-none border border-slate-700"
                  >
                    <option value="" disabled>Single-weapon deck...</option>
                    {weapons.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {onLoadCharges && (
                <button
                  type="button"
                  onClick={() => onLoadCharges()}
                  className="px-1.5 py-0.5 bg-cyan-950/50 hover:bg-cyan-900/60 text-cyan-300 rounded border border-cyan-800/50 text-[10px] font-mono transition-colors flex items-center gap-1"
                  title="Reload supply packs into all equipped weapon slots"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                  Load All
                </button>
              )}

              {onClearAllSlots && (
                <button
                  onClick={onClearAllSlots}
                  className="px-1.5 py-0.5 bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 rounded border border-rose-800/40 text-[10px] font-mono transition-colors"
                  title="Remove every weapon from the weapon grid"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {activePreset?.note && (
            <div className="text-[10px] font-mono text-amber-200/80 -mt-1">{activePreset.codeName}: {activePreset.note}</div>
          )}

          <div className="flex gap-2.5 items-start">
            {/* Weapon rows */}
            <div className="flex-1 flex flex-col gap-1.5 min-w-0">
              <div className="grid grid-cols-4 gap-1.5">
                {portSlots.map((slot) => renderSlotCard(slot, 'P', 'cyan'))}
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {starboardSlots.map((slot) => renderSlotCard(slot, 'S', 'blue'))}
              </div>
              {aftSlots.length > 0 && (
                <div className="grid grid-cols-4 gap-1.5">
                  {aftSlots.map((slot) => renderSlotCard(slot, 'A', 'slate'))}
                </div>
              )}
            </div>

            {/* Misc buildings: side column (2 rows x 4) with comfortable slot widths */}
            <div className="w-72 sm:w-80 flex-shrink-0 flex flex-col gap-1 border-l border-slate-800 pl-2">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-emerald-400 font-bold">DECK BUILDINGS <span className="text-slate-500">({deckBuildings.length})</span></span>
                {onOpenDeckBuilder && (
                  <button type="button" onClick={onOpenDeckBuilder} className="g-btn px-1.5 py-0 text-[10px] ml-auto mr-1 [--g-chamfer:3px]" title="Place, move, rotate and remove buildings on the deck grid">
                    Edit deck
                  </button>
                )}
                {onSetAllBuildingsHealth && (
                  <button
                    type="button"
                    onClick={() => onSetAllBuildingsHealth(500)}
                    className="px-1 py-0.2 rounded bg-emerald-950/70 hover:bg-emerald-900/80 text-emerald-300 border border-emerald-700/50 text-[10px] font-mono transition-colors"
                    title="Set health of all building slots to default 500 HP"
                  >
                    Set 500 HP
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1">
                {deckBuildings.map((slot) => renderBuildingCard(slot))}
              </div>
            </div>
          </div>
        </div>

      </div>
    </div>
  );
};
