import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';

let env: ReturnType<typeof setupVesselDomGlobals>;
let view: MeleeTableInstance | undefined;
const realSetTimeout = globalThis.setTimeout;
beforeEach(() => { env = setupVesselDomGlobals(); });
afterEach(() => { view?.destroy(); view = undefined; globalThis.setTimeout = realSetTimeout; env.cleanup(); });
const flush = async () => { for (let n = 0; n < 8; n++) await Promise.resolve(); };

function liveRound() {
  const plays = [
    { playId: 1, seatId: 1, trickNumber: 1, cardId: 10, suit: 'cups', rank: 14, isMajor: false },
    { playId: 2, seatId: 2, trickNumber: 1, cardId: 11, suit: 'wands', rank: 1, isMajor: false },
    { playId: 3, seatId: 2, trickNumber: 2, cardId: 12, suit: 'cups', rank: 10, isMajor: false },
  ];
  return { tableId: 42, zoneId: 0, roundIndex: 7, state: 'Seated', isPractice: false,
    trumpSuit: 'wands', currentTrick: 2, seats: [
      { seatId: 1, handle: 'Socrates', faction: 0, isHuman: false, score: 0, counters: 0, meldsValue: 0 },
      { seatId: 2, handle: 'Newton', faction: 1, isHuman: false, score: 20, counters: 20, meldsValue: 0 },
    ], plays, trickPlays: [plays[2]], tricks: [{ trickNumber: 1, winnerSeat: 2, counters: 20 }], ladder: {},
  } as any;
}

function mount(table: any, options: any = {}) {
  const host = env.document.createElement('div'); env.document.body.append(host);
  view = new MeleeTableInstance({ el: host, table, seats: table.seats, plays: table.plays, ...options });
  view._renderArena = () => {}; // Browser QA covers the WebGL stage; these tests use public DOM actions.
  view.mount(); return host;
}

function captureResultRetries() {
  const callbacks: Array<() => void> = [];
  globalThis.setTimeout = ((callback: () => void, delay: number, ...args: any[]) => {
    if ([750, 2000, 5000].includes(delay)) { callbacks.push(callback); return 987654 + callbacks.length; }
    return realSetTimeout(callback, delay, ...args);
  }) as any;
  return callbacks;
}

describe('Live melee public observations', () => {
  test('spectators inspect every observed card and keep an opened trick and keyboard focus across updates', () => {
    const table = liveRound(), before = JSON.stringify(table);
    mount(table);
    const log = view!.dom.liveLog;
    expect(view!.dom.playerArea.textContent).toContain('Spectating');
    expect(log.textContent).toContain('Round 7 · 1 of 12 tricks confirmed');
    expect(log.textContent).toContain('Newton: Ace of Wands · confirmed winning card');
    expect(log.textContent).toContain('Trick 2 · 1 public card · awaiting confirmed winner');
    expect(JSON.stringify(table)).toBe(before);
    const summary = log.querySelector('[data-live-focus="trick-1"]');
    summary.parentNode.open = true; summary.parentNode.dispatchEvent({ type: 'toggle' }); summary.focus();
    table.plays.push({ playId: 4, seatId: 1, trickNumber: 2, cardId: 13, suit: 'cups', rank: 1, isMajor: false });
    table.tricks.push({ trickNumber: 2, winnerSeat: 1, counters: 20 });
    view!.setData({ table });
    const updated = log.querySelector('[data-live-focus="trick-1"]');
    expect(updated.parentNode.getAttribute('open') !== null).toBe(true);
    expect(env.document.activeElement).toBe(updated);
    expect(log.querySelector('progress').value).toBe('2');
    expect(log.textContent).toContain('Socrates: Ace of Cups · confirmed winning card');
  });

  test('a partial public snapshot does not advance past a missing confirmed trick', () => {
    const table = liveRound(); table.tricks = [{ trickNumber: 2, winnerSeat: 1, counters: 20 }];
    mount(table);
    expect(view!.dom.liveLog.querySelector('progress').value).toBe('0');
    expect(view!.dom.liveLog.textContent).toContain('Trick 2 · Socrates won');
    expect(view!.dom.liveLog.textContent).toContain('public card log may still be syncing');
  });

  test('a selected settled round stays fixed until the player explicitly follows the next round', () => {
    const table = liveRound(); table.state = 'Resolved';
    let followed: any;
    mount(table, { hooks: { onFollowNextRound: (selected: any) => { followed = selected; } } });
    view!.setData({ nextRound: { tableId: 43, roundIndex: 8, isSeated: false } });
    expect(view!.table).toBe(table); expect(followed).toBeUndefined();
    const action = view!.dom.settlement.querySelectorAll('button').find((button: any) => button.textContent === 'Follow next round · Round 8');
    expect(action).toBeDefined(); action.click();
    expect(followed).toBe(table);
    expect(view!.table.roundIndex).toBe(7);
    expect(view!.dom.settlement.textContent).toContain('Review this selected round');
  });

  test('repeated settled updates preserve the opened public log, focused trick and follow action', () => {
    const table = liveRound(); table.state = 'Resolved';
    mount(table, { hooks: { onFollowNextRound: () => {} } });
    const host = view!.dom.settlement;
    host.querySelector('[data-settlement-key="public-log"]').open = true;
    const first = host.querySelector('[data-live-focus="trick-1"]');
    first.parentNode.open = true; first.parentNode.dispatchEvent({ type: 'toggle' }); first.focus();
    host.scrollTop = 120;
    for (let update = 0; update < 3; update++) {
      view!.setData({ table, nextRound: { tableId: 43, roundIndex: 8 } });
      expect(host.querySelector('[data-settlement-key="public-log"]').open).toBe(true);
      expect(env.document.activeElement).toBe(host.querySelector('[data-live-focus="trick-1"]'));
      expect(host.scrollTop).toBe(120);
    }
    host.querySelector('[data-settlement-focus="follow-round"]').focus();
    view!.setData({ table, nextRound: { tableId: 44, roundIndex: 9 } });
    expect(env.document.activeElement).toBe(host.querySelector('[data-settlement-focus="follow-round"]'));
    expect(env.document.activeElement.textContent).toContain('Round 9');
  });

  test('demo settlement review/history keep their disclosure state and selected recording focus', () => {
    const table = liveRound(); table.isPractice = true; table.practiceReadOnly = true; table.state = 'Resolved';
    table.demoSession = { balances: {}, rounds: [{ practiceId: 'saved-round', zoneId: 0, roundIndex: 7,
      winnerHandle: 'Newton', winningScore: 20, recording: table }] };
    mount(table, { hooks: { onReviewPractice: () => {} } });
    const host = view!.dom.settlement;
    host.querySelector('[data-settlement-key="demo-review"]').open = true;
    host.querySelector('[data-settlement-key="demo-history"]').open = true;
    host.querySelector('[data-settlement-focus="history-saved-round"]').focus();
    view!.setData({ table });
    expect(host.querySelector('[data-settlement-key="demo-review"]').open).toBe(true);
    expect(host.querySelector('[data-settlement-key="demo-history"]').open).toBe(true);
    expect(env.document.activeElement).toBe(host.querySelector('[data-settlement-focus="history-saved-round"]'));
    host.querySelector('[data-settlement-key="demo-history"]').open = false;
    view!.setData({ table });
    expect(host.querySelector('[data-settlement-key="demo-history"]').open).toBe(false);
  });

  test('a result arriving after the resolved notification is retried by exact table and rendered', async () => {
    const retries = captureResultRetries(), table = liveRound(); table.state = 'Resolved';
    const requested: number[] = [];
    mount(table, { fetchResult: async (id: number) => {
      requested.push(id);
      return requested.length === 1 ? null : { table_id: id, winner_seat_id: 2, winner_faction: 1, winner_handle: 'Newton', winner_esms: 0, tricks_played: 12, seats: [] };
    } });
    await flush();
    expect(view!._result.status).toBe('missing'); expect(retries).toHaveLength(1);
    retries[0](); await flush();
    expect(requested).toEqual([42, 42]); expect(view!._result.status).toBe('ready');
    expect(view!.dom.settlement.textContent).toContain('Game server record');
    view!.destroy(); retries[0](); await flush();
    expect(requested).toEqual([42, 42]);
  });

  test('automatic retries are bounded and an explicit Retry result starts a fresh read', async () => {
    const retries = captureResultRetries(), table = liveRound(); table.state = 'Resolved';
    let reads = 0;
    mount(table, { fetchResult: async () => { reads++; return null; } }); await flush();
    for (let i = 0; i < 3; i++) { retries[i](); await flush(); }
    expect(reads).toBe(4); expect(retries).toHaveLength(3);
    const retry = view!.dom.settlement.querySelectorAll('button').find((button: any) => button.textContent === 'Retry result');
    retry.click(); await flush();
    expect(reads).toBe(5); expect(retries).toHaveLength(4);
  });
});
