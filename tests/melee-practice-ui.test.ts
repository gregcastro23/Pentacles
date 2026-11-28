import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';

let env: ReturnType<typeof setupVesselDomGlobals>;
let view: MeleeTableInstance | undefined;
beforeEach(() => { env = setupVesselDomGlobals(); });
afterEach(() => { view?.destroy(); view = undefined; env.cleanup(); });

function round() {
  const seats = [
    { seatId: 1, handle: 'You', faction: 0, isHuman: true, occupant: 'player', score: 10, counters: 10, meldsValue: 0,
      hasDeal: true, hand: [{ card_id: 3, suit: 'wands', rank: 10, is_major: false }] },
    { seatId: 2, handle: 'Newton', faction: 1, isHuman: false, score: 20, counters: 20, meldsValue: 0, hand: [] },
  ];
  const plays = [
    { playId: 1, seatId: 1, trickNumber: 1, cardId: 1, suit: 'cups', rank: 14, isMajor: false },
    { playId: 2, seatId: 2, trickNumber: 1, cardId: 2, suit: 'wands', rank: 1, isMajor: false },
  ];
  return { tableId: 9000, zoneId: 0, roundIndex: 1, isPractice: true, state: 'Playing',
    trumpSuit: 'wands', currentTrick: 1, turnSeat: null, reviewPending: true, seats, trickPlays: plays, plays,
    tricks: [{ trickNumber: 1, winnerSeat: 2, counters: 20, plays }], ladder: {},
    demoSession: { balances: { essence: 1, spirit: 2, matter: 3, substance: 4 }, rounds: [] },
  } as any;
}

function mount(table: any, hooks: any = {}, options: any = {}) {
  const host = env.document.createElement('div'); env.document.body.append(host);
  view = new MeleeTableInstance({ el: host, table, seats: table.seats, myIdentity: 'player', hooks, ...options });
  // This suite exercises player actions and review data; browser QA covers the WebGL arena.
  view._renderArena = () => {};
  view.mount();
  return host;
}
function button(host: any, label: string) {
  const match = host.querySelectorAll('button').find((node: any) => node.textContent === label);
  if (!match) throw new Error(`Missing action: ${label}`);
  return match;
}
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('Demo practice player loop', () => {
  test('hand F2 and public-card clicks inspect without playing or changing the stake; legal Enter still plays',async()=>{
    const table=round();table.reviewPending=false;table.turnSeat=1;
    table.trickPlays=[];table.plays=[];table.tricks=[];
    const wallet=JSON.stringify(table.demoSession),hand=JSON.stringify(table.seats[0].hand);
    const opened:any[]=[],dialogs:any[]=[];let calls=0;
    const host=mount(table,{onPlayCard:()=>{calls++;}},{openCardInspector:(raw:any,options:any)=>{
      opened.push({raw,options});const dialog={destroy(){},close(){options.onClose();}};
      dialogs.push(dialog);return dialog;
    }});
    const card=host.querySelector('.mt-hand-card');
    card.dispatchEvent({type:'keydown',key:'F2',target:card,preventDefault(){},stopPropagation(){}});
    expect(opened).toHaveLength(1);expect(opened[0].raw.card_id).toBe(3);
    expect(opened[0].raw.legal).toBe(true);expect(opened[0].options.table).toBe(table);
    expect(calls).toBe(0);expect(JSON.stringify(table.demoSession)).toBe(wallet);
    expect(JSON.stringify(table.seats[0].hand)).toBe(hand);
    dialogs.at(-1).close();
    const publicCard=view!._renderPlayedCard({playId:100,cardId:200,seatId:2,rank:0,suit:'major',isMajor:true});
    view!.dom.practice.appendChild(publicCard);publicCard.click();
    expect(opened).toHaveLength(2);expect(opened[1].raw).toMatchObject({card_id:200,is_major:true,rank:0});
    expect(opened[1].raw.legal).toBeUndefined();expect(calls).toBe(0);
    expect(JSON.stringify(table.demoSession)).toBe(wallet);expect(JSON.stringify(table.seats[0].hand)).toBe(hand);
    dialogs.at(-1).close();
    card.dispatchEvent({type:'keydown',key:'Enter',target:card,preventDefault(){},stopPropagation(){}});
    await flush();expect(calls).toBe(1);
  });

  test('locked cards explain the referee rule, arrows inspect the whole hand, and only a legal Enter plays', async () => {
    const table=round();table.reviewPending=false;table.turnSeat=1;
    table.seats[0].hand=[{card_id:100,suit:'cups',rank:2,is_major:false},
      {card_id:101,suit:'wands',rank:14,is_major:false}];
    table.trickPlays=[{playId:5,seatId:2,cardId:200,suit:'cups',rank:1,isMajor:false,trickNumber:1}];
    let calls=0;const host=mount(table,{onPlayCard:()=>{calls++;}});
    const locked=host.querySelector('[data-card-id="101"]');
    locked.click();expect(calls).toBe(0);
    expect(host.querySelector('.mt-card-help').textContent).toContain('Must follow led suit');
    const key=(value: string) => ({type:'keydown',key:value,preventDefault(){},stopPropagation(){}});
    locked.dispatchEvent(key('ArrowLeft'));
    expect(env.document.activeElement.getAttribute('data-card-id')).toBe('100');
    expect(host.querySelector('.mt-card-help').textContent).toContain('1 legal card');
    env.document.activeElement.dispatchEvent(key('End'));
    expect(env.document.activeElement.getAttribute('data-card-id')).toBe('101');
    env.document.activeElement.dispatchEvent(key('Enter'));await flush();expect(calls).toBe(0);
    host.querySelector('.mt-hand-strip').dispatchEvent(key('Home'));
    expect(env.document.activeElement.getAttribute('data-card-id')).toBe('100');
    env.document.activeElement.dispatchEvent(key('Enter'));await flush();expect(calls).toBe(1);
  });

  test('Arcana tools move focus to the shown ladder and Escape closes the menu without closing the game', () => {
    const host=mount(round());
    const tools=host.querySelector('.mt-more-tools');tools.open=true;
    host.querySelector('[data-header-control="ladder"]').click();
    expect(view!.dom.ladder.hidden).toBe(false);expect(env.document.activeElement).toBe(view!.dom.ladder);
    expect(host.querySelector('.mt-more-tools').open ?? false).toBe(false);
    const menu=host.querySelector('.mt-more-tools');menu.open=true;let stopped=false;
    menu.dispatchEvent({type:'keydown',key:'Escape',preventDefault(){},stopPropagation(){stopped=true;}});
    expect(stopped).toBe(true);expect(menu.open).toBe(false);
    expect(env.document.activeElement).toBe(menu.querySelector('summary'));
  });

  test('results make the complete board scroller inert and restore it when inspecting the table', () => {
    const host=mount(round());
    view!.showSettlement=true;view!.paint();
    expect(view!.dom.playScroll.inert).toBe(true);expect(view!.dom.playerArea.inert).toBe(true);
    button(host,'Inspect Table / Arena').click();
    expect(view!.dom.playScroll.inert).toBe(false);expect(view!.dom.playerArea.inert).toBe(false);
  });

  test('hand is a persistent sibling of the scrolling board, with reachable review and next-trick actions', async () => {
    const table=round(); let advances=0;
    const host=mount(table,{onContinuePractice:(t: any,instance: any) => {
      advances++;t.reviewPending=false;t.currentTrick++;t.turnSeat=1;instance.setData({table:t});
    }});
    expect(view!.dom.playerArea.parentNode).toBe(host);
    expect(view!.dom.playScroll.parentNode).toBe(host);
    expect(view!.dom.playScroll.contains(view!.dom.playerArea)).toBe(false);
    expect(view!.dom.playScroll.contains(view!.dom.practice)).toBe(true);
    expect(view!.dom.settlement.parentNode).toBe(host);
    expect(view!.dom.playerArea.textContent).toContain('20 Pentacles');
    button(view!.dom.playerArea,'Review trick 1').click();
    expect(view!.showPracticeReview).toBe(true);
    expect(env.document.activeElement).toBe(view!.dom.practice.querySelector('.mt-practice-review'));
    view!.dom.playScroll.scrollTop=900;
    button(view!.dom.playerArea,'Next trick 2 →').click();await flush();
    expect(advances).toBe(1);expect(table.currentTrick).toBe(2);
    expect(view!.dom.playScroll.scrollTop).toBe(0);
    expect(view!.dom.playerArea.querySelector('.is-playable')).not.toBeNull();
  });

  test('a repaint preserves swiped card position and keyboard focus without stealing focus from review', () => {
    const table=round();table.reviewPending=false;table.turnSeat=1;table.trickPlays=[];
    table.seats[0].hand=Array.from({length:12},(_,i) => ({card_id:i+100,suit:'wands',rank:i+1,is_major:false}));
    const host=mount(table),strip=host.querySelector('.mt-hand-strip');
    strip.scrollLeft=640;
    const focused=host.querySelector('[data-card-id="111"]');focused.focus();
    view!.setData({table});
    expect(host.querySelector('.mt-hand-strip').scrollLeft).toBe(640);
    expect(env.document.activeElement.getAttribute('data-card-id')).toBe('111');
    expect(host.querySelector('[data-card-id="111"]')).toBe(focused);
    const outside=env.document.createElement('button');env.document.body.append(outside);outside.focus();
    table.seats[1].score++;view!.setData({table});
    expect(env.document.activeElement).toBe(outside);
    expect(host.querySelector('.mt-hand-strip').scrollLeft).toBe(640);
  });

  test('a late public card row refreshes legality even when the turn and private hand are unchanged', () => {
    const table=round();table.reviewPending=false;table.turnSeat=1;table.trickPlays=[];
    table.seats[0].hand=[{card_id:100,suit:'wands',rank:14,is_major:false},
      {card_id:101,suit:'cups',rank:2,is_major:false}];
    const host=mount(table);
    expect(host.querySelector('[data-card-id="100"]').getAttribute('aria-disabled')).toBe('false');
    table.trickPlays=[{playId:5,seatId:2,cardId:200,suit:'cups',rank:1,isMajor:false,trickNumber:1}];
    view!.setData({table});
    expect(host.querySelector('[data-card-id="100"]').getAttribute('aria-disabled')).toBe('true');
    expect(host.querySelector('[data-card-id="101"]').getAttribute('aria-disabled')).toBe('false');
  });

  test('normal feed repaints preserve the selected review control and an explicit choice of trick', () => {
    const table=round();table.currentTrick=2;table.tricks.push({...table.tricks[0],trickNumber:2});
    const host=mount(table);
    let picker=host.querySelector('[data-settlement-focus="demo-trick-picker"]');
    picker.value='1';picker.dispatchEvent({type:'change'});picker.focus();
    view!.setData({table});
    picker=host.querySelector('[data-settlement-focus="demo-trick-picker"]');
    expect(picker.value).toBe('1');expect(env.document.activeElement).toBe(picker);
    expect(host.textContent).toContain('Trick 1: Newton won');
  });

  test('optional table tools stay open and keep keyboard focus through a feed repaint', () => {
    const table=round(),host=mount(table);
    host.querySelector('.mt-more-tools').setAttribute('open','');
    host.querySelector('[data-header-control="tools"]').focus();
    view!.setData({table});
    expect(host.querySelector('.mt-more-tools').getAttribute('open')).not.toBeNull();
    expect(env.document.activeElement).toBe(host.querySelector('[data-header-control="tools"]'));
    expect(view!.dom.header.querySelector('.mt-sub').textContent).toContain('Demo · 2 seats · Trump: Wands');
    expect(view!.dom.header.querySelector('.mt-sub').textContent).not.toContain('Table #');
  });

  test('inverted played cards retain orientation and the half-value scoring unit in review', () => {
    const table=round(),host=mount(table);
    const card=view!._renderPlayedCard({cardId:2,isMajor:false,suit:'wands',rank:14,inverted:true});
    expect(card.classList.contains('is-inverted')).toBe(true);
    expect(card.getAttribute('aria-label')).toContain('inverted');
    expect(host.textContent).toContain('Pentacles');
    table.state='Resolved';view!.showSettlement=true;view!.paint();
    expect(view!.dom.settlement.textContent).toContain('Pentacle score = captured Pentacles + meld Pentacles');
    expect(table.seats[0].counters).toBe(10);
  });

  test('hand cards expose real trick rank and inverted Pentacle values', () => {
    const table = round(); table.reviewPending = false; table.turnSeat = 1; table.trickPlays = [];
    table.seats[0].hand = [{ card_id: 3, suit: 'wands', rank: 14, is_major: false, inverted: true }];
    const host = mount(table);
    const card = host.querySelector('.mt-hand-card');
    expect(card.textContent).toContain('Trump 12');
    expect(card.textContent).toContain('5 Pentacles');
    expect(card.textContent).not.toContain('ATK');
    expect(card.textContent).not.toContain('DEF');
    expect(env.document.activeElement === card).toBe(true);
  });

  test('a resolved trick is inspectable without advancing, and only Continue unlocks the next hand', async () => {
    const table = round(); let plays = 0, advances = 0;
    const second = { ...table.tricks[0], trickNumber: 2, counters: 5 };
    table.currentTrick = 2; table.tricks.push(second);
    const host = mount(table, {
      onPlayCard: () => { plays++; },
      onContinuePractice: (t: any, instance: any) => {
        advances++; t.currentTrick++; t.reviewPending = false; t.turnSeat = 1; t.trickPlays = [];
        instance.setData({ table: t });
      },
    });
    const before = JSON.stringify(table);
    await view!._playCard(3);
    expect(plays).toBe(0);
    const picker = host.querySelector('select'); picker.value = '1'; picker.dispatchEvent({ type: 'change' });
    expect(host.textContent).toContain('Trick 1: Newton won with Ace of Wands');
    expect(host.textContent).toContain('Winning card');
    expect(JSON.stringify(table)).toBe(before);
    expect(advances).toBe(0);
    button(host, 'Continue to trick 3').click(); await flush();
    expect(advances).toBe(1); expect(table.currentTrick).toBe(3);
    expect(host.querySelector('.mt-hand-card').getAttribute('aria-disabled')).toBe('false');
  });

  test('the final trick remains inspectable before opening results, with four distinct demo resources', () => {
    const table = round(); table.state = 'Resolved'; table.currentTrick = 12;
    table.tricks[0].trickNumber = 12;
    table.practiceReward = { status: 'demo', winnerHandle: 'Newton', winnerIsHuman: false,
      credited: { essence: 1.1, spirit: 2.2, matter: 3.3, substance: 4.4 }, creditedTotal: 11,
      allocated: { essence: 1.12, spirit: 2.23, matter: 3.34, substance: 4.45 }, total: 11.14 };
    const host = mount(table);
    expect(view!.dom.settlement.hidden).toBe(true);
    expect(host.textContent).toContain('final-trick bonus of 10');
    button(host, 'See round results').click();
    expect(view!.dom.settlement.hidden).toBe(false);
    const reward = view!.dom.settlement.querySelector('.mt-reward-breakdown');
    expect(reward.querySelectorAll('dt').slice(0, 4).map((node: any) => node.textContent)).toEqual(['Essence', 'Spirit', 'Matter', 'Substance']);
    expect(reward.querySelectorAll('dd').slice(0, 4).map((node: any) => node.textContent)).toEqual(['1.1000', '2.2000', '3.3000', '4.4000']);
    expect(reward.textContent).toContain('Your demo wallet received 0');
    expect(reward.textContent).toContain('Training reward model');
  });

  test('recording review cannot play or continue, and history/retry/new-deal actions pass the exact record', async () => {
    const table = round(); table.practiceReadOnly = true; table.turnSeat = 1;
    const record = { id: 'saved', zoneId: 0, roundIndex: 1, winnerHandle: 'Newton', winningScore: 20, recording: table };
    table.demoSession.rounds.push(record);
    let plays = 0, advances = 0; const selected: any[] = [];
    const host = mount(table, { onPlayCard: () => { plays++; }, onContinuePractice: () => { advances++; },
      onRetryPractice: (t: any) => { selected.push(['retry', t]); }, onNewPractice: (t: any) => { selected.push(['new', t]); },
      onReviewPractice: (r: any) => { selected.push(['review', r]); },
    });
    await view!._playCard(3); await view!._continuePractice();
    expect(plays).toBe(0); expect(advances).toBe(0);
    expect(host.textContent).not.toContain('Autoplay demo');
    button(host, 'Local rounds (1)').click();
    button(host, 'Review round 1').click(); button(host, 'Retry same deal').click(); button(host, 'New deal').click(); await flush();
    expect(selected.map(entry => entry[0])).toEqual(['review', 'retry', 'new']);
    expect(selected[0][1]).toBe(record); expect(selected[1][1]).toBe(table); expect(selected[2][1]).toBe(table);
  });

  test('live results distinguish a nominal allocation from actual four-resource credit', () => {
    const table = round(); table.isPractice = false; table.state = 'Resolved';
    const host = mount(table);
    const oldResult = view!._spoilsDrawer(table, { winner_esms: 123456, winner_handle: 'Newton' }, null);
    host.append(oldResult);
    expect(oldResult.textContent).toContain('12.3456');
    expect(oldResult.textContent).toContain('per-resource credit unavailable');
    expect(oldResult.textContent).not.toContain('ESMS to Newton');
    const detail = view!._spoilsDrawer(table, { winner_esms: 123456, reward: { status: 'no-chart', total: 12.3456, creditedTotal: 0,
      allocated: { essence: 3, spirit: 3, matter: 3, substance: 3.3456 }, credited: { essence: 0, spirit: 0, matter: 0, substance: 0 } } }, null);
    expect(detail.textContent).toContain('0.0000 ESMS actually credited');
    expect(detail.textContent).toContain('no player chart');
  });
});
