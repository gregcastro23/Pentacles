import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { BoardParticipantFeed, boardViewport, boardSeatDirections, boardNameplateIds, resolveBoardParticipants, type BoardTables } from '../src/lib/agents/board-participants';
import { HISTORICAL_AGENTS } from '../src/alchm-chart/historical-agents.js';
import { ratingFeedStatus } from '../src/lib/agents/agent-rating-feed';
import { boardReaction } from '../src/lib/agents/board-melee';
import { historicalSeatIdentity, FACTION_HEX_COLORS } from '../src/lib/agents/historical-agent-identity.js';
import { HISTORICAL_PORTRAITS } from '../src/lib/agents/historical-portraits';
import { FactionWarInstance } from '../src/alchm-chart/faction-war.js';
import { MeleeTableInstance } from '../src/alchm-chart/melee-table.js';
import { setupVesselDomGlobals } from './helpers/vessel-dom';

const agents = HISTORICAL_AGENTS.slice(0, 5);
function rows(): BoardTables {
  return {
    melee_table: [{ table_id: '9007199254740993', zone_id: 5, state: { Seated: [] } }, { table_id: '9007199254740994', zone_id: 10, state: { tag: 'Mustering' } }],
    melee_seat: agents.map((agent: any, i: number) => ({ seat_id: String(i + 1), table_id: i < 3 ? '9007199254740993' : '9007199254740994',
      occupant: `npc-${i}`, faction: agent.faction, is_human: false, score: i * 10 })),
    agent_chart: agents.map((agent: any, i: number) => ({ identity: `npc-${i}`, handle: agent.handle })), agent_rating: [],
  };
}

describe('Participating historical agents on the game board', () => {
  it('renders every actual NPC seat, including multiple agents at one zone, without requiring ownership', () => {
    const participants = resolveBoardParticipants(rows());
    expect(participants).toHaveLength(5);
    expect(participants.map(p => p.zoneId)).toEqual([5, 5, 5, 10, 10]);
    expect(participants.map(p => p.payload.key)).toEqual(agents.map((a: any) => a.key));
    expect(new Set(participants.map(p => p.id)).size).toBe(5);
    expect(participants.every(p => ratingFeedStatus(p.payload) === 'pending')).toBe(true);
  });

  it('does not populate owned zones or unseated roster entries with representatives', () => {
    const data = rows(); data.melee_seat = [];
    expect(resolveBoardParticipants(data)).toEqual([]);
  });

  it('keeps all 66 seats across eleven full tables, with no faction or per-zone representative cap', () => {
    const data: BoardTables = {
      melee_table: Array.from({ length: 11 }, (_, zone_id) => ({ table_id: zone_id + 1, zone_id, state: 'Seated' })),
      melee_seat: HISTORICAL_AGENTS.slice(0, 66).map((a: any, i: number) => ({
        seat_id: i + 1, table_id: Math.floor(i / 6) + 1, occupant: `npc-${i}`, faction: a.faction, is_human: false,
      })),
      agent_chart: HISTORICAL_AGENTS.map((a: any, i: number) => ({ identity: `npc-${i}`, handle: a.handle })),
      agent_rating: [],
    };
    const participants = resolveBoardParticipants(data);
    expect(participants).toHaveLength(66);
    expect(new Set(participants.map(p => p.payload.key)).size).toBe(66);
    for (let zone = 0; zone < 11; zone++) expect(participants.filter(p => p.zoneId === zone)).toHaveLength(6);
  });

  it('removes resolved, deleted, unknown-state and missing tables without reviving historical seats', () => {
    for (const state of ['Resolved', { tag: 'Resolved' }, { Resolved: [] }, undefined, 'Unknown']) {
      const data = rows(); data.melee_table[0].state = state;
      expect(resolveBoardParticipants(data).map(p => p.zoneId)).toEqual([10, 10]);
    }
    const data = rows(); data.melee_table = [];
    expect(resolveBoardParticipants(data)).toEqual([]);
  });

  it('moves positions with the table zone and removes departing seats independently', () => {
    const data = rows(); const before = resolveBoardParticipants(data);
    data.melee_table[0].zone_id = 2;
    const moved = resolveBoardParticipants(data);
    expect(moved.slice(0,3).map(p => p.id)).toEqual(before.slice(0,3).map(p => p.id));
    expect(moved.slice(0,3).map(p => p.zoneId)).toEqual([2,2,2]);
    data.melee_seat.splice(1,1);
    expect(resolveBoardParticipants(data)).toHaveLength(4);
  });

  it('joins actual identities and excludes humans, unknown agents and missing chart identities', () => {
    const data = rows();
    data.melee_seat[0].is_human = true;
    data.agent_chart[1].handle = 'Unknown NPC';
    data.melee_seat[2].occupant = 'not-the-chart';
    expect(resolveBoardParticipants(data).map(p => p.payload.key)).toEqual(agents.slice(3).map((a:any) => a.key));
  });

  it('supports SDK casing and tagged values without losing large table IDs', () => {
    const data = rows();
    const camel = (row: any) => Object.fromEntries(Object.entries(row).map(([k,v]) => [k.replace(/_([a-z])/g, (_,c) => c.toUpperCase()), v]));
    const converted = Object.fromEntries(Object.entries(data).map(([k,v]) => [k, v.map(camel)])) as BoardTables;
    converted.melee_seat[0].occupant = { toHexString: () => '0xABC123' };
    converted.agent_chart[0].identity = { __identity__: 'abc123' };
    converted.melee_seat[0].faction = { tag: 'Sun' };
    expect(resolveBoardParticipants(converted)).toHaveLength(5);
    expect(resolveBoardParticipants(converted)[0].payload.faction).toBe(0);
    expect(resolveBoardParticipants(converted)[0].tableId).toBe('9007199254740993');
  });

  it('only applies ratings matching both the occupant identity and canonical source key', () => {
    const data = rows(), key = agents[0].key;
    const snapshot = { version: 1, sourceKey: key, chartPlaceholder: false, ratings: [75,76,77,78,79,80,81],
      esms: [0,0,0,0], esmsSource: 'unavailable', seals: [], surge: null };
    const rating = { identity: 'npc-0', agent_key: key, snapshot_json: JSON.stringify(snapshot), observed_at_ms: Date.now() };
    const resolve = (row: any) => { data.agent_rating = [row]; return resolveBoardParticipants(data)[0].payload; };
    expect(ratingFeedStatus(resolve(rating))).toBe('partial');
    expect(resolve(rating).ratings.power).toBe(75);
    expect(ratingFeedStatus(resolve({ ...rating, identity: 'npc-1' }))).toBe('pending');
    expect(ratingFeedStatus(resolve({ ...rating, snapshot_json: JSON.stringify({ ...snapshot, sourceKey: 'different-agent' }) }))).toBe('pending');
    expect(ratingFeedStatus(resolve({ ...rating, snapshot_json: '{}' }))).toBe('pending');
    expect(ratingFeedStatus(resolve({ ...rating, observed_at_ms: Date.now() - 360000 }))).toBe('stale');
  });

  it('clears incomplete, disconnected and reconnected snapshots and unsubscribes on disposal', () => {
    const listeners = new Map<string, (rows: any[]) => void>();
    let status: () => void = () => {}, stops = 0;
    const client = { isLive: false, conn: {}, applied: true, isApplied() { return this.applied; },
      onStatus(cb: () => void) { status = cb; cb(); return () => { stops++; }; },
      subscribe(table: string, cb: (rows: any[]) => void) { listeners.set(table, cb); return () => { stops++; }; } };
    const updates: any[] = [], data = rows();
    const feed = new BoardParticipantFeed(client, (participants, source) => updates.push({ participants, source }));
    expect(updates.at(-1)).toEqual({ participants: [], source: 'offline' });
    client.isLive = true; status();
    listeners.get('melee_table')!(data.melee_table);
    listeners.get('melee_seat')!(data.melee_seat);
    expect(updates.at(-1).source).toBe('syncing');
    listeners.get('agent_chart')!(data.agent_chart);
    expect(updates.at(-1).participants).toHaveLength(5);
    client.isLive = false; status();
    expect(updates.at(-1)).toEqual({ participants: [], source: 'offline' });
    client.isLive = true; client.conn = {}; status();
    listeners.get('melee_table')!(data.melee_table);
    expect(updates.at(-1)).toEqual({ participants: [], source: 'syncing' });
    client.applied = false; listeners.get('melee_seat')!(data.melee_seat);
    expect(updates.at(-1).source).toBe('syncing');
    client.applied = true; listeners.get('melee_seat')!([]); listeners.get('agent_chart')!(data.agent_chart);
    expect(updates.at(-1)).toEqual({ participants: [], source: 'live' });
    feed.destroy(); expect(stops).toBe(7);
    const count = updates.length; listeners.get('melee_seat')!(data.melee_seat);
    expect(updates).toHaveLength(count);
  });

  it('shares every historical portrait across board and melee, without giving human names NPC identity', () => {
    for (const agent of HISTORICAL_AGENTS) {
      expect(historicalSeatIdentity({ handle: agent.handle, isHuman: false })?.portrait).toBe(HISTORICAL_PORTRAITS[agent.key]);
      expect(historicalSeatIdentity({ handle: agent.handle, key: agent.key, isHuman: true })).toBeNull();
    }
    expect(historicalSeatIdentity({ handle: 'Unknown', isHuman: false })).toBeNull();
    expect(FACTION_HEX_COLORS).toHaveLength(10);
  });

  it('keeps the exact board table destination through loading without creating a practice game', () => {
    const war = new FactionWarInstance();
    let tables: any[] = [], opened: any[] = [];
    war._model = () => ({ tables: { tables } }); war.paint = () => {};
    war.showMeleeTable = (table: any) => opened.push(table.tableId);
    war._createPracticeTable = () => { throw new Error('Board watch must not create practice'); };
    war.selectZone(2, { tableId: '7', mode: 'watch' });
    expect(opened).toEqual([]);
    tables = [{ tableId: 8, zoneId: 2, seats: [{}] }]; war.setData({});
    expect(opened).toEqual([]);
    tables.push({ tableId: 7, zoneId: 2, seats: [{}] }); war.setData({});
    expect(opened).toEqual([7]); war.setData({}); expect(opened).toEqual([7]);
  });

  it('prioritizes active nameplates without overlapping nearby labels or removing seats', () => {
    const anchors = [{ id:'1', x:100, y:100, width:80, priority:false },
      { id:'2', x:120, y:110, width:80, priority:true }, { id:'3', x:250, y:100, width:80, priority:false }];
    expect([...boardNameplateIds(anchors)]).toEqual(['2','3']);
    expect([...boardNameplateIds([...anchors].reverse())]).toEqual(['2','3']);
    expect(anchors).toHaveLength(3);
  });

  it('reuses the melee canvas across score paints and tears it down when leaving the table', () => {
    const { cleanup } = setupVesselDomGlobals();
    const melee = new MeleeTableInstance({ table: { tableId:1, zoneId:2, currentTrick:1 },
      seats: [{ seatId:1, handle:'Joan Of Arc', isHuman:false, faction:6, score:0, handRemaining:0, hasDeal:false }] });
    let disposed = 0;
    try {
      melee.dom.arena = document.createElement('div'); document.body.append(melee.dom.arena);
      // The renderer contract owns one cleanup; no real GPU is needed to verify reuse.
      melee._glCleanup = () => { disposed++; };
      melee._renderArena(); const canvas = melee.dom.arena.querySelector('canvas');
      expect(canvas).not.toBeNull();
      expect(melee.dom.arena.querySelector('img')?.getAttribute('src')).toBe(HISTORICAL_PORTRAITS['joan-of-arc']);
      expect(melee.dom.arena.querySelector('.mt-score-cards')).toBeNull();
      melee.seats[0].score = 5; melee._renderArena();
      expect(melee.dom.arena.querySelector('canvas')).toBe(canvas);
      expect(melee.dom.arena.textContent).toContain('5 Pentacles'); expect(disposed).toBe(0);
      const war = new FactionWarInstance(); war._meleeView = { instance: melee };
      war.closeAgentProfile(); expect(disposed).toBe(1);
      expect(melee._coreCanvas).toBeNull();
      // A late initialization callback cannot recreate a closed renderer.
      expect(() => melee._initShader(canvas)).not.toThrow();
      war.destroy(); expect(disposed).toBe(1);
    } finally { melee.destroy(); cleanup(); }
  });

  it('projects only public round observations with exact IDs and measured zero scores', () => {
    const data = rows(), tableId = data.melee_table[0].table_id;
    data.melee_table[0].round_index = '9007199254740997'; data.melee_table[0].trump_suit = { tag: 'Swords' };
    data.melee_seat[0].counters = 0; data.melee_seat[0].melds_value = 0;
    expect(resolveBoardParticipants(data)[0].round.currentTrick).toBeNull();
    data.melee_play = []; data.melee_trick = [];
    const ready = resolveBoardParticipants(data)[0].round;
    expect(ready.activity).toBe('Ready · trick 1'); expect(ready.index).toBe('9007199254740997');
    expect(ready.counters).toBe(0); expect(ready.melds).toBe(0);
    data.melee_play = [{ playId: '9007199254740998', tableId, seatId: '1', trickNumber: 1, suit: { tag: 'Swords' }, rank: 14, isMajor: false },
      { play_id: '9007199254740999', table_id: '999', seat_id: '1', trick_number: 1, rank: 1, suit: 'Cups' }];
    const played = resolveBoardParticipants(data)[0].round;
    expect(played.activity).toBe('Played King of Swords');
    expect(boardReaction(ready, played, true)).toEqual({ state: 'contest-attack', element: 'substance' });
    expect(boardReaction(ready, played, false)).toBeUndefined();
    expect(boardReaction(played, played, true)).toBeUndefined();
    expect(boardReaction(undefined, played, true)).toBeUndefined();
    data.melee_trick = [{ trickId: '9007199254741000', tableId, trickNumber: 1, winnerSeat: '1' }];
    const won = resolveBoardParticipants(data)[0].round;
    expect(won.currentTrick).toBe(2); expect(won.tricksWon).toBe(1); expect(won.activity).toBe('Won trick 1');
    expect(boardReaction(played, won, true)?.state).toBe('victory');
    expect(boardReaction(won, played, true)).toBeUndefined();
    data.melee_trick.push({ trick_id: 20, table_id: tableId, trick_number: 12, winner_seat: '2' });
    expect(resolveBoardParticipants(data)[0].round.currentTrick).toBe(2);
    data.melee_table[0].state = 'Mustering';
    expect(resolveBoardParticipants(data)[0].round.activity).toBe('Gathering at table');
  });

  it('primes both round subscriptions before animating and resets that boundary on reconnect', () => {
    const listeners = new Map<string, (rows: any[]) => void>(); let status = () => {};
    const client = { isLive: true, conn: {}, onStatus(cb: () => void) { status = cb; return () => {}; },
      subscribe(table: string, cb: (rows:any[]) => void) { listeners.set(table, cb); return () => {}; } };
    const updates: boolean[] = []; const feed = new BoardParticipantFeed(client, (_, __, animate) => updates.push(animate));
    const data = rows();
    for (const table of ['melee_table','melee_seat','agent_chart'] as const) listeners.get(table)!(data[table]);
    listeners.get('melee_play')!([]); listeners.get('melee_trick')!([]);
    expect(updates.every(value => !value)).toBe(true);
    listeners.get('melee_play')!([]); expect(updates.at(-1)).toBe(true);
    client.conn = {}; status(); listeners.get('melee_play')!([]); listeners.get('melee_trick')!([]);
    expect(updates.at(-1)).toBe(false); feed.destroy();
  });

  it('keeps every seat anchor inside its actual sky-board zone and stable under row ordering', () => {
    const classify = runInNewContext(readFileSync('public/sky.js','utf8') + '\nzoneForAltAz;', { window: {} });
    for (let zone = 0; zone < 11; zone++) for (let count = 1; count <= 6; count++) {
      const slots = boardSeatDirections(zone, count);
      expect(slots).toHaveLength(count);
      expect(new Set(slots.map(s => `${s.alt}:${s.az}`)).size).toBe(count);
      expect(slots.every(s => classify(s.alt, s.az) === zone)).toBe(true);
    }
    const data = rows(); const first = resolveBoardParticipants(data);
    data.melee_seat.reverse(); expect(resolveBoardParticipants(data)).toEqual(first);
    expect(boardViewport(800,600)).toEqual({ size:600,left:100,top:0,unit:1 });
  });
});
