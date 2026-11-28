import { afterEach, beforeEach, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';
import { FactionWarInstance } from '../src/alchm-chart/faction-war.js';

let env:ReturnType<typeof setupVesselDomGlobals>,view:MeleeTableInstance|undefined;
beforeEach(()=>{env=setupVesselDomGlobals();});
afterEach(()=>{view?.destroy();view=undefined;env.cleanup();});
function mount(check:()=>void,{funded=true,practice=true}={}) {
  const host=env.document.createElement('div');env.document.body.append(host);
  const seats=[{seatId:1,faction:0,occupant:'player',handle:'Seeker',isHuman:true,hasDeal:true,
    score:0,counters:0,meldsValue:0,hand:[{card_id:1,suit:'wands',rank:1,is_major:false,played:false}]},
    {seatId:2,faction:1,handle:'Newton',isHuman:false,score:0,counters:0,meldsValue:0,hand:[]}];
  const table={tableId:9000,practiceId:'conflict',isPractice:practice,practicePacing:'watch',state:'Playing',
    currentTrick:1,turnSeat:1,trumpSuit:'wands',seats,trickPlays:[],plays:[],tricks:[],ladder:{},
    ...(funded?{practiceEntry:{id:'conflict',stakeUnits:.25}}:{})};
  let plays=0,steps=0,continues=0;
  view=new MeleeTableInstance({el:host,table,seats,myIdentity:'player',practiceStorageKey:'ledger',
    hooks:{onPracticeLedgerCheck:check,onPlayCard:()=>{plays++;},onPracticeAgentStep:()=>{steps++;},onContinuePractice:()=>{continues++;}}});
  view._agentPace='paused';view._renderArena=()=>{};view.mount();
  return {host,table,calls:()=>({plays,steps,continues})};
}

test('a changed shared entry pauses autoplay and every mutating control while retaining review and close',async()=>{
  let conflict=false,checks=0;
  const {host,table,calls}=mount(()=>{checks++;if(conflict)throw new Error('Entry recovered in another tab. Close this round to refresh.');});
  (globalThis as any).window.dispatchEvent({type:'storage',key:'profile'});expect(checks).toBe(0);
  view!.isFastForwarding=true;
  view!._ffTimer=setTimeout(()=>{throw new Error('Cancelled autoplay ran');},10000);
  conflict=true;(globalThis as any).window.dispatchEvent({type:'storage',key:'ledger'});
  expect((table as any).practiceSuspended).toBe(true);expect(view!.isFastForwarding).toBe(false);expect(view!._ffTimer).toBeNull();
  expect(host.textContent).toContain('Close this round to refresh');
  expect(host.querySelector('.mt-hand-card').getAttribute('aria-disabled')).toBe('true');
  await view!._playCard(1);
  table.turnSeat=2;await view!._stepPracticeAgent();
  (table as any).reviewPending=true;await view!._continuePractice();
  expect(calls()).toEqual({plays:0,steps:0,continues:0});
  expect(host.querySelector('[data-header-control="autoplay"]').getAttribute('disabled')).not.toBeNull();
  expect(host.querySelector('[data-header-control="close"]')).not.toBeNull();
});

test('a pre-action check catches a conflict even before the storage event arrives',async()=>{
  const {table,calls}=mount(()=>{throw new Error('Shared entry changed');});
  await view!._playCard(1);expect((table as any).practiceSuspended).toBe(true);expect(calls().plays).toBe(0);
});

test('a final human or agent play cannot show a completed result after recording fails',async()=>{
  for (const actor of ['human','agent']) {
    const {host,table}=mount(()=>{});
    const fail=()=>{table.state='Resolved';(table as any).reviewPending=true;throw new Error('Entry recovered during the final play. Close this round to refresh.');};
    if(actor==='human'){view!.hooks.onPlayCard=fail;await view!._playCard(1);}
    else {table.turnSeat=2;view!.hooks.onPracticeAgentStep=fail;await view!._stepPracticeAgent();}
    expect((table as any).practiceSuspended).toBe(true);
    expect(host.querySelector('[data-player-control="results"]')).toBeNull();
    expect(view!.dom.settlement.hidden).toBe(true);
    expect(host.textContent).toContain('Demo paused');
    view!.destroy();view=undefined;
  }
});

test('final settlement failure suspends the autoplay outcome path without exposing rewards',()=>{
  const {host,table}=mount(()=>{});table.state='Resolved';
  (table as any).tricks=Array.from({length:12},(_,i)=>({trickNumber:i+1,winnerSeat:1}));
  view!.isFastForwarding=true;view!.showSettlement=true;
  FactionWarInstance.prototype._handlePracticeOutcome.call({},table,{},view!,{silent:true});
  expect((table as any).practiceSuspended).toBe(true);
  expect(view!.isFastForwarding).toBe(false);expect(view!.dom.settlement.hidden).toBe(true);
  expect(host.querySelector('[data-player-control="results"]')).toBeNull();
  expect((table as any).practiceReward).toBeUndefined();
});

test('a storage event still checks an uncommitted final trick but leaves a committed receipt reviewable',()=>{
  let checks=0;const {table}=mount(()=>{checks++;throw new Error('Changed entry');});
  table.state='Resolved';(table as any).practiceReward={};(table as any).practiceSettlement={status:'settled'};
  (globalThis as any).window.dispatchEvent({type:'storage',key:'ledger'});expect(checks).toBe(0);
  delete (table as any).practiceReward;
  (globalThis as any).window.dispatchEvent({type:'storage',key:'ledger'});
  expect(checks).toBe(1);expect((table as any).practiceSuspended).toBe(true);
});

test('unfunded and live tables ignore local demo-ledger changes',()=>{
  for(const options of [{funded:false,practice:true},{funded:true,practice:false}]){
    const {table}=mount(()=>{throw new Error('Should not read the demo ledger');},options);
    (globalThis as any).window.dispatchEvent({type:'storage',key:'ledger'});
    expect((table as any).practiceSuspended).toBeUndefined();view!.destroy();view=undefined;
  }
});

test('destroy removes the storage listener',()=>{
  let checks=0;mount(()=>{checks++;});view!.destroy();
  (globalThis as any).window.dispatchEvent({type:'storage',key:'ledger'});expect(checks).toBe(0);
});
