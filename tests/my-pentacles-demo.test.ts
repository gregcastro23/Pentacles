import { afterEach, beforeEach, expect, test } from 'bun:test';
import { MyPentaclesInstance } from '../src/alchm-chart/my-pentacles.js';
import { createPlayerSetup, practiceCardsForSetup } from '../src/onboarding/player-setup.js';
import { liveWalletSync } from '../src/lib/agents/live-wallet-sync';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { ALL_CARDS } from '../src/cards/index.js';
import { buildCardInspection } from '../src/shared/card-inspection.js';

let env:ReturnType<typeof setupVesselDomGlobals>,view:MyPentaclesInstance|undefined;
const previews:any[]=[];
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
class Preview {
  host:any;profile:any;updates=0;destroyed=false;
  constructor(host:any,profile:any){this.host=host;this.profile=profile;previews.push(this);}
  update(profile:any){this.profile=profile;this.updates++;}
  destroy(){this.destroyed=true;}
}
const profile=()=>createPlayerSetup({now:Date.UTC(2026,10,27),handle:'Lyra',faction:4,
  avatar:{bodyStyle:'armor',hairStyle:'bun',garmentColor:'#902040',relic:'quill'}});
const freeze=(value:any):any=>{if(value && typeof value==='object'){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
const wallet=()=>({balances:{essence:1.25,spirit:2.5,matter:3.75,substance:4},rounds:[{practiceId:'recorded'}],economy:{pentacles:1.5}});
function mount(options:any={}) {
  const host=env.document.createElement('div');env.document.body.append(host);
  view=new MyPentaclesInstance({el:host,demoProfile:profile(),demoSession:wallet(),loadDemoPreview:async()=>Preview,...options});
  view.mount();return host;
}
beforeEach(()=>{env=setupVesselDomGlobals();previews.length=0;});
afterEach(()=>{view?.destroy();view=undefined;env.cleanup();});

test('My Pentacles shows the saved demo identity, chart, avatar and generated training pool without touching live state',async()=>{
  const player=freeze(profile()),session=freeze(wallet());
  let liveReads=0,subscriptions=0,customizations=0;
  const original=liveWalletSync.onAgentSync;
  liveWalletSync.onAgentSync=(()=>{subscriptions++;throw new Error('Live subscription from demo');}) as any;
  try {
    const liveState={get player(){liveReads++;throw new Error('Live state read from demo');},
      ensureStarterDeck(){throw new Error('Live starter deck changed');},selectedCards:new Set([42])};
    const host=mount({demoProfile:player,demoSession:session,state:liveState,hooks:{onForge:()=>{customizations++;}}});
    await flush();
    expect(liveReads).toBe(0);expect(subscriptions).toBe(0);
    expect(host.textContent).toContain('My Pentacles · Demo player');expect(host.textContent).toContain('Lyra');
    expect(host.textContent).toContain('Mars · Captured moment chart');
    expect(host.textContent).toContain('no birth-time angles');expect(host.textContent).not.toContain('birth time unknown');
    expect(host.querySelectorAll('.mc-place').length).toBe(10);
    const cards=practiceCardsForSetup(player);
    expect(host.querySelectorAll('[data-demo-card-id]').map((node:any)=>node.getAttribute('data-demo-card-id')))
      .toEqual(cards.map((card:any)=>String(card.card_id)));
    expect(host.querySelectorAll('img').every((node:any)=>node.getAttribute('src').startsWith('/assets/cards/'))).toBe(true);
    expect(host.querySelectorAll('button').length).toBe(1);
    host.querySelector('button').click();expect(customizations).toBe(1);
    expect([...liveState.selectedCards]).toEqual([42]);
    expect(previews[0].profile).toEqual(player);expect(previews[0].profile.avatar.bodyStyle).toBe('armor');
    expect(view!._vesselStage).toBeNull();expect(view!._walletUnsub).toBeNull();
  } finally { liveWalletSync.onAgentSync=original; }
});

test('wallet snapshots, session instances and snapshot functions refresh independently of live balances',()=>{
  const session=wallet();const host=mount({demoSession:()=>session});
  expect(host.textContent).toContain('1.5000 Demo Pentacles');expect(host.textContent).toContain('1.2500');
  session.balances.essence=8.125;session.economy.pentacles=4.25;view!.paint();
  expect(host.textContent).toContain('4.2500 Demo Pentacles');expect(host.textContent).toContain('8.1250');
  view!.opts.demoSession={snapshot:()=>session};view!.paint();expect(host.textContent).toContain('8.1250');
  view!.opts.demoSession={snapshot:()=>{throw new Error('Unavailable');}};view!.paint();
  expect(host.textContent).toContain('demo wallet is unavailable');expect(host.textContent).toContain('Lyra');
  expect(host.textContent).toContain('— Demo Pentacles');
});

test('the real generated chart deck renders every canonical card name and artwork, including Roman-rank Majors and the Fool',()=>{
  const player=freeze(profile()),cards=practiceCardsForSetup(player),opened:any[]=[];
  const profileBefore=JSON.stringify(player),cardsBefore=JSON.stringify(cards);
  const host=mount({demoProfile:player,openCardInspector:(raw:any,options:any)=>{
    opened.push({raw,model:buildCardInspection(raw),options});return{destroy(){},close(){}};
  }});
  expect(cards.some((card:any)=>card.kind==='major'&&typeof card.rank==='string'&&card.rank!=='0')).toBe(true);
  expect(cards.some((card:any)=>card.kind==='major'&&card.rank==='0')).toBe(true);
  const nodes=host.querySelectorAll('[data-demo-card-id]');expect(nodes).toHaveLength(cards.length);
  for(const [index,raw] of cards.entries()) {
    const expected=ALL_CARDS.find((definition:any)=>raw.kind==='major'
      ? definition.arcana==='major'&&String(definition.numeral)===String(raw.rank)
      : definition.suit===raw.suit.toLowerCase()&&definition.rank===raw.rank);
    expect(expected).toBeDefined();
    const node=nodes[index];
    expect(node.getAttribute('aria-label')).toBe(`Inspect ${expected!.name}`);
    expect(node.querySelector('img').getAttribute('alt')).toBe(expected!.name);
    expect(node.querySelector('img').getAttribute('src')).toBe(expected!.styling.artAsset);
    expect(node.textContent).toContain(expected!.name);
    if(raw.kind==='major') {
      node.click();const inspected=opened.at(-1);
      expect(inspected.raw).toEqual(raw);expect(inspected.model.title).toBe(expected!.name);
      expect(inspected.model.artSrc).toBe(expected!.styling.artAsset);
      expect(inspected.model.pages.some((page:any)=>page.id==='sacred-seven')).toBe(true);
      expect(inspected.model.pages.some((page:any)=>page.id==='lore')).toBe(true);
    }
  }
  expect(host.textContent).not.toContain('NaN');expect(host.textContent).not.toContain('0 of Swords');
  expect(JSON.stringify(player)).toBe(profileBefore);expect(JSON.stringify(cards)).toBe(cardsBefore);
});

test('repaints retain the preview and update customization; destruction disposes it once',async()=>{
  const host=mount();await flush();const preview=previews[0],avatarHost=host.querySelector('.mc-demo-avatar');
  view!.opts.demoProfile=createPlayerSetup({now:Date.UTC(2026,10,27),handle:'Nova',avatar:{bodyStyle:'coat',headwear:'crown'}});
  view!.paint();await flush();
  expect(previews.length).toBe(1);expect(preview.profile.handle).toBe('Nova');expect(preview.profile.avatar.headwear).toBe('crown');
  expect(host.querySelector('.mc-demo-avatar')).toBe(avatarHost);
  view!.destroy();expect(preview.destroyed).toBe(true);expect(host.textContent).toBe('');view=undefined;
});

test('an unavailable or delayed 3D preview does not hide the chart and cannot mount after closing',async()=>{
  let resolve:any;const host=mount({loadDemoPreview:()=>new Promise(done=>{resolve=done;})});await flush();
  expect(host.querySelectorAll('.mc-place').length).toBe(10);view!.destroy();resolve(Preview);await flush();
  expect(previews.length).toBe(0);expect(host.textContent).toBe('');view=undefined;
  const fallback=mount({loadDemoPreview:()=>Promise.reject(new Error('WebGL unavailable'))});await flush();
  expect(fallback.textContent).toContain('3D preview is unavailable');expect(fallback.querySelectorAll('.mc-place').length).toBe(10);
});

test('training cards open read-only inspection without changing a live collection and keep it through wallet repaints',()=>{
  const player=freeze(profile()),session=freeze(wallet());
  const opened:any[]=[];let destroyed=0;
  const liveState={get player(){throw new Error('Training inspection read the live player');},
    get deck(){throw new Error('Training inspection read the live deck');}};
  const host=mount({demoProfile:player,demoSession:session,state:liveState,
    openCardInspector:(raw:any,options:any)=>{opened.push({raw,options});return{
      destroy(){destroyed++;},close(){destroyed++;options.onClose();}};}});
  const first=host.querySelector('[data-demo-card-id]');first.click();
  expect(opened).toHaveLength(1);expect(opened[0].raw).toEqual(practiceCardsForSetup(player)[0]);
  expect(opened[0].options.actions).toEqual([]);expect(opened[0].options.trigger).toBe(first);
  view!.paint();expect(opened).toHaveLength(1);expect(destroyed).toBe(0);
  view!._cardInspector.close();expect(destroyed).toBe(1);
  expect(env.document.activeElement.getAttribute('data-demo-card-id')).toBe(first.getAttribute('data-demo-card-id'));
  expect(env.document.activeElement).not.toBe(first);
  host.querySelector('[data-demo-card-id]').click();
  view!.destroy();view=undefined;expect(destroyed).toBe(2);
});

test('registered card inspection preserves explicit loadout actions and keyboard inspection bypasses fusion or slot mutations',()=>{
  const raw={card_id:50,is_major:true,rank:1,suit:'major',attack:40,health:50};
  const state={collection:[raw],deck:[{card_id:50,loadout:'bench'}],selectedCards:new Set()};
  const opened:any[]=[];let changes=0,destroyed=0;
  view=new MyPentaclesInstance({state,openCardInspector:(card:any,options:any)=>{
    opened.push({card,options});return{destroy(){destroyed++;},close(){}};
  }});
  view._setCardLoadout=()=>{changes++;};view._toggleSiegeCard=()=>{changes++;};
  const card=view._card(raw,state.collection);env.document.body.appendChild(card);card.click();
  expect(opened).toHaveLength(1);expect(changes).toBe(0);expect(state.selectedCards.size).toBe(0);
  expect(opened[0].options.actions.find((action:any)=>action.label==='Bench reserve · current').disabled).toBe(true);
  opened[0].options.actions.find((action:any)=>action.label==='Move to active hand').run();
  expect(changes).toBe(1);expect(destroyed).toBe(1);
  view.fuseMode=true;view.activeSlotIndex=0;
  card.dispatchEvent({type:'keydown',key:'F2',target:card,preventDefault(){},stopPropagation(){}});
  expect(opened).toHaveLength(2);expect(changes).toBe(1);expect(view.fuseAnchorCardId).toBeNull();
  expect(state.deck).toEqual([{card_id:50,loadout:'bench'}]);
});
