import { describe, expect, test } from 'bun:test';
import { latestBoardReplay, boardReplayFrame } from '../src/lib/agents/board-replay';
import { resolveBoardParticipants, type BoardTables } from '../src/lib/agents/board-participants';
import { boardReaction } from '../src/lib/agents/board-melee';
import { HISTORICAL_AGENTS } from '../src/alchm-chart/historical-agents.js';

function history(): BoardTables {
  const tableId = '9007199254740993';
  return {
    melee_table: [{ table_id: tableId, zone_id: 2, round_index: 7, state: 'Resolved', seat_count: 2, trump_suit: 'Wands',
      resolved_at: { microsSinceUnixEpoch: 1794895200000000 } }],
    melee_seat: HISTORICAL_AGENTS.slice(0,2).map((a: any,i: number) => ({ seat_id: String(i + 1), table_id: tableId, occupant: `npc-${i}`,
      is_human: false, faction: a.faction, counters: i ? 0 : 60, score: i ? 5 : 70, melds_value: i ? 5 : 10 })),
    agent_chart: HISTORICAL_AGENTS.slice(0,2).map((a: any,i: number) => ({ identity: `npc-${i}`, handle: a.handle })), agent_rating: [],
    melee_play: Array.from({length:24}, (_, i) => ({ play_id: String(9007199254740993n + BigInt(i)), table_id: tableId, seat_id: String(i%2 + 1),
      trick_number: Math.floor(i/2) + 1, is_major: false, suit: 'Wands', rank: Math.floor(i/2) + 1 })).reverse(),
    melee_trick: Array.from({length:12}, (_, i) => ({ trick_id: String(i+1), table_id: tableId, trick_number: i+1, winner_seat: '1', counters: 5 })).reverse(),
  };
}

describe('Recorded board rounds', () => {
  test('replays every public play in order, then its confirmed trick, without reviving live seats', () => {
    const data = history(), before = JSON.stringify(data), replay = latestBoardReplay(data)!;
    expect(replay.tableId).toBe('9007199254740993'); expect(replay.events).toHaveLength(36);
    expect(replay.recordedAt).toBe('2026-11-17 06:00 UTC');
    expect(resolveBoardParticipants(data)).toEqual([]);
    let frame = boardReplayFrame(replay,0);
    expect(frame.participants.map(p => p.score)).toEqual([null,null]);
    for (let cursor=1;cursor<=36;cursor++) {
      const next = boardReplayFrame(replay,cursor);
      expect(next.participants).toHaveLength(2);
      expect(next.participants[0].zoneId).toBe(2);
      expect(next.participants[0].round.completed).toBe(Math.floor(cursor/3));
      if (cursor%3 === 1) expect(boardReaction(frame.participants[0].round,next.participants[0].round,true)?.state).toBe('contest-attack');
      if (cursor%3 === 0) expect(boardReaction(frame.participants[0].round,next.participants[0].round,true)?.state).toBe('victory');
      frame = next;
    }
    expect(frame.participants.map(p => p.score)).toEqual([70,5]);
    expect(frame.participants[0].round.counters).toBe(60);
    expect(frame.description).toContain('Replay complete');
    expect(boardReplayFrame(replay,-1).cursor).toBe(0);
    expect(boardReplayFrame(replay,NaN).cursor).toBe(0);
    expect(boardReplayFrame(replay,Infinity).cursor).toBe(0);
    expect(boardReplayFrame(replay,100).cursor).toBe(36);
    expect(boardReplayFrame(replay,2).participants[0].score).toBeNull();
    expect(JSON.stringify(data)).toBe(before);
  });

  test('does not invent missing observations, human likenesses, scores or a partial replay', () => {
    const invalid = [
      (r: BoardTables) => { r.melee_play = undefined; },
      (r: BoardTables) => { r.melee_play!.pop(); },
      (r: BoardTables) => { r.melee_trick!.pop(); },
      (r: BoardTables) => { r.melee_table[0].state = 'Seated'; },
      (r: BoardTables) => { r.melee_table[0].seat_count = 3; },
      (r: BoardTables) => { r.melee_seat[0].is_human = true; },
      (r: BoardTables) => { r.melee_seat[0].score = undefined; },
      (r: BoardTables) => { r.agent_chart[0].handle = 'Unknown'; },
      (r: BoardTables) => { r.melee_trick![0].winner_seat = '404'; },
      (r: BoardTables) => { r.melee_play![0].seat_id = '404'; },
      (r: BoardTables) => { r.melee_play![0].play_id = r.melee_play![1].play_id; },
      (r: BoardTables) => { r.melee_play![0].rank = 99; },
    ];
    for (const mutate of invalid) { const data = history(); mutate(data); expect(latestBoardReplay(data)).toBeUndefined(); }
  });

  test('supports SDK rows, chooses the newest complete recording and freezes public history', () => {
    const data = history();
    data.melee_table.push({ ...data.melee_table[0], table_id:'9007199254740994' }); // incomplete newer table
    const camel = (row: any) => Object.fromEntries(Object.entries(row).map(([k,v]) => [k.replace(/_([a-z])/g, (_,c) => c.toUpperCase()),v]));
    const converted = Object.fromEntries(Object.entries(data).map(([k,v]) => [k, v!.map(camel)])) as BoardTables;
    converted.melee_table[0].state = {tag:'Resolved'};
    const replay = latestBoardReplay(converted)!;
    expect(replay.tableId).toBe('9007199254740993');
    converted.melee_play![0].rank = 14;
    converted.melee_seat[0].score = 999;
    converted.agent_chart[0].handle = 'Changed after the replay began';
    converted.melee_trick = [];
    expect(boardReplayFrame(replay,36).participants[0].score).toBe(70);
    expect(boardReplayFrame(replay,36).participants[0].round.completed).toBe(12);
  });
});
