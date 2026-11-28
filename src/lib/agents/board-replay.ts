import { resolveBoardParticipants, type BoardParticipant, type BoardTables } from './board-participants';

type Row = Record<string, any>;
const field = (row: Row, snake: string, camel: string) => row[snake] ?? row[camel];
const id = (value: any): string | null => typeof value === 'number' && !Number.isSafeInteger(value) ? null
  : /^(0|[1-9][0-9]*)$/.test(String(value)) ? String(value) : null;
const tag = (value: any): string => String(value?.tag ?? (typeof value === 'object' && value ? Object.keys(value)[0] : value) ?? '').toLowerCase();
const counter = (value: any) => Number.isSafeInteger(value) && value >= 0;
type ReplayEvent = { kind: 'play' | 'trick'; row: Row };

export interface BoardReplay {
  tableId: string;
  zoneId: number;
  roundIndex: string | null;
  recordedAt: string;
  participants: BoardParticipant[];
  rows: BoardTables;
  events: ReplayEvent[];
}

/** Select one immutable recording instead of substituting a newer match. */
export function boardReplayByTable(rows: BoardTables, tableId: string): BoardReplay | undefined {
  if (id(tableId) === null) return;
  return latestBoardReplay({ ...rows,
    melee_table: rows.melee_table.filter(table => id(field(table, 'table_id', 'tableId')) === tableId),
  });
}

/** A complete, public, all-historical round only. Never substitutes for live seats. */
export function latestBoardReplay(rows: BoardTables): BoardReplay | undefined {
  if (!rows.melee_play || !rows.melee_trick) return;
  const candidates = rows.melee_table.filter(table => tag(table.state) === 'resolved' && id(field(table, 'table_id', 'tableId')) !== null)
    .sort((a,b) => BigInt(field(a, 'table_id', 'tableId')) > BigInt(field(b, 'table_id', 'tableId')) ? -1 : 1);
  for (const table of candidates) {
    const tableId = id(field(table, 'table_id', 'tableId'))!;
    const belongs = (row: Row) => id(field(row, 'table_id', 'tableId')) === tableId;
    const seats = rows.melee_seat.filter(belongs);
    const declaredCount = field(table, 'seat_count', 'seatCount');
    if (seats.length < 2 || seats.length > 6 || declaredCount !== seats.length
      || seats.some(seat => field(seat, 'is_human', 'isHuman') !== false || !counter(seat.score) || !counter(seat.counters))) continue;
    const seatIds = new Set(seats.map(seat => id(field(seat, 'seat_id', 'seatId'))));
    if (seatIds.has(null) || seatIds.size !== seats.length) continue;
    const plays = rows.melee_play.filter(belongs), tricks = rows.melee_trick.filter(belongs);
    if (plays.length !== seats.length * 12 || tricks.length !== 12) continue;
    const playIds = plays.map(play => id(field(play, 'play_id', 'playId')));
    const trickIds = tricks.map(trick => id(field(trick, 'trick_id', 'trickId')));
    if (playIds.includes(null) || new Set(playIds).size !== plays.length || trickIds.includes(null) || new Set(trickIds).size !== 12) continue;
    const events: ReplayEvent[] = [];
    let valid = true, previousPlay = -1n;
    for (let n = 1; n <= 12; n++) {
      const trick = tricks.filter(row => field(row, 'trick_number', 'trickNumber') === n);
      const cards = plays.filter(row => field(row, 'trick_number', 'trickNumber') === n)
        .sort((a,b) => BigInt(field(a, 'play_id', 'playId')) < BigInt(field(b, 'play_id', 'playId')) ? -1 : 1);
      if (trick.length !== 1 || cards.length !== seats.length || !counter(trick[0].counters)
        || !seatIds.has(id(field(trick[0], 'winner_seat', 'winnerSeat')))
        || new Set(cards.map(card => id(field(card, 'seat_id', 'seatId')))).size !== seats.length) { valid = false; break; }
      for (const card of cards) {
        const playId = BigInt(field(card, 'play_id', 'playId'));
        const major = field(card, 'is_major', 'isMajor');
        if (!seatIds.has(id(field(card, 'seat_id', 'seatId'))) || playId <= previousPlay
          || typeof major !== 'boolean' || !Number.isInteger(card.rank) || card.rank < (major ? 0 : 1) || card.rank > (major ? 21 : 14)
          || !['wands', 'cups', 'swords', 'pentacles'].includes(tag(card.suit))) { valid = false; break; }
        previousPlay = playId;
        events.push({ kind: 'play', row: { ...card } });
      }
      if (!valid) break;
      events.push({ kind: 'trick', row: { ...trick[0] } });
    }
    if (!valid) continue;
    // This isolated projection reuses identity/rating joins; the subscription's
    // resolved table and live participant array remain untouched.
    const snapshot: BoardTables = { melee_table: [{ ...table, state: 'Seated' }], melee_seat: seats.map(seat => ({ ...seat })),
      agent_chart: rows.agent_chart.map(row => ({ ...row })), agent_rating: rows.agent_rating.map(row => ({ ...row })), melee_play: [], melee_trick: [] };
    const participants = resolveBoardParticipants(snapshot);
    if (participants.length !== seats.length) continue;
    const timestamp = field(table, 'resolved_at', 'resolvedAt');
    const micros = timestamp?.__timestamp_micros_since_unix_epoch__ ?? timestamp?.microsSinceUnixEpoch ?? timestamp;
    const ms = micros == null ? NaN : Number(micros) / 1000;
    const date = new Date(ms);
    const recordedAt = Number.isFinite(date.getTime()) ? `${date.toISOString().slice(0,16).replace('T',' ')} UTC` : 'Time unavailable';
    return { tableId, zoneId: participants[0].zoneId, roundIndex: id(field(table, 'round_index', 'roundIndex')), recordedAt, participants, rows: snapshot, events };
  }
}

/** A seek reconstructs public observations, never plays cards or modifies game rows. */
export function boardReplayFrame(replay: BoardReplay, cursor: number): { participants: BoardParticipant[]; description: string; cursor: number } {
  cursor = Number.isFinite(cursor) ? Math.max(0, Math.min(replay.events.length, Math.floor(cursor))) : 0;
  const seen = replay.events.slice(0, cursor);
  const done = cursor === replay.events.length;
  const snapshot: BoardTables = { ...replay.rows,
    melee_play: seen.filter(e => e.kind === 'play').map(e => e.row),
    melee_trick: seen.filter(e => e.kind === 'trick').map(e => e.row),
    // Public tricks omit inverted Excuse counter awards. Do not invent interim totals.
    melee_seat: replay.rows.melee_seat.map(seat => ({ ...seat, score: done ? seat.score : undefined, counters: done ? seat.counters : undefined })),
  };
  const participants = resolveBoardParticipants(snapshot);
  const last = seen.at(-1);
  let description = 'Ready to replay · final scores appear at the end';
  if (last) {
    const seatId = id(last.kind === 'play' ? field(last.row, 'seat_id', 'seatId') : field(last.row, 'winner_seat', 'winnerSeat'));
    const participant = participants.find(p => p.seatId === seatId)!;
    description = last.kind === 'play' ? `${participant.payload.handle} played ${participant.round.lastPlay!.card}`
      : `${participant.payload.handle} won trick ${field(last.row, 'trick_number', 'trickNumber')}${done ? ' · Replay complete' : ''}`;
  }
  return { participants, description, cursor };
}
