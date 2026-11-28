import { describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { DemoSession } from '../src/alchm-chart/demo-session.js';
import { continuePracticeRound, playPracticeCard, practiceLegalCards, startPracticeRound } from '../src/alchm-chart/practice-round.js';

const engine = (globalThis as any).ArcanaTrickEngine;
const axes = ['spirit', 'essence', 'matter', 'substance'];
const chart = (sign = 0) => ({ time_known: false, ascendant: 0,
  placements: Array.from({ length: 10 }, (_, body) => ({ body, sign })) });
const fireGrant = { spirit: 22.5, essence: .5, matter: .5, substance: .5 };
const waterGrant = { spirit: .5, essence: 22.5, matter: .5, substance: .5 };
const fixed = (amounts: any) => Object.fromEntries(axes.map(axis => [axis, Math.round(amounts[axis] * 10000)]));
const add = (left: any, right: any) => Object.fromEntries(axes.map(axis => [axis,
  (Math.round(left[axis] * 10000) + Math.round(right[axis] * 10000)) / 10000]));
const deduct = (amounts: any, stake: number) => Object.fromEntries(axes.map(axis => [axis,
  (Math.round(amounts[axis] * 10000) - Math.round(stake * 10000)) / 10000]));
function storage() {
  const rows = new Map<string, string>();
  let writes = 0;
  return { rows, get writes() { return writes; }, getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => { writes++; rows.set(key, value); } };
}

/** A complete legal two-seat deal, played through the shared card engine. */
function round(id = 'entry-1', humanWins = true, npcChart?: any): any {
  const planets = [{ body: 0, sign: 4, up: true }], ladder = engine.buildArcanaLadder(planets);
  const seats = [true, false].map((isHuman, index) => {
    const hand = Array.from({ length: 12 }, (_, i) => ({ card_id: index * 100 + i + 1,
      suit: isHuman === humanWins ? 'wands' : 'cups', rank: i + 1, is_major: false, inverted: false, played: false }));
    const melds = engine.detectMelds(hand, 'wands', ladder), meldsValue = melds.reduce((n: number, meld: any) => n + meld.value, 0);
    return { seatId: index + 1, faction: index, isHuman, handle: isHuman ? 'Seeker' : 'Newton',
      score: meldsValue, counters: 0, meldsValue, melds, handRemaining: 12, hasDeal: true, hand,
      ...(!isHuman && npcChart ? { chart: structuredClone(npcChart) } : {}) };
  });
  return { isPractice: true, practiceId: id, practiceSeed: 123, practiceChart: chart(), tableId: 9000,
    zoneId: 0, roundIndex: 1, state: 'Playing', currentTrick: 1, turnSeat: 1, trumpSuit: 'wands',
    seatCount: 2, ladder, practicePlanets: planets, pauseAfterTrick: true, plays: [], tricks: [], trickPlays: [], seats };
}
function finish(table: any) {
  startPracticeRound(table, engine);
  for (let trick = 1; trick <= 12; trick++) {
    if (table.reviewPending) continuePracticeRound(table, engine);
    const human = table.seats.find((seat: any) => seat.isHuman);
    playPracticeCard(table, practiceLegalCards(table, human, engine)[0].card_id, engine);
  }
  expect(table.state).toBe('Resolved');
  expect(table.tricks).toHaveLength(12);
  expect(table.plays).toHaveLength(24);
  return table;
}

describe('DemoSession chart collection, entry and settlement', () => {
  test('collects exactly 24 ESMS once; changing charts and reloading cannot duplicate the starter grant', () => {
    const saved = storage(), session = new DemoSession({ storage: saved });
    expect(session.collect(chart())).toMatchObject({ balances: fireGrant, economy: {
      collectionAvailable: false, pentacles: 0, lastCollection: { cycle: 'starter', total: 24, basis: 'user-chart' } } });
    const first = session.snapshot();
    expect(session.collect(chart(3))).toEqual(first);
    const restored = new DemoSession({ storage: saved });
    expect(restored.snapshot()).toEqual(first);
    expect(restored.collect(chart(3))).toEqual(first);
    expect(Object.values(fixed(first.balances)).reduce((sum, value) => sum + value, 0)).toBe(240000);
  });

  test('reserves a four-decimal basket once and refunds that exact original basket', () => {
    const saved = storage(), session = new DemoSession({ storage: saved }), table = round();
    session.collect(table.practiceChart);
    session.registerRound(table, { entryUnits: .1234, collect: false });
    expect(session.snapshot().balances).toEqual(deduct(fireGrant, .1234));
    expect(table.practiceEntry).toMatchObject({ status: 'staked', recipe: 'training-four-axis-v1',
      stakeUnits: .1234, stakeFixed: 1234, pot: .2468, potFixed: 2468, opponentStakes: 'simulated' });
    expect(table.initialDeal.practiceEntry).toEqual(table.practiceEntry);
    expect(Object.isFrozen(table.initialDeal.practiceEntry.cost)).toBe(true);
    const reserved = session.snapshot();
    session.registerRound(table, { entryUnits: .25 });
    expect(session.snapshot()).toEqual(reserved);
    expect(session.cancelRound(table)).toBe(true);
    expect(session.snapshot()).toMatchObject({ balances: fireGrant, economy: { pending: [],
      history: [{ id: table.practiceId, status: 'refunded', stakeFixed: 1234 }] } });
    const refunded = session.snapshot();
    expect(session.cancelRound(table)).toBe(false);
    expect(session.snapshot()).toEqual(refunded);
    expect(new DemoSession({ storage: saved }).snapshot()).toEqual(refunded);
  });

  test('invalid precision and insufficient funds cannot reserve an entry or change a collected wallet', () => {
    const session = new DemoSession({ storage: null });
    expect(() => session.registerRound(round('empty'), { entryUnits: .25, collect: false })).toThrow('Not enough');
    session.collect(chart());
    const before = session.snapshot();
    for (const stake of [.5001, 1]) {
      expect(() => session.registerRound(round(`too-large-${stake}`), { entryUnits: stake, collect: false })).toThrow('Not enough');
      expect(session.snapshot()).toEqual(before);
    }
    for (const stake of [0, -.25, .00001, .12345, NaN, Infinity]) {
      expect(() => session.registerRound(round(`invalid-${stake}`), { entryUnits: stake, collect: false })).toThrow();
      expect(session.snapshot()).toEqual(before);
    }
  });

  test('a human win records all tricks, pays the simulated pot and credits the frozen user-chart reward once', () => {
    const saved = storage(), session = new DemoSession({ storage: saved }), table = round();
    session.registerRound(table, { entryUnits: .25 });
    const reserved = session.snapshot().balances;
    finish(table); session.completeRound(table, { credited: { spirit: 9999 }, winnerIsHuman: true });
    const settled = session.snapshot(), receipt = settled.rounds[0], reward = receipt.reward;
    expect(reward).toMatchObject({ status: 'demo', basis: 'user-chart', winnerIsHuman: true,
      ratios: { spirit: 1, essence: 0, matter: 0, substance: 0 } });
    expect(reward.allocated.spirit).toBe(reward.total - 1.5);
    expect(reward.allocated.essence).toBe(.5); expect(reward.allocated.matter).toBe(.5); expect(reward.allocated.substance).toBe(.5);
    expect(settled.balances).toEqual(add(reserved, reward.credited));
    expect(settled.economy).toMatchObject({ pentacles: .5, pending: [], collectionAvailable: true,
      history: [{ status: 'settled', playerWon: true, payout: .5, potFixed: 5000 }] });
    expect(receipt.entry).toMatchObject({ playerWon: true, payout: .5 });
    expect(receipt.recording.tricks).toHaveLength(12); expect(receipt.recording.plays).toHaveLength(24);
    expect(receipt.recording.initialDeal.practiceChart).toEqual(chart());
    session.completeRound(table, { credited: { spirit: 9999 } });
    expect(session.snapshot()).toEqual(settled);
    const restored = new DemoSession({ storage: saved });
    restored.completeRound(table, {});
    expect(restored.snapshot()).toEqual(settled);
  });

  test('an NPC win records its actual chart allocation and consumes the stake without crediting the player', () => {
    const session = new DemoSession({ storage: null }), table = round('npc-win', false, chart(3));
    session.registerRound(table, { entryUnits: .25 });
    const reserved = session.snapshot().balances;
    finish(table); session.completeRound(table);
    const settled = session.snapshot(), receipt = settled.rounds[0];
    expect(settled.balances).toEqual(reserved);
    expect(settled.economy).toMatchObject({ pentacles: 0, pending: [], history: [{ status: 'settled', playerWon: false, payout: 0 }] });
    expect(receipt.reward).toMatchObject({ basis: 'historical-chart', winnerIsHuman: false, winnerHandle: 'Newton',
      ratios: { spirit: 0, essence: 1, matter: 0, substance: 0 } });
    expect(receipt.reward.allocated.essence).toBe(receipt.reward.total - 1.5);
    expect(receipt.reward.allocated.spirit).toBe(.5);
    const before = session.snapshot(); session.completeRound(table); expect(session.snapshot()).toEqual(before);
  });

  test('a completed cycle permits one new chart grant; cancellation and changing charts never unlock extra grants', () => {
    const saved = storage(), session = new DemoSession({ storage: saved }), table = round('completed-cycle', false);
    session.registerRound(table, { entryUnits: .25 });
    finish(table); session.completeRound(table);
    const before = session.snapshot();
    expect(before.economy.collectionAvailable).toBe(true);
    expect(session.collect(chart(3)).balances).toEqual(add(before.balances, waterGrant));
    const collected = session.snapshot();
    expect(collected.economy.lastCollection.cycle).toBe(table.practiceId);
    expect(session.collect(chart())).toEqual(collected);
    const second = session.registerRound(round('cancelled-cycle'), { entryUnits: .25 });
    session.cancelRound(second);
    expect(session.snapshot().balances).toEqual(collected.balances);
    expect(session.snapshot().economy.collectionAvailable).toBe(false);
    const cancelled = session.snapshot(); expect(session.collect(chart())).toEqual(cancelled);
    expect(new DemoSession({ storage: saved }).collect(chart())).toEqual(cancelled);
  });

  test('a reload observes unfinished escrow without writing; explicit recovery refunds it exactly once', () => {
    const saved = storage(), session = new DemoSession({ storage: saved }), table = round('reload-entry');
    session.registerRound(table, { entryUnits: .1234 });
    expect(session.snapshot().balances).toEqual(deduct(fireGrant, .1234));
    const writes = saved.writes, raw = saved.getItem(session.storageKey), restored = new DemoSession({ storage: saved });
    expect(restored.snapshot()).toMatchObject({ balances: deduct(fireGrant, .1234), rounds: [], economy: {
      recoveryAvailable: true, pending: [{ status:'staked', recoverable:true }], history: [] } });
    expect(saved.writes).toBe(writes); expect(saved.getItem(session.storageKey)).toBe(raw);
    expect(restored.recoverPendingEntries()).toMatchObject({ balances: fireGrant, rounds: [], economy: {
      recoveryAvailable: false, pending: [], history: [{ status:'refunded', reason:'Explicitly recovered unfinished demo', stakeFixed:1234 }] } });
    const refunded = restored.snapshot();
    expect(restored.recoverPendingEntries()).toEqual(refunded);
    expect(saved.writes).toBe(writes + 1);
    expect(new DemoSession({ storage: saved }).snapshot()).toEqual(refunded);
    finish(table);
    expect(() => restored.completeRound(table)).toThrow('refunded');
    expect(restored.snapshot()).toEqual(refunded);
  });

  test('a second tab cannot start, settle, or cancel another active page entry', () => {
    const saved = storage(), first = new DemoSession({ storage: saved }), table = round('owned-entry');
    first.registerRound(table, { entryUnits:.25 });
    const second = new DemoSession({ storage:saved }), raw = saved.getItem(first.storageKey), writes = saved.writes;
    for (const options of [{ entryUnits:.25 }, {}])
      expect(() => second.registerRound(round('foreign-page'), options)).toThrow('recover');
    expect(second.cancelRound(table)).toBe(false);
    finish(table);
    expect(() => second.completeRound(table)).toThrow('owned');
    expect(saved.writes).toBe(writes); expect(saved.getItem(first.storageKey)).toBe(raw);
    first.completeRound(table);
    expect(first.snapshot().rounds[0].practiceId).toBe('owned-entry');
  });

  test('an idle stale tab refreshes before starting and preserves the other tab completed recording', () => {
    const saved = storage(), first = new DemoSession({ storage:saved }), table = round('completed-in-a');
    first.registerRound(table, { entryUnits:.25 });
    const second = new DemoSession({ storage:saved });
    finish(table); first.completeRound(table);
    const latest = first.snapshot();
    expect(second.snapshot().rounds).toHaveLength(0); // Intentionally stale until the next mutation.
    const anotherIdle = new DemoSession({ storage:saved });
    first.collect(chart(3)); // The next reservation must refresh again, not trust its prior refresh.
    second.registerRound(round('started-in-b'), { entryUnits:.25 });
    const persisted = JSON.parse(saved.getItem(first.storageKey)!);
    expect(persisted.rounds.map((receipt: any) => receipt.practiceId)).toEqual(['completed-in-a']);
    expect(persisted.completedIds).toContain('completed-in-a');
    expect(persisted.economy.pending.map((entry: any) => entry.id)).toEqual(['started-in-b']);
    expect(persisted.balances).toEqual(deduct(add(latest.balances, waterGrant), .25));
    const before = saved.getItem(first.storageKey);
    expect(anotherIdle.recoverPendingEntries().economy.pending).toEqual([]);
    expect(saved.getItem(first.storageKey)).not.toBe(before);
    // Old completion is still idempotent; its result must not revive or replace B's entry.
    expect(first.cancelRound(table)).toBe(false);
    first.completeRound(table);
    expect(first.snapshot().rounds).toHaveLength(1);
    expect(first.snapshot().balances).toEqual(add(latest.balances, waterGrant));
  });

  test('explicit recovery invalidates stale completion and cancellation without reviving old awards', () => {
    const saved = storage(), first = new DemoSession({ storage:saved }), table = round('abandoned-in-a');
    first.registerRound(table, { entryUnits:.25 });
    const second = new DemoSession({ storage:saved }); second.recoverPendingEntries();
    const replacement = second.registerRound(round('finished-in-b', false, chart(3)), { entryUnits:.25 });
    finish(replacement); second.completeRound(replacement);
    const expected = second.snapshot(), raw = saved.getItem(first.storageKey), writes = saved.writes;
    finish(table);
    expect(() => first.completeRound(table)).toThrow('another tab');
    expect(() => first.refresh()).toThrow('another tab');
    expect(saved.getItem(first.storageKey)).toBe(raw); expect(saved.writes).toBe(writes);
    expect(first.cancelRound(table)).toBe(false);
    expect(first.snapshot()).toEqual(expected);
    expect(() => first.completeRound(table)).toThrow('refunded');
    expect(() => first.registerRound(round('abandoned-in-a'), { entryUnits:.25 })).toThrow('already');
    expect(first.recoverPendingEntries()).toEqual(expected);
    expect(saved.getItem(first.storageKey)).toBe(raw); expect(saved.writes).toBe(writes);
  });

  test('stale recovery reads a completed entry and never refunds its consumed resources', () => {
    const saved = storage(), first = new DemoSession({ storage:saved }), table = round('settled-before-recovery', false);
    first.registerRound(table, { entryUnits:.25 });
    const second = new DemoSession({ storage:saved });
    finish(table); first.completeRound(table);
    const expected = first.snapshot(), raw = saved.getItem(first.storageKey), writes = saved.writes;
    expect(second.recoverPendingEntries()).toEqual(expected);
    expect(second.recoverPendingEntries()).toEqual(expected);
    expect(expected.balances).toEqual(deduct(fireGrant, .25));
    expect(saved.getItem(first.storageKey)).toBe(raw); expect(saved.writes).toBe(writes);
  });

  test('a stale owned cancellation merges a newer ledger instead of overwriting its completed receipts', () => {
    const saved = storage(), first = new DemoSession({ storage:saved }), table = round('cancel-in-a');
    first.registerRound(table, { entryUnits:.25 });
    const raw = JSON.parse(saved.getItem(first.storageKey)!);
    // Model a newer shared write retaining A's reservation; the raw preflight must
    // notice it even if an older client did not increment the revision.
    raw.economy.history.unshift({ id:'newer-unrelated-receipt',status:'settled' });
    saved.setItem(first.storageKey, JSON.stringify(raw));
    expect(first.cancelRound(table)).toBe(true);
    const latest = JSON.parse(saved.getItem(first.storageKey)!);
    expect(latest.economy.history.map((entry: any) => entry.id)).toContain('newer-unrelated-receipt');
    expect(latest.balances).toEqual(fireGrant);
    expect(latest.revision).toBe(raw.revision + 1);
  });

  test('preflight before the actual save rejects an intervening reservation without overwriting it', () => {
    const saved = storage(); let armed = false, reads = 0;
    let second: DemoSession;
    const firstStorage = { getItem(key: string) {
      if (armed && ++reads === 2) { armed=false; second.registerRound(round('intervening-b'), { entryUnits:.25,collect:false }); }
      return saved.getItem(key);
    }, setItem:(key: string, value: string) => saved.setItem(key,value) };
    const first = new DemoSession({ storage:firstStorage }); first.collect(chart());
    second = new DemoSession({ storage:saved });
    armed=true;
    expect(() => first.registerRound(round('interrupted-a'), { entryUnits:.25,collect:false })).toThrow('another tab');
    const persisted = JSON.parse(saved.getItem(first.storageKey)!);
    expect(persisted.economy.pending.map((entry: any) => entry.id)).toEqual(['intervening-b']);
    expect(persisted.balances).toEqual(deduct(fireGrant,.25));
    expect(first.snapshot().balances).toEqual(persisted.balances);
    expect(first.cancelRound({ practiceId:'interrupted-a' })).toBe(false);
    expect(first.snapshot().economy.recoveryAvailable).toBe(true);
  });

  test('recovery between completion preflight and save cannot publish a prize or replace the recovery', () => {
    const saved = storage(); let armed = false, reads = 0;
    let second: DemoSession;
    const firstStorage = { getItem(key: string) {
      if (armed && ++reads === 2) { armed=false; second.recoverPendingEntries(); }
      return saved.getItem(key);
    }, setItem:(key: string,value: string) => saved.setItem(key,value) };
    const first = new DemoSession({ storage:firstStorage }), table = round('racing-completion');
    first.registerRound(table,{entryUnits:.25});
    second = new DemoSession({ storage:saved }); finish(table);
    armed=true;
    expect(() => first.completeRound(table)).toThrow('another tab');
    const recovered = second.snapshot();
    expect(first.snapshot()).toEqual(recovered);
    expect(first.snapshot().balances).toEqual(fireGrant);
    expect(first.snapshot().rounds).toEqual([]);
    expect(first.snapshot().economy.pentacles).toBe(0);
    expect(table.practiceReward).toBeUndefined(); expect(table.practiceSettlement).toBeUndefined();
    const raw = saved.getItem(first.storageKey);
    expect(first.cancelRound(table)).toBe(false);
    expect(saved.getItem(first.storageKey)).toBe(raw);
  });

  test('a competing refund during cancellation cannot refund twice or prevent board cleanup', () => {
    const saved = storage(); let armed = false, reads = 0;
    let second: DemoSession;
    const firstStorage = { getItem(key: string) {
      if (armed && ++reads === 2) { armed=false; second.recoverPendingEntries(); }
      return saved.getItem(key);
    }, setItem:(key: string,value: string) => saved.setItem(key,value) };
    const first = new DemoSession({ storage:firstStorage }), table = round('racing-cancellation');
    first.registerRound(table,{entryUnits:.1234});
    second = new DemoSession({ storage:saved }); armed=true;
    expect(first.cancelRound(table)).toBe(false);
    expect(first.snapshot()).toEqual(second.snapshot());
    expect(first.snapshot().balances).toEqual(fireGrant);
    expect(first.snapshot().economy.history).toHaveLength(1);
    expect(table.demoSession).toEqual(second.snapshot());
    const raw = saved.getItem(first.storageKey);
    expect(first.cancelRound(table)).toBe(false);
    expect(first.recoverPendingEntries()).toEqual(second.snapshot());
    expect(saved.getItem(first.storageKey)).toBe(raw);
  });

  test('simultaneous explicit recoveries detect the newer refund and preserve its single credit', () => {
    const saved = storage(), first = new DemoSession({ storage:saved });
    first.registerRound(round('racing-recovery'),{entryUnits:.1234});
    let armed = false, reads = 0;
    const third = new DemoSession({ storage:saved });
    const secondStorage = { getItem(key: string) {
      if (armed && ++reads === 2) { armed=false; third.recoverPendingEntries(); }
      return saved.getItem(key);
    }, setItem:(key: string,value: string) => saved.setItem(key,value) };
    const second = new DemoSession({ storage:secondStorage }); armed=true;
    expect(() => second.recoverPendingEntries()).toThrow('another tab');
    expect(second.snapshot()).toEqual(third.snapshot());
    expect(second.snapshot().balances).toEqual(fireGrant);
    expect(second.snapshot().economy.history).toHaveLength(1);
    const raw = saved.getItem(first.storageKey);
    expect(second.recoverPendingEntries()).toEqual(third.snapshot());
    expect(saved.getItem(first.storageKey)).toBe(raw);
  });

  test('legacy pending entries without page ownership remain recoverable and never refund implicitly', () => {
    const saved = storage(), session = new DemoSession({ storage:saved }), table = round('legacy-entry');
    session.registerRound(table, { entryUnits:.1234 });
    const prior = JSON.parse(saved.getItem(session.storageKey)!);
    delete prior.revision; delete prior.economy.pending[0].ownerSessionId;
    saved.setItem(session.storageKey,JSON.stringify(prior));
    const writes = saved.writes, restored = new DemoSession({ storage:saved });
    expect(saved.writes).toBe(writes);
    expect(restored.snapshot().balances).toEqual(deduct(fireGrant,.1234));
    expect(restored.snapshot().economy.recoveryAvailable).toBe(true);
    expect(restored.recoverPendingEntries().balances).toEqual(fireGrant);
    expect(new DemoSession({ storage:saved }).recoverPendingEntries().balances).toEqual(fireGrant);
  });

  test('disabled or unavailable storage keeps paid practice local without disrupting active play', () => {
    const saved = storage(); let available = true;
    const guarded = { isAvailable:() => available,
      getItem:(key: string) => available ? saved.getItem(key) : null,
      setItem:(key: string,value: string) => { if (available) saved.setItem(key,value); } };
    const session = new DemoSession({ storage:guarded }), table = round('memory-only-completion');
    session.registerRound(table,{entryUnits:.25});
    const writes = saved.writes; available=false;
    finish(table); session.completeRound(table);
    expect(session.snapshot().rounds).toHaveLength(1);
    expect(session.snapshot().economy.pentacles).toBe(.5);
    expect(saved.writes).toBe(writes);
    expect(session.cancelRound(table)).toBe(false);
    expect(session.recoverPendingEntries().economy.pending).toEqual([]);
  });

  test('explicitly cancelled entries cannot settle, receive rewards, or reuse the same entry ID', () => {
    const session = new DemoSession({ storage: null }), table = round('cancel-entry');
    session.registerRound(table, { entryUnits: .25 });
    session.cancelRound(table);
    const refunded = session.snapshot();
    expect(() => session.registerRound(table, { entryUnits: .25 })).toThrow('already');
    finish(table);
    expect(() => session.completeRound(table)).toThrow('refunded');
    expect(session.snapshot()).toEqual(refunded);
    expect(table.practiceReward).toBeUndefined();
  });

  test('retry reserves a new entry with the original frozen chart, sky and hand', () => {
    let sequence = 0;
    const session = new DemoSession({ storage: null, createId: () => `retry-entry-${++sequence}` }), table = round('original');
    session.registerRound(table, { entryUnits: .1234 });
    finish(table); session.completeRound(table);
    const receipt = session.snapshot().rounds[0], original = structuredClone(receipt.recording.initialDeal);
    // The next collected chart may change, but it must not replace retry provenance.
    session.collect(chart(3));
    const before = session.snapshot(), retry = session.retryRound(receipt);
    expect(retry.practiceId).not.toBe(table.practiceId);
    expect(retry.practiceChart).toEqual(original.practiceChart);
    expect(retry.practicePlanets).toEqual(original.practicePlanets); expect(retry.seats).toEqual(original.seats);
    expect(retry.plays).toEqual([]); expect(retry.tricks).toEqual([]);
    expect(retry.practiceEntry).toMatchObject({ id: retry.practiceId, status: 'staked', stakeFixed: 1234, potFixed: 2468 });
    expect(session.snapshot().balances).toEqual(deduct(before.balances, .1234));
    expect(retry.initialDeal.practiceEntry).toEqual(retry.practiceEntry);
    finish(retry); session.completeRound(retry);
    expect(session.snapshot().rounds).toHaveLength(2);
    expect(session.snapshot().rounds[0].reward.basis).toBe('user-chart');
    expect(session.snapshot().economy.pentacles).toBe(.4936);
  });

  test('changing either the frozen user chart or an actual historical winner chart rejects settlement', () => {
    for (const humanWins of [true, false]) {
      const session = new DemoSession({ storage: null }), table = round(`changed-chart-${humanWins}`, humanWins, chart(3));
      session.registerRound(table, { entryUnits: .25 }); finish(table);
      if (humanWins) table.practiceChart = chart(1);
      else table.seats[1].chart = chart(1);
      const before = session.snapshot();
      expect(() => session.completeRound(table)).toThrow();
      expect(session.snapshot()).toEqual(before);
    }
  });
});
