import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';

let env: ReturnType<typeof setupVesselDomGlobals>;
let view: MeleeTableInstance | undefined;
beforeEach(() => { env=setupVesselDomGlobals(); });
afterEach(() => { view?.destroy();view=undefined;env.cleanup(); });
const flush=async () => {await Promise.resolve();await Promise.resolve();};

function round() {
  const plays=[1,2,3,4].map((id,index) => ({playId:id,tableId:9000,seatId:index%2+1,
    trickNumber:Math.floor(index/2)+1,cardId:id,suit:'wands',rank:id,isMajor:false,inverted:false}));
  const seats=[{seatId:1,handle:'Seeker',faction:0,isHuman:true,occupant:'player',score:10,counters:10,
    meldsValue:0,hasDeal:true,hand:[{card_id:7,suit:'wands',rank:7,is_major:false,played:false}]},
    {seatId:2,handle:'Newton',faction:1,isHuman:false,score:20,counters:20,meldsValue:0,hand:[]}];
  return {practiceId:'stable-panel',tableId:9000,zoneId:0,roundIndex:1,isPractice:true,practicePacing:'watch',
    state:'Playing',trumpSuit:'wands',currentTrick:2,turnSeat:null,reviewPending:true,seats,plays,
    trickPlays:plays.slice(2),tricks:[{trickNumber:1,winnerSeat:2,counters:10,plays:plays.slice(0,2)},
      {trickNumber:2,winnerSeat:2,counters:10,plays:plays.slice(2)}],ladder:{},
    demoSession:{balances:{essence:1,spirit:2,matter:3,substance:4},rounds:[],economy:{pentacles:0}}} as any;
}
function mount(table: any,hooks: any={}) {
  const host=env.document.createElement('div');env.document.body.append(host);
  view=new MeleeTableInstance({el:host,table,seats:table.seats,myIdentity:'player',hooks:{onPracticeAgentStep:()=>{},...hooks}});
  view._agentPace='paused';view._renderArena=()=>{};
  view.mount();return host;
}

describe('Stable practice controls during unrelated live updates',() => {
  test('native trick selection and wallet disclosure keep their actual nodes and focus',() => {
    const table=round(),host=mount(table);
    const picker=host.querySelector('[data-settlement-focus="demo-trick-picker"]');
    picker.value='1';picker.dispatchEvent({type:'change'});picker.focus();
    const wallet=host.querySelector('details.mt-practice-wallet');
    wallet.open=true;wallet.setAttribute('open','');wallet.dispatchEvent({type:'toggle'});
    const pace=host.querySelector('[data-agent-control="speed"]');
    for(let i=0;i<10;i++) {
      table.seats[0].score++;
      view!.setData({table,queueCount:i,liveReady:i%2===0});
    }
    expect(host.querySelector('[data-settlement-focus="demo-trick-picker"]')).toBe(picker);
    expect(host.querySelector('[data-agent-control="speed"]')).toBe(pace);
    expect(host.querySelector('details.mt-practice-wallet')).toBe(wallet);
    expect(wallet.open).toBe(true);expect(picker.value).toBe('1');
    expect(env.document.activeElement).toBe(picker);
    expect(host.querySelector('.mt-practice-trick-detail').textContent).toContain('Trick 1: Newton won');
    // An explicit Review action still changes the shown trick.
    view!._reviewTrickNumber=2;view!._renderPractice();
    expect(host.querySelector('[data-settlement-focus="demo-trick-picker"]').value).toBe('2');
    expect(host.querySelector('.mt-practice-trick-detail').textContent).toContain('Trick 2: Newton won');
    expect(host.querySelector('details.mt-practice-wallet').getAttribute('open')).not.toBeNull();
  });

  test('agent pending state and each actual card refresh controls and narration',() => {
    const table=round();table.reviewPending=false;table.currentTrick=1;table.turnSeat=2;
    table.plays=[];table.trickPlays=[];table.tricks=[];
    const host=mount(table),next=host.querySelector('[data-agent-control="next"]');
    expect(next.disabled).toBe(false);
    view!._agentStepPending={table,expected:{trickNumber:1,playCount:0,turnSeat:2}};
    view!._renderPractice();expect(host.querySelector('[data-agent-control="next"]').disabled).toBe(true);
    const play={playId:1,seatId:2,trickNumber:1,cardId:5,suit:'cups',rank:1,isMajor:false,inverted:false};
    table.plays.push(play);table.trickPlays.push(play);table.turnSeat=1;view!._agentStepPending=null;
    view!.setData({table});
    expect(host.querySelector('.mt-agent-observations').textContent).toContain('Newton plays Ace of Cups. Leads Cups.');
    expect(host.querySelector('.mt-agent-status').textContent).toContain('Your turn');
    expect(host.querySelector('[data-agent-control="next"]').disabled).toBe(true);
    table.trickPlays[0].inverted=true;view!._renderPractice();
    expect(host.querySelector('.mt-agent-observations').textContent).toContain('Ace of Cups (inverted)');
  });

  test('new resource amounts and settled chart provenance refresh without serializing recordings',async () => {
    const table=round();
    table.practiceEntry={status:'staked',cost:{essence:.25,spirit:.25,matter:.25,substance:.25},stakeUnits:.25,pot:.5,seatCount:2};
    const reviews: any[]=[];
    const host=mount(table,{onReviewPractice:(record: any)=>reviews.push(record)});
    const initialWallet=host.querySelector('details.mt-practice-wallet');
    table.demoSession.balances.spirit=9;view!._renderPractice();
    expect(host.querySelector('details.mt-practice-wallet')).not.toBe(initialWallet);
    expect(host.querySelector('[aria-label="Your demo wallet balances"]').textContent).toContain('9.0000');
    table.practiceSettlement={...table.practiceEntry,status:'settled',winnerHandle:'Seeker',playerWon:true,payout:.5};
    table.practiceReward={basis:'user-chart'};table.demoSession.economy.pentacles=.5;
    view!._renderPractice();
    expect(host.textContent).toContain('plus the chart-based E/S/M/S award.');
    expect(host.textContent).toContain('Your Demo Pentacle payout: 0.5000');
    const recording={toJSON(){throw new Error('Replay bodies must not be serialized to render controls');}};
    const first={practiceId:'saved',roundIndex:1,zoneId:0,winnerHandle:'Seeker',winningScore:30,playerWon:true,recording};
    table.demoSession.rounds.push(first);view!._renderPractice();
    expect(host.textContent).toContain('Local rounds (1)');
    view!.showPracticeHistory=true;view!._renderPractice();
    const replacement={...first,recording:{toJSON:recording.toJSON}};
    table.demoSession.rounds[0]=replacement;view!._renderPractice();
    host.querySelector('[data-settlement-focus="history-saved"]').click();await flush();
    expect(reviews).toEqual([replacement]);
  });

  test('avatar inputs, manual view toggles, and a replacement table invalidate the panel',() => {
    const table=round();table.seats[0].playerAvatar={bodyStyle:'robe',garmentColor:'#112233'};
    const host=env.document.createElement('div');env.document.body.append(host);
    view=new MeleeTableInstance({el:host,table,seats:table.seats,myIdentity:'player'});
    const avatars: any[]=[];view._syncPlayerAvatar=(human: any)=>avatars.push({...human.playerAvatar});
    view._renderArena=()=>{};view.mount();
    expect(avatars).toHaveLength(1);
    table.seats[0].score++;view!.setData({table});expect(avatars).toHaveLength(1);
    table.seats[0].playerAvatar.garmentColor='#abcdef';view!._renderPractice();
    expect(avatars.at(-1)).toMatchObject({garmentColor:'#abcdef'});
    expect(avatars).toHaveLength(2);
    const reviewToggle=host.querySelector('[data-practice-control="review-toggle"]');
    const next={...table};view!.setData({table:next,seats:next.seats});
    expect(host.querySelector('[data-practice-control="review-toggle"]')).not.toBe(reviewToggle);
    host.querySelector('[data-practice-control="history-toggle"]').click();
    expect(host.querySelector('.mt-practice-history')).not.toBeNull();
    next.reviewPending=false;view!._renderPractice();
    expect(host.querySelector('.mt-practice-review')).toBeNull();
  });
});
