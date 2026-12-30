import re
def els(s):
    return [m.start() for m in re.finditer(r'<SliderInput\b',s)]
def run(path, imp_after, imp, props):
    s=open(path).read()
    n0=len(re.findall(r'type="range"',s))
    s,n=re.subn(r'<input(\s+)type="range"\s+',r'<SliderInput\1',s)
    assert n==n0,(n,n0)
    used=set(); out='';pos=0
    for st in els(s):
        end=s.index('/>',st); el=s[st:end]
        ks=[k for k in props if re.search(r"(update\w+\(|\.\.\.prev, )'?"+re.escape(k)+r"\b",el)]
        assert len(ks)<=1 or set(ks)=={'groupMinSize','groupMaxSize'},(ks,el)
        out+=s[pos:st]
        if ks:
            k=ks[0]; used.add(k); el='<SliderInput '+props[k]+el[len('<SliderInput'):]
        out+=el; pos=end
    s=out+s[pos:]
    print(path,n,'unused',set(props)-used)
    assert imp_after in s
    s=s.replace(imp_after,imp_after+'\n'+imp,1)
    open(path,'w').write(s); return s
P='src/components/BalancingPanel.tsx'
B={
'fireDuration':'unit="s" typedMin={0.05}','dps':'typedMin={0}','dpp':'typedMin={0}','fireRate':'unit="/s" typedMin={0.01}',
'distance':'unit="m" uuScale={100}','projectileSpeed':'unit="m/s" uuScale={100} uuUnit="UU/s" typedMin={1}','aoe':'unit="m" uuScale={100}',
'aoeFalloff':'percent','ammoCapacity':'typedMin={1}','reloadTime':'unit="s" typedMin={0}','powerDraw':'unit="kW" typedMin={0}',
'turnSpeed':'unit="°/s" typedMin={0.1}','airConeRadius':'unit="m" uuScale={100}','coneRadius':'unit="m" uuScale={100}',
'shootingArea':'unit="m" uuScale={100} typedMax={1200}','spreadDeg':'unit="°" typedMax={180}','duration':'unit="s"',
'energyResistance':'percent','movementSpeed':'unit="kts" uuScale={825} uuUnit="UU/s" typedMin={0.1}','aggroRadiusMeters':'unit="m" uuScale={100} typedMin={1}',
'quantity':'integer typedMax={300}','waveCount':'integer','waveTriggerPct':'percent','crowdDispersion':'unit="m" uuScale={100} typedMin={1}',
'underwaterInterval':'unit="s" typedMin={0.1}','surfaceInterval':'unit="s" typedMin={0.1}','crewAttackInterval':'unit="s"',
'radius':'unit="m" uuScale={100} typedMin={0.1}','turningRate':'unit="°/s" typedMin={0.1}','chargeWindup':'unit="s"','ramBurstSpeed':'unit="×"','ramBurstAccel':'unit="×"',
'strikeRamMass':'typedMin={0}','spikeCount':'integer typedMin={0}','spikeDamage':'typedMin={0}','spikeHullDamage':'typedMin={0}','spikeCrewDamage':'typedMin={0}',
'spikeCrewChance':'percent','key':'unit="%" typedMax={100}','interestCooldown':'unit="s"','retreatDistanceM':'unit="m" uuScale={100} typedMin={1}',
'calmDelay':'unit="s" typedMin={0}','calmRatePerMin':'unit="%"','dodgeChance':'percent','dodgeReactionTime':'unit="s"','dodgeSpeedMultiplier':'unit="×" typedMin={0}',
'maxHealth':'unit="HP" typedMin={1}','powerBonus':'unit="kW"','requiredCrew':'integer','maxCrew':'integer',
'underwaterDamageReduction':'percent','hullHp':'unit="HP" typedMin={100}','overdrivePowerDraw':'unit="kW"',
'instaKillChance':'percent','damageFrequency':'unit="/s" typedMin={0.01}','damageAmount':'typedMin={0}','pdwDamage':'typedMin={0}',
'pdwRange':'unit="m" uuScale={100} typedMin={1}','pdwFireRate':'unit="/s" typedMin={0.01}',
}
s=run(P,"import { StatHelp } from './StatHelp';","import { SliderInput } from './SliderInput';",B)
# clamped slider values: the box must show the real one
for a,b in [('Math.min(50, normalizeSpeedToKnots(selectedCreature.movementSpeed))','normalizeSpeedToKnots(selectedCreature.movementSpeed)'),('Math.min(1000, selectedBuilding.maxHealth)','selectedBuilding.maxHealth')]:
    assert s.count(a)==1; s=s.replace(a,b)
# header number boxes that duplicated a slider -> plain readouts
def hdr(s,key,expr,cls):
    c=[]
    for m in re.finditer(r'<input\s+type="number"',s):
        e=s.index('/>',m.start())+2; el=s[m.start():e]
        if re.search(r"(update\w+\('|prev, )"+key+r"\b",el): c.append((m.start(),e))
    assert len(c)==1,(key,c); a,e=c[0]
    return s[:a]+f'<span className="{cls} font-bold">{{{expr}}}</span>'+s[e:]
s=hdr(s,'hp','selectedCreature.hp.toLocaleString()','text-rose-400')
s=hdr(s,'movementSpeed','normalizeSpeedToKnots(selectedCreature.movementSpeed)','text-cyan-400')
s=hdr(s,'quantity','selectedCreature.quantity','text-cyan-400')
s=hdr(s,'crowdDispersion','selectedCreature.crowdDispersion ?? 61.5','text-cyan-400')
s=hdr(s,'strikeDamageRate','selectedCreature.strikeDamageRate','text-red-400')
s=hdr(s,'maxHealth','selectedBuilding.maxHealth','text-emerald-400')
s=hdr(s,'hullHp','(combatConfig?.hullHp ?? 10000).toLocaleString()','text-rose-300')
# shooting area cap
i=s.index("updateWeapon('shootingArea'"); a=s.rindex('<SliderInput',0,i)
el=s[a:i]; assert 'max="50"' in el; s=s[:a]+el.replace('max="50"','max="1200"')+s[i:]
s=s.replace('<span>Range: 10 - 2,000 HP</span>','<span>Slider: 10 - 1,000 HP</span>')
# quantity slider as high as the swarm tiers allow
i=s.index("updateCreature('quantity'"); a=s.rindex('<SliderInput',0,i)
el=s[a:i]; assert 'max="100"' in el; s=s[:a]+el.replace('max="100"','max="300"')+s[i:]
open(P,'w').write(s)
S='unit="s" typedMin={0}'
N={'speed':'typedMin={0}','speedMultiplier':'unit="×" typedMin={0}','minDistance':'unit="m" typedMin={0}','damage':'typedMin={0}','cooldown':S,'stunDuration':S,
'duration':S,'stunChance':'unit="%" typedMax={100}','chance':'unit="%" typedMax={100}','decayRate':'typedMin={0}','minGlideSpeed':'unit="kts"','spreadRadius':'unit="m" typedMin={0}',
'spacing':'unit="m" typedMin={1}','flockSeparationDist':'unit="m" typedMin={1}','healthPercent':'unit="%" typedMin={0} typedMax={100}','repeatCount':'integer','groupMinSize':'integer','groupMaxSize':'integer',
'dissipateDuration':S,'squadAssaultDuration':S,'regroupDuration':S,'reactionCooldown':S,'regroupAngleOffset':'unit="°" typedMin={0} typedMax={360}','ringRadius':'unit="m"',
'stageDuration':S,'depthsInterval':'unit="s" typedMin={0.1}','surfaceInterval':'unit="s" typedMin={0.1}','orbitRadius':'unit="m" typedMin={1}','drainTargetCount':'integer','targetDamage':'typedMin={0}'}
Q='src/components/behavior/NodePropertiesInspector.tsx'
src=open(Q).read(); first=re.search(r"^import .*? from '\.\./.*?;$",src,re.M|re.S)
line=[l for l in src.split('\n') if l.startswith('import') and l.endswith(';')][0]
t=run(Q,line,"import { SliderInput } from '../SliderInput';",N)
# crewAttackChance exists both as 0-1 and 0-100 sliders
def f(m):
    el=m.group(0)
    if "'crewAttackChance'" not in el: return el
    return el.replace('<SliderInput','<SliderInput unit="%" typedMax={100}' if '* 100' in el else '<SliderInput percent',1)
t=re.sub(r'<SliderInput\b.*?/>',f,t,flags=re.S)
open(Q,'w').write(t)
