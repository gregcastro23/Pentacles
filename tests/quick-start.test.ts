import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createVesselDocument } from './helpers/vessel-dom';
import { createQuickStart } from '../src/onboarding/quick-start.js';
import { PLAYER_SETUP_STORAGE_KEY, createPlayerSetup } from '../src/onboarding/player-setup.js';
import { normalizePlayerAvatar } from '../src/onboarding/player-avatar-model.js';
import { DemoSession } from '../src/alchm-chart/demo-session.js';
import { demoGrantForChart } from '../src/alchm-chart/demo-economy.js';

const fixedNow = Date.UTC(2026, 10, 27, 12, 0, 0);
const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const welcomeMarkup = source.slice(source.indexOf('  <!-- ===================== ONBOARDING OVERLAY'),
  source.indexOf('  <!-- ===================== MAIN APPLICATION SHELL'));
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
let doc: any;
let setup: any;
let previews: any[];
const saved = new Map<string, string>();
const storage = { getItem:(key: string) => saved.get(key) ?? null, setItem:(key: string,value: string) => saved.set(key,value) };
class Preview {
  host: any;
  snapshots: any[];
  disposed = false;
  constructor(host: any, profile: any) { this.host = host; this.snapshots = [structuredClone(profile)]; previews.push(this); }
  update(profile: any) { this.snapshots.push(structuredClone(profile)); }
  destroy() { this.disposed = true; }
}
const el = (id: string) => doc.getElementById(id);
function change(id: string, value: string) { el(id).value = value; el(id).dispatchEvent({type:'input'}); }
function selectSource(source: 'birth' | 'moment') {
  el('ob-chart-current').checked = source === 'moment';
  el('ob-chart-birth').checked = source === 'birth';
  el(source === 'birth' ? 'ob-chart-birth' : 'ob-chart-current').dispatchEvent({type:'change'});
}
function create(options: any = {}) {
  setup = createQuickStart({ doc, storage, now:() => fixedNow,
    observer:() => ({lat:40,lon:-74}), loadPreview:() => Preview,
    onPlay:() => true, ...options });
  return setup;
}
beforeEach(() => {
  doc = createVesselDocument(); doc.body.innerHTML = welcomeMarkup;
  // The shared minimal DOM fixture has no native removeAttribute method.
  for (const node of doc.querySelectorAll('*')) node.removeAttribute = (name: string) => node.attrs.delete(name);
  el('onboarding-overlay').style.display = 'flex';
  el('onboarding-step-1').style.display = 'flex'; el('onboarding-step-2').style.display = 'none';
  previews = []; saved.clear(); setup = undefined;
});
afterEach(() => setup?.destroy());

describe('Demo-first player setup', () => {
  test('a paused round resumes its frozen deal without preparing a new wager, including incomplete next-round edits',async()=>{
    let resumes=0,starts=0;
    create({getRound:()=>({state:'Playing',currentTrick:4}),onResume:()=>{resumes++;},onPlay:()=>{starts++;return true;}});
    expect(el('ob-play-label').textContent).toContain('Resume your melee');
    expect(el('ob-play-detail').textContent).toContain('Trick 4 of 12');
    selectSource('birth');change('ob-date','');await setup.start();
    expect(resumes).toBe(1);expect(starts).toBe(0);
  });

  test('a second page offers explicit recovery without refunding another active entry on open',async()=>{
    const profile=createPlayerSetup({now:fixedNow}),owner=new DemoSession({storage});
    const table=owner.registerRound({isPractice:true,state:'Playing',tableId:9000,currentTrick:1,
      practiceChart:profile.chart,seats:[{seatId:1},{seatId:2}],plays:[],tricks:[],trickPlays:[]},{entryUnits:.25});
    const spent=owner.snapshot().balances,newPage=new DemoSession({storage});let starts=0;
    create({demoSession:newPage,onPlay:()=>{starts++;return true;}});
    expect(newPage.snapshot().balances).toEqual(spent);
    expect(el('ob-demo-recovery').hidden).toBe(false);expect(el('ob-practice-btn').disabled).toBe(true);
    await setup.start();expect(starts).toBe(0);
    expect(el('ob-setup-status').textContent).toContain('Recover the unfinished');
    el('ob-demo-recover').click();
    expect(el('ob-demo-recovery').hidden).toBe(true);expect(el('ob-practice-btn').disabled).toBe(false);
    expect(newPage.snapshot().balances).toEqual(demoGrantForChart(profile.chart).allocated);
    expect(()=>owner.assertEntryActive(table)).toThrow();
    const refunded=newPage.snapshot().balances;el('ob-demo-recover').click();
    expect(newPage.snapshot().balances).toEqual(refunded);
    await setup.start();expect(starts).toBe(1);
  });

  test('refreshing setup observes an entry closed elsewhere without a second refund',()=>{
    const profile=createPlayerSetup({now:fixedNow}),owner=new DemoSession({storage});
    const table=owner.registerRound({isPractice:true,state:'Playing',tableId:9000,
      practiceChart:profile.chart,seats:[{},{}],plays:[],tricks:[]},{entryUnits:.25});
    const newPage=new DemoSession({storage});create({demoSession:newPage});
    expect(el('ob-demo-recovery').hidden).toBe(false);
    owner.cancelRound(table);el('ob-demo-refresh').click();
    expect(el('ob-demo-recovery').hidden).toBe(true);
    expect(newPage.snapshot().balances).toEqual(demoGrantForChart(profile.chart).allocated);
    expect(el('ob-practice-btn').disabled).toBe(false);
  });

  test('new appearance controls reach the saved player and reset without changing the chart or name', async () => {
    create(); await flush();
    const chart=setup.prepare().chart;
    change('ob-handle','Custom Seeker');
    for (const [id,value] of Object.entries({'ob-avatar-height':'1.12','ob-avatar-build':'0.83',
      'ob-avatar-face':'angular','ob-avatar-face-accent':'glasses','ob-avatar-headwear':'crown',
      'ob-avatar-relic':'prism','ob-avatar-eyes':'#aabbcc'})) change(id,value);
    expect(setup.prepare().avatar).toMatchObject({height:1.12,build:.83,faceStyle:'angular',faceAccent:'glasses',
      headwear:'crown',relic:'prism',eyeColor:'#aabbcc'});
    expect(previews[0].snapshots.at(-1).avatar).toMatchObject({height:1.12,headwear:'crown'});
    el('ob-avatar-reset').click();
    const reset=setup.prepare();
    expect(reset.avatar).toEqual(normalizePlayerAvatar());
    expect(reset.chart).toEqual(chart); expect(reset.handle).toBe('Custom Seeker');
  });

  test('collection shows the chart allocation and cannot mint twice after metadata or moment edits', async () => {
    const session=new DemoSession({storage});
    const played: any[]=[];
    create({demoSession:session,onPlay:(profile: any,stake: number) => {played.push({profile,stake});return true;}});
    const grant=demoGrantForChart(setup.prepare().chart);
    expect(el('ob-esms-allocation').textContent).toContain(`Matter ${grant.allocated.matter.toFixed(2)}`);
    el('ob-esms-collect').click();
    expect(session.snapshot().balances).toEqual(grant.allocated);
    expect(el('ob-esms-collect').disabled).toBe(true);
    change('ob-handle','Renamed'); el('ob-refresh-moment').click();
    el('ob-esms-collect').click();
    expect(session.snapshot().balances).toEqual(grant.allocated);
    expect(el('ob-play-label').textContent).toBe('Forge & play melee →');
    el('ob-entry-stake').value='0.5'; el('ob-entry-stake').dispatchEvent({type:'change'});
    expect(el('ob-entry-quote').textContent).toContain('Six-seat prize pot: 3.00');
    await setup.start();
    expect(played[0]).toMatchObject({profile:{handle:'Renamed'},stake:.5});
  });

  test('invalid birth details disable collection and never add resources', () => {
    const session=new DemoSession({storage}); create({demoSession:session});
    selectSource('birth');
    expect(el('ob-esms-collect').disabled).toBe(true);
    expect(el('ob-esms-allocation').textContent).toContain('Complete your birth details');
    el('ob-esms-collect').click();
    expect(session.snapshot().balances).toEqual({essence:0,spirit:0,matter:0,substance:0});
  });

  test('unaffordable wagers explain how to recover without opening or debiting a round', async () => {
    const session=new DemoSession({storage}); let starts=0;
    create({demoSession:session,onPlay:() => {starts++;return true;}});
    el('ob-entry-stake').value='100';
    await setup.start();
    expect(starts).toBe(0);
    expect(el('ob-setup-status').textContent).toContain('choose a smaller stake');
    expect(session.snapshot().balances).toEqual({essence:0,spirit:0,matter:0,substance:0});
    el('ob-entry-stake').value='.25'; await setup.start();
    expect(starts).toBe(1); expect(el('ob-setup-status').textContent).toBe('');
  });

  test('the default moment player starts on the first click with the chosen name, faction, and avatar', async () => {
    const played: any[] = [];
    create({onPlay:(profile: any) => { played.push(profile); return true; }});
    await flush();
    expect(el('ob-chart-current').checked).toBe(true);
    expect(el('ob-birth-details').hidden).toBe(true);
    change('ob-handle','Astral Seeker'); change('ob-faction','4');
    change('ob-avatar-body','armor'); change('ob-avatar-hair','bun');
    change('ob-avatar-garment','#563a78'); change('ob-avatar-skin','#925f41');
    el('ob-practice-btn').click(); await flush();
    expect(played).toHaveLength(1);
    expect(played[0]).toMatchObject({kind:'practice-player',handle:'Astral Seeker',faction:4,chartSource:'moment',capturedAtMs:fixedNow,
      avatar:{bodyStyle:'armor',hairStyle:'bun',garmentColor:'#563a78',skinColor:'#925f41'}});
    expect(played[0].chart.placements).toHaveLength(10);
    expect(played[0].chart.birth_unix).toBe(fixedNow/1000);
    expect(played[0].chart.time_known).toBe(false);
    expect(JSON.parse(saved.get(PLAYER_SETUP_STORAGE_KEY)!)).toEqual(played[0]);
    expect(previews[0].snapshots.at(-1)).toMatchObject({handle:'Astral Seeker',faction:4,avatar:{bodyStyle:'armor'}});
    expect(el('ob-setup-status').textContent).toBe('');
    expect(el('ob-practice-btn').disabled).toBe(false);
  });

  test('metadata edits preserve the captured chart until an explicit moment refresh', () => {
    let now = fixedNow;
    create({now:() => now});
    const first = setup.prepare();
    now += 86400000;
    change('ob-handle','Next Seeker'); change('ob-faction','9'); change('ob-avatar-trim','#abcd12');
    const edited = setup.prepare();
    expect(edited.chart).toEqual(first.chart);
    expect(edited.capturedAtMs).toBe(first.capturedAtMs);
    expect(edited).toMatchObject({handle:'Next Seeker',faction:9,avatar:{trimColor:'#abcd12'}});
    el('ob-refresh-moment').click();
    const refreshed = setup.prepare();
    expect(refreshed.chart.birth_unix).toBe(now/1000);
    expect(refreshed.capturedAtMs).toBe(now);
    expect(refreshed.handle).toBe('Next Seeker');
  });

  test('invalid birth details block play visibly, while a complete form creates the selected birth chart', async () => {
    const played: any[] = [];
    create({onPlay:(profile: any) => { played.push(profile); return true; }});
    selectSource('birth');
    expect(el('ob-birth-details').hidden).toBe(false);
    expect(el('ob-birth-details').open).toBe(true);
    expect(el('ob-refresh-moment').hidden).toBe(true);
    await setup.start();
    expect(played).toEqual([]);
    expect(el('ob-setup-status').textContent.length).toBeGreaterThan(0);
    expect(doc.activeElement).toBe(el('ob-setup-status'));
    expect(el('onboarding-overlay').style.display).toBe('flex');
    expect(el('ob-practice-btn').disabled).toBe(false);
    for (const [id,value] of Object.entries({'ob-handle':'Birth Seeker','ob-date':'2000-01-01','ob-time':'07:00',
      'ob-timezone':'America/New_York','ob-lat':'40.7128','ob-lon':'-74.006'})) change(id,value);
    await setup.start();
    expect(played).toHaveLength(1);
    expect(played[0]).toMatchObject({handle:'Birth Seeker',chartSource:'birth',chart:{birth_unix:946728000,birth_lat:40.7128,birth_lon:-74.006,time_known:true}});
    expect(played[0].birthInput.timezone).toBe('America/New_York');
    expect(el('ob-setup-status').textContent).toBe('');
  });

  test('repeated starts stay locked until the selected round has opened', async () => {
    let finish!: (value: boolean) => void, starts = 0;
    create({onPlay:() => { starts++; return new Promise(resolve => { finish = resolve; }); }});
    const pending = setup.start();
    await setup.start(); el('ob-practice-btn').click();
    expect(starts).toBe(1);
    expect(el('ob-practice-btn').disabled).toBe(true);
    expect(el('ob-practice-btn').getAttribute('aria-busy')).toBe('true');
    finish(true); await pending;
    expect(el('ob-practice-btn').disabled).toBe(false);
    expect(el('ob-practice-btn').getAttribute('aria-busy')).toBe(null);
  });

  test('unavailable storage and a failed 3D preview still allow practice', async () => {
    let starts = 0;
    create({storage:{getItem(){ throw new Error('Private storage'); },setItem(){ throw new Error('Quota'); }},
      loadPreview:() => Promise.reject(new Error('WebGL unavailable')),onPlay:() => { starts++; return true; }});
    await flush();
    expect(el('ob-avatar-status').textContent).toContain('you can still play');
    await setup.start();
    expect(starts).toBe(1);
    expect(setup.getProfile().chartSource).toBe('moment');
    expect(el('ob-setup-status').textContent).toBe('');
  });

  test('destroying setup before a lazy preview resolves prevents resurrection and removes play listeners', async () => {
    let finish!: (value: any) => void, starts = 0;
    create({loadPreview:() => new Promise(resolve => { finish = resolve; }), onPlay:() => { starts++; return true; }});
    await flush(); setup.destroy(); finish(Preview); await flush();
    expect(previews).toHaveLength(0);
    el('ob-practice-btn').click(); await setup.start();
    expect(starts).toBe(0);
    expect(el('ob-avatar-fallback')).not.toBe(null);
  });

  test('a failed round start keeps the welcome available and the action retryable', async () => {
    let starts = 0;
    create({onPlay:() => { if (++starts === 1) throw new Error('Round engine is loading'); return true; }});
    await setup.start();
    expect(el('onboarding-overlay').style.display).toBe('flex');
    expect(el('ob-setup-status').textContent).toBe('Round engine is loading');
    expect(el('ob-practice-btn').disabled).toBe(false);
    await setup.start(); expect(starts).toBe(2);
    expect(el('ob-setup-status').textContent).toBe('');
  });

  test('keyboard navigation reaches native disclosures before wrapping inside welcome', () => {
    create();
    // Emulate the browser's layout visibility for closed native details. The
    // shared fixture intentionally does not perform layout or default Tab moves.
    for (const node of doc.querySelectorAll('*')) node.getClientRects = () => {
      let child = node;
      for (let ancestor = node.parentNode; ancestor; ancestor = ancestor.parentNode) {
        if (ancestor.style.display === 'none') return [];
        if (ancestor.tagName === 'DETAILS' && !ancestor.open
          && !(child.tagName === 'SUMMARY' && child.parentNode === ancestor)) return [];
        child = ancestor;
      }
      return node.isConnected ? [{}] : [];
    };
    let prevented = false;
    const key = () => ({type:'keydown',key:'Tab',preventDefault(){ prevented = true; }});
    el('ob-learn-btn').focus(); el('onboarding-overlay').dispatchEvent(key());
    expect(prevented).toBe(false); // Native Tab must reach the final disclosure.
    const finalSummary = el('ob-start-btn').closest('details').querySelector('summary');
    finalSummary.focus(); el('onboarding-overlay').dispatchEvent(key());
    expect(prevented).toBe(true);
    expect(doc.activeElement).toBe(el('ob-handle'));
  });

  test('opening setup restores the quick page and play focus; destruction releases its preview', async () => {
    create(); await flush();
    el('onboarding-overlay').style.display = 'none';
    el('onboarding-step-1').style.display = 'none'; el('onboarding-step-2').style.display = 'flex';
    setup.open();
    expect(el('onboarding-overlay').style.display).toBe('flex');
    expect(el('onboarding-step-1').style.display).toBe('flex');
    expect(el('onboarding-step-2').style.display).toBe('none');
    expect(doc.activeElement).toBe(el('ob-practice-btn'));
    expect(previews).toHaveLength(1);
    setup.destroy(); expect(previews[0].disposed).toBe(true);
  });
});
