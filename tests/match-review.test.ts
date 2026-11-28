import { describe, expect, test } from 'bun:test';
import { MatchReviewFeed, MatchReviewError, MATCH_REPLAY_RETENTION_MS, parseMatchRecording, parseMatchIndexRows, parseMatchReward,
  matchLearningEvents, matchTrickReviews, type MatchRecording, type MatchReviewState } from '../src/lib/agents/match-review';
import { boardReplayByTable, boardReplayFrame } from '../src/lib/agents/board-replay';
import { HISTORICAL_AGENTS } from '../src/alchm-chart/historical-agents.js';

function recording(): MatchRecording {
  const tableId = '9007199254740993';
  const seats = HISTORICAL_AGENTS.slice(0, 2).map((agent: any, index: number) => ({ seatId: String(index + 1),
    handle: agent.handle, faction: agent.faction, isHuman: false, score: index ? 5 : 70,
    counters: index ? 0 : 60, melds: index ? 5 : 10, tricksWon: index ? 0 : 12, controlDelta: index ? -40 : 100 }));
  return { version: 1, result: { tableId, zoneId: 2, roundIndex: '7', resolvedAtMicros: String(Date.now() * 1000),
    trumpSuit: 'wands', winnerSeatId: '1', winnerHandle: seats[0].handle, winningScore: 70, isVoid: false,
    seatCount: 2, tricksPlayed: 12, captured: false, zoneOwnerBefore: 5, zoneOwnerAfter: 5,
    zoneControlBefore: 200, zoneControlAfter: 300, winnerEsms: 1.25, replayAvailable: true, seats }, rows: {
      melee_table: [{ table_id: tableId, zone_id: 2, round_index: '7', state: 'Resolved', seat_count: 2, trump_suit: 'wands' }],
      melee_seat: seats.map((seat, index) => ({ seat_id: seat.seatId, table_id: tableId, occupant: `npc-${index}`,
        is_human: false, faction: seat.faction, score: seat.score, counters: seat.counters, melds_value: seat.melds })),
      agent_chart: seats.map((seat, index) => ({ identity: `npc-${index}`, handle: seat.handle })), agent_rating: [],
      melee_play: Array.from({ length: 24 }, (_, index) => ({ play_id: String(9007199254740993n + BigInt(index)),
        table_id: tableId, seat_id: String(index % 2 + 1), trick_number: Math.floor(index / 2) + 1,
        is_major: false, rank: Math.floor(index / 2) + 1, suit: 'wands' })),
      melee_trick: Array.from({ length: 12 }, (_, index) => ({ trick_id: String(index + 1), table_id: tableId,
        trick_number: index + 1, winner_seat: '1', counters: 5 })),
    } };
}

function partialRecording(isVoid = false): MatchRecording {
  const match = recording(), rows = match.rows!;
  match.rows = null; match.observations = rows;
  Object.assign(match.result, { replayAvailable: false, recordingState: 'partial',
    recordedPlays: 5, recordedTricks: 2, tricksPlayed: 2, isVoid });
  if (isVoid) Object.assign(match.result, { winnerSeatId: null, winnerHandle: null, winningScore: null });
  rows.melee_play = rows.melee_play!.filter(play => play.trick_number <= 2 || play.trick_number === 3 && play.seat_id === '1');
  rows.melee_trick = rows.melee_trick!.slice(0, 2);
  Object.assign(rows.melee_play[0], { inverted: true, counter_value: 5 });
  Object.assign(rows.melee_play.at(-1)!, { inverted: false, counter_value: 0 });
  Object.assign(rows.melee_trick[0], { leader_seat: '1', led_suit: 'wands', excuse_counters: 0, final_trick_bonus: 0 });
  return match;
}

describe('Shared match review', () => {
  test('keeps four-resource allocations distinct from actual rounded pool credits', () => {
    const input = recording();
    input.result.reward = { status: 'credited', allocated: { essence: 1.825, spirit: 1.825, matter: 1.525, substance: 1.825 },
      credited: { essence: 1.8, spirit: 1.8, matter: 1.5, substance: 1.8 }, total: 7, creditedTotal: 6.9 };
    const parsed = parseMatchRecording(JSON.stringify(input));
    expect(parsed.result.reward?.credited).toEqual({ essence: 1.8, spirit: 1.8, matter: 1.5, substance: 1.8 });
    expect(parsed.result.reward?.total).toBe(7);
    expect(parsed.result.reward?.creditedTotal).toBe(6.9);
    expect(() => parseMatchReward({ ...input.result.reward, creditedTotal: 7 })).toThrow(MatchReviewError);
    expect(() => parseMatchReward({ ...input.result.reward, credited: { ...input.result.reward.credited, matter: -1 } })).toThrow(MatchReviewError);
  });
  test('opens an exact past match and exposes recorded learning events without altering live data', () => {
    const input = recording(), original = JSON.stringify(input);
    const match = parseMatchRecording(original);
    const replay = boardReplayByTable(match.rows!, match.result.tableId)!;
    expect(replay.tableId).toBe('9007199254740993');
    expect(replay.events).toHaveLength(36);
    const events = matchLearningEvents(match);
    expect(events).toHaveLength(36);
    expect(events[0].description).toContain(`${input.result.seats[0].handle} played Ace of wands`);
    expect(events[2].description).toContain('won trick 1 (5 counters). Trump: wands');
    expect(events.at(-1)!.trick).toBe(12);
    match.rows!.melee_play![0].rank = 14;
    expect(JSON.stringify(input)).toBe(original);
  });

  test('keeps result-only and mixed-human match records honest', () => {
    const resultOnly = recording();
    resultOnly.result.replayAvailable = false; resultOnly.rows = null;
    expect(parseMatchRecording(JSON.stringify(resultOnly)).rows).toBeNull();
    expect(matchLearningEvents(resultOnly)).toEqual([]);
    const mixed = recording();
    mixed.result.seats[0].isHuman = true;
    mixed.rows!.melee_seat[0].is_human = true;
    const parsed = parseMatchRecording(JSON.stringify(mixed));
    expect(matchLearningEvents(parsed)).toHaveLength(36);
    expect(boardReplayByTable(parsed.rows!, parsed.result.tableId)).toBeUndefined();
  });

  test('groups every trick in exact card order with authoritative outcomes and replay positions', () => {
    const input = recording();
    input.rows!.melee_play!.reverse();
    Object.assign(input.rows!.melee_trick![0], { leader_seat: '1', led_suit: 'wands', excuse_seat: '2' });
    const tricks = matchTrickReviews(parseMatchRecording(JSON.stringify(input)));
    expect(tricks).toHaveLength(12);
    expect(tricks[0]).toMatchObject({ number: 1, leader: input.result.seats[0].handle, ledSuit: 'wands',
      winner: input.result.seats[0].handle, counters: 5, excuse: input.result.seats[1].handle, replayPosition: 1 });
    expect(tricks[0].plays.map(play => play.handle)).toEqual(input.result.seats.map(seat => seat.handle));
    expect(tricks[0].plays[0]).toMatchObject({ card: 'Ace of wands', trump: true, winner: true, major: false });
    const replay = boardReplayByTable(input.rows!, input.result.tableId)!;
    for (const trick of tricks) {
      expect(trick.replayPosition).not.toBeNull();
      const event = replay.events[trick.replayPosition! - 1];
      expect(event.kind).toBe('play');
      expect(event.row.trick_number).toBe(trick.number);
      expect(boardReplayFrame(replay, trick.replayPosition!).description).toContain('played');
    }
    input.result.replayAvailable = false; input.rows = null;
    expect(matchTrickReviews(input)).toEqual([]);
  });

  test('retains partial and void observations without inventing unplayed tricks or an unfinished winner', () => {
    for (const isVoid of [false, true]) {
      const input = partialRecording(isVoid), original = JSON.stringify(input);
      const match = parseMatchRecording(original);
      expect(match.rows).toBeNull();
      expect(match.result).toMatchObject({ recordingState: 'partial', recordedPlays: 5, recordedTricks: 2, isVoid });
      const tricks = matchTrickReviews(match);
      expect(tricks.map(trick => trick.number)).toEqual([1, 2, 3]);
      expect(tricks[0]).toMatchObject({ status: 'complete', winner: input.result.seats[0].handle,
        counters: 5, excuseCounters: 0, finalTrickBonus: 0, replayPosition: null });
      expect(tricks[0].plays[0]).toMatchObject({ inverted: true, counters: 5 });
      expect(tricks[0].plays[1]).toMatchObject({ inverted: null, counters: null });
      expect(tricks[2]).toMatchObject({ status: 'in-progress', winner: null, counters: null,
        excuse: null, excuseCounters: null, finalTrickBonus: null, replayPosition: null });
      expect(tricks[2].plays).toHaveLength(1);
      expect(tricks[2].plays[0]).toMatchObject({ winner: false, inverted: false, counters: 0 });
      const events = matchLearningEvents(match);
      expect(events).toHaveLength(7);
      expect(events[0].description).toContain('(inverted) (5 counters)');
      expect(events.filter(event => event.kind === 'trick')).toHaveLength(2);
      expect(events.at(-1)).toMatchObject({ kind: 'play', trick: 3 });
      match.observations!.melee_play![0].rank = 14;
      expect(JSON.stringify(input)).toBe(original);
    }
  });

  test('preserves optional legacy details and uses map jump positions only for complete eligible agent rounds', () => {
    const legacy = parseMatchRecording(JSON.stringify(recording()));
    expect(legacy.result.recordingState).toBeUndefined();
    const tricks = matchTrickReviews(legacy);
    expect(tricks).toHaveLength(12);
    expect(tricks[0]).toMatchObject({ status: 'complete', excuseCounters: null, finalTrickBonus: null, replayPosition: 1 });
    expect(tricks[11].finalTrickBonus).toBeNull();
    expect(tricks[0].plays[0]).toMatchObject({ inverted: null, counters: null });
    legacy.result.seats[0].isHuman = true; legacy.rows!.melee_seat[0].is_human = true;
    expect(matchTrickReviews(legacy).every(trick => trick.replayPosition === null)).toBe(true);
    const modern = recording();
    Object.assign(modern.result, { recordingState: 'complete', recordedPlays: 24, recordedTricks: 12 });
    Object.assign(modern.rows!.melee_trick![11], { excuse_counters: 5, final_trick_bonus: 10 });
    expect(matchTrickReviews(parseMatchRecording(JSON.stringify(modern)))[11]).toMatchObject({ excuseCounters: 5, finalTrickBonus: 10 });
  });

  test('rejects partial count mismatches, unsafe IDs, invalid annotations and ambiguous joins', () => {
    const invalid = [
      (match: MatchRecording) => { match.result.recordedPlays = 4; },
      (match: MatchRecording) => { match.result.recordedTricks = 1; },
      (match: MatchRecording) => { match.result.recordingState = 'complete'; },
      (match: MatchRecording) => { delete match.observations; },
      (match: MatchRecording) => { match.observations!.melee_play![0].play_id = 9007199254740992; },
      (match: MatchRecording) => { match.observations!.melee_play![0].card_id = 9007199254740992; },
      (match: MatchRecording) => { match.observations!.melee_play![0].table_id = 9007199254740992; },
      (match: MatchRecording) => { match.observations!.melee_play![0].seat_id = '404'; },
      (match: MatchRecording) => { match.observations!.melee_play![1].seat_id = '1'; },
      (match: MatchRecording) => { match.observations!.melee_trick![0].leader_seat = '404'; },
      (match: MatchRecording) => { match.observations!.melee_trick![0].excuse_seat = '404'; },
      (match: MatchRecording) => { match.observations!.melee_trick![1].trick_number = 1; },
      (match: MatchRecording) => { match.observations!.melee_play![4].trick_number = 4; },
      (match: MatchRecording) => { match.observations!.melee_play![0].inverted = 'true'; },
      (match: MatchRecording) => { match.observations!.melee_play![0].counter_value = -1; },
      (match: MatchRecording) => { match.observations!.melee_trick![0].final_trick_bonus = 10; },
      (match: MatchRecording) => { match.observations!.melee_table[0].round_index = '99'; },
      (match: MatchRecording) => { match.observations!.agent_chart[0] = null as any; },
    ];
    for (const mutate of invalid) {
      const match = partialRecording(); mutate(match);
      expect(() => parseMatchRecording(JSON.stringify(match))).toThrow(MatchReviewError);
    }
  });

  test('rejects missing, duplicate or cross-match plays and inconsistent recorded winners', () => {
    const invalid = [
      (match: MatchRecording) => { match.rows!.melee_play!.pop(); },
      (match: MatchRecording) => { match.rows!.melee_play![0].play_id = match.rows!.melee_play![1].play_id; },
      (match: MatchRecording) => { match.rows!.melee_play![0].table_id = '404'; },
      (match: MatchRecording) => { match.rows!.melee_trick![0].winner_seat = '404'; },
      (match: MatchRecording) => { match.result.winningScore = 999; },
    ];
    for (const mutate of invalid) {
      const match = recording(); mutate(match);
      expect(() => parseMatchRecording(JSON.stringify(match))).toThrow(MatchReviewError);
    }
  });

  test('lists all zones newest first, keeping exact IDs and excluding expired records', () => {
    const now = Date.now(), first = recording().result, second = structuredClone(first), expired = structuredClone(first);
    first.resolvedAtMicros = String(now * 1000);
    second.tableId = '9007199254740994'; second.zoneId = 3; second.resolvedAtMicros = String((now - 1000) * 1000);
    expired.tableId = '42'; expired.resolvedAtMicros = String((now - MATCH_REPLAY_RETENTION_MS - 1) * 1000);
    const index = [{ zone_id: 2, matches_json: JSON.stringify([expired, first]) }, { zoneId: 3, matchesJson: JSON.stringify([second]) }];
    expect(parseMatchIndexRows(index, now).map(match => match.tableId)).toEqual([first.tableId, second.tableId]);
    expect(() => parseMatchIndexRows([{ zone_id: 0, matches_json: JSON.stringify([first]) }], now)).toThrow();
  });

  test('loads shared records by exact ID, validates links, and cleans up subscriptions', async () => {
    const states: MatchReviewState[] = [], queries: string[] = [];
    const listeners = new Map<string, Function>();
    const saved = recording();
    const client = { conn: {}, isLive: true, subscribe: (table: string, callback: Function) => {
      listeners.set(table, callback); return () => listeners.delete(table);
    }, query: async (sql: string) => {
      queries.push(sql);
      return sql.includes('melee_replay_index') ? [{ zone_id: 2, matches_json: JSON.stringify([saved.result]) }]
        : [{ replay_json: JSON.stringify(saved) }];
    } };
    const feed = new MatchReviewFeed(client, state => states.push(state));
    await feed.refresh();
    expect(states.at(-1)!.source).toBe('ready');
    expect(states.at(-1)!.matches[0].tableId).toBe(saved.result.tableId);
    expect((await feed.loadMatch(saved.result.tableId, saved.result.resolvedAtMicros)).result.winningScore).toBe(70);
    expect(queries.at(-1)).toBe('SELECT * FROM melee_replay WHERE table_id = 9007199254740993');
    await expect(feed.loadMatch('1; DELETE FROM melee_result')).rejects.toMatchObject({ code: 'invalid' });
    await expect(feed.loadMatch(saved.result.tableId, String(Number(saved.result.resolvedAtMicros) - 1000))).rejects.toMatchObject({ code: 'not-found' });
    await expect(feed.loadMatch(saved.result.tableId, String((Date.now() - MATCH_REPLAY_RETENTION_MS - 1) * 1000))).rejects.toMatchObject({ code: 'expired' });
    feed.destroy();
    expect(listeners.size).toBe(0);
  });

  test('ignores an older query when a newer live history snapshot arrives', async () => {
    let resolve!: (rows: any[]) => void, update!: (rows: any[]) => void;
    const states: MatchReviewState[] = [], saved = recording();
    const feed = new MatchReviewFeed({ conn: {}, subscribe: (_table: string, callback: any) => { update = callback; },
      query: () => new Promise<any[]>(done => { resolve = done; }) }, state => states.push(state));
    const refresh = feed.refresh();
    update([{ zone_id: 2, matches_json: JSON.stringify([saved.result]) }]);
    resolve([]); await refresh;
    expect(states.at(-1)!.matches[0].tableId).toBe(saved.result.tableId);
    feed.destroy();
  });

  test('retries shared history on live status without querying offline or accepting a stale connection response', async () => {
    const states: MatchReviewState[] = [], pending: Array<(rows: any[]) => void> = [];
    const saved = recording();
    let status!: () => void, queries = 0, stopped = false;
    const client = { conn: {}, isLive: true, subscribe: () => () => {},
      onStatus: (callback: () => void) => { status = callback; return () => { stopped = true; }; },
      query: () => { queries++; return new Promise<any[]>(resolve => pending.push(resolve)); } };
    const feed = new MatchReviewFeed(client, state => states.push(state));
    const old = feed.refresh();
    client.isLive = false; status();
    await feed.refresh();
    expect(queries).toBe(1); expect(states.at(-1)!.source).toBe('offline');
    client.conn = {}; client.isLive = true; status();
    expect(queries).toBe(2); expect(states.at(-1)!.source).toBe('loading');
    pending[1]([{ zone_id: 2, matches_json: JSON.stringify([saved.result]) }]);
    await Promise.resolve(); await Promise.resolve();
    expect(states.at(-1)!.source).toBe('ready');
    pending[0]([]); await old;
    expect(states.at(-1)!.matches[0].tableId).toBe(saved.result.tableId);
    feed.destroy(); expect(stopped).toBe(true);
    status(); expect(queries).toBe(2);
  });

  test('a server-unavailable history read recovers automatically after reconnection', async () => {
    const states: MatchReviewState[] = [], saved = recording();
    let status!: () => void, calls = 0;
    const client = { conn: {}, isLive: true, onStatus: (callback: () => void) => { status = callback; },
      query: async () => { if (++calls === 1) throw new Error('old module'); return [{ zone_id: 2, matches_json: JSON.stringify([saved.result]) }]; } };
    const feed = new MatchReviewFeed(client, state => states.push(state));
    await feed.refresh(); expect(states.at(-1)!.source).toBe('unavailable');
    client.conn = {}; status();
    await Promise.resolve(); await Promise.resolve();
    expect(calls).toBe(2); expect(states.at(-1)!.source).toBe('ready');
    feed.destroy();
  });
});
