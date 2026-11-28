import { describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { DemoSession } from '../src/alchm-chart/demo-session.js';
import { calculatePracticeReward } from '../src/alchm-chart/demo-rewards.js';
import { continuePracticeRound, playPracticeCard, practiceLegalCards, startPracticeRound } from '../src/alchm-chart/practice-round.js';
import { dealHandFromCards } from '../src/alchm-chart/deck.js';

const engine = (globalThis as any).ArcanaTrickEngine;
const zero = () => ({ essence: 0, spirit: 0, matter: 0, substance: 0 });
const scaled = (amounts: any, count: number) => Object.fromEntries(Object.entries(amounts)
  .map(([axis, amount]) => [axis, Math.round(Number(amount) * count * 10000) / 10000]));
function round(id = 'practice-1', humanWins = true, sameSuit = false): any {
  const planets = [{ body: 0, sign: 4, up: true }], ladder = engine.buildArcanaLadder(planets);
  const seats = [true, false].map((isHuman, index) => {
    const suit = sameSuit || isHuman === humanWins ? 'wands' : 'cups';
    const hand = Array.from({ length: 12 }, (_, i) => ({ card_id: index * 100 + i + 1,
      suit, rank: i + 1, is_major: false, inverted: false, played: false }));
    const melds = engine.detectMelds(hand, 'wands', ladder), meldsValue = melds.reduce((n: number, meld: any) => n + meld.value, 0);
    return { seatId: index + 1, faction: index, isHuman, handle: isHuman ? 'Seeker' : 'Newton',
      score: meldsValue, counters: 0, meldsValue, melds, handRemaining: 12, hasDeal: true, hand };
  });
  return { isPractice: true, practiceId: id, practiceSeed: 123, tableId: 9000, zoneId: 0, roundIndex: 1,
    state: 'Playing', currentTrick: 1, turnSeat: 1, trumpSuit: 'wands', seatCount: 2, ladder,
    practicePlanets: planets, pauseAfterTrick: true, plays: [], tricks: [], trickPlays: [], seats };
}
function finish(table: any) {
  startPracticeRound(table, engine);
  for (let trick = 1; trick <= 12; trick++) {
    if (table.reviewPending) continuePracticeRound(table, engine);
    const human = table.seats.find((seat: any) => seat.isHuman);
    playPracticeCard(table, practiceLegalCards(table, human, engine)[0].card_id, engine);
  }
  return table;
}
const reward = (table: any) => calculatePracticeReward(table);
const memoryStorage = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); } };
};

describe('DemoSession', () => {
  test('registration freezes the initial deal and sky without recursive session data', () => {
    const session = new DemoSession({ storage: null }), table = round(), originalPotency = table.ladder[0];
    table.demoSession = { prior: true };
    expect(session.registerRound(table)).toBe(table);
    table.seats[0].hand[0].played = true;
    table.practicePlanets[0].sign = 9; table.ladder[0] = 1;
    session.registerRound(table);
    expect(table.initialDeal.seats[0].hand[0].played).toBe(false);
    expect(table.initialDeal.practicePlanets[0].sign).toBe(4);
    expect(table.initialDeal.ladder[0]).toBe(originalPotency);
    expect(table.initialDeal.demoSession).toBeUndefined();
    expect(table.initialDeal.initialDeal).toBeUndefined();
    expect(Object.isFrozen(table.initialDeal.seats[0].hand)).toBe(true);
    expect(session.snapshot()).toEqual({ balances: zero(), rounds: [] });
  });

  test('a complete human win credits the computed four-axis reward once and saves all plays', () => {
    const session = new DemoSession({ storage: null }), table = session.registerRound(round());
    finish(table); const expected = reward(table), winningScore = table.seats[0].score;
    expect(session.completeRound(table, expected)).toBe(table);
    expect(table.practiceReward).toEqual(expected);
    expect(table.demoSession.balances).toEqual(expected.credited);
    const summary = table.demoSession.rounds[0];
    expect(summary).toMatchObject({ practiceId: table.practiceId, roundId: table.practiceId, zoneId: 0,
      roundIndex: 1, winnerHandle: 'Seeker', winningScore, playerWon: true });
    expect(summary.recording.plays).toHaveLength(24);
    expect(summary.recording.tricks).toHaveLength(12);
    expect(summary.recording.initialDeal.state).toBe('Playing');
    expect(summary.recording.demoSession).toBeUndefined();
    table.seats[0].score = 999;
    table.demoSession.rounds[0].recording.tricks.length = 0;
    session.completeRound(table, { ...expected, credited: scaled(expected.credited, 9) });
    expect(session.snapshot().balances).toEqual(expected.credited);
    expect(session.snapshot().rounds).toHaveLength(1);
    expect(session.snapshot().rounds[0].winningScore).toBe(winningScore);
    expect(session.snapshot().rounds[0].recording.tricks).toHaveLength(12);
  });

  test('historical winners retain their computed award without crediting the player wallet', () => {
    const session = new DemoSession({ storage: null }), table = session.registerRound(round('npc', false));
    finish(table); const expected = reward(table);
    session.completeRound(table, expected);
    expect(table.practiceReward).toEqual(expected);
    expect(table.demoSession.balances).toEqual(zero());
    expect(table.demoSession.rounds[0]).toMatchObject({ playerWon: false, winnerHandle: 'Newton', winningScore: table.seats[1].score });
  });

  test('completion computes the award instead of trusting forged resource amounts or winner metadata', () => {
    for (const humanWins of [true, false]) {
      const session = new DemoSession({ storage: null }), table = session.registerRound(round('forged', humanWins));
      finish(table); const expected = reward(table);
      session.completeRound(table, { ...expected, winnerIsHuman: true, winnerHandle: 'Fake',
        credited: { essence: 999, spirit: 999, matter: 999, substance: 999 }, creditedTotal: 3996 });
      expect(table.practiceReward).toEqual(expected);
      expect(table.demoSession.balances).toEqual(humanWins ? expected.credited : zero());
      expect(table.demoSession.rounds[0].winnerHandle).toBe(expected.winnerHandle);
    }
  });

  test('partial, duplicated, altered, or inconsistent completed logs fail before any balance or history write', () => {
    const mutations = [
      (t: any) => { t.plays.pop(); },
      (t: any) => { t.tricks.pop(); },
      (t: any) => { t.tricks[1].trickNumber = 1; },
      (t: any) => { t.plays[1].playId = t.plays[0].playId; },
      (t: any) => { t.plays[2].cardId = t.plays[0].cardId; },
      (t: any) => { t.plays[0].cardId = 9999; },
      (t: any) => { t.plays[0].rank = 14; },
      (t: any) => { t.plays[0].inverted = true; },
      (t: any) => { [t.plays[0], t.plays[1]] = [t.plays[1], t.plays[0]]; },
      (t: any) => { t.tricks[0].winnerSeat = 2; },
      (t: any) => { t.tricks[0].counters++; t.seats[0].counters++; t.seats[0].score++; },
      (t: any) => { t.tricks[0].plays = []; },
      (t: any) => { t.seats[0].score++; },
      (t: any) => { t.seats[0].hand[0].played = false; },
      (t: any) => { t.seats[0].isHuman = false; },
      (t: any) => { t.seats[0].meldsValue++; t.seats[0].score++; },
      (t: any) => { t.currentTrick = 11; },
      (t: any) => { t.trickPlays = []; },
      (t: any) => { t.ladder[0] = 1; },
    ];
    for (const mutate of mutations) {
      const session = new DemoSession({ storage: null }), table = session.registerRound(round());
      finish(table); const expected = reward(table); mutate(table);
      expect(() => session.completeRound(table, expected)).toThrow();
      expect(session.snapshot()).toEqual({ balances: zero(), rounds: [] });
      expect(table.practiceReward).toBeUndefined();
    }
  });

  test('a card owned by a seat is still rejected when it violates follow-suit or upcard rules', () => {
    const session = new DemoSession({ storage: null }), table = session.registerRound(round('illegal', true, true));
    finish(table);
    const hands = new Map(table.initialDeal.seats.map((seat: any) => [seat.seatId, structuredClone(seat.hand)]));
    let changed = false, trick: any[] = [];
    for (let index = 0; index < table.plays.length; index++) {
      const play = table.plays[index], hand: any = hands.get(play.seatId);
      if (index % table.seats.length === 0) trick = [];
      const lead = trick.length && !trick[0].card.is_major ? trick[0].card.suit : null;
      const illegal = engine.getLegalMoves(hand, lead, table.trumpSuit, trick, table.ladder).find((move: any) => !move.legal);
      if (illegal) {
        const later = table.plays.slice(index + 1).find((row: any) => row.seatId === play.seatId && row.cardId === illegal.card.card_id);
        if (later) {
          for (const key of ['cardId', 'suit', 'rank', 'isMajor', 'inverted']) [play[key], later[key]] = [later[key], play[key]];
          changed = true; break;
        }
      }
      const card = hand.splice(hand.findIndex((card: any) => card.card_id === play.cardId), 1)[0];
      trick.push({ player: play.seatId, card });
    }
    expect(changed).toBe(true);
    expect(() => session.completeRound(table, reward(table))).toThrow('legal play');
    expect(session.snapshot().rounds).toEqual([]);
  });

  test('wallet totals retain four-decimal precision across repeated computed awards', () => {
    const session = new DemoSession({ storage: null }); let expected: any;
    for (let i = 0; i < 3; i++) {
      const table = session.registerRound(round(`fractional-${i}`));
      finish(table); expected = reward(table); session.completeRound(table, expected);
    }
    expect(session.snapshot().balances).toEqual(scaled(expected.credited, 3));
  });

  test('retry restores the initial deal and sky with a fresh ID and the original seed', () => {
    let sequence = 0;
    const session = new DemoSession({ storage: null, createId: () => `retry-${++sequence}` });
    const table = session.registerRound(round()); finish(table); const expected = reward(table);
    session.completeRound(table, expected);
    const recording = session.snapshot().rounds[0].recording, retry = session.retryRound(recording);
    expect(retry.practiceId).not.toBe(table.practiceId);
    expect(retry.practiceSeed).toBe(123);
    expect(retry.state).toBe('Playing');
    expect(retry.plays).toEqual([]); expect(retry.tricks).toEqual([]);
    expect(retry.seats[0].hand[0].played).toBe(false);
    expect(retry.practicePlanets).toEqual([{ body: 0, sign: 4, up: true }]);
    expect(retry.initialDeal.practiceId).toBe(retry.practiceId);
    retry.ladder[0] = 2;
    expect(recording.initialDeal.ladder[0]).not.toBe(2);
    retry.ladder = structuredClone(recording.initialDeal.ladder);
    session.completeRound(finish(retry), expected);
    expect(session.snapshot().balances).toEqual(scaled(expected.credited, 2));
  });

  test('storage restores balances and bounded history and remembers an evicted completion', () => {
    const storage = memoryStorage(), session = new DemoSession({ storage });
    let first: any, expected: any;
    for (let i = 0; i < 13; i++) {
      const table = session.registerRound(round(`practice-${i}`));
      if (!i) first = table;
      finish(table); expected = reward(table); session.completeRound(table, expected);
    }
    const restored = new DemoSession({ storage });
    expect(restored.snapshot().balances).toEqual(scaled(expected.credited, 13));
    expect(restored.snapshot().rounds).toHaveLength(12);
    expect(restored.snapshot().rounds[0].practiceId).toBe('practice-12');
    restored.completeRound(first, expected);
    expect(restored.snapshot().balances).toEqual(scaled(expected.credited, 13));
    expect(restored.snapshot().rounds).toHaveLength(12);
    const exposed = restored.snapshot(); exposed.balances.essence = 999;
    expect(restored.snapshot().balances.essence).toBe(scaled(expected.credited, 13).essence);
  });

  test('unavailable and malformed browser storage fall back to an in-memory session', () => {
    for (const storage of [
      { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } },
      { getItem() { return '{invalid'; }, setItem() { throw new Error('quota'); } },
    ]) {
      const session = new DemoSession({ storage }), table = session.registerRound(round());
      finish(table); const expected = reward(table); session.completeRound(table, expected);
      expect(session.snapshot().balances).toEqual(expected.credited);
    }
  });

  test('live and unfinished tables cannot receive demo awards', () => {
    const session = new DemoSession({ storage: null });
    expect(() => session.registerRound({ ...round(), isPractice: false })).toThrow();
    const table = session.registerRound(round());
    expect(() => session.completeRound(table, {})).toThrow();
    expect(session.snapshot().balances).toEqual(zero());
  });
});

test('practice dealing preserves inversion so captured honours retain half value', () => {
  const cards = Array.from({ length: 12 }, (_, i) => ({ card_id: i + 1, suit: 'wands', rank: i + 1, is_major: false, inverted: true }));
  const hand = dealHandFromCards(cards, 1);
  expect(hand).toHaveLength(12);
  expect(hand.every((card: any) => card.inverted === true)).toBe(true);
  expect(dealHandFromCards(cards.map(card => ({ ...card, inverted: false })), 1).every((card: any) => card.inverted === false)).toBe(true);
});
