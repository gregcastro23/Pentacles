import {zoneName} from './zone-name.js';
import {PLANET_NAMES,canAccessZone} from '../alchm-chart/zone-access.js';
import {planetIdx,enumTag,FACTION_ARCHETYPES} from '../alchm-chart/war-model.js';
import {HISTORICAL_AGENTS} from '../alchm-chart/historical-agents.js';
import {historicalSeatIdentity,FACTION_HEX_COLORS} from '../lib/agents/historical-agent-identity.js';

const GLYPHS=['☉','☽','☿','♀','♂','♃','♄','♅','♆','♇'];
const SUITS=['Wands','Pentacles','Swords','Cups'];
const field=(row,snake,camel)=>row?.[snake]??row?.[camel];
const identity=value=>String(value?.toHexString?.()??value?.__identity__??value??'').replace(/^0x/i,'').toLowerCase();
const id=value=>typeof value==='number'&&!Number.isSafeInteger(value)?null:/^(0|[1-9][0-9]*)$/.test(String(value))?String(value):null;
const active=state=>['mustering','seated','playing'].includes(String(enumTag(state,'')).toLowerCase());
const complete=state=>String(enumTag(state,'')).toLowerCase()==='resolved';
const newer=(a,b)=>BigInt(a)>BigInt(b);
export const ZONE_GUIDE_INTRO='The Pentacle has eleven territories and ten planetary factions. Territory ownership and the agents seated there are different: rival factions can contest the same zone. Historical agents are not permanently assigned to a House or Spire.';

/** Public observations only. Missing snapshots never acquire seeded ownership or occupants. */
export function buildZoneGuide({zones=[],agents=[],seats=[],tables=[],players=[],queue=[],live=false,faction=null}={}) {
  const zoneRows=new Map(zones.map(row=>[Number(field(row,'zone_id','zoneId')),row]));
  const people=new Map([...players,...agents].map(row=>[identity(row.identity),row]));
  const agentIds=new Set(agents.map(row=>identity(row.identity)));
  const latest=new Map(),playing=new Map();
  if(live)for(const row of tables){
    const tableId=id(field(row,'table_id','tableId')),zoneId=Number(field(row,'zone_id','zoneId'));
    if(tableId==null||!Number.isInteger(zoneId)||zoneId<0||zoneId>10||(!active(row.state)&&!complete(row.state)))continue;
    const table={id:tableId,zoneId,roundIndex:id(field(row,'round_index','roundIndex')),state:active(row.state)?'active':'complete',
      seatCount:Number(field(row,'seat_count','seatCount'))||0,trumpSuit:String(enumTag(field(row,'trump_suit','trumpSuit'),'')).toLowerCase()};
    if(!latest.has(zoneId)||newer(tableId,latest.get(zoneId).id))latest.set(zoneId,table);
    if(active(row.state)&&(!playing.has(zoneId)||newer(tableId,playing.get(zoneId).id)))playing.set(zoneId,table);
  }
  const occupants=table=>table?seats.filter(row=>id(field(row,'table_id','tableId'))===table.id).flatMap(row=>{
    const seatId=id(field(row,'seat_id','seatId'));if(seatId==null)return[];
    const who=identity(row.occupant);if(!who)return[];
    const person=people.get(who),isHuman=field(row,'is_human','isHuman');
    const handle=person?.handle||'Participant awaiting profile';
    const historical=agentIds.has(who)&&isHuman===false?historicalSeatIdentity({handle,isHuman:false}):null;
    const team=planetIdx(row.faction);
    return[{identity:who,seatId,tableId:table.id,zoneId:table.zoneId,handle,isHuman:isHuman===true,faction:team,
      factionName:team==null?'Faction unknown':PLANET_NAMES[team],agentKey:historical?.key,portrait:historical?.portrait,
      roleLabel:isHuman===true?'Player':historical?'Historical agent':'Participant',observation:table.state==='active'?'active':'last-seen'}];
  }).sort((a,b)=>BigInt(a.seatId)<BigInt(b.seatId)?-1:1):[];
  const ownerKnown=zone=>!!live&&zoneRows.has(zone)&&Object.hasOwn(zoneRows.get(zone),'owner');
  const owners=Array.from({length:11},(_,zone)=>ownerKnown(zone)?planetIdx(zoneRows.get(zone).owner):null);
  const factionId=planetIdx(faction);
  const result=Array.from({length:11},(_,zone)=>{
    const kind=zone<5?'house':zone<10?'spire':'crown',adjacentHouses=kind==='spire'?[zone-5,(zone-5+4)%5]:[];
    const row=zoneRows.get(zone),ownershipKnown=ownerKnown(zone),owner=ownershipKnown?planetIdx(row.owner):null;
    const known=kind==='house'||(kind==='spire'?adjacentHouses: [5,6,7,8,9]).every(ownerKnown);
    const access=factionId==null?null:canAccessZone(zone,factionId,owners);
    const table=playing.get(zone)||null,last=latest.get(zone),current=occupants(table),recent=table?[]:occupants(last);
    const accessRule=kind==='house'?'Every faction can enter a House. Start learning here.':kind==='spire'
      ?`Your faction must hold ${adjacentHouses.map(zoneName).join(' or ')} to enter this Spire.`
      :'Your faction must hold at least two Spires to enter the Crown.';
    return{id:zone,name:zoneName(zone),kind,adjacentHouses,weight:kind==='house'?1:kind==='spire'?2:3,
      description:kind==='house'?'One of five outer Houses: the entry territories for faction play.':kind==='spire'?'One of five Spires: control an adjacent House to advance inward.':'The central Crown: a contest for factions holding two Spires.',
      accessRule,ownershipKnown,owner,ownerName:ownershipKnown?(owner==null?'Unclaimed':PLANET_NAMES[owner]):'Awaiting live ownership',
      control:ownershipKnown&&Number.isFinite(Number(row.control))?Number(row.control):null,
      access:{status:kind==='house'?'open':!live||!known||factionId==null?'unknown':access?'open':'locked',
        reason:kind==='house'?'Open to all factions.':!live||!known?'Live ownership must be synced before access can be confirmed.':factionId==null?'Register a live faction to check your access.':access?'Your faction meets the territory requirement.':accessRule},
      trumpSuit:SUITS[zone%4],table,lastTable:last||null,occupants:current,recentOccupants:recent,
      queuedIdentities:live?queue.filter(row=>Number(field(row,'zone_id','zoneId'))===zone).map(row=>identity(row.identity)).filter(Boolean):[],
      occupancyStatus:!live?'Sync the live feed to see agents and players.':table?`${current.length} seated participants in the active round.`:recent.length?'Last observed in the most recent completed round; no active round here.':'No seated participants observed.'};
  });
  const observations=new Map();
  for(const zone of result)for(const person of [...zone.recentOccupants,...zone.occupants]){
    const old=observations.get(person.identity);
    if(!old||person.observation==='active'&&old.observation!=='active'||person.observation===old.observation&&newer(person.tableId,old.tableId))observations.set(person.identity,person);
  }
  return{source:live?'live':'offline',explanation:ZONE_GUIDE_INTRO,zones:result,observations:[...observations.values()],
    factions:PLANET_NAMES.map((name,index)=>({id:index,name,glyph:GLYPHS[index],color:FACTION_HEX_COLORS[index],
      archetype:FACTION_ARCHETYPES[index].archetype,description:FACTION_ARCHETYPES[index].tactic,
      agents:HISTORICAL_AGENTS.filter(agent=>agent.faction===index).map(agent=>({key:agent.key,handle:agent.handle})),
      ownedZones:result.filter(zone=>zone.ownershipKnown&&zone.owner===index).map(zone=>zone.id)}))};
}
