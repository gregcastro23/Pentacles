import {afterEach,beforeEach,expect,test} from 'bun:test';
import {createDemoNavigation,DEMO_DESTINATIONS} from '../src/onboarding/demo-navigation.js';
import {setupVesselDomGlobals} from './helpers/vessel-dom';
let env:any,nav:any;
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
beforeEach(()=>{
  env=setupVesselDomGlobals();const create=env.document.createElement;
  env.document.createElement=(tag:string)=>{const el=create(tag);if(tag==='dialog'){
    el.open=false;el.showModal=()=>{el.open=true;el.setAttribute('open','');};
    el.close=()=>{if(!el.open)return;el.open=false;el.attrs.delete('open');el.dispatchEvent({type:'close'});};
  }return el;};
});
afterEach(()=>{nav?.destroy();nav=null;env.cleanup();});
const button=(label:string)=>env.document.querySelectorAll('button').find((node:any)=>node.textContent.startsWith(label));
test('the guide maps the destinations without launching or mutating a match on open',()=>{
  const profile=Object.freeze({handle:'Lyra'}),session=Object.freeze({rounds:[],economy:{pentacles:1.5}});
  let prepares=0,launches=0;
  nav=createDemoNavigation({getProfile:()=>profile,getSession:()=>session,onBeforeOpen:()=>{prepares++;},onNavigate:()=>{launches++;}});
  nav.open();expect(prepares).toBe(1);expect(launches).toBe(0);
  expect(env.document.querySelector('.pk-demo-status').textContent).toContain('Lyra · 0 recorded demo matches · 1.50');
  for(const destination of DEMO_DESTINATIONS)expect(button(destination.title)).toBeDefined();
  expect(env.document.querySelector('[aria-label="Your recorded demo matches"]').textContent).toContain('Finish a twelve-trick demo');
});
test('resume preserves the original deal object and selecting a destination closes the guide first',async()=>{
  const round={practiceId:'original',currentTrick:4,state:'Playing',plays:[{playId:1}],practiceEntry:{stakeUnits:.25}};
  let resumes=0;const visited:string[]=[];
  nav=createDemoNavigation({getRound:()=>round,onResume:()=>{resumes++;},onNavigate:(id:string)=>{
    expect(env.document.querySelector('dialog').open).toBe(false);visited.push(id);
  }});
  nav.open();button('Resume melee · trick 4').click();await flush();expect(resumes).toBe(1);
  expect(round).toEqual({practiceId:'original',currentTrick:4,state:'Playing',plays:[{playId:1}],practiceEntry:{stakeUnits:.25}});
  nav.open();button('3D Agent Court').click();await flush();expect(visited).toEqual(['court']);
});
test('local receipt review does not start a fresh melee or spend an entry',async()=>{
  const record={practiceId:'saved',roundIndex:7,winnerHandle:'Curie',winningScore:135,recording:{isPractice:true}};
  let plays=0,reviewed:any;
  nav=createDemoNavigation({getSession:()=>({rounds:[record]}),onPlay:()=>{plays++;},onReview:(value:any)=>{reviewed=value;}});
  nav.open();button('Review demo round 7').click();await flush();expect(reviewed).toBe(record);expect(plays).toBe(0);
});
test('a failed destination reopens the guide with its paused round available',async()=>{
  nav=createDemoNavigation({getRound:()=>({currentTrick:6,state:'Playing'}),onNavigate:()=>{throw new Error('History is loading');}});
  nav.open();button('Recent agent matches').click();await flush();
  expect(env.document.querySelector('dialog').open).toBe(true);
  expect(env.document.querySelector('[role="alert"]').textContent).toBe('History is loading');
  expect(button('Resume melee · trick 6')).toBeDefined();
});
test('an explicit end refreshes the guide, while ordinary close restores focus without ending the round',async()=>{
  let round:any={state:'Playing',currentTrick:2},ends=0;
  nav=createDemoNavigation({getRound:()=>round,onEnd:()=>{ends++;round=null;}});
  const launcher=button('Explore demo');launcher.focus();launcher.click();button('Back to site').click();
  expect(ends).toBe(0);expect(env.document.activeElement).toBe(launcher);
  launcher.click();button('End paused round').click();await flush();
  expect(ends).toBe(1);expect(button('Play a melee round')).toBeDefined();
  nav.destroy();expect(env.document.querySelector('.pk-demo-launcher')).toBeNull();
});
