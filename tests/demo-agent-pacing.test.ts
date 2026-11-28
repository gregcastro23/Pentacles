import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import '../public/arcanaTrickEngine.js';
import { setupVesselDomGlobals } from './helpers/vessel-dom';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';
import { FactionWarInstance } from '../src/alchm-chart/faction-war.js';
import { advancePracticeAgent, startPracticeRound } from '../src/alchm-chart/practice-round.js';

const engine = (globalThis as any).ArcanaTrickEngine;
let env: ReturnType<typeof setupVesselDomGlobals>, view: MeleeTableInstance | undefined;
let originalTimeout: typeof setTimeout, originalClear: typeof clearTimeout;
let timerId: number;
const timers = new Map<number, { callback: () => void, delay: number }>();
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

beforeEach(() => {
  env = setupVesselDomGlobals(); timerId = -1; timers.clear();
  originalTimeout = globalThis.setTimeout; originalClear = globalThis.clearTimeout;
  (globalThis as any).setTimeout = (callback: () => void, delay: number, ...args: any[]) => {
    if (delay !== 650 && delay !== 160) return originalTimeout(callback, delay, ...args);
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
  const source = new FactionWarInstance({ myFaction: 4, practiceSeed: 123, practicePlanets: [] })._createPracticeTable(0, {});
  return startPracticeRound({ ...structuredClone(source.initialDeal), practicePacing: 'watch' }, engine);
}
function mount(table: any, hook?: (table: any, instance: any, expected: any) => any) {
  const host = env.document.createElement('div'); env.document.body.append(host);
  const onPracticeAgentStep = hook || ((t: any, instance: any, expected: any) => {
    const outcome = advancePracticeAgent(t, engine, expected);
    if (outcome) instance.setData({ table: t, seats: t.seats, plays: t.plays });
    return outcome;
  });
  view = new MeleeTableInstance({ el: host, table, seats: table.seats, hooks: { onPracticeAgentStep } });
  view._renderArena = () => {};
  view.mount();
  return host;
}
function nextButton(host: any) { return host.querySelector('[data-agent-control="next"]'); }
async function fireTimer() {
  expect(timers.size).toBe(1);
  const [id, timer] = [...timers][0]; timers.delete(id); timer.callback(); await flush();
}

describe('Watchable historical agent demo cards', () => {
  test('one repaint-safe timer commits one card, narrates the real play, and stops on the human turn', async () => {
    const table = round(), host = mount(table);
    const initialTimer = [...timers.keys()][0];
    view!.paint(); view!.setData({ table });
    expect([...timers.keys()]).toEqual([initialTimer]);
    expect(table.plays).toHaveLength(0);
    await fireTimer();
    expect(table.plays).toHaveLength(1);
    expect(host.querySelectorAll('.mt-agent-observations')[0].textContent).toContain(`${table.seats[0].handle} plays`);
    expect(host.textContent).toContain('Next:');
    expect([...timers.values()][0].delay).toBe(650);
    for (let i = 0; i < 3; i++) await fireTimer();
    expect(table.plays).toHaveLength(4);
    expect(table.turnSeat).toBe(table.seats.find((seat: any) => seat.isHuman).seatId);
    expect(timers.size).toBe(0);
    expect(host.textContent).toContain('Your turn. Choose a highlighted card');
    expect(nextButton(host).disabled).toBe(true);
    expect(host.querySelectorAll('.mt-agent-observations')[0].children).toHaveLength(4);
  });

  test('Pause/Next/Fast preserve exact play order and reject a stale double click', async () => {
    const table = round(), host = mount(table);
    const pace = host.querySelector('[data-agent-control="speed"]');
    pace.value = 'paused'; pace.dispatchEvent({ type: 'change' });
    expect(timers.size).toBe(0);
    const button = nextButton(host);
    button.click(); button.click(); await flush();
    expect(table.plays).toHaveLength(1);
    expect(timers.size).toBe(0);
    button.click(); await flush(); // Detached render carries the already-consumed turn.
    expect(table.plays).toHaveLength(1);
    nextButton(host).click(); await flush();
    expect(table.plays.map((play: any) => play.seatId)).toEqual([1, 2]);
    const freshPace = host.querySelector('[data-agent-control="speed"]');
    freshPace.value = 'fast'; freshPace.dispatchEvent({ type: 'change' });
    expect([...timers.values()][0].delay).toBe(160);
    await fireTimer();
    expect(table.plays.map((play: any) => play.seatId)).toEqual([1, 2, 3]);
  });

  test('destroy and replacement invalidate callbacks even when a queued timer already escaped cancellation', async () => {
    const old = round(); mount(old);
    const escaped = [...timers.values()][0].callback;
    const replacement = round();
    view!.setData({ table: replacement, seats: replacement.seats, plays: replacement.plays });
    expect(timers.size).toBe(1);
    escaped(); await flush();
    expect(old.plays).toHaveLength(0); expect(replacement.plays).toHaveLength(0);
    const pending = [...timers.values()][0].callback;
    view!.destroy();
    expect(timers.size).toBe(0);
    pending(); await flush();
    expect(replacement.plays).toHaveLength(0);
  });

  test('async agent steps remain single-flight and an error pauses automatic retries', async () => {
    const table = round(); let calls = 0, reject: ((reason: Error) => void) | undefined;
    const host = mount(table, () => { calls++; return new Promise((_resolve, fail) => { reject = fail; }); });
    const button = nextButton(host); button.click(); button.click();
    expect(calls).toBe(1); expect(timers.size).toBe(0);
    view!.paint(); expect(timers.size).toBe(0);
    reject!(new Error('Try this visible turn again.')); await flush();
    expect(timers.size).toBe(0); expect(table.plays).toHaveLength(0);
    expect(host.textContent).toContain('Try this visible turn again.');
    expect(host.querySelector('[data-agent-control="speed"]').value).toBe('paused');
  });

  test('review, readonly recording, and autoplay cancel agent timers without consuming cards', () => {
    const table = round(); mount(table);
    table.reviewPending = true; view!.paint(); expect(timers.size).toBe(0);
    table.reviewPending = false; view!.paint(); expect(timers.size).toBe(1);
    view!.isFastForwarding = true; view!.paint(); expect(timers.size).toBe(0);
    view!.stopFastForward(); expect(timers.size).toBe(1);
    table.practiceReadOnly = true; view!.paint(); expect(timers.size).toBe(0);
    expect(table.plays).toHaveLength(0);
  });

  test('the real autoplay controller records all remaining agent cards before settling the 12-trick round', async () => {
    const war = new FactionWarInstance({ myFaction: 4, practiceSeed: 123, practicePlanets: [], practicePacing: 'watch' });
    const table = war._createPracticeTable(0, {});
    mount(table);
    war._handlePracticeFastForward(table, view!);
    let steps = 0;
    while (table.state !== 'Resolved' && steps++ < 80) {
      expect([...timers.values()][0]?.delay).toBe(160);
      await fireTimer();
      if (table.plays.length < 72) expect(table.state).toBe('Playing');
    }
    expect(table.state).toBe('Resolved');
    expect(table.tricks).toHaveLength(12); expect(table.plays).toHaveLength(72);
    expect(view!.isFastForwarding).toBe(false); expect(timers.size).toBe(0);
    expect(view!.dom.playerArea.textContent).toContain('Round complete — review the 12 recorded tricks and open round results.');
    expect(view!.dom.practice.textContent).toContain('Round complete. All 12 tricks are recorded.');
    expect(view!.dom.practice.textContent).not.toContain('The demo is paused.');
    const receipt = table.demoSession.rounds.find((record: any) => record.practiceId === table.practiceId);
    expect(receipt.recording.tricks).toHaveLength(12); expect(receipt.recording.plays).toHaveLength(72);
  });

  test('reduced motion starts with readable manual steps and keeps every observation', async () => {
    env.window.matchMedia = () => ({ matches: true });
    const table = round(), host = mount(table);
    expect(timers.size).toBe(0);
    expect(host.textContent).toContain('Reduced motion: use Next agent play');
    expect(host.querySelector('[data-agent-control="speed"]').value).toBe('paused');
    nextButton(host).click(); await flush();
    expect(table.plays).toHaveLength(1);
    expect(host.querySelector('.mt-agent-observations').children).toHaveLength(1);
    expect(timers.size).toBe(0);
  });

  test('entry and settled results expose the exact demo stake, pot, wallet, and chart basis', () => {
    const table = round();
    table.practiceEntry = { status: 'staked', cost: { essence: .25, spirit: .25, matter: .25, substance: .25 },
      stakeUnits: .25, seatCount: 6, pot: 1.5, opponentStakes: 'simulated' };
    table.demoSession = { balances: { essence: 2, spirit: 3, matter: 4, substance: 5 }, rounds: [], economy: { pentacles: 7.5 } };
    const host = mount(table);
    expect(host.textContent).toContain('Local training balances; no cash value.');
    expect(host.textContent).toContain('Your current Demo Pentacles wallet: 7.5000');
    expect(host.textContent).toContain('0.2500 Essence + 0.2500 Spirit + 0.2500 Matter + 0.2500 Substance');
    expect(host.textContent).toContain('6 seats · 1.5000 Demo Pentacles');
    expect(host.textContent).toContain('Opponent stakes are simulated.');
    expect(host.textContent).toContain('plus the E/S/M/S training award.');
    const wallet = host.querySelector('details.mt-practice-wallet'), summary = wallet.querySelector('summary');
    expect(wallet.getAttribute('open')).toBeNull();
    expect(summary.textContent).toContain('Wallet 14.0000 ESMS');
    expect(summary.textContent).toContain('Entry 0.2500 P');
    expect(summary.textContent).toContain('Prize 1.5000 P');
    expect(summary.textContent).toContain('Pentacle wallet 7.5000');
    expect(wallet.querySelector('.mt-resource-grid')).not.toBeNull();
    expect(wallet.querySelector('.mt-demo-entry')).not.toBeNull();
    expect(wallet.contains(host.querySelector('.mt-agent-interaction'))).toBe(false);
    table.practiceSettlement = { ...table.practiceEntry, status: 'settled', winnerHandle: 'You', playerWon: true, payout: 1.5 };
    view!.setData({ table });
    expect(host.textContent).toContain('Your Demo Pentacle payout: 1.5000 · credited once');
    const reward = { status: 'demo', winnerIsHuman: true, creditedTotal: 1,
      credited: { essence: .1, spirit: .2, matter: .3, substance: .4 } };
    expect(view!._rewardBreakdown({ ...reward, basis: 'user-chart' }, true).textContent).toContain('your selected chart’s E/S/M/S distribution');
    expect(view!._rewardBreakdown({ ...reward, basis: 'historical-chart' }, true).textContent).toContain('historical winner’s recorded natal chart distribution');
    expect(view!._rewardBreakdown({ ...reward, basis: 'neutral-natal' }, true).textContent).toContain('neutral 25% natal shares');
    table.practiceReward = { ...reward, basis: 'user-chart' }; view!.setData({ table });
    expect(host.textContent).toContain('plus the chart-based E/S/M/S award.');
  });

  test('wallet defaults to collapsed in play and open on completion without overriding user toggles', () => {
    const table = round(), host = mount(table);
    expect(host.querySelector('details.mt-practice-wallet').getAttribute('open')).toBeNull();
    table.state = 'Resolved'; view!.setData({ table });
    let wallet = host.querySelector('details.mt-practice-wallet');
    expect(wallet.getAttribute('open')).not.toBeNull();
    wallet.open = false; wallet.dispatchEvent({ type: 'toggle' });
    view!.setData({ table });
    wallet = host.querySelector('details.mt-practice-wallet');
    expect(wallet.getAttribute('open')).toBeNull();
    wallet.open = true; wallet.dispatchEvent({ type: 'toggle' });
    wallet.querySelector('summary').focus();
    view!.setData({ table });
    expect(host.querySelector('details.mt-practice-wallet').getAttribute('open')).not.toBeNull();
    expect(env.document.activeElement).toBe(host.querySelector('[data-wallet-control="summary"]'));
  });

  test('a native wallet toggle survives repaint before its queued event and old details cannot overwrite it', () => {
    const table = round(), host = mount(table);
    const original = host.querySelector('details.mt-practice-wallet');
    original.open = true; // Browser toggle events may dispatch after the next card repaint.
    view!.setData({ table });
    let wallet = host.querySelector('details.mt-practice-wallet');
    expect(wallet.getAttribute('open')).not.toBeNull();
    wallet.open = false; wallet.dispatchEvent({ type: 'toggle' });
    original.open = true; original.dispatchEvent({ type: 'toggle' });
    table.state = 'Resolved'; view!.setData({ table });
    wallet = host.querySelector('details.mt-practice-wallet');
    expect(wallet.getAttribute('open')).toBeNull(); // Explicitly closed stays closed after completion.
    const replacement = round(); view!.setData({ table: replacement, seats: replacement.seats });
    expect(host.querySelector('details.mt-practice-wallet').getAttribute('open')).toBeNull();
  });
});
