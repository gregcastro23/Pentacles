import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';
import { HISTORICAL_AGENTS } from '../src/alchm-chart/historical-agents.js';

let env: ReturnType<typeof setupVesselDomGlobals>, view: MeleeTableInstance | undefined;
let originalTimeout: typeof setTimeout, originalClear: typeof clearTimeout;
let timerId: number;
const timers = new Map<number, { callback: () => void, delay: number }>();

beforeEach(() => {
  env = setupVesselDomGlobals(); timerId = -1; timers.clear();
  originalTimeout = globalThis.setTimeout; originalClear = globalThis.clearTimeout;
  (globalThis as any).setTimeout = (callback: () => void, delay: number, ...args: any[]) => {
    if (delay !== 30 && delay !== 760) return originalTimeout(callback, delay, ...args);
    const id = timerId--; timers.set(id, { callback, delay }); return id;
  };
  (globalThis as any).clearTimeout = (id: any) => {
    if (timers.delete(id)) return;
    originalClear(id);
  };
});
afterEach(() => {
  view?.destroy(); view = undefined;
  globalThis.setTimeout = originalTimeout; globalThis.clearTimeout = originalClear;
  timers.clear(); env.cleanup();
});

function round() {
  const agent = HISTORICAL_AGENTS.find(agent => agent.handle.includes('Newton'))!;
  const seats = [
    { seatId: 1, handle: 'You', faction: 0, isHuman: true, occupant: 'player', score: 0, counters: 0, meldsValue: 0,
      handRemaining: 12, hasDeal: true, hand: [{ card_id: 3, suit: 'wands', rank: 14, is_major: false }] },
    { seatId: 2, handle: agent.handle, key: agent.key, faction: 1, isHuman: false, occupant: 'agent',
      score: 0, counters: 0, meldsValue: 0, handRemaining: 11, hasDeal: true, hand: [] },
  ];
  const play = { playId: 1, seatId: 2, trickNumber: 1, cardId: 9, suit: 'wands', rank: 9, isMajor: false, inverted: false };
  return { tableId: 9000, practiceId: 'arena-first', zoneId: 0, roundIndex: 1, isPractice: true,
    state: 'Playing', trumpSuit: 'wands', currentTrick: 1, turnSeat: 1, seats, plays: [play], trickPlays: [play], tricks: [], ladder: {} } as any;
}
function mount(table: any) {
  const host = env.document.createElement('div'); env.document.body.append(host);
  view = new MeleeTableInstance({ el: host, table, seats: table.seats, myIdentity: 'player' });
  let starts = 0, stops = 0;
  view._initShader = () => { starts++; view!._glCleanup = () => { stops++; }; };
  view.mount();
  return { host, lifecycle: () => ({ starts, stops }) };
}

describe('Stable melee arena observations', () => {
  test('empty snapshots show a loading status without inventing seats, agents, or scores', () => {
    const table = round(); table.seats = []; table.plays = []; table.trickPlays = [];
    const { host } = mount(table);
    expect(host.querySelector('.mt-arena-waiting').textContent).toContain('Waiting for participants');
    expect(host.querySelectorAll('.mt-seat-station')).toHaveLength(0);
    expect(host.querySelectorAll('.mt-score-pts')).toHaveLength(0);
    expect(host.querySelectorAll('.mt-seat-portrait')).toHaveLength(0);
    const seats = round().seats; view!.setData({ seats });
    expect(host.querySelector('.mt-arena-waiting')).toBeNull();
    expect(host.querySelectorAll('.mt-seat-station')).toHaveLength(2);
  });

  test('public pot captions and accessible labels identify each actual player, with unknown-seat fallback', () => {
    const table = round(), { host } = mount(table);
    let card = host.querySelector('.mt-pot-card');
    expect(card.querySelector('.mt-pot-actor').textContent).toBe(table.seats[1].handle);
    expect(card.getAttribute('aria-label')).toBe(`${table.seats[1].handle}: 9 of Wands`);
    table.seats[1].handle = 'New observed handle'; view!._renderArena();
    card = host.querySelector('.mt-pot-card');
    expect(card.querySelector('.mt-pot-actor').textContent).toBe('New observed handle');
    expect(card.getAttribute('aria-label')).toContain('New observed handle');
    table.trickPlays[0].seatId = 77; table.trickPlays[0].inverted = true; view!._renderArena();
    card = host.querySelector('.mt-pot-card');
    expect(card.querySelector('.mt-pot-actor').textContent).toBe('Seat 77');
    expect(card.getAttribute('aria-label')).toBe('Seat 77: 9 of Wands · inverted');
    expect(host.querySelectorAll('.mt-pot-card')).toHaveLength(1);
  });

  test('the provisional public leader updates with trump, inversion, and the frozen Major ladder', () => {
    const table = round(), { host } = mount(table);
    expect(host.querySelector('.mt-current-leader').textContent).toBe(`Leading: ${table.seats[1].handle} · 9 of Wands`);
    expect(host.querySelector('.mt-current-leader').getAttribute('title')).toContain('winner confirmed after all seats play');
    table.trickPlays.push({ playId: 2, seatId: 1, trickNumber: 1, cardId: 3, suit: 'cups', rank: 14, isMajor: false, inverted: true });
    table.trumpSuit = 'cups'; view!._renderArena();
    expect(host.querySelector('.mt-current-leader').textContent).toBe('Leading: You · King of Cups (inverted)');
    table.trickPlays[0].isMajor = true; table.trickPlays[0].rank = 1;
    table.trickPlays[1].isMajor = true; table.trickPlays[1].rank = 2;
    table.ladder = { 1: 100, 2: 50 }; view!._renderArena();
    expect(host.querySelector('.mt-current-leader').textContent).toContain(table.seats[1].handle);
    table.ladder = { 1: 50, 2: 100 }; view!._renderArena();
    expect(host.querySelector('.mt-current-leader').textContent).toContain('Leading: You');
    view!._sweep = { plays: table.trickPlays, winnerSeat: 1, counters: 20 }; view!._renderArena();
    expect(host.querySelector('.mt-current-leader')).toBeNull();
    view!._sweep=null;table.tricks=[{trickNumber:1,winnerSeat:1,counters:20}];view!._renderArena();
    expect(host.querySelector('.mt-current-leader').textContent).toBe('You won trick 1 · 20 captured Pentacles');
    expect(host.querySelector('.mt-current-leader').getAttribute('title')).toBe('Confirmed trick result');
  });

  test('an all-Fool public pot never claims a provisional winner and empty pots have no leader caption', () => {
    const table = round(); table.trickPlays[0].isMajor = true; table.trickPlays[0].rank = 0;
    const { host } = mount(table);
    expect(host.querySelector('.mt-current-leader').textContent).toBe('No winning card yet · the Fool cannot win');
    table.trickPlays = []; view!._renderArena();
    expect(host.querySelector('.mt-current-leader')).toBeNull();
  });

  test('duplicate paints and unrelated feed/wallet updates preserve entering cards and their images', () => {
    const table = round(), { host } = mount(table);
    const ring = host.querySelector('.mt-ring'), card = host.querySelector('.mt-pot-card');
    const image = card.querySelector('img'), portrait = host.querySelector('.mt-seat-portrait');
    const canvas = host.querySelector('canvas');
    expect(card.classList.contains('is-thrown')).toBe(true);
    view!.paint();
    view!.setData({ queueCount: 8, isQueued: true });
    table.demoSession = { balances: { essence: 8, spirit: 9, matter: 10, substance: 11 }, rounds: [] };
    view!.paint();
    expect(host.querySelector('.mt-ring')).toBe(ring);
    expect(host.querySelector('.mt-pot-card')).toBe(card);
    expect(card.classList.contains('is-thrown')).toBe(true);
    expect(card.querySelector('img')).toBe(image);
    expect(host.querySelector('.mt-seat-portrait')).toBe(portrait);
    expect(host.querySelector('canvas')).toBe(canvas);
    const equivalent = structuredClone(table);
    view!.setData({ table: equivalent, seats: equivalent.seats, plays: equivalent.plays });
    expect(host.querySelector('.mt-ring')).toBe(ring);
    // Arena projection never serializes a growing full session/recording.
    equivalent.demoSession.toJSON = () => { throw new Error('Do not inspect session history in the arena'); };
    view!._renderArena();
    expect(host.querySelector('.mt-pot-card')).toBe(card);
  });

  test('seat identity, faction, counts, scores, turn and status update the rendered arena', () => {
    const table = round(), { host } = mount(table), canvas = host.querySelector('canvas');
    const change = (update: () => void) => {
      const before = host.querySelector('.mt-ring'); update(); view!._renderArena();
      expect(host.querySelector('.mt-ring')).not.toBe(before);
      expect(host.querySelector('canvas')).toBe(canvas);
    };
    change(() => { table.seats[0].handle = 'Lyra'; });
    expect(host.textContent).toContain('Lyra');
    change(() => { table.seats[0].faction = 3; });
    expect(host.querySelectorAll('.mt-seat-faction')[0].textContent).toContain('Venus');
    change(() => { table.seats[0].handRemaining = 7; });
    expect(host.querySelectorAll('.mt-score-cards')[0].textContent).toContain('7');
    change(() => { table.seats[0].hasDeal = false; });
    expect(host.querySelectorAll('.mt-score-cards')).toHaveLength(1);
    change(() => { table.seats[0].score = 40; table.seats[0].counters = 30; table.seats[0].meldsValue = 10; });
    expect(host.textContent).toContain('40 Pentacles'); expect(host.textContent).toContain('30 captured');
    change(() => { table.turnSeat = 2; });
    expect(host.querySelector('.mt-seat-station.is-turn').textContent).toContain(table.seats[1].handle);
    change(() => { view!.myIdentity = 'someone-else'; });
    expect(host.querySelector('.mt-seat-station.is-me')).toBeNull();
    change(() => { table.seats[0].playerAvatar = { garmentColor: '#123456' }; });
    change(() => { table.seats[0].archetype = 'New archetype'; table.seats[0].tactic = 'Updated public tactic'; });
    expect(host.querySelectorAll('.mt-seat-station')[0].getAttribute('title')).toContain('Updated public tactic');
    const different = HISTORICAL_AGENTS.find(agent => agent.key !== table.seats[1].key)!;
    change(() => { table.seats[1].key = different.key; });
    expect(host.querySelector('.mt-seat-portrait').getAttribute('src')).toContain(different.key);
    change(() => { table.state = 'Resolved'; });
    change(() => { table.currentTrick = 2; });
    expect(host.querySelector('.mt-core-trick').textContent).toBe('TRICK 2 / 12');
  });

  test('pot and sweep changes refresh actual cards, inversion, trump, winner and captured values', () => {
    const table = round(), { host } = mount(table);
    table.trickPlays.push({ playId: 2, seatId: 1, trickNumber: 1, cardId: 3, suit: 'cups', rank: 14, isMajor: false });
    view!._renderArena();
    expect(host.querySelectorAll('.mt-pot-card')).toHaveLength(2);
    table.trickPlays[1].inverted = true; table.trumpSuit = 'cups'; view!._renderArena();
    const inverted = host.querySelector('.mt-played-card.is-inverted');
    expect(inverted.classList.contains('is-trump')).toBe(true);
    expect(inverted.getAttribute('aria-label')).toContain('inverted');
    const plays = table.trickPlays.slice();
    view!._sweep = { plays, winnerSeat: 2, counters: 15 }; view!._renderArena();
    expect(host.querySelector('.mt-pot').classList.contains('is-sweeping')).toBe(true);
    expect(host.querySelector('.mt-sweep-tally').textContent).toBe('+15 Pentacles');
    const swept = host.querySelector('.mt-ring');
    view!._sweep = { plays: structuredClone(plays), winnerSeat: 2, counters: 15 }; view!._renderArena();
    expect(host.querySelector('.mt-ring')).toBe(swept);
    view!._sweep.winnerSeat = 1; view!._sweep.counters = 25; view!._renderArena();
    expect(host.querySelector('.mt-sweep-tally').textContent).toBe('+25 Pentacles');
    expect(host.querySelector('.mt-pot-card.is-taker').querySelector('.mt-played-card').getAttribute('aria-label')).toContain('King of Cups');
    view!._sweep = null; table.trickPlays = [table.trickPlays[1]]; view!._renderArena();
    expect(host.querySelector('.mt-pot').classList.contains('is-sweeping')).toBe(false);
    expect(host.querySelectorAll('.mt-pot-card')).toHaveLength(1);
  });

  test('a new practice ID resets colliding play IDs and cancels an outgoing round sweep', () => {
    const table = round(), { host } = mount(table);
    view!._sweep = { plays: table.trickPlays, winnerSeat: 2, counters: 10 };
    view!._sweepTimer = setTimeout(() => {}, 760); view!._renderArena();
    const replacement = { ...structuredClone(table), practiceId: 'arena-retry', currentTrick: 1 };
    view!.setData({ table: replacement, seats: replacement.seats, plays: replacement.plays });
    expect(view!._sweep).toBeNull(); expect(view!._sweepTimer).toBeNull();
    expect([...timers.values()].filter(timer => timer.delay === 760)).toHaveLength(0);
    expect(host.querySelector('.mt-pot-card').classList.contains('is-thrown')).toBe(true);
    const previous = host.querySelector('.mt-ring');
    const another = { ...structuredClone(replacement), tableId: 9001 };
    view!.setData({ table: another, seats: another.seats, plays: another.plays });
    expect(host.querySelector('.mt-ring')).not.toBe(previous);
    expect(host.querySelector('.mt-pot-card').classList.contains('is-thrown')).toBe(true);
  });

  test('one pending shader setup survives paints and uses one canvas/context through updates until destroy', () => {
    const table = round(), { host, lifecycle } = mount(table), canvas = host.querySelector('canvas');
    const [setupId, setup] = [...timers].find(([, timer]) => timer.delay === 30)!;
    view!.paint(); table.turnSeat = 2; view!._renderArena();
    expect([...timers].filter(([, timer]) => timer.delay === 30).map(([id]) => id)).toEqual([setupId]);
    timers.delete(setupId); setup.callback();
    expect(lifecycle()).toEqual({ starts: 1, stops: 0 });
    table.seats[0].score = 99; view!._renderArena();
    expect(host.querySelector('canvas')).toBe(canvas);
    expect([...timers.values()].filter(timer => timer.delay === 30)).toHaveLength(0);
    view!.destroy(); expect(lifecycle()).toEqual({ starts: 1, stops: 1 });
    expect(canvas.isConnected).toBe(false);
  });

  test('destroying before shader setup cancels it without opening a context', () => {
    const { lifecycle } = mount(round());
    expect([...timers.values()].filter(timer => timer.delay === 30)).toHaveLength(1);
    view!.destroy();
    expect(timers.size).toBe(0); expect(lifecycle()).toEqual({ starts: 0, stops: 0 });
  });
});
