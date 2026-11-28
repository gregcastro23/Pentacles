import type { BoardTables } from './board-participants';

const field = (row: any, snake: string, camel: string) => row[snake] ?? row[camel];
const id = (value: any): string | null => typeof value === 'number' && !Number.isSafeInteger(value) ? null
  : /^(0|[1-9][0-9]*)$/.test(String(value)) ? String(value) : null;
const tag = (value: any): string => String(typeof value === 'object' && value ? value.tag ?? Object.keys(value)[0] : value ?? '').toLowerCase();
const identity = (value: any): string => String(value?.toHexString?.() ?? value?.__identity__ ?? value ?? '').replace(/^0x/i, '').toLowerCase();
export interface BoardLiveRound {
  tableId: string;
  zoneId: number;
  roundIndex: string | null;
  phase: 'mustering' | 'playing' | 'complete';
  seats: Array<{ seatId: string; handle: string; isHuman: boolean }>;
  completedTricks: number;
  observedPlays: number;
}

/** A public subscription projection. It never reconstructs hands or predicts results. */
export function boardLiveRounds(rows: BoardTables): BoardLiveRound[] {
  const charts = new Map(rows.agent_chart.map(row => [identity(row.identity), row]));
  const rounds = new Map<string, BoardLiveRound>();
  for (const table of rows.melee_table) {
    const tableId = id(field(table, 'table_id', 'tableId')), zoneId = field(table, 'zone_id', 'zoneId');
    const state = tag(table.state);
    if (tableId === null || !Number.isInteger(zoneId) || zoneId < 0 || zoneId > 10
      || !['mustering', 'seated', 'playing', 'resolved'].includes(state)) continue;
    const seats = new Map<string, BoardLiveRound['seats'][number]>();
    for (const seat of rows.melee_seat) {
      const seatId = id(field(seat, 'seat_id', 'seatId'));
      if (seatId === null || id(field(seat, 'table_id', 'tableId')) !== tableId) continue;
      const chart = charts.get(identity(seat.occupant));
      seats.set(seatId, { seatId, handle: typeof chart?.handle === 'string' && chart.handle ? chart.handle : `Seat ${seatId}`,
        isHuman: field(seat, 'is_human', 'isHuman') === true });
    }
    const validNumber = (row: any) => Number.isInteger(field(row, 'trick_number', 'trickNumber'))
      && field(row, 'trick_number', 'trickNumber') >= 1 && field(row, 'trick_number', 'trickNumber') <= 12;
    const confirmed = new Set((rows.melee_trick ?? []).filter(row => id(field(row, 'table_id', 'tableId')) === tableId
      && id(field(row, 'trick_id', 'trickId')) !== null && validNumber(row)
      && seats.has(id(field(row, 'winner_seat', 'winnerSeat')) ?? ''))
      .map(row => field(row, 'trick_number', 'trickNumber')));
    let completedTricks = 0;
    while (confirmed.has(completedTricks + 1)) completedTricks++;
    const plays = new Set((rows.melee_play ?? []).filter(row => id(field(row, 'table_id', 'tableId')) === tableId
      && validNumber(row) && seats.has(id(field(row, 'seat_id', 'seatId')) ?? ''))
      .map(row => id(field(row, 'play_id', 'playId'))).filter((value): value is string => value !== null));
    rounds.set(tableId, { tableId, zoneId, roundIndex: id(field(table, 'round_index', 'roundIndex')),
      phase: state === 'resolved' ? 'complete' : state === 'mustering' ? 'mustering' : 'playing',
      seats: [...seats.values()].sort((a,b) => BigInt(a.seatId) < BigInt(b.seatId) ? -1 : 1),
      completedTricks, observedPlays: plays.size });
  }
  return [...rounds.values()].sort((a,b) => BigInt(a.tableId) > BigInt(b.tableId) ? -1 : BigInt(a.tableId) < BigInt(b.tableId) ? 1 : 0);
}
