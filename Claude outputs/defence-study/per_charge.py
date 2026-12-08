# Price-free per-charge comparison from runs3.jsonl (no economy data needed)
import json,statistics as st,os
R=[json.loads(l) for l in open(os.path.join(os.path.dirname(__file__),'runs3.jsonl'))]
def mult(fr):
    if fr<=0: return 0.8
    return 0.2 if fr>=0.66 else 0.4 if fr>=0.33 else 0.6
def rf(b): fr=b['hp']/b['max']; return (1-fr)*mult(fr) if fr<1 else 0.0
def agg(g): return dict(
    t=st.mean(r['t'] for r in g), ch=st.mean(r['chargesUsed'] for r in g),
    rep=st.mean(sum(rf(b) for b in r['buildings']) for r in g),
    hp=st.mean(sum(b['max']-b['hp'] for b in r['buildings']) for r in g),
    dead=st.mean(r['crewDead'] for r in g), crew=st.mean(r['crewHpLost'] for r in g),
    ammo=st.mean(r['ammo'].get('Kinetic Shells',0)+r['ammo'].get('Energy Cells',0) for r in g))
for lo in ['mixed','photon_gun']:
    prev=None; base=None
    for n in [0,5,10,20]:
        a=agg([r for r in R if r['lo']==lo and r['armedN']==n])
        if n==0: base=prev=(0,a); print(lo, 0, {k:round(v,3) for k,v in a.items()}); continue
        for tag,(n0,b) in (('avg',(0,base[1])),('marg',prev)):
            dn=n-n0
            print(f"  {lo} {n:2} {tag:4} per charge: time {(b['t']-a['t'])/dn:5.1f}s  repair {(b['rep']-a['rep'])/dn:.4f}  bldHP {(b['hp']-a['hp'])/dn:5.1f}  deaths {(b['dead']-a['dead'])/dn:.3f}  crewHP {(b['crew']-a['crew'])/dn:5.1f}  ammo {(b['ammo']-a['ammo'])/dn:5.1f}")
        prev=(n,a)
