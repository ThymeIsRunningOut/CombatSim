/**
 * Crew Management (Dec 2026) — the CREW tab of the in-game Behemoth Management screen, trimmed to what the crew
 * self-defence tests need: Housing / Workplace boards (Service is read-only), drag & drop between buildings,
 * building utilities (Personal Defence Kit), crew inspection, per-member / per-building / filtered-group
 * Engage in Combat (needs a kit charge), sorting and filters. Reads the live engine; edits go through engine methods.
 */
import React, { useEffect, useState } from 'react';
import {
  Swords, Shield, Wrench, FlaskConical, HeartHandshake, Search, Plus, UserX, Wand2, X, ArrowUpDown, Heart, Users,
  CornerUpRight, Crosshair, LayoutGrid, Dna, Smile, Meh, Frown, Utensils, Home, Briefcase,
} from 'lucide-react';
import { SimulationEngine } from '../engine/simulation';
import { BuildingSlot, CrewMemberAgent, WeaponSlot } from '../types/combat';
import { slotRole, slotCapacity, gunnerOf } from '../engine/crewRoster';
import {
  CREW_SPECIES, CREW_SPECIALIZATIONS, CrewSpecies, CrewSpecialization, speciesDef, specializationDef, DEFAULT_SPECIES_MIX, hashString,
  CREW_SPECIALIZATION_CHANCE, DEFENCE_DAMAGE_BONUS,
} from '../data/crewTraits';
import { UTILITY_DEFS } from '../data/utilities';
import { GameTitleBar, GameButton, GameSectionHeader, GameStatBar } from './ui/Game';

import crewHumanUrl from '../assets/ui/crew/crew-human.webp';
import crewCrabariUrl from '../assets/ui/crew/crew-crabari.webp';
import crewKnidariaUrl from '../assets/ui/crew/crew-knidaria.webp';
import crewAetheridsUrl from '../assets/ui/crew/crew-aetherids.webp';
import bldHousingUrl from '../assets/ui/buildings/bld-housing.webp';
import bldEnergyUrl from '../assets/ui/buildings/bld-energy.webp';
import bldJob1Url from '../assets/ui/buildings/bld-job1.webp';
import bldJob2Url from '../assets/ui/buildings/bld-job2.webp';
import bldJob3Url from '../assets/ui/buildings/bld-job3.webp';
import bldJob4Url from '../assets/ui/buildings/bld-job4.webp';
import bldJob5Url from '../assets/ui/buildings/bld-job5.webp';

import weaponGatlingUrl from '../assets/ui/weapons/weapon-gatling.webp';
import weaponPhotonUrl from '../assets/ui/weapons/weapon-photon.webp';
import weaponGrenadeUrl from '../assets/ui/weapons/weapon-grenade.webp';

const WEAPON_ART: Record<string, string> = { gatling_gun: weaponGatlingUrl, photon_gun: weaponPhotonUrl, grenade_launcher: weaponGrenadeUrl };
const MOUNT_ROW: Record<string, { prefix: string; name: string }> = { port: { prefix: 'P', name: 'Port' }, starboard: { prefix: 'S', name: 'Starboard' }, aft: { prefix: 'A', name: 'Stern' } };
const mountLabel = (s: WeaponSlot) => `${MOUNT_ROW[s.row]?.prefix ?? s.row}-${s.slotIndex + 1}`;

/** Portrait art per species (Nasobi / Auri: badge until art arrives). */
const SPECIES_PORTRAIT: Partial<Record<CrewSpecies, string>> = {
  human: crewHumanUrl,
  crabari: crewCrabariUrl,
  knidaria: crewKnidariaUrl,
  aetherids: crewAetheridsUrl,
};
const JOB_ART = [bldJob1Url, bldJob2Url, bldJob3Url, bldJob4Url, bldJob5Url];
const buildingArt = (slot: BuildingSlot) => {
  const b = slot.building!;
  if (slotRole(slot) === 'housing') return bldHousingUrl;
  if (b.category === 'energy') return bldEnergyUrl;
  return JOB_ART[hashString(b.id) % JOB_ART.length];
};

const SPEC_ICON: Record<CrewSpecialization, React.FC<{ className?: string }>> = {
  defence: Shield,
  engineering: Wrench,
  research: FlaskConical,
  service: HeartHandshake,
};

type Board = 'housing' | 'workplace' | 'service';
type SortKey = 'name' | 'species' | 'specialization' | 'status';
type StatusFilter = 'all' | 'engaged' | 'not_engaged' | 'injured' | 'unhoused' | 'housed' | 'unemployed' | 'employed' | 'has_kit' | 'no_kit';

const STATE_LABEL: Record<string, string> = {
  idle: 'Idle', wandering: 'On deck', fleeing: 'Running around the deck', seeking_shelter: 'Running to shelter', hidden: 'Sheltering in housing',
  attacking: 'Fighting', snatched: 'Snatched!',
};

const roleOfBoard = (b: Board): 'housing' | 'job' | null => (b === 'housing' ? 'housing' : b === 'workplace' ? 'job' : null);

const moraleInfo = (m: number) =>
  m >= 70 ? { label: 'Happy', color: '#2FC372', Icon: Smile } : m >= 35 ? { label: 'Neutral', color: '#D6A019', Icon: Meh } : { label: 'Unhappy', color: '#E25A73', Icon: Frown };

/* ---------------------------------------------------------------------------------------------------------- */

const CrewPortrait: React.FC<{
  agent: CrewMemberAgent;
  size?: number;
  selected?: boolean;
  dimmed?: boolean;
  onClick?: () => void;
  onDragStart?: (id: string) => void;
  onDragEnd?: () => void;
}> = ({ agent, size = 44, selected, dimmed, onClick, onDragStart, onDragEnd }) => {
  const sp = speciesDef(agent.species);
  const spec = specializationDef(agent.specialization);
  const SpecIcon = agent.specialization ? SPEC_ICON[agent.specialization] : null;
  const art = SPECIES_PORTRAIT[agent.species];
  const hpPct = agent.maxHp > 0 ? Math.max(0, Math.min(1, agent.hp / agent.maxHp)) : 0;
  const ring = agent.status === 'snatched' ? '#A64DFF' : agent.engaged ? '#E25A73' : agent.status === 'hidden' ? '#3B5166' : '#1F6273';
  return (
    <button
      type="button"
      onClick={onClick}
      draggable={!!onDragStart}
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', agent.id); e.dataTransfer.effectAllowed = 'move'; onDragStart?.(agent.id); }}
      onDragEnd={() => onDragEnd?.()}
      title={`${agent.name} · ${sp.name}${spec ? ` · ${spec.name}` : ''} · ${Math.round(agent.hp)}/${agent.maxHp} HP${agent.engaged ? ' · Armed' : ''}${onDragStart ? ' — drag to another building' : ''}`}
      className={`relative flex-shrink-0 transition-opacity ${onDragStart ? 'cursor-grab active:cursor-grabbing' : ''} ${dimmed ? 'opacity-30' : ''}`}
      style={{ width: size, height: size + 5 }}
    >
      <span
        className="absolute left-0 top-0 rounded-full overflow-hidden flex items-center justify-center pointer-events-none"
        style={{
          width: size, height: size,
          border: `2px solid ${ring}`,
          boxShadow: selected ? '0 0 0 2px #fff' : undefined,
          background: art ? 'radial-gradient(circle, rgba(7,11,26,0.7), #002D4E)' : sp.color,
        }}
      >
        {art ? (
          <img src={art} alt={sp.name} className="w-full h-full object-cover" draggable={false} />
        ) : (
          <span className="font-semibold text-slate-950" style={{ fontSize: size * 0.42 }}>{sp.name[0]}</span>
        )}
      </span>
      {SpecIcon && spec && (
        <span
          className="absolute rounded-full flex items-center justify-center pointer-events-none"
          style={{ width: size * 0.38, height: size * 0.38, right: -2, top: size * 0.62, background: '#070B1A', border: `1.5px solid ${spec.color}`, color: spec.color }}
        >
          <SpecIcon className="w-[70%] h-[70%]" />
        </span>
      )}
      {agent.engaged && (
        <span className="absolute -top-1 -left-1 rounded-full bg-rose-600 text-white flex items-center justify-center pointer-events-none" style={{ width: size * 0.36, height: size * 0.36 }}>
          <Swords className="w-[70%] h-[70%]" />
        </span>
      )}
      <span className="absolute left-[12%] right-[12%] bottom-0 h-[3px] bg-slate-700 pointer-events-none">
        <span className="block h-full" style={{ width: `${hpPct * 100}%`, background: hpPct > 0.6 ? '#2FC372' : hpPct > 0.3 ? '#D6A019' : '#E25A73' }} />
      </span>
    </button>
  );
};

const EmptySlot: React.FC<{ onClick?: () => void; active?: boolean; size?: number }> = ({ onClick, active, size = 44 }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={!active}
    title={active ? 'Move the selected crew member here' : 'Select or drag a crew member here'}
    className={`flex-shrink-0 rounded-full border flex items-center justify-center transition-colors ${active ? 'border-cyan-500 text-cyan-400 hover:bg-cyan-950/60' : 'border-slate-700 text-slate-600'}`}
    style={{ width: size, height: size, marginBottom: 5 }}
  >
    <Plus className="w-1/2 h-1/2" />
  </button>
);

/* ---------------------------------------------------------------------------------------------------------- */

export const CrewManagementModal: React.FC<{
  engine: SimulationEngine;
  onClose: () => void;
  speciesMix?: Partial<Record<CrewSpecies, number>>;
  onSetSpeciesMix: (mix: Partial<Record<CrewSpecies, number>>) => void;
  onOpenDeckBuilder?: () => void;
  onDeckChanged?: () => void;
}> = ({ engine, onClose, speciesMix, onSetSpeciesMix, onOpenDeckBuilder, onDeckChanged }) => {
  const [, setTick] = useState(0);
  const [board, setBoard] = useState<Board>('housing');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('species');
  const [fSpecies, setFSpecies] = useState<CrewSpecies | 'all'>('all');
  const [fSpec, setFSpec] = useState<CrewSpecialization | 'none' | 'any' | 'all'>('all');
  const [fStatus, setFStatus] = useState<StatusFilter>('all');
  const [mixOpen, setMixOpen] = useState(false);
  const [mixDraft, setMixDraft] = useState<Partial<Record<CrewSpecies, number>>>(speciesMix ?? DEFAULT_SPECIES_MIX);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // slot id or 'none'
  const [flashSlot, setFlashSlot] = useState<string | null>(null);

  const refresh = () => setTick((t) => t + 1);
  // Live view (paused while dragging so the drop targets stay put)
  useEffect(() => { if (dragId) return; const id = window.setInterval(refresh, 250); return () => window.clearInterval(id); }, [dragId]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (mixOpen) setMixOpen(false); else if (selectedId) setSelectedId(null); else onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, onClose, mixOpen]);
  useEffect(() => { if (!notice) return; const id = window.setTimeout(() => setNotice(null), 3000); return () => window.clearTimeout(id); }, [notice]);
  useEffect(() => { if (!flashSlot) return; const id = window.setTimeout(() => setFlashSlot(null), 1200); return () => window.clearTimeout(id); }, [flashSlot]);

  const agents = engine.crewAgents;
  const slots = engine.behemoth.buildingSlots.filter((s) => s.building);
  const slotById = (id: string | null) => (id ? slots.find((s) => s.id === id) : undefined);
  const weaponSlots = engine.behemoth.slots.filter((s) => s.weapon);
  const weaponById = (id: string | null) => (id ? weaponSlots.find((s) => s.id === id) : undefined);
  const unmannedCount = weaponSlots.filter((s) => s.crewState === 'unmanned').length;
  const defencePct = Math.round((engine.behemoth.crewConfig?.defenceDamageBonus ?? DEFENCE_DAMAGE_BONUS) * 100);
  const selected = agents.find((a) => a.id === selectedId) ?? null;
  const role = roleOfBoard(board);
  const roleSlotOf = (a: CrewMemberAgent, r: 'housing' | 'job') => (r === 'housing' ? a.assignedHousingSlotId : a.assignedJobSlotId);

  const matches = (a: CrewMemberAgent) => {
    if (search && !a.name.toLowerCase().includes(search.toLowerCase())) return false;
    if (fSpecies !== 'all' && a.species !== fSpecies) return false;
    if (fSpec === 'none' && a.specialization) return false;
    if (fSpec === 'any' && !a.specialization) return false;
    if (fSpec !== 'all' && fSpec !== 'none' && fSpec !== 'any' && a.specialization !== fSpec) return false;
    switch (fStatus) {
      case 'engaged': return a.engaged;
      case 'not_engaged': return !a.engaged;
      case 'injured': return a.hp < a.maxHp;
      case 'unhoused': return !a.assignedHousingSlotId;
      case 'housed': return !!a.assignedHousingSlotId;
      case 'unemployed': return !a.assignedJobSlotId;
      case 'employed': return !!a.assignedJobSlotId;
      case 'has_kit': return !!engine.findKitFor(a);
      case 'no_kit': return !engine.findKitFor(a);
      default: return true;
    }
  };
  const filterActive = !!search || fSpecies !== 'all' || fSpec !== 'all' || fStatus !== 'all';
  const group = agents.filter(matches);

  const speciesOrder = (s: CrewSpecies) => CREW_SPECIES.findIndex((d) => d.id === s);
  const specOrder = (s: CrewSpecialization | null) => (s ? CREW_SPECIALIZATIONS.findIndex((d) => d.id === s) : 99);
  const sortCrew = (list: CrewMemberAgent[]) => {
    const statusKey = (a: CrewMemberAgent) => (board === 'housing' ? (a.assignedJobSlotId ? 1 : 0) : (a.assignedHousingSlotId ? 1 : 0)); // unemployed / unhoused first
    return [...list].sort((a, b) => {
      let d = 0;
      if (sortBy === 'species') d = speciesOrder(a.species) - speciesOrder(b.species);
      else if (sortBy === 'specialization') d = specOrder(a.specialization) - specOrder(b.specialization);
      else if (sortBy === 'status') d = statusKey(a) - statusKey(b);
      return d || a.name.localeCompare(b.name);
    });
  };

  const engageBlocked = engine.engageBlockedReason(); // storm + "Dangerous event overrides combat" on
  const engage = (ids: string[]) => {
    if (!ids.length || engageBlocked) return;
    const silenced = engine.weaponsSilencedBy(ids);
    const r = engine.engageCrew(ids);
    const parts = [`${r.engaged} armed and engaged`];
    if (silenced) parts.push(`${silenced} weapon${silenced === 1 ? '' : 's'} left without a gunner`);
    if (r.noKit) parts.push(`${r.noKit} without a kit`);
    if (r.already) parts.push(`${r.already} already armed`);
    setNotice(parts.join(' · '));
    refresh();
  };
  const standDown = (ids: string[]) => { engine.standDownCrew(ids); refresh(); };

  const moveCrew = (agentId: string, slotId: string | null) => {
    if (!role) return;
    if (slotId && weaponById(slotId)) { engine.assignGunnerTo(agentId, slotId); refresh(); return; }
    const ok = engine.assignCrewMemberTo(agentId, role, slotId);
    if (!ok) setNotice('That building is full.');
    refresh();
  };

  const boardSlots = role ? slots.filter((s) => slotRole(s) === role) : slots.filter((s) => slotRole(s) === 'service');
  const unassigned = role ? agents.filter((a) => !roleSlotOf(a, role)) : [];
  const engagedCount = agents.filter((a) => a.engaged).length;
  const injuredCount = agents.filter((a) => a.hp < a.maxHp).length;

  const jumpTo = (b: Board, slotId: string | null) => {
    setBoard(b);
    if (!slotId) return;
    setFlashSlot(slotId);
    window.setTimeout(() => document.getElementById(`crewcard-${slotId}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
  };

  /* ---------- drag & drop ---------- */
  const canDropOn = (slotId: string | null) => {
    if (!dragId || !role) return false;
    const a = agents.find((x) => x.id === dragId);
    if (!a) return false;
    if (slotId === null) return !!roleSlotOf(a, role);
    if (roleSlotOf(a, role) === slotId) return false;
    if (role === 'job' && weaponById(slotId)) return true; // swaps out the current gunner
    const s = slotById(slotId);
    return !!s && agents.filter((x) => roleSlotOf(x, role) === slotId).length < slotCapacity(s);
  };
  const dropProps = (slotId: string | null) => ({
    onDragOver: (e: React.DragEvent) => { if (canDropOn(slotId)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setDropTarget(slotId ?? 'none'); } },
    onDragLeave: () => setDropTarget((t) => (t === (slotId ?? 'none') ? null : t)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const id = e.dataTransfer.getData('text/plain') || dragId;
      if (id) moveCrew(id, slotId);
      setDragId(null);
      setDropTarget(null);
    },
  });
  const dropRing = (slotId: string | null) => {
    if (!dragId) return '';
    const key = slotId ?? 'none';
    if (dropTarget === key) return 'outline outline-2 outline-cyan-400';
    return canDropOn(slotId) ? 'outline outline-1 outline-cyan-500/40' : '';
  };

  const portraitProps = (a: CrewMemberAgent, size = 36) => ({
    agent: a,
    size,
    selected: a.id === selectedId,
    dimmed: filterActive && !matches(a),
    onClick: () => setSelectedId(a.id === selectedId ? null : a.id),
    onDragStart: (id: string) => { setDragId(id); setSelectedId(id); },
    onDragEnd: () => { setDragId(null); setDropTarget(null); },
  });

  /* ---------- pieces (plain render functions: no remount on the 4 Hz refresh) ---------- */

  const renderUtilities = (slot: BuildingSlot) => (
    <div className="mx-2 mb-2">
      <div className="g-section text-[10px] mb-1">Utilities</div>
      <div className="flex gap-1.5">
        {slot.utilities.map((u, i) =>
          u ? (
            <div key={i} className="relative g-slot g-slot-gold w-12 h-11 flex-col !justify-center text-[9px]" title={`${UTILITY_DEFS[u.type].name}: ${u.charges}/${u.maxCharges} charges. ${UTILITY_DEFS[u.type].description}`}>
              <Shield className="w-4 h-4" />
              <span className="font-mono text-white">{u.charges}/{u.maxCharges}</span>
              <button
                type="button"
                onClick={() => { engine.removeUtility(slot.id, i); onDeckChanged?.(); refresh(); setNotice(`Personal Defence Kit removed — ${u.charges} charges voided.`); }}
                className="absolute top-0 right-0 w-3.5 h-3.5 bg-rose-700 text-white flex items-center justify-center"
                title="Remove (voids the remaining charges)"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          ) : (
            <button
              key={i}
              type="button"
              onClick={() => { engine.addUtility(slot.id, 'pdk', i); onDeckChanged?.(); refresh(); }}
              className="g-slot w-12 h-11"
              title={`Add a ${UTILITY_DEFS.pdk.name} (${UTILITY_DEFS.pdk.charges} charges)`}
            >
              <Plus className="w-4 h-4" />
            </button>
          ),
        )}
      </div>
    </div>
  );

  const renderBuildingCard = (slot: BuildingSlot) => {
    const b = slot.building!;
    const r = role!;
    const crew = sortCrew(agents.filter((a) => roleSlotOf(a, r) === slot.id));
    const cap = slotCapacity(slot);
    const allEngaged = crew.length > 0 && crew.every((a) => a.engaged);
    const canMoveHere = !!selected && roleSlotOf(selected, r) !== slot.id;
    const destroyed = slot.health <= 0;
    const hpPct = slot.maxHealth > 0 ? slot.health / slot.maxHealth : 0;
    const kitCharges = slot.utilities.reduce((n, u) => n + (u?.charges ?? 0), 0);
    return (
      <div
        id={`crewcard-${slot.id}`}
        className={`g-panel-flat flex flex-col transition-shadow ${destroyed ? 'opacity-60' : ''} ${dropRing(slot.id)} ${flashSlot === slot.id ? 'shadow-[0_0_0_2px_#27C3D4]' : ''}`}
        {...dropProps(slot.id)}
      >
        <div className="flex items-center gap-2 p-2">
          <div className="w-14 h-12 flex-shrink-0 bg-slate-950/70 border border-slate-800 flex items-center justify-center overflow-hidden">
            <img src={buildingArt(slot)} alt="" className="max-w-full max-h-full object-contain" draggable={false} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm text-white truncate">{b.name}</div>
            <div className="text-[11px] text-cyan-400">
              {destroyed ? <span className="text-rose-400">Destroyed</span> : r === 'housing' ? 'Housing' : b.category === 'energy' ? 'Energy' : 'Job'}
              <span className="text-slate-500"> · {Math.round(hpPct * 100)}% HP</span>
              {kitCharges > 0 && <span className="text-amber-300"> · kit {kitCharges}</span>}
            </div>
          </div>
          {crew.length > 0 && (
            <button
              type="button"
              onClick={() => (allEngaged ? standDown(crew.map((a) => a.id)) : engage(crew.map((a) => a.id)))}
              disabled={!allEngaged && !!engageBlocked}
              className={`g-btn ${allEngaged ? 'g-btn-solid g-btn-crimson' : 'g-btn-crimson'} px-1.5 py-1 text-[10px] [--g-chamfer:4px] disabled:opacity-40 disabled:cursor-not-allowed`}
              title={allEngaged ? 'Stand down everyone here' : engageBlocked ?? 'Engage everyone here (each spends a kit charge from their workplace or housing)'}
            >
              <Swords className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="mx-2 mb-2 g-wash p-2 flex-1">
          <div className="g-strip -mx-2 -mt-2 mb-1.5 px-2 py-0.5 flex items-center justify-between text-[10px]">
            <span>{r === 'housing' ? 'Housed crew' : 'Assigned crew'}</span>
            <span className="font-mono text-slate-300">{crew.length}/{cap}</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {crew.map((a) => <CrewPortrait key={a.id} {...portraitProps(a)} />)}
            {Array.from({ length: Math.max(0, cap - crew.length) }).map((_, i) => (
              <EmptySlot key={i} size={36} active={canMoveHere} onClick={() => selected && moveCrew(selected.id, slot.id)} />
            ))}
          </div>
        </div>
        {slot.utilities.length > 0 && renderUtilities(slot)}
      </div>
    );
  };

  /** One crew slot per weapon: a workplace. An empty weapon doesn't fire. */
  const renderWeaponCard = (s: WeaponSlot) => {
    const g = gunnerOf(agents, s.id);
    const canMoveHere = !!selected && selected.assignedJobSlotId !== s.id;
    const destroyed = s.health <= 0;
    const state = destroyed ? { text: 'Destroyed', cls: 'text-rose-400' }
      : !g ? { text: "Unmanned · doesn't fire", cls: 'text-rose-300' }
      : g.engaged ? { text: "Gunner fighting · doesn't fire", cls: 'text-amber-300' }
      : g.specialization === 'defence' ? { text: `Defence · +${defencePct}% damage`, cls: 'text-emerald-300' }
      : { text: 'Crewed', cls: 'text-slate-400' };
    return (
      <div
        id={`crewcard-${s.id}`}
        className={`g-panel-flat flex items-center gap-2 p-2 ${destroyed ? 'opacity-60' : ''} ${!g && !destroyed ? 'border-rose-500/70' : ''} ${dropRing(s.id)} ${flashSlot === s.id ? 'shadow-[0_0_0_2px_#27C3D4]' : ''}`}
        {...dropProps(s.id)}
      >
        <div className="w-12 h-11 flex-shrink-0 bg-slate-950/70 border border-slate-800 flex items-center justify-center overflow-hidden">
          {WEAPON_ART[s.weapon!.id]
            ? <img src={WEAPON_ART[s.weapon!.id]} alt="" className="max-w-full max-h-full object-contain" draggable={false} />
            : <Crosshair className="w-5 h-5" style={{ color: s.weapon!.color }} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-white truncate"><span className="font-mono text-slate-400">{mountLabel(s)}</span> {s.weapon!.name}</div>
          <div className={`text-[11px] leading-tight ${state.cls}`}>{state.text}</div>
        </div>
        {g ? <CrewPortrait {...portraitProps(g)} /> : <EmptySlot size={36} active={canMoveHere} onClick={() => selected && moveCrew(selected.id, s.id)} />}
        {g && canMoveHere && (
          <button type="button" onClick={() => selected && moveCrew(selected.id, s.id)} className="g-close w-6 h-6 flex-shrink-0" title={`Put ${selected!.name} on this weapon (${g.name} becomes unemployed)`}><ArrowUpDown className="w-3.5 h-3.5" /></button>
        )}
      </div>
    );
  };

  const renderUnassignedCard = () => {
    const r = role!;
    const list = sortCrew(unassigned);
    const canMoveHere = !!selected && !!roleSlotOf(selected, r);
    return (
      <div className={`g-panel-flat flex flex-col border-cyan-500/60 row-span-2 ${dropRing(null)}`} {...dropProps(null)}>
        <div className="flex items-center gap-2 p-2">
          <div className="w-14 h-12 flex-shrink-0 flex items-center justify-center text-slate-300"><UserX className="w-7 h-7" /></div>
          <div className="min-w-0 flex-1">
            <div className="text-sm text-white">{r === 'housing' ? 'No housing' : 'No workplace'}</div>
            <div className="text-[11px] text-slate-400">{r === 'housing' ? 'Sleeps on the deck' : 'Unemployed crew'} · {list.length}</div>
          </div>
          {canMoveHere && <GameButton size="xs" accent="muted" onClick={() => selected && moveCrew(selected.id, null)} title="Take the selected crew member out of their building">Release</GameButton>}
        </div>
        <div className="mx-2 mb-2 g-wash p-2 flex-1 min-h-0 flex flex-col">
          <div className="g-strip -mx-2 -mt-2 mb-1.5 px-2 py-0.5 text-[10px]">{r === 'housing' ? 'Unhoused crew' : 'Unemployed crew'}</div>
          {/* Own scroll area: the wheel scrolls this list, not the board */}
          <div className="flex-1 min-h-0 overflow-y-auto pr-1" style={{ maxHeight: 520 }} onWheel={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap gap-1.5">
              {list.map((a) => <CrewPortrait key={a.id} {...portraitProps(a)} />)}
              {list.length === 0 && <div className="text-[11px] text-slate-500 italic py-2">Everyone has a {r === 'housing' ? 'home' : 'job'}.</div>}
            </div>
          </div>
        </div>
      </div>
    );
  };

  /* ---------- inspection (bottom-left) ---------- */
  const renderInspection = (a: CrewMemberAgent) => {
    const sp = speciesDef(a.species);
    const spec = specializationDef(a.specialization);
    const mor = moraleInfo(a.morale ?? 50);
    const housing = slotById(a.assignedHousingSlotId);
    const work = slotById(a.assignedJobSlotId);
    const gun = weaponById(a.assignedJobSlotId);
    const kit = engine.findKitFor(a);
    const kitItem = kit ? kit.slot.utilities[kit.index] : null;
    const hpRatio = a.maxHp > 0 ? a.hp / a.maxHp : 0;
    const healthStatus = a.status === 'snatched' ? 'Snatched' : hpRatio >= 1 ? 'Healthy' : hpRatio > 0.3 ? 'Injured' : 'Critical';
    const roommates = housing ? agents.filter((x) => x.assignedHousingSlotId === housing.id).length - 1 : 0;
    const coworkers = work ? agents.filter((x) => x.assignedJobSlotId === work.id).length - 1 : 0;
    const box = (label: string, slot: BuildingSlot | undefined, empty: string, people: string, b: Board, Icon: React.FC<{ className?: string }>) => (
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <GameSectionHeader label={label} rule={false} />
        <div className="g-card p-1.5 flex items-center gap-1.5 min-h-[52px] border border-slate-800">
          {slot ? (
            <>
              <img src={buildingArt(slot)} alt="" className="w-9 h-8 object-contain flex-shrink-0" draggable={false} />
              <div className="min-w-0 flex-1">
                <div className="text-[11px] text-white leading-tight truncate">{slot.building!.name}</div>
                <div className="text-[10px] text-slate-400">{people}</div>
              </div>
              <button type="button" onClick={() => jumpTo(b, slot.id)} className="g-close w-6 h-6 flex-shrink-0" title="Show on the board"><CornerUpRight className="w-3.5 h-3.5" /></button>
            </>
          ) : (
            <div className="text-[11px] text-amber-300 flex items-center gap-1"><Icon className="w-3.5 h-3.5" />{empty}</div>
          )}
        </div>
      </div>
    );
    return (
      <div className="g-card p-3 flex flex-col gap-2 border border-slate-800">
        <div className="flex gap-3">
          <CrewPortrait agent={a} size={84} />
          <div className="min-w-0 flex-1 flex flex-col gap-0.5">
            <div className="text-sm text-white leading-tight">{a.name}</div>
            <div className="text-[11px] text-slate-400">Race: <span className="text-slate-200">{sp.name}</span></div>
            <div className="text-[11px] text-slate-400 flex items-center gap-1">
              Morale: <mor.Icon className="w-3.5 h-3.5" style={{ color: mor.color }} /><span className="text-slate-200">{mor.label}</span><span className="text-slate-500">[{a.morale ?? 50}/100]</span>
            </div>
            <div className="text-[11px] text-slate-400 flex items-center gap-1">
              Specialization:
              {spec && a.specialization ? (
                <span className="flex items-center gap-1" style={{ color: spec.color }}>{React.createElement(SPEC_ICON[a.specialization], { className: 'w-3 h-3' })}{spec.name}</span>
              ) : <span className="text-slate-500">None</span>}
            </div>
            {a.specialization === 'defence' && <div className="text-[11px] text-emerald-300">+{defencePct}% damage on their weapon and PDW</div>}
            <button
              type="button"
              onClick={() => { engine.unassignCrewMember(a.id); refresh(); }}
              disabled={!a.assignedHousingSlotId && !a.assignedJobSlotId}
              className="g-btn g-btn-crimson px-2 py-0.5 text-[10px] mt-1 self-start disabled:opacity-40"
            >
              Unassign from everywhere
            </button>
          </div>
        </div>

        {/* Status icons (display only) */}
        <div className="flex gap-1.5">
          <span className={`w-7 h-7 border flex items-center justify-center ${kit ? 'border-amber-500/60 text-amber-300' : 'border-slate-700 text-slate-600'}`} title={kit ? 'Has access to a Personal Defence Kit' : 'No Personal Defence Kit in their workplace or housing'}><Shield className="w-4 h-4" /></span>
          <span className={`w-7 h-7 border flex items-center justify-center ${hpRatio < 1 ? 'border-rose-500/60 text-rose-300' : 'border-slate-700 text-slate-400'}`} title={`Health: ${healthStatus}`}><Heart className="w-4 h-4" /></span>
          <span className={`w-7 h-7 border flex items-center justify-center ${a.engaged ? 'border-rose-500 text-rose-300' : 'border-slate-700 text-slate-600'}`} title={a.engaged ? 'Armed and engaged' : 'Not engaged'}><Swords className="w-4 h-4" /></span>
          <span className="w-7 h-7 border border-slate-700 text-slate-600 flex items-center justify-center" title="Immunity (not simulated yet)"><Dna className="w-4 h-4" /></span>
        </div>

        <div className="flex gap-2">
          {box('Housing', housing, 'Sleeps on the deck', `Roommates: ${roommates}`, 'housing', Home)}
          {gun ? (
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              <GameSectionHeader label="Workplace" rule={false} />
              <div className="g-card p-1.5 flex items-center gap-1.5 min-h-[52px] border border-slate-800">
                <Crosshair className="w-5 h-5 flex-shrink-0" style={{ color: gun.weapon!.color }} />
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] text-white leading-tight truncate">{gun.weapon!.name}</div>
                  <div className="text-[10px] text-slate-400">{MOUNT_ROW[gun.row]?.name ?? gun.row} mount {mountLabel(gun)}</div>
                </div>
                <button type="button" onClick={() => jumpTo('workplace', gun.id)} className="g-close w-6 h-6 flex-shrink-0" title="Show on the board"><CornerUpRight className="w-3.5 h-3.5" /></button>
              </div>
            </div>
          ) : box('Workplace', work, 'Unemployed', `Coworkers: ${coworkers}`, 'workplace', Briefcase)}
        </div>

        <div className="flex gap-2">
          <div className="flex-1 flex flex-col gap-1">
            <GameSectionHeader label="Food" rule={false} />
            <div className="g-card p-1.5 border border-slate-800 text-[10px] text-slate-500 flex items-center gap-1 min-h-[32px]"><Utensils className="w-3.5 h-3.5" />Not simulated yet</div>
          </div>
          <div className="flex-1 flex flex-col gap-1">
            <GameSectionHeader label="Services" rule={false} />
            <div className="g-card p-1.5 border border-slate-800 text-[10px] text-slate-500 min-h-[32px] flex items-center">Not assigned</div>
          </div>
        </div>

        <GameSectionHeader label="Health" />
        <GameStatBar
          label="Health points"
          icon={<Heart className="w-3 h-3 text-white" />}
          value={a.hp}
          max={a.maxHp}
          color={hpRatio > 0.6 ? '#2FC372' : hpRatio > 0.3 ? '#D6A019' : '#E25A73'}
        />
        <div className="flex justify-between text-[11px] text-slate-400">
          <span>Status: <span className={healthStatus === 'Healthy' ? 'text-emerald-300' : 'text-rose-300'}>{healthStatus}</span></span>
          <span>Now: <span className="text-slate-200">{STATE_LABEL[a.status] ?? a.status}</span></span>
        </div>

        <GameSectionHeader label="Deck defence" />
        <div className="text-[11px] text-slate-400">
          {a.engaged ? (
            <span className="text-rose-300">Armed for this combat — fights creatures on deck until it ends.</span>
          ) : kit && kitItem ? (
            <>Kit: <span className="text-amber-300">{kit.slot.building!.name}</span> <span className="font-mono text-slate-300">{kitItem.charges}/{kitItem.maxCharges}</span></>
          ) : (
            <span className="text-slate-500">No Personal Defence Kit in their workplace or housing.</span>
          )}
        </div>
        {gun && !a.engaged && kit && <div className="text-[11px] text-amber-300">{gun.weapon!.name} {mountLabel(gun)} stops firing while they fight.</div>}
        {a.engaged ? (
          <GameButton size="md" accent="muted" onClick={() => standDown([a.id])}><Swords className="w-4 h-4" /> Stand down</GameButton>
        ) : (
          <GameButton size="md" accent="crimson" solid disabled={!kit || !!engageBlocked} onClick={() => engage([a.id])} title={engageBlocked ?? (kit ? 'Spend one kit charge and fight creatures on deck until this combat ends' : 'Needs a Personal Defence Kit in their workplace or housing')}>
            <Swords className="w-4 h-4" /> Engage in combat
          </GameButton>
        )}
      </div>
    );
  };

  const selectBox = 'g-input text-[11px] px-1.5 py-1 min-w-0';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/70" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="g-panel w-full max-w-[1500px] h-[92vh] flex flex-col overflow-hidden">
        <GameTitleBar title="Behemoth Management" onClose={onClose} />

        {/* Top tabs: only CREW is in the prototype */}
        <div className="flex justify-center gap-0.5 py-2 border-b border-slate-800">
          {['Crew', 'Fleet', 'Drones', 'Recipes'].map((t) => (
            <button
              key={t}
              type="button"
              disabled={t !== 'Crew'}
              title={t === 'Crew' ? undefined : 'Out of scope for this prototype'}
              className={`g-tab px-8 py-1 text-xs ${t === 'Crew' ? 'g-tab-active' : 'opacity-40 cursor-not-allowed'} border border-slate-800`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 flex gap-3 p-3">
          {/* ---------- Left column: boards on top, crew inspection below ---------- */}
          <div className="w-80 flex-shrink-0 flex flex-col gap-3 min-h-0 overflow-y-auto pr-1">
            <div className="flex flex-col gap-1">
              {(['housing', 'workplace', 'service'] as Board[]).map((b) => (
                <button key={b} type="button" onClick={() => setBoard(b)} className={`g-tab text-left px-3 py-1.5 text-xs border border-slate-800 ${board === b ? 'g-tab-active' : ''}`}>
                  {b}
                  {b === 'service' && <span className="ml-2 text-[10px] normal-case text-slate-500">(view only)</span>}
                </button>
              ))}
            </div>

            {selected ? renderInspection(selected) : (
              <div className="g-card p-3 border border-slate-800 flex flex-col gap-2 text-[11px]">
                <GameSectionHeader label="Crew" right={`${agents.length}/${engine.behemoth.maxCrew}`} />
                <div className="flex justify-between text-slate-400"><span>Armed &amp; engaged</span><span className="text-rose-300 font-mono">{engagedCount}</span></div>
                <div className="flex justify-between text-slate-400"><span>Injured</span><span className="text-amber-300 font-mono">{injuredCount}</span></div>
                <div className="flex justify-between text-slate-400"><span>Unmanned weapons</span><span className={`font-mono ${unmannedCount ? 'text-rose-300' : 'text-slate-200'}`}>{unmannedCount}</span></div>
                <div className="flex justify-between text-slate-400"><span>Defence specialists</span><span className="text-slate-200 font-mono">{agents.filter((a) => a.specialization === 'defence').length}</span></div>
                <div className="flex justify-between text-slate-400"><span>Unhoused</span><span className="text-slate-200 font-mono">{agents.filter((a) => !a.assignedHousingSlotId).length}</span></div>
                <div className="flex justify-between text-slate-400"><span>Ship</span><span className={engine.behemoth.inCombat ? 'text-rose-300 uppercase' : 'text-cyan-300 uppercase'}>{engine.behemoth.inCombat ? 'In combat' : 'Calm'}</span></div>
                <div className="text-slate-500 leading-snug">
                  Click a crew member to inspect them; drag portraits between buildings. In combat, housed crew shelter in their housing (safe until it collapses),
                  unhoused crew run around the deck, and crew you engage spend a Personal Defence Kit charge to fight.
                  Every weapon needs one crew member (Workplace board) to fire; it keeps firing while they shelter at home.
                </div>
              </div>
            )}
          </div>

          {/* ---------- Right: toolbar + cards ---------- */}
          <div className="flex-1 min-w-0 flex flex-col gap-2 min-h-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 text-slate-500" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Start typing" className="g-input pl-7 pr-2 py-1 text-xs w-44" />
              </div>
              <select value={fSpecies} onChange={(e) => setFSpecies(e.target.value as CrewSpecies | 'all')} className={selectBox} title="Filter by species">
                <option value="all">All species</option>
                {CREW_SPECIES.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select value={fSpec} onChange={(e) => setFSpec(e.target.value as typeof fSpec)} className={selectBox} title="Filter by specialization">
                <option value="all">All specializations</option>
                <option value="any">Any specialization</option>
                <option value="none">No specialization</option>
                {CREW_SPECIALIZATIONS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <select value={fStatus} onChange={(e) => setFStatus(e.target.value as StatusFilter)} className={selectBox} title="Filter by status">
                <option value="all">Any status</option>
                <option value="engaged">Armed &amp; engaged</option>
                <option value="not_engaged">Not engaged</option>
                <option value="has_kit">Has a kit</option>
                <option value="no_kit">No kit</option>
                <option value="injured">Injured</option>
                <option value="unhoused">Unhoused</option>
                <option value="housed">Housed</option>
                <option value="unemployed">Unemployed</option>
                <option value="employed">Employed</option>
              </select>
              {filterActive && (
                <button type="button" onClick={() => { setSearch(''); setFSpecies('all'); setFSpec('all'); setFStatus('all'); }} className="text-[11px] text-slate-400 hover:text-white flex items-center gap-0.5">
                  <X className="w-3 h-3" /> Clear
                </button>
              )}

              <div className="ml-auto flex items-center gap-2">
                {onOpenDeckBuilder && (
                  <GameButton size="xs" onClick={onOpenDeckBuilder} title="Add, move or remove buildings (e.g. more housing) on the deck grid">
                    <LayoutGrid className="w-3 h-3" /> Deck layout
                  </GameButton>
                )}
                <div className="relative">
                  <GameButton size="xs" accent="muted" onClick={() => setMixOpen((o) => !o)} title="Species mix of the crew"><Users className="w-3 h-3" /> Species</GameButton>
                  {mixOpen && (
                    <div className="absolute right-0 top-full mt-1 z-20 w-64 g-panel p-3 flex flex-col gap-1.5">
                      <GameSectionHeader label="Species mix" />
                      {CREW_SPECIES.map((s) => (
                        <label key={s.id} className="flex items-center gap-2 text-[11px] text-slate-300">
                          <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: s.color }} />
                          <span className="flex-1">{s.name}</span>
                          <span className="text-slate-500 font-mono w-6 text-right">{agents.filter((a) => a.species === s.id).length}</span>
                          <input type="number" min={0} max={100} value={mixDraft[s.id] ?? 0}
                            onChange={(e) => setMixDraft({ ...mixDraft, [s.id]: Math.max(0, Number(e.target.value) || 0) })}
                            className="g-input w-12 px-1 text-right text-[11px]" title="Relative weight" />
                        </label>
                      ))}
                      <div className="flex gap-1.5 mt-1">
                        <GameButton size="xs" onClick={() => { onSetSpeciesMix(mixDraft); refresh(); }}>Apply mix</GameButton>
                        <GameButton size="xs" accent="muted" onClick={() => { setMixDraft(DEFAULT_SPECIES_MIX); onSetSpeciesMix(DEFAULT_SPECIES_MIX); refresh(); }}>All human</GameButton>
                        <GameButton size="xs" accent="muted" onClick={() => { const even = Object.fromEntries(CREW_SPECIES.map((s) => [s.id, 1])); setMixDraft(even); onSetSpeciesMix(even); refresh(); }}>Even</GameButton>
                      </div>
                      <div className="text-[10px] text-slate-500 leading-snug">Saved with the presets. Specializations roll at {Math.round((engine.behemoth.crewConfig?.specializationChance ?? CREW_SPECIALIZATION_CHANCE) * 100)}% per crew member.</div>
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 border border-cyan-500/60 px-2 py-0.5">
                  <ArrowUpDown className="w-3.5 h-3.5 text-cyan-400" />
                  <span className="text-[11px] uppercase tracking-wider text-white">Sort by</span>
                  <select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortKey)} className="bg-transparent text-[11px] text-cyan-300 outline-none">
                    <option value="species">Species</option>
                    <option value="specialization">Specialization</option>
                    <option value="status">{board === 'housing' ? 'Employment status' : 'Housing status'}</option>
                    <option value="name">Name</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Group actions */}
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-slate-400">
                {filterActive ? <>Filtered group: <span className="text-white font-mono">{group.length}</span></> : <>Whole crew: <span className="text-white font-mono">{group.length}</span></>}
                <span className="text-slate-500"> · {group.filter((a) => a.engaged).length} armed · {group.filter((a) => !a.engaged && engine.findKitFor(a)).length} could arm</span>
              </span>
              <GameButton size="xs" accent="crimson" solid onClick={() => engage(group.map((a) => a.id))} disabled={group.length === 0 || !!engageBlocked} title={engageBlocked ?? 'Each crew member spends one kit charge from their workplace (or housing)'}>
                <Swords className="w-3 h-3" /> Engage in combat
              </GameButton>
              {(() => { const n = engine.weaponsSilencedBy(group.map((a) => a.id)); return n > 0 ? <span className="text-amber-300">{n} weapon{n === 1 ? '' : 's'} would stop firing</span> : null; })()}
              <GameButton size="xs" accent="muted" onClick={() => standDown(group.map((a) => a.id))} disabled={group.length === 0}>Stand down</GameButton>
              {role && (
                <GameButton size="xs" onClick={() => { engine.autoAssignCrew(role); refresh(); }} className="ml-auto" title={role === 'housing' ? 'Fill every housing unit with unassigned crew' : 'Crew every empty weapon (Defence first), then fill the workplaces with unassigned crew'}>
                  <Wand2 className="w-3 h-3" /> Auto assign
                </GameButton>
              )}
              {notice && <span className="text-amber-300">{notice}</span>}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto pr-1">
              {role === 'job' && (
                <div className="mb-3 flex flex-col gap-2">
                  <GameSectionHeader label="Weapons" right={unmannedCount ? `${unmannedCount} unmanned` : `${weaponSlots.length} crewed`} />
                  <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))' }}>
                    {weaponSlots.map((s) => <React.Fragment key={s.id}>{renderWeaponCard(s)}</React.Fragment>)}
                    {weaponSlots.length === 0 && <div className="text-xs text-slate-500 italic p-2">No weapons on deck.</div>}
                  </div>
                  <GameSectionHeader label="Buildings" />
                </div>
              )}
              {role ? (
                <div className="grid gap-2 items-start" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' }}>
                  {renderUnassignedCard()}
                  {boardSlots.map((s) => <React.Fragment key={s.id}>{renderBuildingCard(s)}</React.Fragment>)}
                  {boardSlots.length === 0 && (
                    <div className="text-xs text-slate-500 italic p-4">No {role === 'housing' ? 'housing' : 'workplace'} buildings on deck. Add them with Deck layout.</div>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="text-[11px] text-slate-500">Services are out of scope for this prototype: counts only, not interactive.</div>
                  <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))' }}>
                    {boardSlots.map((s) => (
                      <div key={s.id} className="g-panel-flat p-2 flex items-center gap-2">
                        <div className="w-14 h-12 flex-shrink-0 bg-slate-950/70 border border-slate-800 flex items-center justify-center overflow-hidden">
                          <img src={buildingArt(s)} alt="" className="max-w-full max-h-full object-contain" draggable={false} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm text-white truncate">{s.building!.name}</div>
                          <div className="text-[11px] text-emerald-300">Service · {s.assignedCrew}/{slotCapacity(s)} crew</div>
                        </div>
                      </div>
                    ))}
                    {boardSlots.length === 0 && <div className="text-xs text-slate-500 italic p-4">No service buildings on deck.</div>}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
