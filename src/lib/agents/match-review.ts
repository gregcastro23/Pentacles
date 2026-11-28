import type { BoardTables } from './board-participants';
import { boardReplayByTable } from './board-replay';
import { ARCANA_NAMES, rankName } from '../../alchm-chart/deck.js';

export const MATCH_REPLAY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
type Row = Record<string, any>;
export interface EsmsAmounts { essence: number; spirit: number; matter: number; substance: number }
export interface MatchReward {
  status: 'credited' | 'no-chart' | 'void'; allocated: EsmsAmounts; credited: EsmsAmounts;
  total: number; creditedTotal: number;
}
export interface MatchSeat {
  seatId: string; handle: string; faction: number; isHuman: boolean;
  score: number; counters: number; melds: number; tricksWon: number; controlDelta: number;
}
export interface MatchSummary {
  tableId: string; zoneId: number; roundIndex: string; resolvedAtMicros: string;
  trumpSuit: string; winnerSeatId: string | null; winnerHandle: string | null;
  winningScore: number | null; isVoid: boolean; seatCount: number; tricksPlayed: number;
  captured: boolean; zoneOwnerBefore: number | null; zoneOwnerAfter: number | null;
  zoneControlBefore: number; zoneControlAfter: number;
  /** Display units: the server divides its fixed-point reward by 10,000. */
  winnerEsms: number; reward?: MatchReward; replayAvailable: boolean; seats: MatchSeat[];
  recordingState?: 'complete' | 'partial' | 'result-only'; recordedPlays?: number; recordedTricks?: number;
}
export interface MatchRecording { version: 1; result: MatchSummary; rows: BoardTables | null; observations?: BoardTables }
export interface MatchReviewState {
  source: 'loading' | 'ready' | 'offline' | 'unavailable'; matches: MatchSummary[]; error?: string;
}
export class MatchReviewError extends Error {
  constructor(public readonly code: 'unavailable' | 'expired' | 'not-found' | 'invalid' | 'offline', message: string) {
    super(message); this.name = 'MatchReviewError';
  }
}
const object = (value: any): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const field = (row: Row, snake: string, camel: string) => row[snake] ?? row[camel];
const tag = (value: any) => String(value?.tag ?? (object(value) ? Object.keys(value)[0] : value) ?? '').toLowerCase();
const uint = (value: any, max = 65535) => Number.isInteger(value) && value >= 0 && value <= max;
const identifier = (value: any): value is string => typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value)
  && BigInt(value) <= 18446744073709551615n;
const rowId = (value: any): string | undefined => identifier(value) ? value
  : typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : undefined;
const name = (value: any) => typeof value === 'string' && value.length > 0 && value.length <= 120;
const faction = (value: any) => value === null || uint(value, 9);
function requireValue(ok: any): asserts ok {
  if (!ok) throw new MatchReviewError('invalid', 'This match recording is incomplete or invalid.');
}

export function parseMatchReward(input: unknown): MatchReward {
  const p = input as any, axes = ['essence', 'spirit', 'matter', 'substance'] as const;
  const amount = (value: any) => Number.isFinite(value) && value >= 0 && value <= 1717986.918;
  requireValue(object(p) && ['credited', 'no-chart', 'void'].includes(p.status)
    && object(p.allocated) && object(p.credited) && amount(p.total) && amount(p.creditedTotal));
  const allocated = {} as EsmsAmounts, credited = {} as EsmsAmounts;
  for (const axis of axes) {
    requireValue(amount(p.allocated[axis]) && amount(p.credited[axis]) && p.credited[axis] <= p.allocated[axis] + .0001);
    allocated[axis] = p.allocated[axis]; credited[axis] = p.credited[axis];
  }
  requireValue(Math.abs(axes.reduce((sum, axis) => sum + allocated[axis], 0) - p.total) < .00011
    && Math.abs(axes.reduce((sum, axis) => sum + credited[axis], 0) - p.creditedTotal) < .00011);
  if (p.status !== 'credited') requireValue(p.total === 0 && p.creditedTotal === 0);
  return { status: p.status, allocated, credited, total: p.total, creditedTotal: p.creditedTotal };
}

export function parseMatchSummary(input: unknown): MatchSummary {
  const p = input as any;
  requireValue(object(p) && identifier(p.tableId) && uint(p.zoneId, 10) && identifier(p.roundIndex)
    && identifier(p.resolvedAtMicros) && Number(p.resolvedAtMicros) > 0
    && Number.isSafeInteger(Number(p.resolvedAtMicros)) && ['wands', 'cups', 'swords', 'pentacles'].includes(tag(p.trumpSuit))
    && typeof p.isVoid === 'boolean' && uint(p.seatCount, 6) && p.seatCount >= 2 && uint(p.tricksPlayed, 12)
    && typeof p.captured === 'boolean' && faction(p.zoneOwnerBefore) && faction(p.zoneOwnerAfter)
    && Number.isInteger(p.zoneControlBefore) && Math.abs(p.zoneControlBefore) <= 1000
    && Number.isInteger(p.zoneControlAfter) && Math.abs(p.zoneControlAfter) <= 1000
    && Number.isFinite(p.winnerEsms) && p.winnerEsms >= 0 && p.winnerEsms <= 429496.7295
    && typeof p.replayAvailable === 'boolean' && Array.isArray(p.seats) && p.seats.length === p.seatCount);
  const seats: MatchSeat[] = p.seats.map((seat: any) => {
    requireValue(object(seat) && identifier(seat.seatId) && name(seat.handle) && uint(seat.faction, 9)
      && typeof seat.isHuman === 'boolean' && uint(seat.score) && uint(seat.counters) && uint(seat.melds)
      && uint(seat.tricksWon, 12) && Number.isInteger(seat.controlDelta) && Math.abs(seat.controlDelta) <= 10000);
    return { seatId: seat.seatId, handle: seat.handle, faction: seat.faction, isHuman: seat.isHuman,
      score: seat.score, counters: seat.counters, melds: seat.melds, tricksWon: seat.tricksWon, controlDelta: seat.controlDelta };
  });
  requireValue(new Set(seats.map(seat => seat.seatId)).size === seats.length);
  const hasCoverage = p.recordingState !== undefined || p.recordedPlays !== undefined || p.recordedTricks !== undefined;
  if (hasCoverage) {
    requireValue(['complete', 'partial', 'result-only'].includes(p.recordingState)
      && uint(p.recordedPlays, p.seatCount * 12) && uint(p.recordedTricks, 12));
    if (p.recordingState === 'complete') requireValue(p.replayAvailable && !p.isVoid
      && p.recordedPlays === p.seatCount * 12 && p.recordedTricks === 12 && p.tricksPlayed === 12);
    else if (p.recordingState === 'partial') requireValue(!p.replayAvailable
      && p.recordedPlays + p.recordedTricks > 0 && p.recordedTricks === p.tricksPlayed);
    else requireValue(!p.replayAvailable && p.recordedPlays === 0 && p.recordedTricks === 0);
  }
  if (p.isVoid) requireValue(p.winnerSeatId === null && p.winnerHandle === null && p.winningScore === null);
  else {
    const winner = seats.find(seat => seat.seatId === p.winnerSeatId);
    requireValue(winner && winner.handle === p.winnerHandle && winner.score === p.winningScore);
  }
  return { tableId: p.tableId, zoneId: p.zoneId, roundIndex: p.roundIndex, resolvedAtMicros: p.resolvedAtMicros,
    trumpSuit: tag(p.trumpSuit), winnerSeatId: p.winnerSeatId, winnerHandle: p.winnerHandle,
    winningScore: p.winningScore, isVoid: p.isVoid, seatCount: p.seatCount, tricksPlayed: p.tricksPlayed,
    captured: p.captured, zoneOwnerBefore: p.zoneOwnerBefore, zoneOwnerAfter: p.zoneOwnerAfter,
    zoneControlBefore: p.zoneControlBefore, zoneControlAfter: p.zoneControlAfter, winnerEsms: p.winnerEsms,
    ...(hasCoverage ? { recordingState: p.recordingState, recordedPlays: p.recordedPlays, recordedTricks: p.recordedTricks } : {}),
    ...(p.reward === undefined ? {} : { reward: parseMatchReward(p.reward) }), replayAvailable: p.replayAvailable, seats };
}

function parseObservations(rows: any, result: MatchSummary, full: boolean): BoardTables {
  requireValue(object(rows) && Array.isArray(rows.melee_table) && rows.melee_table.length === 1
    && Array.isArray(rows.melee_seat) && rows.melee_seat.length === result.seatCount
    && Array.isArray(rows.melee_play) && rows.melee_play.length <= result.seatCount * 12
    && Array.isArray(rows.melee_trick) && rows.melee_trick.length <= 12
    && Array.isArray(rows.agent_chart) && rows.agent_chart.length <= 6);
  if (full) requireValue(!result.isVoid && result.tricksPlayed === 12
    && rows.melee_play.length === result.seatCount * 12 && rows.melee_trick.length === 12);
  else requireValue(rows.melee_play.length + rows.melee_trick.length > 0 && rows.melee_trick.length === result.tricksPlayed);
  if (result.recordedPlays !== undefined) requireValue(rows.melee_play.length === result.recordedPlays);
  if (result.recordedTricks !== undefined) requireValue(rows.melee_trick.length === result.recordedTricks);
  const belongs = (row: Row) => object(row) && rowId(field(row, 'table_id', 'tableId')) === result.tableId;
  const table = rows.melee_table[0];
  requireValue(rows.agent_chart.every((chart: any) => object(chart)
    && typeof chart.identity === 'string' && chart.identity.length > 0 && chart.identity.length <= 256 && name(chart.handle)));
  requireValue(belongs(table) && field(table, 'zone_id', 'zoneId') === result.zoneId && tag(table.state) === 'resolved');
  for (const [snake, camel, expected] of [['round_index', 'roundIndex', result.roundIndex], ['seat_count', 'seatCount', result.seatCount]] as const) {
    const value = field(table, snake, camel);
    if (value !== undefined) requireValue(snake === 'round_index' ? rowId(value) === expected : value === expected);
  }
  const trump = field(table, 'trump_suit', 'trumpSuit');
  if (trump !== undefined) requireValue(tag(trump) === result.trumpSuit);
  const seatIds = new Set(result.seats.map(seat => seat.seatId));
  requireValue(rows.melee_seat.every((seat: Row) => belongs(seat) && seatIds.has(rowId(field(seat, 'seat_id', 'seatId'))!))
    && new Set(rows.melee_seat.map((seat: Row) => rowId(field(seat, 'seat_id', 'seatId')))).size === result.seatCount);
  const playIds = new Set<string>(), trickIds = new Set<string>();
  const optionalCounter = (value: any) => value == null || uint(value);
  const allPlays = rows.melee_play as Row[], allTricks = rows.melee_trick as Row[];
  requireValue(allPlays.every(play => object(play) && uint(field(play, 'trick_number', 'trickNumber'), 12)
    && field(play, 'trick_number', 'trickNumber') >= 1));
  requireValue(allTricks.every(trick => object(trick) && uint(field(trick, 'trick_number', 'trickNumber'), 12)
    && field(trick, 'trick_number', 'trickNumber') >= 1));
  let previousPlay = -1n;
  for (let trick = 1; trick <= 12; trick++) {
    const plays = allPlays.filter(row => field(row, 'trick_number', 'trickNumber') === trick);
    const winners = allTricks.filter(row => field(row, 'trick_number', 'trickNumber') === trick);
    if (full) requireValue(plays.length === result.seatCount && winners.length === 1);
    else requireValue(winners.length === (trick <= allTricks.length ? 1 : 0)
      && (trick <= allTricks.length + 1 || plays.length === 0));
    const playedSeats = new Set<string>();
    for (const play of plays) {
      const key = rowId(field(play, 'play_id', 'playId')), seatId = rowId(field(play, 'seat_id', 'seatId'));
      const major = field(play, 'is_major', 'isMajor');
      const cardId = field(play, 'card_id', 'cardId'), inverted = play.inverted;
      requireValue(belongs(play) && key !== undefined && seatId !== undefined && !playIds.has(key) && seatIds.has(seatId) && !playedSeats.has(seatId)
        && typeof major === 'boolean' && uint(play.rank, major ? 21 : 14) && (major || play.rank >= 1)
        && ['wands', 'cups', 'swords', 'pentacles'].includes(tag(play.suit))
        && (cardId === undefined || rowId(cardId) !== undefined) && (inverted == null || typeof inverted === 'boolean')
        && optionalCounter(field(play, 'counter_value', 'counterValue')));
      playIds.add(key); playedSeats.add(seatId);
    }
    // Play IDs are the authoritative order across tricks as well as within one.
    for (const play of [...plays].sort((a, b) => BigInt(field(a, 'play_id', 'playId')) < BigInt(field(b, 'play_id', 'playId')) ? -1 : 1)) {
      const id = BigInt(field(play, 'play_id', 'playId')); requireValue(id > previousPlay); previousPlay = id;
    }
    if (winners.length) {
      const winner = winners[0], key = rowId(field(winner, 'trick_id', 'trickId'));
      const winnerSeat = rowId(field(winner, 'winner_seat', 'winnerSeat'));
      const leader = field(winner, 'leader_seat', 'leaderSeat'), excuse = field(winner, 'excuse_seat', 'excuseSeat');
      const led = field(winner, 'led_suit', 'ledSuit'), bonus = field(winner, 'final_trick_bonus', 'finalTrickBonus');
      requireValue(belongs(winner) && key !== undefined && !trickIds.has(key) && winnerSeat !== undefined
        && seatIds.has(winnerSeat) && playedSeats.has(winnerSeat) && uint(winner.counters)
        && (leader == null || seatIds.has(rowId(leader)!)) && (excuse == null || seatIds.has(rowId(excuse)!))
        && (led == null || ['wands', 'cups', 'swords', 'pentacles'].includes(tag(led)))
        && optionalCounter(field(winner, 'excuse_counters', 'excuseCounters'))
        && (bonus == null || bonus === (trick === 12 ? 10 : 0)));
      trickIds.add(key);
    }
  }
  // Select public observations only; private hands and natal/rating fields never enter the review.
  const snapshot: BoardTables = { melee_table: rows.melee_table, melee_seat: rows.melee_seat,
    melee_play: rows.melee_play, melee_trick: rows.melee_trick,
    agent_chart: rows.agent_chart.map((chart: Row) => ({ identity: chart.identity, handle: chart.handle })), agent_rating: [] };
  return structuredClone(snapshot);
}

export function parseMatchRecording(json: string): MatchRecording {
  requireValue(typeof json === 'string' && json.length <= 262144);
  let envelope: any;
  try { envelope = JSON.parse(json); } catch { requireValue(false); }
  requireValue(object(envelope) && envelope.version === 1);
  const result = parseMatchSummary(envelope.result);
  if (result.replayAvailable) {
    requireValue(envelope.observations === undefined);
    return { version: 1, result, rows: parseObservations(envelope.rows, result, true) };
  }
  requireValue(envelope.rows === null);
  if (envelope.observations !== undefined) {
    requireValue(result.recordingState === undefined || result.recordingState === 'partial');
    return { version: 1, result, rows: null, observations: parseObservations(envelope.observations, result, false) };
  }
  requireValue(result.recordingState !== 'partial');
  return { version: 1, result, rows: null };
}

export function parseMatchIndexRows(rows: Row[], now = Date.now()): MatchSummary[] {
  const matches = new Map<string, MatchSummary>();
  requireValue(Array.isArray(rows) && rows.length <= 11);
  for (const row of rows) {
    const json = field(row, 'matches_json', 'matchesJson'), zone = field(row, 'zone_id', 'zoneId');
    requireValue(uint(zone, 10) && typeof json === 'string' && json.length <= 200000);
    let entries: any;
    try { entries = JSON.parse(json); } catch { requireValue(false); }
    requireValue(Array.isArray(entries) && entries.length <= 30);
    for (const entry of entries) {
      const summary = parseMatchSummary(entry), completed = Number(summary.resolvedAtMicros) / 1000;
      requireValue(summary.zoneId === zone);
      if (completed <= now + 60000 && now - completed < MATCH_REPLAY_RETENTION_MS)
        matches.set(`${summary.tableId}:${summary.resolvedAtMicros}`, summary);
    }
  }
  return [...matches.values()].sort((a, b) => Number(b.resolvedAtMicros) - Number(a.resolvedAtMicros)
    || (BigInt(a.tableId) > BigInt(b.tableId) ? -1 : BigInt(a.tableId) < BigInt(b.tableId) ? 1 : 0));
}

export interface MatchLearningEvent { kind: 'play' | 'trick'; trick: number; seatId: string; handle: string; description: string }
export interface MatchTrickReview {
  number: number; status: 'complete' | 'in-progress'; leader: string; ledSuit: string | null;
  winner: string | null; counters: number | null; excuse: string | null;
  excuseCounters: number | null; finalTrickBonus: number | null; replayPosition: number | null;
  plays: Array<{ handle: string; card: string; winner: boolean; trump: boolean; major: boolean;
    inverted: boolean | null; counters: number | null }>;
}
/** Group only observed plays and confirmed outcomes, including an unfinished trick. */
export function matchTrickReviews(recording: MatchRecording): MatchTrickReview[] {
  const rows = recording.rows ?? recording.observations;
  if (!rows) return [];
  const seats = new Map(recording.result.seats.map(seat => [seat.seatId, seat.handle]));
  const replay = recording.rows ? boardReplayByTable(recording.rows, recording.result.tableId) : undefined;
  const numbers = [...new Set([...(rows.melee_play ?? []), ...(rows.melee_trick ?? [])]
    .map(row => field(row, 'trick_number', 'trickNumber')))].sort((a, b) => a - b);
  return numbers.map((number): MatchTrickReview => {
    const plays = rows.melee_play!.filter(row => field(row, 'trick_number', 'trickNumber') === number)
      .sort((a, b) => BigInt(field(a, 'play_id', 'playId')) < BigInt(field(b, 'play_id', 'playId')) ? -1 : 1);
    const trick = rows.melee_trick!.find(row => field(row, 'trick_number', 'trickNumber') === number);
    const winner = trick ? String(field(trick, 'winner_seat', 'winnerSeat')) : null;
    const led = trick ? field(trick, 'led_suit', 'ledSuit') : plays.length && !field(plays[0], 'is_major', 'isMajor') ? plays[0].suit : null;
    const excuse = trick ? field(trick, 'excuse_seat', 'excuseSeat') : null;
    const position = replay?.events.findIndex(event => event.kind === 'play' && field(event.row, 'trick_number', 'trickNumber') === number);
    return { number, status: trick ? 'complete' : 'in-progress',
      leader: (trick ? seats.get(String(field(trick, 'leader_seat', 'leaderSeat'))) : undefined) ?? seats.get(String(field(plays[0], 'seat_id', 'seatId')))!,
      ledSuit: led == null ? null : tag(led), winner: winner == null ? null : seats.get(winner)!, counters: trick?.counters ?? null,
      excuse: excuse == null ? null : seats.get(String(excuse)) ?? null,
      excuseCounters: trick ? field(trick, 'excuse_counters', 'excuseCounters') ?? null : null,
      finalTrickBonus: trick ? field(trick, 'final_trick_bonus', 'finalTrickBonus') ?? null : null,
      replayPosition: position !== undefined && position >= 0 ? position + 1 : null,
      plays: plays.map(play => {
        const major = field(play, 'is_major', 'isMajor');
        return { handle: seats.get(String(field(play, 'seat_id', 'seatId')))!,
          card: major ? ARCANA_NAMES[play.rank] : `${rankName(play.rank)} of ${tag(play.suit)}`,
          winner: String(field(play, 'seat_id', 'seatId')) === winner,
          trump: !major && tag(play.suit) === recording.result.trumpSuit, major,
          inverted: play.inverted ?? null, counters: field(play, 'counter_value', 'counterValue') ?? null };
      }) };
  });
}
/** Explain observations, not an invented account of the agent's private reasoning. */
export function matchLearningEvents(recording: MatchRecording): MatchLearningEvent[] {
  const rows = recording.rows ?? recording.observations;
  if (!rows) return [];
  const events: MatchLearningEvent[] = [];
  const seats = new Map(recording.result.seats.map(seat => [seat.seatId, seat.handle]));
  for (let trick = 1; trick <= 12; trick++) {
    const plays = rows.melee_play!.filter(row => field(row, 'trick_number', 'trickNumber') === trick)
      .sort((a, b) => BigInt(field(a, 'play_id', 'playId')) < BigInt(field(b, 'play_id', 'playId')) ? -1 : 1);
    for (const play of plays) {
      const seatId = String(field(play, 'seat_id', 'seatId')), handle = seats.get(seatId)!;
      const card = field(play, 'is_major', 'isMajor') ? ARCANA_NAMES[play.rank] : `${rankName(play.rank)} of ${tag(play.suit)}`;
      const counters = field(play, 'counter_value', 'counterValue');
      events.push({ kind: 'play', trick, seatId, handle, description: `${handle} played ${card}${play.inverted === true ? ' (inverted)' : ''}${counters == null ? '' : ` (${counters} counters)`} in trick ${trick}.` });
    }
    const winner = rows.melee_trick!.find(row => field(row, 'trick_number', 'trickNumber') === trick);
    if (!winner) continue;
    const seatId = String(field(winner, 'winner_seat', 'winnerSeat')), handle = seats.get(seatId)!;
    events.push({ kind: 'trick', trick, seatId, handle,
      description: `${handle} won trick ${trick} (${winner.counters} counters). Trump: ${recording.result.trumpSuit}.` });
  }
  return events;
}

/** Eleven bounded index rows update live; full logs are fetched only for a selected match. */
export class MatchReviewFeed {
  private stops: Array<() => void> = [];
  private destroyed = false;
  private revision = 0;
  private connection: any;
  private matches: MatchSummary[] = [];
  constructor(private client: any, private changed: (state: MatchReviewState) => void) {
    this.connection = client?.conn;
    this.emit(client ? 'loading' : 'offline');
    const stop = client?.subscribe?.('melee_replay_index', (rows: Row[]) => {
      if (this.destroyed) return;
      this.revision++;
      if (this.connection !== client.conn) { this.connection = client.conn; this.matches = []; }
      if (client.isLive === false) { this.matches = []; this.emit('offline'); return; }
      if (client.isApplied && !client.isApplied('melee_replay_index')) { this.emit('loading'); return; }
      this.accept(rows);
    });
    if (typeof stop === 'function') this.stops.push(stop);
    const statusStop = client?.onStatus?.(() => {
      if (this.destroyed) return;
      this.revision++; this.connection = client.conn; this.matches = [];
      if (client.isLive === false) this.emit('offline');
      else { this.emit('loading'); void this.refresh(); }
    });
    if (typeof statusStop === 'function') this.stops.push(statusStop);
  }
  private emit(source: MatchReviewState['source'], error?: string): void {
    if (!this.destroyed) this.changed({ source, matches: structuredClone(this.matches), ...(error ? { error } : {}) });
  }
  private accept(rows: Row[]): void {
    try { this.matches = parseMatchIndexRows(rows); this.emit('ready'); }
    catch { this.emit('unavailable', 'Shared match history could not be read.'); }
  }
  async refresh(): Promise<void> {
    if (this.destroyed) return;
    if (this.client?.isLive === false) { this.matches = []; this.emit('offline'); return; }
    if (typeof this.client?.query !== 'function') { this.emit(this.client ? 'unavailable' : 'offline'); return; }
    const revision = ++this.revision;
    const connection = this.client.conn;
    this.emit('loading');
    try {
      const rows = await this.client.query('SELECT * FROM melee_replay_index');
      if (!this.destroyed && revision === this.revision && connection === this.client.conn && this.client.isLive !== false) this.accept(rows);
    } catch {
      if (!this.destroyed && revision === this.revision && connection === this.client.conn && this.client.isLive !== false)
        this.emit('unavailable', 'Shared match history is unavailable. The server may need its replay update.');
    }
  }
  async loadMatch(tableId: string, resolvedAtMicros?: string): Promise<MatchRecording> {
    if (!identifier(tableId) || resolvedAtMicros !== undefined && !identifier(resolvedAtMicros))
      throw new MatchReviewError('invalid', 'Invalid match link.');
    if (resolvedAtMicros && Date.now() - Number(resolvedAtMicros) / 1000 >= MATCH_REPLAY_RETENTION_MS)
      throw new MatchReviewError('expired', 'This match recording has expired. Shared replays are kept for seven days.');
    if (this.destroyed || typeof this.client?.query !== 'function') throw new MatchReviewError('unavailable', 'Shared match history is unavailable.');
    const connection = this.client.conn;
    let rows: Row[];
    try { rows = await this.client.query(`SELECT * FROM melee_replay WHERE table_id = ${tableId}`); }
    catch { throw new MatchReviewError('unavailable', 'This match could not be loaded. Try again when connected.'); }
    if (this.destroyed || this.client.conn !== connection)
      throw new MatchReviewError('offline', 'The connection changed. Open the match again.');
    if (!rows.length) throw new MatchReviewError('not-found', 'This match is no longer available. Shared replays are kept for seven days.');
    const recording = parseMatchRecording(field(rows[0], 'replay_json', 'replayJson'));
    if (recording.result.tableId !== tableId || resolvedAtMicros && recording.result.resolvedAtMicros !== resolvedAtMicros)
      throw new MatchReviewError('not-found', 'This match link belongs to a different recording.');
    if (Date.now() - Number(recording.result.resolvedAtMicros) / 1000 >= MATCH_REPLAY_RETENTION_MS)
      throw new MatchReviewError('expired', 'This match recording has expired. Shared replays are kept for seven days.');
    return recording;
  }
  destroy(): void { this.destroyed = true; this.revision++; this.stops.splice(0).forEach(stop => stop()); }
}
