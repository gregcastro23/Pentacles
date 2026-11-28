import { describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { buildPlayGuidance } from '../src/alchm-chart/play-guidance.js';

const engine=(globalThis as any).ArcanaTrickEngine;
const minor=(card_id: number,rank: number,suit='wands',inverted=false) => ({card_id,rank,suit,is_major:false,inverted});
const major=(card_id: number,rank: number,inverted=false) => ({card_id,rank,suit:'wands',is_major:true,inverted});
const row=(card: any,seatId=2) => ({cardId:card.card_id,rank:card.rank,suit:card.suit,isMajor:card.is_major,
  inverted:card.inverted,seatId,trickNumber:1});
const ladder={0:50,1:80,2:80,4:60,16:70,19:90,21:95};
function table(pot: any[]=[]): any {
  return {currentTrick:1,trumpSuit:'wands',ladder,trickPlays:pot,
    seats:[{seatId:1,handle:'Seeker'},{seatId:2,handle:'Newton'},{seatId:3,handle:'Curie'}]};
}
const guidance=(hand: any[],pot: any[]=[]) => buildPlayGuidance({table:table(pot),hand,engine});
function agreesWithReferee(hand: any[],pot: any[]) {
  const model=guidance(hand,pot),t=table(pot);
  const trick=pot.map(play=>({player:play.seatId,card:{card_id:play.cardId,suit:play.suit,rank:play.rank,
    is_major:play.isMajor,inverted:play.inverted}}));
  const led=trick.length && !trick[0].card.is_major ? trick[0].card.suit : null;
  const legal=engine.getLegalMoves(hand,led,t.trumpSuit,trick,t.ladder);
  expect(model.cards.map(card=>[card.cardId,card.legal])).toEqual(legal.map((move: any)=>[move.card.card_id,move.legal]));
  return model;
}

describe('Referee-driven current-trick learning',() => {
  test('a new lead exposes legal choices and the engine value of each card',() => {
    const hand=[minor(1,1),minor(2,14,'cups',true),major(3,1),major(4,19),major(5,0,true)];
    const model=agreesWithReferee(hand,[]);
    expect(model.status).toBe('ready');expect(model.lead).toMatchObject({kind:'open',suit:null});
    expect(model.legalCount).toBe(5);expect(model.summary).toBe('Lead: you · Trump: Wands · 5 legal cards');
    expect(model.cards.map(card=>card.pentacles)).toEqual([10,5,10,0,5]);
    expect(model.byCardId['1'].reason).toBe('Legal lead for a new trick.');
    expect(model.byCardId['5'].explanation).toContain('Excuse');
    expect(model.currentLeader).toBeNull();expect(model.leaderStatus).toBe('empty');
  });

  test('follow suit and upcard explanations come from the actual engine with the visible card name',() => {
    const hand=[minor(1,2,'cups'),minor(2,10,'cups'),minor(3,1),major(4,21),major(5,0,true)];
    const model=agreesWithReferee(hand,[row(minor(10,14,'cups'))]);
    expect(model.lead).toMatchObject({kind:'minor',suit:'cups'});
    expect(model.byCardId['1']).toMatchObject({legal:false,engineReason:'Must beat King of Cups'});
    expect(model.byCardId['2']).toMatchObject({legal:true,reason:'Legal play: follows Cups.'});
    expect(model.byCardId['3'].reason).toBe('Must follow led suit (cups)');
    expect(model.byCardId['4'].legal).toBe(false);expect(model.byCardId['5'].legal).toBe(true);
    expect(model.currentLeader).toMatchObject({seatId:2,handle:'Newton',cardId:10,name:'King of Cups',provisional:true});
    const cannotBeat=agreesWithReferee([minor(1,2,'cups'),minor(2,10,'cups')],[row(minor(10,1,'cups'))]);
    expect(cannotBeat.cards.every(card=>card.legal)).toBe(true);
  });

  test('void hands follow the engine trump-or-Major rule without implying that Majors are compelled',() => {
    const pot=[row(minor(10,14,'cups'))];
    const hand=[minor(1,2),minor(2,1),minor(3,14,'swords'),major(4,4),major(5,0)];
    const model=agreesWithReferee(hand,pot);
    expect(model.byCardId['1']).toMatchObject({legal:true,reason:'Legal trump play (Wands).'});
    expect(model.byCardId['3']).toMatchObject({legal:false,reason:'Must play Trump (wands) or Major Arcana'});
    expect(model.byCardId['4']).toMatchObject({legal:true,reason:'Legal Major Arcana play for this trick.'});
    const noTrump=agreesWithReferee([minor(6,14,'swords'),major(7,4)],pot);
    expect(noTrump.cards.every(card=>card.legal)).toBe(true);
    expect(noTrump.byCardId['6'].explanation).toBe('Legal discard for this trick.');
  });

  test('overtrump guidance uses the referee rather than natural card rank',() => {
    const pot=[row(minor(10,2,'cups')),row(minor(11,14),3)];
    const model=agreesWithReferee([minor(1,2),minor(2,10),minor(3,1,'swords'),major(4,16)],pot);
    expect(model.byCardId['1']).toMatchObject({legal:false,engineReason:'Must beat King of Wands'});
    expect(model.byCardId['2'].legal).toBe(true); // Ten outranks King in the existing referee.
    expect(model.currentLeader).toMatchObject({seatId:3,name:'King of Wands'});
    expect(model.byCardId['4'].legal).toBe(true);
  });

  test('Major leads permit minor discards and require a stronger contesting Major when one is held',() => {
    const pot=[row(major(10,1))];
    const model=agreesWithReferee([minor(1,2),minor(2,1,'swords'),major(3,4),major(4,19),major(5,0)],pot);
    expect(model.lead).toMatchObject({kind:'major',suit:null,label:'Major Arcana led'});
    expect(model.byCardId['1'].legal).toBe(true);expect(model.byCardId['2'].legal).toBe(true);
    expect(model.byCardId['1'].explanation).toBe('Legal minor response to a Major Arcana lead.');
    expect(model.byCardId['3']).toMatchObject({legal:false,engineReason:'Must beat The Magician'});
    expect(model.byCardId['4'].legal).toBe(true);expect(model.byCardId['5'].legal).toBe(true);
    const tie=agreesWithReferee([major(1,1),major(2,2)],pot);
    expect(tie.cards.map(card=>card.legal)).toEqual([false,true]);
    expect(agreesWithReferee([major(3,4)],pot).cards[0].legal).toBe(true);
  });

  test('Fool-led pots mirror the existing Major-lead behavior and never invent a Fool leader',() => {
    const fool=row(major(10,0,true));
    const hand=[minor(1,2,'swords'),minor(2,2,'cups'),major(3,4)];
    const onlyFool=agreesWithReferee(hand,[fool]);
    expect(onlyFool.lead).toMatchObject({kind:'major',label:'Fool led (Major Arcana)'});
    expect(onlyFool.leaderStatus).toBe('excuse-only');expect(onlyFool.currentLeader).toBeNull();
    expect(onlyFool.cards.every(card=>card.legal)).toBe(true);
    const next=agreesWithReferee(hand,[fool,row(minor(11,14,'cups'),3)]);
    expect(next.lead.kind).toBe('major');expect(next.byCardId['1'].legal).toBe(true);
    expect(next.currentLeader).toMatchObject({seatId:3,cardId:11,name:'King of Cups'});
  });

  test('inversion changes Pentacle value but preserves the referee legality and provisional leader',() => {
    const pot=[row(minor(10,14))];
    const upright=guidance([minor(1,1),minor(2,10)],pot);
    const inverted=guidance([minor(1,1,'wands',true),minor(2,10,'wands',true)],pot.map(play=>({...play,inverted:true})));
    expect(inverted.cards.map(card=>card.legal)).toEqual(upright.cards.map(card=>card.legal));
    expect(inverted.cards.map(card=>card.pentacles)).toEqual([5,5]);
    expect(upright.cards.map(card=>card.pentacles)).toEqual([10,10]);
    expect(inverted.currentLeader?.cardId).toBe(upright.currentLeader?.cardId);
    expect(inverted.currentLeader?.inverted).toBe(true);
  });

  test('a current leader is provisional and no final-trick bonus is fabricated from a partial pot',() => {
    const calls: any[]=[];
    const watched={...engine,evaluateTrick:(...args: any[])=>{calls.push(args);return engine.evaluateTrick(...args);}};
    const t=table([row(minor(10,1))]);t.currentTrick=12;
    const model=buildPlayGuidance({table:t,hand:[minor(1,2)],engine:watched});
    expect(calls[0][3]).toBe(1);
    expect(model.currentLeader?.provisional).toBe(true);
    expect((model as any).counters).toBeUndefined();expect((model.currentLeader as any).payout).toBeUndefined();
  });

  test('unknown or failed referee output never marks an unconfirmed card playable',() => {
    const t=table([row(minor(10,14,'cups'))]),hand=[minor(1,1)];
    for(const referee of [null,{}, {getLegalMoves(){throw new Error('loading');}},
      {getLegalMoves(){return []; }},{getLegalMoves(){return [{card:hand[0],legal:'yes'}];}}]) {
      const model=buildPlayGuidance({table:t,hand,engine:referee});
      expect(model.status).toBe('unavailable');expect(model.legalCount).toBeNull();
      expect(model.cards[0].legal).toBeNull();expect(model.cards[0].reason).toContain('unavailable');
      expect(model.currentLeader).toBeNull();expect(model.leaderStatus).toBe('unavailable');
    }
    const noEvaluation=buildPlayGuidance({table:t,hand,engine:{getLegalMoves:engine.getLegalMoves}});
    expect(noEvaluation.status).toBe('ready');expect(noEvaluation.currentLeader).toBeNull();
    expect(noEvaluation.leaderStatus).toBe('unavailable');
  });

  test('missing or malformed observations and duplicated hand IDs stay explicitly unavailable',() => {
    const hand=[minor(1,2)];
    const invalid=[undefined,{...table(),trumpSuit:'clubs'},{...table(),trickPlays:'not rows'},table([null]),
      table([{cardId:7,rank:99,suit:'wands',seatId:2,isMajor:false}]),table([{rank:1,suit:'wands',isMajor:false}])];
    for(const t of invalid) expect(buildPlayGuidance({table:t,hand,engine}).status).toBe('unavailable');
    expect(guidance([minor(1,2),minor(1,3)],[]).cards.every(card=>card.legal===null)).toBe(true);
    const spent=buildPlayGuidance({table:table(),hand:[{...minor(1,1),played:true}],engine});
    expect(spent.cards).toEqual([]);expect(spent.legalCount).toBe(0);
  });

  test('uses only visible cards and the player hand without mutating either source',() => {
    const t=table([row(minor(10,1,'cups'))]),hand=[minor(1,14,'cups',true),major(2,0)];
    Object.defineProperty(t.seats[1],'hand',{get(){throw new Error('opponent hands are private');}});
    for(const card of hand) Object.freeze(card);Object.freeze(hand);
    for(const play of t.trickPlays) Object.freeze(play);Object.freeze(t.trickPlays);Object.freeze(t);
    const before=JSON.stringify({hand,pot:t.trickPlays});
    expect(buildPlayGuidance({table:t,hand,engine}).status).toBe('ready');
    expect(JSON.stringify({hand,pot:t.trickPlays})).toBe(before);
  });

  test('large IDs remain exact and older public cards do not acquire invented inversion metadata',() => {
    const play={...row(minor(10,1)),cardId:18446744073709551614n,seatId:18446744073709551613n,inverted:undefined};
    const t=table([play]);t.seats=[{seatId:play.seatId,handle:'Recorded agent'}];
    const card={...minor(1,2),card_id:18446744073709551612n};
    const model=buildPlayGuidance({table:t,hand:[card],engine});
    expect(model.byCardId[String(card.card_id)].cardId).toBe(card.card_id);
    expect(model.currentLeader?.cardId).toBe(play.cardId);
    expect(model.currentLeader?.handle).toBe('Recorded agent');
    expect(model.currentLeader?.inverted).toBeNull();
  });
});
