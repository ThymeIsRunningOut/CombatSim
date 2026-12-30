import React, { useState } from 'react';
import { StatHelp } from './StatHelp';
import { SliderInput } from './SliderInput';
import { WeaponDef, CreatureDef, BuildingDef, DamageType, TrajectoryType, AmmoType, CrewSimulationConfig, HateMatrix, CombatConfig, FleetSpeciesDef, FleetFactionDef, DeckLoadoutPreset } from '../types/combat';
import { FleetEditor } from './FleetEditor';
import { FleetTTKPanel } from './FleetTTKPanel';
import { CrewPdwPanel } from './CrewPdwPanel';
import { DeckLayoutEntry } from '../engine/deckGrid';
import { HeadlessRunsPanel } from './HeadlessRunsPanel';
import { CreatureBehaviorTree } from '../types/behavior';
import { Sliders, Plus, X, Edit2, Check, RefreshCw, Save, Shield, Heart, Copy, Users, Swords, Skull, Zap, AlertTriangle, Download, Upload, Compass, Box } from 'lucide-react';
import { TTKMatrix } from './TTKMatrix';
import { DEFAULT_CREW_CONFIG } from '../data/presets';
import { DEFAULT_NODE_SPEED_BASE } from '../data/creatureTraits';
import { CREW_SPECIALIZATION_CHANCE, DEFENCE_DAMAGE_BONUS, expectedDefenceCrew } from '../data/crewTraits';
import {
  normalizeSpeedToKnots,
  formatSpeedDisplay,
  formatDistanceDisplay,
  pxToMeters,
  pxToUnrealUnits,
  METERS_PER_TILE,
  METERS_PER_KNOT,
  BEHEMOTH_LENGTH_METERS,
  BEHEMOTH_BEAM_METERS,
  BASE_NAUTICAL_SPEED_MPS,
  BASE_NAUTICAL_SPEED_UUPS,
} from '../engine/measurements';
import { BEHEMOTH_ID, hates, hatesIds, explicitHate, AGGRESSION_DEFAULTS, CREATURE_AGGRESSION_START, CREATURE_AGGRESSION_THRESHOLDS, creatureAttackTargets } from '../engine/relations';
import { coneHalfAngleDeg, isContinuousWeapon, isBeamWeapon, isSprayWeapon } from '../engine/weapons';

/** Metric distance readout: meters, Unreal Units, world tiles (2.5 km). */
const fmtMeters = (m: number) => ({
  m: Math.round(m),
  uu: Math.round(m * 100),
  tiles: (m / METERS_PER_TILE).toFixed(2),
});

interface BalancingPanelProps {
  weapons: WeaponDef[];
  setWeapons: React.Dispatch<React.SetStateAction<WeaponDef[]>>;
  creatures: CreatureDef[];
  setCreatures: React.Dispatch<React.SetStateAction<CreatureDef[]>>;
  buildings?: BuildingDef[];
  setBuildings?: React.Dispatch<React.SetStateAction<BuildingDef[]>>;
  crewConfig?: CrewSimulationConfig;
  setCrewConfig?: React.Dispatch<React.SetStateAction<CrewSimulationConfig>>;
  /** Current deck layout (crew PDW runs use it; null = default deck). */
  deckLayout?: DeckLayoutEntry[] | null;
  onResetDefaults: () => void;
  onSavePresetsToStorage?: () => void;
  onSaveToProjectFile?: () => void;
  onExportConfigFile?: () => void;
  onImportConfigFile?: (file: File) => void;
  savedNotification?: string | null;
  onSetAllBuildingsHealth?: (maxHealth: number) => void;
  onCloneCreature?: (creatureId: string) => void;
  hateMatrix?: HateMatrix;
  setHateMatrix?: React.Dispatch<React.SetStateAction<HateMatrix>>;
  combatConfig?: CombatConfig;
  setCombatConfig?: React.Dispatch<React.SetStateAction<CombatConfig>>;
  fleetSpecies?: FleetSpeciesDef[];
  setFleetSpecies?: React.Dispatch<React.SetStateAction<FleetSpeciesDef[]>>;
  fleetFactions?: FleetFactionDef[];
  setFleetFactions?: React.Dispatch<React.SetStateAction<FleetFactionDef[]>>;
  deckPresets?: DeckLoadoutPreset[];
  getBehaviorTrees?: () => Record<string, CreatureBehaviorTree>;
}

export const BalancingPanel: React.FC<BalancingPanelProps> = ({
  weapons,
  setWeapons,
  creatures,
  setCreatures,
  buildings = [],
  setBuildings,
  crewConfig = DEFAULT_CREW_CONFIG,
  setCrewConfig,
  deckLayout,
  onResetDefaults,
  onSavePresetsToStorage,
  onSaveToProjectFile,
  onExportConfigFile,
  onImportConfigFile,
  savedNotification,
  onSetAllBuildingsHealth,
  onCloneCreature,
  hateMatrix,
  setHateMatrix,
  combatConfig,
  setCombatConfig,
  fleetSpecies = [],
  setFleetSpecies,
  fleetFactions = [],
  setFleetFactions,
  deckPresets = [],
  getBehaviorTrees,
}) => {
  const [expandedHateSpecies, setExpandedHateSpecies] = useState<Record<string, boolean>>({});
  const [fleetSel, setFleetSel] = useState<{ speciesId: string; factionId: string }>({ speciesId: fleetSpecies[0]?.id ?? '', factionId: '__base__' });
  const [selectedWeaponId, setSelectedWeaponId] = useState<string>(weapons[0]?.id || '');
  const [selectedCreatureId, setSelectedCreatureId] = useState<string>(creatures[0]?.id || '');
  const [selectedBuildingId, setSelectedBuildingId] = useState<string>(buildings[0]?.id || '');
  // Tuning tab survives page reloads in this browser tab (sessionStorage)
  type TuningTab = 'weapons' | 'creatures' | 'buildings' | 'crew' | 'relations' | 'fleets';
  const [tab, setTabState] = useState<TuningTab>(() => {
    try {
      const t = sessionStorage.getItem('combatsim_tuning_tab');
      return t === 'creatures' || t === 'buildings' || t === 'crew' || t === 'relations' || t === 'fleets' ? t : 'weapons';
    } catch { return 'weapons'; }
  });
  const setTab = (t: TuningTab) => {
    setTabState(t);
    try { sessionStorage.setItem('combatsim_tuning_tab', t); } catch {}
  };

  // Renaming states
  const [isEditingWeaponName, setIsEditingWeaponName] = useState<boolean>(false);
  const [tempWeaponName, setTempWeaponName] = useState<string>('');

  const [isEditingCreatureName, setIsEditingCreatureName] = useState<boolean>(false);
  const [tempCreatureName, setTempCreatureName] = useState<string>('');

  const [isEditingBuildingName, setIsEditingBuildingName] = useState<boolean>(false);
  const [tempBuildingName, setTempBuildingName] = useState<string>('');

  const selectedWeapon = weapons.find((w) => w.id === selectedWeaponId) || weapons[0];
  const selectedCreature = creatures.find((c) => c.id === selectedCreatureId) || creatures[0];
  const selectedBuilding = buildings.find((b) => b.id === selectedBuildingId) || buildings[0];

  const updateWeapon = (key: keyof WeaponDef, value: any) => {
    if (!selectedWeapon) return;
    setWeapons((prev) =>
      prev.map((w) => (w.id === selectedWeapon.id ? { ...w, [key]: value } : w))
    );
  };

  const updateCrewConfig = (key: keyof CrewSimulationConfig, value: number | boolean) => {
    if (setCrewConfig) {
      setCrewConfig((prev) => ({
        ...prev,
        [key]: value,
      }));
    }
  };

  const handleAddNewWeapon = () => {
    const id = `weapon_${Date.now()}`;
    const newWeapon: WeaponDef = {
      id,
      name: `Custom Weapon ${weapons.length + 1}`,
      damageType: 'Physical',
      dpp: 120,
      dps: 180,
      fireRate: 1.5,
      fireDuration: 3.0,
      projectileSpeed: 1000, // m/s
      trajectory: 'Line',
      aoe: 38, // m
      coneRadius: 1, // m at 1 m -> ±45° traverse
      shootingArea: 2, // m barrel radius
      distance: 1200, // m (0 = infinite)
      spreadDeg: 2,
      turnSpeed: 90,
      duration: 0.1,
      pushback: 40,
      ammoType: 'Kinetic Shells',
      ammoCapacity: 30,
      ammoPerShot: 1,
      reloadTime: 3.0,
      powerDraw: 100,
      color: '#38bdf8',
    };

    setWeapons((prev) => [...prev, newWeapon]);
    setSelectedWeaponId(id);
  };

  const handleRemoveWeapon = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (weapons.length <= 1) {
      alert("At least one weapon type must remain.");
      return;
    }

    setWeapons((prev) => {
      const filtered = prev.filter((w) => w.id !== id);
      if (selectedWeaponId === id) {
        setSelectedWeaponId(filtered[0]?.id || '');
      }
      return filtered;
    });
  };

  const handleSaveWeaponName = () => {
    if (tempWeaponName.trim()) {
      updateWeapon('name', tempWeaponName.trim());
    }
    setIsEditingWeaponName(false);
  };

  const updateCreature = (key: keyof CreatureDef, value: any) => {
    if (!selectedCreature) return;
    setCreatures((prev) =>
      prev.map((c) => (c.id === selectedCreature.id ? { ...c, [key]: value } : c))
    );
  };

  const handleAddNewCreature = () => {
    const id = `creature_${Date.now()}`;
    const newCreature: CreatureDef = {
      id,
      name: `Custom Creature ${creatures.length + 1}`,
      description: 'Newly discovered aggressive aquatic bio-titan.',
      hp: 2500,
      physicalArmor: 800,
      armorClass: 20,
      energyResistance: 0.25,
      quantity: 1,
      movementSpeed: 12, // kts
      acceleration: 60,
      deceleration: 50,
      turningRate: 200, // deg/s (min turn radius ≈ speed / rate)
      aggroRadiusMeters: 1000,
      underwaterInterval: 5.0,
      surfaceInterval: 8.0,
      chargeWindup: 2.0,
      strikeDuration: 1.0,
      strikeCooldown: 4.0,
      strikeDamageRate: 350,
      strikeStunChance: 0.25,
      strikeStunDuration: 2.0,
      strikeRamMass: 15.0,
      canShootDeck: false,
      attackTarget: 'hull',
      iconColor: '#06b6d4',
      radius: 54, // m
    };

    setCreatures((prev) => [...prev, newCreature]);
    setSelectedCreatureId(id);
  };

  const handleRemoveCreature = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (creatures.length <= 1) {
      alert("At least one creature must remain.");
      return;
    }

    setCreatures((prev) => {
      const filtered = prev.filter((c) => c.id !== id);
      if (selectedCreatureId === id) {
        setSelectedCreatureId(filtered[0]?.id || '');
      }
      return filtered;
    });
  };

  const handleSaveCreatureName = () => {
    if (tempCreatureName.trim()) {
      updateCreature('name', tempCreatureName.trim());
    }
    setIsEditingCreatureName(false);
  };

  const updateBuilding = (key: keyof BuildingDef, value: any) => {
    if (!selectedBuilding || !setBuildings) return;
    setBuildings((prev) =>
      prev.map((b) => (b.id === selectedBuilding.id ? { ...b, [key]: value } : b))
    );
  };

  const handleAddNewBuilding = () => {
    if (!setBuildings) return;
    const id = `building_${Date.now()}`;
    const newBuilding: BuildingDef = {
      id,
      name: `Custom Module ${(buildings?.length || 0) + 1}`,
      description: 'Shipboard installation module.',
      maxHealth: 100,
      powerBonus: 0,
      powerDraw: 30,
      color: '#38bdf8',
      requiredCrew: 1,
      maxCrew: 6,
    };
    setBuildings((prev) => [...prev, newBuilding]);
    setSelectedBuildingId(id);
  };

  const handleRemoveBuilding = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!setBuildings || (buildings && buildings.length <= 1)) {
      alert("At least one building type must remain.");
      return;
    }
    setBuildings((prev) => {
      const filtered = prev.filter((b) => b.id !== id);
      if (selectedBuildingId === id) {
        setSelectedBuildingId(filtered[0]?.id || '');
      }
      return filtered;
    });
  };

  const handleSaveBuildingName = () => {
    if (tempBuildingName.trim()) {
      updateBuilding('name', tempBuildingName.trim());
    }
    setIsEditingBuildingName(false);
  };

  return (
    <div className="h-full flex flex-col p-4 lg:p-6 overflow-y-auto lg:overflow-hidden bg-slate-950 w-full">
      {/* Header & Tabs */}
      <div className="mb-6 flex-shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold uppercase tracking-wider text-white flex items-center gap-2">
              DESIGNER BALANCING INSPECTOR
              <span className="text-xs px-2 py-0.5 rounded bg-cyan-950 text-cyan-400 border border-cyan-800">REAL-TIME PARAMETERS</span>
            </h2>
            {savedNotification && (
              <span className="text-xs px-2.5 py-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-mono flex items-center gap-1.5 animate-pulse">
                <Check className="w-3.5 h-3.5" /> {savedNotification}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Fine-tune weapon bursts, cooldown intervals, ammo logistics, creature resilience, building durability, and persist custom presets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* File Operations */}
          {onSaveToProjectFile && (
            <button
              onClick={onSaveToProjectFile}
              className="px-3 py-1.5 rounded-lg bg-emerald-600/30 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 border border-emerald-500/50 text-xs font-mono font-bold flex items-center gap-1.5 transition-all shadow-md"
              title="Save changes directly to local project file (src/data/saved_presets.json)"
            >
              <Save className="w-4 h-4" />
              <span>SAVE TO FILE</span>
            </button>
          )}

          {onExportConfigFile && (
            <button
              onClick={onExportConfigFile}
              className="px-3 py-1.5 rounded-lg bg-cyan-600/30 hover:bg-cyan-500 text-cyan-300 hover:text-slate-950 border border-cyan-500/50 text-xs font-mono font-bold flex items-center gap-1.5 transition-all shadow-md"
              title="Export all current settings as a downloadable JSON file"
            >
              <Download className="w-4 h-4" />
              <span>EXPORT JSON</span>
            </button>
          )}

          {onImportConfigFile && (
            <label
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 text-xs font-mono font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-md"
              title="Import settings from a previously saved JSON file"
            >
              <Upload className="w-4 h-4" />
              <span>IMPORT JSON</span>
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    onImportConfigFile(e.target.files[0]);
                    e.target.value = '';
                  }
                }}
              />
            </label>
          )}

          <div className="bg-slate-900 border border-slate-800 rounded-lg p-1 flex items-center">
            <button
              onClick={() => setTab('weapons')}
              className={`px-3 py-1.5 rounded text-xs font-mono font-semibold transition-all ${
                tab === 'weapons' ? 'g-tab-active' : 'text-slate-400 hover:text-white'
              }`}
            >
              WEAPONS & SYSTEMS
            </button>
            <button
              onClick={() => setTab('creatures')}
              className={`px-3 py-1.5 rounded text-xs font-mono font-semibold transition-all ${
                tab === 'creatures' ? 'g-tab-active' : 'text-slate-400 hover:text-white'
              }`}
            >
              CREATURES & THREATS
            </button>
            <button
              onClick={() => setTab('buildings')}
              className={`px-3 py-1.5 rounded text-xs font-mono font-semibold transition-all ${
                tab === 'buildings' ? 'g-tab-active' : 'text-slate-400 hover:text-white'
              }`}
            >
              BUILDINGS & STATIONS
            </button>
            <button
              onClick={() => setTab('crew')}
              className={`px-3 py-1.5 rounded text-xs font-mono font-semibold transition-all ${
                tab === 'crew' ? 'g-tab-active' : 'text-slate-400 hover:text-white'
              }`}
            >
              CREW & DECK DEFENSE
            </button>
            <button
              onClick={() => setTab('relations')}
              className={`px-3 py-1.5 rounded text-xs font-mono font-semibold transition-all ${
                tab === 'relations' ? 'g-tab-active' : 'text-slate-400 hover:text-white'
              }`}
            >
              RELATIONS
            </button>
            <button
              onClick={() => setTab('fleets')}
              className={`px-3 py-1.5 rounded text-xs font-mono font-semibold transition-all ${
                tab === 'fleets' ? 'g-tab-active' : 'text-slate-400 hover:text-white'
              }`}
            >
              FLEETS
            </button>
          </div>

          <button
            onClick={onResetDefaults}
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
            title="Reset All Parameters to Default Presets"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 2-Column Split: Parameter Sliders on Left (7 cols), TTK Matrix Side Panel on Right (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] gap-6 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
        {/* Left Column: Tuner Controls (scrolls independently on large screens) */}
        <div className="lg:col-span-7 space-y-4 min-w-0 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-2 scrollbar-thin scrollbar-thumb-slate-700">
          {tab === 'weapons' && (
            /* WEAPONS TUNER */
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Weapon Selector List */}
          <div className="lg:col-span-1 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1">
              <span>SELECT WEAPON SYSTEM</span>
              <button
                onClick={handleAddNewWeapon}
                className="flex items-center gap-1 px-2 py-0.5 bg-cyan-600/30 hover:bg-cyan-500 text-cyan-300 hover:text-slate-950 border border-cyan-500/40 rounded transition-all font-bold"
                title="Add new weapon type"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>NEW</span>
              </button>
            </div>

            {weapons.map((w) => (
              <div
                key={w.id}
                onClick={() => {
                  setSelectedWeaponId(w.id);
                  setIsEditingWeaponName(false);
                }}
                className={`p-3 rounded-lg border text-left font-mono transition-all flex items-center justify-between cursor-pointer group ${
                  w.id === selectedWeapon?.id
                    ? 'border-cyan-400 bg-cyan-950/30 text-white shadow-md'
                    : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex-1 mr-2 min-w-0">
                  <div className="text-xs font-bold truncate">{w.name}</div>
                  <div className="text-[10px] text-slate-400">
                    {w.damageType} | {w.fireDuration || 3}s Fire • {w.reloadTime}s Recharge
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: w.color }} />
                  {weapons.length > 1 && (
                    <button
                      onClick={(e) => handleRemoveWeapon(e, w.id)}
                      className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 opacity-40 group-hover:opacity-100 transition-all"
                      title="Remove weapon type"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Weapon Sliders & Parameters */}
          {selectedWeapon ? (
            <div className="lg:col-span-2 bg-slate-950/80 border border-slate-800 rounded-xl p-5 flex flex-col gap-5 shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-4 gap-4">
                <div className="flex-1">
                  {isEditingWeaponName ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={tempWeaponName}
                        onChange={(e) => setTempWeaponName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveWeaponName();
                          if (e.key === 'Escape') setIsEditingWeaponName(false);
                        }}
                        autoFocus
                        className="bg-slate-900 border border-cyan-500 rounded px-2.5 py-1 text-base font-bold font-mono text-cyan-300 outline-none w-64"
                      />
                      <button
                        onClick={handleSaveWeaponName}
                        className="p-1.5 bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-all"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setIsEditingWeaponName(false)}
                        className="p-1.5 bg-slate-800 text-slate-400 rounded hover:text-white transition-all"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold font-mono text-slate-100">{selectedWeapon.name}</h3>
                      <button
                        onClick={() => {
                          setTempWeaponName(selectedWeapon.name);
                          setIsEditingWeaponName(true);
                        }}
                        className="p-1 text-slate-500 hover:text-cyan-400 transition-colors"
                        title="Rename weapon"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-3 mt-1.5 font-mono text-xs">
                    {/* Damage Type Dropdown */}
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <span>Type:<StatHelp k="weapon.damageType" /></span>
                      <select
                        value={selectedWeapon.damageType}
                        onChange={(e) => updateWeapon('damageType', e.target.value as DamageType)}
                        className="bg-slate-900 text-cyan-400 border border-slate-700 rounded px-1.5 py-0.5 outline-none font-bold"
                      >
                        <option value="Physical">Physical (Projectile)</option>
                        <option value="Energy">Energy (Beam)</option>
                        <option value="Chemical">Chemical (Cloud/AOE)</option>
                      </select>
                    </div>

                    {/* Trajectory Dropdown */}
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <span>Trajectory:<StatHelp k="weapon.trajectory" /></span>
                      <select
                        value={selectedWeapon.trajectory}
                        onChange={(e) => updateWeapon('trajectory', e.target.value as TrajectoryType)}
                        className="bg-slate-900 text-cyan-400 border border-slate-700 rounded px-1.5 py-0.5 outline-none font-bold"
                      >
                        <option value="Line">Line</option>
                        <option value="Arch">Arch (Mortar)</option>
                      </select>
                    </div>

                    {/* Ammo Type Dropdown */}
                    <div className="flex items-center gap-1.5 text-slate-400">
                      <span>Ammo:</span>
                      <select
                        value={selectedWeapon.ammoType}
                        onChange={(e) => updateWeapon('ammoType', e.target.value as AmmoType)}
                        className="bg-slate-900 text-cyan-400 border border-slate-700 rounded px-1.5 py-0.5 outline-none font-bold"
                      >
                        <option value="Kinetic Shells">Kinetic Shells</option>
                        <option value="Energy Cells">Energy Cells</option>
                        <option value="Biochem Fuel">Biochem Fuel</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="text-right font-mono text-xs text-slate-400 flex flex-col items-end">
                  <div>
                    Nominal DPS: <span className="text-cyan-400 font-bold text-sm">{(selectedWeapon.dpp * selectedWeapon.fireRate).toFixed(1)}</span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-1">
                    <span>Tracer Color:</span>
                    <input
                      type="color"
                      value={selectedWeapon.color}
                      onChange={(e) => updateWeapon('color', e.target.value)}
                      className="w-5 h-5 rounded cursor-pointer bg-transparent border-0"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Fire Duration */}
                <div className="p-3 bg-cyan-950/20 border border-cyan-800/40 rounded-lg">
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-cyan-200 font-semibold">Fire Duration (Active Firing Time)<StatHelp k="weapon.fireDuration" /></span>
                    <span className="text-cyan-400 font-bold">{selectedWeapon.fireDuration || 3.0}s</span>
                  </div>
                  <SliderInput unit="s" typedMin={0.05}
                    min="0.2"
                    max="15.0"
                    step="0.1"
                    value={selectedWeapon.fireDuration || 3.0}
                    onChange={(e) => updateWeapon('fireDuration', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <div className="text-[10px] text-slate-400 mt-1 font-mono">
                    One burst lasts this long, then the mount recharges (Reload). Running out of charges ends it early.
                  </div>
                </div>

                {isContinuousWeapon(selectedWeapon) ? (
                  /* Damage Per Second (Energy beam / Chemical spray) */
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Damage Per Second (DPS) — {isBeamWeapon(selectedWeapon) ? 'beam, first target' : 'spray, every target in cone'}<StatHelp k="weapon.dps" /></span>
                      <span className="text-cyan-400 font-bold">{selectedWeapon.dps}</span>
                    </div>
                    <SliderInput typedMin={0}
                      min="1"
                      max="1000"
                      step="1"
                      value={selectedWeapon.dps}
                      onChange={(e) => updateWeapon('dps', Number(e.target.value))}
                      className="w-full accent-cyan-400"
                    />
                    <div className="text-[10px] text-slate-500 mt-1">Ammo is used once per burst ({selectedWeapon.ammoPerShot} per {selectedWeapon.fireDuration}s burst).</div>
                  </div>
                ) : (
                  <>
                {/* Damage Per Projectile (DPP) */}
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Damage Per Projectile (DPP)<StatHelp k="weapon.dpp" /></span>
                      <span className="text-cyan-400 font-bold">{selectedWeapon.dpp}</span>
                    </div>
                    <SliderInput typedMin={0}
                      min="5"
                      max="1200"
                      step="5"
                      value={selectedWeapon.dpp}
                      onChange={(e) => updateWeapon('dpp', Number(e.target.value))}
                      className="w-full accent-cyan-400"
                    />
                  </div>
  
                  {/* Fire Rate */}
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Fire Rate (shots/sec during burst)<StatHelp k="weapon.fireRate" /></span>
                      <span className="text-cyan-400 font-bold">{selectedWeapon.fireRate}</span>
                    </div>
                    <SliderInput unit="/s" typedMin={0.01}
                      min="0.1"
                      max="25"
                      step="0.1"
                      value={selectedWeapon.fireRate}
                      onChange={(e) => updateWeapon('fireRate', Number(e.target.value))}
                      className="w-full accent-cyan-400"
                    />
                  </div>
                  </>
                )}

                {/* Range (UE Distance) — engagement range and max travel, 0 = infinite */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-1.5">
                    <span className="text-slate-300">Range (Distance)<StatHelp k="weapon.distance" /></span>
                    <span className="text-cyan-400 font-bold">{selectedWeapon.distance ? `${fmtMeters(selectedWeapon.distance).m} m` : '∞'}</span>
                  </div>
                  <SliderInput unit="m" uuScale={100}
                    min="0"
                    max="3000"
                    step="10"
                    value={selectedWeapon.distance}
                    onChange={(e) => updateWeapon('distance', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-cyan-400/90 bg-cyan-950/40 px-2 py-1 rounded border border-cyan-800/40">
                    <span>{selectedWeapon.distance ? `${fmtMeters(selectedWeapon.distance).uu.toLocaleString()} UU` : 'infinite (0)'}</span>
                    <span className="text-slate-400">{selectedWeapon.distance ? `${fmtMeters(selectedWeapon.distance).tiles} Tiles` : ''}</span>
                  </div>
                </div>

                {/* Projectile Speed */}
                <div className={isContinuousWeapon(selectedWeapon) ? 'hidden' : ''}>
                  <div className="flex justify-between text-xs font-mono mb-1.5">
                    <span className="text-slate-300">Projectile Speed<StatHelp k="weapon.projectileSpeed" /></span>
                    <span className="text-cyan-400 font-bold">{Math.round(selectedWeapon.projectileSpeed)} m/s</span>
                  </div>
                  <SliderInput unit="m/s" uuScale={100} uuUnit="UU/s" typedMin={1}
                    min="100"
                    max="4000"
                    step="10"
                    value={selectedWeapon.projectileSpeed}
                    onChange={(e) => updateWeapon('projectileSpeed', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-cyan-400/90 bg-cyan-950/40 px-2 py-1 rounded border border-cyan-800/40">
                    <span>{Math.round(selectedWeapon.projectileSpeed)} m/s</span>
                    <span className="text-purple-300">{Math.round(selectedWeapon.projectileSpeed * 100).toLocaleString()} UU/s</span>
                    <span className="text-slate-400">{(selectedWeapon.projectileSpeed / BASE_NAUTICAL_SPEED_MPS).toFixed(1)} kts</span>
                  </div>
                </div>

                {/* Area of Effect (AOE) */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Area of Effect (AOE) radius<StatHelp k="weapon.aoe" /></span>
                    <span className="text-cyan-400 font-bold">{Math.round(selectedWeapon.aoe * 10) / 10} m ({Math.round(selectedWeapon.aoe * 100).toLocaleString()} UU)</span>
                  </div>
                  <SliderInput unit="m" uuScale={100}
                    min="0"
                    max="350"
                    step="1"
                    value={selectedWeapon.aoe}
                    onChange={(e) => updateWeapon('aoe', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* AoE falloff */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">AoE Falloff (edge damage)<StatHelp k="weapon.aoeFalloff" /></span>
                    <span className="text-cyan-400 font-bold">{Math.round((1 - (selectedWeapon.aoeFalloff ?? 0)) * 100)}% at edge</span>
                  </div>
                  <SliderInput percent min="0" max="1" step="0.05" value={selectedWeapon.aoeFalloff ?? 0}
                    onChange={(e) => updateWeapon('aoeFalloff', Number(e.target.value))} className="w-full accent-cyan-400" />
                </div>


                {/* One target per burst (beams) */}
                {selectedWeapon.damageType === 'Energy' && (
                  <label className="flex items-start gap-2 text-xs font-mono text-slate-300 cursor-pointer">
                    <input type="checkbox" className="mt-0.5 accent-cyan-400" checked={!!selectedWeapon.oneTargetPerBurst}
                      onChange={(e) => updateWeapon('oneTargetPerBurst', e.target.checked)} />
                    <span>
                      One target per burst
                      <span className="block text-[10px] text-slate-500">
                        The beam locks the first target it touches (one swarm member) for the whole burst. When it dies or slips
                        out of reach, the rest of the burst is lost and the mount cools down.
                      </span>
                    </span>
                  <StatHelp k="weapon.oneTargetPerBurst" /></label>
                )}

                {/* Pushback (P) */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Pushback Impulse (P)<StatHelp k="weapon.pushback" /></span>
                    <span className="text-cyan-400 font-bold">{selectedWeapon.pushback}</span>
                  </div>
                  <SliderInput
                    min="0"
                    max="350"
                    step="10"
                    value={selectedWeapon.pushback}
                    onChange={(e) => updateWeapon('pushback', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Ammo Capacity */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Ammo Capacity {selectedWeapon.damageType === 'Energy' ? '(seconds of fire)' : selectedWeapon.damageType === 'Chemical' ? '(bursts)' : '(shots)'}<StatHelp k="weapon.ammoCapacity" /></span>
                    <span className="text-cyan-400 font-bold">{selectedWeapon.ammoCapacity}{selectedWeapon.damageType === 'Energy' ? ' s' : ''}</span>
                  </div>
                  <SliderInput typedMin={1}
                    min="2"
                    max="400"
                    step="2"
                    value={selectedWeapon.ammoCapacity}
                    onChange={(e) => updateWeapon('ammoCapacity', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Reload Time */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Recharge Time (sec)<StatHelp k="weapon.reloadTime" /></span>
                    <span className="text-cyan-400 font-bold">{selectedWeapon.reloadTime}s</span>
                  </div>
                  <SliderInput unit="s" typedMin={0}
                    min="0.5"
                    max="10"
                    step="0.1"
                    value={selectedWeapon.reloadTime}
                    onChange={(e) => updateWeapon('reloadTime', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Power Draw */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Power Draw (kW){selectedWeapon.damageType !== 'Physical' ? ' — while firing' : ''}<StatHelp k="weapon.powerDraw" /></span>
                    <span className="text-cyan-400 font-bold">{selectedWeapon.powerDraw} kW</span>
                  </div>
                  <SliderInput unit="kW" typedMin={0}
                    min="10"
                    max="400"
                    step="5"
                    value={selectedWeapon.powerDraw}
                    onChange={(e) => updateWeapon('powerDraw', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Turn Speed */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Turn Speed [deg/s]<StatHelp k="weapon.turnSpeed" /></span>
                    <span className="text-cyan-400 font-bold">{selectedWeapon.turnSpeed ?? 120}°/s</span>
                  </div>
                  <SliderInput unit="°/s" typedMin={0.1}
                    min="10"
                    max="360"
                    step="5"
                    value={selectedWeapon.turnSpeed ?? 120}
                    onChange={(e) => updateWeapon('turnSpeed', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <div className="text-[10px] text-slate-500 mt-1">
                    Fast creatures out-turn slow weapons and cause misses (a creature at speed 300 needs about 57°/s).
                  </div>
                </div>

                {/* Anti-air cone: wider traverse used only against flying targets */}
                {!isSprayWeapon(selectedWeapon) && (
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Anti-Air Cone Radius (flying targets)<StatHelp k="weapon.airConeRadius" /></span>
                      <span className="text-cyan-400 font-bold">
                        {(selectedWeapon.airConeRadius ?? 0) > selectedWeapon.coneRadius
                          ? `${(selectedWeapon.airConeRadius ?? 0).toFixed(2)} m · ±${coneHalfAngleDeg({ ...selectedWeapon, coneRadius: selectedWeapon.airConeRadius ?? 0 }).toFixed(1)}°`
                          : 'off (uses Cone Radius)'}
                      </span>
                    </div>
                    <SliderInput unit="m" uuScale={100} min="0" max="5" step="0.05" value={selectedWeapon.airConeRadius ?? 0}
                      onChange={(e) => updateWeapon('airConeRadius', Number(e.target.value))} className="w-full accent-cyan-400" />
                    <div className="text-[10px] text-slate-500 mt-1">
                      Against flying targets the mount can swivel up and over the deck. Surface and submerged targets still use the normal cone.
                    </div>
                  </div>
                )}

                {/* Cone Radius (UE) — traverse envelope */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Cone Radius (at 1 m)<StatHelp k="weapon.coneRadius" /></span>
                    <span className="text-cyan-400 font-bold">
                      {selectedWeapon.coneRadius.toFixed(2)} m · {Math.round(selectedWeapon.coneRadius * 100)} UU · ±{coneHalfAngleDeg(selectedWeapon).toFixed(1)}°
                    </span>
                  </div>
                  <SliderInput unit="m" uuScale={100}
                    min="0"
                    max="5"
                    step="0.01"
                    value={selectedWeapon.coneRadius}
                    onChange={(e) => updateWeapon('coneRadius', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <div className="text-[10px] text-slate-500 mt-1">
                    {isSprayWeapon(selectedWeapon)
                      ? 'Spray fills this cone: every target inside takes damage.'
                      : 'The turret rotates inside this cone at its turn speed. 0 = fixed forward.'}
                  </div>
                </div>

                {/* Shooting Area (UE) — barrel radius */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Shooting Area (barrel radius)<StatHelp k="weapon.shootingArea" /></span>
                    <span className="text-cyan-400 font-bold">{(selectedWeapon.shootingArea ?? 2).toFixed(1)} m · {Math.round((selectedWeapon.shootingArea ?? 2) * 100)} UU</span>
                  </div>
                  <SliderInput unit="m" uuScale={100} typedMax={1200}
                    min="0"
                    max="1200"
                    step="0.5"
                    value={selectedWeapon.shootingArea ?? 2}
                    onChange={(e) => updateWeapon('shootingArea', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <div className="text-[10px] text-slate-500 mt-1">Cone width at the muzzle; beam width for Energy weapons.</div>
                </div>

                {/* Spread (Physical) */}
                {!isContinuousWeapon(selectedWeapon) && (
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Spread (uniform)<StatHelp k="weapon.spreadDeg" /></span>
                      <span className="text-cyan-400 font-bold">±{(selectedWeapon.spreadDeg ?? 0).toFixed(1)}°</span>
                    </div>
                    <SliderInput unit="°" typedMax={180}
                      min="0"
                      max="20"
                      step="0.1"
                      value={selectedWeapon.spreadDeg ?? 0}
                      onChange={(e) => updateWeapon('spreadDeg', Number(e.target.value))}
                      className="w-full accent-cyan-400"
                    />
                  </div>
                )}

                {/* Lingering cloud duration (Chemical) */}
                {isSprayWeapon(selectedWeapon) && (
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Lingering Cloud Duration (radius = AoE)<StatHelp k="weapon.duration" /></span>
                      <span className="text-cyan-400 font-bold">{selectedWeapon.duration}s</span>
                    </div>
                    <SliderInput unit="s"
                      min="0"
                      max="20"
                      step="0.5"
                      value={selectedWeapon.duration}
                      onChange={(e) => updateWeapon('duration', Number(e.target.value))}
                      className="w-full accent-cyan-400"
                    />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="lg:col-span-2 p-8 text-center text-slate-500 font-mono">
              No weapon selected. Click + NEW to create one.
            </div>
          )}
        </div>
      )}

      {tab === 'creatures' && (
        /* CREATURES TUNER */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Creature Selector */}
          <div className="lg:col-span-1 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1">
              <span>SELECT CREATURE THREAT</span>
              <button
                onClick={handleAddNewCreature}
                className="flex items-center gap-1 px-2 py-0.5 bg-rose-600/30 hover:bg-rose-500 text-rose-300 hover:text-slate-950 border border-rose-500/40 rounded transition-all font-bold"
                title="Add new creature threat"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>NEW</span>
              </button>
            </div>

            {creatures.map((c) => (
              <div
                key={c.id}
                onClick={() => {
                  setSelectedCreatureId(c.id);
                  setIsEditingCreatureName(false);
                }}
                className={`p-3 rounded-lg border text-left font-mono transition-all flex items-center justify-between cursor-pointer group ${
                  c.id === selectedCreature?.id
                    ? 'border-cyan-400 bg-cyan-950/30 text-white shadow-md'
                    : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex-1 mr-2 min-w-0">
                  <div className="text-xs font-bold truncate flex items-center gap-1.5">
                    {c.quantity <= 1 && (
                      <span className="text-sm flex-shrink-0" title={`Marker Emoji: ${c.emoji || '👾'}`}>
                        {c.emoji || '👾'}
                      </span>
                    )}
                    <span className="truncate">{c.name}</span>
                  </div>
                  <div className="text-[10px] text-slate-400">
                    {c.quantity > 1 ? `Swarm (${c.quantity}x)` : `${c.hp} HP | AC ${c.armorClass}`}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.iconColor }} />
                  {onCloneCreature && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloneCreature(c.id);
                      }}
                      className="p-1 rounded text-slate-500 hover:text-cyan-300 hover:bg-cyan-950/40 opacity-40 group-hover:opacity-100 transition-all"
                      title="Clone this threat and behavior tree"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {creatures.length > 1 && (
                    <button
                      onClick={(e) => handleRemoveCreature(e, c.id)}
                      className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 opacity-40 group-hover:opacity-100 transition-all"
                      title="Remove creature"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Creature Sliders & State Timing Parameters */}
          {selectedCreature ? (
            <div className="lg:col-span-2 bg-slate-950/80 border border-slate-800 rounded-xl p-5 flex flex-col gap-5 shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-4 gap-4">
                <div className="flex-1">
                  {isEditingCreatureName ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={tempCreatureName}
                        onChange={(e) => setTempCreatureName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveCreatureName();
                          if (e.key === 'Escape') setIsEditingCreatureName(false);
                        }}
                        autoFocus
                        className="bg-slate-900 border border-cyan-500 rounded px-2.5 py-1 text-base font-bold font-mono text-cyan-300 outline-none w-64"
                      />
                      <button
                        onClick={handleSaveCreatureName}
                        className="p-1.5 bg-cyan-500 text-slate-950 rounded hover:bg-cyan-400 transition-all"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setIsEditingCreatureName(false)}
                        className="p-1.5 bg-slate-800 text-slate-400 rounded hover:text-white transition-all"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold font-mono text-slate-100">{selectedCreature.name}</h3>
                      <button
                        onClick={() => {
                          setTempCreatureName(selectedCreature.name);
                          setIsEditingCreatureName(true);
                        }}
                        className="p-1 text-slate-500 hover:text-cyan-400 transition-colors"
                        title="Rename creature"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <p className="text-xs text-slate-400 mt-1">{selectedCreature.description}</p>

                  {/* Non-Swarm Custom Marker Emoji */}
                  {selectedCreature.quantity <= 1 && (
                    <div className="flex flex-wrap items-center gap-2 mt-2.5 pt-2 border-t border-slate-800/80">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-mono text-cyan-400 font-bold tracking-wider">
                          MARKER EMOJI:
                        </span>
                        <input
                          type="text"
                          value={selectedCreature.emoji || '👾'}
                          onChange={(e) => updateCreature('emoji', e.target.value)}
                          maxLength={4}
                          className="w-10 h-7 text-center text-base bg-slate-900 border border-cyan-500/60 rounded font-bold text-white outline-none focus:border-cyan-400 transition-all cursor-pointer shadow-inner"
                          title="Type any custom emoji or symbol"
                        />
                      </div>

                      <div className="flex items-center gap-1 text-sm bg-slate-900/90 px-2 py-0.5 rounded border border-slate-800 shadow-sm">
                        <span className="text-[10px] text-slate-500 font-mono mr-1">QUICK PRESETS:</span>
                        {['⚡', '🦑', '🐉', '🐋', '🦈', '🌊', '🦂', '🦅', '🐊', '🦖', '🐙', '🦇', '🔥', '💀', '👾'].map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => updateCreature('emoji', em)}
                            className={`w-6 h-6 rounded flex items-center justify-center hover:scale-125 transition-transform ${
                              selectedCreature.emoji === em ? 'bg-cyan-500/30 border border-cyan-400 scale-110 shadow-sm' : 'hover:bg-slate-800'
                            }`}
                            title={`Set marker emoji to ${em}`}
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {onCloneCreature && (
                    <button
                      type="button"
                      onClick={() => onCloneCreature(selectedCreature.id)}
                      className="px-2.5 py-1.5 rounded bg-cyan-950/70 hover:bg-cyan-900 border border-cyan-700/60 text-cyan-300 text-xs font-mono font-bold flex items-center gap-1.5 transition-all shadow-sm"
                      title="Duplicate this creature threat and its complete AI behavior tree"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>CLONE THREAT</span>
                    </button>
                  )}
                  <div className="text-right font-mono text-xs flex flex-col items-end">
                    <div>
                      Total HP: <span className="text-rose-400 font-bold text-sm">{selectedCreature.hp * selectedCreature.quantity * Math.max(1, selectedCreature.waveCount ?? 1)} HP</span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className="text-slate-400">Threat Color:</span>
                      <input
                        type="color"
                        value={selectedCreature.iconColor}
                        onChange={(e) => updateCreature('iconColor', e.target.value)}
                        className="w-5 h-5 rounded cursor-pointer bg-transparent border-0"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Base Health (HP) */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <span className="text-slate-300">Base Health (HP)<StatHelp k="creature.hp" /></span>
                    <span className="text-rose-400 font-bold">{selectedCreature.hp.toLocaleString()}</span>
                  </div>
                  <SliderInput
                    min="5"
                    max="10000"
                    step="5"
                    value={selectedCreature.hp}
                    onChange={(e) => updateCreature('hp', Number(e.target.value))}
                    className="w-full accent-rose-500"
                  />
                </div>

                {/* Physical Armor HP Pool */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Physical Armor Pool<StatHelp k="creature.physicalArmor" /></span>
                    <span className="text-cyan-400 font-bold">{selectedCreature.physicalArmor}</span>
                  </div>
                  <SliderInput
                    min="0"
                    max="3500"
                    step="50"
                    value={selectedCreature.physicalArmor}
                    onChange={(e) => updateCreature('physicalArmor', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Armor Class (Flat Damage Absorption) */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Armor Class (Absorption / shot)<StatHelp k="creature.armorClass" /></span>
                    <span className="text-amber-400 font-bold">{selectedCreature.armorClass}</span>
                  </div>
                  <SliderInput
                    min="0"
                    max="80"
                    step="1"
                    value={selectedCreature.armorClass}
                    onChange={(e) => updateCreature('armorClass', Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </div>

                {/* Energy Resistance */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Energy Resistance (% reduction)<StatHelp k="creature.energyResistance" /></span>
                    <span className="text-purple-400 font-bold">{Math.round(selectedCreature.energyResistance * 100)}%</span>
                  </div>
                  <SliderInput percent
                    min="0"
                    max="1.0"
                    step="0.01"
                    value={selectedCreature.energyResistance}
                    onChange={(e) => updateCreature('energyResistance', Number(e.target.value))}
                    className="w-full accent-purple-500"
                  />
                </div>

                {/* Movement Speed */}
                <div>
                  <div className="flex justify-between items-center text-xs font-mono mb-1.5">
                    <div>
                      <span className="text-slate-300">Movement Speed (Knots)<StatHelp k="creature.movementSpeed" /></span>
                      <div className="text-[10px] text-slate-500">1 Knot = 8.25 m/s (825 UU/s)</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-cyan-400 font-bold">{normalizeSpeedToKnots(selectedCreature.movementSpeed)}</span>
                      <span className="text-cyan-400 font-bold">kts</span>
                    </div>
                  </div>
                  <SliderInput unit="kts" uuScale={825} uuUnit="UU/s" typedMin={0.1} typedMax={100}
                    min="0.5"
                    max="50"
                    step="0.1"
                    value={normalizeSpeedToKnots(selectedCreature.movementSpeed)}
                    onChange={(e) => updateCreature('movementSpeed', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                  <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-cyan-400/90 bg-cyan-950/40 px-2 py-1 rounded border border-cyan-800/40">
                    <span>{formatSpeedDisplay(selectedCreature.movementSpeed).mps} m/s</span>
                    <span className="text-purple-300">{formatSpeedDisplay(selectedCreature.movementSpeed).uups.toLocaleString()} UU/s (UE)</span>
                    <span className="text-slate-400">{formatSpeedDisplay(selectedCreature.movementSpeed).kmh} km/h</span>
                  </div>
                </div>

                {/* Aggro Radius (m) — used by the simulation for engage / disengage */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-1.5">
                    <span className="text-slate-300">Aggro Radius<StatHelp k="creature.aggroRadiusMeters" /></span>
                    <span className="text-rose-400 font-bold">{fmtMeters(selectedCreature.aggroRadiusMeters ?? 1000).m} m</span>
                  </div>
                  <SliderInput unit="m" uuScale={100} typedMin={1}
                    min="300"
                    max="4000"
                    step="50"
                    value={selectedCreature.aggroRadiusMeters ?? 1000}
                    onChange={(e) => updateCreature('aggroRadiusMeters', Number(e.target.value))}
                    className="w-full accent-rose-400"
                  />
                  <div className="mt-1 flex items-center justify-between text-[10px] font-mono text-rose-400/90 bg-rose-950/40 px-2 py-1 rounded border border-rose-800/40">
                    <span>{fmtMeters(selectedCreature.aggroRadiusMeters ?? 1000).m} m</span>
                    <span className="text-purple-300">{fmtMeters(selectedCreature.aggroRadiusMeters ?? 1000).uu.toLocaleString()} UU</span>
                    <span className="text-slate-400">{fmtMeters(selectedCreature.aggroRadiusMeters ?? 1000).tiles} Tiles</span>
                  </div>
                </div>

                {/* Swarm Quantity */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <span className="text-slate-300">Entity Quantity (1 = Solo, &gt;1 = Swarm)<StatHelp k="creature.quantity" /></span>
                    <div className="flex items-center gap-1">
                      <span className="text-cyan-400 font-bold">{selectedCreature.quantity}</span>
                      <span className="text-cyan-400 font-bold text-xs">x</span>
                    </div>
                  </div>
                  <SliderInput integer typedMax={300}
                    min="1"
                    max="300"
                    step="1"
                    value={selectedCreature.quantity}
                    onChange={(e) => updateCreature('quantity', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Swarm waves: quantity units per wave; the next wave flies in when the current one is down to the trigger share */}
                <div className={`transition-all duration-200 ${selectedCreature.quantity > 1 ? 'opacity-100' : 'opacity-35 pointer-events-none select-none'}`}>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Waves ({selectedCreature.quantity} units each)<StatHelp k="creature.waveCount" /></span>
                    <span className="text-cyan-400 font-bold">{selectedCreature.waveCount ?? 1}</span>
                  </div>
                  <SliderInput integer min="1" max="6" step="1" value={selectedCreature.waveCount ?? 1}
                    onChange={(e) => updateCreature('waveCount', Number(e.target.value))} className="w-full accent-cyan-400" />
                  <div className="flex justify-between text-xs font-mono mb-2 mt-2">
                    <span className="text-slate-300">Next wave when the current one is down to<StatHelp k="creature.waveTriggerPct" /></span>
                    <span className="text-cyan-400 font-bold">{Math.round((selectedCreature.waveTriggerPct ?? 0.25) * 100)}% alive</span>
                  </div>
                  <SliderInput percent min="0" max="0.75" step="0.05" value={selectedCreature.waveTriggerPct ?? 0.25}
                    onChange={(e) => updateCreature('waveTriggerPct', Number(e.target.value))} className="w-full accent-cyan-400" />
                </div>

                {/* Swarm tiers: smaller / earlier encounters of the same swarm (spawn bar buttons); only units per wave differ */}
                {selectedCreature.quantity > 1 && (
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Swarm tiers (units per wave)<StatHelp k="creature.swarmTiers" /></span>
                      <span className="text-slate-500">{selectedCreature.waveCount ?? 1} waves each</span>
                    </div>
                    <div className="flex flex-col gap-1.5 text-xs font-mono">
                      {(selectedCreature.swarmTiers ?? []).map((t, i) => (
                        <div key={t.id} className="flex items-center gap-2">
                          <input type="text" value={t.name}
                            onChange={(e) => updateCreature('swarmTiers', (selectedCreature.swarmTiers ?? []).map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                            className="flex-1 min-w-0 bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-slate-200" />
                          <input type="number" min="2" max="300" step="1" value={t.quantity}
                            onChange={(e) => updateCreature('swarmTiers', (selectedCreature.swarmTiers ?? []).map((x, j) => (j === i ? { ...x, quantity: Math.max(2, Number(e.target.value) || 2) } : x)))}
                            className="w-16 bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-cyan-400 font-bold text-right" />
                        </div>
                      ))}
                      <div className="flex items-center gap-2">
                        <input type="text" value={selectedCreature.swarmTierName ?? ''} placeholder="Default tier name"
                          onChange={(e) => updateCreature('swarmTierName', e.target.value || undefined)}
                          className="flex-1 min-w-0 bg-slate-900 border border-slate-700 px-1.5 py-0.5 text-slate-200" />
                        <span className="w-16 text-right text-slate-400" title="Default encounter: Entity Quantity above">{selectedCreature.quantity}</span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Swarm Crowd Dispersion Parameter (Positioned in 2nd column next to Entity Quantity) */}
                <div className={`transition-all duration-200 ${selectedCreature.quantity > 1 ? 'opacity-100' : 'opacity-35 pointer-events-none select-none'}`}>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <div className="flex items-center gap-1.5">
                      <span className="text-slate-300">Crowd Dispersion<StatHelp k="creature.crowdDispersion" /></span>
                      {selectedCreature.quantity > 1 ? (
                        <span className="text-[10px] text-cyan-400 font-semibold uppercase px-1.5 py-0.5 rounded bg-cyan-950/70 border border-cyan-800/50">
                          Swarm
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-500 font-semibold uppercase px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800">
                          Solo (N/A)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-cyan-400 font-bold">{selectedCreature.crowdDispersion ?? 61.5}</span>
                      <span className="text-cyan-400 font-bold text-xs">m</span>
                    </div>
                  </div>
                  <SliderInput unit="m" uuScale={100} typedMin={1}
                    min="20"
                    max="300"
                    step="0.5"
                    disabled={selectedCreature.quantity <= 1}
                    value={selectedCreature.crowdDispersion ?? 61.5}
                    onChange={(e) => updateCreature('crowdDispersion', Number(e.target.value))}
                    className="w-full accent-cyan-400 cursor-pointer disabled:cursor-not-allowed"
                  />
                  <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono mt-1">
                    <span className="text-rose-400/80">⬅ Dense (High AOE)</span>
                    <span className="text-emerald-400/80">Dispersed (Low AOE) ➡</span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-2 pt-1.5 border-t border-slate-800/60">
                    {[
                      { label: 'Tight', val: 31 },
                      { label: 'Standard', val: 61.5 },
                      { label: 'Dispersed', val: 106 },
                      { label: 'Wide', val: 144 },
                    ].map((p) => (
                      <button
                        key={p.label}
                        type="button"
                        disabled={selectedCreature.quantity <= 1}
                        onClick={() => updateCreature('crowdDispersion', p.val)}
                        className={`px-2 py-0.5 text-[10px] font-mono rounded border transition-all ${
                          (selectedCreature.crowdDispersion ?? 61.5) === p.val
                            ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60 font-bold shadow-sm'
                            : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        {p.label} {p.val}m
                      </button>
                    ))}
                  </div>
                </div>

                {/* Underwater Interval */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Underwater Submerge Duration (sec)<StatHelp k="creature.underwaterInterval" /></span>
                    <span className="text-blue-400 font-bold">{selectedCreature.underwaterInterval}s</span>
                  </div>
                  <SliderInput unit="s" typedMin={0.1}
                    min="1"
                    max="15"
                    step="0.5"
                    value={selectedCreature.underwaterInterval}
                    onChange={(e) => updateCreature('underwaterInterval', Number(e.target.value))}
                    className="w-full accent-blue-400"
                  />
                </div>

                {/* Surface Interval */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Surface Attack Window (sec)<StatHelp k="creature.surfaceInterval" /></span>
                    <span className="text-blue-400 font-bold">{selectedCreature.surfaceInterval}s</span>
                  </div>
                  <SliderInput unit="s" typedMin={0.1}
                    min="2"
                    max="20"
                    step="0.5"
                    value={selectedCreature.surfaceInterval}
                    onChange={(e) => updateCreature('surfaceInterval', Number(e.target.value))}
                    className="w-full accent-blue-400"
                  />
                </div>

                {/* Strike Damage Rate & Ramming Mass */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Strike Damage / Ram Rate<StatHelp k="creature.strikeDamageRate" /></span>
                    <span className="text-red-400 font-bold">{selectedCreature.strikeDamageRate}</span>
                  </div>
                  <SliderInput
                    min="0"
                    max="300"
                    step="0.5"
                    value={selectedCreature.strikeDamageRate}
                    onChange={(e) => updateCreature('strikeDamageRate', Number(e.target.value))}
                    className="w-full accent-red-500"
                  />
                  <div className="text-[10px] text-slate-500 font-mono mt-1">Behavior nodes with their own damage override this (e.g. Dreadlot ram nodes, Veilfangs squad strike).</div>
                </div>

                {/* Deck crew attacks (crew.ts): strike a visible crewmember while over / near the deck */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Deck crew attack every<StatHelp k="creature.crewAttackInterval" /></span>
                    <span className="text-red-400 font-bold">{selectedCreature.crewAttackInterval === 0 ? 'off' : `${selectedCreature.crewAttackInterval ?? 1} s`}</span>
                  </div>
                  <SliderInput unit="s" min="0" max="300" step="1" value={selectedCreature.crewAttackInterval ?? 1}
                    onChange={(e) => updateCreature('crewAttackInterval', Number(e.target.value))} className="w-full accent-red-500" />
                </div>

                {/* Attack Targets: hull, buildings and crew are separate targets, attacked at the same time */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Attack Targets <span className="text-slate-500">(any combination, attacked at the same time)</span><StatHelp k="creature.attackTargets" /></span>
                    <span className="text-rose-400 font-bold uppercase">{[...creatureAttackTargets(selectedCreature)].join(' + ')}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1">
                    {(['hull', 'buildings', 'crew'] as const).map((t) => {
                      const cur = creatureAttackTargets(selectedCreature);
                      const on = cur.has(t);
                      return (
                        <button
                          key={t}
                          onClick={() => {
                            const next = (['hull', 'buildings', 'crew'] as const).filter((x) => (x === t ? !on : cur.has(x)));
                            if (next.length === 0) return; // at least one target
                            updateCreature('attackTargets', next);
                            if (!next.includes(selectedCreature.attackTarget ?? 'hull')) updateCreature('attackTarget', next[0]);
                          }}
                          className={`py-1 rounded text-xs font-mono capitalize border transition-colors ${
                            on
                              ? 'bg-rose-500/20 border-rose-500 text-rose-300 font-bold'
                              : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {t}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Special behaviour and looks (data/creatureTraits.ts) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {([
                    ['attackStyle', 'Attack Style', 'strike', [['strike', 'Strike'], ['ram', 'Ram'], ['breach', 'Breach']]],
                    ['farPursuit', 'When the Ship Pulls Away', 'follow', [['follow', 'Follow'], ['intercept', 'Cut off bow'], ['regroup', 'Regroup']]],
                    ['appearance', 'Looks Like', '', [['', 'Generic'], ['dreadlot', 'Dreadlot'], ['aetherfin', 'Aetherfin'], ['veilfangs', 'Veilfangs'], ['thunder_leviarch', 'Leviarch']]],
                  ] as const).map(([key, label, fallback, options]) => (
                    <label key={key} className="flex flex-col gap-1 text-xs font-mono text-slate-300">
                      <span>{label}<StatHelp k={`creature.${key}`} /></span>
                      <select value={selectedCreature[key] ?? fallback} onChange={(e) => updateCreature(key, (e.target.value || undefined) as never)}
                        className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-cyan-300">
                        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
                      </select>
                    </label>
                  ))}
                  <label className="flex flex-col gap-1 text-xs font-mono text-slate-300">
                    <span>Tree Speed at Cruise<StatHelp k="creature.nodeSpeedBase" /></span>
                    <input type="number" min={1} value={selectedCreature.nodeSpeedBase ?? DEFAULT_NODE_SPEED_BASE}
                      onChange={(e) => updateCreature('nodeSpeedBase', Math.max(1, Number(e.target.value) || DEFAULT_NODE_SPEED_BASE))}
                      className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-cyan-300" />
                  </label>
                </div>

                {/* Pursue Behavior Profile */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Pursue Behavior<StatHelp k="creature.pursueStyle" /></span>
                    <span className="text-cyan-400 font-bold">
                      {selectedCreature.pursueStyle === 'orbit_drain' ? 'Orbit + Drain' : 'Standard Charge'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    {([['default', 'Standard Charge'], ['orbit_drain', 'Orbit + Drain']] as const).map(([v, label]) => (
                      <button
                        key={v}
                        onClick={() => updateCreature('pursueStyle', v)}
                        className={`py-1 rounded text-xs font-mono border transition-colors ${
                          (selectedCreature.pursueStyle || 'default') === v
                            ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300 font-bold'
                            : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {selectedCreature.pursueStyle === 'orbit_drain' && (
                    <div className="mt-3 grid grid-cols-2 gap-2 p-2 rounded border border-slate-800 bg-slate-950/60">
                      {([
                        ['chargeStageDuration', 'Stage Duration (s)', 18, 1],
                        ['surfaceDuration', 'Surface Duration (s)', 3, 0.5],
                        ['depthsDuration', 'Depths Duration (s)', 3, 0.5],
                        ['attackDuration', 'Attack Duration (s)', 10, 1],
                        ['drainTargetCount', 'Buildings Drained', 4, 1],
                        ['drainHpPerSec', 'Drain (HP / s per target)', 5, 0.5],
                        ['drainStunCount', 'Buildings to Stun / s', 1, 1],
                        ['drainStunChance', 'Stun Chance / s (0-1)', 0.1, 0.01],
                        ['drainStunDuration', 'Stun Duration (s)', 10, 1],
                        ['energyWeightDivisor', 'Energy Weight Divisor', 4, 1],
                      ] as const).map(([key, label, def, step]) => (
                        <label key={key} className="text-[10px] font-mono text-slate-400 flex flex-col gap-1">
                          <span className="flex items-center">{label}<StatHelp k={`creature.${key}`} /></span>
                          <input
                            type="number"
                            min={0}
                            step={step}
                            value={(selectedCreature as any)[key] ?? def}
                            onChange={(e) => updateCreature(key as keyof CreatureDef, Math.max(0, Number(e.target.value)))}
                            className="bg-slate-900 border border-slate-700 rounded px-1.5 py-1 text-cyan-300 text-xs outline-none"
                          />
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                {/* Locomotion & Layering: Flying vs Non-Flying */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Locomotion & Layering<StatHelp k="creature.isFlying" /></span>
                    <span className={`font-bold ${selectedCreature.isFlying ? 'text-amber-400' : 'text-sky-400'}`}>
                      {selectedCreature.isFlying ? '🦅 FLYING (Over Boat)' : '🌊 NON-FLYING (Under Water)'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        updateCreature('isFlying', false);
                        updateCreature('locomotionType', 'non-flying');
                      }}
                      className={`py-1.5 px-2 rounded text-xs font-mono border flex items-center justify-center gap-1 transition-all ${
                        !selectedCreature.isFlying
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-bold'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span>🌊 Non-Flying</span>
                      <span className="text-[10px] text-slate-400">(Under water)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        updateCreature('isFlying', true);
                        updateCreature('locomotionType', 'flying');
                      }}
                      className={`py-1.5 px-2 rounded text-xs font-mono border flex items-center justify-center gap-1 transition-all ${
                        selectedCreature.isFlying
                          ? 'bg-amber-500/20 border-amber-400 text-amber-200 font-bold'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span>🦅 Flying</span>
                      <span className="text-[10px] text-slate-400">(Over boat)</span>
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1">
                    Flying renders over deck & turrets; non-flying renders beneath hull under water. Mechanically identical.
                  </p>
                </div>

                {/* Collision Radius (m) — hitbox for projectiles, rams and deck contact */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Collision Radius<StatHelp k="creature.radius" /></span>
                    <span className="text-amber-400 font-bold">
                      {Math.round(selectedCreature.radius * 10) / 10} m · {Math.round(selectedCreature.radius * 2)} m wide · {Math.round(selectedCreature.radius * 100).toLocaleString()} UU
                    </span>
                  </div>
                  <SliderInput unit="m" uuScale={100} typedMin={0.1}
                    min="5"
                    max="150"
                    step="0.5"
                    value={selectedCreature.radius}
                    onChange={(e) => updateCreature('radius', Number(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                {/* Turning Rate (deg/s) — must match speed: min turn radius = speed / turn rate */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Turning Rate (°/s)<StatHelp k="creature.turningRate" /></span>
                    <span className="text-amber-400 font-bold">
                      {selectedCreature.turningRate}°/s · min turn radius ≈{' '}
                      {Math.round(((selectedCreature.movementSpeed || 0) * BASE_NAUTICAL_SPEED_MPS) / Math.max(1e-3, (selectedCreature.turningRate || 1) * Math.PI / 180))} m
                    </span>
                  </div>
                  <SliderInput unit="°/s" typedMin={0.1}
                    min="10"
                    max="720"
                    step="1"
                    value={selectedCreature.turningRate}
                    onChange={(e) => updateCreature('turningRate', Number(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                {/* Power Barrier (GDD): charges absorb whole hits; rapid fire strips it, heavy shells waste on it */}
                <div>
                  <div className="text-xs font-mono text-slate-300 mb-2">Power Barrier <span className="text-slate-500">(raised when hit · 1 charge = 1 projectile or 1 s of beam · 0 = none)</span></div>
                  <div className="grid grid-cols-3 gap-2">
                    {([['barrierCharges', 'Charges', 1, 0], ['barrierCooldown', 'Cooldown (s)', 1, 15], ['barrierDuration', 'Max up (s, 0 = until spent)', 1, 0]] as const).map(([k, label, step, dflt]) => (
                      <label key={k} className="flex flex-col text-[10px] font-mono text-slate-400">
                        <span className="flex items-center min-w-0"><span className="truncate">{label}</span><StatHelp k={`creature.${k}`} /></span>
                        <input type="number" min="0" step={step}
                          value={(selectedCreature as any)[k] ?? dflt}
                          onChange={(e) => updateCreature(k as any, Number(e.target.value))}
                          className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-sky-300 font-bold text-right outline-none focus:border-sky-400" />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Tilt per ram (GDD): overrides the mass x speed impulse when set */}
                <div>
                  <div className="text-xs font-mono text-slate-300 mb-2">Tilt per Ram <span className="text-slate-500">(° from upright, random between min and max · 0 = use ramming mass)</span></div>
                  <div className="grid grid-cols-2 gap-2">
                    {([['ramTiltMinDeg', 'Min °'], ['ramTiltMaxDeg', 'Max °']] as const).map(([k, label]) => (
                      <label key={k} className="flex flex-col text-[10px] font-mono text-slate-400">
                        <span className="flex items-center">{label}<StatHelp k={`creature.${k}`} /></span>
                        <input type="number" min="0" max="34" step="0.5"
                          value={(selectedCreature as any)[k] ?? 0}
                          onChange={(e) => updateCreature(k as any, Number(e.target.value))}
                          className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-rose-300 font-bold text-right outline-none focus:border-rose-400" />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Strike Ramming Mass */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Ramming Impulse Mass (Tilt factor)<StatHelp k="creature.strikeRamMass" /></span>
                    <span className="text-amber-400 font-bold">{selectedCreature.strikeRamMass}</span>
                  </div>
                  <SliderInput typedMin={0}
                    min="1"
                    max="45"
                    step="1"
                    value={selectedCreature.strikeRamMass}
                    onChange={(e) => updateCreature('strikeRamMass', Number(e.target.value))}
                    className="w-full accent-amber-500"
                  />
                </div>

                {/* Ram dash (ramming creatures, e.g. Dreadlot) */}
                {selectedCreature.attackStyle === 'ram' && (
                  <details open className="border border-rose-900/60 rounded p-3 space-y-3 bg-rose-950/20">
                    <summary className="text-[11px] font-mono text-rose-300 font-bold cursor-pointer select-none list-none flex items-start gap-1.5"><span className="text-slate-500">▸</span><span>RAM DASH — lines up for Charge Windup, then bursts into the hull</span></summary>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Line-up (Charge Windup)<StatHelp k="creature.chargeWindup" /></span>
                        <span className="text-rose-400 font-bold">{(selectedCreature.chargeWindup ?? 0.8).toFixed(1)} s</span>
                      </div>
                      <SliderInput unit="s" min="0" max="3" step="0.1" value={selectedCreature.chargeWindup ?? 0.8}
                        onChange={(e) => updateCreature('chargeWindup', Number(e.target.value))} className="w-full accent-rose-500" />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Dash Speed<StatHelp k="creature.ramBurstSpeed" /></span>
                        <span className="text-rose-400 font-bold">{(selectedCreature.ramBurstSpeed ?? 1.6).toFixed(1)}× move speed = {((selectedCreature.ramBurstSpeed ?? 1.6) * (selectedCreature.movementSpeed || 0)).toFixed(1)} kts</span>
                      </div>
                      <SliderInput unit="×" min="1" max="3" step="0.1" value={selectedCreature.ramBurstSpeed ?? 1.6}
                        onChange={(e) => updateCreature('ramBurstSpeed', Number(e.target.value))} className="w-full accent-rose-500" />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Dash Acceleration<StatHelp k="creature.ramBurstAccel" /></span>
                        <span className="text-rose-400 font-bold">{(selectedCreature.ramBurstAccel ?? 1.8).toFixed(1)}× = {(((selectedCreature.ramBurstAccel ?? 1.8) * (selectedCreature.acceleration || 0)) / 10).toFixed(1)} kt/s</span>
                      </div>
                      <SliderInput unit="×" min="1" max="6" step="0.5" value={selectedCreature.ramBurstAccel ?? 1.8}
                        onChange={(e) => updateCreature('ramBurstAccel', Number(e.target.value))} className="w-full accent-rose-500" />
                    </div>
                  </details>
                )}

                {/* Spike Volley (deck-shooting creatures, e.g. Thunder Leviarch) */}
                {selectedCreature.canShootDeck && (
                  <details open className="border border-sky-900/60 rounded p-3 space-y-3 bg-sky-950/20">
                    <summary className="text-[11px] font-mono text-sky-300 font-bold cursor-pointer select-none list-none flex items-start gap-1.5"><span className="text-slate-500">▸</span><span>SPIKE VOLLEY — each spike hits a random target: hull or a deck building (turrets excluded), Physical</span></summary>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Spikes per Volley<StatHelp k="creature.spikeCount" /></span>
                        <span className="text-sky-400 font-bold">{selectedCreature.spikeCount ?? 5}</span>
                      </div>
                      <SliderInput integer typedMin={0}
                        min="1"
                        max="20"
                        step="1"
                        value={selectedCreature.spikeCount ?? 5}
                        onChange={(e) => updateCreature('spikeCount', Number(e.target.value))}
                        className="w-full accent-sky-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Damage per Spike<StatHelp k="creature.spikeDamage" /></span>
                        <span className="text-sky-400 font-bold">
                          {selectedCreature.spikeDamage ?? 30} (volley {(selectedCreature.spikeCount ?? 5) * (selectedCreature.spikeDamage ?? 30)})
                        </span>
                      </div>
                      <SliderInput typedMin={0}
                        min="1"
                        max="200"
                        step="1"
                        value={selectedCreature.spikeDamage ?? 30}
                        onChange={(e) => updateCreature('spikeDamage', Number(e.target.value))}
                        className="w-full accent-sky-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Damage per Spike on the hull<StatHelp k="creature.spikeHullDamage" /></span>
                        <span className="text-sky-400 font-bold">{selectedCreature.spikeHullDamage ?? selectedCreature.spikeDamage ?? 30}</span>
                      </div>
                      <SliderInput typedMin={0}
                        min="1"
                        max="200"
                        step="1"
                        value={selectedCreature.spikeHullDamage ?? selectedCreature.spikeDamage ?? 30}
                        onChange={(e) => updateCreature('spikeHullDamage', Number(e.target.value))}
                        className="w-full accent-sky-500"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Chance per Spike to hit crew<StatHelp k="creature.spikeCrewChance" /></span>
                        <span className="text-sky-400 font-bold">{Math.round((selectedCreature.spikeCrewChance ?? 0) * 100)}%</span>
                      </div>
                      <SliderInput percent min="0" max="1" step="0.05" value={selectedCreature.spikeCrewChance ?? 0}
                        onChange={(e) => updateCreature('spikeCrewChance', Number(e.target.value))} className="w-full accent-sky-500" />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Damage per Spike on crew<StatHelp k="creature.spikeCrewDamage" /></span>
                        <span className="text-sky-400 font-bold">{selectedCreature.spikeCrewDamage ?? 30}</span>
                      </div>
                      <SliderInput typedMin={0} min="1" max="200" step="1" value={selectedCreature.spikeCrewDamage ?? 30}
                        onChange={(e) => updateCreature('spikeCrewDamage', Number(e.target.value))} className="w-full accent-sky-500" />
                    </div>
                  </details>
                )}

                {/* Aggression meter */}
                <details open className="border border-slate-800 rounded p-3 space-y-3">
                  <summary className="text-[11px] font-mono text-slate-300 font-bold cursor-pointer select-none list-none flex items-start gap-1.5"><span className="text-slate-500">▸</span><span>AGGRESSION — below Neutral threshold: Retreat · between: Neutral (fights back) · above Pursue threshold: Pursue</span></summary>
                  {([
                    ['aggressionStart', 'Starting Aggression', CREATURE_AGGRESSION_START],
                    ['neutralThreshold', 'Neutral Threshold', CREATURE_AGGRESSION_THRESHOLDS.neutral],
                    ['pursueThreshold', 'Pursue Threshold', CREATURE_AGGRESSION_THRESHOLDS.pursue],
                  ] as const).map(([key, label, def]) => (
                    <div key={key}>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">{label}<StatHelp k={`creature.${key}`} /></span>
                        <span className="text-rose-400 font-bold">{(selectedCreature[key] as number | undefined) ?? def}%</span>
                      </div>
                      <SliderInput unit="%" typedMax={100} min="0" max="100" step="1" value={(selectedCreature[key] as number | undefined) ?? def}
                        onChange={(e) => updateCreature(key, Number(e.target.value))} className="w-full accent-rose-500" />
                    </div>
                  ))}
                  <label className="flex items-center gap-2 text-xs font-mono text-slate-300 cursor-pointer">
                    <input type="checkbox" checked={!!selectedCreature.aggressionLocked}
                      onChange={(e) => updateCreature('aggressionLocked', e.target.checked)} className="accent-rose-500" />
                    Locked aggression (never changes on its own)
                  <StatHelp k="creature.aggressionLocked" /></label>
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Interest Cooldown (aggression drops by 5 each time the Behemoth stays out of the aggro radius this long)<StatHelp k="creature.interestCooldown" /></span>
                      <span className="text-rose-400 font-bold">{selectedCreature.interestCooldown ?? 15} s</span>
                    </div>
                    <SliderInput unit="s" min="1" max="60" step="1" value={selectedCreature.interestCooldown ?? 15}
                      onChange={(e) => updateCreature('interestCooldown', Number(e.target.value))} className="w-full accent-rose-500" />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Retreat distance (despawns this far from the Behemoth)<StatHelp k="creature.retreatDistanceM" /></span>
                      <span className="text-rose-400 font-bold">{selectedCreature.retreatDistanceM ?? (selectedCreature.aggroRadiusMeters ?? 1000) * 2} m</span>
                    </div>
                    <SliderInput unit="m" uuScale={100} typedMin={1} min="200" max="6000" step="100" value={selectedCreature.retreatDistanceM ?? (selectedCreature.aggroRadiusMeters ?? 1000) * 2}
                      onChange={(e) => updateCreature('retreatDistanceM', Number(e.target.value))} className="w-full accent-rose-500" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Calm after (no hits)<StatHelp k="creature.calmDelay" /></span>
                        <span className="text-rose-400 font-bold">{((selectedCreature.calmDelay ?? 60) / 60).toFixed(1)} min</span>
                      </div>
                      <SliderInput unit="s" typedMin={0} min="15" max="600" step="15" value={selectedCreature.calmDelay ?? 60}
                        onChange={(e) => updateCreature('calmDelay', Number(e.target.value))} className="w-full accent-rose-500" />
                    </div>
                    <div>
                      <div className="flex justify-between text-xs font-mono mb-2">
                        <span className="text-slate-300">Calming rate<StatHelp k="creature.calmRatePerMin" /></span>
                        <span className="text-rose-400 font-bold">-{selectedCreature.calmRatePerMin ?? 10}%/min</span>
                      </div>
                      <SliderInput unit="%" min="0" max="60" step="1" value={selectedCreature.calmRatePerMin ?? 10}
                        onChange={(e) => updateCreature('calmRatePerMin', Number(e.target.value))} className="w-full accent-rose-500" />
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono">
                    Taking damage doesn't raise aggression. Losing over 60% HP cuts it by 60% (once). A Neutral creature fights back
                    against its last attacker for 10 s. A retreating creature flees and leaves the battle.
                  </div>
                </details>

                {/* Projectile dodging */}
                <details open className="border border-slate-800 rounded p-3 space-y-3">
                  <summary className="text-[11px] font-mono text-slate-300 font-bold cursor-pointer select-none list-none flex items-start gap-1.5"><span className="text-slate-500">▸</span><span>SIDESTEP — sidesteps lobbed shells and projectiles slower than itself (not while submerged or over the deck). Swarms: each member in a shell's predicted blast flees outward</span></summary>
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Sidestep Chance<StatHelp k="creature.dodgeChance" /></span>
                      <span className="text-amber-400 font-bold">{Math.round((selectedCreature.dodgeChance ?? 0) * 100)}%</span>
                    </div>
                    <SliderInput percent min="0" max="1" step="0.05" value={selectedCreature.dodgeChance ?? 0}
                      onChange={(e) => updateCreature('dodgeChance', Number(e.target.value))} className="w-full accent-amber-500" />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Reaction Time<StatHelp k="creature.dodgeReactionTime" /></span>
                      <span className="text-amber-400 font-bold">{(selectedCreature.dodgeReactionTime ?? 0.3).toFixed(2)} s</span>
                    </div>
                    <SliderInput unit="s" min="0" max="1" step="0.02" value={selectedCreature.dodgeReactionTime ?? 0.3}
                      onChange={(e) => updateCreature('dodgeReactionTime', Number(e.target.value))} className="w-full accent-amber-500" />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs font-mono mb-2">
                      <span className="text-slate-300">Sidestep Speed<StatHelp k="creature.dodgeSpeedMultiplier" /></span>
                      <span className="text-amber-400 font-bold">{(selectedCreature.dodgeSpeedMultiplier ?? 1).toFixed(1)}× move speed</span>
                    </div>
                    <SliderInput unit="×" typedMin={0} min="0.5" max="3" step="0.1" value={selectedCreature.dodgeSpeedMultiplier ?? 1}
                      onChange={(e) => updateCreature('dodgeSpeedMultiplier', Number(e.target.value))} className="w-full accent-amber-500" />
                  </div>
                  {/* Dodge (fields spook*): a heavy hit sends the creature into a circling dash around the Behemoth */}
                  <div className="grid grid-cols-2 gap-2">
                    {([['spookDamage', 'Dodge at hit ≥ (raw dmg, 0 = never)', 1], ['spookRadiusM', 'Dodge circle radius (m)', 50], ['spookDuration', 'Dodge duration (s)', 1], ['spookSpeedMultiplier', 'Dodge speed (× move speed)', 0.1]] as const).map(([k, label, step]) => (
                      <label key={k} className="flex flex-col text-[10px] font-mono text-slate-400">
                        <span>{label}</span>
                        <input type="number" min="0" step={step}
                          value={(selectedCreature as any)[k] ?? ({ spookRadiusM: 900, spookDuration: 8, spookSpeedMultiplier: 2 } as Record<string, number>)[k] ?? 0}
                          onChange={(e) => updateCreature(k as any, Number(e.target.value))}
                          className="mt-0.5 w-full bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-amber-300 font-bold text-right outline-none focus:border-amber-400" />
                      </label>
                    ))}
                  </div>
                </details>

                {/* Hull / Keel scrape tilt toggle */}
                <label className="flex items-center gap-2 text-xs font-mono text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedCreature.scrapeCausesTilt !== false}
                    onChange={(e) => updateCreature('scrapeCausesTilt', e.target.checked)}
                    className="accent-amber-500"
                  />
                  Hull / keel scrape tilts the Behemoth
                <StatHelp k="creature.scrapeCausesTilt" /></label>
              </div>
            </div>
          ) : (
            <div className="lg:col-span-2 p-8 text-center text-slate-500 font-mono">
              No creature selected. Click + NEW to create one.
            </div>
          )}
        </div>
      )}

      {/* BUILDINGS & STATIONS TUNER */}
      {tab === 'buildings' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Building Selector List */}
          <div className="lg:col-span-1 flex flex-col gap-2">
            <div className="flex items-center justify-between text-xs font-mono text-slate-400 mb-1">
              <span>SELECT BUILDING / MODULE</span>
              <button
                onClick={handleAddNewBuilding}
                className="flex items-center gap-1 px-2 py-0.5 bg-emerald-600/30 hover:bg-emerald-500 text-emerald-300 hover:text-slate-950 border border-emerald-500/40 rounded transition-all font-bold"
                title="Add new building type"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>NEW</span>
              </button>
            </div>

            {buildings.map((b) => (
              <div
                key={b.id}
                onClick={() => {
                  setSelectedBuildingId(b.id);
                  setIsEditingBuildingName(false);
                }}
                className={`p-3 rounded-lg border text-left font-mono transition-all flex items-center justify-between cursor-pointer group ${
                  b.id === selectedBuilding?.id
                    ? 'border-emerald-400 bg-emerald-950/30 text-white shadow-md'
                    : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="flex-1 mr-2 min-w-0">
                  <div className="text-xs font-bold truncate">{b.name}</div>
                  <div className="text-[10px] text-slate-400 flex items-center gap-2">
                    <span className="text-emerald-400 font-semibold">{b.maxHealth} HP</span>
                    <span>•</span>
                    <span>{b.powerBonus > 0 ? `+${b.powerBonus}kW` : `-${b.powerDraw}kW`}</span>
                    <span>•</span>
                    <span>Crew {b.requiredCrew ?? 1}-{b.maxCrew ?? 6}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: b.color }} />
                  {buildings.length > 1 && (
                    <button
                      onClick={(e) => handleRemoveBuilding(e, b.id)}
                      className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-rose-950/40 opacity-40 group-hover:opacity-100 transition-all"
                      title="Remove building type"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}

            {/* Quick Bulk Action: Set All 100 HP */}
            <div className="pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => {
                  if (onSetAllBuildingsHealth) {
                    onSetAllBuildingsHealth(500);
                  }
                  if (setBuildings) {
                    setBuildings((prev) => prev.map((b) => ({ ...b, maxHealth: 500 })));
                  }
                }}
                className="w-full py-1.5 px-2 rounded bg-emerald-950/50 hover:bg-emerald-900/60 text-emerald-300 border border-emerald-600/40 text-xs font-mono font-bold flex items-center justify-center gap-1.5 transition-all"
                title="Reset all buildings to 500 HP default"
              >
                <Heart className="w-3.5 h-3.5 text-emerald-400" />
                <span>SET ALL BUILDINGS TO 500 HP</span>
              </button>
            </div>
          </div>

          {/* Building Sliders & Parameters */}
          {selectedBuilding ? (
            <div className="lg:col-span-2 bg-slate-950/80 border border-slate-800 rounded-xl p-5 flex flex-col gap-5 shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 pb-4 gap-4">
                <div className="flex-1">
                  {isEditingBuildingName ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={tempBuildingName}
                        onChange={(e) => setTempBuildingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSaveBuildingName();
                          if (e.key === 'Escape') setIsEditingBuildingName(false);
                        }}
                        autoFocus
                        className="bg-slate-900 border border-emerald-500 text-white px-2 py-1 rounded text-sm font-mono outline-none w-full max-w-sm"
                      />
                      <button
                        onClick={handleSaveBuildingName}
                        className="p-1.5 bg-emerald-600 hover:bg-emerald-500 text-slate-950 rounded"
                        title="Save name"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setIsEditingBuildingName(false)}
                        className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded"
                        title="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="w-3.5 h-3.5 rounded-full" style={{ backgroundColor: selectedBuilding.color }} />
                      <h3 className="text-lg font-bold font-mono text-white">{selectedBuilding.name}</h3>
                      <button
                        onClick={() => {
                          setTempBuildingName(selectedBuilding.name);
                          setIsEditingBuildingName(true);
                        }}
                        className="p-1 text-slate-500 hover:text-slate-300 hover:bg-slate-800 rounded transition-colors"
                        title="Rename building"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  <p className="text-xs text-slate-400 mt-1">{selectedBuilding.description}</p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateBuilding('maxHealth', 500)}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 text-xs font-mono flex items-center gap-1 transition-all"
                    title="Reset this building to 500 HP default"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Default 500 HP</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Max Health (HP) */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <span className="text-slate-300 flex items-center gap-1.5">
                      <Heart className="w-3.5 h-3.5 text-emerald-400" />
                      Building Health (HP)
                    <StatHelp k="building.maxHealth" /></span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-emerald-400 font-bold">{selectedBuilding.maxHealth}</span>
                      <span className="text-emerald-400 font-bold text-xs">HP</span>
                    </div>
                  </div>
                  <SliderInput unit="HP" typedMin={1}
                    min="10"
                    max="1000"
                    step="10"
                    value={selectedBuilding.maxHealth}
                    onChange={(e) => updateBuilding('maxHealth', Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                  <div className="flex justify-between text-[10px] text-slate-500 font-mono mt-1">
                    <span>Default: 100 HP</span>
                    <span>Slider: 10 - 1,000 HP</span>
                  </div>
                </div>

                {/* Power Bonus (kW) */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <span className="text-slate-300">Power Capacity Bonus (+kW)<StatHelp k="building.powerBonus" /></span>
                    <span className="text-yellow-400 font-bold">+{selectedBuilding.powerBonus} kW</span>
                  </div>
                  <SliderInput unit="kW"
                    min="0"
                    max="600"
                    step="25"
                    value={selectedBuilding.powerBonus}
                    onChange={(e) => updateBuilding('powerBonus', Number(e.target.value))}
                    className="w-full accent-yellow-400"
                  />
                </div>

                {/* Power Draw (kW) */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <span className="text-slate-300">Power Draw (-kW)<StatHelp k="building.powerDraw" /></span>
                    <span className="text-amber-400 font-bold">-{selectedBuilding.powerDraw} kW</span>
                  </div>
                  <SliderInput unit="kW" typedMin={0}
                    min="0"
                    max="200"
                    step="10"
                    value={selectedBuilding.powerDraw}
                    onChange={(e) => updateBuilding('powerDraw', Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </div>

                {/* Required Crew */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <span className="text-slate-300">Required Crew to Operate<StatHelp k="building.requiredCrew" /></span>
                    <span className="text-cyan-400 font-bold">{selectedBuilding.requiredCrew ?? 1} crew</span>
                  </div>
                  <SliderInput integer
                    min="0"
                    max="6"
                    step="1"
                    value={selectedBuilding.requiredCrew ?? 1}
                    onChange={(e) => updateBuilding('requiredCrew', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Max Crew Capacity */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2 items-center">
                    <span className="text-slate-300">Max Station Crew Capacity<StatHelp k="building.maxCrew" /></span>
                    <span className="text-cyan-400 font-bold">{selectedBuilding.maxCrew ?? 6} crew</span>
                  </div>
                  <SliderInput integer
                    min="1"
                    max="25"
                    step="1"
                    value={selectedBuilding.maxCrew ?? 6}
                    onChange={(e) => updateBuilding('maxCrew', Number(e.target.value))}
                    className="w-full accent-cyan-400"
                  />
                </div>

                {/* Color Swatch */}
                <div>
                  <div className="flex justify-between text-xs font-mono mb-2">
                    <span className="text-slate-300">Color Tag</span>
                    <span className="text-slate-400 font-mono text-[10px]">{selectedBuilding.color}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={selectedBuilding.color}
                      onChange={(e) => updateBuilding('color', e.target.value)}
                      className="w-9 h-9 rounded bg-slate-900 border border-slate-700 cursor-pointer p-0.5"
                    />
                    <input
                      type="text"
                      value={selectedBuilding.description}
                      onChange={(e) => updateBuilding('description', e.target.value)}
                      placeholder="Short description..."
                      className="flex-1 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-300 outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="lg:col-span-2 p-8 text-center text-slate-500 font-mono">
              No building selected. Click + NEW to create one.
            </div>
          )}
        </div>
      )}

      {/* RELATIONS: Hate Matrix + global combat rules */}
      {tab === 'relations' && (
        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 flex flex-col gap-5 shadow-xl">
          <div>
            <div className="text-sm font-mono font-bold text-slate-200">HATE MATRIX — who attacks whom on sight</div>
            <div className="text-[11px] text-slate-500 font-mono mt-1">
              Rows attack columns. The Behemoth row is the turret and crew targeting filter; creatures and fleets act on it
              only while their aggression is in Pursue. A species box covers all its factions; expand a species (▸) to
              override single factions (amber = override, faded = inherited; Alt+click clears an override). Saved with the presets (git).
            </div>
          </div>
          {(() => {
            type HEnt = { key: string; id: string; ids: string[]; name: string; kind: 'behemoth' | 'creature' | 'species' | 'faction'; speciesId?: string };
            const ents: HEnt[] = [
              { key: BEHEMOTH_ID, id: BEHEMOTH_ID, ids: [BEHEMOTH_ID], name: 'Behemoth', kind: 'behemoth' },
              ...creatures.map((c) => ({ key: c.id, id: c.id, ids: [c.id], name: c.name, kind: 'creature' as const })),
            ];
            for (const sp of fleetSpecies) {
              ents.push({ key: sp.id, id: sp.id, ids: [sp.id], name: `${sp.name} (fleet)`, kind: 'species', speciesId: sp.id });
              if (expandedHateSpecies[sp.id]) {
                for (const f of fleetFactions.filter((x) => x.speciesId === sp.id)) {
                  ents.push({ key: f.id, id: f.id, ids: [f.id, sp.id], name: f.name, kind: 'faction', speciesId: sp.id });
                }
              }
            }
            const toggleCell = (a: HEnt, t: HEnt, eff: boolean, clear: boolean) => {
              if (!setHateMatrix) return;
              setHateMatrix((prev) => {
                const row = { ...(prev?.[a.id] || {}) };
                if (clear) delete row[t.id]; else row[t.id] = !eff;
                return { ...prev, [a.id]: row };
              });
            };
            return (
              <div className="overflow-auto">
                <table className="text-[11px] font-mono border-collapse">
                  <thead>
                    <tr>
                      <th className="p-1.5 text-left text-slate-500">attacker ↓ / target →</th>
                      {ents.map((t) => (
                        <th key={t.key} className={`p-1 font-semibold whitespace-nowrap align-bottom ${t.kind === 'faction' ? 'text-slate-400 font-normal' : 'text-slate-300'}`}>
                          <div className="[writing-mode:vertical-rl] rotate-180 max-h-36 overflow-hidden text-ellipsis">{t.name}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {ents.map((a) => (
                      <tr key={a.key} className={`border-t ${a.kind === 'faction' ? 'border-slate-900' : 'border-slate-800/70'}`}>
                        <td className={`p-1.5 whitespace-nowrap ${a.kind === 'faction' ? 'pl-5 text-slate-400' : 'text-slate-200 font-semibold'}`}>
                          {a.kind === 'species' && (
                            <button
                              type="button"
                              onClick={() => setExpandedHateSpecies((prev) => ({ ...prev, [a.id]: !prev[a.id] }))}
                              className="mr-1 text-slate-400 hover:text-slate-100"
                              title="Show / hide this species' factions"
                            >
                              {expandedHateSpecies[a.id] ? '▾' : '▸'}
                            </button>
                          )}
                          {a.name}
                        </td>
                        {ents.map((t) => {
                          const disabled = a.id === BEHEMOTH_ID && t.id === BEHEMOTH_ID;
                          const eff = !disabled && hatesIds(hateMatrix, a.ids, t.ids);
                          const explicit = explicitHate(hateMatrix, a.id, t.id);
                          const factionCell = a.kind === 'faction' || t.kind === 'faction';
                          const inherited = factionCell && explicit === undefined;
                          return (
                            <td key={t.key} className="p-1 text-center">
                              {disabled ? (
                                <span className="text-slate-700">—</span>
                              ) : (
                                <input
                                  type="checkbox"
                                  checked={eff}
                                  disabled={!setHateMatrix}
                                  onChange={(e) => toggleCell(a, t, eff, !!(e.nativeEvent as MouseEvent).altKey && factionCell)}
                                  className={`accent-rose-500 cursor-pointer ${inherited ? 'opacity-40' : ''} ${factionCell && explicit !== undefined ? 'outline outline-1 outline-amber-400 rounded-sm' : ''}`}
                                  title={`${a.name} ${eff ? 'attacks' : 'ignores'} ${t.name}${inherited ? ' (inherited from species)' : factionCell ? ' (faction override — Alt+click to clear)' : ''}`}
                                />
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}

          <div className="border-t border-slate-800 pt-4">
            <div className="flex justify-between text-xs font-mono mb-2">
              <span className="text-slate-300">Underwater Damage Reduction (all entities)<StatHelp k="combat.underwaterDamageReduction" /></span>
              <span className="text-sky-300 font-bold">{Math.round((combatConfig?.underwaterDamageReduction ?? 0.5) * 100)}%</span>
            </div>
            <SliderInput percent
              min="0"
              max="1"
              step="0.05"
              value={combatConfig?.underwaterDamageReduction ?? 0.5}
              disabled={!setCombatConfig}
              onChange={(e) => setCombatConfig && setCombatConfig((prev) => ({ ...prev, underwaterDamageReduction: Number(e.target.value) }))}
              className="w-full accent-sky-400"
            />
            <div className="text-[10px] text-slate-500 font-mono mt-1">
              Submerged targets can be shot; every hit on them is reduced by this share. 100% = immune while submerged.
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <div className="flex justify-between items-center text-xs font-mono mb-2">
              <span className="text-slate-300">Behemoth Hull Integrity<StatHelp k="combat.hullHp" /></span>
              <span className="text-rose-300 font-bold">{(combatConfig?.hullHp ?? 10000).toLocaleString()}</span>
            </div>
            <SliderInput unit="HP" typedMin={100}
              min="1000"
              max="30000"
              step="500"
              value={combatConfig?.hullHp ?? 10000}
              disabled={!setCombatConfig}
              onChange={(e) => setCombatConfig && setCombatConfig((prev) => ({ ...prev, hullHp: Number(e.target.value) }))}
              className="w-full accent-rose-400"
            />
            <div className="text-[10px] text-slate-500 font-mono mt-1">
              Max hull HP of the Behemoth. Creature hull damage (rams, spikes, scrapes, drains) comes off this pool.
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4">
            <div className="flex justify-between text-xs font-mono mb-2">
              <span className="text-slate-300">Overdrive Power Draw (at 15 kts)<StatHelp k="combat.overdrivePowerDraw" /></span>
              <span className="text-violet-300 font-bold">{combatConfig?.overdrivePowerDraw ?? 1000} kW</span>
            </div>
            <SliderInput unit="kW"
              min="0"
              max="2000"
              step="25"
              value={combatConfig?.overdrivePowerDraw ?? 1000}
              disabled={!setCombatConfig}
              onChange={(e) => setCombatConfig && setCombatConfig((prev) => ({ ...prev, overdrivePowerDraw: Number(e.target.value) }))}
              className="w-full accent-violet-400"
            />
            <div className="text-[10px] text-slate-500 font-mono mt-1">
              Above 10 kts the engine draws extra power, rising linearly to this value at 15 kts. It takes power first:
              production (job) buildings power down to feed it, and if the grid still runs short the accumulator drains;
              a tripped grid stops the weapons and drops the ship back to 10 kts.
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 space-y-3">
            <div className="text-xs font-mono text-slate-300 font-bold">Hull safety (area weapons)</div>
            <label className="flex items-center gap-2 text-xs font-mono text-slate-300">
              <input type="checkbox" checked={combatConfig?.aoeHullSafety ?? true} disabled={!setCombatConfig}
                onChange={(e) => setCombatConfig && setCombatConfig((prev) => ({ ...prev, aoeHullSafety: e.target.checked }))}
                className="accent-orange-400" />
              <span>Area weapons hold fire when their blast would reach our own hull</span>
            <StatHelp k="combat.aoeHullSafety" /></label>
            <div className="text-[10px] text-slate-500 font-mono">
              A Grenade Launcher (any weapon with an area of effect) won't fire at a target whose aim point is closer to the
              hull than its blast radius. Targets hugging the ship (e.g. Aetherfin draining under the keel) have to be dealt
              with by direct-fire weapons.
            </div>
          </div>
        </div>
      )}

      {tab === 'fleets' && (
        <FleetEditor species={fleetSpecies} setSpecies={setFleetSpecies} factions={fleetFactions} setFactions={setFleetFactions} weapons={weapons} creatures={creatures} selection={fleetSel} onSelectionChange={setFleetSel} />
      )}

      {/* CREW & DECK DEFENSE TUNER */}
      {tab === 'crew' && (
        <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-5 flex flex-col gap-6 shadow-xl">
          {/* Header */}
          <div className="border-b border-slate-800 pb-4">
            <h3 className="text-lg font-bold font-mono text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-cyan-400" />
              <span>Deck Crew Simulation & Combat Parameters</span>
            </h3>
            <p className="text-xs font-mono text-slate-400 mt-1">
              Adjust boids flocking population on deck, creature predation lethality (instant kills), and crew Personal Defense Weapon (PDW) combat stats.
            </p>
          </div>

          {/* Dec 2026: the on-deck share settings are no longer used (crew wander when calm; run / hide / fight in combat). */}
          <div className="text-[11px] text-slate-500 font-mono">
            Crew behaviour: calm → everyone wanders the deck; combat (a creature hunting the ship) → housed crew shelter in their housing
            (safe while it stands), unhoused crew run around the deck, crew engaged in Crew Management spend a Personal Defence Kit charge and fight.
          </div>

          {/* Section 2: Creature Deck Attack & Lethality */}
          <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl p-4 flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm font-mono font-bold text-rose-300">
              <Skull className="w-4 h-4 text-rose-400" />
              <span>2. CREATURE PREDATION & DECK LETHALITY (VEILFANGS & FLYING ASSAULTS)</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Insta-kill Chance */}
              <div className="p-3 bg-rose-950/20 border border-rose-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-rose-200 font-semibold flex items-center gap-1">
                    <Skull className="w-3.5 h-3.5 text-rose-400" />
                    Chance to Insta-Kill Crewmember
                  <StatHelp k="crew.instaKillChance" /></span>
                  <span className="text-rose-400 font-bold">{(crewConfig.instaKillChance * 100).toFixed(0)}%</span>
                </div>
                <SliderInput percent
                  min="0"
                  max="1"
                  step="0.05"
                  value={crewConfig.instaKillChance}
                  onChange={(e) => updateCrewConfig('instaKillChance', Number(e.target.value))}
                  className="w-full accent-rose-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  Probability that a direct strike on an exposed crewmember kills them instantly.
                </div>
              </div>

              {/* Damage Frequency */}
              <div className="p-3 bg-rose-950/20 border border-rose-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-rose-200 font-semibold">Damage Frequency<StatHelp k="crew.damageFrequency" /></span>
                  <span className="text-rose-400 font-bold">{crewConfig.damageFrequency.toFixed(1)} attacks/s</span>
                </div>
                <SliderInput unit="/s" typedMin={0.01}
                  min="0.2"
                  max="4.0"
                  step="0.1"
                  value={crewConfig.damageFrequency}
                  onChange={(e) => updateCrewConfig('damageFrequency', Number(e.target.value))}
                  className="w-full accent-rose-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  How frequently deck-attacking creatures can land strikes on crew.
                </div>
              </div>

              {/* Damage Amount */}
              <div className="p-3 bg-rose-950/20 border border-rose-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-rose-200 font-semibold">Damage Amount (per strike)<StatHelp k="crew.damageAmount" /></span>
                  <span className="text-rose-400 font-bold">{crewConfig.damageAmount} DMG</span>
                </div>
                <SliderInput typedMin={0}
                  min="5"
                  max="100"
                  step="5"
                  value={crewConfig.damageAmount}
                  onChange={(e) => updateCrewConfig('damageAmount', Number(e.target.value))}
                  className="w-full accent-rose-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  Damage inflicted per strike. Crew HP is 100 HP by default.
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Crew Personal Defense Weapons (PDW) */}
          <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl p-4 flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm font-mono font-bold text-amber-300">
              <Swords className="w-4 h-4 text-amber-400" />
              <span>3. CREW PERSONAL DEFENSE WEAPONS (PDW - ARMED CREW)</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {/* PDW Damage */}
              <div className="p-3 bg-amber-950/20 border border-amber-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-amber-200 font-semibold">PDW Damage (per shot)<StatHelp k="crew.pdwDamage" /></span>
                  <span className="text-amber-400 font-bold">{crewConfig.pdwDamage} DMG</span>
                </div>
                <SliderInput typedMin={0}
                  min="1"
                  max="15"
                  step="1"
                  value={crewConfig.pdwDamage}
                  onChange={(e) => updateCrewConfig('pdwDamage', Number(e.target.value))}
                  className="w-full accent-amber-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  Damage per shot of an armed crew member's rifle (Physical: Armor Class applies, minimum 1).
                </div>
              </div>

              {/* PDW Range */}
              <div className="p-3 bg-amber-950/20 border border-amber-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-amber-200 font-semibold">PDW Range<StatHelp k="crew.pdwRange" /></span>
                  <span className="text-amber-400 font-bold">{Math.round(crewConfig.pdwRange)} m</span>
                </div>
                <SliderInput unit="m" uuScale={100} typedMin={1}
                  min="60"
                  max="310"
                  step="5"
                  value={crewConfig.pdwRange}
                  onChange={(e) => updateCrewConfig('pdwRange', Number(e.target.value))}
                  className="w-full accent-amber-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  Short defensive firing distance across deck corridors.
                </div>
              </div>

              {/* PDW Fire Rate */}
              <div className="p-3 bg-amber-950/20 border border-amber-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-amber-200 font-semibold">PDW Fire Rate<StatHelp k="crew.pdwFireRate" /></span>
                  <span className="text-amber-400 font-bold">{crewConfig.pdwFireRate.toFixed(1)} shots/s</span>
                </div>
                <SliderInput unit="/s" typedMin={0.01}
                  min="0.5"
                  max="5.0"
                  step="0.25"
                  value={crewConfig.pdwFireRate}
                  onChange={(e) => updateCrewConfig('pdwFireRate', Number(e.target.value))}
                  className="w-full accent-amber-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  Shots per second per armed crew member (engaged with a Personal Defence Kit charge).
                </div>
              </div>
            </div>
          </div>

          {/* 3b. PDW vs flying creatures: armed crew alone, measured headless (Crew PDW runner) */}
          {setCrewConfig && (
            <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl p-4 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-sm font-mono font-bold text-amber-300">
                <Swords className="w-4 h-4 text-amber-400" />
                <span>3b. PDW VS FLYING CREATURES (ARMED CREW ALONE)</span>
              </div>
              <CrewPdwPanel
                weapons={weapons}
                creatures={creatures}
                buildings={buildings}
                crewConfig={crewConfig}
                setCrewConfig={setCrewConfig}
                deckLayout={deckLayout ?? null}
                hateMatrix={hateMatrix}
                combatConfig={combatConfig}
                getBehaviorTrees={getBehaviorTrees}
                embedded
              />
            </div>
          )}

          {/* 3c. Specializations and weapon crew (Dec 30 2026) */}
          <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl p-4 flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm font-mono font-bold text-cyan-300">
              <span>3c. WEAPON CREW & SPECIALIZATIONS</span>
            </div>
            <div className="text-[11px] text-slate-500 font-mono">
              Every weapon needs one crew member to fire (assign them in Crew Management → Workplace). New weapons take a free crew member automatically, Defence specialists first.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="p-3 bg-cyan-950/20 border border-cyan-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-cyan-200 font-semibold">Specialization Chance<StatHelp k="crew.specializationChance" /></span>
                  <span className="text-cyan-400 font-bold">{Math.round((crewConfig.specializationChance ?? CREW_SPECIALIZATION_CHANCE) * 1000) / 10}%</span>
                </div>
                <SliderInput unit="%" typedMin={0} typedMax={100}
                  min="0" max="100" step="1"
                  value={Math.round((crewConfig.specializationChance ?? CREW_SPECIALIZATION_CHANCE) * 1000) / 10}
                  onChange={(e) => updateCrewConfig('specializationChance', Number(e.target.value) / 100)}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  Split evenly over four specializations: {Math.round((crewConfig.specializationChance ?? CREW_SPECIALIZATION_CHANCE) * 2500) / 100}% Defence, about {expectedDefenceCrew(50, crewConfig.specializationChance)} on a 50-crew ship (the Average TTK run).
                </div>
              </div>
              <div className="p-3 bg-cyan-950/20 border border-cyan-800/40 rounded-lg">
                <div className="flex justify-between text-xs font-mono mb-2">
                  <span className="text-cyan-200 font-semibold">Defence Damage Bonus<StatHelp k="crew.defenceDamageBonus" /></span>
                  <span className="text-cyan-400 font-bold">+{Math.round((crewConfig.defenceDamageBonus ?? DEFENCE_DAMAGE_BONUS) * 1000) / 10}%</span>
                </div>
                <SliderInput unit="%" typedMin={0}
                  min="0" max="100" step="5"
                  value={Math.round((crewConfig.defenceDamageBonus ?? DEFENCE_DAMAGE_BONUS) * 1000) / 10}
                  onChange={(e) => updateCrewConfig('defenceDamageBonus', Number(e.target.value) / 100)}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
                <div className="text-[10px] text-slate-500 font-mono mt-1">
                  On the weapon a Defence specialist crews and on their PDW, before armor.
                </div>
              </div>
            </div>
          </div>

          {/* 4. Dangerous events (storm) */}
          <div className="bg-slate-900/40 border border-slate-800/80 rounded-xl p-4 flex flex-col gap-3">
            <div className="flex items-center gap-2 text-sm font-mono font-bold text-violet-300">
              <span>4. DANGEROUS EVENTS (STORM)</span>
            </div>
            <label className="flex items-center gap-2 text-xs font-mono text-slate-300">
              <input type="checkbox" className="accent-violet-400" checked={!!crewConfig.dangerousEventOverridesCombat}
                onChange={(e) => updateCrewConfig('dangerousEventOverridesCombat', e.target.checked)} />
              <span>Dangerous event overrides combat</span>
              <StatHelp k="crew.dangerousEventOverridesCombat" />
            </label>
            <div className="text-[10px] text-slate-500 font-mono">
              During a storm, crew with housing shelter there. On: armed crew shelter too (they keep their kit charge and come back out if the storm ends mid-fight). Off: armed crew keep fighting; only unarmed crew shelter. Crew without housing run around the deck either way.
            </div>
          </div>
        </div>
      )}
        </div>

        {/* Right Column: Live TTK Matrix Side Panel */}
        <div className="lg:col-span-5 min-w-0 lg:h-full lg:min-h-0 lg:overflow-y-auto lg:pr-1 scrollbar-thin scrollbar-thumb-slate-700">
          <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3 shadow-2xl backdrop-blur overflow-x-auto">
            <TTKMatrix
              weapons={weapons}
              creatures={creatures}
              combatConfig={combatConfig}
              hateMatrix={hateMatrix}
              getBehaviorTrees={getBehaviorTrees}
              deckPresets={deckPresets}
              isCompact={true}
              onSelectWeapon={(w) => {
                setTab('weapons');
                setSelectedWeaponId(w.id);
              }}
              onSelectCreature={(c) => {
                setTab('creatures');
                setSelectedCreatureId(c.id);
              }}
            />
          </div>
          {deckPresets.length > 0 && (
            <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/90 p-3 shadow-2xl backdrop-blur">
              <HeadlessRunsPanel
                weapons={weapons}
                creatures={creatures}
                deckPresets={deckPresets}
                hateMatrix={hateMatrix}
                combatConfig={combatConfig}
                getBehaviorTrees={getBehaviorTrees}
                compact
              />
            </div>
          )}
          {fleetSpecies.length > 0 && (
            <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/90 p-3 shadow-2xl backdrop-blur overflow-x-auto">
              <FleetTTKPanel
                species={fleetSpecies}
                factions={fleetFactions}
                weapons={weapons}
                combatConfig={combatConfig}
                selection={fleetSel}
                onSelectionChange={(sel) => { setFleetSel(sel); }}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
