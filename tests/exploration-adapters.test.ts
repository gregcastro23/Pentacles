import { afterEach, beforeEach, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import '../public/meld-map.js';
import AlchmChart from '../src/alchm-chart/index.js';
import { readPracticeHand } from '../src/alchm-chart/practice-hand.js';
import { FactionWarInstance } from '../src/alchm-chart/faction-war.js';
import { getDemoSession } from '../src/alchm-chart/demo-session.js';
import { advancePracticeAgent } from '../src/alchm-chart/practice-round.js';
import { createPlayerSetup, practiceCardsForSetup } from '../src/onboarding/player-setup.js';
import { setupVesselDomGlobals } from './helpers/vessel-dom';

const melds = (globalThis as any).MeldMapUI;
let env: any, chart: any, war: any;
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
beforeEach(() => { env = setupVesselDomGlobals(); env.document.createElementNS = (_ns: string, tag: string) => env.document.createElement(tag); });
afterEach(() => { melds.close(); melds.setPracticeSource(null); chart?.destroy(); chart = null; war?.destroy(); war = null; env.cleanup(); });
function mountChart(readAllPools: any = async () => []) {
  const host = env.document.createElement('div'); env.document.body.append(host);
  chart = AlchmChart.create({ el: host, pools: [{ id: 0, name: 'Aries', pair: [0, 1] }, { id: 2, name: 'Gemini', pair: [2, 3] }], providers: { amm: { readAllPools, sourceLabel: 'Simulated pool reserves' } } });
  chart._mountDome = () => {}; // This DOM harness has no WebGL; browser QA uses the real dome.
  chart.mount(); return host;
}
function mountMelds() {
  const modal = env.document.createElement('div'); modal.id = 'meld-map-modal';
  const close = env.document.createElement('button'); close.textContent = 'Close'; modal.append(close);
  const content = env.document.createElement('div'); content.id = 'meld-map-content'; modal.append(content);
  env.document.body.append(modal); return content;
}
function makeRound() {
  const profile = createPlayerSetup({ now: Date.UTC(2026, 10, 28), handle: 'Adapter Seeker' });
  const host = env.document.createElement('div'); env.document.body.append(host);
  war = new FactionWarInstance({ el: host, myFaction: 0, practicePacing: 'watch', practiceEntryUnits: .25, practiceProfile: profile, practiceCards: practiceCardsForSetup(profile) });
  war.mount(); const table = war._createPracticeTable(0, {}); war.showMeleeTable(table);
  return table;
}
test('pool 0 selects the requested name and pair, waits for reserves, and never executes a trade', async () => {
  let resolve: any;
  const pending = new Promise(r => { resolve = r; });
  const host = mountChart(() => pending);
  let trades = 0; chart.providers.trade = { swap: () => { trades++; }, esmsBalances: async () => [] , capabilities: () => ({}) };
  const selected = chart.selectPool(0, { intent: 'seed' });
  expect(host.querySelector('.ac-pop-head').textContent).toBe('Aries');
  expect(host.querySelector('.ac-pop').textContent).toContain('Loading pool reserves');
  const focused = env.document.activeElement;
  resolve([{ constId: 0, reserveA: 10, reserveB: 20, elemA: 0, elemB: 1 }]); await selected; await flush();
  expect(host.querySelector('.ac-pop').textContent).toContain('depth 10.0 / 20.0');
  expect(host.querySelector('.ac-pop').textContent).toContain('Liquidity seeding is not available');
  expect(host.querySelector('.ac-pop').textContent).toContain('Simulated pool reserves');
  expect(env.document.activeElement).toBe(focused); expect(trades).toBe(0);
});
test('late pool reads cannot replace a newer selection or reopen a closed inspector', async () => {
  const pending: any[] = [];
  const host = mountChart(() => new Promise(resolve => pending.push(resolve)));
  const a = chart.selectPool(0), b = chart.selectPool('2');
  pending[2]([{ constId: 2, reserveA: 30, reserveB: 40 }]); await b;
  pending[1]([{ constId: 0, reserveA: 1, reserveB: 2 }]); pending[0]([]); await a;
  expect(host.querySelector('.ac-pop-head').textContent).toBe('Gemini');
  const c = chart.selectPool(0); chart.clearSelection(); pending[3]([]); await c;
  expect(host.querySelector('.ac-pop').hidden).toBe(true);
  for (const bad of [null, '', false, -1, 1.5, 999]) await expect(chart.selectPool(bad)).rejects.toThrow('unavailable');
});
test('pool read failures retain the requested constellation with explicit unavailable reserves', async () => {
  const host = mountChart(async () => { throw new Error('offline'); });
  await chart.selectPool(2);
  expect(host.querySelector('.ac-pop-head').textContent).toBe('Gemini');
  expect(host.querySelector('.ac-pop').textContent).toContain('pool reserves unavailable');
});
test('Meld exploration reads only the remaining human hand and leaves the funded deal unchanged', async () => {
  const table = makeRound(), engine = (globalThis as any).ArcanaTrickEngine;
  while (!table.seats.find((seat: any) => seat.seatId === table.turnSeat)?.isHuman) advancePracticeAgent(table, engine);
  const view = war._meleeView.instance; view.setData({ table, seats: table.seats });
  const card = view._myCards().find((card: any) => view._legalIds().has(card.card_id));
  war._handlePracticeCardPlay(table, card.card_id, view);
  const before = structuredClone(table), wallet = getDemoSession().snapshot();
  let parked: any;
  const content = mountMelds();
  melds.setPracticeSource({ onOpen: () => { parked = war.releasePracticeRound(); }, read: () => readPracticeHand(parked) });
  melds.open();
  expect(parked).toBe(table);
  expect(content.textContent).toContain('11 remaining cards');
  expect(content.textContent).toContain('Starting melds already scored');
  expect(content.querySelectorAll('.mm-hand-chip')).toHaveLength(11);
  const snapshot: any = readPracticeHand(parked);
  expect(snapshot.hand.some((c: any) => c.card_id === card.card_id)).toBe(false);
  expect(snapshot.ladder).toEqual(table.ladder); expect(snapshot.ladder).not.toBe(table.ladder);
  snapshot.hand[0].rank = 999; snapshot.ladder[0] = 999;
  melds.setPracticeHand('middle_pillar'); expect(content.textContent).toContain('Sample hand');
  melds.setPracticeHand('practice'); melds.close();
  expect(table).toEqual(before); expect(getDemoSession().snapshot()).toEqual(wallet);
  war.showMeleeTable(parked); expect(war._meleeView.instance._myCards()).toHaveLength(11);
  expect(getDemoSession().snapshot()).toEqual(wallet);
});
test('Meld Map never substitutes a legacy or sample hand for unavailable practice', () => {
  const content = mountMelds();
  (globalThis as any).window.melee = { playerHand: [{ card_id: 'private' }] };
  melds.openAdvisor('live');
  expect(content.textContent).toContain('Practice hand unavailable');
  expect(content.querySelectorAll('.mm-hand-chip')).toHaveLength(0);
  melds.open(); expect(content.textContent).toContain('Sample hand');
  delete (globalThis as any).window.melee;
  const table = makeRound();
  for (const patch of [{ isPractice: false }, { practiceReadOnly: true }, { practiceSuspended: true }, { state: 'Resolved' }, { practiceIdentity: 'another-player' }]) {
    expect(readPracticeHand({ ...table, ...patch })).toBeNull();
  }
  table.seats.find((seat: any) => seat.isHuman).hand.forEach((card: any) => { card.played = true; });
  expect(readPracticeHand(table)?.hand).toEqual([]);
});
test('Meld keyboard dismissal restores its launcher and switching samples preserves focus', () => {
  const content = mountMelds(), launcher = env.document.createElement('button'); env.document.body.append(launcher); launcher.focus();
  melds.open();
  const action = "MeldMapUI.setPracticeHand('four_worlds')";
  content.querySelectorAll('button').find((button: any) => button.getAttribute('onclick') === action).focus();
  melds.setPracticeHand('four_worlds');
  expect(env.document.activeElement.getAttribute('onclick')).toBe(action);
  env.document.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() { this.defaultPrevented = true; } });
  expect(env.document.activeElement).toBe(launcher);
  expect(env.document.getElementById('meld-map-modal').style.display).toBe('none');
});

test('Meld Rules & Math describes the current scoring and distinguishes demo rewards', () => {
  const content = mountMelds();
  melds.open(); melds.setTab('rules');
  expect(content.textContent).toContain('Twelve cards, twelve tricks');
  expect(content.textContent).toContain('Starting melds');
  expect(content.textContent).toContain('0.25');
  expect(content.textContent).not.toContain('Decan Dignity Bonus');
});
