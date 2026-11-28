import {afterEach,beforeEach,expect,test} from 'bun:test';
import {setupVesselDomGlobals} from './helpers/vessel-dom';
import {createZoneGuide} from '../src/onboarding/zone-guide-view.js';
import {HISTORICAL_AGENTS} from '../src/alchm-chart/historical-agents.js';
let env:any,guide:any,listeners:Map<string,Function>,status:Function,stops:number;
const agent=HISTORICAL_AGENTS[0],flush=()=>new Promise(resolve=>setTimeout(resolve,130));
beforeEach(()=>{env=setupVesselDomGlobals();listeners=new Map();status=()=>{};stops=0;const create=env.document.createElement;
  env.document.createElement=(tag:string)=>{const node=create(tag);if(tag==='dialog'){node.open=false;node.showModal=()=>{node.open=true;node.setAttribute('open','');};node.close=()=>{node.open=false;node.attrs.delete('open');node.dispatchEvent({type:'close'});};}return node;};
});
afterEach(()=>{guide?.destroy();guide=null;env.cleanup();});
function create(options:any={}){
  const client={isLive:true,conn:{},isApplied:()=>true,onStatus(cb:Function){status=cb;cb();return()=>stops++;},
    subscribe(table:string,cb:Function){listeners.set(table,cb);return()=>stops++;}};
  guide=createZoneGuide({client,...options});return client;
}
function publish(tableState='Seated',zone=0){
  listeners.get('zone')!(Array.from({length:11},(_,zone_id)=>({zone_id,owner:zone_id===0?4:null,control:100})));
  listeners.get('agent_chart')!([{identity:'npc',handle:agent.handle}]);listeners.get('player')!([{identity:'player',handle:'Seeker'}]);
  listeners.get('melee_table')!([{table_id:11,zone_id:zone,state:tableState}]);
  listeners.get('melee_seat')!([{seat_id:1,table_id:11,occupant:'npc',faction:agent.faction,is_human:false}]);
  listeners.get('melee_queue')!([]);
}
const button=(text:string)=>env.document.querySelectorAll('button').find((node:any)=>node.textContent.startsWith(text));
test('zone guide exposes ownership and real agent faction separately and routes exact watch/result IDs',async()=>{
  const actions:any[]=[];create({getFaction:()=>4,onWatch:(...args:any[])=>actions.push(['watch',...args]),onReview:(...args:any[])=>actions.push(['review',...args])});
  publish();await flush();guide.open(0);
  const detail=env.document.querySelector('[aria-label="Selected zone"]');
  expect(detail.textContent).toContain('Territory owner: Mars');expect(detail.textContent).toContain(`${agent.factionName} faction`);
  button('Watch ongoing round').click();await flush();expect(actions).toEqual([['watch',0,'11']]);
  listeners.get('melee_table')!([{table_id:11,zone_id:0,state:'Resolved'}]);await flush();guide.open(0);
  expect(detail.textContent).toContain('Last observed participants');expect(button('Watch ongoing round')).toBeUndefined();
  button('Recent round results').click();await flush();expect(actions.at(-1)).toEqual(['review',0,'11']);
});
test('queued players and players already seated elsewhere cannot queue twice',async()=>{
  create({getFaction:()=>4,getIdentity:()=> 'player'});publish();listeners.get('melee_queue')!([{identity:'player',zone_id:0}]);await flush();guide.open(0);
  expect(button('Already queued here').disabled).toBe(true);
  listeners.get('melee_seat')!([{seat_id:2,table_id:11,occupant:'player',faction:4,is_human:true}]);await flush();guide.open(1);
  expect(button('Play your live hand · House I')).toBeDefined();expect(button('Join next deal').disabled).toBe(true);
});
test('snapshots create movement observations only after a real newer deployment; disconnect clears positions',async()=>{
  const client=create();publish('Resolved');await flush();guide.open(0);
  expect(env.document.querySelector('.pk-zone-movements').textContent).toContain('No zone changes');
  listeners.get('melee_table')!([{table_id:12,zone_id:4,state:'Resolved'}]);listeners.get('melee_seat')!([{seat_id:2,table_id:12,occupant:'npc',faction:agent.faction,is_human:false}]);await flush();
  expect(env.document.querySelector('.pk-zone-movements').textContent).toContain('House I → House V');
  client.isLive=false;status();expect(env.document.querySelector('.pk-zone-status').textContent).toContain('Offline');
  expect(env.document.querySelector('.pk-zone-occupants').children).toHaveLength(0);
  guide.destroy();expect(stops).toBe(7);
});
test('exploration preserves a paused practice and offers Resume rather than silently replacing its wager',async()=>{
  let resumed=0,started=0;create({getPracticeRound:()=>({zoneId:5,state:'Playing'}),onResume:()=>resumed++,onPractice:()=>started++});
  publish();await flush();guide.open(0);expect(button('Practice here')).toBeUndefined();button('Resume practice · Spire I').click();await flush();
  expect(resumed).toBe(1);expect(started).toBe(0);
});
