// Real reducer + WebSocket journey. Only runs against an explicitly named local
// test database. See docs/HUMAN_MULTIPLAYER.md for disposable server setup.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTables, planetIdx } from '../src/alchm-chart/war-model.js';
import { canAccessZone } from '../src/alchm-chart/zone-access.js';
import { HISTORICAL_AGENTS } from '../src/alchm-chart/historical-agents.js';
import { MatchReviewFeed, MATCH_REPLAY_RETENTION_MS, matchTrickReviews, parseMatchIndexRows, parseMatchRecording } from '../src/lib/agents/match-review';
import { boardReplayByTable } from '../src/lib/agents/board-replay';

const uri = process.env.MULTIPLAYER_TEST_URI;
const db = process.env.MULTIPLAYER_TEST_DB;
const ownerConfig = process.env.MULTIPLAYER_TEST_OWNER_CONFIG;
assert(uri && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'Explicit loopback MULTIPLAYER_TEST_URI required');
assert(db?.startsWith('pentacles-human-test'), 'MULTIPLAYER_TEST_DB must start with pentacles-human-test');
assert(ownerConfig, 'Temporary MULTIPLAYER_TEST_OWNER_CONFIG required');

// The browser facade uses storage, but test identities are held only in memory.
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {} } });
(globalThis as any).window = {};
const { spacetime } = await import('../src/net/spacetime.js');
const { chartToNatal } = await import('../src/net/register.js');
await import('../public/arcanaTrickEngine.js');
const Engine = (globalThis as any).ArcanaTrickEngine;
const tables = ['player', 'zone', 'melee_queue', 'melee_table', 'melee_seat', 'melee_play', 'melee_trick', 'my_melee_hand', 'melee_result', 'faction_war_standing', 'agent_chart', 'melee_replay_index', 'melee_reward'];
const clients: any[] = [];
function client(token: string | null = null) {
  const net = new (spacetime.constructor as any)();
  Object.assign(net, { base: uri, db, token, authToken: null });
  const rows: Record<string, any[]> = {};
  for (const table of tables) net.subscribe(table, (snapshot: any[]) => { rows[table] = snapshot; });
  clients.push(net);
  return { net, rows };
}
async function until(check: () => boolean, message: string, timeout = 10000) {
  const end = Date.now() + timeout;
  while (!check()) {
    assert(Date.now() < end, message);
    await Bun.sleep(15);
  }
}
async function connect(c: ReturnType<typeof client>) {
  assert(await c.net.connect(), c.net.lastError?.message || 'connect failed');
  await until(() => tables.every(t => c.net.isApplied(t)), 'subscriptions did not apply');
}
function model(c: ReturnType<typeof client>, tableId: number) {
  const r = c.rows;
  return buildTables(r.melee_table, r.melee_seat, r.player, {}, undefined, r.melee_play, r.my_melee_hand, r.melee_trick).byId[tableId];
}
function syntheticChart(faction: number, inverted = false) {
  return { birth_unix: 946728000, birth_lat: 0, birth_lon: 0, time_known: false,
    placements: Array.from({ length: 10 }, (_, body) => ({ body, sign: faction === 0 ? 4 : 3,
      arc_minutes: 300, retrograde: inverted, dignity: body === faction ? 5 : 0 })), ascendant: 0, midheaven: 0 };
}
async function register(c: ReturnType<typeof client>, handle: string, faction: number) {
  const chart = syntheticChart(faction);
  const factionArg = { [faction === 0 ? 'sun' : 'moon']: [] };
  await c.net.callReducer('create_player', [handle, chartToNatal(chart, { lat: 0, lon: 0 }), factionArg]);
  await until(() => c.rows.player.some(p => p.identity === c.net.identity), 'registered player missing');
  return factionArg;
}

/** Public SQL + the actual client parser, followed by independent card scoring. */
async function verifyArchive(viewer: ReturnType<typeof client>, tableId: string, allHistorical: boolean) {
  const details = await viewer.net.query(`SELECT * FROM melee_replay WHERE table_id = ${tableId}`);
  assert.equal(details.length, 1, 'exact match recording missing or duplicated');
  const recording = parseMatchRecording(details[0].replay_json);
  assert.equal(recording.result.tableId, tableId);
  assert.equal(recording.result.recordingState, 'complete');
  assert.equal(recording.result.recordedTricks, 12);
  assert.equal(recording.result.recordedPlays, recording.result.seatCount * 12);
  assert(recording.rows && !recording.observations, 'complete match must have one full public snapshot');
  const plays = recording.rows.melee_play!, tricks = recording.rows.melee_trick!;
  const ladder = JSON.parse(recording.rows.melee_table[0].ladder_raw);
  const credited = new Map(recording.result.seats.map(seat => [seat.seatId, 0]));
  let retainedExcuses = 0;
  for (const trick of tricks) {
    const cards = plays.filter(play => play.trick_number === trick.trick_number)
      .sort((a, b) => BigInt(a.play_id) < BigInt(b.play_id) ? -1 : 1);
    assert.equal(cards.length, recording.result.seatCount);
    for (const play of cards) {
      assert.equal(typeof play.inverted, 'boolean', 'played inversion was lost');
      assert.equal(typeof play.counter_value, 'number', 'played counter value was lost');
      assert.equal(play.counter_value, Engine.counterValue({ suit: play.suit, rank: play.rank,
        is_major: play.is_major, inverted: play.inverted }));
    }
    const outcome = Engine.evaluateTrick(cards.map(play => ({ player: play.seat_id,
      card: { card_id: play.card_id, suit: play.suit, rank: play.rank, is_major: play.is_major, inverted: play.inverted } })),
      recording.result.trumpSuit, ladder, trick.trick_number);
    assert.equal(String(outcome.winner), trick.winner_seat);
    assert.equal(outcome.counters, trick.counters);
    assert.equal(outcome.excuseCounters, trick.excuse_counters);
    assert.equal(trick.final_trick_bonus, trick.trick_number === 12 ? 10 : 0);
    credited.set(trick.winner_seat, credited.get(trick.winner_seat)! + trick.counters);
    if (trick.excuse_seat != null) {
      retainedExcuses++;
      assert.equal(String(outcome.excusePlayer), trick.excuse_seat);
      credited.set(trick.excuse_seat, credited.get(trick.excuse_seat)! + trick.excuse_counters);
    }
  }
  for (const seat of recording.result.seats) {
    assert.equal(seat.counters, credited.get(seat.seatId), 'final counters must include separately retained Excuses');
    assert.equal(seat.score, seat.counters + seat.melds);
  }
  const serialized = JSON.stringify(recording);
  for (const privateKey of ['melee_hand', 'natal_chart', 'birth_unix', 'birth_lat', 'placements', 'legal_card_ids']) {
    assert(!serialized.includes(`"${privateKey}"`), `private field ${privateKey} escaped into a public recording`);
  }
  assert.equal(matchTrickReviews(recording).length, 12);
  assert.equal(!!boardReplayByTable(recording.rows, tableId), allHistorical);
  const rewardRows = await viewer.net.query(`SELECT * FROM melee_reward WHERE table_id = ${tableId}`);
  assert.equal(rewardRows.length, 1);
  assert.deepEqual(recording.result.reward, JSON.parse(rewardRows[0].reward_json));
  assert.equal(recording.result.reward!.status, 'credited');
  for (const axis of ['spirit', 'essence', 'matter', 'substance'] as const) {
    assert(recording.result.reward!.allocated[axis] >= .5);
    assert(recording.result.reward!.credited[axis] >= .5);
    assert(recording.result.reward!.credited[axis] <= recording.result.reward!.allocated[axis]);
  }
  const indexRows = await viewer.net.query('SELECT * FROM melee_replay_index');
  const index = parseMatchIndexRows(indexRows);
  assert(index.some(match => match.tableId === tableId), 'completed match missing from shared index');
  const expiry = Number(recording.result.resolvedAtMicros) / 1000 + MATCH_REPLAY_RETENTION_MS;
  assert(!parseMatchIndexRows(indexRows, expiry).some(match => match.tableId === tableId), 'expired match remained browsable');
  const feed = new MatchReviewFeed(viewer.net, () => {});
  try {
    assert.deepEqual(await feed.loadMatch(tableId, recording.result.resolvedAtMicros), recording);
    await assert.rejects(feed.loadMatch(tableId, String((Date.now() - MATCH_REPLAY_RETENTION_MS - 1) * 1000)), error =>
      (error as any).code === 'expired');
  } finally { feed.destroy(); }
  console.log(`PASS shared archive match ${tableId}: ${plays.length} exact public cards / 12 tricks / ${retainedExcuses} retained Excuses / four reward axes`);
  return details[0].replay_json as string;
}

try {
  const config = Bun.TOML.parse(readFileSync(ownerConfig, 'utf8')) as any;
  assert(config.spacetimedb_token, 'No local owner token in CLI config');
  const owner = client(config.spacetimedb_token);
  const a = client(), b = client(), spectator = client();
  await connect(owner); await connect(a); await connect(b); await connect(spectator);
  await assert.rejects(spectator.net.callReducer('join_melee_queue', [0]), /register a Seeker/);
  console.log('PASS no-deck player cannot queue');
  const af = await register(a, 'Local Test Sun', 0), bf = await register(b, 'Local Test Moon', 1);
  assert.equal(a.rows.melee_queue.filter(q => q.identity === a.net.identity).length, 0);
  await assert.rejects(a.net.callReducer('join_melee_queue', [10]), /Crown is sealed/);
  const owners = Object.fromEntries(owner.rows.zone.map(zone => [Number(zone.zone_id), planetIdx(zone.owner)]));
  const blockedSpire = [5, 6, 7, 8, 9].find(zone => !canAccessZone(zone, 0, owners));
  if (blockedSpire !== undefined) await assert.rejects(a.net.callReducer('join_melee_queue', [blockedSpire]), /out of reach/);
  await assert.rejects(a.net.callReducer('join_melee_queue', [11]), /zone_id/);
  console.log('PASS registration is separate from queue; closed/invalid zones reject');
  const standingsBefore = structuredClone(owner.rows.faction_war_standing);
  for (const c of [a, b]) await c.net.callReducer('join_melee_queue', [1]);
  await a.net.callReducer('join_melee_queue', [1]);
  await until(() => owner.rows.melee_queue.filter(q => q.zone_id === 1).length === 2, 'explicit queue missing or duplicated');
  await owner.net.callReducer('open_melee_round', [1, 1, '{}', [
    { faction: af, occupant: { __identity__: '0x' + a.net.identity }, claim: 10 },
    { faction: bf, occupant: { __identity__: '0x' + b.net.identity }, claim: 10 },
  ]]);
  await until(() => a.rows.my_melee_hand.length === 12 && b.rows.my_melee_hand.length === 12, 'private deal not delivered');
  const id = Number(a.rows.my_melee_hand[0].table_id);
  const seats = a.rows.melee_seat.filter(s => Number(s.table_id) === id);
  assert.equal(seats.length, 2); assert(seats.every(s => s.is_human));
  for (const c of [a, b]) {
    const seat = seats.find(s => s.occupant === c.net.identity);
    assert(c.rows.my_melee_hand.every(h => h.seat_id === seat.seat_id));
    await assert.rejects(c.net.query('SELECT * FROM melee_hand'), /private|no such table/i);
    await assert.rejects(c.net.callReducer('join_melee_queue', [0]), /already seated/);
  }
  assert.deepEqual(spectator.rows.my_melee_hand, []);
  await assert.rejects(owner.net.callReducer('record_melee_play', [id, 1, Number(seats[0].seat_id), 999999999, false, 1, { wands: [] }]), /retired/);
  assert.equal((await spectator.net.query(`SELECT * FROM melee_play WHERE table_id = ${id}`)).length, 0, 'retired feeder report wrote a fake play');
  await assert.rejects(spectator.net.callReducer('play_melee_card', [id, Number(a.rows.my_melee_hand[0].card_id), 1]), /not a seated human/);
  console.log('PASS two real human seats; each sees only their own 12-card hand; spectator sees none');

  if (process.env.MULTIPLAYER_TEST_GRACE_CHECK === '1') {
    console.log('Checking fresh leader grace after the table is over 45 seconds old…');
    await Bun.sleep(46000);
  }

  let checkedDuplicate = false, checkedIllegal = false, checkedReconnect = false;
  for (let step = 0; step < 24; step++) {
    await until(() => {
      const count = a.rows.melee_play.filter(p => Number(p.table_id) === id).length;
      assert(count <= step, 'A new human turn was auto-played before its own 45-second grace');
      return count === step && b.rows.melee_play.filter(p => Number(p.table_id) === id).length === step;
    }, 'play snapshots did not converge');
    const t = model(a, id);
    const current = t.seats.find((s: any) => s.seatId === t.turnSeat);
    const c = current.occupant === a.net.identity ? a : b;
    const other = c === a ? b : a;
    const own = model(c, id);
    const seat = own.seats.find((s: any) => s.occupant === c.net.identity);
    const hand = seat.hand.filter((h: any) => !h.played);
    const trick = own.trickPlays.map((p: any) => ({ player: p.seatId, card: { card_id: p.cardId, suit: p.suit, rank: p.rank, is_major: p.isMajor } }));
    const moves = Engine.getLegalMoves(hand, trick.length && !trick[0].card.is_major ? trick[0].card.suit : null, own.trumpSuit, trick, own.ladder);
    const card = moves.find((m: any) => m.legal)?.card;
    assert(card, 'no legal move');
    if (step === 0) {
      await assert.rejects(other.net.callReducer('play_melee_card', [id, Number(other.rows.my_melee_hand[0].card_id), own.currentTrick]), /not your turn/);
      await assert.rejects(c.net.callReducer('play_melee_card', [id, 999999999, own.currentTrick]), /not in your dealt hand/);
    }
    const illegal = moves.find((m: any) => !m.legal);
    if (illegal && !checkedIllegal) {
      await assert.rejects(c.net.callReducer('play_melee_card', [id, illegal.card.card_id, own.currentTrick]), /illegal play/);
      checkedIllegal = true;
    }
    const args = [id, card.card_id, own.currentTrick];
    if (!checkedDuplicate) {
      const results = await Promise.allSettled([c.net.callReducer('play_melee_card', args), c.net.callReducer('play_melee_card', args)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
      checkedDuplicate = true;
    } else await c.net.callReducer('play_melee_card', args);
    if (step === 5) {
      await until(() => a.rows.melee_play.filter(p => Number(p.table_id) === id).length === step + 1, 'play before reconnect missing');
      const before = a.rows.my_melee_hand.map(h => ({ ...h }));
      const identity = a.net.identity;
      a.net.disconnect();
      assert(!a.net.isLive);
      await connect(a);
      assert.equal(a.net.identity, identity);
      assert.deepEqual(a.rows.my_melee_hand.sort((x,y) => Number(x.hand_id)-Number(y.hand_id)), before.sort((x,y) => Number(x.hand_id)-Number(y.hand_id)));
      checkedReconnect = true;
    }
  }
  await until(() => a.rows.melee_result.some(r => Number(r.table_id) === id), 'authoritative result missing');
  await until(() => a.rows.my_melee_hand.length === 0 && b.rows.my_melee_hand.length === 0, 'settled private hands remain visible');
  const result = a.rows.melee_result.find(r => Number(r.table_id) === id);
  const settled = model(a, id);
  assert.equal(settled.state, 'Resolved'); assert.equal(settled.tricks.length, 12); assert.equal(settled.plays.length, 24);
  assert(checkedDuplicate && checkedReconnect && checkedIllegal, 'negative/reconnect coverage incomplete');
  for (const outcome of result.seats) {
    const seat = settled.seats.find((s: any) => s.seatId === Number(outcome.seat_id));
    assert.equal(seat.score, Number(outcome.score));
    assert.equal(seat.counters, Number(outcome.counters));
    const standing = a.rows.faction_war_standing.find(s => s.faction === outcome.faction);
    const previous = standingsBefore.find(s => s.faction === outcome.faction);
    assert.equal(standing.tables_played, (previous?.tables_played || 0) + 1);
    const won = outcome.seat_id === result.winner_seat_id;
    assert.equal(standing.tables_won, (previous?.tables_won || 0) + Number(won));
    const gained = won ? BigInt(outcome.score) + (result.captured ? 50n : 0n) : 0n;
    assert.equal(BigInt(standing.lifetime_points), BigInt(previous?.lifetime_points || 0) + gained);
  }
  const zone = a.rows.zone.find(z => z.zone_id === result.zone_id);
  assert.equal(zone.owner, result.zone_owner_after);
  assert.equal(zone.control, result.zone_control_after);
  const before = JSON.stringify(result);
  const standingSnapshot = await a.net.query('SELECT * FROM faction_war_standing');
  await owner.net.callReducer('advance_melee', [id]);
  await assert.rejects(a.net.callReducer('play_melee_card', [id, 1, 12]), /already resolved/);
  const results = await a.net.query(`SELECT * FROM melee_result WHERE table_id = ${id}`);
  assert.equal(results.length, 1);
  assert.equal(JSON.stringify(a.rows.melee_result.find(r => Number(r.table_id) === id)), before);
  assert.deepEqual(await a.net.query('SELECT * FROM faction_war_standing'), standingSnapshot);
  await a.net.callReducer('join_melee_queue', [1]);
  await a.net.callReducer('leave_melee_queue', []);
  console.log('PASS 24 legal human plays / 12 tricks, illegal/wrong-turn/duplicate refusal, stable reconnect');
  console.log('PASS authoritative settlement matches seats, territory and standings; settles once, clears hands, allows requeue');
  const humanArchive = await verifyArchive(spectator, String(id), false);

  // Real canonical historical identities, on this disposable DB only. Marking
  // the synthetic source cards inverted proves those flags survive settlement.
  const agents = [0, 1].map(faction => HISTORICAL_AGENTS.find((agent: any) => agent.faction === faction)!);
  for (const agent of agents) {
    assert(agent, 'historical fixture missing');
    await owner.net.callReducer('seed_agent_player', [agent.key, agent.handle,
      chartToNatal(syntheticChart(agent.faction, true), { lat: 0, lon: 0 }),
      { [agent.faction === 0 ? 'sun' : 'moon']: [] }]);
  }
  const seeded = await spectator.net.query('SELECT * FROM agent_chart');
  const npcSeats = agents.map(agent => {
    const row = seeded.find((row: any) => row.handle === agent.handle);
    assert(row, 'seeded public historical identity missing');
    const identity = String(row.identity?.__identity__ ?? row.identity).replace(/^0x/, '');
    assert(/^[0-9a-f]{64}$/i.test(identity), 'historical identity must decode to an exact 256-bit hex value');
    return { faction: { [agent.faction === 0 ? 'sun' : 'moon']: [] }, occupant: { __identity__: `0x${identity}` }, claim: 10 };
  });
  let firstNpcId = '', firstNpcRecording = '';
  for (const round of [2, 3]) {
    await owner.net.callReducer('open_melee_round', [2, round, '{}', npcSeats]);
    const matches = await spectator.net.query('SELECT * FROM melee_result WHERE zone_id = 2');
    const result = matches.find((row: any) => Number(row.round_index) === round);
    assert(result, 'historical auto-play did not settle inside open_melee_round');
    const tableId = String(result.table_id), json = await verifyArchive(spectator, tableId, true);
    assert(JSON.parse(json).rows.melee_play.some((play: any) => play.inverted === true));
    if (!firstNpcId) { firstNpcId = tableId; firstNpcRecording = json; }
    await owner.net.callReducer('advance_melee', [Number(tableId)]);
    assert.equal((await spectator.net.query(`SELECT * FROM melee_replay WHERE table_id = ${tableId}`))[0].replay_json, json);
  }
  assert.equal((await spectator.net.query(`SELECT * FROM melee_replay WHERE table_id = ${id}`))[0].replay_json, humanArchive);
  assert.equal((await spectator.net.query(`SELECT * FROM melee_replay WHERE table_id = ${firstNpcId}`))[0].replay_json, firstNpcRecording);
  console.log('PASS two immediate historical rounds retain separate immutable recordings; settled hands stay private; seven-day client cutoff holds');
} finally {
  for (const net of clients) net.disconnect();
}
