import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
function confirmation(registerLive: Function) {
  const elements: any = {
    'onboarding-overlay': { style: { display: 'flex' } },
    'faction-confirm-btn': { disabled: false, textContent: '', removeAttribute() {} },
    'ob-registration-status': { textContent: '' },
    'ob-back-btn': { disabled: false },
  };
  let localMints = 0;
  const win: any = {
    chosenFaction: 0, tempHandle: 'Test Seeker', tempChart: { placements: [] },
    state: { registerPlayer() { localMints++; this.player = { handle: 'Test Seeker' }; }, save() {} },
    Pentacles: { net: { isLive: true }, register: { registerLive }, restoreProfile: async () => ({ ok: true }) },
  };
  const ctx = vm.createContext({ window: win, document: { getElementById: (id: string) => elements[id] }, renderAll() {}, toast() {}, console });
  vm.runInContext(app.slice(app.search(/    (?:async )?function confirmFactionOnboarding\(\)/), app.indexOf('    window.calculateNatalOnboarding =')), ctx);
  return { run: () => vm.runInContext('confirmFactionOnboarding()', ctx), win, elements, localMints: () => localMints };
}
test('registration rejection keeps the form open without minting a pretend live profile', async () => {
  const ui = confirmation(async () => { throw new Error('Registration rejected'); });
  await ui.run();
  await Promise.resolve();
  expect(ui.elements['onboarding-overlay'].style.display).toBe('flex');
  expect(ui.localMints()).toBe(0);
});

test('confirmation locks duplicate clicks; a deck retry does not register twice', async () => {
  let resolve: any, calls = 0, restores = 0;
  const ui = confirmation(() => { calls++; return new Promise(r => { resolve = r; }); });
  ui.win.Pentacles.restoreProfile = async () => { if (++restores === 1) throw new Error('Deck unavailable'); return { ok: true }; };
  const pending = ui.run();
  await ui.run();
  expect(calls).toBe(1);
  expect(ui.elements['faction-confirm-btn'].disabled).toBe(true);
  expect(ui.elements['onboarding-overlay'].style.display).toBe('flex');
  resolve({ ok: true }); await pending;
  expect(ui.elements['ob-registration-status'].textContent).toBe('Deck unavailable');
  expect(ui.elements['ob-back-btn'].disabled).toBe(true);
  await ui.run();
  expect(calls).toBe(1);
  expect(ui.elements['onboarding-overlay'].style.display).toBe('none');
  expect(ui.localMints()).toBe(0);
});

test('offline registration is visible and retryable', async () => {
  let calls = 0;
  const ui = confirmation(async () => { calls++; return { ok: true }; });
  ui.win.Pentacles.net.isLive = false;
  await ui.run();
  expect(calls).toBe(0);
  expect(ui.elements['onboarding-overlay'].style.display).toBe('flex');
  expect(ui.elements['ob-registration-status'].textContent).toContain('Reconnect');
  ui.win.Pentacles.net.isLive = true;
  await ui.run();
  expect(calls).toBe(1);
  expect(ui.elements['onboarding-overlay'].style.display).toBe('none');
});

import { birthInstant, prepareNatal, factionPicks } from '../src/onboarding/natal.js';
const birth = { handle: 'Test Seeker', date: '2000-01-01', time: '07:00', timezone: 'America/New_York', lat: '40.7128', lon: '-74.006' };
test('same instant produces the same planets across timezones and host timezone', () => {
  const expected = Date.UTC(2000, 0, 1, 12) / 1000;
  expect(birthInstant(birth).birth_unix).toBe(expected);
  expect(birthInstant({ ...birth, time: '17:45', timezone: 'Asia/Kathmandu' }).birth_unix).toBe(expected);
  const chart = prepareNatal(birth).chart;
  expect(prepareNatal({ ...birth, time: '12:00', timezone: 'UTC' }).chart.placements).toEqual(chart.placements);
  expect(chart.placements).toHaveLength(10);
  expect(chart.placements[0].sign).toBe(9); // Sun at J2000: Capricorn, approximately 10 degrees.
  expect(chart.placements[0].arc_minutes).toBeGreaterThan(590);
  expect(chart.placements[0].arc_minutes).toBeLessThan(650);
});
test('rejects silent defaults, normalized invalid dates and mismatched offsets', () => {
  for (const input of [ { ...birth, date: '' }, { ...birth, date: '2001-02-29' }, { ...birth, time: '' }, { ...birth, timezone: '' }, { ...birth, timezone: 'invalid' }, { ...birth, utcOffset: '-05:30' }, { ...birth, date: '2999-01-01' } ]) expect(() => birthInstant(input)).toThrow();
  for (const input of [ { ...birth, handle: '' }, { ...birth, handle: 'Bad<script>' }, { ...birth, lat: '' }, { ...birth, lon: '181' }, { ...birth, lat: 'NaN' } ]) expect(() => prepareNatal(input)).toThrow();
  expect(prepareNatal({ ...birth, lat: '0', lon: '0' }).chart.birth_lat).toBe(0);
});
test('spring gaps reject and fall overlaps require a matching explicit offset', () => {
  expect(() => birthInstant({ ...birth, date: '2020-03-08', time: '02:30' })).toThrow('did not exist');
  const fold = { ...birth, date: '2020-11-01', time: '01:30' };
  expect(() => birthInstant(fold)).toThrow('occurred twice');
  expect(birthInstant({ ...fold, utcOffset: '-04:00' }).birth_unix).toBe(Date.UTC(2020, 10, 1, 5, 30) / 1000);
  expect(birthInstant({ ...fold, utcOffset: '-05:00' }).birth_unix).toBe(Date.UTC(2020, 10, 1, 6, 30) / 1000);
});
test('unknown time is explicitly a local-noon estimate and has no angle scoring bonus', () => {
  const chart = prepareNatal({ ...birth, time: '', unknownTime: true }).chart;
  expect(chart.time_known).toBe(false);
  expect(chart.birth_unix).toBe(Date.UTC(2000, 0, 1, 17) / 1000);
  expect(chart.ascendant).toBe(0);
  expect(factionPicks({ ...chart, ascendant: 1800, midheaven: 1800 })).toEqual(factionPicks(chart));
});

test('wire chart preserves birthplace independently of observer and rejects incomplete charts', async () => {
  const { chartToNatal } = await import('../src/net/natal-payload.js');
  const chart = prepareNatal(birth).chart;
  const wire = chartToNatal(chart, { lat: -33, lon: 151 });
  expect(wire.birth_lat).toBe(40.7128);
  expect(wire.birth_lon).toBe(-74.006);
  expect(() => chartToNatal({ ...chart, placements: chart.placements.slice(0, 1) })).toThrow('ten valid');
});

test('profile restoration preserves lowercase server enums and live observer', async () => {
  const { restoreProfileFromSpacetimeDB } = await import('../src/net/restore.js');
  const data = new Map([['pentacles_save_Restore Test', JSON.stringify({ player: { handle: 'Restore Test', faction: 0 } })]]);
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis,'window'), oldStorage = Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const state: any = { player: { handle: 'Old profile', faction: 0 }, observer: { lat: 10, lon: 20 }, save() {} };
  const chart = prepareNatal(birth).chart;
  const rows: any = {
    player: [{ identity: 'abc', handle: 'Restore Test', faction: 'mars' }],
    card: Array.from({ length: 12 }, (_, i) => ({ owner: 'abc', card_id: i + 1, source_body: 'saturn', rank: 3, suit: 'wands' })),
    deck_slot: [{ owner: 'abc', card_id: 1, loadout: 'active' }],
    my_natal_chart: [{ ...chart, identity: 'abc', placements: chart.placements.map(p => ({ ...p, body: ['sun','moon','mercury','venus','mars','jupiter','saturn','uranus','neptune','pluto'][p.body] })) }],
  };
  const net: any = { isLive: true, identity: 'abc', query: async (sql: string) => rows[sql.split(' ').at(-1)!],
    isApplied: () => true, subscribe(table: string, cb: Function) { cb(rows[table]); return () => {}; } };
  try {
    Object.defineProperty(globalThis, 'window', { configurable: true, writable:true, value: { state } });
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable:true, value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string,v: string) => data.set(k,v) } });
    expect(await restoreProfileFromSpacetimeDB(net,state,{strict:true})).toEqual({ok:true});
    expect(state.player.faction).toBe(4);
    expect(state.player.handle).toBe('Restore Test');
    expect(state.player.chart.placements.map((p: any) => p.body)).toEqual([0,1,2,3,4,5,6,7,8,9]);
    expect(state.collection[0].source_body).toBe(6);
    expect(state.observer).toEqual({lat:10,lon:20});
  } finally {
    if(oldWindow)Object.defineProperty(globalThis,'window',oldWindow);else delete (globalThis as any).window;
    if(oldStorage)Object.defineProperty(globalThis,'localStorage',oldStorage);else delete (globalThis as any).localStorage;
  }
});

test('legacy profile rituals tolerate below-horizon planetary zone seeds', async () => {
  const { pickContenders, HISTORICAL_AGENTS } = await import('../src/alchm-chart/historical-agents.js');
  for (const seed of [-1, undefined, NaN, 0, 10]) {
    const opponents = pickContenders(seed, 4, 5);
    expect(opponents).toHaveLength(5);
    expect(opponents.every(a => HISTORICAL_AGENTS.includes(a) && a.faction !== 4)).toBe(true);
  }
});
