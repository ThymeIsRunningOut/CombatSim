// usage: node veil.js presets.json seed armedN crewHp [maxSec]
require.extensions['.webp']=(m)=>{m.exports='img'};
const root='/tmp/cs';
const { SimulationEngine } = require(root+'/engine/simulation.js');
const P = JSON.parse(require('fs').readFileSync(process.argv[2],'utf8'));
const d = require(root+'/data/migrations.js').migratePresetSnapshot(P);
const seed=+process.argv[3], armedN=+process.argv[4], crewHp=+process.argv[5], maxSec=+(process.argv[6]||600);
const e = new SimulationEngine(d.weapons, d.creatures); e.setBuildingCatalog(d.buildings); e.setSimulationSeed(seed);
if (P.deckLayout) e.applyDeckLayout(P.deckLayout);
const B=()=>e.behemoth.buildingSlots, A=()=>e.crewAgents;
const LO=process.env.LOADOUT||'mixed';
if (LO!=='mixed') { const cur=e.currentDeckLoadout(); for (const k of Object.keys(cur)) if (cur[k]) cur[k]=LO; e.applyDeckLoadout(cur, d.weapons); }
e.autoAssignCrew('housing'); e.autoAssignCrew('job');
for (const a of A()) { a.hp=crewHp; a.maxHp=crewHp; }
// kits on every housing / workplace (first utility slot), then arm the first N crew who can draw a charge
for (const s of B()) if (s.utilities && s.utilities.length) { s.utilities = s.utilities.map(()=>null); e.addUtility(s.id,'pdk',0); }
const cand=A().filter(a=>e.findKitFor(a)).map(a=>a.id);
const hp0=new Map(B().map(s=>[s.id,s.maxHealth]));
e.spawnCreature('veilfangs', true);
let t=0, armedAt=-1, end='timeout';
const crewHp0=A().reduce((n,a)=>n+a.hp,0), n0=A().length;
const kitCharges=()=>B().reduce((n,s)=>n+(s.utilities||[]).reduce((m,u)=>m+(u?u.charges:0),0),0);
const k0=kitCharges();
let hullMin=e.behemoth.hullHp;
for (;t<maxSec;t+=1/60){ e.tick(1/60);
  if (armedAt<0 && e.behemoth.inCombat){ armedAt=t; if(armedN>0) e.engageCrew(cand.slice(0,armedN)); }
  const c=e.creatures.find(c=>c.defId==='veilfangs'); if(!c){end='gone';break;} if(c.hp<=0){end='killed';break;}
}
const res={lo:LO,cand:cand.length,seed,armedN,crewHp,end,t:+t.toFixed(1),armedAt:+armedAt.toFixed(1),
  chargesUsed:k0-kitCharges(), crewAlive:A().length, crewDead:n0-A().length, crewHpLost:+(crewHp0-A().reduce((n,a)=>n+a.hp,0)).toFixed(1),
  ammo:e.stats.totalAmmoConsumed, hullLost:+(1000-e.behemoth.hullHp).toFixed(1),
  buildings:B().map(s=>({id:s.building.id, cat:s.building.category, max:s.maxHealth, hp:+Math.max(0,s.health).toFixed(1)}))};
console.log(JSON.stringify(res));
