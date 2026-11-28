import type { BoardTables } from './board-participants';
import { ARCANA_NAMES, rankName } from '../../alchm-chart/deck.js';

const field = (row: any, snake: string, camel: string) => row[snake] ?? row[camel];
const tag = (value: any): string => String(typeof value === 'object' && value ? value.tag ?? Object.keys(value)[0] : value ?? '').toLowerCase();
const id = (value: any): string | null => typeof value === 'number' && !Number.isSafeInteger(value) ? null
  : /^(0|[1-9][0-9]*)$/.test(String(value)) ? String(value) : null;
const count = (value: any): number | null => Number.isSafeInteger(value) && value >= 0 ? value : null;
const order = (a: { id: string }, b: { id: string }) => BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0;
const elements = { wands: 'spirit', cups: 'essence', pentacles: 'matter', swords: 'substance' } as const;
export type BoardElement = typeof elements[keyof typeof elements];
export interface BoardPlay { id: string; trick: number; card: string; element?: BoardElement }
export interface BoardRound {
  phase: 'mustering' | 'playing' | 'complete';
  index: string | null;
  trump: string;
  currentTrick: number | null;
  completed: number | null;
  tricksWon: number | null;
  counters: number | null;
  melds: number | null;
  lastPlay?: BoardPlay;
  lastWin?: { id: string; trick: number };
  activity: string;
}

/** Only public observations. No private hands, inferred turns, or simulated winners. */
export function boardRoundForSeat(rows: BoardTables, table: any, seat: any): BoardRound {
  const tableId = id(field(table, 'table_id', 'tableId')), seatId = id(field(seat, 'seat_id', 'seatId'));
  const ready = Array.isArray(rows.melee_play) && Array.isArray(rows.melee_trick);
  const phase = tag(table.state) === 'resolved' ? 'complete' : tag(table.state) === 'mustering' ? 'mustering' : 'playing';
  const validTrick = (row: any) => { const n = field(row, 'trick_number', 'trickNumber'); return Number.isInteger(n) && n >= 1 && n <= 12; };
  const tricks = [...new Map((rows.melee_trick ?? []).filter(row => validTrick(row)
    && id(field(row, 'table_id', 'tableId')) === tableId && id(field(row, 'trick_id', 'trickId')) !== null)
    .map(row => [field(row, 'trick_number', 'trickNumber'), row])).values()];
  // A partial subscription must not jump past missing confirmed tricks.
  let completed = 0;
  while (tricks.some(row => field(row, 'trick_number', 'trickNumber') === completed + 1)) completed++;
  const plays = (rows.melee_play ?? []).filter(row => validTrick(row)
    && id(field(row, 'table_id', 'tableId')) === tableId && id(field(row, 'seat_id', 'seatId')) === seatId
    && id(field(row, 'play_id', 'playId')) !== null).map(row => {
      const suit = tag(row.suit), major = field(row, 'is_major', 'isMajor') === true;
      return { id: id(field(row, 'play_id', 'playId'))!, trick: field(row, 'trick_number', 'trickNumber'),
        card: major ? ARCANA_NAMES[row.rank] ?? `Major ${count(row.rank) ?? '—'}`
          : `${rankName(count(row.rank) ?? '—')} of ${suit ? suit[0].toUpperCase() + suit.slice(1) : 'unknown suit'}`,
        element: major ? undefined : elements[suit as keyof typeof elements] };
    }).sort(order);
  const wins = tricks.filter(row => id(field(row, 'winner_seat', 'winnerSeat')) === seatId)
    .map(row => ({ id: id(field(row, 'trick_id', 'trickId'))!, trick: field(row, 'trick_number', 'trickNumber') }))
    .sort((a,b) => a.trick - b.trick);
  const lastPlay = plays.at(-1), lastWin = wins.at(-1);
  const activity = phase === 'complete' ? 'Last observed · completed round' : phase === 'mustering' ? 'Gathering at table' : !ready ? 'Syncing round…'
    : completed === 12 ? 'Round complete' : lastPlay && lastPlay.trick > completed ? `Played ${lastPlay.card}`
    : lastWin?.trick === completed ? `Won trick ${completed}` : `Ready · trick ${completed + 1}`;
  return { phase: completed === 12 && ready ? 'complete' : phase, index: id(field(table, 'round_index', 'roundIndex')),
    trump: tag(field(table, 'trump_suit', 'trumpSuit')) || 'Unmeasured',
    currentTrick: ready ? Math.min(12, completed + 1) : null, completed: ready ? completed : null,
    tricksWon: ready ? wins.length : null, counters: count(seat.counters), melds: count(field(seat, 'melds_value', 'meldsValue')),
    lastPlay, lastWin, activity };
}

/** Bound reactions to new observations; initial/reconnect snapshots never replay history. */
export function boardReaction(previous: BoardRound | undefined, next: BoardRound, animate: boolean) {
  if (!previous || !animate) return undefined;
  if (next.lastWin && BigInt(next.lastWin.id) > BigInt(previous.lastWin?.id ?? '-1')
    && next.lastWin.trick >= (previous.completed ?? 0)) return { state: 'victory' as const };
  if (next.lastPlay && BigInt(next.lastPlay.id) > BigInt(previous.lastPlay?.id ?? '-1')
    && next.lastPlay.trick > (next.completed ?? 0)) return { state: 'contest-attack' as const, element: next.lastPlay.element };
  return undefined;
}
