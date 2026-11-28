import { describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { FactionWarInstance } from '../src/alchm-chart/faction-war.js';
import { practiceLegalCards, playPracticeCard, continuePracticeRound, startPracticeRound, advancePracticeAgent } from '../src/alchm-chart/practice-round.js';
import { completeDemoRound, retryDemoRound, DemoSession } from '../src/alchm-chart/demo-session.js';
import { createPlayerSetup, practiceCardsForSetup } from '../src/onboarding/player-setup.js';

const engine = (globalThis as any).ArcanaTrickEngine;
const makeRound = (zoneId = 0) => new FactionWarInstance({ myFaction: 0 })._createPracticeTable(zoneId, {});

function watchRound(zoneId = 0) {
  const source = new FactionWarInstance({ myFaction: 4, practiceSeed: 123, practicePlanets: [] })._createPracticeTable(zoneId, {});
  const session = new DemoSession({ storage: null });
  const table = session.registerRound({ ...structuredClone(source.initialDeal), practiceId: undefined, practicePacing: 'watch' });
  return { table: startPracticeRound(table, engine), session };
}

describe('One-card historical agent steps', () => {
  test('keeps the opening observable and rejects stale timers and duplicate clicks', () => {
    const { table } = watchRound(), human = table.seats.find((seat: any) => seat.isHuman);
    expect(table.plays).toEqual([]);
    expect(table.turnSeat).toBe(1);
    expect(playPracticeCard(table, human.hand[0].card_id, engine)).toBeNull();
    const expected = { trickNumber: 1, playCount: 0, turnSeat: 1 };
    const outcome = advancePracticeAgent(table, engine, expected)!;
    expect(outcome.playedSeat.seatId).toBe(1);
    expect(outcome.winningSeat).toBeUndefined();
    expect(table.plays).toHaveLength(1);
    const after = JSON.stringify(table);
    expect(advancePracticeAgent(table, engine, expected)).toBeNull();
    expect(JSON.stringify(table)).toBe(after);
    while (table.turnSeat !== human.seatId) advancePracticeAgent(table, engine);
    expect(table.plays).toHaveLength(4);
    expect(advancePracticeAgent(table, engine)).toBeNull();
    const card = practiceLegalCards(table, human, engine)[0];
    const humanPlay = playPracticeCard(table, card.card_id, engine)!;
    expect(humanPlay.winningSeat).toBeUndefined();
    expect(table.plays).toHaveLength(5);
    expect(table.tricks).toHaveLength(0);
    expect(playPracticeCard(table, card.card_id, engine)).toBeNull();
    const last = advancePracticeAgent(table, engine)!;
    expect(last.winningSeat).toBeDefined();
    expect(table.tricks).toHaveLength(1);
    expect(table.reviewPending).toBe(true);
    expect(advancePracticeAgent(table, engine)).toBeNull();
    expect(continuePracticeRound(table, engine)).toBe(true);
    expect(table.trickPlays).toEqual([]);
    expect(table.turnSeat).toBe(last.winningSeat.seatId);
  });

  test('all 11 paced zones retain exactly 72 actual plays, 12 winners, and a validated receipt', () => {
    for (let zone = 0; zone < 11; zone++) {
      const { table, session } = watchRound(zone), human = table.seats.find((seat: any) => seat.isHuman);
      let humanPlays = 0, agentPlays = 0, winners = 0;
      while (table.state !== 'Resolved') {
        if (table.reviewPending) {
          const winner = table.tricks.at(-1).winnerSeat;
          expect(continuePracticeRound(table, engine)).toBe(true);
          expect(table.turnSeat).toBe(winner);
        }
        const before = table.plays.length, trickSize = table.trickPlays.length;
        const outcome = table.turnSeat === human.seatId
          ? (humanPlays++, playPracticeCard(table, practiceLegalCards(table, human, engine)[0].card_id, engine))
          : (agentPlays++, advancePracticeAgent(table, engine, { trickNumber: table.currentTrick, playCount: before, turnSeat: table.turnSeat }));
        expect(table.plays.length).toBe(before + 1);
        expect(!!outcome!.winningSeat).toBe(trickSize === 5);
        if (outcome!.winningSeat) winners++;
        if (table.plays.length < 72) expect(table.state).toBe('Playing');
      }
      expect([humanPlays, agentPlays, winners]).toEqual([12, 60, 12]);
      expect(table.tricks.map((trick: any) => trick.plays.length)).toEqual(Array(12).fill(6));
      expect(new Set(table.plays.map((play: any) => play.playId)).size).toBe(72);
      session.completeRound(table);
      expect(session.snapshot().rounds[0].recording.plays).toHaveLength(72);
      expect(session.snapshot().rounds[0].recording.tricks).toHaveLength(12);
      const snapshot = JSON.stringify(table);
      expect(advancePracticeAgent(table, engine)).toBeNull();
      expect(JSON.stringify(table)).toBe(snapshot);
    }
  });

  test('spending the last human card never marks a partial final trick complete', () => {
    const { table, session } = watchRound(), human = table.seats.find((seat: any) => seat.isHuman);
    const referee = { ...engine, archetypeMovePicker: (_faction: number, legal: any[]) => legal[0] };
    while (table.currentTrick < 12 || table.turnSeat !== human.seatId) {
      if (table.reviewPending) continuePracticeRound(table, referee);
      if (table.turnSeat === human.seatId && table.currentTrick === 12) break;
      if (table.turnSeat === human.seatId) playPracticeCard(table, practiceLegalCards(table, human, referee)[0].card_id, referee);
      else advancePracticeAgent(table, referee);
    }
    playPracticeCard(table, practiceLegalCards(table, human, referee)[0].card_id, referee);
    expect(table.trickPlays).toHaveLength(4);
    expect(human.handRemaining).toBe(0);
    expect(table.state).toBe('Playing');
    expect(table.tricks).toHaveLength(11);
    expect(() => session.completeRound(table)).toThrow('Finish the practice round');
    while (table.state !== 'Resolved') advancePracticeAgent(table, referee);
    expect(table.tricks).toHaveLength(12);
    expect(table.plays).toHaveLength(72);
  });
});

describe('Playable practice rounds', () => {
  test('the quick-start player carries its chosen chart, faction, vessel, and complete recording through the real demo', () => {
    const profile=createPlayerSetup({now:1795730000000,handle:'Lyra',faction:4,
      avatar:{bodyStyle:'armor',hairStyle:'bun',garmentColor:'#704e86'}});
    const cards=practiceCardsForSetup(profile), war=new FactionWarInstance({myFaction:0,practiceSeed:123,practiceProfile:profile,practiceCards:cards});
    const table=war._createPracticeTable(0,{}), human=table.seats.find((seat: any) => seat.isHuman);
    expect(table.practiceFaction).toBe(4);
    expect(table.practiceChartSource).toBe('moment');
    expect(human).toMatchObject({handle:'Lyra',faction:4,playerAvatar:profile.avatar});
    expect(human.hand.every((card: any) => cards.some(source => source.card_id === card.card_id))).toBe(true);
    const original=structuredClone(table.initialDeal);
    for (let trick=1; trick<=12; trick++) {
      if (table.reviewPending) continuePracticeRound(table,engine);
      war._handlePracticeCardPlay(table,practiceLegalCards(table,human,engine)[0].card_id,{setData(){}},{silent:true});
    }
    const receipt=table.demoSession.rounds.find((record: any) => record.practiceId === table.practiceId);
    expect(receipt.recording.plays).toHaveLength(72);
    expect(receipt.recording.tricks).toHaveLength(12);
    expect(receipt.recording.seats.find((seat: any) => seat.isHuman).playerAvatar).toEqual(profile.avatar);
    profile.avatar.garmentColor='#ffffff';
    const retry=retryDemoRound(table);
    expect(retry.seats.find((seat: any) => seat.isHuman).playerAvatar).toEqual(original.seats.find((seat: any) => seat.isHuman).playerAvatar);
    expect(retry.initialDeal.practiceChartCapturedAt).toBe(original.practiceChartCapturedAt);
  });
  test('freezes server-style sky and seats by rounded absolute longitude before opening AI plays', () => {
    const longitudes = [280, 30.008, 30.001, 145, 180, 350, 210, 250, 300, 330];
    const planets = longitudes.map((eclLon, body) => ({ body, eclLon, sign: Math.floor(eclLon / 30), up: false, retrograde: false }));
    const table = new FactionWarInstance({ myFaction: 4, practiceSeed: 123, practicePlanets: planets })._createPracticeTable(0, {});
    expect(table.seats.map((seat: any) => seat.faction)).toEqual([1, 2, 3, 4, 0, 5]);
    expect(table.seats.map((seat: any) => seat.seatId)).toEqual([1, 2, 3, 4, 5, 6]);
    const human = table.seats.find((seat: any) => seat.isHuman);
    expect(table.turnSeat).toBe(human.seatId);
    expect(table.trickPlays.map((play: any) => play.seatId)).toEqual([1, 2, 3]);
    expect(table.currentTrick).toBe(1);
    expect(table.tricks).toEqual([]);
    expect(table.initialDeal.plays).toEqual([]);
    expect(table.initialDeal.turnSeat).toBe(1);
    expect(table.initialDeal.seats.every((seat: any) => seat.hand.every((card: any) => !card.played))).toBe(true);
    expect(table.practicePlanets.every((planet: any) => planet.up === true)).toBe(true);
    expect(table.practicePlanets[1].longitudeArcMinutes).toBe(1800);
    expect(table.ladder).toEqual(engine.buildArcanaLadder(table.practicePlanets));
    expect(table.practiceSky).toBe('Server-style sky frozen at deal');
    expect(table.practiceSeatOrderSource).toContain('arc-minute');
    const frozen = JSON.stringify(table.practicePlanets), ladder = structuredClone(table.ladder);
    planets[1].eclLon = 300; planets[1].up = true;
    expect(JSON.stringify(table.practicePlanets)).toBe(frozen);
    expect(table.ladder).toEqual(ladder);
  });

  test('missing absolute longitudes use the server zero-longitude fallback and faction tiebreak', () => {
    const table = new FactionWarInstance({ myFaction: 4, practiceSeed: 123, practicePlanets: [] })._createPracticeTable(0, {});
    expect(table.seats.map((seat: any) => seat.faction)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(table.trickPlays).toHaveLength(4);
    expect(table.turnSeat).toBe(table.seats.find((seat: any) => seat.isHuman).seatId);
    expect(table.practiceSeatOrderSource).toContain('Missing longitudes');
  });

  test('normalizes wrapped longitudes and sign arc-minutes using server arc-minute precision', () => {
    const planets = [{ body: 0, sign: 1, arc_minutes: 120 }, { body: 1, longitudeArcMinutes: 1919 },
      { body: 2, eclLon: -.001 }, { body: 3, eclLon: 359.99 }, { body: 4, eclLon: 180 }, { body: 9, eclLon: 90 }];
    const table = new FactionWarInstance({ myFaction: 9, practiceSeed: 123, practicePlanets: planets })._createPracticeTable(0, {});
    expect(table.seats.map((seat: any) => seat.faction)).toEqual([2, 1, 0, 9, 4, 3]);
    expect(table.practicePlanets.find((planet: any) => planet.body === 0)).toMatchObject({ eclLon: 32, longitudeArcMinutes: 1920, sign: 1 });
    expect(table.practicePlanets.find((planet: any) => planet.body === 2)).toMatchObject({ longitudeArcMinutes: 0, sign: 0 });
    expect(table.trickPlays).toHaveLength(3);
  });

  test('retry primes the exact frozen AI opening without consulting changed cards or sky', () => {
    const planets = Array.from({ length: 10 }, (_, body) => ({ body, eclLon: body * 30, up: false }));
    const war = new FactionWarInstance({ myFaction: 4, practiceSeed: 123, practicePlanets: planets });
    const table = war._createPracticeTable(0, {}), opening = structuredClone(table.trickPlays);
    const initial = structuredClone(table.initialDeal), human = table.seats.find((seat: any) => seat.isHuman);
    playPracticeCard(table, practiceLegalCards(table, human, engine)[0].card_id, engine);
    planets.reverse().forEach(planet => { planet.eclLon = 270; });
    war.myCards = [{ card_id: 999, suit: 'cups', rank: 1, is_major: false }];
    const retry = startPracticeRound(retryDemoRound(table), engine);
    expect(retry.practiceId).not.toBe(table.practiceId);
    expect(retry.practiceSeed).toBe(table.practiceSeed);
    expect(retry.trickPlays).toEqual(opening);
    expect(retry.reviewPending).toBeUndefined();
    expect(retry.tricks).toEqual([]);
    const { practiceId: _originalId, ...expectedInitial } = initial;
    const { practiceId: _retryId, ...retriedInitial } = retry.initialDeal;
    expect(retriedInitial).toEqual(expectedInitial);
    const primed = JSON.stringify(retry);
    expect(startPracticeRound(retry, engine)).toBe(retry);
    expect(JSON.stringify(retry)).toBe(primed);
  });

  test('keeps a completed trick available for review until an explicit continue', () => {
    const table = makeRound(), human = table.seats.find((seat: any) => seat.isHuman);
    const card = practiceLegalCards(table, human, engine)[0];
    playPracticeCard(table, card.card_id, engine);
    expect(table.reviewPending).toBe(true);
    expect(table.currentTrick).toBe(1);
    expect(table.turnSeat).toBeNull();
    expect(table.trickPlays).toHaveLength(6);
    const paused = JSON.stringify(table);
    expect(practiceLegalCards(table, human, engine)).toEqual([]);
    expect(playPracticeCard(table, human.hand.find((c: any) => !c.played).card_id, engine)).toBeNull();
    expect(JSON.stringify(table)).toBe(paused);
    expect(continuePracticeRound(table, engine)).toBe(true);
    expect(table.currentTrick).toBe(2);
    expect(table.turnSeat).toBe(human.seatId);
    const continued = JSON.stringify(table);
    expect(continuePracticeRound(table, engine)).toBe(false);
    expect(JSON.stringify(table)).toBe(continued);
    table.practiceReadOnly = true;
    expect(playPracticeCard(table, human.hand.find((c: any) => !c.played).card_id, engine)).toBeNull();
  });

  test('all 11 zones finish 12 legal tricks, with winner-led AI turns and exact counters', () => {
    for (let zone = 0; zone < 11; zone++) {
      const planets = Array.from({ length: 10 }, (_, body) => ({ body, eclLon: (body * 37 + zone * 29) % 360,
        sign: Math.floor(((body * 37 + zone * 29) % 360) / 30), up: false }));
      const table = new FactionWarInstance({ myFaction: zone % 10, practiceSeed: 123, practicePlanets: planets })._createPracticeTable(zone, {});
      const originalHands = new Map(table.initialDeal.seats.map((seat: any) => [seat.seatId, structuredClone(seat.hand)]));
      const human = table.seats.find((seat: any) => seat.isHuman);
      for (const seat of table.seats) {
        expect(seat.meldsValue).toBe(engine.detectMelds(seat.hand, table.trumpSuit, table.ladder).reduce((n: number, m: any) => n + m.value, 0));
        expect(seat.score).toBe(seat.meldsValue);
      }
      let previousWinner = table.seats[0].seatId;
      for (let trick = 1; trick <= 12; trick++) {
        if (table.reviewPending) expect(continuePracticeRound(table, engine)).toBe(true);
        expect(table.turnSeat).toBe(human.seatId);
        expect(table.currentTrick).toBe(trick);
        const legal = practiceLegalCards(table, human, engine);
        expect(legal.length).toBeGreaterThan(0);
        const result = playPracticeCard(table, legal[0].card_id, engine)!;
        expect(result.trickNumber).toBe(trick);
        const completed = table.tricks.at(-1);
        expect(completed.plays[0].seatId).toBe(previousWinner);
        expect(new Set(completed.plays.map((p: any) => p.seatId)).size).toBe(6);
        const observed: any[] = [];
        for (const play of completed.plays) {
          const remaining = originalHands.get(play.seatId) as any[];
          const led = observed.length && !observed[0].card.is_major ? observed[0].card.suit : null;
          const allowed = engine.getLegalMoves(remaining, led, table.trumpSuit, observed, table.ladder);
          expect(allowed.some((m: any) => m.legal && m.card.card_id === play.cardId)).toBe(true);
          const [card] = remaining.splice(remaining.findIndex((c: any) => c.card_id === play.cardId), 1);
          observed.push({ player: play.seatId, card });
        }
        const evaluated = engine.evaluateTrick(observed, table.trumpSuit, table.ladder, trick);
        expect(completed.winnerSeat).toBe(evaluated.winner);
        expect(completed.counters).toBe(evaluated.counters);
        expect(completed.excuseCounters).toBe(evaluated.excuseCounters);
        previousWinner = completed.winnerSeat;
      }
      for (const seat of table.seats) expect(seat.score).toBe(seat.counters + seat.meldsValue);
      expect(table.state).toBe('Resolved');
      expect(table.turnSeat).toBeNull();
      expect(table.plays.length).toBe(72);
      expect(new Set(table.plays.map((p: any) => p.playId)).size).toBe(72);
      expect(table.seats.every((s: any) => s.handRemaining === 0)).toBe(true);
      expect(table.seats.reduce((n: number,s: any) => n + s.score, 0)).toBe(table.tricks.reduce((n: number,t: any) => n + t.counters + t.excuseCounters, 0) + table.seats.reduce((n: number,s: any) => n + s.meldsValue, 0));
      completeDemoRound(table);
      const receipt = table.demoSession.rounds.find((round: any) => round.practiceId === table.practiceId);
      expect(receipt.recording.tricks).toHaveLength(12);
      expect(receipt.recording.plays).toHaveLength(72);
      expect(receipt.reward.creditedTotal).toBeGreaterThan(0);
    }
  });

  test('stale and illegal selections do not silently play another card', () => {
    const table = makeRound();
    const original = JSON.stringify(table);
    expect(playPracticeCard(table, -1, engine)).toBeNull();
    expect(JSON.stringify(table)).toBe(original);
    const card = table.seats[0].hand[0];
    playPracticeCard(table, card.card_id, engine);
    const after = JSON.stringify(table);
    expect(playPracticeCard(table, card.card_id, engine)).toBeNull();
    expect(JSON.stringify(table)).toBe(after);
    if (table.reviewPending) continuePracticeRound(table, engine);
    const beforeIllegal = JSON.stringify(table);
    const illegal = table.seats[0].hand.find((c: any) => !c.played && !practiceLegalCards(table, table.seats[0], engine).includes(c));
    if (illegal) {
      expect(playPracticeCard(table, illegal.card_id, engine)).toBeNull();
      expect(JSON.stringify(table)).toBe(beforeIllegal);
    }
  });

  test('an explicit practice choice never queues or opens a live seat', () => {
    const war = new FactionWarInstance({ myIdentity: 'human', myFaction: 0 });
    let queued = 0, opened: any;
    war._joinQueue = () => { queued++; };
    war.showMeleeTable = (t: any) => { opened = t; };
    war.setData({ tables: [{ table_id: 5, zone_id: 0, state: 'Playing' }],
      seats: [{ seat_id: 1, table_id: 5, occupant: 'human', is_human: true, faction: 0 }] });
    war.selectZone(0, { practiceOnly: true, queueForLive: true });
    expect(queued).toBe(0);
    expect(opened.isPractice).toBe(true);
    expect(opened.isolatedPractice).toBe(true);
    opened = null;
    war.selectZone(1, { mode: 'watch' });
    expect(opened).toBeNull();
  });

  test('subscription refresh preserves isolated practice even when a live table has the same ID', () => {
    const war = new FactionWarInstance({ myIdentity: 'human', myFaction: 0 });
    const practice = makeRound();
    practice.isolatedPractice = true;
    let refreshed: any, opened: any;
    war.showMeleeTable = (table: any) => { opened = table; };
    war._zoneQueueMeta = () => ({});
    war._meleeView = { tableId: practice.tableId, instance: { table: practice, setData: (data: any) => { refreshed = data; } } };
    const active = { tableId: 8001, zoneId: 0, roundIndex: 2, state: 'Seated', seats: [{ isHuman: true, occupant: 'human' }] };
    const resolved = { tableId: practice.tableId, zoneId: 0, state: 'Resolved' };
    const model = { tables: { byId: { [practice.tableId]: resolved }, activeByZone: { 0: active } } };
    war._refreshMeleeView(model);
    expect(refreshed.table).toBe(practice);
    expect(opened).toBeUndefined();

    // The current round stays inspectable; following the next round is explicit.
    war._meleeView.instance.table = resolved;
    war._refreshMeleeView(model);
    expect(opened).toBeUndefined();
    expect(refreshed.table).toBe(resolved);
    expect(refreshed.nextRound).toMatchObject({ tableId: 8001, roundIndex: 2 });
  });

  test('a complete demo settles once, records its four resources, and leaves the live war untouched', () => {
    let reducers = 0;
    const war = new FactionWarInstance({ myFaction: 0, practiceSeed: 123,
      spacetime: { isLive: true, callReducer: () => { reducers++; } } });
    const table = war._createPracticeTable(0, {}), originalSeed = table.practiceSeed;
    const updates: any[] = [], view = { setData: (data: any) => updates.push(data) };
    for (let trick = 1; trick <= 12; trick++) {
      if (table.reviewPending) continuePracticeRound(table, engine);
      const human = table.seats.find((seat: any) => seat.isHuman);
      war._handlePracticeCardPlay(table, practiceLegalCards(table, human, engine)[0].card_id, view, { silent: true });
    }
    expect(table.practiceReward.status).toBe('demo');
    for (const axis of ['essence', 'spirit', 'matter', 'substance']) expect(table.practiceReward.credited[axis]).toBeGreaterThan(0);
    expect(table.demoSession.rounds.filter((round: any) => round.practiceId === table.practiceId)).toHaveLength(1);
    const reward = JSON.stringify(table.practiceReward), balances = JSON.stringify(table.demoSession.balances);
    war._handlePracticeCardPlay(table, table.seats[0].hand[0].card_id, view, { silent: true });
    expect(JSON.stringify(table.practiceReward)).toBe(reward);
    expect(JSON.stringify(table.demoSession.balances)).toBe(balances);
    expect(reducers).toBe(0);
    expect(war._createPracticeTable(0, {}).practiceSeed).not.toBe(originalSeed);
  });
});

test('Solar Heart needs sixes in three distinct suits, matching the live referee', () => {
  const six = (card_id: number, suit: string) => ({ card_id, suit, rank: 6, is_major: false });
  expect(engine.detectMelds([six(1, 'wands'), six(2, 'wands'), six(3, 'wands')], 'cups', {})
    .some((meld: any) => meld.id === 'the_solar_heart')).toBe(false);
  expect(engine.detectMelds([six(1, 'wands'), six(2, 'cups'), six(3, 'swords')], 'cups', {})
    .find((meld: any) => meld.id === 'the_solar_heart').value).toBe(60);
});

test('the demo AI uses the actual trump for its faction strategy', () => {
  const hand = [{ card_id: 1, suit: 'wands', rank: 1, is_major: false },
    { card_id: 2, suit: 'cups', rank: 2, is_major: false }];
  // Venus preserves trump while leading the strongest side minor.
  expect(engine.archetypeMovePicker(3, hand, null, [], {}, 1, 'cups').card_id).toBe(1);
  expect(engine.archetypeMovePicker(3, hand, null, [], {}, 1, 'wands').card_id).toBe(2);
});

test('inverted Fool keeps five counters and inverted captured honours stay worth five', () => {
  const table: any = { isPractice: true, state: 'Playing', tableId: 1, currentTrick: 12, turnSeat: 1,
    trumpSuit: 'wands', ladder: {}, plays: [], trickPlays: [], tricks: [], seats: [
      { seatId: 1, isHuman: true, score: 0, counters: 0, hand: [{ card_id: 1, suit: 'wands', is_major: true, rank: 0, inverted: true }] },
      { seatId: 2, isHuman: false, faction: 0, score: 0, counters: 0, hand: [{ card_id: 2, suit: 'wands', is_major: false, rank: 14, inverted: true }] },
    ] };
  playPracticeCard(table, 1, engine);
  expect(table.seats[0].counters).toBe(5);
  expect(table.seats[1].counters).toBe(15); // five captured + ten final-trick bonus
  expect(table.seats[0].score + table.seats[1].score).toBe(20);
});


test('practice freezes the shared ladder and declares real melds at the deal', () => {
  const planets = Array.from({ length: 10 }, (_, body) => ({ body, sign: body, up: true, retrograde: false }));
  const cards = Array.from({ length: 12 }, (_, i) => ({ card_id: i + 1, suit: 'wands', rank: i < 2 ? 14 - i : i, is_major: false }));
  const table = new FactionWarInstance({ myFaction: 0, myCards: cards, practicePlanets: planets })._createPracticeTable(0, {});
  expect(table.ladder).toEqual(engine.buildArcanaLadder(planets));
  expect(table.seats[0].meldsValue).toBeGreaterThanOrEqual(40);
  expect(table.seats[0].score).toBe(table.seats[0].meldsValue);
  const frozen = structuredClone(table.ladder);
  planets[0].sign = 4;
  expect(table.ladder).toEqual(frozen);
});
