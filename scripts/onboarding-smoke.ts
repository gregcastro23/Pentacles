// Real reducer acceptance for synthetic charts; explicitly restricted to loopback.
import assert from 'node:assert/strict';
import { prepareNatal } from '../src/onboarding/natal.js';
import { chartToNatal, planetEnum } from '../src/net/natal-payload.js';
import { readNatalChart } from '../src/net/natal-chart.js';
const uri = process.env.MULTIPLAYER_TEST_URI;
const db = process.env.MULTIPLAYER_TEST_DB;
assert(uri && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(uri).hostname), 'Explicit loopback MULTIPLAYER_TEST_URI required');
assert(db?.startsWith('pentacles-human-test'), 'Explicit disposable MULTIPLAYER_TEST_DB required');
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null, setItem() {} } });
(globalThis as any).window = {};
const { spacetime } = await import('../src/net/spacetime.js');
const fixtures = [
  { date:'2000-01-01', time:'07:00', timezone:'America/New_York', lat:'0', lon:'0' },
  { date:'2000-01-01', time:'', timezone:'America/New_York', lat:'0', lon:'0', unknownTime:true },
  { date:'2020-11-01', time:'01:30', timezone:'America/New_York', lat:'40', lon:'-74', utcOffset:'-05:00' },
  { date:'1980-06-01', time:'18:45', timezone:'Asia/Kathmandu', lat:'27.7', lon:'85.3' },
];
for (const [index, fixture] of fixtures.entries()) {
  const { chart, picks } = prepareNatal({ ...fixture, handle:'Synthetic Chart' });
  for (const pick of picks) {
    const net = new (spacetime.constructor as any)();
    Object.assign(net, { base:uri, db, token:null, authToken:null });
    try {
      assert(await net.connect(), 'test client connection failed');
      await net.callReducer('create_player', [`Chart Test ${index} ${pick.id}`,chartToNatal(chart),planetEnum(pick.id)]);
      const restored = await readNatalChart(net);
      assert(restored, 'private natal snapshot missing');
      assert.equal(Number(restored.birth_unix), chart.birth_unix);
      assert.equal(Number(restored.birth_lat), chart.birth_lat);
      assert.equal(Number(restored.birth_lon), chart.birth_lon);
      assert.equal(restored.time_known, chart.time_known);
      assert.equal(restored.placements.length, 10);
      const cards = await net.query('SELECT * FROM card');
      assert(cards.filter((c: any) => String(c.owner?.__identity__ ?? c.owner).replace(/^0x/,'') === String(net.identity).replace(/^0x/,'')).length >= 12, 'complete starter deck required');
    } finally { net.disconnect(); }
  }
}
console.log('PASS 12 real registrations: every recommended faction accepted; exact private birth instant, coordinates and time-known flag restored; complete server decks.');
