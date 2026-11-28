import { describe, expect, test } from 'bun:test';
import { calculatePracticeReward } from '../src/alchm-chart/demo-rewards.js';
import vectors from './fixtures/melee-reward-vectors.json';
import { chartElementalRatios } from '../src/alchm-chart/demo-economy.js';

const axes = ['spirit', 'essence', 'matter', 'substance'];
const chart = (sign = 0) => ({ time_known: false, ascendant: 0,
  placements: Array.from({ length: 10 }, (_, body) => ({ body, sign })) });
function round(vector = vectors[0]) {
  return { isPractice: true, state: 'Resolved', seats: [
    { seatId: '9007199254740994', handle: 'Agent', isHuman: false, score: 1, counters: 0 },
    { seatId: '9007199254740993', handle: 'Player', isHuman: true, score: vector.score, counters: vector.counters },
  ], tricks: Array.from({ length: 12 }, (_, index) => ({ trickNumber: index + 1,
    winnerSeat: index === 11 && !vector.finalTrick ? '9007199254740994' : '9007199254740993' })) };
}

describe('Practice four-axis reward preview', () => {
  test('matches literal reward vectors also checked against the Rust faucet', () => {
    for (const vector of vectors) {
      const table = round(vector), before = JSON.stringify(table);
      const reward = calculatePracticeReward(table);
      expect(reward).toMatchObject({ status: 'demo', basis: 'neutral-natal',
        winnerSeatId: '9007199254740993', winnerHandle: 'Player', winnerIsHuman: true,
        total: vector.total, creditedTotal: vector.creditedTotal });
      expect(axes.map(axis => Math.round(reward.allocated[axis] * 10000))).toEqual(vector.fixed);
      expect(axes.map(axis => reward.credited[axis])).toEqual(vector.credited);
      expect(axes.every(axis => reward.allocated[axis] >= .5 && reward.credited[axis] > 0)).toBe(true);
      expect(JSON.stringify(table)).toBe(before);
    }
  });

  test('resolves tied scores by exact seat ID and identifies final trick independent of row order', () => {
    const table = round();
    table.seats[0].score = table.seats[1].score;
    table.tricks.reverse();
    expect(calculatePracticeReward(table).winnerSeatId).toBe('9007199254740993');
    expect(calculatePracticeReward(table).total).toBe(14.175);
    table.tricks[0].winnerSeat = '9007199254740993';
    expect(calculatePracticeReward(table).total).toBe(15.675);
  });

  test('allocates a human winner from the frozen round chart with operational floors', () => {
    const table: any = round();
    table.practiceChart = chart(0);
    // The human seat's mutable presentation chart must not replace the round snapshot.
    table.seats[1].chart = chart(3);
    const before = JSON.stringify(table), reward = calculatePracticeReward(table);
    expect(reward).toMatchObject({ basis: 'user-chart', winnerIsHuman: true, total: 14.175,
      ratios: { spirit: 1, essence: 0, matter: 0, substance: 0 },
      allocated: { spirit: 12.675, essence: .5, matter: .5, substance: .5 },
      credited: { spirit: 12.6, essence: .5, matter: .5, substance: .5 }, creditedTotal: 14.1 });
    expect(axes.reduce((sum, axis) => sum + Math.round(reward.allocated[axis] * 10000), 0)).toBe(141750);
    expect(JSON.stringify(table)).toBe(before);
  });

  test('uses only the winning historical seat actual chart and marks missing charts neutral', () => {
    const table: any = round();
    table.seats[0].score = 100;
    table.seats[0].chart = chart(3);
    table.practiceChart = chart(0);
    const reward = calculatePracticeReward(table);
    expect(reward).toMatchObject({ basis: 'historical-chart', winnerIsHuman: false,
      winnerSeatId: '9007199254740994', ratios: chartElementalRatios(table.seats[0].chart) });
    expect(reward.allocated.spirit).toBe(.5);
    expect(reward.allocated.essence).toBe(reward.total - 1.5);
    delete table.seats[0].chart;
    expect(calculatePracticeReward(table)).toMatchObject({ basis: 'neutral-natal',
      ratios: { spirit: .25, essence: .25, matter: .25, substance: .25 } });
    // Knowing the human chart never claims knowledge of a generated opponent's chart.
    expect(calculatePracticeReward(table).allocated.spirit).toBeGreaterThan(.5);
  });

  test('rejects an explicitly supplied malformed winner chart instead of inventing its allocation', () => {
    const table: any = round(); table.practiceChart = { placements: [] };
    expect(() => calculatePracticeReward(table)).toThrow('chart');
  });

  test('rejects active, live, missing or duplicate trick results instead of awarding a preview', () => {
    const invalid = [
      (table: any) => { table.state = 'Playing'; },
      (table: any) => { table.isPractice = false; },
      (table: any) => { table.tricks.pop(); },
      (table: any) => { table.tricks[0].trickNumber = 12; },
      (table: any) => { table.tricks[0].winnerSeat = '999'; },
    ];
    for (const mutate of invalid) { const table = round(); mutate(table); expect(() => calculatePracticeReward(table)).toThrow(); }
  });
});
