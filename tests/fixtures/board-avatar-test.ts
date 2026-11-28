import { BoardAvatarLayer } from '../../src/lib/agents/board-avatar-layer';

import { HISTORICAL_AGENTS } from '../../src/alchm-chart/historical-agents.js';
import type { BoardTables } from '../../src/lib/agents/board-participants';
import type { MatchRecording } from '../../src/lib/agents/match-review';
import catalog from '../../src/lib/agents/historical-vessel-catalog.json';
import { SACRED_STAT_KEYS, ESMS_KEYS } from '../../src/lib/agents/rating-contract';

const host = document.querySelector<HTMLElement>('#sky-map-wrapper')!;
const initial = (): BoardTables => {
  // Multiple historical participants per table, with unrelated/neutral ownership.
  // Exercise coats, robes, dresses and armor rather than only the registry's first era.
  const showcase = ['nikola-tesla-1856', 'albert-einstein', 'charles-darwin-1809', 'william-shakespeare', 'edgar-allan-poe-1809', 'vincent-van-gogh-1853',
    'joan-of-arc', 'alexander-the-great', 'marcus-aurelius', 'isaac-newton', 'lewis-carroll', 'jane-austen',
    'cleopatra', 'siddhartha-gautama-buddha', 'frida-kahlo', 'marie-curie-1867', 'emily-dickinson', 'thomas-aquinas',
    'leonardo-da-vinci', 'socrates', 'plato', 'aristotle', 'galileo-galilei', 'dante-alighieri'];
  const agents = showcase.map(key => HISTORICAL_AGENTS.find(agent => agent.key === key)!);
  const zones = [0, 2, 5, 10];
  return {
    melee_table: zones.map((zone_id, i) => ({ table_id: i + 1, zone_id, state: 'Seated', round_index: 8, trump_suit: 'Swords' })),
    melee_seat: agents.map((a, i) => ({ seat_id: i + 1, table_id: Math.floor(i / 6) + 1,
      occupant: `fixture-npc-${i}`, faction: a.faction, is_human: false, score: i * 5, counters: 0, melds_value: i * 5 })),
    agent_chart: agents.map((a, i) => ({ identity: `fixture-npc-${i}`, handle: a.handle })),
    agent_rating: [], melee_play: [], melee_trick: [],
  };
};
let tables = initial();
const storedTime = Number(sessionStorage.getItem('pentacles:match-review-fixture-time'));
const archiveTime = Number.isFinite(storedTime) && storedTime > Date.now() - 86400000 ? storedTime : Date.now();
sessionStorage.setItem('pentacles:match-review-fixture-time', String(archiveTime));
function recordedMatch(tableId: string, zoneId: number, elapsedMs: number, human = false): MatchRecording {
  const source = initial();
  const resolvedAtMicros = String((archiveTime - elapsedMs) * 1000);
  const seats = source.melee_seat.filter(seat => seat.table_id === 2).map((seat, index) => ({
    ...seat, table_id: tableId, is_human: human && index === 0, counters: 10, score: seat.melds_value + 10,
  }));
  const charts = source.agent_chart.filter(chart => seats.some(seat => seat.occupant === chart.identity))
    .map(chart => ({ ...chart, handle: human && chart.identity === seats[0].occupant ? 'Fixture player' : chart.handle }));
  const summarySeats = seats.map(seat => ({ seatId: String(seat.seat_id),
    handle: charts.find(chart => chart.identity === seat.occupant)!.handle, faction: seat.faction, isHuman: seat.is_human,
    score: seat.score, counters: seat.counters, melds: seat.melds_value, tricksWon: 2, controlDelta: 20 }));
  const winner = summarySeats.at(-1)!;
  return { version: 1, result: {
    tableId, zoneId, roundIndex: '8', resolvedAtMicros, trumpSuit: 'swords', winnerSeatId: winner.seatId,
    winnerHandle: winner.handle, winningScore: winner.score, isVoid: false, seatCount: 6, tricksPlayed: 12,
    captured: true, zoneOwnerBefore: null, zoneOwnerAfter: winner.faction, zoneControlBefore: 0, zoneControlAfter: 680,
    winnerEsms: .25, replayAvailable: true, seats: summarySeats,
  }, rows: {
    melee_table: [{ table_id: tableId, zone_id: zoneId, state: 'Resolved', round_index: 8,
      seat_count: 6, trump_suit: 'Swords', resolved_at: resolvedAtMicros }],
    melee_seat: seats, agent_chart: charts, agent_rating: [],
    melee_play: Array.from({ length: 72 }, (_, i) => ({ play_id: i + 1, table_id: tableId, seat_id: 7 + i % 6,
      trick_number: Math.floor(i / 6) + 1, suit: 'Swords', rank: 1 + i % 14, is_major: false })),
    melee_trick: Array.from({ length: 12 }, (_, i) => ({ trick_id: i + 1, table_id: tableId,
      trick_number: i + 1, winner_seat: 7 + i % 6, counters: 5 })),
  } };
}
let recordings = [recordedMatch('501', 0, 60000), recordedMatch('502', 5, 120000), recordedMatch('503', 2, 180000, true)];
let pendingRecording: MatchRecording | undefined;
let historyMode = 'ready';
const archiveIndex = () => historyMode === 'empty' ? [] : [...new Set(recordings.map(record => record.result.zoneId))]
  .map(zoneId => ({ zone_id: zoneId, matches_json: JSON.stringify(recordings.filter(record => record.result.zoneId === zoneId).map(record => record.result)) }));
const listeners = new Map<string, (rows: any[]) => void>();
const statusListeners = new Set<() => void>();
const status = () => { for (const listener of statusListeners) listener(); };
const client = { isLive: true, conn: {}, isApplied: () => true,
  onStatus(callback: () => void) { statusListeners.add(callback); callback(); return () => { statusListeners.delete(callback); }; },
  subscribe(table: string, callback: (rows: any[]) => void) {
    listeners.set(table, callback); callback(table === 'melee_replay_index' ? archiveIndex() : tables[table as keyof BoardTables]); return () => listeners.delete(table);
  },
  async query(sql: string) {
    await new Promise(resolve => setTimeout(resolve, 60));
    if (historyMode === 'unavailable') throw new Error('no such table: melee_replay_index');
    if (sql.includes('FROM melee_replay_index')) return archiveIndex();
    const tableId = sql.match(/FROM melee_replay WHERE table_id = (\d+)/)?.[1];
    const record = recordings.find(record => record.result.tableId === tableId);
    return record ? [{ table_id: record.result.tableId, zone_id: record.result.zoneId,
      resolved_at: record.result.resolvedAtMicros, replay_json: JSON.stringify(record) }] : [];
  },
};
const layer = new BoardAvatarLayer(host, client);
let roundPreview: { refresh: () => void; destroy: () => void } | undefined;
const emit = () => { for (const [table, listener] of listeners) listener(table === 'melee_replay_index' ? archiveIndex() : tables[table as keyof BoardTables]); roundPreview?.refresh(); };
// Exercise the real board → melee view handoff using the same synthetic rows.
// This hook exists only in the fixture and cannot join or write a live table.
(window as any).openLiveRound = async (zoneId: number, options: { tableId: string }) => {
  const [{ default: MeleeTable }, { buildTables }] = await Promise.all([
    import('../../src/alchm-chart/melee-table.js'), import('../../src/alchm-chart/war-model.js'),
    import('../../src/alchm-chart/alchm-chart.css'),
  ]);
  roundPreview?.destroy();
  const model = () => buildTables(tables.melee_table, tables.melee_seat, [],
    Object.fromEntries(tables.agent_chart.map(chart => [chart.identity, chart])), undefined,
    tables.melee_play, [], tables.melee_trick).tables.find((table: any) => String(table.tableId) === options.tableId && table.zoneId === zoneId);
  const table = model(); if (!table) return;
  const dialog = document.createElement('dialog'); dialog.className = 'pk-board-agent-dialog';
  dialog.style.width = 'min(1080px, calc(100vw - 24px))'; dialog.style.padding = '16px';
  dialog.setAttribute('aria-label', 'Synthetic melee table preview');
  const note = document.createElement('p'); note.textContent = 'Synthetic table preview · no gameplay writes';
  const stage = document.createElement('div'); stage.className = 'alchm-war';
  const wrap = document.createElement('div'); stage.append(wrap); dialog.append(note, stage); document.body.append(dialog);
  const instance = MeleeTable.create({ el:wrap, table, seats:table.seats, plays:table.plays, hooks:{ onClose:() => dialog.close() } });
  instance.mount(); dialog.showModal();
  const preview = { refresh:() => { const next = model(); if (next) instance.setData({table:next,seats:next.seats,plays:next.plays}); else dialog.close(); },
    destroy:() => { instance.destroy(); dialog.remove(); if (roundPreview === preview) roundPreview = undefined; } };
  roundPreview = preview; dialog.addEventListener('close', () => preview.destroy(), { once:true });
};
const ratingScenario = document.createElement('select');
ratingScenario.setAttribute('aria-label', 'Synthetic rating scenario');
ratingScenario.innerHTML = '<option value="pending">Catalog fallback</option><option value="complete">Synthetic live rating</option><option value="partial">Synthetic partial rating</option>';
document.querySelector('.fixture-tools')!.append(ratingScenario);
const historyScenario = document.createElement('select'); historyScenario.setAttribute('aria-label', 'Shared match history scenario');
historyScenario.innerHTML = '<option value="ready">Shared recordings available</option><option value="empty">Empty match archive</option><option value="unavailable">Older module without history</option>';
historyScenario.onchange = () => {
  historyMode = historyScenario.value;
  if (historyMode !== 'unavailable') listeners.get('melee_replay_index')?.(archiveIndex());
};
const newRecordingButton = document.createElement('button'); newRecordingButton.textContent = 'Publish newer shared match';
newRecordingButton.onclick = () => {
  const next = recordedMatch(String(504 + recordings.length), 0, 1000);
  recordings = [next, ...recordings]; listeners.get('melee_replay_index')?.(archiveIndex());
};
document.querySelector('.fixture-tools')!.append(historyScenario, newRecordingButton);
const settleWatched = document.createElement('button'); settleWatched.textContent = 'Settle watched House III round';
settleWatched.onclick = () => {
  pendingRecording = recordedMatch('2', 2, 0);
  const rows = pendingRecording.rows!;
  tables.melee_table = tables.melee_table.map(table => String(table.table_id) === '2' ? rows.melee_table[0] : table);
  tables.melee_seat = [...tables.melee_seat.filter(seat => String(seat.table_id) !== '2'), ...rows.melee_seat];
  tables.melee_play = [...tables.melee_play!.filter(play => String(play.table_id) !== '2'), ...rows.melee_play!];
  tables.melee_trick = [...tables.melee_trick!.filter(trick => String(trick.table_id) !== '2'), ...rows.melee_trick!];
  emit();
};
const archiveWatched = document.createElement('button'); archiveWatched.textContent = 'Publish watched round record';
archiveWatched.onclick = () => { if (pendingRecording) { recordings = [pendingRecording, ...recordings.filter(record => record.result.tableId !== '2')]; pendingRecording = undefined; emit(); } };
const partialButton = document.createElement('button'); partialButton.textContent = 'Publish partial void recording';
partialButton.onclick = () => {
  const record = recordedMatch('600', 0, 0), rows = record.rows!;
  rows.melee_play = rows.melee_play!.slice(0, 13).map((play, i) => ({ ...play, inverted:i % 2 === 0, counter_value:i === 0 ? 5 : 0 }));
  rows.melee_trick = rows.melee_trick!.slice(0, 2);
  record.observations = rows; record.rows = null;
  Object.assign(record.result, { isVoid:true, winnerSeatId:null,winnerHandle:null,winningScore:null, captured:false,
    zoneOwnerAfter:null, zoneControlAfter:0,winnerEsms:0,tricksPlayed:2,replayAvailable:false,
    recordingState:'partial',recordedPlays:13,recordedTricks:2 });
  recordings = [record,...recordings.filter(old => old.result.tableId !== '600')]; emit();
};
document.querySelector('.fixture-tools')!.append(settleWatched, archiveWatched, partialButton);
const playButton = document.createElement('button'); playButton.textContent = 'Joan plays Swords';
const winButton = document.createElement('button'); winButton.textContent = 'Confirm Joan trick win';
document.querySelector('.fixture-tools')!.append(playButton, winButton);
const recordingButton = document.createElement('button'); recordingButton.textContent = 'Load recorded round';
document.querySelector('.fixture-tools')!.append(recordingButton);
recordingButton.onclick = () => {
  tables = initial();
  tables.melee_table = [{ ...tables.melee_table[1], state: 'Resolved', seat_count: 6 }];
  tables.melee_seat = tables.melee_seat.filter(s => s.table_id === 2);
  tables.melee_play = Array.from({ length:72 }, (_, i) => ({ play_id:i+1, table_id:2, seat_id:7 + i%6,
    trick_number:Math.floor(i/6)+1, suit:'Swords', rank:1 + i%14, is_major:false }));
  tables.melee_trick = Array.from({ length:12 }, (_, i) => ({ trick_id:i+1, table_id:2, trick_number:i+1, winner_seat:7 + i%6, counters:5 }));
  tables.melee_seat.forEach(s => { s.counters = 10; s.score = s.melds_value + 10; });
  emit();
};
playButton.onclick = () => {
  const completed = tables.melee_trick!.filter(t => t.table_id === 2).length;
  if (completed >= 12) return;
  tables.melee_play!.push({ play_id: tables.melee_play!.length + 1, table_id: 2, seat_id: 7,
    trick_number: completed + 1, suit: 'Swords', rank: 14, is_major: false }); emit();
};
winButton.onclick = () => {
  const completed = tables.melee_trick!.filter(t => t.table_id === 2).length;
  if (completed >= 12) return;
  tables.melee_trick!.push({ trick_id: completed + 1, table_id: 2, trick_number: completed + 1, winner_seat: 7 });
  const joan = tables.melee_seat.find(s => s.seat_id === 7);
  if (joan) { joan.score += 5; joan.counters += 5; } emit();
};
ratingScenario.addEventListener('change', () => {
  tables.agent_rating = ratingScenario.value === 'pending' ? [] : tables.agent_chart.map(chart => {
    const agent = HISTORICAL_AGENTS.find(a => a.handle === chart.handle)!;
    const baseline = catalog.agents[agent.key as keyof typeof catalog.agents];
    const complete = ratingScenario.value === 'complete';
    return { identity: chart.identity, agent_key: agent.key, observed_at_ms: Date.now(), snapshot_json: JSON.stringify({
      version: 1, sourceKey: agent.key, chartPlaceholder: baseline.chartPlaceholder,
      ratings: SACRED_STAT_KEYS.map(key => Math.min(99, baseline.ratings[key] + 2)),
      esms: ESMS_KEYS.map(() => 0), esmsSource: complete ? 'database' : 'unavailable', seals: [],
      surge: complete ? { meter: 42, active: false, surgeType: 'inferno', monica: null, monicaState: 'absent', heat: .4, reactivity: .2, statBoosts: {} } : null,
    }) };
  }); emit();
});
const yaw = document.querySelector<HTMLInputElement>('#yaw')!, pitch = document.querySelector<HTMLInputElement>('#pitch')!, zoom = document.querySelector<HTMLInputElement>('#zoom')!;
const project = (alt: number, az: number) => (window as any).project3D(alt, az, Number(pitch.value), Number(yaw.value), Number(zoom.value));
const tips = Array.from({ length: 5 }, (_, i) => [Math.sin(i * Math.PI * 2 / 5), Math.cos(i * Math.PI * 2 / 5)]);
const inner = Array.from({ length: 5 }, (_, i) => [Math.sin((i * 72 + 36) * Math.PI / 180) * .381966, Math.cos((i * 72 + 36) * Math.PI / 180) * .381966]);
function edge(a: number[], b: number[]) {
  return Array.from({ length: 9 }, (_, i) => {
    const x = a[0] + (b[0] - a[0]) * i / 8, y = a[1] + (b[1] - a[1]) * i / 8;
    return project(90 * (1 - Math.hypot(x, y)), Math.atan2(x, y) * 180 / Math.PI);
  });
}
const path = (points: Array<{x:number;y:number}>) => 'M ' + points.map(p => `${p.x},${p.y}`).join(' L ') + ' Z';
document.querySelector('#move')!.addEventListener('click', () => { tables.melee_table[0].zone_id = 4; emit(); });
document.querySelector('#resolve')!.addEventListener('click', () => { tables.melee_table[3].state = 'Resolved'; emit(); });
document.querySelector('#leave')!.addEventListener('click', () => { tables.melee_seat.shift(); emit(); });
document.querySelector('#disconnect')!.addEventListener('click', () => { client.isLive = false; status(); });
document.querySelector('#reset')!.addEventListener('click', () => {
  tables = initial(); ratingScenario.value = 'pending'; client.isLive = true; client.conn = {}; status(); emit(); yaw.value = pitch.value = '0'; zoom.value = '1';
});
let frame = 0, last = 0;
function render(time: number) {
  frame = requestAnimationFrame(render);
  if (time - last < 32) return; last = time;
  for (let id = 0; id < 11; id++) {
    let points;
    if (id === 10) points = inner.flatMap((p, i) => edge(p, inner[(i + 1) % 5]));
    else if (id >= 5) { const k = id - 5; points = [...edge(tips[k], inner[(k + 4) % 5]), ...edge(inner[(k + 4) % 5], inner[k]), ...edge(inner[k], tips[k])]; }
    else points = [...edge(tips[id], inner[id]), ...edge(inner[id], tips[(id + 1) % 5]), ...Array.from({length:17}, (_, i) => project(0, (id + 1) * 72 - i * 72 / 16))];
    document.querySelector(`#zone-shape-${id}`)!.setAttribute('d', path(points));
  }
  document.querySelector('#horizon-rim-path')!.setAttribute('d', path(Array.from({length:65}, (_, i) => project(0, i * 360 / 64))));
  layer.renderFrame({ time, project,
    scale: Number(zoom.value), enabled: true, deploying: document.querySelector<HTMLInputElement>('#deploy')!.checked });
  const canvas = host.querySelector('canvas');
  document.querySelector('#readout')!.textContent = `Framebuffer ${canvas?.width} × ${canvas?.height} · ${host.querySelectorAll('.pk-board-agent').length} historical participants`;
}
frame = requestAnimationFrame(render);
if (import.meta.hot) import.meta.hot.dispose(() => { cancelAnimationFrame(frame); roundPreview?.destroy(); layer.destroy(); delete (window as any).openLiveRound; });
