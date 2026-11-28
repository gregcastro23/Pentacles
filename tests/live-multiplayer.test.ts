import { beforeEach, expect, test } from 'bun:test';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';
import { FactionWarInstance } from '../src/alchm-chart/faction-war.js';
import { roundClock } from '../src/alchm-chart/war-model.js';
import { createVesselDocument } from './helpers/vessel-dom';
import '../public/arcanaTrickEngine.js';

let document: any;
beforeEach(() => {
  document = createVesselDocument();
  (globalThis as any).document = document;
});
const card = { card_id: 7, suit: 'wands', rank: 2, is_major: false, played: false };
function view(hook: (...args: any[]) => any = () => {}) {
  const seat = { seatId: 1, occupant: 'human', isHuman: true, hand: [card], hasDeal: true };
  const mt: any = new MeleeTableInstance({ myIdentity: 'human', myHand: [{ ...card, card_id: 99 }], seats: [seat],
    table: { tableId: 3, state: 'Seated', turnSeat: 1, currentTrick: 1, trumpSuit: 'wands', tricks: [], trickPlays: [] },
    hooks: { onPlayCard: hook }, liveReady: true });
  mt.dom.playerArea = document.createElement('div');
  mt.paint = () => mt._renderPlayerArea();
  return mt;
}
test('live hand never falls back to the collection while dealing or disconnected', () => {
  const mt = view();
  mt.seats[0].hand = [];
  mt.seats[0].hasDeal = false;
  expect(mt._myCards()).toEqual([]);
  mt.seats[0].hand = [card];
  mt.setData({ liveReady: false });
  expect(mt._myCards()).toEqual([]);
  expect(mt.dom.playerArea.textContent).toContain('Reconnecting');
});
test('rapid clicks submit one exact card/trick and rejected calls stay retryable', async () => {
  let reject: (error: Error) => void = () => {};
  const calls: any[] = [];
  const mt = view((...args) => { calls.push(args); return new Promise((_, fail) => { reject = fail; }); });
  const first = mt._playCard(7);
  await mt._playCard(7);
  expect(calls).toEqual([[3, 7, 1]]);
  expect(mt.dom.playerArea.textContent).toContain('Submitting');
  reject(new Error('Server rejected this card'));
  await first;
  expect(mt.dom.playerArea.textContent).toContain('Server rejected this card');
  expect(mt._pendingPlay).toBeNull();
});
test('successful submission stays locked until its authoritative hand update', async () => {
  let calls = 0;
  const mt = view(() => { calls++; return Promise.resolve(); });
  await mt._playCard(7);
  await mt._playCard(7);
  expect(calls).toBe(1);
  mt.setData({ seats: [{ ...mt.seats[0], hand: [{ ...card, played: true }] }] });
  expect(mt._pendingPlay).toBeNull();
  expect(mt._myCards()).toEqual([]);
});
test('offline and stale hand actions never call a reducer', async () => {
  let calls = 0;
  const mt = view(() => { calls++; });
  mt.setData({ liveReady: false });
  await mt._playCard(7);
  mt.setData({ liveReady: true });
  await mt._playCard(99);
  expect(calls).toBe(0);
});
test('settlement clears the private hand without claiming another deal is starting', () => {
  const mt = view();
  mt.setData({ table: { ...mt.table, state: 'Resolved' }, seats: [{ ...mt.seats[0], hand: [], hasDeal: false }] });
  expect(mt.dom.playerArea.textContent).toContain('Round complete — no cards remain.');
  expect(mt.dom.playerArea.textContent).not.toContain('Dealing');
});
test('queue hooks surface rejection and do not stack duplicate submissions', async () => {
  let reject: (error: Error) => void = () => {}, calls = 0;
  const war: any = new FactionWarInstance({ spacetime: { isLive: true }, hooks: { onJoinQueue: () => {
    calls++; return new Promise((_, fail) => { reject = fail; });
  } } });
  war.paint = () => {};
  const pending = war._joinQueue(0);
  await war._joinQueue(0);
  expect(calls).toBe(1);
  reject(new Error('register a Seeker first'));
  await pending;
  expect(war._queueError).toContain('register a Seeker first');
  expect(war._queuePending).toBe(false);
});
test('the live clock follows the current human turn, without invented round phases', () => {
  const t: any = { openedAt: 1000, state: 'Seated', turnSeat: 1, seats: [{ seatId: 1, isHuman: true }],
    tricks: [{ resolvedAt: 61000 }], trickPlays: [] };
  expect(roundClock(t, 62000).secondsRemaining).toBe(44);
  expect(roundClock(t, 62000).label).toContain('TURN');
  t.trickPlays = [{ playedAt: 70000 }];
  expect(roundClock(t, 71000).secondsRemaining).toBe(44);
  expect(roundClock(t, 116000).label).toContain('Awaiting server');
  t.seats[0].isHuman = false;
  expect(roundClock(t, 71000).secondsRemaining).toBeNull();
});

test('autoplay is offered only for practice', () => {
  const mt = view();
  mt.dom.header = document.createElement('div');
  mt._renderHeader();
  expect(mt.dom.header.textContent).not.toContain('Autoplay demo');
  mt.table.isPractice = true;
  mt._renderHeader();
  expect(mt.dom.header.textContent).toContain('Autoplay demo');
});
