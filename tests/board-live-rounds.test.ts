import { describe, expect, test } from 'bun:test';
import { boardLiveRounds } from '../src/lib/agents/board-live-rounds';
import type { BoardTables } from '../src/lib/agents/board-participants';

function fixture(): BoardTables { return {
  melee_table: [{ table_id:'9007199254740993', zone_id:10, state:{ tag:'Seated' }, round_index:'9007199254740995' }],
  melee_seat: [{ seat_id:1, table_id:'9007199254740993', occupant:'0xABC', is_human:true },
    { seat_id:2, table_id:'9007199254740993', occupant:'def', is_human:false }],
  agent_chart:[{ identity:'abc', handle:'Player' }], agent_rating:[],
  melee_play:[{ play_id:'9007199254740998', table_id:'9007199254740993', seat_id:1, trick_number:1 }],
  melee_trick:[],
}; }
describe('public live round listing', () => {
  test('keeps exact IDs and actual human seats without inventing missing profiles or results', () => {
    const [round] = boardLiveRounds(fixture());
    expect(round).toEqual({ tableId:'9007199254740993', zoneId:10, roundIndex:'9007199254740995', phase:'playing',
      seats:[{ seatId:'1',handle:'Player',isHuman:true },{ seatId:'2',handle:'Seat 2',isHuman:false }], completedTricks:0, observedPlays:1 });
  });
  test('counts a contiguous confirmed prefix and unique public play IDs for this table only', () => {
    const rows = fixture();
    rows.melee_play!.push({ ...rows.melee_play![0] }, { ...rows.melee_play![0], play_id:2, seat_id:99 },
      { ...rows.melee_play![0], play_id:3, table_id:8 });
    rows.melee_trick = [1,3].map(n => ({ trick_id:n, table_id:'9007199254740993', trick_number:n, winner_seat:1 }));
    rows.melee_trick.push({ trick_id:2, table_id:'9007199254740993', trick_number:2, winner_seat:99 });
    expect(boardLiveRounds(rows)[0]).toMatchObject({ completedTricks:1, observedPlays:1 });
    rows.melee_trick[2].winner_seat = 2;
    expect(boardLiveRounds(rows)[0].completedTricks).toBe(3);
  });
  test('retains the resolved table for handoff and excludes unsafe or unrelated rows', () => {
    const rows = fixture(); rows.melee_table[0].state = 'Resolved';
    rows.melee_table.push({ table_id:9,zone_id:0,state:'Mustering' }, { table_id:10,zone_id:0,state:'Cancelled' },
      { table_id:9007199254740994,zone_id:2,state:'Seated' }, { table_id:11,zone_id:12,state:'Seated' });
    expect(boardLiveRounds(rows).map(row => [row.tableId,row.phase])).toEqual([['9007199254740993','complete'],['9','mustering']]);
  });
});
