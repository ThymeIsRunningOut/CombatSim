import React, { useRef, useEffect, useState } from 'react';
import { traverseArcDeg, weaponDistancePx, shootingAreaPx, isSprayWeapon } from '../engine/weapons';
import { SimulationEngine } from '../engine/simulation';
import { CreatureRuntimeInstance, WeaponSlot, CreatureDef, WeaponDef, BuildingDef, CrewStance, FleetSpeciesDef, FleetFactionDef } from '../types/combat';
import { Target, Radio, Crosshair, RotateCcw, Timer, Gauge, Users, Shield, Swords, Heart, Box, Grid, Compass, Navigation, ChevronDown, ChevronUp } from 'lucide-react';
import { calculateAnalyticalTTK } from '../engine/analytics';
import { Tactical3DView } from './three/Tactical3DView';
import { GamePortrait, creaturePortrait, creaturePortraitFraming } from './ui/Game';
import { getBuildingSlotPosition } from '../engine/crew';
import { deckGridGeometry, DECK_HOLE } from '../engine/deckGrid';
import { WEAPON_BAYS, weaponCellRect, placedCells } from '../engine/weaponGrid';
import { slotAsPlaced } from '../engine/simulation';
import { worldToDeckLocal, deckLocalToWorld, ARRIVAL_THRESHOLD_RADIUS, weaponSlotLocalPose, getWeaponSlotWorldPosition } from '../engine/navigation';
import {
  CANVAS_TILE_SIZE_PX, KM_PER_TILE,
  metersToPx,
  pxToMeters,
  pxToUnrealUnits,
  METERS_PER_TILE,
  METERS_PER_KNOT,
  BEHEMOTH_LENGTH_METERS,
  BEHEMOTH_BEAM_METERS,
  BASE_NAUTICAL_SPEED_MPS,
  BASE_NAUTICAL_SPEED_UUPS,
  BASE_NAUTICAL_SPEED_KMH,
  normalizeSpeedToKnots,
  knotsSpeedToUnrealUnitsPerSec,
} from '../engine/measurements';

interface TacticalCanvasProps {
  engine: SimulationEngine;
  onSelectCreature?: (creature: CreatureRuntimeInstance) => void;
  selectedCreatureId?: string;
  onSelectSlot?: (slot: WeaponSlot) => void;
  onSelectSlotId?: (slotId: string) => void;
  selectedSlotId?: string | null;
  creatures?: CreatureDef[];
  weapons?: WeaponDef[];
  buildings?: BuildingDef[];
  onSpawnCreature?: (creatureId: string, addAlongside?: boolean, swarmTierId?: string) => void;
  onSetCreatureAggression?: (creatureInstanceId: string, value: number) => void;
  onToggleCreatureFlying?: (creatureId: string) => void;
  onOpenCrewManagement?: () => void;
  fleetSpecies?: FleetSpeciesDef[];
  fleetFactions?: FleetFactionDef[];
  onSpawnFleet?: (speciesId: string, factionId?: string, addAlongside?: boolean) => void;
  onSetFleetAggression?: (fleetId: string, value: number) => void;
}

export const TacticalCanvas: React.FC<TacticalCanvasProps> = ({
  engine,
  onSelectCreature,
  selectedCreatureId,
  onSelectSlot,
  onSelectSlotId,
  selectedSlotId,
  creatures,
  weapons,
  buildings,
  onSpawnCreature,
  onSetCreatureAggression,
  onToggleCreatureFlying,
  fleetSpecies,
  fleetFactions,
  onSpawnFleet,
  onSetFleetAggression,
  onOpenCrewManagement,
}) => {
  const [fleetFactionChoice, setFleetFactionChoice] = useState<Record<string, string>>({});
  const [, setDespawnTick] = useState(0); // re-render after Despawn All while paused
  // Fold the enemy spawner bars (spawned enemies stay in the battle); remembered per browser
  const [enemyBarsFolded, setEnemyBarsFolded] = useState<boolean>(() => {
    try { return localStorage.getItem('combatsim_enemy_bars_folded') === '1'; } catch { return false; }
  });
  const toggleEnemyBars = () => {
    setEnemyBarsFolded((v) => {
      try { localStorage.setItem('combatsim_enemy_bars_folded', v ? '0' : '1'); } catch { /* ignore */ }
      return !v;
    });
  };
  // 3D view (Option A: renderer over the same engine). Remembered per browser.
  const [view3D, setView3D] = useState<boolean>(() => {
    try { return localStorage.getItem('combatsim_view_3d') === '1'; } catch { return false; }
  });
  const [follow3D, setFollow3D] = useState<boolean>(true);
  // Procedural islands in the 3D view (visual only; src/engine/worldgen.ts). Remembered per browser.
  const [islandsOn, setIslandsOn] = useState<boolean>(() => {
    try { return localStorage.getItem('combatsim_islands') !== '0'; } catch { return true; }
  });
  const [islandMap, setIslandMap] = useState<number>(() => {
    try { const v = parseInt(localStorage.getItem('combatsim_island_map') ?? '5', 10); return Number.isFinite(v) && v >= 0 ? v : 5; } catch { return 5; }
  });
  const toggleIslands = () => setIslandsOn((v) => { try { localStorage.setItem('combatsim_islands', v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  const changeIslandMap = (v: number) => {
    const n = Math.max(0, Math.min(9999, Math.floor(v) || 0));
    setIslandMap(n);
    try { localStorage.setItem('combatsim_island_map', String(n)); } catch { /* ignore */ }
  };
  const view3DRef = useRef(view3D);
  view3DRef.current = view3D;
  const toggleView3D = (on: boolean) => {
    setView3D(on);
    try { localStorage.setItem('combatsim_view_3d', on ? '1' : '0'); } catch { /* ignore */ }
  };
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // In-Game Measurements & Tiles display state
  const [showWorldTiles, setShowWorldTiles] = useState(true);
  const [showSubGrid, setShowSubGrid] = useState(true);
  const [showRangeRings, setShowRangeRings] = useState(true);
  const [showUnrealUnits, setShowUnrealUnits] = useState(false);

  const showWorldTilesRef = useRef(showWorldTiles);
  showWorldTilesRef.current = showWorldTiles;
  const showSubGridRef = useRef(showSubGrid);
  showSubGridRef.current = showSubGrid;
  const showRangeRingsRef = useRef(showRangeRings);
  showRangeRingsRef.current = showRangeRings;
  const showUnrealUnitsRef = useRef(showUnrealUnits);
  showUnrealUnitsRef.current = showUnrealUnits;

  // Camera Pan & Tracking State
  const cameraRef = useRef<{ x: number; y: number }>({
    x: engine.vesselCenter.x,
    y: engine.vesselCenter.y,
  });
  // Radar zoom (1 = 0.52 px per m); < 1 zooms out. Remembered per browser.
  const ZOOM_MIN = 0.25, ZOOM_MAX = 1.5;
  const [zoom, setZoomState] = useState<number>(() => {
    try { const v = Number(localStorage.getItem('combatsim_radar_zoom')); return v > 0 ? v : 0.5; } catch { return 0.5; }
  });
  const zoomRef = useRef(zoom);
  /** Smoothed visual bank (roll, radians) per creature - Leviarch tilts into dodges and barrel rolls. */
  const rollRef = useRef<Map<string, number>>(new Map());
  zoomRef.current = zoom;
  const setZoom = (z: number) => {
    const v = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(z * 100) / 100));
    setZoomState(v);
    try { localStorage.setItem('combatsim_radar_zoom', String(v)); } catch { /* ignore */ }
  };
  const isDraggingCameraRef = useRef<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const cameraStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isSnapLerpingToShipRef = useRef<boolean>(false);

  // N-Key waypoint route creation & F-Key full stop
  const isHoldingNRef = useRef<boolean>(false);
  const isShiftPressedRef = useRef<boolean>(false);
  const hasOverriddenInThisHoldRef = useRef<boolean>(false);
  const [isHoldingNUI, setIsHoldingNUI] = useState<boolean>(false);
  const [isShiftActiveUI, setIsShiftActiveUI] = useState<boolean>(false);
  const [isCombatLogFolded, setIsCombatLogFolded] = useState<boolean>(false);
  // Fold the whole left Behemoth panel (crew, speed, benchmark) to its header; remembered per browser
  const [crewPanelFolded, setCrewPanelFolded] = useState<boolean>(() => {
    try { return localStorage.getItem('combatsim_crew_folded') === '1'; } catch { return false; }
  });
  const toggleCrewPanel = () => setCrewPanelFolded((v) => { try { localStorage.setItem('combatsim_crew_folded', v ? '0' : '1'); } catch { /* ignore */ } return !v; });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const tag = target?.tagName?.toLowerCase();
      // Only block hotkeys if typing in text input/textarea (NOT range sliders or buttons)
      const isTextInput =
        (tag === 'input' && !['range', 'checkbox', 'radio', 'button', 'color'].includes((target as HTMLInputElement).type)) ||
        tag === 'textarea' ||
        target?.isContentEditable;

      const isFKey = e.code === 'KeyF' || e.key === 'f' || e.key === 'F';
      const isRKey = e.code === 'KeyR' || e.key === 'r' || e.key === 'R';
      const isNKey = e.code === 'KeyN' || e.key === 'n' || e.key === 'N';
      const isWKey = e.code === 'KeyW' || e.key === 'w' || e.key === 'W'; // Graceful fallback
      const isShiftKey = e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight';

      // Full Stop (F key): Behemoth stops moving, all waypoints vanish
      if (isFKey && !isTextInput && !e.repeat) {
        engine.fullStop();
        return;
      }

      // Recenter camera on Behemoth (R key)
      if (isRKey && !isTextInput && !e.repeat) {
        isSnapLerpingToShipRef.current = true;
        engine.addLog('Camera recentered on Behemoth [R].', 'info');
        return;
      }

      if (isShiftKey) {
        isShiftPressedRef.current = true;
        setIsShiftActiveUI(true);
      }
      if ((isNKey || isWKey) && !isTextInput && !isHoldingNRef.current) {
        isHoldingNRef.current = true;
        isDraggingCameraRef.current = false;
        isShiftPressedRef.current = e.shiftKey;
        hasOverriddenInThisHoldRef.current = false;
        setIsHoldingNUI(true);
        setIsShiftActiveUI(e.shiftKey);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const isShiftKey = e.key === 'Shift' || e.code === 'ShiftLeft' || e.code === 'ShiftRight';
      const isNKey = e.code === 'KeyN' || e.key === 'n' || e.key === 'N';
      const isWKey = e.code === 'KeyW' || e.key === 'w' || e.key === 'W';

      if (isShiftKey) {
        isShiftPressedRef.current = false;
        setIsShiftActiveUI(false);
      }
      if (isNKey || isWKey) {
        isHoldingNRef.current = false;
        isDraggingCameraRef.current = false;
        hasOverriddenInThisHoldRef.current = false;
        setIsHoldingNUI(false);
      }
    };

    const handleGlobalMouseUp = (e: MouseEvent) => {
      if (e.button === 2 || (e.buttons & 2) === 0) {
        isDraggingCameraRef.current = false;
      }
    };

    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (isDraggingCameraRef.current && (e.buttons & 2) === 0) {
        isDraggingCameraRef.current = false;
      }
    };

    const handleWindowBlur = () => {
      isHoldingNRef.current = false;
      isShiftPressedRef.current = false;
      hasOverriddenInThisHoldRef.current = false;
      setIsHoldingNUI(false);
      setIsShiftActiveUI(false);
      isDraggingCameraRef.current = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('mouseup', handleGlobalMouseUp);
    window.addEventListener('mousemove', handleGlobalMouseMove);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('mouseup', handleGlobalMouseUp);
      window.removeEventListener('mousemove', handleGlobalMouseMove);
    };
  }, [engine]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;

    // Storm look (Dec 8 2026, visual only): grey tint over the water + sparse rain streaks in screen space, blended in /
    // out over STORM_FADE_S so it doesn't pop. Follows engine.behemoth.dangerousEvent === 'storm'.
    const STORM_FADE_S = 3;
    const RAIN_STREAKS = 140;
    const rainSeeds: Array<{ x: number; y: number; v: number }> = [];
    {
      let rs = 1717;
      const rnd = () => ((rs = (rs * 16807) % 2147483647) / 2147483647);
      for (let i = 0; i < RAIN_STREAKS; i++) rainSeeds.push({ x: rnd(), y: rnd(), v: 0.8 + rnd() * 0.4 });
    }
    let stormMix = 0;
    let lastStormT = performance.now() / 1000;

    const render = () => {
      if (view3DRef.current) { animationFrameId = requestAnimationFrame(render); return; } // 3D view is drawing
      const width = canvas.width;
      const height = canvas.height;
      const tNow = performance.now() / 1000;
      const stormDt = Math.min(0.1, Math.max(0, tNow - lastStormT));
      lastStormT = tNow;
      const stormTarget = engine.behemoth.dangerousEvent === 'storm' ? 1 : 0;
      stormMix += Math.sign(stormTarget - stormMix) * Math.min(Math.abs(stormTarget - stormMix), stormDt / STORM_FADE_S);

      // 1. Clear background & oceanic radar grid
      ctx.fillStyle = '#040914';
      ctx.fillRect(0, 0, width, height);
      if (stormMix > 0.01) {
        // Storm: grey tint over the water, under everything drawn on it
        ctx.fillStyle = `rgba(120, 136, 146, ${0.14 * stormMix})`;
        ctx.fillRect(0, 0, width, height);
      }

      // Camera Tracking & Snap-Lerp
      const bX = engine.vesselCenter.x;
      const bY = engine.vesselCenter.y;

      // Check if Behemoth just completed its route to the final waypoint
      if (engine.behemoth.justArrivedAtFinalWaypoint) {
        engine.behemoth.justArrivedAtFinalWaypoint = false;
        isSnapLerpingToShipRef.current = true;
      }

      if (!isDraggingCameraRef.current) {
        if (isSnapLerpingToShipRef.current) {
          // Snap-lerp camera smoothly to Behemoth position
          cameraRef.current.x += (bX - cameraRef.current.x) * 0.08;
          cameraRef.current.y += (bY - cameraRef.current.y) * 0.08;
          if (Math.hypot(bX - cameraRef.current.x, bY - cameraRef.current.y) < 1.0) {
            cameraRef.current.x = bX;
            cameraRef.current.y = bY;
            isSnapLerpingToShipRef.current = false;
          }
        }
      }

      ctx.save();
      const z = zoomRef.current;
      ctx.translate(width / 2, height / 2);
      ctx.scale(z, z);
      ctx.translate(-cameraRef.current.x, -cameraRef.current.y);
      const viewHalfW = width / 2 / z, viewHalfH = height / 2 / z;

      const centerX = engine.vesselCenter.x;
      const centerY = engine.vesselCenter.y;
      const KM_TILE = (METERS_PER_TILE / 1000).toFixed(1);
      const UU_TILE = (METERS_PER_TILE * 100).toLocaleString();
      const tileSize = CANVAS_TILE_SIZE_PX; // 1,300 px = 2.5 km = 250,000 Game Units

      // A. Render World Tiles Grid (1 World Tile = 2.5 km x 2.5 km = 250,000 UU per side)
      if (showWorldTilesRef.current) {
        ctx.save();
        const halfTile = tileSize / 2;
        const originX = 500 - halfTile;
        const originY = 310 - halfTile;

        // Render visible grid tiles based on camera view
        const minGx = Math.floor((cameraRef.current.x - viewHalfW - originX) / tileSize) - 1;
        const maxGx = Math.ceil((cameraRef.current.x + viewHalfW - originX) / tileSize) + 1;
        const minGy = Math.floor((cameraRef.current.y - viewHalfH - originY) / tileSize) - 1;
        const maxGy = Math.ceil((cameraRef.current.y + viewHalfH - originY) / tileSize) + 1;

        for (let gx = minGx; gx <= maxGx; gx++) {
          for (let gy = minGy; gy <= maxGy; gy++) {
            const tileLeft = originX + gx * tileSize;
            const tileTop = originY + gy * tileSize;
            const isCenterTile = gx === 0 && gy === 0;

            // Combat locus background subtle oceanic tint
            if (isCenterTile) {
              ctx.fillStyle = 'rgba(6, 182, 212, 0.035)';
              ctx.fillRect(tileLeft, tileTop, tileSize, tileSize);
            }

            // Sub-grid quadrants (tile / 3)
            if (showSubGridRef.current) {
              const subDivs = 3;
              const subStep = tileSize / subDivs;
              ctx.strokeStyle = isCenterTile ? 'rgba(6, 182, 212, 0.14)' : 'rgba(15, 23, 42, 0.55)';
              ctx.lineWidth = 0.8;
              ctx.setLineDash([2, 4]);

              for (let s = 1; s < subDivs; s++) {
                // Vertical sub-lines
                ctx.beginPath();
                ctx.moveTo(tileLeft + s * subStep, tileTop);
                ctx.lineTo(tileLeft + s * subStep, tileTop + tileSize);
                ctx.stroke();

                // Horizontal sub-lines
                ctx.beginPath();
                ctx.moveTo(tileLeft, tileTop + s * subStep);
                ctx.lineTo(tileLeft + tileSize, tileTop + s * subStep);
                ctx.stroke();
              }
              ctx.setLineDash([]);
            }

            // World Tile Outer Border (Dashed high-tech boundary)
            ctx.strokeStyle = isCenterTile ? 'rgba(6, 182, 212, 0.6)' : 'rgba(30, 58, 95, 0.45)';
            ctx.lineWidth = isCenterTile ? 1.5 : 1;
            ctx.setLineDash(isCenterTile ? [8, 6] : [4, 6]);
            ctx.strokeRect(tileLeft, tileTop, tileSize, tileSize);
            ctx.setLineDash([]);

            // High-tech corner L-brackets
            const bracketLen = 14;
            ctx.strokeStyle = isCenterTile ? '#38bdf8' : 'rgba(56, 189, 248, 0.35)';
            ctx.lineWidth = 1.8;

            // Top-left
            ctx.beginPath();
            ctx.moveTo(tileLeft, tileTop + bracketLen);
            ctx.lineTo(tileLeft, tileTop);
            ctx.lineTo(tileLeft + bracketLen, tileTop);
            ctx.stroke();

            // Top-right
            ctx.beginPath();
            ctx.moveTo(tileLeft + tileSize - bracketLen, tileTop);
            ctx.lineTo(tileLeft + tileSize, tileTop);
            ctx.lineTo(tileLeft + tileSize, tileTop + bracketLen);
            ctx.stroke();

            // Bottom-left
            ctx.beginPath();
            ctx.moveTo(tileLeft, tileTop + tileSize - bracketLen);
            ctx.lineTo(tileLeft, tileTop + tileSize);
            ctx.lineTo(tileLeft + bracketLen, tileTop + tileSize);
            ctx.stroke();

            // Bottom-right
            ctx.beginPath();
            ctx.moveTo(tileLeft + tileSize - bracketLen, tileTop + tileSize);
            ctx.lineTo(tileLeft + tileSize, tileTop + tileSize);
            ctx.lineTo(tileLeft + tileSize, tileTop + tileSize - bracketLen);
            ctx.stroke();

            // Tile Coordinate Header Badge
            ctx.font = 'bold 9px monospace';
            ctx.fillStyle = isCenterTile ? '#38bdf8' : 'rgba(148, 163, 184, 0.45)';
            const tileLabel = isCenterTile
              ? `TILE [0, 0] • COMBAT SECTOR • ${KM_TILE} km x ${KM_TILE} km (${UU_TILE} UU)`
              : `TILE [${gx > 0 ? '+' + gx : gx}, ${gy > 0 ? '+' + gy : gy}]`;
            ctx.fillText(tileLabel, tileLeft + 8, tileTop + 16);

            if (isCenterTile) {
              ctx.font = '8px monospace';
              ctx.fillStyle = 'rgba(56, 189, 248, 0.75)';
              if (showUnrealUnitsRef.current) {
                ctx.fillText(`UNREAL: ${UU_TILE} x ${UU_TILE} UU • BEHEMOTH: ${(BEHEMOTH_LENGTH_METERS*100).toLocaleString()} x ${(BEHEMOTH_BEAM_METERS*100).toLocaleString()} UU`, tileLeft + 8, tileTop + 27);
                ctx.fillText('BASE NAUTICAL SPEED: 825 UU/s (1 KNOT = 8.25 m/s)', tileLeft + 8, tileTop + tileSize - 10);
              } else {
                ctx.fillText(`BEHEMOTH: ${BEHEMOTH_LENGTH_METERS} x ${BEHEMOTH_BEAM_METERS} m • ${engine.vesselCenter.width.toFixed(0)} x ${engine.vesselCenter.height.toFixed(0)} px`, tileLeft + 8, tileTop + 27);
                ctx.fillText(`CANONICAL WORLD SCALE: 1 TILE = ${KM_TILE} km (${UU_TILE} UU)`, tileLeft + 8, tileTop + tileSize - 10);
              }
            }
          }
        }
        ctx.restore();
      }

      // B. Calibrated Range Rings (250m, 500m Behemoth length, 1.0km, 1.5km, 2.0km Leviarch Aggro)
      if (showRangeRingsRef.current) {
        ctx.save();
        const rings = [
          { m: 250, label: '250m (0.093kt)', uu: '25,000 UU', color: '#0f2744', dash: [2, 4] },
          { m: 500, label: '500m [BEHEMOTH HULL REF]', uu: '50,000 UU', color: 'rgba(245, 158, 11, 0.55)', dash: [6, 4] },
          { m: 1000, label: '1.0km (0.370kt)', uu: '100,000 UU', color: '#0e7490', dash: [] },
          { m: 1500, label: '1.5km (0.556kt)', uu: '150,000 UU', color: '#0f2744', dash: [4, 4] },
          { m: 2000, label: '2.0km [LEVIARCH AGGRO RADIUS]', uu: '200,000 UU', color: 'rgba(234, 179, 8, 0.5)', dash: [8, 4] },
        ];

        rings.forEach(({ m, label, uu, color, dash }) => {
          const r = metersToPx(m);
          ctx.beginPath();
          ctx.strokeStyle = color;
          ctx.lineWidth = m === 500 ? 1.5 : (m === 2000 ? 1.5 : 1);
          ctx.setLineDash(dash);
          ctx.arc(centerX, centerY, r, 0, Math.PI * 2);
          ctx.stroke();

          // Range Label
          ctx.font = '8px monospace';
          ctx.fillStyle = m === 500 ? '#f59e0b' : (m === 2000 ? '#eab308' : 'rgba(56, 189, 248, 0.65)');
          const text = showUnrealUnitsRef.current ? `${m}m (${uu})` : label;
          ctx.fillText(text, centerX + 6, centerY - r + 11);
        });
        ctx.setLineDash([]);
        ctx.restore();
      }

      // Crosshairs
      ctx.strokeStyle = '#133257';
      ctx.beginPath();
      ctx.moveTo(centerX - 600, centerY);
      ctx.lineTo(centerX + 600, centerY);
      ctx.moveTo(centerX, centerY - 450);
      ctx.lineTo(centerX, centerY + 450);
      ctx.stroke();

      // Rotating Sonar Sweep Line
      const sweepAngle = (engine.timeElapsed * 1.5) % (Math.PI * 2);
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.arc(centerX, centerY, 580, sweepAngle, sweepAngle + 0.25);
      ctx.closePath();
      const sweepGrad = ctx.createRadialGradient(centerX, centerY, 50, centerX, centerY, 580);
      sweepGrad.addColorStop(0, 'rgba(6, 182, 212, 0.08)');
      sweepGrad.addColorStop(1, 'rgba(6, 182, 212, 0.0)');
      ctx.fillStyle = sweepGrad;
      ctx.fill();

      // 2a. Fleet shots, beams and pulses
      if (engine.fleets) {
        for (const pl of engine.fleets.pulses) {
          const t = pl.age / pl.maxAge;
          ctx.strokeStyle = pl.color;
          ctx.globalAlpha = Math.max(0, 0.6 * (1 - t));
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pl.x, pl.y, pl.radius * (0.3 + 0.7 * t), 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        for (const bm of engine.fleets.beams) {
          ctx.strokeStyle = bm.color;
          ctx.lineWidth = bm.width;
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.moveTo(bm.x1, bm.y1);
          ctx.lineTo(bm.x2, bm.y2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        for (const sh of engine.fleets.shots) {
          ctx.fillStyle = '#fde68a';
          ctx.strokeStyle = sh.color;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(sh.x, sh.y, 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // 2b. Leviarch spike volley: bone spikes flying to each hit point, then a small splinter burst
      for (const v of engine.spikeVisuals) {
        const tt = v.age - v.delay;
        if (tt < 0) continue;
        const FLIGHT = 0.35;
        const ang = Math.atan2(v.y2 - v.y1, v.x2 - v.x1);
        if (tt < FLIGHT) {
          const u = tt / FLIGHT;
          const hx = v.x1 + (v.x2 - v.x1) * u, hy = v.y1 + (v.y2 - v.y1) * u;
          const L = 11;
          ctx.save();
          ctx.translate(hx, hy);
          ctx.rotate(ang);
          ctx.fillStyle = '#e7dcc4';
          ctx.strokeStyle = 'rgba(60, 40, 20, 0.8)';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(L * 0.5, 0);
          ctx.lineTo(-L * 0.5, -1.8);
          ctx.lineTo(-L * 0.35, 0);
          ctx.lineTo(-L * 0.5, 1.8);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          // faint motion streak
          ctx.strokeStyle = 'rgba(231, 220, 196, 0.25)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(hx - Math.cos(ang) * 22, hy - Math.sin(ang) * 22);
          ctx.lineTo(hx, hy);
          ctx.stroke();
        } else {
          const u = (tt - FLIGHT) / 0.3;
          ctx.strokeStyle = `rgba(231, 220, 196, ${Math.max(0, 0.9 - u)})`;
          ctx.lineWidth = 1.2;
          for (let k = 0; k < 5; k++) {
            const a = ang + Math.PI + (k - 2) * 0.45;
            const r0 = 2 + u * 4, r1 = 5 + u * 9;
            ctx.beginPath();
            ctx.moveTo(v.x2 + Math.cos(a) * r0, v.y2 + Math.sin(a) * r0);
            ctx.lineTo(v.x2 + Math.cos(a) * r1, v.y2 + Math.sin(a) * r1);
            ctx.stroke();
          }
          // spike stuck in the target
          ctx.save();
          ctx.translate(v.x2, v.y2);
          ctx.rotate(ang);
          ctx.fillStyle = `rgba(231, 220, 196, ${Math.max(0, 1 - u * 0.8)})`;
          ctx.fillRect(-6, -1, 6, 2);
          ctx.restore();
        }
      }

      // 2. Render Projectiles, Beams & Lingering Chemical Clouds
      for (const p of engine.projectiles) {
        if (p.isBeam) {
          // Continuous energy beam (width = barrel width; p.aoe carries the half-width in px)
          ctx.strokeStyle = p.color || '#a855f7';
          ctx.lineWidth = Math.max(2, (p.aoe || 1) * 2);
          ctx.shadowColor = p.color;
          ctx.shadowBlur = 12;
          ctx.beginPath();
          ctx.moveTo(p.sourceX, p.sourceY);
          ctx.lineTo(p.targetX, p.targetY);
          ctx.stroke();
          ctx.shadowBlur = 0;
          continue;
        }

        if (p.isCloud) {
          // Acid cloud
          const rad = p.cloudRadius || 80;
          const alpha = Math.max(0.1, 1 - (p.cloudDuration || 0) / (p.cloudMaxDuration || 4.0));
          ctx.save();
          ctx.beginPath();
          ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(16, 185, 129, ${alpha * 0.35})`;
          ctx.fill();
          ctx.strokeStyle = `rgba(52, 211, 153, ${alpha * 0.6})`;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.restore();
          continue;
        }

        if (p.isExplosion) {
          // Detonation blast shockwave
          ctx.save();
          const lifetimeRatio = Math.max(0, (p.explosionLifetime || 0.35) / 0.35);
          const currentRadius = (p.explosionRadius || 85) * (1.2 - lifetimeRatio * 0.4);

          // Outer shockwave ring
          ctx.beginPath();
          ctx.arc(p.x, p.y, currentRadius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(239, 68, 68, ${lifetimeRatio * 0.35})`;
          ctx.fill();
          ctx.strokeStyle = `rgba(251, 191, 36, ${lifetimeRatio * 0.85})`;
          ctx.lineWidth = 2.5 * lifetimeRatio;
          ctx.stroke();

          // Core flash
          ctx.beginPath();
          ctx.arc(p.x, p.y, currentRadius * 0.5, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(254, 240, 138, ${lifetimeRatio * 0.5})`;
          ctx.fill();
          ctx.restore();
          continue;
        }

        if (p.trajectory === 'Arch') {
          // Ballistic mortar shell with arc shadow
          ctx.save();
          ctx.fillStyle = p.color || '#ef4444';
          ctx.beginPath();
          ctx.arc(p.x, p.y - Math.sin(p.arcProgress * Math.PI) * 45, 5, 0, Math.PI * 2);
          ctx.fill();

          // Ground/water shadow
          ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          // Standard kinetic line projectile
          ctx.fillStyle = p.color || '#38bdf8';
          ctx.shadowColor = p.color || '#38bdf8';
          ctx.shadowBlur = 6;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
        }
      }

      // Helper function to render a creature (either non-flying under water or flying over boat)
      /**
       * Top-down vector bodies for the core creatures, drawn in creature-local space (nose = +x) at the
       * current transform. Returns false for creatures without a custom shape (generic body is drawn).
       */
      const drawSpeciesBody = (creature: CreatureRuntimeInstance, rIn: number, turnFactor: number, isSelected: boolean, isFlyingLayer: boolean): boolean => {
        let r = rIn;
        const t = performance.now() / 1000;
        let bend = turnFactor * r * 0.45;
        const outline = () => {
          ctx.strokeStyle = isSelected ? '#ffffff' : (isFlyingLayer ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.4)');
          ctx.lineWidth = isSelected ? 2.5 : 1.2;
          ctx.stroke();
        };
        if (creature.defId === 'dreadlot') {
          // Sperm whale: blunt box head, tapering body, horizontal flukes. Drawn length = 2 x radius.
          r = r * (2 / 3.1);
          // Tail beat: hard, fast fluke strokes while dashing, a slow swim stroke otherwise
          const beat = creature.ramPhase === 'charge'
            ? Math.sin(t * 9) * 0.38
            : creature.ramPhase === 'windup'
              ? Math.sin(t * 4) * 0.12
              : Math.sin(t * 2.2) * 0.06;
          bend = (turnFactor * 0.45 + beat) * r;
          ctx.fillStyle = creature.color;
          ctx.beginPath();
          ctx.moveTo(1.3 * r, -0.4 * r);
          ctx.quadraticCurveTo(1.45 * r, 0, 1.3 * r, 0.4 * r);
          ctx.quadraticCurveTo(0.2 * r, 0.62 * r, -0.85 * r, 0.22 * r + bend * 0.6);
          ctx.lineTo(-1.2 * r, 0.08 * r + bend);
          ctx.quadraticCurveTo(-1.45 * r, 0.35 * r + bend * 1.2, -1.65 * r, 0.75 * r + bend * 1.4);
          ctx.quadraticCurveTo(-1.5 * r, 0.2 * r + bend * 1.2, -1.42 * r, bend * 1.2);
          ctx.quadraticCurveTo(-1.5 * r, -0.2 * r + bend * 1.2, -1.65 * r, -0.75 * r + bend * 1.4);
          ctx.quadraticCurveTo(-1.45 * r, -0.35 * r + bend * 1.2, -1.2 * r, -0.08 * r + bend);
          ctx.lineTo(-0.85 * r, -0.22 * r + bend * 0.6);
          ctx.quadraticCurveTo(0.2 * r, -0.62 * r, 1.3 * r, -0.4 * r);
          ctx.closePath();
          ctx.fill();
          outline();
          // Head ridge, pectoral fins, blowhole
          ctx.strokeStyle = 'rgba(0,0,0,0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0.45 * r, -0.5 * r);
          ctx.quadraticCurveTo(0.55 * r, 0, 0.45 * r, 0.5 * r);
          ctx.stroke();
          ctx.fillStyle = creature.color;
          for (const side of [-1, 1]) {
            ctx.beginPath();
            ctx.moveTo(0.2 * r, side * 0.48 * r);
            ctx.lineTo(-0.15 * r, side * 0.85 * r);
            ctx.lineTo(-0.05 * r, side * 0.5 * r);
            ctx.closePath();
            ctx.fill();
          }
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.beginPath();
          ctx.arc(1.05 * r, -0.18 * r, Math.max(1.2, 0.06 * r), 0, Math.PI * 2);
          ctx.fill();
          return true;
        }
        if (creature.defId === 'thunder_leviarch') {
          // Manta ray: wide diamond wings (flapping when airborne), head lobes, thin whip tail
          // Wing beat: big fast strokes in the air and on the take-off run, slow undulation otherwise
          const flap = isFlyingLayer ? Math.sin(t * 7) * 0.18
            : creature.ramPhase === 'charge' ? Math.sin(t * 8) * 0.22
            : Math.sin(t * 2.5) * 0.06;
          const span = 1.6 * r * (1 + flap);
          ctx.fillStyle = creature.color;
          ctx.beginPath();
          ctx.moveTo(0.85 * r, -0.18 * r);
          ctx.quadraticCurveTo(0.35 * r, -0.55 * r, -0.05 * r, -span);
          ctx.quadraticCurveTo(-0.35 * r, -0.75 * r, -0.65 * r, -0.28 * r + bend * 0.3);
          ctx.lineTo(-0.75 * r, bend * 0.5);
          ctx.lineTo(-0.65 * r, 0.28 * r + bend * 0.3);
          ctx.quadraticCurveTo(-0.35 * r, 0.75 * r, -0.05 * r, span);
          ctx.quadraticCurveTo(0.35 * r, 0.55 * r, 0.85 * r, 0.18 * r);
          ctx.closePath();
          ctx.fill();
          outline();
          // Cephalic lobes
          ctx.fillStyle = creature.color;
          for (const side of [-1, 1]) {
            ctx.beginPath();
            ctx.ellipse(1.0 * r, side * 0.2 * r, 0.22 * r, 0.07 * r, side * 0.25, 0, Math.PI * 2);
            ctx.fill();
          }
          // Spine row (spike quills) and whip tail
          ctx.fillStyle = 'rgba(231, 220, 196, 0.85)';
          for (let k = 0; k < 4; k++) {
            const x = 0.4 * r - k * 0.28 * r;
            ctx.beginPath();
            ctx.moveTo(x + 0.08 * r, 0);
            ctx.lineTo(x - 0.06 * r, -0.05 * r);
            ctx.lineTo(x - 0.06 * r, 0.05 * r);
            ctx.closePath();
            ctx.fill();
          }
          ctx.strokeStyle = creature.color;
          ctx.lineWidth = Math.max(1, 0.06 * r);
          ctx.beginPath();
          ctx.moveTo(-0.72 * r, bend * 0.5);
          ctx.quadraticCurveTo(-1.5 * r, bend * 1.4 + Math.sin(t * 4) * 0.12 * r, -2.3 * r, bend * 2.2);
          ctx.stroke();
          return true;
        }
        if (creature.defId === 'aetherfin') {
          // Serpent: tapering segmented body undulating as it swims
          const n = 12;
          const len = 3.0 * r;
          const pts: Array<{ x: number; y: number }> = [];
          for (let k = 0; k <= n; k++) {
            const u = k / n;
            pts.push({ x: 1.2 * r - u * len, y: Math.sin(t * 5 - u * 5.5) * 0.32 * r * (0.25 + u) + bend * u * 1.6 });
          }
          ctx.fillStyle = creature.color;
          for (let k = n; k >= 0; k--) {
            const u = k / n;
            ctx.beginPath();
            ctx.arc(pts[k].x, pts[k].y, r * (0.4 - 0.3 * u), 0, Math.PI * 2);
            ctx.fill();
          }
          // Dorsal fin ridge and head
          ctx.strokeStyle = 'rgba(255,255,255,0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(pts[1].x, pts[1].y);
          for (let k = 2; k <= n; k++) ctx.lineTo(pts[k].x, pts[k].y);
          ctx.stroke();
          ctx.fillStyle = creature.color;
          ctx.beginPath();
          ctx.ellipse(pts[0].x + 0.15 * r, pts[0].y, 0.5 * r, 0.32 * r, 0, 0, Math.PI * 2);
          ctx.fill();
          outline();
          ctx.fillStyle = '#e0f2fe';
          for (const side of [-1, 1]) {
            ctx.beginPath();
            ctx.arc(pts[0].x + 0.35 * r, pts[0].y + side * 0.16 * r, Math.max(1, 0.05 * r), 0, Math.PI * 2);
            ctx.fill();
          }
          return true;
        }
        return false;
      };

      /** Small earless bat with a long thin tail (Veilfangs swarm member), nose = +x at the current transform. */
      const drawBat = (size: number, color: string, phase: number) => {
        const flap = Math.sin(performance.now() / 1000 * 22 + phase);
        const span = size * (1.5 + flap * 0.55);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(size * 0.7, 0);
        ctx.quadraticCurveTo(size * 0.3, -size * 0.3, size * 0.05, -span);
        ctx.lineTo(-size * 0.2, -span * 0.55);
        ctx.lineTo(-size * 0.45, -span * 0.75);
        ctx.quadraticCurveTo(-size * 0.4, -size * 0.3, -size * 0.55, 0);
        ctx.quadraticCurveTo(-size * 0.4, size * 0.3, -size * 0.45, span * 0.75);
        ctx.lineTo(-size * 0.2, span * 0.55);
        ctx.lineTo(size * 0.05, span);
        ctx.quadraticCurveTo(size * 0.3, size * 0.3, size * 0.7, 0);
        ctx.closePath();
        ctx.fill();
        // Long thin tail
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(0.8, size * 0.14);
        ctx.beginPath();
        ctx.moveTo(-size * 0.5, 0);
        ctx.quadraticCurveTo(-size * 1.6, Math.sin(phase + performance.now() / 160) * size * 0.4, -size * 2.8, 0);
        ctx.stroke();
      };

      const renderFleetUnit = (u: CreatureRuntimeInstance) => {
        const isSelected = selectedCreatureId === u.id;
        ctx.save();
        ctx.translate(u.x, u.y);
        const alpha = u.underwater ? 0.4 : 1;
        ctx.globalAlpha = alpha;
        if (u.fleetRole === 'boarder') {
          ctx.fillStyle = u.color;
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
          return;
        }
        ctx.rotate((u.angle * Math.PI) / 180);
        const r = Math.max(5, u.radius);
        if (u.fleetRole === 'craft') {
          ctx.fillStyle = '#7c2d12';
          ctx.beginPath();
          ctx.moveTo(r, 0); ctx.lineTo(-r * 0.8, r * 0.45); ctx.lineTo(-r * 0.8, -r * 0.45); ctx.closePath();
          ctx.fill();
          ctx.fillStyle = 'rgba(249, 115, 22, 0.85)';
          ctx.beginPath();
          ctx.arc(-r * 0.2, 0, r * 0.35 + Math.sin(engine.timeElapsed * 20) * 1.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // Hull: elongated along the heading
          ctx.fillStyle = u.color;
          ctx.strokeStyle = isSelected ? '#f8fafc' : 'rgba(15, 23, 42, 0.9)';
          ctx.lineWidth = isSelected ? 2 : 1;
          ctx.beginPath();
          ctx.ellipse(0, 0, r, r * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
          ctx.beginPath();
          ctx.moveTo(r * 0.95, 0); ctx.lineTo(r * 0.45, r * 0.3); ctx.lineTo(r * 0.45, -r * 0.3); ctx.closePath();
          ctx.fill();
        }
        ctx.rotate(-(u.angle * Math.PI) / 180);
        if ((u.invulnerableTimer ?? 0) > 0) {
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.9)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, r + 5, 0, Math.PI * 2);
          ctx.stroke();
        }
        if ((u.damagePulseTimer ?? 0) > 0) {
          ctx.strokeStyle = u.damagePulseColor || '#ef4444';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(0, 0, r + 12 * (1 - (u.damagePulseTimer ?? 0) / 0.5), 0, Math.PI * 2);
          ctx.stroke();
        }
        if (u.emoji && r >= 8) {
          ctx.font = `${Math.min(18, r)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(u.emoji, 0, 0);
        }
        // HP (+ armor) bar
        ctx.globalAlpha = 1;
        const w = Math.max(16, r * 1.6);
        const hpPct = Math.max(0, u.hp / Math.max(1, u.maxHp));
        const arPct = u.maxPhysicalArmor > 0 ? Math.max(0, u.physicalArmor / u.maxPhysicalArmor) : 0;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
        ctx.fillRect(-w / 2, -r - 9, w, 4);
        ctx.fillStyle = hpPct > 0.5 ? '#4ade80' : hpPct > 0.25 ? '#facc15' : '#f87171';
        ctx.fillRect(-w / 2, -r - 9, w * hpPct, 2);
        if (u.maxPhysicalArmor > 0) {
          ctx.fillStyle = '#94a3b8';
          ctx.fillRect(-w / 2, -r - 7, w * arPct, 2);
        }
        if (isSelected) {
          ctx.font = '9px monospace';
          ctx.fillStyle = '#e2e8f0';
          ctx.textAlign = 'center';
          ctx.fillText(u.name, 0, r + 12);
        }
        ctx.restore();
      };

      const renderCreature = (creature: CreatureRuntimeInstance, isFlyingLayer: boolean) => {
        if (creature.fleetId) { renderFleetUnit(creature); return; }
        const isSelected = selectedCreatureId === creature.id;

        // Render Aggro Radius ring (Default 1000m)
        ctx.save();
        const def = engine.creatureDefs.get(creature.defId);
        const aggroM = creature.aggroRadiusMeters ?? def?.aggroRadiusMeters ?? 1000;
        const aggro = metersToPx(aggroM);
        const isDisengaged = creature.isAggroed === false;
        const isLosingContact = (creature.outOfAggroTimer || 0) > 0 && !isDisengaged;

        ctx.strokeStyle = isDisengaged
          ? 'rgba(100, 116, 139, 0.20)'
          : isLosingContact
          ? 'rgba(245, 158, 11, 0.40)'
          : creature.aggressionState === 'pursue'
          ? 'rgba(239, 68, 68, 0.25)'
          : 'rgba(234, 179, 8, 0.15)';
        ctx.lineWidth = isLosingContact ? 1.5 : 1;
        ctx.setLineDash(isDisengaged ? [3, 6] : [6, 6]);
        ctx.beginPath();
        ctx.arc(creature.x, creature.y, aggro, 0, Math.PI * 2);
        ctx.stroke();

        // Subtle range ring label
        ctx.font = '8px monospace';
        ctx.fillStyle = isDisengaged
          ? 'rgba(148, 163, 184, 0.4)'
          : isLosingContact
          ? 'rgba(245, 158, 11, 0.7)'
          : 'rgba(239, 68, 68, 0.4)';
        const ringLabel = isDisengaged
          ? `AGGRO RADIUS (${Math.round(aggroM)}m) • DISENGAGED`
          : isLosingContact
          ? `AGGRO RADIUS (${Math.round(aggroM)}m) • DROPPING IN ${(10 - (creature.outOfAggroTimer || 0)).toFixed(1)}s`
          : `AGGRO RADIUS (${Math.round(aggroM)}m)`;
        ctx.fillText(ringLabel, creature.x - 50, creature.y - aggro - 3);
        ctx.restore();

        // Submerged transparency / water depth visual (for non-flying)
        const isUnderwater = !isFlyingLayer && creature.underwater;
        const opacity = isFlyingLayer ? 1.0 : (isUnderwater ? 0.55 : 0.9);

        // 3D Depth Scaling: 10% smaller when submerged in depth (0.90), 10% bigger when airborne/jumping over (1.10)
        const depthRatio = creature.depthRatio ?? (isUnderwater ? 1.0 : 0.0);
        const altitudeRatio = creature.altitudeRatio ?? (isFlyingLayer ? 1.0 : 0.0);
        const depthScale = isUnderwater
          ? 1.0 - 0.10 * depthRatio
          : (isFlyingLayer || altitudeRatio > 0)
          ? 1.0 + 0.10 * altitudeRatio
          : 1.0;

        // If flying / jumping over: draw an aerial drop-shadow on the water beneath it (scale & offset with altitude)
        if (isFlyingLayer || altitudeRatio > 0) {
          if (creature.isSwarm && creature.swarmEntities) {
            // Each Veilfang entity renders its own separate drop-shadow with authentic sun vector and heading alignment
            const swarmerBaseRadius = creature.swarmEntities.length > 50 ? 3.5 : creature.swarmEntities.length > 25 ? 4.5 : 6;
            for (let i = 0; i < creature.swarmEntities.length; i++) {
              const ent = creature.swarmEntities[i];
              if (ent.hp <= 0) continue;

              // Entity-specific subtle altitude oscillation for natural flying drone depth
              const flutter = Math.sin(engine.timeElapsed * 8 + i * 1.4) * 1.5;
              const shadowDistance = Math.max(4, 7 + flutter);

              // Overhead sun vector from top-left (casting shadow down-right with realistic perspective)
              const shadowOffsetX = shadowDistance * 0.45;
              const shadowOffsetY = shadowDistance * 0.75;

              // Heading of individual swarmer based on its velocity
              const entHeading = (ent.vx !== undefined && ent.vy !== undefined && (ent.vx !== 0 || ent.vy !== 0))
                ? Math.atan2(ent.vy, ent.vx)
                : (creature.angle * Math.PI) / 180;

              ctx.save();
              ctx.translate(ent.x + shadowOffsetX, ent.y + shadowOffsetY);
              ctx.rotate(entHeading);
              ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
              ctx.beginPath();
              // Elongated aerodynamic shadow oriented along flight path
              ctx.ellipse(0, 0, (swarmerBaseRadius + 1.5) * depthScale, (swarmerBaseRadius * 0.65) * depthScale, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
          } else {
            // Solo Aerial Bio-Titan (e.g. Thunder Leviarch) separate rotated drop shadow
            ctx.save();
            const altOffset = 12 + altitudeRatio * 18;
            const shadowX = creature.x + altOffset * 0.5;
            const shadowY = creature.y + altOffset * 0.8;
            ctx.translate(shadowX, shadowY);
            ctx.rotate((creature.angle * Math.PI) / 180);
            ctx.fillStyle = `rgba(0, 0, 0, ${0.28 + altitudeRatio * 0.12})`;
            ctx.beginPath();
            ctx.ellipse(
              0,
              0,
              creature.radius * 1.15 * (1.0 - altitudeRatio * 0.1),
              creature.radius * 0.65 * (1.0 - altitudeRatio * 0.1),
              0,
              0,
              Math.PI * 2
            );
            ctx.fill();
            ctx.restore();
          }
        }

        // Submerged Sonar Depth Ripples & Dark Water Vignette (Continuous)
        if (isUnderwater) {
          ctx.save();
          // Animated concentric depth sonar ripples
          for (let ring = 0; ring < 3; ring++) {
            const wave = ((engine.timeElapsed * 24 + ring * 18) % 55);
            const waveAlpha = Math.max(0, 1 - wave / 55) * 0.65;
            ctx.strokeStyle = `rgba(56, 189, 248, ${waveAlpha})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(creature.x, creature.y, (creature.radius + 6 + wave) * depthScale, 0, Math.PI * 2);
            ctx.stroke();
          }

          // Murky oceanic depth shadow vignette under the submerged creature
          const radGrad = ctx.createRadialGradient(creature.x, creature.y, 4, creature.x, creature.y, (creature.radius + 24) * depthScale);
          radGrad.addColorStop(0, 'rgba(8, 47, 73, 0.7)');
          radGrad.addColorStop(0.6, 'rgba(12, 74, 110, 0.35)');
          radGrad.addColorStop(1, 'rgba(2, 132, 199, 0)');
          ctx.fillStyle = radGrad;
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, (creature.radius + 24) * depthScale, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Surface / Dive Splash Event VFX (Frothing foam burst & splash droplets)
        if (creature.splashTimer && creature.splashTimer > 0) {
          const s = 1.0 - creature.splashTimer / 0.8; // 0 -> 1
          const splashRadius = (creature.radius * 1.1) + s * 40;
          const splashAlpha = (1 - s) * 0.95;
          const isDive = creature.splashType === 'dive';

          ctx.save();
          // Primary expanding frothing shockwave
          ctx.strokeStyle = isDive ? `rgba(56, 189, 248, ${splashAlpha})` : `rgba(255, 255, 255, ${splashAlpha})`;
          ctx.lineWidth = 3.5 * (1 - s);
          ctx.shadowColor = isDive ? '#38bdf8' : '#ffffff';
          ctx.shadowBlur = 10 * (1 - s);
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, splashRadius, 0, Math.PI * 2);
          ctx.stroke();

          // Secondary inner foam ripple
          ctx.strokeStyle = isDive ? `rgba(186, 230, 253, ${splashAlpha * 0.75})` : `rgba(147, 197, 253, ${splashAlpha * 0.75})`;
          ctx.lineWidth = 2 * (1 - s);
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, splashRadius * 0.65, 0, Math.PI * 2);
          ctx.stroke();

          // Splash droplets bursting radially outward
          for (let i = 0; i < 8; i++) {
            const ang = (i * Math.PI) / 4 + s * 0.35;
            const px = creature.x + Math.cos(ang) * splashRadius;
            const py = creature.y + Math.sin(ang) * splashRadius;
            ctx.fillStyle = isDive ? `rgba(186, 230, 253, ${splashAlpha})` : `rgba(255, 255, 255, ${splashAlpha})`;
            ctx.beginPath();
            ctx.arc(px, py, 2.8 * (1 - s), 0, Math.PI * 2);
            ctx.fill();
          }

          // Floating splash banner
          ctx.font = 'bold 9px monospace';
          ctx.fillStyle = isDive ? '#38bdf8' : '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(isDive ? 'DIVE' : 'BREACH / SURFACE', creature.x, creature.y - creature.radius - 26 - s * 14);
          ctx.restore();
        }

        // Damage Shockwave Pulse (Radiating out from creature when dealing damage)
        if (creature.damagePulseTimer && creature.damagePulseTimer > 0) {
          const p = 1.0 - creature.damagePulseTimer / 0.55; // 0 -> 1
          const pulseRadius = creature.radius + p * 65;
          const pulseAlpha = (1 - p) * 0.9;
          const pulseColor = creature.damagePulseColor || '#ef4444';

          ctx.save();
          // Concentric kinetic shockwave
          ctx.strokeStyle = pulseColor;
          ctx.globalAlpha = pulseAlpha;
          ctx.lineWidth = 3.5 * (1 - p * 0.5);
          ctx.shadowColor = pulseColor;
          ctx.shadowBlur = 14 * (1 - p);
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, pulseRadius, 0, Math.PI * 2);
          ctx.stroke();

          // Inner energy flash wash
          ctx.fillStyle = pulseColor;
          ctx.globalAlpha = pulseAlpha * 0.22;
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, pulseRadius, 0, Math.PI * 2);
          ctx.fill();

          // Secondary inner ripple
          ctx.strokeStyle = '#f59e0b';
          ctx.globalAlpha = pulseAlpha * 0.65;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, pulseRadius * 0.6, 0, Math.PI * 2);
          ctx.stroke();

          // Impact starburst spikes
          for (let i = 0; i < 6; i++) {
            const spikeAng = (i * Math.PI) / 3 + p * 0.8;
            const sx1 = creature.x + Math.cos(spikeAng) * (pulseRadius - 8);
            const sy1 = creature.y + Math.sin(spikeAng) * (pulseRadius - 8);
            const sx2 = creature.x + Math.cos(spikeAng) * (pulseRadius + 12);
            const sy2 = creature.y + Math.sin(spikeAng) * (pulseRadius + 12);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2 * (1 - p);
            ctx.beginPath();
            ctx.moveTo(sx1, sy1);
            ctx.lineTo(sx2, sy2);
            ctx.stroke();
          }
          ctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = opacity;

        if (creature.isSwarm && creature.swarmEntities) {
          // Draw Swarmers (scaled by depth)
          const swarmerRadius = (creature.swarmEntities.length > 50 ? 3.5 : creature.swarmEntities.length > 25 ? 4.5 : 6) * depthScale;
          for (let i = 0; i < creature.swarmEntities.length; i++) {
            const ent = creature.swarmEntities[i];
            if (ent.hp <= 0) continue;
            // Heading from the entity velocity vector
            const entHeading = (ent.vx !== undefined && ent.vy !== undefined && (ent.vx !== 0 || ent.vy !== 0))
              ? Math.atan2(ent.vy, ent.vx)
              : (creature.angle * Math.PI) / 180;
            if (creature.defId === 'veilfangs') {
              ctx.save();
              ctx.translate(ent.x, ent.y);
              ctx.rotate(entHeading);
              drawBat(swarmerRadius * 1.15, creature.color, i * 1.7);
              ctx.restore();
              continue;
            }
            ctx.fillStyle = creature.color;
            ctx.beginPath();
            ctx.arc(ent.x, ent.y, swarmerRadius, 0, Math.PI * 2);
            ctx.fill();

            // Wing flutter outline for flying swarmers
            if (isFlyingLayer) {
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.6)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.arc(ent.x, ent.y, swarmerRadius + 1.5, 0, Math.PI);
              ctx.stroke();
            }

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(ent.x, ent.y);
            ctx.lineTo(ent.x + Math.cos(entHeading) * (swarmerRadius + 4), ent.y + Math.sin(entHeading) * (swarmerRadius + 4));
            ctx.stroke();
          }
        } else {
          // Draw Large Creature body (with 3D depth scale and turning dynamics)
          ctx.save();
          ctx.translate(creature.x, creature.y);
          ctx.rotate((creature.angle * Math.PI) / 180);
          ctx.scale(depthScale, depthScale);

          // Leviarch bank: tilts toward its sidestep while dodging, full roll during the evasive barrel roll.
          // Top-down, a roll shows as the wingspan foreshortening (cos of the roll angle).
          if (creature.defId === 'thunder_leviarch') {
            const rs = engine.behaviorRuntimeStates.get(creature.id);
            let target = 0;
            let full: number | null = null;
            if (rs?.activeNodeId === 'node_tl_barrel_roll') {
              full = Math.min(1, rs.nodeTimer / 1.0) * Math.PI * 2;
            } else if ((creature.dodgeTimer ?? 0) > 0 || Math.hypot(creature.dodgeOffX ?? 0, creature.dodgeOffY ?? 0) > 2) {
              const hr = (creature.angle * Math.PI) / 180;
              const dvx = (creature.dodgeTimer ?? 0) > 0 ? (creature.dodgeVx ?? 0) : (creature.dodgeOffX ?? 0);
              const dvy = (creature.dodgeTimer ?? 0) > 0 ? (creature.dodgeVy ?? 0) : (creature.dodgeOffY ?? 0);
              const cross = Math.cos(hr) * dvy - Math.sin(hr) * dvx;
              target = (cross >= 0 ? 1 : -1) * ((creature.dodgeTimer ?? 0) > 0 ? 1.0 : 0.5);
            }
            const prev = rollRef.current.get(creature.id) ?? 0;
            const roll = full ?? prev + (target - prev) * Math.min(1, 10 / 60);
            rollRef.current.set(creature.id, full === null ? roll : 0);
            const c = Math.cos(roll);
            ctx.scale(1, Math.sign(c || 1) * Math.max(0.25, Math.abs(c)));
            ctx.translate(0, Math.sin(roll) * creature.radius * 0.12);
          }

          // Calculate turning factor (-1 to +1) based on real-time angular velocity
          const turnFactor = Math.max(-1, Math.min(1, (creature.turnRate || 0) / 75));
          const isTurning = Math.abs(turnFactor) > 0.12;
          const tailBend = turnFactor * creature.radius * 0.45;

          // Ram dash cues: churned water while lining up, bow wave + foam streaks during the dash
          if (creature.ramPhase) {
            const r = creature.radius;
            const tt = performance.now() / 1000;
            if (creature.ramPhase === 'charge') {
              const spd = Math.hypot(creature.vx || 0, creature.vy || 0);
              const k = Math.min(1, spd / 70);
              ctx.strokeStyle = `rgba(226, 244, 255, ${0.35 + 0.45 * k})`;
              ctx.lineWidth = 2;
              for (const side of [-1, 1]) {
                ctx.beginPath();
                ctx.moveTo(r * 1.05, 0);
                ctx.quadraticCurveTo(r * 0.7, side * r * 0.55, r * (0.1 - 0.6 * k), side * r * (0.75 + 0.35 * k));
                ctx.stroke();
              }
              ctx.lineWidth = 1.2;
              for (let i = 0; i < 6; i++) {
                const y = (i - 2.5) * r * 0.14;
                const len = r * (0.6 + 0.9 * k) * (0.6 + 0.4 * Math.abs(Math.sin(tt * 9 + i * 1.7)));
                ctx.beginPath();
                ctx.moveTo(-r * 0.9, y);
                ctx.lineTo(-r * 0.9 - len, y);
                ctx.stroke();
              }
            } else {
              ctx.strokeStyle = 'rgba(226, 244, 255, 0.35)';
              ctx.lineWidth = 1;
              for (let i = 0; i < 3; i++) {
                const rr = r * (0.9 + ((tt * 1.5 + i / 3) % 1) * 0.5);
                ctx.beginPath();
                ctx.arc(0, 0, rr, -0.6, 0.6);
                ctx.stroke();
              }
            }
          }

          const hasShape = drawSpeciesBody(creature, creature.radius, turnFactor, isSelected, isFlyingLayer);

          // Titan Body with dynamic spine/tail flex into turn (generic creatures)
          if (!hasShape) {
          ctx.fillStyle = creature.color;
          ctx.beginPath();
          ctx.moveTo(creature.radius * 1.3, 0); // Nose/head
          ctx.lineTo(-creature.radius * 0.9, -creature.radius * 0.8 + tailBend * 0.3);
          ctx.lineTo(-creature.radius * 0.4, tailBend * 0.6);
          ctx.lineTo(-creature.radius * 0.9, creature.radius * 0.8 + tailBend * 0.3);
          ctx.closePath();
          ctx.fill();

          // Flight wings / pectoral hydrofoils with dynamic banking tilt
          if (isFlyingLayer) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
            // Left wing (banks up/extends if turning right, banks down if turning left)
            const leftWingSpan = creature.radius * (1.3 + (turnFactor > 0 ? 0.35 : -0.25) * Math.abs(turnFactor));
            ctx.beginPath();
            ctx.moveTo(0, -creature.radius * 0.6);
            ctx.lineTo(-creature.radius * 0.4, -leftWingSpan);
            ctx.lineTo(-creature.radius * 0.7, -creature.radius * 0.6);
            ctx.closePath();
            ctx.fill();

            // Right wing (banks down if turning right, banks up/extends if turning left)
            const rightWingSpan = creature.radius * (1.3 + (turnFactor < 0 ? 0.35 : -0.25) * Math.abs(turnFactor));
            ctx.beginPath();
            ctx.moveTo(0, creature.radius * 0.6);
            ctx.lineTo(-creature.radius * 0.4, rightWingSpan);
            ctx.lineTo(-creature.radius * 0.7, creature.radius * 0.6);
            ctx.closePath();
            ctx.fill();
          }
          }

          // Hydrodynamic / Aerodynamic Turn Trails (Electric cyan cavitation vortex arcs)
          if (isTurning) {
            ctx.save();
            const vortexAlpha = Math.min(1.0, Math.abs(turnFactor) * 0.95);
            ctx.strokeStyle = `rgba(56, 189, 248, ${vortexAlpha})`;
            ctx.lineWidth = 2.5;
            ctx.shadowColor = '#38bdf8';
            ctx.shadowBlur = 10;

            // Wingtip vortex curving into turn direction
            const outerWingY = turnFactor > 0 ? -creature.radius * 1.5 : creature.radius * 1.5;
            ctx.beginPath();
            ctx.moveTo(-creature.radius * 0.4, outerWingY);
            ctx.quadraticCurveTo(
              -creature.radius * 1.5,
              outerWingY + turnFactor * 12,
              -creature.radius * 2.2,
              outerWingY + turnFactor * 28
            );
            ctx.stroke();

            // Tail rudder wake
            ctx.beginPath();
            ctx.moveTo(-creature.radius * 0.9, tailBend);
            ctx.quadraticCurveTo(
              -creature.radius * 1.6,
              tailBend * 1.6,
              -creature.radius * 2.4,
              tailBend * 2.4
            );
            ctx.stroke();
            ctx.restore();
          }

          if (!hasShape) {
            ctx.strokeStyle = isSelected ? '#ffffff' : (isFlyingLayer ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.4)');
            ctx.lineWidth = isSelected ? 2.5 : 1.2;
            ctx.stroke();
          }

          // Non-Swarm Custom Marker Emoji (generic creatures only; the core creatures have vector shapes)
          if (creature.emoji && !hasShape) {
            ctx.save();
            ctx.rotate(-((creature.angle * Math.PI) / 180));
            const emojiSize = Math.max(14, Math.round(creature.radius * 0.95));
            ctx.font = `${emojiSize}px sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(creature.emoji, 0, 0);
            ctx.restore();
          }

          ctx.restore();
        }

        // Submerged ripple / surfacing warning ring (for non-flying aquatic)
        if (isUnderwater) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, creature.radius + 10, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Leviarch Over-Deck Hover & Building Bombard VFX
        const inHullX = Math.abs(creature.x - engine.vesselCenter.x) <= engine.vesselCenter.width / 2 + 25;
        const inHullY = Math.abs(creature.y - engine.vesselCenter.y) <= engine.vesselCenter.height / 2 + 25;
        const isHoveringDeck = creature.isHoveringDeck ?? (creature.isFlying && inHullX && inHullY);
        const isScrapingHull = creature.isScrapingHull ?? ((creature.underwater || !creature.isFlying) && inHullX && inHullY);

        if (creature.defId === 'thunder_leviarch' && isFlyingLayer && isHoveringDeck) {
          ctx.save();
          // Shadow cast on the deck
          ctx.fillStyle = 'rgba(2, 6, 23, 0.35)';
          ctx.beginPath();
          ctx.ellipse(creature.x, creature.y + 10, creature.radius * 1.5, creature.radius * 0.9, 0, 0, Math.PI * 2);
          ctx.fill();

          // Bristling spike quills: a pulsing ring of short bone spikes pointing outward
          const bristle = 0.5 + 0.5 * Math.sin(Date.now() / 120);
          ctx.strokeStyle = 'rgba(231, 220, 196, 0.9)';
          ctx.lineWidth = 1.4;
          for (let k = 0; k < 10; k++) {
            const a = (k / 10) * Math.PI * 2;
            const r0 = creature.radius * 0.9;
            const r1 = r0 + 5 + bristle * 6;
            ctx.beginPath();
            ctx.moveTo(creature.x + Math.cos(a) * r0, creature.y + Math.sin(a) * r0);
            ctx.lineTo(creature.x + Math.cos(a) * r1, creature.y + Math.sin(a) * r1);
            ctx.stroke();
          }

          // Hover status badge
          ctx.font = 'bold 8px monospace';
          ctx.fillStyle = '#e7dcc4';
          ctx.textAlign = 'center';
          ctx.fillText('HOVERING OVER DECK — SPIKE VOLLEY', creature.x, creature.y - creature.radius - 34);
          ctx.restore();
        }

        // Leviarch Under-Hull Keel Scrape VFX
        if (creature.defId === 'thunder_leviarch' && !isFlyingLayer && isScrapingHull) {
          ctx.save();
          const time = Date.now() / 70;
          // Grinding friction heat glow along keel
          ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, creature.radius * 1.4, 0, Math.PI * 2);
          ctx.fill();

          // High-velocity friction sparks spraying backwards from hull contact
          for (let i = 0; i < 7; i++) {
            const sparkAng = (creature.angle * Math.PI) / 180 + Math.PI + (Math.sin(time + i) * 0.6);
            const sparkDist = creature.radius * 0.8 + ((time * 15 + i * 9) % 35);
            const sx = creature.x + Math.cos(sparkAng) * sparkDist;
            const sy = creature.y + Math.sin(sparkAng) * sparkDist;
            ctx.fillStyle = i % 2 === 0 ? '#f59e0b' : '#ef4444';
            ctx.beginPath();
            ctx.arc(sx, sy, 2.2 - (i % 2) * 0.8, 0, Math.PI * 2);
            ctx.fill();
          }

          // Scrape status badge
          ctx.font = 'bold 8px monospace';
          ctx.fillStyle = '#f97316';
          ctx.textAlign = 'center';
          ctx.fillText('🔥 SCRAPING HULL KEEL', creature.x, creature.y + creature.radius + 24);
          ctx.restore();
        }

        // Target Link Line (if aiming at a slot)
        if (creature.targetSlotId && creature.aggression >= 60) {
          const slot = engine.behemoth.slots.find((s) => s.id === creature.targetSlotId);
          if (slot) {
            const slotWorld = getWeaponSlotWorldPosition(slot, engine.vesselCenter, engine.behemoth.heading);
            const slotWorldX = slotWorld.x;
            const slotWorldY = slotWorld.y;
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.3)';
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 4]);
            ctx.beginPath();
            ctx.moveTo(creature.x, creature.y);
            ctx.lineTo(slotWorldX, slotWorldY);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }

        // Power Barrier ring (charges left as arc length)
        if ((creature.invulnerableTimer ?? 0) > 0) {
          const maxCh = engine.creatureDefs.get(creature.defId)?.barrierCharges || 1;
          const share = Math.max(0.05, Math.min(1, (creature.barrierCharges ?? maxCh) / maxCh));
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.9)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, creature.radius + 6, -Math.PI / 2, -Math.PI / 2 + share * Math.PI * 2);
          ctx.stroke();
        }

        // Floating Creature Status HUD (HP & Aggression Meter)
        const hudY = creature.y - creature.radius - 22;
        const hpPercent = Math.max(0, creature.hp / Math.max(1, creature.maxHp));
        const armorPercent = creature.maxPhysicalArmor > 0 ? Math.max(0, creature.physicalArmor / creature.maxPhysicalArmor) : 0;

        // HP bar (red) with the Armor HP wear meter (blue strip) on top
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(creature.x - 30, hudY, 60, 6);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(creature.x - 30, hudY, 60 * hpPercent, 6);
        if (armorPercent > 0) {
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(creature.x - 30, hudY, 60 * armorPercent, 2);
        }
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.strokeRect(creature.x - 30, hudY, 60, 6);

        // Behaviour status chip (what the creature is doing right now)
        {
          const rs = engine.behaviorRuntimeStates.get(creature.id);
          let chip: [string, string] | null = null;
          if (creature.stunned) chip = ['STUNNED', '#facc15'];
          else if (rs?.activeNodeId === 'node_tl_barrel_roll') chip = ['BARREL ROLL', '#c4b5fd'];
          else if (creature.spooked) chip = ['DODGE', '#fbbf24'];
          else if ((creature.dodgeTimer ?? 0) > 0) chip = ['SIDESTEP', '#c4b5fd'];
          else if (creature.ramPhase === 'windup') chip = [creature.defId === 'dreadlot' ? 'LINING UP' : 'GATHERING', '#fbbf24'];
          else if (creature.ramPhase === 'charge') chip = [creature.defId === 'dreadlot' ? 'RAM DASH' : 'TAKE-OFF RUN', '#f97316'];
          else if (creature.isHoveringDeck) chip = ['OVER DECK', '#e7dcc4'];
          else if (creature.isFlying && !def?.isFlying) chip = ['AIRBORNE', '#e7dcc4'];
          else if (creature.drainArrived || rs?.activeNodeId?.includes('drain')) chip = ['DRAINING', '#a78bfa'];
          else if (creature.underwater) chip = ['SUBMERGED', '#38bdf8'];
          if (chip) {
            ctx.font = 'bold 10px monospace';
            const tw = ctx.measureText(chip[0]).width + 8;
            const cx0 = creature.x + 34, cy0 = hudY - 3;
            ctx.fillStyle = 'rgba(2, 6, 23, 0.85)';
            ctx.strokeStyle = chip[1];
            ctx.lineWidth = 1;
            ctx.beginPath();
            (ctx as any).roundRect ? (ctx as any).roundRect(cx0, cy0, tw, 12, 6) : ctx.rect(cx0, cy0, tw, 12);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = chip[1];
            ctx.textAlign = 'left';
            ctx.fillText(chip[0], cx0 + 4, cy0 + 9.5);
          }
        }

        // Aggression Meter Badge
        const aggroColor = creature.aggression < 40 ? '#38bdf8' : creature.aggression < 60 ? '#f59e0b' : '#ef4444';
        const typeLabel = isFlyingLayer ? 'FLYING' : (creature.underwater ? 'SUBMERGED' : 'AQUATIC');

        // Threat Label & Marker Emoji Badge
        if (!creature.isSwarm && creature.emoji) {
          ctx.font = 'bold 10px monospace';
          ctx.fillStyle = '#f8fafc';
          ctx.textAlign = 'center';
          ctx.fillText(`${creature.emoji} ${creature.name.toUpperCase()}`, creature.x, hudY - 14);
        }

        const kts = def ? normalizeSpeedToKnots(def.movementSpeed) : 10;
        const distM = Math.round(pxToMeters(Math.hypot(creature.x - centerX, creature.y - centerY)));
        const speedText = showUnrealUnitsRef.current
          ? `${Math.round(knotsSpeedToUnrealUnitsPerSec(kts)).toLocaleString()} UU/s`
          : `${kts} kts`;

        ctx.font = '10px monospace';
        ctx.fillStyle = isDisengaged ? '#94a3b8' : isLosingContact ? '#f59e0b' : aggroColor;
        ctx.textAlign = 'left';
        const aggroText = isDisengaged
          ? `DISENGAGED [${typeLabel}] • ${speedText} • ${distM}m`
          : isLosingContact
          ? `LOSING AGGRO (${(10 - (creature.outOfAggroTimer || 0)).toFixed(1)}s) • ${speedText} • ${distM}m`
          : `AGG ${Math.round(creature.aggression)}% [${typeLabel}] • ${speedText} • ${distM}m`;
        ctx.fillText(aggroText, creature.x - 45, hudY - 4);

        // Benchmark Target Calibration Reticle
        if (engine.benchmarkMode && creature.isBenchmarkTarget) {
          ctx.save();
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.arc(creature.x, creature.y, creature.radius + 15, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.beginPath();
          ctx.moveTo(creature.x - creature.radius - 22, creature.y);
          ctx.lineTo(creature.x + creature.radius + 22, creature.y);
          ctx.moveTo(creature.x, creature.y - creature.radius - 22);
          ctx.lineTo(creature.x, creature.y + creature.radius + 22);
          ctx.stroke();

          ctx.font = 'bold 9px monospace';
          ctx.fillStyle = '#22d3ee';
          ctx.fillText('CALIBRATION TARGET [LOCKED]', creature.x - 70, creature.y + creature.radius + 28);
          ctx.restore();
        }

        ctx.restore();
      };

      // 3. Render Non-Flying Creatures (Aquatic: renders UNDER water & beneath boat)
      for (const creature of engine.creatures) {
        if (!creature.isFlying) {
          renderCreature(creature, false);
        }
      }

      // 4. Render The Behemoth Vessel (Rectangular Grid)
      ctx.save();
      ctx.translate(engine.vesselCenter.x, engine.vesselCenter.y);
      ctx.rotate(((engine.behemoth.heading || 0) * Math.PI) / 180);
      const vW = engine.vesselCenter.width;
      const vH = engine.vesselCenter.height;
      const vX = -vW / 2;
      const vY = -vH / 2;
      const deckCenterY = 0;

      // Vessel Shadow & Hull
      ctx.fillStyle = '#091526';
      ctx.fillRect(vX - 4, vY - 4, vW + 8, vH + 8);

      // Main Deck Armor Plate
      const hullGrad = ctx.createLinearGradient(vX, vY, vX, vY + vH);
      hullGrad.addColorStop(0, '#1e293b');
      hullGrad.addColorStop(0.5, '#334155');
      hullGrad.addColorStop(1, '#1e293b');
      ctx.fillStyle = hullGrad;
      ctx.fillRect(vX, vY, vW, vH);

      // Hull Damage Red Blink / Flash when struck by creature
      const isHullHit = (engine.behemoth.hullHitFlash || 0) > 0;
      if (isHullHit) {
        const hFlashAlpha = Math.min(1.0, (engine.behemoth.hullHitFlash || 0) / 0.35);
        ctx.fillStyle = `rgba(239, 68, 68, ${0.45 * hFlashAlpha})`;
        ctx.fillRect(vX, vY, vW, vH);
        ctx.strokeStyle = '#ef4444';
        ctx.shadowColor = '#ef4444';
        ctx.shadowBlur = 16;
        ctx.lineWidth = 3;
        ctx.strokeRect(vX, vY, vW, vH);
        ctx.shadowBlur = 0;
      } else {
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 2;
        ctx.strokeRect(vX, vY, vW, vH);
      }

      // Walkway Corridors (Central Promenade & Cross-Aisles)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.fillRect(vX + 20, deckCenterY - 4.5, vW - 40, 9);

      // Vertical Cross-Corridors between building columns
      const crossAisleXs = [vX + 72, vX + 124, vX + 176];
      for (const aisleX of crossAisleXs) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.fillRect(aisleX - 6, vY + 22, 12, vH - 44);

        ctx.strokeStyle = 'rgba(56, 189, 248, 0.12)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.strokeRect(aisleX - 6, vY + 22, 12, vH - 44);
        ctx.setLineDash([]);
      }

      // Deck Centerline (divider inside central promenade)
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(vX + 20, deckCenterY);
      ctx.lineTo(vX + vW - 20, deckCenterY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Vessel Bow / Stern Arrow
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(vX + vW + 15, deckCenterY);
      ctx.lineTo(vX + vW, deckCenterY - 25);
      ctx.lineTo(vX + vW, deckCenterY + 25);
      ctx.closePath();
      ctx.fill();

      // Weapon grids (wing bays + stern, engine/weaponGrid.ts) and the weapon footprints on them
      {
        ctx.save();
        for (const bay of WEAPON_BAYS) {
          for (let c = 0; c < bay.cols; c++) for (let r = 0; r < bay.rows; r++) {
            const cr = weaponCellRect(bay.id, c, r, vW, vH);
            ctx.fillStyle = 'rgba(7, 11, 26, 0.55)';
            ctx.fillRect(cr.x, cr.y, cr.w, cr.h);
            ctx.strokeStyle = 'rgba(196, 219, 230, 0.35)';
            ctx.lineWidth = 0.5;
            ctx.strokeRect(cr.x, cr.y, cr.w, cr.h);
          }
        }
        for (const slot of engine.behemoth.slots) {
          const pw = slotAsPlaced(slot);
          if (!pw || !slot.weapon) continue;
          for (const [c, r] of placedCells(pw)) {
            const cr = weaponCellRect(pw.bay, c, r, vW, vH);
            ctx.fillStyle = slot.health <= 0 ? 'rgba(62, 14, 26, 0.9)' : slot.weapon.color;
            ctx.globalAlpha = slot.health <= 0 ? 1 : 0.35;
            ctx.fillRect(cr.x + 0.4, cr.y + 0.4, cr.w - 0.8, cr.h - 0.8);
            ctx.globalAlpha = 1;
          }
        }
        ctx.restore();
      }

      // Render Defense Slots & Firing Arc Gizmos
      for (const slot of engine.behemoth.slots) {
        const slotPose = weaponSlotLocalPose(slot, vW);
        const slotX = vX + vW / 2 + slotPose.x;
        const slotY = vY + vH / 2 + slotPose.y;
        const isWeaponSelected = selectedSlotId === slot.id;

        // Firing Arc Gizmo (if weapon exists)
        if (slot.weapon) {
          ctx.save();
          // UE cone as a trapezoid: barrel width at the muzzle, widening to the cone at full Distance
          const defaultFacing = slotPose.facing;
          const facingRad = (defaultFacing * Math.PI) / 180;
          const halfArcDeg = Math.min(89, traverseArcDeg(slot.weapon, slot) / 2);
          const slope = Math.tan((halfArcDeg * Math.PI) / 180);
          const len = Math.min(weaponDistancePx(slot.weapon), 800);
          const muzzle = shootingAreaPx(slot.weapon);
          const far = Math.min(muzzle + slope * len, len * 3);
          const fx = Math.cos(facingRad), fy = Math.sin(facingRad);
          const lx = -fy, ly = fx;
          ctx.beginPath();
          ctx.moveTo(slotX + lx * muzzle, slotY + ly * muzzle);
          ctx.lineTo(slotX + fx * len + lx * far, slotY + fy * len + ly * far);
          ctx.lineTo(slotX + fx * len - lx * far, slotY + fy * len - ly * far);
          ctx.lineTo(slotX - lx * muzzle, slotY - ly * muzzle);
          ctx.closePath();
          const spraying = isSprayWeapon(slot.weapon) && slot.beamActive;
          ctx.fillStyle = spraying
            ? 'rgba(16, 185, 129, 0.22)'
            : slot.isFiring ? 'rgba(56, 189, 248, 0.08)' : 'rgba(56, 189, 248, 0.02)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.15)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        }

        // Slot Pad
        const isHitFlashing = (slot.hitFlashTimer || 0) > 0;
        ctx.fillStyle = isHitFlashing
          ? '#dc2626'
          : slot.isStunned
          ? '#78350f'
          : slot.weapon
          ? '#0369a1'
          : '#0f172a';
        ctx.fillRect(slotX - 10, slotY - 10, 20, 20);

        ctx.strokeStyle = isHitFlashing
          ? '#ef4444'
          : isWeaponSelected
          ? '#22d3ee'
          : slot.isFiring
          ? '#38bdf8'
          : '#0284c7';
        ctx.lineWidth = isHitFlashing ? 3 : isWeaponSelected ? 2.5 : slot.isFiring ? 2 : 1;
        if (isHitFlashing) {
          ctx.shadowColor = '#ef4444';
          ctx.shadowBlur = 12;
        } else if (isWeaponSelected) {
          ctx.shadowColor = '#22d3ee';
          ctx.shadowBlur = 8;
        }
        ctx.strokeRect(slotX - 10, slotY - 10, 20, 20);
        ctx.shadowBlur = 0;

        // Turret Barrel (pointing at current aim angle)
        if (slot.weapon) {
          ctx.save();
          ctx.translate(slotX, slotY);
          const localAimAngle = slot.currentAimAngle - (engine.behemoth.heading || 0);
          ctx.rotate((localAimAngle * Math.PI) / 180);
          ctx.fillStyle = slot.weapon.color;
          ctx.fillRect(0, -3, 14, 6);
          ctx.restore();
          // No gunner on the weapon: crossed out in red (amber while the gunner is out with a PDW)
          if (slot.health > 0 && slot.crewState && slot.crewState !== 'manned') {
            ctx.strokeStyle = slot.crewState === 'away' ? '#D6A019' : '#E25A73';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(slotX - 8, slotY - 8); ctx.lineTo(slotX + 8, slotY + 8);
            ctx.moveTo(slotX + 8, slotY - 8); ctx.lineTo(slotX - 8, slotY + 8);
            ctx.stroke();
          }
        }
      }

      // Deck elevator: the hole in the middle of the build grid (no buildings, no walking)
      {
        const g = deckGridGeometry(vW, vH);
        const hx = g.x0 + DECK_HOLE.c0 * g.cw, hy = g.y0 + DECK_HOLE.r0 * g.ch;
        const hw = (DECK_HOLE.c1 - DECK_HOLE.c0 + 1) * g.cw, hh = (DECK_HOLE.r1 - DECK_HOLE.r0 + 1) * g.ch;
        ctx.save();
        ctx.fillStyle = 'rgba(7, 11, 26, 0.9)';
        ctx.fillRect(hx, hy, hw, hh);
        ctx.strokeStyle = 'rgba(196, 219, 230, 0.7)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(hx, hy, hw, hh);
        ctx.strokeStyle = 'rgba(199, 58, 90, 0.9)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(hx + hw / 2, hy + hh / 2, Math.min(hw, hh) * 0.3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Deck buildings on the build grid
      for (const slot of engine.behemoth.buildingSlots) {
        const bPos = getBuildingSlotPosition(slot, { x: 0, y: 0, width: vW, height: vH });
        const b = slot.building;
        const isDestroyed = slot.health <= 0;
        const isStunned = slot.isStunned;
        const isSelected = selectedSlotId === slot.id;

        ctx.save();
        const isHitFlashing = (slot.hitFlashTimer || 0) > 0;
        const catColor = b
          ? b.category === 'housing' ? '#2FC372' : b.category === 'energy' ? '#D6A019' : b.category === 'job' ? '#27C3D4' : '#B877FF'
          : '#334155';
        const fill = isHitFlashing ? 'rgba(199, 58, 90, 0.95)' : isDestroyed ? 'rgba(62, 14, 26, 0.9)' : isStunned ? 'rgba(92, 68, 11, 0.9)' : 'rgba(13, 22, 36, 0.95)';
        // Footprint cells (deck build grid)
        for (const c of bPos.cells) {
          ctx.fillStyle = fill;
          ctx.fillRect(c.x, c.y, c.w, c.h);
          if (b && !isDestroyed) {
            ctx.fillStyle = isStunned ? 'rgba(214, 160, 25, 0.15)' : 'rgba(15, 175, 193, 0.10)';
            ctx.fillRect(c.x + 0.6, c.y + 0.6, c.w - 1.2, c.h - 1.2);
          }
        }
        // Outline only on the footprint's outer edges
        const own = new Set(bPos.cells.map((c) => `${Math.round(c.x * 100)},${Math.round(c.y * 100)}`));
        const has = (x: number, y: number) => own.has(`${Math.round(x * 100)},${Math.round(y * 100)}`);
        ctx.strokeStyle = isHitFlashing || isDestroyed ? '#E25A73' : isStunned ? '#D6A019' : catColor;
        ctx.lineWidth = isHitFlashing ? 1.6 : 0.8;
        if (isHitFlashing) { ctx.shadowColor = '#E25A73'; ctx.shadowBlur = 10; }
        ctx.beginPath();
        for (const c of bPos.cells) {
          if (!has(c.x, c.y - c.h)) { ctx.moveTo(c.x, c.y); ctx.lineTo(c.x + c.w, c.y); }
          if (!has(c.x, c.y + c.h)) { ctx.moveTo(c.x, c.y + c.h); ctx.lineTo(c.x + c.w, c.y + c.h); }
          if (!has(c.x - c.w, c.y)) { ctx.moveTo(c.x, c.y); ctx.lineTo(c.x, c.y + c.h); }
          if (!has(c.x + c.w, c.y)) { ctx.moveTo(c.x + c.w, c.y); ctx.lineTo(c.x + c.w, c.y + c.h); }
        }
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Health mini-bar under the footprint
        if (b && !isDestroyed && bPos.cells.length) {
          const hpRatio = Math.max(0, Math.min(1, slot.health / slot.maxHealth));
          const left = bPos.x - bPos.width / 2;
          const bottom = bPos.y + bPos.height / 2;
          ctx.fillStyle = 'rgba(59, 81, 102, 0.8)';
          ctx.fillRect(left, bottom + 0.6, bPos.width, 1);
          ctx.fillStyle = hpRatio > 0.5 ? '#2FC372' : hpRatio > 0.25 ? '#D6A019' : '#E25A73';
          ctx.fillRect(left, bottom + 0.6, bPos.width * hpRatio, 1);
        }

        // Short label
        ctx.font = 'bold 3.6px monospace';
        ctx.fillStyle = isDestroyed ? '#E25A73' : isStunned ? '#D6A019' : '#C4DBE6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (b) ctx.fillText(b.name.length > 8 ? b.name.slice(0, 8).toUpperCase() : b.name.toUpperCase(), bPos.x, bPos.y);

        // Crew sheltering inside / kits on board
        const shelteredHere = engine.crewAgents.filter((a) => a.status === 'hidden' && a.hiddenInSlotId === slot.id).length;
        if (shelteredHere > 0) {
          ctx.fillStyle = '#2FC372';
          ctx.font = 'bold 3.4px monospace';
          ctx.fillText(`${shelteredHere}`, bPos.x + bPos.width / 2 - 2, bPos.y - bPos.height / 2 + 2.4);
        }
        if (slot.utilities.some((u) => u)) {
          ctx.fillStyle = '#E25A73';
          ctx.beginPath();
          ctx.arc(bPos.x - bPos.width / 2 + 2, bPos.y - bPos.height / 2 + 2, 1, 0, Math.PI * 2);
          ctx.fill();
        }

        // Selection highlight
        if (isSelected) {
          ctx.strokeStyle = '#27C3D4';
          ctx.lineWidth = 1.2;
          ctx.shadowColor = '#27C3D4';
          ctx.shadowBlur = 8;
          ctx.strokeRect(bPos.x - bPos.width / 2 - 1.5, bPos.y - bPos.height / 2 - 1.5, bPos.width + 3, bPos.height + 3);
        }

        ctx.restore();
      }

      // Render Crew Members on Deck (Parented to Ship: translated & rotated with Behemoth)
      for (const agent of engine.crewAgents) {
        // Hidden crew are inside buildings, snatched are carried away off-deck
        if (agent.status === 'hidden' || agent.status === 'snatched') continue;

        ctx.save();
        let speckColor = '#e2e8f0'; // Default slate-white speck
        let speckRadius = 1.2;

        if (agent.status === 'attacking') {
          speckColor = '#fbbf24'; // Attacking with PDW (gold)
          speckRadius = 1.4;
        } else if (agent.status === 'fleeing') {
          speckColor = '#f87171'; // Fleeing from threat (red alert)
          speckRadius = 1.3;
        } else if (agent.status === 'seeking_shelter') {
          speckColor = '#34d399'; // Running toward housing shelter (emerald)
          speckRadius = 1.3;
        }

        ctx.fillStyle = speckColor;
        ctx.beginPath();
        ctx.arc(agent.x, agent.y, speckRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }

      ctx.restore(); // End Behemoth Vessel Deck Rotation

      // Render Snatched Crew Members carried away by flying predators (in world space)
      for (const agent of engine.crewAgents) {
        if (agent.status !== 'snatched') continue;

        const worldPos = deckLocalToWorld(agent.x, agent.y, engine.vesselCenter, engine.behemoth.heading || 0);
        ctx.save();
        // Struggle aura
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.4)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(worldPos.x, worldPos.y, 4, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = '#f43f5e'; // Snatched (bright rose)
        ctx.beginPath();
        ctx.arc(worldPos.x, worldPos.y, 2.0, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }

      // Render Crew PDW Shots / Tracers
      for (const shot of engine.pdwShots) {
        // A bright round travels from the shooter to the aim point over the shot's lifetime, over a fading trace line
        const life = Math.max(0, Math.min(1, shot.lifetime / Math.max(1e-6, shot.maxLifetime))); // 1 = just fired
        const p = 1 - life; // travel progress
        const dx = shot.targetX - shot.sourceX, dy = shot.targetY - shot.sourceY;
        const col = shot.color || '#7dd3fc';
        ctx.save();
        ctx.lineCap = 'round';
        ctx.globalAlpha = 0.35 * life;
        ctx.strokeStyle = col;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(shot.sourceX, shot.sourceY);
        ctx.lineTo(shot.targetX, shot.targetY);
        ctx.stroke();
        // Round (head of the tracer)
        const h0 = Math.max(0, p - 0.3), h1 = Math.min(1, p + 0.05);
        ctx.globalAlpha = 1;
        ctx.shadowColor = col;
        ctx.shadowBlur = 6;
        ctx.strokeStyle = '#e0f7ff';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(shot.sourceX + dx * h0, shot.sourceY + dy * h0);
        ctx.lineTo(shot.sourceX + dx * h1, shot.sourceY + dy * h1);
        ctx.stroke();
        // Muzzle flash right after firing, impact spark at the end
        if (life > 0.7) {
          ctx.fillStyle = '#fde047';
          ctx.beginPath();
          ctx.arc(shot.sourceX, shot.sourceY, 2.2 * life, 0, Math.PI * 2);
          ctx.fill();
        }
        if (p > 0.75) {
          ctx.fillStyle = '#ffffff';
          ctx.globalAlpha = (p - 0.75) * 4;
          ctx.beginPath();
          ctx.arc(shot.targetX, shot.targetY, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 4.5. Render Flying Creatures & Aerial Swarms (OVER THE BOAT)
      for (const creature of engine.creatures) {
        if (creature.isFlying) {
          renderCreature(creature, true);
        }
      }

      // 4.6. Render Navigation Route & Waypoints (World Overlay)
      const wps = engine.behemoth.waypoints;
      const pts = engine.behemoth.pathPoints;
      const isReversing = engine.behemoth.isReversing;

      if (wps.length > 0 || pts.length > 0) {
        // Draw navigation line starting directly from Behemoth's nose (bow) or stern
        ctx.save();
        ctx.beginPath();
        const startPt = isReversing ? engine.getSternPosition() : engine.getBowPosition();
        ctx.moveTo(startPt.x, startPt.y);

        if (pts.length > 0) {
          for (let i = 0; i < pts.length; i++) {
            ctx.lineTo(pts[i].x, pts[i].y);
          }
        } else if (wps.length > 0) {
          for (let i = 0; i < wps.length; i++) {
            ctx.lineTo(wps[i].x, wps[i].y);
          }
        }

        // Glowing path effect
        ctx.strokeStyle = isReversing ? 'rgba(245, 158, 11, 0.25)' : 'rgba(6, 182, 212, 0.25)';
        ctx.lineWidth = 6;
        ctx.stroke();

        ctx.strokeStyle = isReversing ? '#f59e0b' : '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash(isReversing ? [4, 4] : [6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // Draw Waypoint Markers
        ctx.save();
        wps.forEach((wp, idx) => {
          const isFinal = idx === wps.length - 1;
          const isCurrentTarget = idx === 0;

          // Arrival Threshold Radius zone (5-10 units / 35px)
          ctx.beginPath();
          ctx.arc(wp.x, wp.y, ARRIVAL_THRESHOLD_RADIUS, 0, Math.PI * 2);
          ctx.fillStyle = isCurrentTarget
            ? isReversing ? 'rgba(245, 158, 11, 0.08)' : 'rgba(56, 189, 248, 0.08)'
            : 'rgba(100, 116, 139, 0.04)';
          ctx.fill();
          ctx.strokeStyle = isCurrentTarget
            ? isReversing ? 'rgba(245, 158, 11, 0.45)' : 'rgba(56, 189, 248, 0.45)'
            : 'rgba(100, 116, 139, 0.25)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 4]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Outer beacon ring
          ctx.beginPath();
          ctx.arc(wp.x, wp.y, isFinal ? 10 : 7, 0, Math.PI * 2);
          ctx.fillStyle = isFinal ? 'rgba(245, 158, 11, 0.25)' : 'rgba(56, 189, 248, 0.2)';
          ctx.fill();
          ctx.strokeStyle = isFinal ? '#f59e0b' : '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          // Center diamond
          ctx.beginPath();
          const r = isFinal ? 5 : 3.5;
          ctx.moveTo(wp.x, wp.y - r);
          ctx.lineTo(wp.x + r, wp.y);
          ctx.lineTo(wp.x, wp.y + r);
          ctx.lineTo(wp.x - r, wp.y);
          ctx.closePath();
          ctx.fillStyle = isFinal ? '#fbbf24' : '#0284c7';
          ctx.fill();

          // WP badge label
          ctx.font = 'bold 9px monospace';
          ctx.fillStyle = isFinal ? '#fef08a' : '#bae6fd';
          const wpLabel = isFinal ? `WP ${idx + 1} (END)` : `WP ${idx + 1}`;
          ctx.fillText(wpLabel, wp.x + 9, wp.y - 5);
        });
        ctx.restore();
      }

      ctx.restore(); // End Camera Transform

      if (stormMix > 0.01) {
        // Storm: sparse rain streaks over the view (screen space, slight wind slant)
        ctx.save();
        ctx.strokeStyle = `rgba(200, 214, 222, ${0.28 * stormMix})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        const len = Math.max(10, height * 0.018);
        const slant = 0.25;
        for (const d of rainSeeds) {
          const y = ((((d.y + tNow * 0.9 * d.v) % 1) + 1) % 1) * (height + len) - len;
          const x = ((((d.x + (y / height) * slant * 0.1) % 1) + 1) % 1) * width;
          ctx.moveTo(x, y);
          ctx.lineTo(x - len * slant, y + len);
        }
        ctx.stroke();
        ctx.restore();
      }

      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [engine, selectedCreatureId, selectedSlotId]);

  const addWaypointFromClientPos = (clientX: number, clientY: number, shiftKey: boolean) => {
    isDraggingCameraRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const clickX = (clientX - rect.left) * scaleX;
    const clickY = (clientY - rect.top) * scaleY;

    // Convert screen click to world coordinates
    const clickWorldX = (clickX - canvas.width / 2) / zoomRef.current + cameraRef.current.x;
    const clickWorldY = (clickY - canvas.height / 2) / zoomRef.current + cameraRef.current.y;

    addWaypointAtWorld(clickWorldX, clickWorldY, shiftKey);
  };

  /** Shared by the 2D canvas and the 3D view: N-hold appends, Shift+N rebuilds the route. */
  const addWaypointAtWorld = (clickWorldX: number, clickWorldY: number, shiftKey: boolean) => {
    const isShift = shiftKey || isShiftPressedRef.current;
    if (isShift) {
      // Holding Shift + N: Rebuild route!
      // First click overrides existing waypoints with a new route; subsequent clicks in this hold append
      const isFirst = !hasOverriddenInThisHoldRef.current;
      hasOverriddenInThisHoldRef.current = true;
      engine.addWaypoint({ x: clickWorldX, y: clickWorldY }, isFirst);
    } else {
      // Plain N-hold: Append waypoint onto existing route
      hasOverriddenInThisHoldRef.current = false;
      engine.addWaypoint({ x: clickWorldX, y: clickWorldY }, false);
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    isDraggingCameraRef.current = false;

    // A. If holding N (or W fallback): place waypoint along route
    if (isHoldingNRef.current) {
      addWaypointFromClientPos(e.clientX, e.clientY, e.shiftKey);
      return;
    }

    if (e.button !== 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const clickX = (e.clientX - rect.left) * scaleX;
    const clickY = (e.clientY - rect.top) * scaleY;

    // Convert screen click to world coordinates
    const clickWorldX = (clickX - canvas.width / 2) / zoomRef.current + cameraRef.current.x;
    const clickWorldY = (clickY - canvas.height / 2) / zoomRef.current + cameraRef.current.y;

    // Convert clickWorld to vessel local coordinates for accurate deck selection
    const vW = engine.vesselCenter.width;
    const vH = engine.vesselCenter.height;
    const local = worldToDeckLocal(clickWorldX, clickWorldY, engine.vesselCenter, engine.behemoth.heading);

    // 1. Check click on weapon mount slots on deck (and their firing gizmos) FIRST
    // Prevents flying/swimming creatures near the hull from hijacking weapon slot selection
    for (const slot of engine.behemoth.slots) {
      const { x: slotX, y: slotY } = weaponSlotLocalPose(slot, vW);
      if (Math.abs(local.x - slotX) <= 14 && Math.abs(local.y - slotY) <= 14) {
        if (onSelectSlotId) onSelectSlotId(slot.id);
        if (onSelectSlot) onSelectSlot(slot);
        return;
      }
    }

    // 2. Check click on non-combat building slots on deck
    for (const slot of engine.behemoth.buildingSlots) {
      const bPos = getBuildingSlotPosition(slot, { x: 0, y: 0, width: vW, height: vH });
      if (bPos.cells.some((c) => local.x >= c.x - 1.5 && local.x <= c.x + c.w + 1.5 && local.y >= c.y - 1.5 && local.y <= c.y + c.h + 1.5)) {
        if (onSelectSlotId) onSelectSlotId(slot.id);
        if (onSelectSlot) onSelectSlot({ id: slot.id } as any);
        return;
      }
    }

    // 3. Check click on creatures (flying or aquatic)
    for (const c of engine.creatures) {
      const d = Math.hypot(c.x - clickWorldX, c.y - clickWorldY);
      if (d <= c.radius + 15) {
        if (onSelectCreature) onSelectCreature(c);
        return;
      }
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    // Release focus from any input/slider/button so tactical shortcuts remain responsive
    if (document.activeElement && (document.activeElement as HTMLElement).blur) {
      (document.activeElement as HTMLElement).blur();
    }
    // When in waypoint mode (holding N), clicks place waypoints and NEVER drag the camera
    if (isHoldingNRef.current) {
      isDraggingCameraRef.current = false;
      if (e.button === 2) {
        addWaypointFromClientPos(e.clientX, e.clientY, e.shiftKey);
      }
      return;
    }
    if (e.button === 2) {
      // RMB drag camera pan cancels snap-lerp
      isSnapLerpingToShipRef.current = false;
      isDraggingCameraRef.current = true;
      dragStartRef.current = { x: e.clientX, y: e.clientY };
      cameraStartRef.current = { ...cameraRef.current };
    } else {
      isDraggingCameraRef.current = false;
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDraggingCameraRef.current) return;
    // Guard against lost mouseup: verify RMB is actively held down and not in waypoint mode
    if (isHoldingNRef.current || (e.buttons & 2) === 0) {
      isDraggingCameraRef.current = false;
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const dx = (e.clientX - dragStartRef.current.x) * scaleX;
    const dy = (e.clientY - dragStartRef.current.y) * scaleY;
    cameraRef.current.x = cameraStartRef.current.x - dx / zoomRef.current;
    cameraRef.current.y = cameraStartRef.current.y - dy / zoomRef.current;
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 2 || (e.buttons & 2) === 0) {
      isDraggingCameraRef.current = false;
    }
  };

  const activeThreatDefId = engine.creatures.length > 0 ? engine.creatures[0].defId : null;
  const activeThreatTierId = engine.creatures.length > 0 ? (engine.creatures[0].swarmTierId ?? null) : null;
  const primarySlot = engine.behemoth.slots.find((s) => s.weapon !== null);
  const primaryWeapon = primarySlot?.weapon;

  const activeBenchmarkDefId = engine.benchmarkTargetDefId || activeThreatDefId || (creatures && creatures.length > 0 ? creatures[0].id : null);
  const activeCreatureDef = creatures?.find((c) => c.id === activeBenchmarkDefId);
  let benchmarkTheoTtk: number | null = null;
  if (primaryWeapon && activeCreatureDef) {
    const ana = calculateAnalyticalTTK(primaryWeapon, activeCreatureDef, 'theoretical');
    benchmarkTheoTtk = ana.timeToKillSeconds;
  }

  // Live Crew Status & Average Health calculations
  const totalCrew = engine.behemoth.crew;
  const maxCrew = engine.behemoth.maxCrew;
  const shelteredCrew = engine.crewAgents.filter((a) => a.status === 'hidden').length;
  const activeDeckCrew = engine.crewAgents.filter((a) => a.status !== 'hidden' && a.status !== 'snatched').length;
  const snatchedCrew = engine.crewAgents.filter((a) => a.status === 'snatched').length;

  const livingAgents = engine.crewAgents.filter((a) => a.hp > 0);
  const maxCrewMemberHp = engine.behemoth.crewMemberHp || 10;
  const avgCrewHp = livingAgents.length > 0
    ? livingAgents.reduce((sum, a) => sum + a.hp, 0) / livingAgents.length
    : maxCrewMemberHp;
  const avgCrewHpPercent = Math.max(0, Math.min(100, (avgCrewHp / maxCrewMemberHp) * 100));

  return (
    <div className="relative w-full h-full flex items-center justify-center bg-slate-950 overflow-hidden">
      {/* Top Controls Stack: Tiles & Measurements (Above), Attacking Threat Creature Selection (Below) */}
      <div className="absolute top-2 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center gap-1.5 max-w-[calc(100vw-32px)]">
        {/* Row 1: World Tiles Toolbar + In-Game Measurements Bar side-by-side */}
        <div className="flex items-center gap-2 max-w-full overflow-x-auto scrollbar-none pointer-events-auto">
          {/* 2D / 3D view toggle */}
          <div className="flex items-center gap-1 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md px-2 py-1 rounded-xl shadow-2xl font-mono text-[10px] whitespace-nowrap">
            {(['2D', '3D'] as const).map((m) => {
              const active = (m === '3D') === view3D;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => toggleView3D(m === '3D')}
                  className={`px-2 py-0.5 rounded border transition-all ${
                    active ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 font-bold' : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                  }`}
                  title={m === '3D' ? '3D view (same simulation, low-poly renderer). Drag to orbit, right-drag to pan, wheel to zoom.' : 'Top-down 2D canvas'}
                >
                  {m}
                </button>
              );
            })}
            {view3D && (
              <button
                type="button"
                onClick={() => setFollow3D((v) => !v)}
                className={`px-2 py-0.5 rounded border transition-all ${
                  follow3D ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 font-bold' : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                }`}
                title="Camera follows the Behemoth"
              >
                Follow
              </button>
            )}
            {view3D && (
              <>
                <button
                  type="button"
                  onClick={toggleIslands}
                  className={`px-2 py-0.5 rounded border transition-all ${
                    islandsOn ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 font-bold' : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
                  }`}
                  title="Procedural islands (WorldGen islands + biomes, 10x10 tiles of 2.5 km around the start tile). Visual only: no collision."
                >
                  Islands
                </button>
                {islandsOn && (
                  <span className="flex items-center gap-0.5 text-slate-400" title="WorldGen map index (same index = same islands as the original map)">
                    <button type="button" onClick={() => changeIslandMap(islandMap - 1)} className="px-1 rounded border border-slate-800 bg-slate-900 hover:text-slate-200">−</button>
                    <input
                      type="number"
                      min={0}
                      value={islandMap}
                      onChange={(e) => changeIslandMap(Number(e.target.value))}
                      onKeyDown={(e) => e.stopPropagation()}
                      className="w-10 bg-slate-900 border border-slate-800 rounded px-1 text-center text-slate-200 [appearance:textfield]"
                    />
                    <button type="button" onClick={() => changeIslandMap(islandMap + 1)} className="px-1 rounded border border-slate-800 bg-slate-900 hover:text-slate-200">+</button>
                  </span>
                )}
              </>
            )}
          </div>

          {/* World Tiles Toolbar */}
          <div className="flex items-center gap-1.5 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md px-3 py-1 rounded-xl shadow-2xl font-mono text-[10px] whitespace-nowrap">
            <span className="text-slate-400 font-bold flex items-center gap-1 mr-1">
              <Compass className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">TILES:</span>
            </span>

            <button
              type="button"
              onClick={() => setShowWorldTiles(!showWorldTiles)}
              className={`px-2 py-0.5 rounded border transition-all ${
                showWorldTiles
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 font-bold shadow-[0_0_10px_rgba(6,182,212,0.2)]'
                  : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title={`Toggle World Tiles ${KM_PER_TILE} km Grid (${(METERS_PER_TILE * 100).toLocaleString()} Game Units per side)`}
            >
              # Tiles ({KM_PER_TILE} km)
            </button>

            <button
              type="button"
              onClick={() => setShowSubGrid(!showSubGrid)}
              className={`px-2 py-0.5 rounded border transition-all ${
                showSubGrid
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 font-bold'
                  : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title={`Toggle Sub-Grid Quadrants (${(METERS_PER_TILE/3).toFixed(0)} m)`}
            >
              + Sub ({(METERS_PER_TILE / 3).toFixed(0)} m)
            </button>

            <button
              type="button"
              onClick={() => setShowRangeRings(!showRangeRings)}
              className={`px-2 py-0.5 rounded border transition-all ${
                showRangeRings
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300 font-bold'
                  : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title="Toggle Calibrated Range Rings (250m, 500m Behemoth, 1.0km, 1.5km, 2.0km Leviarch Aggro)"
            >
              ◎ Rings
            </button>

            <button
              type="button"
              onClick={() => setShowUnrealUnits(!showUnrealUnits)}
              className={`px-2 py-0.5 rounded border transition-all ${
                showUnrealUnits
                  ? 'bg-purple-500/20 border-purple-500/50 text-purple-300 font-bold'
                  : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title="Toggle Unreal Engine Units Display (1 UU = 1 cm)"
            >
              UE (cm)
            </button>
          </div>

          {/* In-Game Measurements Bar (Right next to tiles toolbar) */}
          <div className="flex items-center gap-2.5 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md px-3 py-1 rounded-xl shadow-2xl font-mono text-[10px] text-slate-300 whitespace-nowrap">
            <span className="text-[10px] text-cyan-400 font-bold flex items-center gap-1">
              <Compass className="w-3 h-3 text-cyan-400" />
              <span>MEASUREMENTS:</span>
            </span>
            <div className="flex items-center gap-2 text-slate-400 border-l border-slate-800/80 pl-2">
              <span>Tile: <strong className="text-slate-200">{KM_PER_TILE} km ({METERS_PER_TILE / 10}k UU)</strong></span>
              <span>Behemoth: <strong className="text-amber-300">{BEHEMOTH_LENGTH_METERS} m</strong></span>
              <span>1 kt: <strong className="text-emerald-300">8.25 m/s</strong></span>
            </div>
            {/* Radar zoom (mouse wheel works too) */}
            <div className="flex items-center gap-1 border-l border-slate-800/80 pl-2">
              <span className="text-slate-400">Zoom</span>
              <button type="button" onClick={() => setZoom(zoom / 1.25)} className="px-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800" title="Zoom out (mouse wheel)">−</button>
              <button type="button" onClick={() => setZoom(0.5)} className="w-9 text-center text-slate-200 font-bold hover:text-cyan-300" title="Reset zoom to 50%">{Math.round(zoom * 100)}%</button>
              <button type="button" onClick={() => setZoom(zoom * 1.25)} className="px-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800" title="Zoom in (mouse wheel)">+</button>
            </div>
            {/* Visual scale ruler */}
            <div className="hidden xl:flex items-center gap-2.5 border-l border-slate-800/80 pl-2">
              <div className="flex flex-col items-center">
                <div className="w-[50px] h-1 bg-cyan-500/60 rounded border border-cyan-400/80 relative">
                  <div className="absolute left-0 top-0 bottom-0 w-[1px] bg-cyan-300 h-2 -translate-y-0.5" />
                  <div className="absolute right-0 top-0 bottom-0 w-[1px] bg-cyan-300 h-2 -translate-y-0.5" />
                </div>
                <span className="text-[10px] text-cyan-400 mt-0.5 leading-none">250m</span>
              </div>
              <div className="flex flex-col items-center">
                <div className="w-[90px] h-1 bg-cyan-500/40 rounded border border-cyan-400/60 relative">
                  <div className="absolute left-0 top-0 bottom-0 w-[1px] bg-cyan-300 h-2 -translate-y-0.5" />
                  <div className="absolute right-0 top-0 bottom-0 w-[1px] bg-cyan-300 h-2 -translate-y-0.5" />
                </div>
                <span className="text-[10px] text-cyan-400 mt-0.5 leading-none">500m (50k UU)</span>
              </div>
            </div>
          </div>
        </div>

        {/* Live creatures: aggression state, target and manual aggression slider */}
        {(engine.creatures.some((c) => !c.fleetId) || (engine.fleets?.fleets.length ?? 0) > 0) && onSetCreatureAggression && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-2 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md px-3 py-1.5 rounded-xl shadow-2xl max-w-full">
            {engine.fleets?.fleets.map((fl) => {
              const st = fl.aggressionState;
              const stColor = st === 'pursue' ? 'text-rose-400' : st === 'neutral' ? 'text-amber-300' : 'text-sky-300';
              const ships = engine.creatures.filter((c) => c.fleetId === fl.id && c.fleetRole === 'ship' && c.hp > 0).length;
              const tgt = fl.targetKind === 'behemoth'
                ? 'Behemoth'
                : fl.targetKind === 'creature'
                ? (engine.creatures.find((o) => o.id === fl.targetCreatureId)?.name ?? '—')
                : '—';
              return (
                <div key={fl.id} className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-lg px-2 py-0.5 text-[10px] font-mono">
                  <span className="w-2 h-2 rotate-45" style={{ backgroundColor: fl.color }} />
                  <span className="text-slate-200 font-bold">{fl.name}</span>
                  <span className="text-slate-400">{ships}/{fl.initialShips} ships</span>
                  <span className={`${stColor} font-bold uppercase`}>{st}</span>
                  <span className="text-slate-500">→ {tgt}</span>
                  {onSetFleetAggression && (
                    <input
                      type="range" min="0" max="100" step="1" value={Math.round(fl.aggression)}
                      onChange={(e) => onSetFleetAggression(fl.id, Number(e.target.value))}
                      className="w-16 h-0.5 accent-rose-400" title="Fleet aggression meter (manual override)"
                    />
                  )}
                  <span className="text-slate-300 w-7 text-right">{Math.round(fl.aggression)}%</span>
                </div>
              );
            })}
            {engine.creatures.filter((c) => !c.fleetId).map((cr) => {
              const st = cr.aggressionState ?? 'pursue';
              const stColor = st === 'pursue' ? 'text-rose-400' : st === 'neutral' ? 'text-amber-300' : 'text-sky-300';
              const tgt = cr.targetKind === 'behemoth'
                ? 'Behemoth'
                : cr.targetKind === 'creature'
                ? (engine.creatures.find((o) => o.id === cr.targetCreatureId)?.name ?? '—')
                : '—';
              return (
                <div key={cr.id} className="flex items-center gap-1.5 bg-slate-900 border border-slate-800 rounded-lg px-2 py-0.5 text-[10px] font-mono">
                  {creaturePortrait(cr.defId)
                    ? <GamePortrait src={creaturePortrait(cr.defId)!} alt={cr.name} size={18} hostile contain imgStyle={creaturePortraitFraming(cr.defId)} />
                    : <span className="w-2 h-2 rounded-full" style={{ backgroundColor: cr.color }} />}
                  <span className="text-slate-200 font-bold">{cr.name}</span>
                  <span className={`${stColor} font-bold uppercase`}>{st}</span>
                  <span className="text-slate-500">→ {tgt}</span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    value={Math.round(cr.aggression)}
                    onChange={(e) => onSetCreatureAggression(cr.id, Number(e.target.value))}
                    className="w-16 h-0.5 accent-rose-400"
                    title="Aggression meter (manual override)"
                  />
                  <span className="text-slate-300 w-7 text-right">{Math.round(cr.aggression)}%</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Fold toggle for the enemy spawner bars + Despawn All */}
        {((fleetSpecies && fleetSpecies.length > 0 && onSpawnFleet) || (creatures && creatures.length > 0 && onSpawnCreature)) && (
          <div className="pointer-events-auto self-center flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleEnemyBars}
              className="g-btn g-btn-muted px-3 py-0.5 text-[10px] [--g-chamfer:4px]"
              title={enemyBarsFolded ? 'Show the creature and fleet spawn bars' : 'Hide the spawn bars (enemies already in battle stay)'}
            >
              {enemyBarsFolded ? '▸ SPAWN ENEMIES' : '▾ HIDE SPAWN BARS'}
            </button>
            <button
              type="button"
              onClick={() => { engine.despawnEnemies(); setDespawnTick((n) => n + 1); }}
              disabled={engine.creatures.length === 0 && engine.fleets.fleets.length === 0}
              className="g-btn g-btn-crimson px-3 py-0.5 text-[10px] [--g-chamfer:4px] disabled:opacity-40"
              title="Instantly remove every fleet and every creature hostile to the ship"
            >
              DESPAWN ALL
            </button>
          </div>
        )}

        {/* Fleet spawner: species + faction */}
        {!enemyBarsFolded && fleetSpecies && fleetSpecies.length > 0 && onSpawnFleet && (
          <div className="pointer-events-auto flex items-center gap-2 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md px-4 py-1.5 rounded-xl shadow-2xl max-w-full overflow-x-auto scrollbar-none">
            <span className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-wider whitespace-nowrap">FLEET:</span>
            {fleetSpecies.map((sp) => {
              const facs = (fleetFactions || []).filter((f) => f.speciesId === sp.id);
              const chosen = fleetFactionChoice[sp.id] ?? facs[0]?.id;
              return (
                <div key={sp.id} className="flex items-center gap-0.5 bg-slate-900 border border-slate-800 rounded-lg p-0.5">
                  <button
                    onClick={() => onSpawnFleet(sp.id, chosen, false)}
                    className="px-2 py-1 rounded text-xs font-mono font-bold flex items-center gap-1.5 hover:bg-slate-800 text-slate-300 whitespace-nowrap"
                    title={`Spawn a ${sp.name} fleet (replaces current threats)`}
                  >
                    <span className="w-2 h-2 rotate-45" style={{ backgroundColor: (facs.find((f) => f.id === chosen)?.color) || sp.color }} />
                    {sp.name}
                  </button>
                  {facs.length > 1 && (
                    <select
                      value={chosen}
                      onChange={(e) => setFleetFactionChoice((prev) => ({ ...prev, [sp.id]: e.target.value }))}
                      className="bg-slate-900 border border-slate-700 rounded text-[10px] font-mono text-slate-300 px-1 py-0.5"
                      title="Faction"
                    >
                      {facs.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => onSpawnFleet(sp.id, chosen, true)}
                    className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border border-slate-700 text-slate-300 hover:bg-slate-800"
                    title={`Add a ${sp.name} fleet alongside the current threats`}
                  >
                    +
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* Overdrive cost: engine draw and production powered down */}
        {engine.overdrivePowerDrawNow() > 0 && (
          <div className="pointer-events-none flex gap-1.5 text-[10px] font-mono">
            <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-violet-700/60 text-violet-300">
              OVERDRIVE −{Math.round(engine.overdrivePowerDrawNow())} kW
              {engine.divertedBuildings > 0 ? ` · ${engine.divertedBuildings} production building${engine.divertedBuildings > 1 ? 's' : ''} powered down` : ''}
              {engine.behemoth.accumulatorCharge < 100 ? ` · accumulator ${Math.round(engine.behemoth.accumulatorCharge)}%` : ''}
            </span>
          </div>
        )}

        {/* Deck events + Behemoth status effects from fleets */}
        {engine.fleets && (engine.fleets.deckEvents.length > 0 || (engine.behemoth.slowTimer ?? 0) > 0 || (engine.behemoth.pacifyTimer ?? 0) > 0 || (engine.behemoth.engineHp ?? 1) < (engine.behemoth.maxEngineHp ?? 0)) && (
          <div className="pointer-events-none flex flex-col items-center gap-1">
            <div className="flex gap-1.5 text-[10px] font-mono">
              {(engine.behemoth.engineHp ?? 0) < (engine.behemoth.maxEngineHp ?? 0) && (
                <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-amber-700/60 text-amber-300">
                  ENGINE {Math.round(engine.behemoth.engineHp ?? 0)}/{engine.behemoth.maxEngineHp} · speed ×{engine.fleets.speedMultiplier().toFixed(2)}
                </span>
              )}
              {(engine.behemoth.slowTimer ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-sky-700/60 text-sky-300">SLOWED −{Math.round(engine.behemoth.slowPct ?? 0)}% · {(engine.behemoth.slowTimer ?? 0).toFixed(1)}s</span>
              )}
              {(engine.behemoth.pacifyTimer ?? 0) > 0 && (
                <span className="px-2 py-0.5 rounded bg-slate-900/90 border border-violet-700/60 text-violet-300">WEAPONS PACIFIED · {(engine.behemoth.pacifyTimer ?? 0).toFixed(1)}s</span>
              )}
            </div>
            {engine.fleets.deckEvents.slice(0, 3).map((ev) => (
              <div key={ev.id} className="px-3 py-1 rounded-lg bg-rose-950/85 border border-rose-700/60 text-rose-100 text-[11px] font-mono shadow-lg">
                ⚠ {ev.text}
              </div>
            ))}
          </div>
        )}

        {/* Attacking Threat Creature Selection Bar (Positioned directly under Tiles) */}
        {!enemyBarsFolded && creatures && creatures.length > 0 && onSpawnCreature && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-2 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md px-4 py-1.5 rounded-xl shadow-2xl max-w-full">
            <span className="text-[10px] font-mono font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap">
              <Target className="w-3.5 h-3.5 text-rose-400" />
              ATTACKING THREAT:
            </span>
            {/* Wraps onto more rows instead of scrolling sideways, so every spawn option (incl. swarm tiers) stays visible */}
            <div className="flex flex-wrap items-center gap-1.5">
              {creatures.map((c) => {
                const isCurrentActive = activeThreatDefId === c.id;
                return (
                  <div key={c.id} className="flex flex-wrap items-center gap-0.5 bg-slate-900 border border-slate-800 rounded-lg p-0.5">
                    <button
                      onClick={() => onSpawnCreature(c.id)}
                      className={`px-2 py-1 rounded text-xs font-mono font-bold flex items-center gap-1.5 transition-all whitespace-nowrap ${
                        isCurrentActive && !activeThreatTierId
                          ? 'bg-rose-500 text-slate-950 shadow-md shadow-rose-500/30'
                          : 'hover:bg-slate-800 text-slate-300'
                      }`}
                      title={`Spawn single ${c.name}${c.swarmTierName ? ` (${c.swarmTierName})` : ''} to attack the Behemoth`}
                    >
                      {creaturePortrait(c.id)
                        ? <GamePortrait src={creaturePortrait(c.id)!} alt={c.name} size={20} hostile contain imgStyle={creaturePortraitFraming(c.id)} />
                        : <span className="w-2 h-2 rounded-full" style={{ backgroundColor: c.iconColor }} />}
                      <span>{c.name}</span>
                      {c.quantity > 1 && (c.swarmTiers ?? []).length > 0 && (
                        <span className="text-[10px] opacity-70">{c.swarmTierName ?? 'Default'} {c.waveCount ?? 1}×{c.quantity}</span>
                      )}
                    </button>
                    {/* Swarm tiers: smaller / earlier encounters of the same swarm (units per wave from the tier) */}
                    {c.quantity > 1 && (c.swarmTiers ?? []).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSpawnCreature(c.id, false, t.id);
                        }}
                        className={`px-2 py-1 rounded text-xs font-mono font-bold flex items-center gap-1.5 transition-all whitespace-nowrap border ${
                          isCurrentActive && activeThreatTierId === t.id
                            ? 'bg-rose-500 text-slate-950 border-rose-400 shadow-md shadow-rose-500/30'
                            : 'border-slate-700 text-slate-300 hover:bg-slate-800'
                        }`}
                        title={`Spawn ${c.name} as a ${t.name}: ${t.waveCount ?? c.waveCount ?? 1} × ${t.quantity} units (replaces current threats)`}
                      >
                        {creaturePortrait(c.id)
                          ? <GamePortrait src={creaturePortrait(c.id)!} alt={t.name} size={20} hostile contain imgStyle={creaturePortraitFraming(c.id)} />
                          : <span className="w-2 h-2 rounded-full" style={{ backgroundColor: c.iconColor }} />}
                        <span>{t.name}</span>
                        <span className="text-[10px] opacity-70">{t.waveCount ?? c.waveCount ?? 1}×{t.quantity}</span>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSpawnCreature(c.id, true);
                      }}
                      className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border border-slate-700 text-slate-300 hover:bg-slate-800 transition-all"
                      title={`Add another ${c.name} without removing the others (for creature-vs-creature fights)`}
                    >
                      +
                    </button>
                    {onToggleCreatureFlying && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCreatureFlying(c.id);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border transition-all whitespace-nowrap ${
                          c.isFlying
                            ? 'bg-amber-950/80 border-amber-500/60 text-amber-300 hover:bg-amber-900/80'
                            : 'bg-sky-950/80 border-sky-500/60 text-sky-300 hover:bg-sky-900/80'
                        }`}
                        title={`Click to switch locomotion: Currently ${c.isFlying ? 'FLYING (Renders over boat)' : 'NON-FLYING (Renders under water)'}`}
                      >
                        {c.isFlying ? '🦅 Fly' : '🌊 Water'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>



      {/* 2. LEFT COLUMN: Crew Actions, Amount, and Average Health */}
      <div className="absolute top-14 left-4 z-20 pointer-events-auto flex flex-col gap-2.5 w-56 sm:w-60 md:w-64 max-h-[calc(100%-75px)] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-700 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md p-3 rounded-xl shadow-2xl">
        <div className="g-strip -mx-3 -mt-3 px-3 py-1.5 flex items-center justify-between border-b border-slate-800">
          <span className="text-[11px] font-semibold text-cyan-400 uppercase tracking-wider flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-cyan-400" />
            {crewPanelFolded ? 'BEHEMOTH' : 'CREW'}
          </span>
          <span
            className={`ml-auto text-[10px] font-mono font-bold px-1.5 py-0.2 uppercase border ${
              engine.behemoth.inCombat ? 'text-rose-300 bg-rose-950/80 border-rose-500/40' : 'text-cyan-300 bg-cyan-950/80 border-cyan-500/40'
            }`}
            title="Combat = a creature hostile to the ship is hunting it. Crew then hide in their housing, run around the deck, or fight if armed and engaged."
          >
            {engine.behemoth.inCombat ? 'Combat' : 'Calm'}
          </span>
          {engine.behemoth.dangerousEvent === 'storm' && (
            <span
              className="ml-1 text-[10px] font-mono font-bold px-1.5 py-0.2 uppercase border text-violet-300 bg-violet-950/80 border-violet-500/40"
              title="Storm: crew with housing shelter there, crew without housing run around the deck. Armed crew in combat: see Tuning → Crew → Dangerous Events."
            >
              Storm
            </span>
          )}
          {onOpenCrewManagement && (
            <button
              type="button"
              onClick={onOpenCrewManagement}
              className="g-btn px-1.5 py-0.5 text-[10px] ml-1 shrink-0 [--g-chamfer:4px]"
              title="Open Crew Management (housing, workplaces, health, Engage in Combat)"
            >
              Manage
            </button>
          )}
          <button
            type="button"
            onClick={toggleCrewPanel}
            className="p-0.5 rounded text-slate-400 hover:text-cyan-300 hover:bg-slate-800 transition-colors shrink-0 ml-1"
            title={crewPanelFolded ? 'Expand Behemoth controls' : 'Fold Behemoth controls (crew, speed, benchmark)'}
          >
            {crewPanelFolded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        </div>

        {!crewPanelFolded && (<>
        {/* Crew behaviour (Dec 2026): no stance buttons. Calm: wander. Combat: housed crew hide, unhoused run,
            crew armed with a Personal Defence Kit charge and engaged (Crew Management) fight. */}
        {(() => {
          const ag = engine.crewAgents;
          const armed = ag.filter((a) => a.engaged).length;
          const hiding = ag.filter((a) => a.status === 'hidden' || a.status === 'seeking_shelter').length;
          const running = ag.filter((a) => a.status === 'fleeing').length;
          return (
            <div className="grid grid-cols-3 gap-1 font-mono text-[10px] text-center">
              <div className="bg-slate-900/60 border border-slate-800 py-1" title="Armed with a kit charge and engaged in combat">
                <div className="text-rose-300 font-bold text-xs">{armed}</div><div className="text-slate-400 uppercase">Armed</div>
              </div>
              <div className="bg-slate-900/60 border border-slate-800 py-1" title="Hiding in (or running to) their housing">
                <div className="text-emerald-300 font-bold text-xs">{hiding}</div><div className="text-slate-400 uppercase">Hiding</div>
              </div>
              <div className="bg-slate-900/60 border border-slate-800 py-1" title="Running around the deck (unhoused during combat)">
                <div className="text-amber-300 font-bold text-xs">{running}</div><div className="text-slate-400 uppercase">Running</div>
              </div>
            </div>
          );
        })()}

        {/* Crew Amount and Average Health (Moved below actions) */}
        <div className="pt-2 border-t border-slate-800/80 flex flex-col gap-2 font-mono text-[11px]">
          {/* Crew Amount */}
          <div className="flex flex-col gap-1 bg-slate-900/60 p-2 rounded-lg border border-slate-800/50">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-semibold text-[10px] uppercase">Crew Amount:</span>
              <span className="text-cyan-300 font-bold">
                {totalCrew} <span className="text-slate-500 font-normal">/ {maxCrew}</span>
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-400 pt-0.5">
              <span>Deck: <strong className="text-sky-300">{activeDeckCrew}</strong></span>
              <span>Sheltered: <strong className="text-emerald-300">{shelteredCrew}</strong></span>
              {snatchedCrew > 0 && (
                <span>Snatched: <strong className="text-rose-400">{snatchedCrew}</strong></span>
              )}
            </div>
          </div>

          {/* Average Crew Health */}
          <div className="flex flex-col gap-1 bg-slate-900/60 p-2 rounded-lg border border-slate-800/50">
            <div className="flex items-center justify-between">
              <span className="text-slate-400 font-semibold text-[10px] uppercase flex items-center gap-1">
                <Heart className="w-3 h-3 text-rose-400 fill-rose-400/30" />
                Avg Health:
              </span>
              <span className={`font-bold ${
                avgCrewHpPercent > 66 ? 'text-emerald-400' : avgCrewHpPercent > 33 ? 'text-amber-400' : 'text-rose-400'
              }`}>
                {avgCrewHp.toFixed(1)} / {maxCrewMemberHp} HP
              </span>
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-300 rounded-full ${
                  avgCrewHpPercent > 66 ? 'bg-emerald-500' : avgCrewHpPercent > 33 ? 'bg-amber-500' : 'bg-rose-500'
                }`}
                style={{ width: `${avgCrewHpPercent}%` }}
              />
            </div>
          </div>
        </div>


        {/* 3. Behemoth Navigation Speed & Gear Controls */}
        <div className="pt-2 border-t border-slate-800/80 flex flex-col gap-1.5 font-mono text-[11px]">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Gauge className="w-3.5 h-3.5 text-amber-400" />
              VESSEL SPEED
            </span>
            <div className="flex items-center gap-1.5">
              {/* Full Stop button */}
              <button
                type="button"
                onClick={() => engine.fullStop()}
                className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-300 font-bold text-[10px] transition-all"
                title="Full Stop (Hotkey: F) - Stop all engines and clear route"
              >
                STOP [F]
              </button>

              {/* Gear Selector: Forward / Reverse Mode */}
              <div className="flex items-center rounded bg-slate-900 border border-slate-700/80 p-0.5 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => engine.setGear('forward')}
                  className={`px-1.5 py-0.5 rounded transition-all ${
                    engine.behemoth.gear !== 'reverse'
                      ? 'g-tab-active'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Forward Gear (Bow routes, normal turning)"
                >
                  FWD
                </button>
                <button
                  type="button"
                  onClick={() => engine.setGear('reverse')}
                  className={`px-1.5 py-0.5 rounded transition-all ${
                    engine.behemoth.gear === 'reverse'
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Reverse Gear (Stern routes, max 2.0 kts)"
                >
                  REV
                </button>
              </div>
            </div>
          </div>

          {/* Automatic navigation (observation aid): moves at the speed set below */}
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-slate-400" title="Automatic mode drives the Behemoth at the Vessel Speed setting so you can watch creature behaviour. Plotting a waypoint or STOP turns it off.">
              Auto Nav:
            </span>
            <div className="flex items-center rounded bg-slate-900 border border-slate-700/80 p-0.5 text-[10px] font-bold">
              {([
                ['off', 'OFF', 'Manual navigation'],
                ['circle', 'CIRCLE', 'Lap a circle one world tile across (2.5 km)'],
                ['escape', 'ESCAPE', 'Re-plot a route away from the creatures every 10 s'],
              ] as const).map(([mode, label, tip]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => engine.setAutoNavMode(mode)}
                  title={tip}
                  className={`px-1.5 py-0.5 rounded transition-all ${
                    engine.autoNavMode === mode
                      ? mode === 'off' ? 'bg-slate-600 text-white' : 'bg-violet-500 text-slate-950 shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {engine.autoNavMode !== 'off' && engine.behemoth.targetSpeed === 0 && (
            <div className="text-[10px] text-amber-400">Speed is 0 kts: pick a speed below to start moving.</div>
          )}

          {/* Speed Readout in Knots & Game Units */}
          <div className="flex items-center justify-between text-[10px] bg-slate-900/60 px-2 py-1 rounded border border-slate-800/50">
            <span className="text-slate-400">Engine Output:</span>
            <div className="flex items-center gap-1.5 font-bold">
              <span className={engine.behemoth.isReversing ? 'text-amber-400' : 'text-cyan-400'}>
                {engine.behemoth.isReversing ? 'REV ' : ''}{engine.behemoth.speed.toFixed(1)} / {engine.behemoth.targetSpeed.toFixed(1)} kts
              </span>
              <span className="text-[10px] text-slate-500 font-normal">
                ({Math.round(knotsSpeedToUnrealUnitsPerSec(engine.behemoth.speed)).toLocaleString()} UU/s)
              </span>
            </div>
          </div>

          {/* Speed Preset Telegraph Notches */}
          <div className="grid grid-cols-6 gap-1 text-[10px] text-center">
            <button
              type="button"
              onClick={() => engine.setBehemothSpeed(0)}
              className={`py-0.5 rounded border transition-all leading-tight ${
                engine.behemoth.targetSpeed === 0
                  ? 'bg-slate-700 text-white border-slate-500'
                  : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
              title="0 kts: hold position, keep the route"
            >
              <div className="font-bold">0 kts</div>
              <div className="text-[10px] opacity-75">HOLD</div>
            </button>
            <button
              type="button"
              onClick={() => engine.setBehemothSpeed(2)}
              className={`py-0.5 rounded border transition-all leading-tight ${
                engine.behemoth.targetSpeed === 2
                  ? 'g-tab-active'
                  : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
              title="2 kts = 1,650 UU/s"
            >
              <div className="font-bold">2 kts</div>
              <div className="text-[10px] opacity-75">1/4</div>
            </button>
            <button
              type="button"
              onClick={() => engine.setBehemothSpeed(5)}
              className={`py-0.5 rounded border transition-all leading-tight ${
                engine.behemoth.targetSpeed === 5
                  ? 'g-tab-active'
                  : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
              title="5 kts = 4,125 UU/s"
            >
              <div className="font-bold">5 kts</div>
              <div className="text-[10px] opacity-75">1/2</div>
            </button>
            <button
              type="button"
              onClick={() => engine.setBehemothSpeed(8)}
              className={`py-0.5 rounded border transition-all leading-tight ${
                engine.behemoth.targetSpeed === 8
                  ? 'g-tab-active'
                  : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
              title="8 kts = 6,600 UU/s"
            >
              <div className="font-bold">8 kts</div>
              <div className="text-[10px] opacity-75">3/4</div>
            </button>
            <button
              type="button"
              onClick={() => engine.setBehemothSpeed(10)}
              className={`py-0.5 rounded border transition-all leading-tight ${
                engine.behemoth.targetSpeed === 10
                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                  : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
              title="Regular speed: 10 kts = 8,250 UU/s"
            >
              <div className="font-bold">10 kts</div>
              <div className="text-[10px] opacity-75">REG</div>
            </button>
            <button
              type="button"
              onClick={() => engine.setBehemothSpeed(15)}
              className={`py-0.5 rounded border transition-all leading-tight ${
                engine.behemoth.targetSpeed === 15
                  ? 'bg-amber-500 text-slate-950 border-amber-400'
                  : 'bg-slate-900/80 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
              title="Overdrive (15 kts): the engine draws extra power, production buildings power down, and a drained grid stops the weapons"
            >
              <div className="font-bold">15 kts</div>
              <div className="text-[10px] opacity-75">OVD</div>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="range"
              min="0"
              max="15.0"
              step="0.5"
              value={engine.behemoth.targetSpeed}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                engine.setBehemothSpeed(val);
              }}
              onPointerUp={(e) => (e.target as HTMLElement)?.blur?.()}
              onKeyUp={(e) => (e.target as HTMLElement)?.blur?.()}
              className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-amber-500"
            />
          </div>

          {/* Navigation Controls Key Guide */}
          <div className="text-[10px] text-slate-500 border-t border-slate-800/50 pt-1 flex flex-wrap justify-between gap-x-2 gap-y-1">
            {([['N', 'add WP (hold)'], ['⇧N', 'rebuild'], ['R', 'centre'], ['F', 'stop']] as const).map(([k, label]) => (
              <span key={k} className="flex items-center gap-1 whitespace-nowrap">
                <kbd className="px-1 rounded border border-slate-600 bg-slate-800 text-slate-200 font-bold">{k}</kbd>
                <span>{label}</span>
              </span>
            ))}
          </div>
          {/* Nose departure switch: its own row under the key guide (no horizontal scroll in the panel) */}
          <div className="flex">
            <button
              type="button"
              onClick={() => engine.toggleNoseDepartureMode()}
              className="text-[10px] px-1.5 py-0.5 bg-slate-900/80 hover:bg-slate-800 rounded border border-slate-700/60 text-slate-300 font-mono transition-colors"
              title="Toggle between Direct Angle (avoids sideways hook) and Heading Curve at Behemoth's nose"
            >
              Nose: <span className={engine.behemoth.allowNoseAngle !== false ? "text-cyan-400 font-bold" : "text-amber-400 font-bold"}>
                {engine.behemoth.allowNoseAngle !== false ? 'Angle' : 'Curve'}
              </span>
            </button>
          </div>
          {(engine.behemoth.isMoving || engine.behemoth.waypoints.length > 0) && (
            <div className="flex items-center justify-between text-[10px] text-cyan-400 pt-0.5 border-t border-slate-800/50 mt-0.5">
              <span>Heading: <strong>{Math.round(engine.behemoth.heading)}°</strong></span>
              <div className="flex items-center gap-1.5">
                <span>Route: <strong>{engine.behemoth.waypoints.length} WPs</strong></span>
                {engine.behemoth.isReversing && (
                  <span className="bg-amber-950/80 border border-amber-500/60 text-amber-300 px-1 py-0.5 rounded text-[10px] font-bold">
                    REVERSING
                  </span>
                )}
                {engine.behemoth.waypoints.length > 0 && (
                  <button
                    type="button"
                    onClick={() => engine.setWaypoints([])}
                    className="text-slate-400 hover:text-rose-400 text-[10px] underline ml-0.5"
                    title="Cancel active route"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 4. BENCHMARK MODE (Underneath Vessel Speed) */}
        <div className="flex flex-col gap-2 pt-2 border-t border-slate-800/80">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-mono font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-cyan-400" />
              BENCHMARK MODE
            </span>
            <button
              type="button"
              onClick={() => {
                const nextMode = !engine.benchmarkMode;
                engine.setBenchmarkMode(nextMode);
                if (nextMode && creatures && creatures.length > 0) {
                  const targetId = activeThreatDefId || creatures[0].id;
                  engine.setBenchmarkTarget(targetId);
                }
              }}
              className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono transition-all border ${
                engine.benchmarkMode
                  ? 'g-tab-active'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {engine.benchmarkMode ? 'ON' : 'OFF'}
            </button>
          </div>

          {engine.benchmarkMode && (
            <div className="flex flex-col gap-1.5 font-mono text-xs">
              {/* Battery Mode Switch */}
              <div className="grid grid-cols-2 gap-1 bg-slate-900/90 border border-slate-800 p-0.5 rounded-lg text-[10px]">
                <button
                  type="button"
                  onClick={() => engine.setBenchmarkSingleMount(true)}
                  className={`py-1 rounded font-bold transition-all text-center ${
                    engine.benchmarkSingleMount
                      ? 'bg-cyan-950 text-cyan-300 border border-cyan-800'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Single Mount (1-on-1): only Slot 1 fires at target"
                >
                  1x Mount
                </button>
                <button
                  type="button"
                  onClick={() => engine.setBenchmarkSingleMount(false)}
                  className={`py-1 rounded font-bold transition-all text-center ${
                    !engine.benchmarkSingleMount
                      ? 'bg-cyan-950 text-cyan-300 border border-cyan-800'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Full Battery: all active weapons fire simultaneously"
                >
                  Full Battery
                </button>
              </div>

              {/* Target lock selector */}
              {creatures && creatures.length > 0 && (
                <div className="flex flex-col gap-1">
                  <span className="text-[10px] text-slate-500">TARGET LOCK:</span>
                  <div className="grid grid-cols-2 gap-1">
                    {creatures.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => engine.setBenchmarkTarget(c.id)}
                        className={`px-1.5 py-1 rounded text-[10px] font-bold border transition-all truncate text-left ${
                          engine.benchmarkTargetDefId === c.id
                            ? 'bg-cyan-950 text-cyan-300 border-cyan-700 shadow-sm'
                            : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:text-slate-200'
                        }`}
                        title={`Lock ${c.name}`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Live Stopwatch & Readout */}
              <div className="flex flex-col gap-1 bg-slate-900/90 border border-slate-800 p-2 rounded-lg">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="flex items-center gap-1 text-slate-400">
                    <Timer className="w-3 h-3 text-cyan-400" />
                    <span>TTK Stopwatch:</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => engine.resetBenchmarkTarget()}
                    className="p-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-[10px] font-bold text-slate-300 flex items-center gap-0.5"
                    title="Reset target HP and restart stopwatch"
                  >
                    <RotateCcw className="w-2.5 h-2.5 text-cyan-400" />
                    <span>Reset</span>
                  </button>
                </div>

                <div className="text-[11px] font-bold">
                  {engine.benchmarkMeasuredTtk !== null ? (
                    <div>
                      <span className="text-emerald-400">
                        Measured: {engine.benchmarkMeasuredTtk.toFixed(1)}s
                      </span>
                      {benchmarkTheoTtk !== null && (
                        <div className="text-[10px] text-slate-400 font-normal">
                          Matrix: {benchmarkTheoTtk}s (&Delta; {Math.abs(engine.benchmarkMeasuredTtk - benchmarkTheoTtk).toFixed(1)}s)
                        </div>
                      )}
                    </div>
                  ) : engine.benchmarkFirstHitTime !== null ? (
                    <div>
                      <span className="text-amber-400 animate-pulse">
                        {(engine.timeElapsed - engine.benchmarkFirstHitTime).toFixed(1)}s
                      </span>
                      <span className="text-[10px] text-slate-400 font-normal ml-1.5">
                        (Target: {benchmarkTheoTtk ? `${benchmarkTheoTtk}s` : 'measuring...'})
                      </span>
                    </div>
                  ) : (
                    <span className="text-[10px] text-cyan-300 font-normal">
                      Awaiting 1st shot...
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        </>)}
      </div>

      {/* 3. RIGHT COLUMN: Tactical Action & Cooldown Log - Slim, fits under threat bar, foldable */}
      <div className={`absolute top-12 right-2 z-20 pointer-events-auto flex flex-col w-40 sm:w-44 md:w-48 bg-slate-950/90 border border-slate-800/80 backdrop-blur-md rounded-xl shadow-2xl overflow-hidden transition-all duration-200 ${
        isCombatLogFolded ? 'max-h-9' : 'max-h-[calc(100%-190px)]'
      }`}>
        <div className="g-strip flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider border-b border-slate-800 px-2 py-1.5">
          <div className="flex items-center gap-1.5 text-cyan-400 min-w-0">
            <Radio className="w-3 h-3 text-cyan-400 animate-pulse shrink-0" />
            <span className="truncate">TACTICAL LOG</span>
            <span className="text-[10px] text-slate-500 font-normal">({engine.logMessages.length})</span>
          </div>
          <button
            type="button"
            onClick={() => setIsCombatLogFolded(!isCombatLogFolded)}
            className="p-0.5 rounded text-slate-400 hover:text-cyan-300 hover:bg-slate-800 transition-colors shrink-0 ml-1"
            title={isCombatLogFolded ? 'Expand Combat Log' : 'Fold Combat Log'}
          >
            {isCombatLogFolded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Scrollable message feed where text wraps cleanly without truncation */}
        {!isCombatLogFolded && (
          <div className="flex-1 overflow-y-auto overflow-x-hidden p-1.5 flex flex-col gap-1 scrollbar-thin scrollbar-thumb-slate-700 scrollbar-track-slate-900/50">
            {engine.logMessages.map((log) => {
              const isAction = log.text.startsWith('[ACTION]');
              const isCooldown = log.text.startsWith('[COOLDOWN]');
              const isRecharge = log.text.startsWith('[RECHARGE]');
              const isSupply = log.text.startsWith('[SUPPLY]');
              const isDanger = log.type === 'danger' || log.type === 'warn';

              return (
                <div
                  key={log.id}
                  className={`w-full text-[10px] font-mono leading-snug p-1.5 rounded border break-words whitespace-normal select-text ${
                    isAction
                      ? 'text-amber-300 bg-amber-950/40 border-amber-800/50'
                      : isCooldown
                      ? 'text-rose-300 bg-rose-950/40 border-rose-800/50'
                      : isRecharge
                      ? 'text-cyan-300 bg-cyan-950/40 border-cyan-800/50'
                      : isSupply
                      ? 'text-emerald-300 bg-emerald-950/40 border-emerald-800/50'
                      : isDanger
                      ? 'text-rose-300 bg-rose-950/30 border-rose-900/40'
                      : 'text-slate-300 bg-slate-900/60 border-slate-800/50'
                  }`}
                >
                  <span className="text-slate-500 font-bold mr-1 select-none">[{log.time}s]</span>
                  <span>{log.text}</span>
                </div>
              );
            })}
            {engine.logMessages.length === 0 && (
              <div className="text-[10px] font-mono text-slate-500 italic py-3 text-center">
                Tactical telemetry standing by...
              </div>
            )}
          </div>
        )}
      </div>

      {/* N-Key Hold Banner */}
      {isHoldingNUI && (
        <div className={`absolute top-[84px] left-1/2 -translate-x-1/2 z-30 pointer-events-none border backdrop-blur-md px-4 py-1.5 rounded-full shadow-2xl flex items-center gap-2 font-mono text-xs animate-pulse ${
          isShiftActiveUI
            ? 'bg-amber-950/90 border-amber-400/60 text-amber-200'
            : 'bg-sky-950/90 border-sky-400/50 text-sky-200'
        }`}>
          <Navigation className={`w-3.5 h-3.5 ${isShiftActiveUI ? 'text-amber-400' : 'text-cyan-400'}`} />
          <span>
            {isShiftActiveUI
              ? `SHIFT + N ACTIVE: CLICK TO REBUILD ROUTE (${engine.behemoth.waypoints.length} CURRENT WPs)`
              : `N-HOLD ACTIVE: CLICK TO ADD WAYPOINT (HOLD SHIFT+N TO REBUILD) • ${engine.behemoth.waypoints.length} WPs`}
          </span>
        </div>
      )}

      {view3D && (
        <Tactical3DView
          engine={engine}
          selectedCreatureId={selectedCreatureId}
          selectedSlotId={selectedSlotId}
          onSelectCreature={onSelectCreature}
          onSelectSlotId={(id) => {
            onSelectSlotId?.(id);
            const slot = engine.behemoth.slots.find((s) => s.id === id);
            if (slot) onSelectSlot?.(slot);
          }}
          onWaterClick={(x, y, shift) => {
            if (!isHoldingNRef.current) return false;
            addWaypointAtWorld(x, y, shift);
            return true;
          }}
          followShip={follow3D}
          islands={{ enabled: islandsOn, mapIndex: islandMap }}
        />
      )}

      <canvas
        ref={canvasRef}
        tabIndex={0}
        width={1000}
        height={700}
        onClick={handleCanvasClick}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          isDraggingCameraRef.current = false;
        }}
        onWheel={(e) => setZoom(zoomRef.current * Math.exp(-e.deltaY * 0.0012))}
        onContextMenu={(e) => {
          e.preventDefault();
          if (isHoldingNRef.current) {
            addWaypointFromClientPos(e.clientX, e.clientY, e.shiftKey);
            isDraggingCameraRef.current = false;
          }
        }}
        className={`max-w-full max-h-full border border-slate-800 rounded-xl shadow-2xl focus:outline-none ${view3D ? 'hidden' : ''} ${
          isHoldingNUI ? 'cursor-crosshair' : 'cursor-default'
        }`}
      />
    </div>
  );
};
