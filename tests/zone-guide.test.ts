import {expect,test} from 'bun:test';
import {buildZoneGuide} from '../src/shared/zone-guide.js';
import {HISTORICAL_AGENTS} from '../src/alchm-chart/historical-agents.js';
const agent=HISTORICAL_AGENTS[0];
const zones=()=>Array.from({length:11},(_,zone_id)=>({zone_id,owner:null,control:0}));
function data(){return{live:true,zones:zones(),agents:[{identity:'abc',handle:agent.handle}],players:[],
  tables:[{table_id:'9007199254740993',zone_id:0,round_index:8,state:'Seated',trump_suit:{tag:'Cups'}}],
  seats:[{seat_id:'9007199254740995',table_id:'9007199254740993',occupant:'0xABC',faction:agent.faction,is_human:false}]};}
test('explains all eleven zones and all ten faction rosters without assigning catalog agents to empty zones',()=>{
  const model=buildZoneGuide();expect(model.zones).toHaveLength(11);expect(model.factions).toHaveLength(10);
  expect(model.factions.flatMap(f=>f.agents)).toHaveLength(HISTORICAL_AGENTS.length);
  expect(model.zones.every(z=>!z.ownershipKnown&&z.occupants.length===0&&z.recentOccupants.length===0)).toBe(true);
  expect(model.zones[0].access.status).toBe('open');expect(model.zones[10].access.status).toBe('unknown');
  expect(model.zones[5].adjacentHouses).toEqual([0,4]);expect(model.zones[10].accessRule).toContain('two Spires');
});
test('territory ownership, seated identity and faction remain separate, with exact large IDs',()=>{
  const rows=data();rows.zones[0].owner=4 as any;const zone=buildZoneGuide(rows).zones[0];
  expect(zone.ownerName).toBe('Mars');expect(zone.occupants[0]).toMatchObject({handle:agent.handle,factionName:agent.factionName,
    agentKey:agent.key,observation:'active',seatId:'9007199254740995'});
  expect(zone.table).toMatchObject({id:'9007199254740993',state:'active',trumpSuit:'cups'});
});
test('spire and Crown eligibility use real ownership, with unknown snapshots kept unknown',()=>{
  const rows=data();rows.zones[0].owner=4 as any;
  expect(buildZoneGuide({...rows,faction:4}).zones[5].access.status).toBe('open');
  expect(buildZoneGuide({...rows,faction:4}).zones[6].access.status).toBe('open');
  expect(buildZoneGuide({...rows,faction:4}).zones[7].access.status).toBe('locked');
  rows.zones[5].owner=4 as any;rows.zones[7].owner=4 as any;
  expect(buildZoneGuide({...rows,faction:4}).zones[10].access.status).toBe('open');
  expect(buildZoneGuide({...rows,zones:rows.zones.slice(0,7),faction:4}).zones[10].access.status).toBe('unknown');
});
test('completed rounds are last observations, with no pretend active seat or lost results destination',()=>{
  const rows=data();rows.tables[0].state='Resolved';const model=buildZoneGuide(rows),zone=model.zones[0];
  expect(zone.table).toBeNull();expect(zone.lastTable.id).toBe('9007199254740993');expect(zone.occupants).toEqual([]);
  expect(zone.recentOccupants[0].observation).toBe('last-seen');expect(model.observations).toHaveLength(1);
  expect(buildZoneGuide({...rows,live:false}).observations).toEqual([]);
});
test('a newer deployment changes observed zones without duplicating an agent or leaking player identity into NPC art',()=>{
  const rows=data();rows.tables[0].state='Resolved';rows.tables.push({...rows.tables[0],table_id:'9007199254740998',zone_id:4});
  rows.seats.push({...rows.seats[0],seat_id:'9007199254740999',table_id:'9007199254740998'});
  expect(buildZoneGuide(rows).observations.map(person=>person.zoneId)).toEqual([4]);
  rows.seats[1].is_human=true;rows.players=[{identity:'abc',handle:agent.handle}] as any;
  expect(buildZoneGuide(rows).zones[4].recentOccupants[0].portrait).toBeUndefined();
});
test('SDK camel casing and tagged owner values are supported, while malformed table rows are excluded',()=>{
  const rows=data(),camel=(row:any)=>Object.fromEntries(Object.entries(row).map(([k,v])=>[k.replace(/_([a-z])/g,(_,c)=>c.toUpperCase()),v]));
  const model=buildZoneGuide({...rows,zones:rows.zones.map(z=>({...camel(z),owner:{tag:'Some',value:{tag:'Moon'}}})),
    tables:rows.tables.map(camel),seats:rows.seats.map(camel)});
  expect(model.zones[0].ownerName).toBe('Moon');expect(model.zones[0].occupants[0].agentKey).toBe(agent.key);
  expect(buildZoneGuide({...rows,tables:[{...rows.tables[0],table_id:9007199254740994}]}).observations).toEqual([]);
  expect(buildZoneGuide({...rows,zones:[{zone_id:0}]}).zones[0].ownershipKnown).toBe(false);
});
