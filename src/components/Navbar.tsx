import React from 'react';
import { Play, Pause, RotateCcw, Activity, ShieldAlert, Cpu, Crosshair, Download, Upload, Save, Check, BookOpen, CloudLightning, Users } from 'lucide-react';
import { downloadDocumentation } from '../utils/documentation';

type Mode = 'tactical' | 'behavior' | 'ttk' | 'balancing' | 'pdw';

interface NavbarProps {
  currentMode: Mode;
  setMode: (mode: Mode) => void;
  isRunning: boolean;
  setIsRunning: (running: boolean) => void;
  simSpeed: number;
  setSimSpeed: (speed: number) => void;
  onReset: () => void;
  stormActive?: boolean;
  onToggleStorm?: () => void;
  onSpawnCreature?: (id: string) => void;
  creatureOptions?: Array<{ id: string; name: string }>;
  onSaveToProjectFile?: () => void;
  onExportConfigFile?: () => void;
  onImportConfigFile?: (file: File) => void;
  savedNotification?: string | null;
}

const MODES: Array<{ id: Mode; title: string; long: string; short: string; Icon: React.FC<{ className?: string }> }> = [
  { id: 'tactical', title: '2D Tactical Radar', long: 'Tactical Radar', short: 'Radar', Icon: Crosshair },
  { id: 'behavior', title: 'Behavior AI Editor', long: 'Behavior Editor', short: 'AI Tree', Icon: Activity },
  { id: 'balancing', title: 'Stat Sliders & Tuning', long: 'Stat Tuning', short: 'Tuning', Icon: Cpu },
  { id: 'ttk', title: 'Time-To-Kill (TTK) Matrix', long: 'TTK Matrix', short: 'TTK', Icon: ShieldAlert },
  { id: 'pdw', title: 'Crew PDW balancing: armed crew vs on-deck creatures', long: 'Crew PDW', short: 'PDW', Icon: Users },
];

export const Navbar: React.FC<NavbarProps> = ({
  currentMode,
  setMode,
  isRunning,
  setIsRunning,
  simSpeed,
  setSimSpeed,
  onReset,
  stormActive = false,
  onToggleStorm,
  onSaveToProjectFile,
  onExportConfigFile,
  onImportConfigFile,
  savedNotification,
}) => {
  return (
    <header
      className="relative h-12 sm:h-14 px-2 sm:px-3 md:px-4 flex items-center justify-between z-30 select-none min-w-0 max-w-full gap-1.5 sm:gap-3 overflow-hidden"
      style={{
        background: 'linear-gradient(90deg, #0B121F 0%, #042936 100%)',
        boxShadow: 'inset 0 -1px 0 rgba(15, 175, 193, 0.3), 0 2px 0 rgba(13, 22, 36, 0.95)',
      }}
    >
      {/* Brand & workstation tabs */}
      <div className="flex items-center gap-2 sm:gap-3 md:gap-4 min-w-0 flex-shrink">
        <div className="flex items-center gap-2 flex-shrink-0">
          <div className="w-7 h-7 sm:w-8 sm:h-8 g-close text-sm font-bold">B</div>
          <div className="leading-none">
            <div className="text-sm md:text-base font-semibold tracking-wider text-white uppercase flex items-center gap-1.5">
              <span>Behemoth</span>
              <span className="hidden md:inline text-[10px] px-1 py-px bg-cyan-950 text-cyan-400 border border-cyan-500/30">V2.4</span>
            </div>
            <div className="hidden 2xl:block mt-0.5 text-[10px] text-slate-400 tracking-wide uppercase">Combat Simulation & Balancing</div>
          </div>
        </div>

        <nav className="flex items-center gap-0.5 min-w-0 flex-shrink overflow-x-auto">
          {MODES.map(({ id, title, long, short, Icon }) => (
            <button
              key={id}
              onClick={() => setMode(id)}
              title={title}
              className={`g-tab px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 transition-colors flex-shrink-0 ${
                currentMode === id ? 'g-tab-active' : ''
              }`}
            >
              <Icon className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="hidden xl:inline">{long}</span>
              <span className="hidden sm:inline xl:hidden">{short}</span>
            </button>
          ))}
        </nav>
      </div>

      {/* Simulation speed, preset files, docs, play / reset */}
      <div className="flex items-center gap-1.5 sm:gap-2 md:gap-3 flex-shrink-0">
        <div className="hidden sm:flex items-center gap-0.5 border border-slate-800 bg-slate-950/60 p-0.5">
          {[0.5, 1, 2, 4].map((spd) => (
            <button
              key={spd}
              onClick={() => setSimSpeed(spd)}
              className={`g-tab px-1.5 md:px-2 py-0.5 text-[10px] sm:text-xs font-mono ${simSpeed === spd ? 'g-tab-active font-bold' : ''}`}
            >
              {spd}x
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5 border-r border-slate-800 pr-2 sm:pr-3">
          {savedNotification && (
            <span className="hidden 2xl:flex text-[10px] px-2 py-0.5 bg-emerald-900/60 text-emerald-300 border border-emerald-500/40 font-mono items-center gap-1 animate-pulse">
              <Check className="w-3 h-3" /> {savedNotification}
            </span>
          )}

          {onSaveToProjectFile && (
            <button
              onClick={onSaveToProjectFile}
              className="g-btn g-btn-green px-2 py-1 sm:px-2.5 text-[11px] sm:text-xs"
              title="Save changes directly into project files (Shortcut: Cmd+S / Ctrl+S)"
            >
              <Save className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Save</span>
            </button>
          )}

          {onExportConfigFile && (
            <button
              onClick={onExportConfigFile}
              className="g-btn hidden md:inline-flex px-2 py-1 sm:px-2.5 text-[11px] sm:text-xs"
              title="Export all current settings to a downloadable JSON file"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Export</span>
            </button>
          )}

          {onImportConfigFile && (
            <label
              className="g-btn g-btn-muted hidden md:inline-flex px-2 py-1 sm:px-2.5 text-[11px] sm:text-xs cursor-pointer"
              title="Import configuration from a previously exported JSON file"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Import</span>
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

          <button
            onClick={downloadDocumentation}
            className="g-btn g-btn-purple px-2 py-1 sm:px-2.5 text-[11px] sm:text-xs"
            title="Download comprehensive simulator documentation (Behavior Nodes, Tactical Controls, Creatures)"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Docs</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
          <button
            onClick={() => setIsRunning(!isRunning)}
            title={isRunning ? 'Pause Simulation' : 'Start Simulation'}
            className={`g-btn g-btn-solid px-2 sm:px-3 py-1 sm:py-1.5 text-xs ${isRunning ? 'g-btn-gold' : 'g-btn-green'}`}
          >
            {isRunning ? <Pause className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" /> : <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current" />}
            <span className="hidden sm:inline">{isRunning ? 'Pause' : 'Simulate'}</span>
          </button>

          {onToggleStorm && (
            <button
              onClick={onToggleStorm}
              title={stormActive
                ? 'End the storm: sheltering crew come back out'
                : 'Start a storm (dangerous event, crew test only): crew with housing shelter there, crew without housing run around the deck'}
              className={`g-btn px-2 sm:px-2.5 py-1 sm:py-1.5 text-xs ${stormActive ? 'g-btn-purple g-btn-solid animate-pulse' : 'g-btn-purple'}`}
            >
              <CloudLightning className="w-3.5 h-3.5 sm:w-4 sm:h-4 flex-shrink-0" />
              <span className="hidden sm:inline">{stormActive ? 'End Storm' : 'Start Storm'}</span>
            </button>
          )}

          <button
            onClick={onReset}
            title="Reset Simulation State (Restart fight & reload presets)"
            className="g-btn g-btn-crimson px-2 sm:px-2.5 py-1 sm:py-1.5 text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4 flex-shrink-0" />
            <span className="hidden sm:inline">Reset</span>
          </button>
        </div>
      </div>
    </header>
  );
};
