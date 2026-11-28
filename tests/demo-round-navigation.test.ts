import {afterEach,beforeEach,expect,test} from 'bun:test';
import '../public/arcanaTrickEngine.js';
import {FactionWarInstance} from '../src/alchm-chart/faction-war.js';
import {DemoSession,getDemoSession} from '../src/alchm-chart/demo-session.js';
import {validatePausedDemo} from '../src/onboarding/demo-navigation.js';
import {advancePracticeAgent} from '../src/alchm-chart/practice-round.js';
import {createPlayerSetup,practiceCardsForSetup} from '../src/onboarding/player-setup.js';
import {setupVesselDomGlobals} from './helpers/vessel-dom';
let env:any;const wars:FactionWarInstance[]=[];
beforeEach(()=>{env=setupVesselDomGlobals();});
afterEach(()=>{for(const war of wars.splice(0))war.destroy();env.cleanup();});
function mount(options:any={}){
  const host=env.document.createElement('div');env.document.body.append(host);
  const war=new FactionWarInstance({el:host,myFaction:0,myIdentity:'demo-seeker',practicePacing:'watch',practiceEntryUnits:.25,...options});
  wars.push(war);war.mount();return war;
}
test('exploration releases rendering without refunding and restoration retains the exact trick, deal and entry',()=>{
  const profile=createPlayerSetup({now:Date.UTC(2026,10,27),handle:'Lyra'});
  const war=mount({practiceProfile:profile,practiceCards:practiceCardsForSetup(profile)});
  const table=war._createPracticeTable(5,{});war.showMeleeTable(table);
  const engine=(globalThis as any).ArcanaTrickEngine;
  while(!table.seats.find((seat:any)=>seat.seatId===table.turnSeat)?.isHuman)advancePracticeAgent(table,engine);
  const view=war._meleeView!.instance;view.setData({table,seats:table.seats});
  const card=view._myCards().find((card:any)=>view._legalIds()?.has(card.card_id));
  war._handlePracticeCardPlay(table,card.card_id,view);
  expect(table.plays.some((play:any)=>play.cardId===card.card_id)).toBe(true);
  expect(view._myCards()).toHaveLength(11);
  const original=table.initialDeal,entry=structuredClone(table.practiceEntry),before=getDemoSession().snapshot();
  const released=war.releasePracticeRound();expect(released).toBe(table);war.destroy();
  expect(getDemoSession().snapshot()).toEqual(before);
  const resumed=mount({practiceProfile:profile});resumed.showMeleeTable(released);
  expect(resumed._meleeView!.instance.table).toBe(table);
  expect(table.initialDeal).toBe(original);expect(table.practiceEntry).toEqual(entry);
  expect(getDemoSession().snapshot()).toEqual(before);
  resumed.destroy();const after=getDemoSession().snapshot();
  for(const axis of ['essence','spirit','matter','substance'])expect(after.balances[axis]).toBeCloseTo(before.balances[axis]+.25,4);
});
test('a live-board practice entry adopts the paused table instead of registering another stake',()=>{
  const table={isPractice:true,practiceId:'kept',zoneId:10,currentTrick:3};let takes=0;
  const war=mount({hooks:{onTakePausedPractice:()=>{takes++;return table;}}});
  expect(war._createPracticeTable(0,{})).toBe(table);expect(takes).toBe(1);
});
test('read-only local review cannot replace the retained active practice reservation',()=>{
  const war=mount();war._meleeView={instance:{table:{isPractice:true,practiceReadOnly:true}}} as any;
  expect(war.releasePracticeRound()).toBeNull();war._meleeView=null;
});

test('external recovery of a detached round removes stale Resume ownership without erasing the newer wallet',()=>{
  const saved=new Map(),storage={getItem:(key:string)=>saved.get(key)??null,setItem:(key:string,value:string)=>saved.set(key,value)};
  const owner=new DemoSession({storage}),profile=createPlayerSetup({now:Date.UTC(2026,10,27)});
  const table=owner.registerRound({isPractice:true,state:'Playing',practiceChart:profile.chart,seats:[{seatId:1},{seatId:2}]},{entryUnits:.25});
  const other=new DemoSession({storage});other.recoverPendingEntries();const latest=other.snapshot();
  expect(()=>validatePausedDemo(owner,table)).toThrow('Player & 3D vessel');
  expect(table.practiceSuspended).toBe(true);expect(owner.refresh()).toEqual(latest);
  expect(other.refresh()).toEqual(latest);
});
