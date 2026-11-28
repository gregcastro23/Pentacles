import { describe, expect, test } from 'bun:test';
import { DEMO_ESMS_AXES as axes, allocateDemoYield, chartElementalRatios,
  demoGrantForChart, quoteDemoEntry } from '../src/alchm-chart/demo-economy.js';
import { createPlayerSetup } from '../src/onboarding/player-setup.js';

const chart = (signs = [0, 0, 1, 1, 2, 2, 3, 3, 4, 5], timed = false, ascendant = 0) => ({
  time_known: timed, ascendant, placements: signs.map((sign, body) => ({ body, sign })),
});
const neutral = { spirit: .25, essence: .25, matter: .25, substance: .25 };
const sumFixed = (allocation: any) => axes.reduce((sum: number, axis: string) => sum + allocation.fixed[axis], 0);

describe('Chart-based demo grant and entry quote', () => {
  test('matches server Sun/Moon weighting, elemental order and timed Ascendant', () => {
    expect(chartElementalRatios(chart())).toEqual({ spirit: 7 / 14, essence: 2 / 14, matter: 3 / 14, substance: 2 / 14 });
    expect(chartElementalRatios(chart(undefined, true, 3 * 1800))).toEqual({ spirit: 7 / 17, essence: 5 / 17, matter: 3 / 17, substance: 2 / 17 });
    // No weight is assigned to invented/noon angles when birth time is unknown.
    expect(chartElementalRatios(chart(undefined, false, 3 * 1800))).toEqual(chartElementalRatios(chart()));
    const generated = chart();
    const names = ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto'];
    expect(chartElementalRatios({ ...generated, placements: generated.placements.map(p => ({ ...p, body: { tag: names[p.body] } })) }))
      .toEqual(chartElementalRatios(generated));
  });

  test('preserves the baseline exactly, even for a chart missing three elements', () => {
    const fireOnly = chart(Array(10).fill(0));
    const before = JSON.stringify(fireOnly), grant = demoGrantForChart(fireOnly);
    expect(grant).toMatchObject({ status: 'demo', basis: 'user-chart', policy: 'training-baseline', total: 24, totalFixed: 240000,
      allocated: { spirit: 22.5, essence: .5, matter: .5, substance: .5 },
      fixed: { spirit: 225000, essence: 5000, matter: 5000, substance: 5000 } });
    expect(sumFixed(grant)).toBe(240000);
    expect(JSON.stringify(fireOnly)).toBe(before);
    const quote = quoteDemoEntry();
    expect(axes.every(axis => quote.costFixed[axis] <= grant.fixed[axis])).toBe(true);
  });

  test('uses Matter damping, floors, and the dominant-axis residual from ADR-015', () => {
    expect(allocateDemoYield(24, neutral)).toEqual({
      allocated: { spirit: 6.3668, essence: 6.3666, matter: 4.9, substance: 6.3666 },
      fixed: { spirit: 63668, essence: 63666, matter: 49000, substance: 63666 }, total: 24, totalFixed: 240000,
    });
    expect(allocateDemoYield(0, neutral).allocated).toEqual({ spirit: .5, essence: .5, matter: .5, substance: .5 });
    const dominantWater = allocateDemoYield(24.0001, { spirit: .1, essence: .7, matter: .1, substance: .1 });
    expect(sumFixed(dominantWater)).toBe(240001);
    expect(dominantWater.fixed.essence).toBeGreaterThan(dominantWater.fixed.spirit);
  });

  test('conserves every micro-unit across varied real chart snapshots and yields', () => {
    for (const now of [Date.UTC(1985, 0, 1), Date.UTC(2000, 0, 1), Date.UTC(2026, 10, 27)]) {
      const setup = createPlayerSetup({ now });
      const before = JSON.stringify(setup);
      for (const total of [2, 6, 17.0043, 24, 48]) {
        const allocation = allocateDemoYield(total, chartElementalRatios(setup.chart));
        expect(sumFixed(allocation)).toBe(Math.round(total * 10000));
        expect(axes.every(axis => Number.isSafeInteger(allocation.fixed[axis]) && allocation.fixed[axis] >= 5000)).toBe(true);
      }
      expect(JSON.stringify(setup)).toBe(before);
      expect(demoGrantForChart(setup.chart)).toEqual(demoGrantForChart(setup.chart));
    }
  });

  test('does not change the economy for cosmetic edits or retrograde card inversion', () => {
    const setup = createPlayerSetup({ now: Date.UTC(2026, 10, 27) });
    const flipped = { ...setup.chart, placements: setup.chart.placements.map(p => ({ ...p, retrograde: !p.retrograde, dignity: -p.dignity })) };
    expect(demoGrantForChart(flipped)).toEqual(demoGrantForChart(setup.chart));
    expect(demoGrantForChart({ ...setup.chart, midheaven: 18000 })).toEqual(demoGrantForChart(setup.chart));
  });

  test('quotes only the explicit local four-axis recipe at exact four-decimal precision', () => {
    expect(quoteDemoEntry()).toEqual({ status: 'demo', recipe: 'training-four-axis-v1', stakeUnits: .25, pentacles: .25,
      pentaclesFixed: 2500, cost: { spirit: .25, essence: .25, matter: .25, substance: .25 },
      costFixed: { spirit: 2500, essence: 2500, matter: 2500, substance: 2500 }, totalCost: 1, totalCostFixed: 10000 });
    for (const stake of [.0001, .1, .5, 1, 1.001, 7.1234]) {
      const quote = quoteDemoEntry(stake);
      expect(axes.every(axis => quote.costFixed[axis] === Math.round(stake * 10000))).toBe(true);
      expect(quote.pentacles).toBe(stake);
      expect(quote.totalCostFixed).toBe(4 * quote.pentaclesFixed);
    }
    for (const invalid of [0, -.5, NaN, Infinity, .00001, 1.12345, 1.00000000000001, Number.MAX_SAFE_INTEGER, '1', null]) {
      expect(() => quoteDemoEntry(invalid as any)).toThrow();
    }
  });

  test('rejects incomplete charts and malformed allocation inputs', () => {
    const duplicate = chart(); duplicate.placements[9].body = 0;
    const invalid = [null, {}, { ...chart(), placements: [] }, duplicate,
      { ...chart(), time_known: undefined }, chart(undefined, true, 21600), chart(Array(10).fill(12))];
    for (const input of invalid) expect(() => demoGrantForChart(input)).toThrow('chart');
    for (const total of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER]) expect(() => allocateDemoYield(total, neutral)).toThrow();
    expect(() => allocateDemoYield(24, { ...neutral, matter: 2 })).toThrow();
    expect(() => allocateDemoYield(24, { ...neutral, spirit: 0 })).toThrow();
  });
});
