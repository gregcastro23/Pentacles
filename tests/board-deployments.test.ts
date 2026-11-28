import {afterEach,beforeEach,expect,test} from 'bun:test';
import {resolveBoardParticipants,boardTravelPoint,type BoardTables} from '../src/lib/agents/board-participants';
import {BoardAvatarLayer} from '../src/lib/agents/board-avatar-layer';
import {HISTORICAL_AGENTS} from '../src/alchm-chart/historical-agents.js';
import {setupVesselDomGlobals} from './helpers/vessel-dom';
const agent=HISTORICAL_AGENTS[0];
function rows():BoardTables{return{melee_table:[{table_id:1,zone_id:0,state:'Resolved'}],melee_seat:[{table_id:1,seat_id:1,occupant:'abc',is_human:false,faction:agent.faction,score:60}],
  agent_chart:[{identity:'abc',handle:agent.handle}],agent_rating:[]};}
test('latest completed locations are explicitly last-seen and never become active seats',()=>{
  const data=rows();expect(resolveBoardParticipants(data)).toEqual([]);
  const [person]=resolveBoardParticipants(data,{includeRecent:true});expect(person.observation).toBe('last-seen');expect(person.round.phase).toBe('complete');
  expect(person.round.activity).toContain('Last observed');expect(person.zoneId).toBe(0);
});
test('one stable agent follows its newer table across zones without cloning old retained seats',()=>{
  const data=rows(),first=resolveBoardParticipants(data,{includeRecent:true})[0];
  data.melee_table.push({table_id:2,zone_id:5,state:'Resolved'});data.melee_seat.push({...data.melee_seat[0],table_id:2,seat_id:2});
  const next=resolveBoardParticipants(data,{includeRecent:true});expect(next).toHaveLength(1);expect(next[0].id).toBe(first.id);expect(next[0].zoneId).toBe(5);
  data.melee_table[0].state='Seated';expect(resolveBoardParticipants(data,{includeRecent:true})[0]).toMatchObject({zoneId:0,observation:'active'});
});
test('settled history cannot seed unobserved agents or revive missing identities',()=>{
  const data=rows();data.agent_chart=[];expect(resolveBoardParticipants(data,{includeRecent:true})).toEqual([]);
  data.agent_chart=[{identity:'different',handle:agent.handle}];expect(resolveBoardParticipants(data,{includeRecent:true})).toEqual([]);
});
test('a new table snapshot arriving before its seats retains the last confirmed location',()=>{
  const data=rows();data.melee_table.push({table_id:2,zone_id:0,state:'Resolved'});
  expect(resolveBoardParticipants(data,{includeRecent:true})[0]).toMatchObject({tableId:'1',observation:'last-seen'});
  data.melee_seat.push({...data.melee_seat[0],table_id:2,seat_id:2});
  expect(resolveBoardParticipants(data,{includeRecent:true})[0].tableId).toBe('2');
});
test('deployment interpolation follows the short azimuth path and exact endpoints',()=>{
  const from={alt:10,az:350},to={alt:40,az:10};
  expect(boardTravelPoint(from,to,0)).toEqual(from);expect(boardTravelPoint(from,to,1)).toEqual(to);
  expect(boardTravelPoint(from,to,.5)).toEqual({alt:25,az:0});expect(boardTravelPoint(from,to,2)).toEqual(to);
});
let env:any;
beforeEach(()=>{env=setupVesselDomGlobals();});afterEach(()=>env.cleanup());
test('map reconciliation preserves the marker and starts travel on real zone changes; reduced motion snaps',()=>{
  const board:any=Object.create(BoardAvatarLayer.prototype);
  Object.assign(board,{root:env.document.createElement('div'),markers:new Map(),directions:new Map(),rosterButton:env.document.createElement('button'),
    motion:{matches:false},intersecting:true,budget:{invalidate(){}},updateAvailability(){},refreshRoster(){},refreshInspector(){}});
  env.document.body.append(board.root);const data=rows();
  board.reconcile(resolveBoardParticipants(data,{includeRecent:true}),'live',false);
  const first=[...board.markers.values()][0] as any,button=first.button,origin=board.directions.get(first.participant.id);
  data.melee_table=[{table_id:2,zone_id:5,state:'Resolved'}];data.melee_seat=[{...data.melee_seat[0],table_id:2,seat_id:2}];
  board.reconcile(resolveBoardParticipants(data,{includeRecent:true}),'live',true);
  const next=[...board.markers.values()][0] as any;expect(next.button).toBe(button);expect(next.travel.from).toEqual(origin);
  expect(next.travel.to).toEqual(board.directions.get(next.participant.id));expect(next.button.getAttribute('aria-label')).toContain('last observed at Spire I');
  board.motion.matches=true;data.melee_table=[{table_id:3,zone_id:10,state:'Resolved'}];data.melee_seat=[{...data.melee_seat[0],table_id:3}];
  board.reconcile(resolveBoardParticipants(data,{includeRecent:true}),'live',true);expect(next.travel).toBeUndefined();expect(next.participant.zoneId).toBe(10);
});
