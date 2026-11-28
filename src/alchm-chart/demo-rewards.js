// Practice previews the current server melee reward policy. It never credits a
// wallet or a game pool. An actual, frozen participant chart drives allocation
// when supplied; generated opponents without a chart use an explicit fallback.
import { DEMO_ESMS_AXES as AXES, allocateDemoYield, chartElementalRatios } from './demo-economy.js';
const named = values => Object.fromEntries(AXES.map((axis, index) => [axis, values[index]]));
const field = (row, camel, snake) => row[camel] ?? row[snake];
const identifier = value => /^(0|[1-9][0-9]*)$/.test(String(value))
  && (typeof value !== 'number' || Number.isSafeInteger(value))
  && BigInt(value) <= 18446744073709551615n;

/** A completed local round's chart-based reward preview, in displayed ESMS. */
export function calculatePracticeReward(table) {
  if (!table?.isPractice || table.state !== 'Resolved' || !Array.isArray(table.seats)
    || table.seats.length < 2 || table.seats.length > 6 || !Array.isArray(table.tricks) || table.tricks.length !== 12) {
    throw new Error('Finish all twelve tricks of a practice round before previewing rewards.');
  }
  const seats = [...table.seats];
  if (seats.some(seat => !identifier(field(seat, 'seatId', 'seat_id'))
    || !Number.isInteger(seat.score) || seat.score < 0 || seat.score > 65535
    || !Number.isInteger(seat.counters) || seat.counters < 0 || seat.counters > 65535)
    || new Set(seats.map(seat => String(field(seat, 'seatId', 'seat_id')))).size !== seats.length) {
    throw new Error('The practice scoreboard is incomplete.');
  }
  const seatIds = new Set(seats.map(seat => String(field(seat, 'seatId', 'seat_id'))));
  const numbers = table.tricks.map(trick => field(trick, 'trickNumber', 'trick_number'));
  if (new Set(numbers).size !== 12 || numbers.some(number => !Number.isInteger(number) || number < 1 || number > 12)
    || table.tricks.some(trick => !seatIds.has(String(field(trick, 'winnerSeat', 'winner_seat'))))) {
    throw new Error('The practice trick record is incomplete.');
  }
  seats.sort((a, b) => b.score - a.score || (BigInt(field(a, 'seatId', 'seat_id')) < BigInt(field(b, 'seatId', 'seat_id')) ? -1 : 1));
  const winner = seats[0], winnerSeatId = String(field(winner, 'seatId', 'seat_id'));
  const finalTrick = table.tricks.find(trick => field(trick, 'trickNumber', 'trick_number') === 12);
  // Match melee_settle: clean sweep is 120 counters; majority is score >= 70;
  // favored suit is currently true and the sky input is neutral on the server.
  const performance = winner.counters >= 120 ? 1.5 : winner.score >= 70 ? 1.2 : 1;
  const climax = String(field(finalTrick, 'winnerSeat', 'winner_seat')) === winnerSeatId ? 1.5 : 0;
  const totalFixed = Math.round((5 * (1 + winner.score / 100) * performance * 1.35 + climax) * 10000);
  const total = totalFixed / 10000;
  const winnerIsHuman = !!field(winner, 'isHuman', 'is_human');
  const chart = winnerIsHuman ? table.practiceChart : winner.chart;
  const basis = chart ? (winnerIsHuman ? 'user-chart' : 'historical-chart') : 'neutral-natal';
  const ratios = chart ? chartElementalRatios(chart) : named([.25, .25, .25, .25]);
  const allocation = allocateDemoYield(total, ratios);
  const fixed = AXES.map(axis => allocation.fixed[axis]);
  const creditedUnits = fixed.map(value => Math.floor(value / 1000));
  return {
    status: 'demo', basis, ratios, winnerSeatId,
    winnerHandle: typeof winner.handle === 'string' ? winner.handle : 'Practice participant',
    winnerIsHuman,
    allocated: allocation.allocated,
    credited: named(creditedUnits.map(value => value / 10)), total,
    creditedTotal: creditedUnits.reduce((sum, value) => sum + value, 0) / 10,
  };
}
