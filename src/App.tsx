import React, { useState, useEffect, useRef } from 'react';
import { SimulationEngine } from './engine/simulation';
import { DEFAULT_WEAPONS, DEFAULT_CREATURES, DEFAULT_BUILDINGS, DEFAULT_CREW_CONFIG, DEFAULT_HATE_MATRIX, DEFAULT_COMBAT_CONFIG, DEFAULT_FLEET_SPECIES, DEFAULT_FLEET_FACTIONS, DEFAULT_DECK_PRESETS } from './data/presets';
import { DECK_PRESET_SEED } from './data/deckPresetsSeed';
import { FLEET_SEED_SPECIES, FLEET_SEED_FACTIONS } from './data/fleetSeed';
import { DEFAULT_BEHAVIOR_TEMPLATES } from './data/behaviorTemplates';
import { WeaponDef, CreatureDef, BuildingDef, WeaponSlot, CreatureRuntimeInstance, CrewSimulationConfig, CrewStance, HateMatrix, CombatConfig, FleetSpeciesDef, FleetFactionDef, DeckLoadoutPreset } from './types/combat';
import { CreatureBehaviorTree } from './types/behavior';
import { Navbar } from './components/Navbar';
import { TacticalCanvas } from './components/TacticalCanvas';
import { BehemothHUD } from './components/BehemothHUD';
import { TTKMatrix } from './components/TTKMatrix';
import { BalancingPanel } from './components/BalancingPanel';
import { HeadlessRunsPanel } from './components/HeadlessRunsPanel';
import { BehaviorEditor } from './components/behavior/BehaviorEditor';
import { CrewManagementModal } from './components/CrewManagementModal';
import { DeckBuilderModal } from './components/DeckBuilderModal';
import type { DeckLayoutEntry } from './engine/deckGrid';
import type { CrewSpecies } from './data/crewTraits';
import { migratePresetSnapshot, migrateWeaponToV2, UNITS_VERSION, TREE_UNITS_VERSION } from './data/migrations';
import { DEFAULT_COMBAT_CONFIG as DEFAULT_COMBAT_CONFIG_RELATIONS } from './engine/relations';

const WEAPONS_STORAGE_KEY = 'behemoth_sim_custom_weapons_v7';
const CREATURES_STORAGE_KEY = 'behemoth_sim_custom_creatures_v7';
const BUILDINGS_STORAGE_KEY = 'behemoth_sim_custom_buildings_v7';
const BEHAVIOR_STORAGE_KEY = 'behemoth_sim_custom_behavior_trees_v10'; // keep in sync with BehaviorEditor
const CREW_CONFIG_STORAGE_KEY = 'behemoth_sim_custom_crew_v7';
const PRESET_VERSION_KEY = 'behemoth_sim_preset_version';
const CURRENT_PRESET_VERSION = '2026-11-17-v5-ue-weapons';

// Fingerprint of the presets bundled into this build (presets.ts). On the deployed site there is no dev server to
// load saved_presets.json from, so values cached in the browser would otherwise win over a newer build.
const PRESET_FINGERPRINT_KEY = 'behemoth_sim_bundle_fingerprint';
function presetFingerprint(): string {
  const text = JSON.stringify([DEFAULT_WEAPONS, DEFAULT_CREATURES, DEFAULT_BUILDINGS, DEFAULT_CREW_CONFIG]);
  let h = 2166136261; // FNV-1a
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

// Check version / bundled presets and clear stale browser cache so the build's (git) values apply cleanly
try {
  const storedVersion = localStorage.getItem(PRESET_VERSION_KEY);
  const fingerprint = presetFingerprint();
  if (storedVersion !== CURRENT_PRESET_VERSION || localStorage.getItem(PRESET_FINGERPRINT_KEY) !== fingerprint) {
    localStorage.setItem(PRESET_FINGERPRINT_KEY, fingerprint);
    localStorage.removeItem(WEAPONS_STORAGE_KEY);
    localStorage.removeItem(CREATURES_STORAGE_KEY);
    localStorage.removeItem(BUILDINGS_STORAGE_KEY);
    localStorage.removeItem(CREW_CONFIG_STORAGE_KEY);
    localStorage.setItem(PRESET_VERSION_KEY, CURRENT_PRESET_VERSION);
  }
} catch (e) {
  console.warn('Storage check failed:', e);
}

/** Legacy 'production' building category was renamed to 'job' (abstracts all on-deck work slots). */
function migrateBuildingCategories(list: BuildingDef[]): BuildingDef[] {
  return list.map((b) => ((b.category as string) === 'production' ? { ...b, category: 'job' } : b));
}

export function App() {
  // Workstation survives page reloads in this browser tab (sessionStorage)
  const [currentMode, setModeState] = useState<'tactical' | 'behavior' | 'ttk' | 'balancing'>(() => {
    try {
      const m = sessionStorage.getItem('combatsim_mode');
      return m === 'behavior' || m === 'ttk' || m === 'balancing' ? m : 'tactical';
    } catch { return 'tactical'; }
  });
  const setMode = (m: 'tactical' | 'behavior' | 'ttk' | 'balancing') => {
    setModeState(m);
    try { sessionStorage.setItem('combatsim_mode', m); } catch {}
  };
  const [isRunning, setIsRunning] = useState<boolean>(true);
  const [simSpeed, setSimSpeed] = useState<number>(1.0);
  const [savedNotification, setSavedNotification] = useState<string | null>(null);
  const [crewMgmtOpen, setCrewMgmtOpen] = useState(false);
  const [deckBuilderOpen, setDeckBuilderOpen] = useState(false);
  // Deck build grid layout (saved_presets.json → deckLayout); null = the default deck
  const [deckLayout, setDeckLayout] = useState<DeckLayoutEntry[] | null>(null);

  // Editable presets state with LocalStorage recovery
  const [weapons, setWeapons] = useState<WeaponDef[]>(() => {
    try {
      const saved = localStorage.getItem(WEAPONS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Migrate older weapon schemas to the UE cone model and back-fill new fields from the matching preset
          return parsed.map((raw: any) => {
            const w = migrateWeaponToV2(raw) as WeaponDef;
            const base = DEFAULT_WEAPONS.find((d) => d.id === w.id);
            return base ? { ...base, ...w, turnSpeed: w.turnSpeed ?? base.turnSpeed } : w;
          });
        }
      }
    } catch (e) {
      console.warn('Failed to load saved weapons from localStorage:', e);
    }
    return DEFAULT_WEAPONS;
  });

  const [creatures, setCreatures] = useState<CreatureDef[]>(() => {
    try {
      const saved = localStorage.getItem(CREATURES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Preserve saved modifications on base creatures while keeping cloned and custom threats
          const loaded = parsed.map((c: CreatureDef) => {
            const base = DEFAULT_CREATURES.find((d) => d.id === c.id);
            return base
              ? {
                  ...base,
                  ...c,
                  movementSpeed: (c.movementSpeed && [540, 120, 200, 140].includes(c.movementSpeed)) ? base.movementSpeed : (c.movementSpeed ?? base.movementSpeed),
                  turningRate: (c.turningRate && [85, 35, 110, 70].includes(c.turningRate)) ? base.turningRate : (c.turningRate ?? base.turningRate),
                  acceleration: (c.acceleration && [110, 45, 90, 75].includes(c.acceleration)) ? base.acceleration : (c.acceleration ?? base.acceleration),
                  deceleration: (c.deceleration && [95, 35, 75, 60].includes(c.deceleration)) ? base.deceleration : (c.deceleration ?? base.deceleration),
                  emoji: c.emoji ?? base.emoji,
                  crowdDispersion: c.crowdDispersion ?? base.crowdDispersion ?? 32,
                  isFlying: c.isFlying ?? base.isFlying ?? false,
                  locomotionType: c.locomotionType ?? base.locomotionType ?? 'non-flying',
                }
              : c;
          });
          // Ensure all default creatures are present if newly introduced
          for (const def of DEFAULT_CREATURES) {
            if (!loaded.some((item) => item.id === def.id)) {
              loaded.push(def);
            }
          }
          return loaded;
        }
      }
    } catch (e) {
      console.warn('Failed to load saved creatures from localStorage:', e);
    }
    return DEFAULT_CREATURES;
  });

  const [buildings, setBuildings] = useState<BuildingDef[]>(() => {
    try {
      const saved = localStorage.getItem(BUILDINGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          // Merge with DEFAULT_BUILDINGS so all job, energy, housing, and service types exist
          const merged = DEFAULT_BUILDINGS.map((base) => {
            const userB = parsed.find((b: BuildingDef) => b.id === base.id);
            return userB ? { ...base, ...userB, maxHealth: userB.maxHealth ?? base.maxHealth } : base;
          });
          // Keep custom buildings created by the designer
          const custom = parsed.filter((b: BuildingDef) => !DEFAULT_BUILDINGS.some((d) => d.id === b.id));
          return migrateBuildingCategories([...merged, ...custom]);
        }
      }
    } catch (e) {
      console.warn('Failed to load saved buildings from localStorage:', e);
    }
    return DEFAULT_BUILDINGS;
  });

  // Selected entities for inspect
  const [selectedSlotId, setSelectedSlotId] = useState<string | undefined>(undefined);
  const [selectedCreatureId, setSelectedCreatureId] = useState<string | undefined>(undefined);

  // Engine ref
  const engineRef = useRef<SimulationEngine>(new SimulationEngine(weapons, creatures));
  const [, setTickCounter] = useState(0);

  // Auto-save creature parameters, weapons, and buildings to localStorage whenever modified
  useEffect(() => {
    try {
      localStorage.setItem(CREATURES_STORAGE_KEY, JSON.stringify(creatures));
    } catch (e) {
      console.warn('Failed to auto-save creatures to localStorage:', e);
    }
  }, [creatures]);

  useEffect(() => {
    try {
      localStorage.setItem(WEAPONS_STORAGE_KEY, JSON.stringify(weapons));
    } catch (e) {
      console.warn('Failed to auto-save weapons to localStorage:', e);
    }
  }, [weapons]);

  useEffect(() => {
    try {
      localStorage.setItem(BUILDINGS_STORAGE_KEY, JSON.stringify(buildings));
    } catch (e) {
      console.warn('Failed to auto-save buildings to localStorage:', e);
    }
  }, [buildings]);

  const [crewConfig, setCrewConfig] = useState<CrewSimulationConfig>(() => {
    try {
      const saved = localStorage.getItem(CREW_CONFIG_STORAGE_KEY);
      if (saved) {
        return { ...DEFAULT_CREW_CONFIG, ...JSON.parse(saved) };
      }
    } catch (e) {
      console.warn('Failed to load saved crew config from localStorage:', e);
    }
    return DEFAULT_CREW_CONFIG;
  });

  useEffect(() => {
    try {
      localStorage.setItem(CREW_CONFIG_STORAGE_KEY, JSON.stringify(crewConfig));
    } catch (e) {
      console.warn('Failed to auto-save crew config to localStorage:', e);
    }
    engineRef.current.updateCrewConfig(crewConfig);
  }, [crewConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(CREATURES_STORAGE_KEY, JSON.stringify(creatures));
    } catch (e) {
      console.warn('Failed to auto-save creatures to localStorage:', e);
    }
    engineRef.current.updateCreatureDefs(creatures);
  }, [creatures]);

  // Relations (Hate Matrix) + global combat rules — persisted in saved_presets.json (git), not localStorage
  const [hateMatrix, setHateMatrix] = useState<HateMatrix>(DEFAULT_HATE_MATRIX);
  const [combatConfig, setCombatConfig] = useState<CombatConfig>({ ...DEFAULT_COMBAT_CONFIG_RELATIONS, ...DEFAULT_COMBAT_CONFIG });
  useEffect(() => {
    engineRef.current.setHateMatrix(hateMatrix);
  }, [hateMatrix]);
  useEffect(() => {
    engineRef.current.setCombatConfig(combatConfig);
  }, [combatConfig]);

  // Fleets (species + factions) — persisted in saved_presets.json (git)
  const [fleetSpecies, setFleetSpecies] = useState<FleetSpeciesDef[]>(
    DEFAULT_FLEET_SPECIES && DEFAULT_FLEET_SPECIES.length > 0 ? DEFAULT_FLEET_SPECIES : FLEET_SEED_SPECIES
  );
  const [fleetFactions, setFleetFactions] = useState<FleetFactionDef[]>(
    DEFAULT_FLEET_FACTIONS && DEFAULT_FLEET_FACTIONS.length > 0 ? DEFAULT_FLEET_FACTIONS : FLEET_SEED_FACTIONS
  );
  useEffect(() => {
    engineRef.current.setFleetDefinitions(fleetSpecies, fleetFactions);
  }, [fleetSpecies, fleetFactions]);

  // Deck loadout presets (weapon arrangement + code name) — persisted in saved_presets.json (git)
  const [deckPresets, setDeckPresets] = useState<DeckLoadoutPreset[]>(
    DEFAULT_DECK_PRESETS && DEFAULT_DECK_PRESETS.length > 0 ? DEFAULT_DECK_PRESETS : DECK_PRESET_SEED
  );
  const handleLoadDeckPreset = (id: string) => {
    const pr = deckPresets.find((p) => p.id === id);
    if (!pr) return;
    engineRef.current.applyDeckLoadout(pr.slots, weapons);
    engineRef.current.addLog(`[LOADOUT] ${pr.codeName} installed`, 'info');
    setTickCounter((prev) => prev + 1);
  };
  const handleSaveDeckPreset = (codeName: string, note?: string, overwriteId?: string) => {
    const slots = engineRef.current.currentDeckLoadout();
    const name = codeName.trim().toUpperCase() || 'UNNAMED';
    if (overwriteId) {
      setDeckPresets((prev) => prev.map((p) => (p.id === overwriteId ? { ...p, codeName: name, note: note ?? p.note, slots } : p)));
      return overwriteId;
    }
    const id = `deck_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`;
    setDeckPresets((prev) => [...prev, { id, codeName: name, note, slots }]);
    return id;
  };
  const handleDeleteDeckPreset = (id: string) => setDeckPresets((prev) => prev.filter((p) => p.id !== id));

  // Clone Creature & Duplicate Behavior Tree
  const handleCloneCreature = (sourceId: string) => {
    const source = creatures.find((c) => c.id === sourceId);
    if (!source) return;

    const cloneId = `${source.id}_clone_${Date.now()}`;
    const clonedDef: CreatureDef = {
      ...JSON.parse(JSON.stringify(source)),
      id: cloneId,
      name: `${source.name} (Clone)`,
    };

    // Deep clone behavior tree if present
    try {
      const savedTrees = localStorage.getItem(BEHAVIOR_STORAGE_KEY);
      let treeMap: Record<string, CreatureBehaviorTree> = { ...DEFAULT_BEHAVIOR_TEMPLATES };
      if (savedTrees) {
        const parsed = JSON.parse(savedTrees);
        if (parsed && typeof parsed === 'object') {
          treeMap = { ...treeMap, ...parsed };
        }
      }
      const sourceTree = treeMap[source.id] || DEFAULT_BEHAVIOR_TEMPLATES[source.id];
      if (sourceTree) {
        const clonedTree: CreatureBehaviorTree = {
          ...JSON.parse(JSON.stringify(sourceTree)),
          id: `tree_${cloneId}`,
          creatureDefId: cloneId,
          name: `${clonedDef.name} AI Tree`,
        };
        treeMap[cloneId] = clonedTree;
        localStorage.setItem(BEHAVIOR_STORAGE_KEY, JSON.stringify(treeMap));
        localStorage.setItem('behemoth_sim_custom_behavior_trees_units', TREE_UNITS_VERSION);
        engineRef.current.behaviorTrees.set(cloneId, clonedTree);
      }
    } catch (e) {
      console.warn('Failed to clone behavior tree for creature:', e);
    }

    setCreatures((prev) => [...prev, clonedDef]);
    setSelectedCreatureId(cloneId);
    setTickCounter((prev) => prev + 1);
    setSavedNotification(`Cloned ${source.name}! Swarm behavior & tree duplicated.`);
    setTimeout(() => setSavedNotification(null), 3000);
  };

  const isLoadedFromDiskRef = useRef(false);

  // Check if a saved_presets.json exists on the local server file system and load it on mount
  useEffect(() => {
    fetch('/api/load-presets')
      .then((res) => (res.ok ? res.json() : null))
      .then((raw) => {
        const data = raw && typeof raw === 'object' ? migratePresetSnapshot(raw) : raw;
        if (data && typeof data === 'object') {
          if (Array.isArray(data.weapons) && data.weapons.length > 0) setWeapons(data.weapons);
          if (Array.isArray(data.creatures) && data.creatures.length > 0) setCreatures(data.creatures);
          if (Array.isArray(data.buildings) && data.buildings.length > 0) setBuildings(migrateBuildingCategories(data.buildings));
          if (data.crewConfig) setCrewConfig(data.crewConfig);
          if (data.hateMatrix && typeof data.hateMatrix === 'object') setHateMatrix(data.hateMatrix);
          if (data.combatConfig && typeof data.combatConfig === 'object') setCombatConfig({ ...DEFAULT_COMBAT_CONFIG_RELATIONS, ...data.combatConfig });
          if (Array.isArray(data.fleetSpecies) && data.fleetSpecies.length > 0) setFleetSpecies(data.fleetSpecies);
          if (Array.isArray(data.fleetFactions) && data.fleetFactions.length > 0) setFleetFactions(data.fleetFactions);
          if (Array.isArray(data.deckPresets) && data.deckPresets.length > 0) setDeckPresets(data.deckPresets);
          if (Array.isArray(data.deckLayout) && data.deckLayout.length > 0) {
            if (Array.isArray(data.buildings) && data.buildings.length > 0) engineRef.current.setBuildingCatalog(migrateBuildingCategories(data.buildings));
            engineRef.current.applyDeckLayout(data.deckLayout);
            setDeckLayout(data.deckLayout);
          }
          if (data.behaviorTrees && typeof data.behaviorTrees === 'object') {
            for (const [id, tree] of Object.entries(data.behaviorTrees)) {
              engineRef.current.behaviorTrees.set(id, tree as any);
            }
          }
          console.log('[CombatSim] Loaded saved project presets from src/data/saved_presets.json');
        }
        isLoadedFromDiskRef.current = true;
      })
      .catch(() => {
        isLoadedFromDiskRef.current = true;
      });
  }, []);

  const buildConfigSnapshot = () => ({
    version: '1.0',
    units: UNITS_VERSION,
    timestamp: new Date().toISOString(),
    weapons,
    creatures,
    buildings,
    crewConfig,
    hateMatrix,
    combatConfig,
    fleetSpecies,
    fleetFactions,
    deckPresets,
    ...(deckLayout ? { deckLayout } : {}),
    behaviorTrees: Object.fromEntries(engineRef.current.behaviorTrees.entries()),
  });

  // Save directly to project files (src/data/saved_presets.json & src/data/presets.ts)
  const handleSaveToProjectFile = async (isSilent: boolean = false) => {
    const snapshot = buildConfigSnapshot();
    try {
      const res = await fetch('/api/save-presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot, null, 2),
      });
      if (res.ok) {
        if (!isSilent) {
          setSavedNotification('Saved directly to project files (presets.ts & saved_presets.json) — ready for git commit!');
          setTimeout(() => setSavedNotification(null), 3500);
        }
      } else {
        throw new Error('Save endpoint responded with ' + res.status);
      }
    } catch (e) {
      if (!isSilent) {
        console.warn('Direct file save failed, triggering download:', e);
        handleExportConfigFile();
      }
    }
  };

  // Keyboard shortcut: Cmd+S / Ctrl+S to save to project files
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveToProjectFile(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [weapons, creatures, buildings, crewConfig, hateMatrix, combatConfig, fleetSpecies, fleetFactions, deckPresets, deckLayout]);

  // Debounced auto-save to project files whenever parameters change
  useEffect(() => {
    if (!isLoadedFromDiskRef.current) return;
    const timer = setTimeout(() => {
      handleSaveToProjectFile(true);
    }, 2000);
    return () => clearTimeout(timer);
  }, [weapons, creatures, buildings, crewConfig, hateMatrix, combatConfig, fleetSpecies, fleetFactions, deckPresets, deckLayout]);

  // Export full configuration snapshot to a downloadable JSON file
  const handleExportConfigFile = () => {
    const snapshot = buildConfigSnapshot();
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStr = new Date().toISOString().slice(0, 10);
    a.download = `combatsim-presets-${dateStr}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setSavedNotification('Exported combatsim-presets.json file!');
    setTimeout(() => setSavedNotification(null), 3500);
  };

  // Import configuration snapshot from a user-uploaded JSON file
  const handleImportConfigFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const text = e.target?.result as string;
        const data = migratePresetSnapshot(JSON.parse(text)); // older files are in px; convert to metric
        if (data && typeof data === 'object') {
          if (Array.isArray(data.weapons) && data.weapons.length > 0) {
            setWeapons(data.weapons);
            engineRef.current.weaponDefs = new Map(data.weapons.map((w: any) => [w.id, w]));
            localStorage.setItem(WEAPONS_STORAGE_KEY, JSON.stringify(data.weapons));
          }
          if (Array.isArray(data.creatures) && data.creatures.length > 0) {
            setCreatures(data.creatures);
            engineRef.current.creatureDefs = new Map(data.creatures.map((c: any) => [c.id, c]));
            localStorage.setItem(CREATURES_STORAGE_KEY, JSON.stringify(data.creatures));
          }
          if (Array.isArray(data.buildings) && data.buildings.length > 0) {
            setBuildings(data.buildings);
            localStorage.setItem(BUILDINGS_STORAGE_KEY, JSON.stringify(data.buildings));
          }
          if (data.crewConfig) {
            setCrewConfig(data.crewConfig);
            localStorage.setItem(CREW_CONFIG_STORAGE_KEY, JSON.stringify(data.crewConfig));
          }
          if (data.hateMatrix && typeof data.hateMatrix === 'object') setHateMatrix(data.hateMatrix);
          if (data.combatConfig && typeof data.combatConfig === 'object') setCombatConfig({ ...DEFAULT_COMBAT_CONFIG_RELATIONS, ...data.combatConfig });
          if (Array.isArray(data.fleetSpecies) && data.fleetSpecies.length > 0) setFleetSpecies(data.fleetSpecies);
          if (Array.isArray(data.fleetFactions) && data.fleetFactions.length > 0) setFleetFactions(data.fleetFactions);
          if (Array.isArray(data.deckPresets) && data.deckPresets.length > 0) setDeckPresets(data.deckPresets);
          if (Array.isArray(data.deckLayout) && data.deckLayout.length > 0) {
            engineRef.current.applyDeckLayout(data.deckLayout);
            setDeckLayout(data.deckLayout);
          }
          if (data.behaviorTrees && typeof data.behaviorTrees === 'object') {
            for (const [id, tree] of Object.entries(data.behaviorTrees)) {
              engineRef.current.behaviorTrees.set(id, tree as any);
            }
          }

          // Reset engine and respawn active creature so the live canvas & TTK matrix immediately use new values
          const activeId = selectedCreatureId || (data.creatures && data.creatures[0]?.id) || 'dreadlot';
          engineRef.current.reset();
          engineRef.current.spawnCreature(activeId, true);
          setTickCounter((prev) => prev + 1);

          // Also persist directly to server files (presets.ts & saved_presets.json)
          fetch('/api/save-presets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data, null, 2),
          }).catch(() => {});

          setSavedNotification(`Imported ${file.name} & updated project files!`);
          setTimeout(() => setSavedNotification(null), 3500);
        } else {
          alert('Invalid file format: JSON root must be an object.');
        }
      } catch (err: any) {
        console.error('Failed to import config file:', err);
        alert('Failed to parse JSON configuration file: ' + err.message);
      }
    };
    reader.readAsText(file);
  };

  // Save presets to browser LocalStorage (Manual trigger button)
  const handleSavePresetsToStorage = () => {
    try {
      localStorage.setItem(WEAPONS_STORAGE_KEY, JSON.stringify(weapons));
      localStorage.setItem(CREATURES_STORAGE_KEY, JSON.stringify(creatures));
      localStorage.setItem(BUILDINGS_STORAGE_KEY, JSON.stringify(buildings));
      localStorage.setItem(CREW_CONFIG_STORAGE_KEY, JSON.stringify(crewConfig));
      setSavedNotification('Presets saved to browser!');
      setTimeout(() => setSavedNotification(null), 3000);
    } catch (e) {
      console.error('Failed to save presets:', e);
      alert('Failed to save presets to local storage.');
    }
  };

  // Sync weapons, creatures & buildings when edited in Balancing Panel
  useEffect(() => {
    const engine = engineRef.current;
    engine.weaponDefs = new Map(weapons.map((w) => [w.id, w]));
    engine.creatureDefs = new Map(creatures.map((c) => [c.id, c]));

    // Update active slot weapon definitions
    for (const slot of engine.behemoth.slots) {
      if (slot.weapon) {
        const updatedW = engine.weaponDefs.get(slot.weapon.id);
        if (updatedW) {
          slot.weapon = { ...updatedW };
        } else if (weapons.length > 0) {
          // Weapon was deleted: fallback to first available weapon
          slot.weapon = { ...weapons[0] };
          slot.currentAmmo = weapons[0].ammoCapacity;
        } else {
          slot.weapon = null;
        }
      }
    }

    // Update active building slots if definition changed (and let the deck builder place the current definitions)
    engine.setBuildingCatalog(buildings);
    for (const slot of engine.behemoth.buildingSlots) {
      if (slot.building) {
        const updatedB = buildings.find((b) => b.id === slot.building!.id);
        if (updatedB) {
          slot.building = { ...updatedB };
          slot.maxHealth = updatedB.maxHealth;
          slot.health = Math.min(slot.health, slot.maxHealth);
        }
      }
    }
  }, [weapons, creatures, buildings]);

  // Initial spawn on load
  useEffect(() => {
    engineRef.current.spawnCreature('dreadlot', true);
  }, []);

  // Main simulation tick loop
  useEffect(() => {
    let lastTime = performance.now();
    let frameId: number;

    const loop = (currentTime: number) => {
      const deltaSec = Math.min(0.1, (currentTime - lastTime) / 1000);
      lastTime = currentTime;

      if (isRunning) {
        const effectiveDt = deltaSec * simSpeed;
        engineRef.current.tick(effectiveDt);
        // Force React component re-render for UI telemetry
        setTickCounter((prev) => prev + 1);
      }

      frameId = requestAnimationFrame(loop);
    };

    frameId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frameId);
  }, [isRunning, simSpeed]);

  const handleReset = () => {
    engineRef.current.reset();
    engineRef.current.spawnCreature('dreadlot', true);
    setTickCounter((prev) => prev + 1);
  };

  const handleToggleStorm = () => {
    engineRef.current.setStorm(engineRef.current.behemoth.dangerousEvent !== 'storm');
    setTickCounter((prev) => prev + 1);
  };

  const handleSpawnCreature = (creatureId: string, addAlongside: boolean = false, swarmTierId?: string) => {
    engineRef.current.spawnCreature(creatureId, !addAlongside, undefined, swarmTierId);
    setTickCounter((prev) => prev + 1);
  };

  const handleSpawnFleet = (speciesId: string, factionId?: string, addAlongside: boolean = false) => {
    engineRef.current.spawnFleet(speciesId, factionId, addAlongside);
    setTickCounter((prev) => prev + 1);
  };

  const handleSetFleetAggression = (fleetId: string, value: number) => {
    engineRef.current.setFleetAggression(fleetId, value);
    setTickCounter((prev) => prev + 1);
  };

  const handleSetCreatureAggression = (creatureInstanceId: string, value: number) => {
    engineRef.current.setCreatureAggression(creatureInstanceId, value);
    setTickCounter((prev) => prev + 1);
  };

  const handleResetDefaults = () => {
    localStorage.removeItem(WEAPONS_STORAGE_KEY);
    localStorage.removeItem(CREATURES_STORAGE_KEY);
    localStorage.removeItem(BUILDINGS_STORAGE_KEY);
    localStorage.removeItem(CREW_CONFIG_STORAGE_KEY);
    setWeapons(DEFAULT_WEAPONS);
    setCreatures(DEFAULT_CREATURES);
    setBuildings(DEFAULT_BUILDINGS);
    setCrewConfig(DEFAULT_CREW_CONFIG);
    engineRef.current.setAllBuildingSlotsMaxHealth(100);
    handleReset();
    setSavedNotification('Reset to defaults');
    setTimeout(() => setSavedNotification(null), 2500);
  };

  const handleToggleCreatureFlying = (creatureId: string) => {
    setCreatures((prev) =>
      prev.map((c) => {
        if (c.id === creatureId) {
          const nextIsFlying = !c.isFlying;
          engineRef.current.setCreatureFlying(creatureId, nextIsFlying);
          return {
            ...c,
            isFlying: nextIsFlying,
            locomotionType: nextIsFlying ? 'flying' : 'non-flying',
          };
        }
        return c;
      })
    );
    setTickCounter((prev) => prev + 1);
  };

  const handleUpdateBuildingSlotHealth = (slotId: string, health: number) => {
    engineRef.current.setBuildingSlotMaxHealth(slotId, health);
    setTickCounter((prev) => prev + 1);
  };

  const handleSetAllBuildingsHealth = (maxHp: number = 100) => {
    setBuildings((prev) => prev.map((b) => ({ ...b, maxHealth: maxHp })));
    engineRef.current.setAllBuildingSlotsMaxHealth(maxHp);
    setTickCounter((prev) => prev + 1);
  };

  const handleUpdateSlotRotationCap = (slotId: string, cap: number) => {
    engineRef.current.setSlotRotationCap(slotId, cap);
    setTickCounter((prev) => prev + 1);
  };

  const handleUpdateAllRotationCaps = (cap: number) => {
    engineRef.current.setAllSlotsRotationCap(cap);
    setTickCounter((prev) => prev + 1);
  };

  const handleAssignWeaponToSlot = (slotId: string, weaponId: string | null) => {
    const slot = engineRef.current.behemoth.slots.find((s) => s.id === slotId);
    if (!slot) return;

    if (weaponId === null) {
      slot.weapon = null;
      slot.currentAmmo = 0;
      slot.isFiring = false;
      slot.isReloading = false;
      slot.currentFireDuration = 0;
    } else {
      const selectedW = weapons.find((w) => w.id === weaponId);
      if (selectedW) {
        slot.weapon = { ...selectedW };
        slot.currentAmmo = selectedW.ammoCapacity;
        slot.isReloading = false;
        slot.reloadProgress = 0;
        slot.cooldownRemaining = 0;
        slot.isFiring = false;
        slot.currentFireDuration = 0;
      }
    }
    setTickCounter((prev) => prev + 1);
  };

  const handleClearAllSlots = () => {
    for (const slot of engineRef.current.behemoth.slots) {
      slot.weapon = null;
      slot.currentAmmo = 0;
      slot.isFiring = false;
      slot.isReloading = false;
      slot.currentFireDuration = 0;
    }
    setTickCounter((prev) => prev + 1);
  };

  const handleAutoFillSlots = (weaponId: string) => {
    const selectedW = weapons.find((w) => w.id === weaponId);
    if (!selectedW) return;

    for (const slot of engineRef.current.behemoth.slots) {
      slot.weapon = { ...selectedW };
      slot.currentAmmo = selectedW.ammoCapacity;
      slot.isReloading = false;
      slot.reloadProgress = 0;
      slot.cooldownRemaining = 0;
      slot.isFiring = false;
      slot.currentFireDuration = 0;
    }
    setTickCounter((prev) => prev + 1);
  };

  /** HUD: swap a placed building's type (null removes it); keeps its grid spot when the new shape fits. */
  const handleAssignBuildingToSlot = (slotId: string, buildingId: string | null) => {
    engineRef.current.setBuildingType(slotId, buildingId);
    handleDeckLayoutChanged();
  };

  /** The deck builder / HUD changed the deck: save the layout with the presets. */
  const handleDeckLayoutChanged = () => {
    setDeckLayout(engineRef.current.getDeckLayout());
    setTickCounter((prev) => prev + 1);
  };

  const handleSetCrew = (crew: number) => {
    engineRef.current.behemoth.maxCrew = crew;
    engineRef.current.behemoth.crew = crew;
    engineRef.current.enforceCrewCap();
    setTickCounter((prev) => prev + 1);
  };

  const handleSetCrewMemberHp = (hp: number) => {
    engineRef.current.behemoth.crewMemberHp = Math.max(1, hp);
    setTickCounter((prev) => prev + 1);
  };

  const handleAssignCrewToBuilding = (slotId: string, delta: number) => {
    engineRef.current.assignCrewToBuilding(slotId, delta);
    setTickCounter((prev) => prev + 1);
  };

  /** Crew Management: new species weights apply to the current crew and are saved with the crew config. */
  const handleSetSpeciesMix = (mix: Partial<Record<CrewSpecies, number>>) => {
    engineRef.current.setCrewSpeciesMix(mix);
    setCrewConfig((prev) => ({ ...prev, speciesMix: mix }));
    setTickCounter((prev) => prev + 1);
  };

  const handleLoadCharges = (slotId?: string) => {
    engineRef.current.loadCharges(slotId);
    setTickCounter((prev) => prev + 1);
  };

  const creatureOptions = creatures.map((c) => ({ id: c.id, name: c.name }));

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#050b14] text-slate-100">
      {/* Top Navigation & Controls */}
      <Navbar
        currentMode={currentMode}
        setMode={setMode}
        isRunning={isRunning}
        setIsRunning={setIsRunning}
        simSpeed={simSpeed}
        setSimSpeed={setSimSpeed}
        onReset={handleReset}
        stormActive={engineRef.current.behemoth.dangerousEvent === 'storm'}
        onToggleStorm={handleToggleStorm}
        onSaveToProjectFile={handleSaveToProjectFile}
        onExportConfigFile={handleExportConfigFile}
        onImportConfigFile={handleImportConfigFile}
        savedNotification={savedNotification}
      />

      {/* Main View Area */}
      <main className="flex-1 min-h-0 relative">
        {currentMode === 'tactical' && (
          <TacticalCanvas
            engine={engineRef.current}
            selectedCreatureId={selectedCreatureId}
            onSelectCreature={(c) => setSelectedCreatureId(c.id)}
            onSelectSlot={(s) => setSelectedSlotId(s.id)}
            onSelectSlotId={(id) => setSelectedSlotId(id)}
            selectedSlotId={selectedSlotId}
            creatures={creatures}
            weapons={weapons}
            buildings={buildings}
            onSpawnCreature={handleSpawnCreature}
            onSetCreatureAggression={handleSetCreatureAggression}
            fleetSpecies={fleetSpecies}
            fleetFactions={fleetFactions}
            onSpawnFleet={handleSpawnFleet}
            onSetFleetAggression={handleSetFleetAggression}
            onToggleCreatureFlying={handleToggleCreatureFlying}
            onOpenCrewManagement={() => setCrewMgmtOpen(true)}
          />
        )}

        {currentMode === 'behavior' && (
          <BehaviorEditor
            engine={engineRef.current}
            creatures={creatures}
            weapons={weapons}
            onSpawnCreature={handleSpawnCreature}
            onCloneCreature={handleCloneCreature}
          />
        )}

        {currentMode === 'ttk' && (
          <TTKMatrix
            weapons={weapons}
            creatures={creatures}
            combatConfig={combatConfig}
            hateMatrix={hateMatrix}
            getBehaviorTrees={() => Object.fromEntries(engineRef.current.behaviorTrees.entries())}
            deckPresets={deckPresets}
            buildings={buildings}
            crewConfig={crewConfig}
            deckLayout={deckLayout}
            footer={
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
                <HeadlessRunsPanel
                  weapons={weapons}
                  creatures={creatures}
                  deckPresets={deckPresets}
                  hateMatrix={hateMatrix}
                  combatConfig={combatConfig}
                  getBehaviorTrees={() => Object.fromEntries(engineRef.current.behaviorTrees.entries())}
                />
              </div>
            }
            onSelectWeapon={(w) => {
              setMode('balancing');
            }}
            onSelectCreature={(c) => {
              setMode('balancing');
            }}
          />
        )}

        {currentMode === 'balancing' && (
          <BalancingPanel
            weapons={weapons}
            setWeapons={setWeapons}
            creatures={creatures}
            setCreatures={setCreatures}
            buildings={buildings}
            setBuildings={setBuildings}
            crewConfig={crewConfig}
            setCrewConfig={setCrewConfig}
            deckLayout={deckLayout}
            onResetDefaults={handleResetDefaults}
            onSavePresetsToStorage={handleSavePresetsToStorage}
            onSaveToProjectFile={handleSaveToProjectFile}
            onExportConfigFile={handleExportConfigFile}
            onImportConfigFile={handleImportConfigFile}
            savedNotification={savedNotification}
            onSetAllBuildingsHealth={handleSetAllBuildingsHealth}
            onCloneCreature={handleCloneCreature}
            hateMatrix={hateMatrix}
            setHateMatrix={setHateMatrix}
            combatConfig={combatConfig}
            setCombatConfig={setCombatConfig}
            fleetSpecies={fleetSpecies}
            setFleetSpecies={setFleetSpecies}
            fleetFactions={fleetFactions}
            setFleetFactions={setFleetFactions}
            deckPresets={deckPresets}
            getBehaviorTrees={() => Object.fromEntries(engineRef.current.behaviorTrees.entries())}
          />
        )}

      </main>

      {/* Behemoth Deck & Inclinometer HUD (Radar tab only) */}
      {currentMode === 'tactical' && (
        <BehemothHUD
          behemoth={engineRef.current.behemoth}
          weapons={weapons}
          selectedSlotId={selectedSlotId}
          onSelectSlot={(slot) => setSelectedSlotId(slot.id)}
          onAssignWeaponToSlot={handleAssignWeaponToSlot}
          onClearAllSlots={handleClearAllSlots}
          onAutoFillSlots={handleAutoFillSlots}
          buildings={buildings}
          onAssignBuildingToSlot={handleAssignBuildingToSlot}
          onSetCrew={handleSetCrew}
          onSetCrewMemberHp={handleSetCrewMemberHp}
          onAssignCrewToBuilding={handleAssignCrewToBuilding}
          onLoadCharges={handleLoadCharges}
          onUpdateBuildingSlotHealth={handleUpdateBuildingSlotHealth}
          onSetAllBuildingsHealth={handleSetAllBuildingsHealth}
          onUpdateSlotRotationCap={handleUpdateSlotRotationCap}
          onUpdateAllRotationCaps={handleUpdateAllRotationCaps}
          deckPresets={deckPresets}
          onLoadDeckPreset={handleLoadDeckPreset}
          onSaveDeckPreset={handleSaveDeckPreset}
          onDeleteDeckPreset={handleDeleteDeckPreset}
          onResetBehemoth={() => engineRef.current.resetBehemoth()}
          onOpenCrewManagement={() => setCrewMgmtOpen(true)}
          onOpenDeckBuilder={() => setDeckBuilderOpen(true)}
        />
      )}

      {/* Crew Management (Behemoth Management → Crew): opened from the crew panel or the deck HUD */}
      {crewMgmtOpen && currentMode === 'tactical' && (
        <CrewManagementModal
          engine={engineRef.current}
          onClose={() => setCrewMgmtOpen(false)}
          speciesMix={crewConfig.speciesMix}
          onSetSpeciesMix={handleSetSpeciesMix}
          onOpenDeckBuilder={() => setDeckBuilderOpen(true)}
          onDeckChanged={handleDeckLayoutChanged}
        />
      )}

      {/* Deck builder: place / move / rotate / remove buildings on the flight deck grid */}
      {deckBuilderOpen && currentMode === 'tactical' && (
        <DeckBuilderModal
          engine={engineRef.current}
          buildings={buildings}
          onClose={() => setDeckBuilderOpen(false)}
          onChanged={handleDeckLayoutChanged}
          onResetDefault={() => { engineRef.current.applyDeckLayout(null); setDeckLayout(null); setTickCounter((p) => p + 1); }}
        />
      )}
    </div>
  );
}
