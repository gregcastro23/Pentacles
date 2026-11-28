import { describe, expect, test } from 'bun:test';
import { createPlayerSetup, loadPlayerSetup, practiceCardsForSetup, prepareMomentChart,
  savePlayerSetup, updatePlayerSetup, consentAwarePlayerStorage, PLAYER_SETUP_STORAGE_KEY } from '../src/onboarding/player-setup.js';
import { prepareNatal } from '../src/onboarding/natal.js';
import { chartToNatal } from '../src/net/natal-payload.js';
import { dealHandFromCards } from '../src/alchm-chart/deck.js';

const now = Date.UTC(2026, 10, 27, 17, 42, 36, 123);
const birth = { date:'2000-01-01',time:'07:00',timezone:'America/New_York',lat:'40.7128',lon:'-74.006',unknownTime:false,utcOffset:'' };
const memoryStorage = () => {
  const rows = new Map<string,string>();
  return { rows,getItem:(key:string) => rows.get(key) ?? null,setItem:(key:string,value:string) => { rows.set(key,value); } };
};

describe('Quick practice player setup', () => {
  test('storage follows the existing preference, including revocation after setup has opened', () => {
    const raw=memoryStorage(); let allowed=false;
    const storage=consentAwarePlayerStorage(raw,() => allowed), profile=createPlayerSetup({now,chartSource:'birth',birth});
    expect(savePlayerSetup(profile,storage).chartSource).toBe('birth');
    expect(raw.rows.size).toBe(0); expect(loadPlayerSetup(storage)).toBeNull();
    allowed=true; savePlayerSetup(profile,storage); expect(loadPlayerSetup(storage)?.handle).toBe('Seeker');
    const before=raw.rows.get(PLAYER_SETUP_STORAGE_KEY);
    allowed=false; savePlayerSetup(updatePlayerSetup(profile,{handle:'Other'}),storage);
    expect(raw.rows.get(PLAYER_SETUP_STORAGE_KEY)).toBe(before); expect(loadPlayerSetup(storage)).toBeNull();
  });
  test('current moment is a complete frozen chart with explicit practice provenance and no birth-angle claim', () => {
    const setup = createPlayerSetup({ now });
    expect(setup).toMatchObject({ version:1,kind:'practice-player',handle:'Seeker',chartSource:'moment',capturedAtMs:now,birthInput:null });
    expect(setup.chart).toMatchObject({ birth_unix:Math.floor(now / 1000),birth_timezone:'UTC',birth_lat:0,birth_lon:0,
      time_known:false,ascendant:0,midheaven:0 });
    expect(setup.chart.placements).toHaveLength(10);
    expect(setup.faction).toBe(setup.picks[0].id);
    expect(() => chartToNatal(setup.chart)).not.toThrow();
    expect((setup as any).identity).toBeUndefined();
    expect((setup as any).registered).toBeUndefined();
  });

  test('the moment uses the same planetary calculation as the existing natal builder', () => {
    const instant = Date.UTC(2000,0,1,12);
    const moment = prepareMomentChart({ now:instant,lat:40.7128,lon:-74.006 });
    const natal = prepareNatal({ handle:'Seeker',date:'2000-01-01',time:'12:00',timezone:'UTC',lat:'40.7128',lon:'-74.006' },now).chart;
    expect(moment.placements).toEqual(natal.placements);
    expect(moment.birth_unix).toBe(natal.birth_unix);
    expect(moment.time_known).toBe(false);
    expect(moment.ascendant).toBe(0);
  });

  test('name, faction, and appearance edits never recapture the chart; all ten practice factions can be chosen', () => {
    const initial = createPlayerSetup({ now,handle:'  Astral Fox  ',observer:{lat:-33,lon:151} });
    const serialized = JSON.stringify(initial);
    for (let faction=0; faction<10; faction++) {
      const edited = updatePlayerSetup(initial,{ handle:'River',faction,avatar:{bodyStyle:'armor',garmentColor:'#AB12CD'} });
      expect(edited.faction).toBe(faction); expect(edited.handle).toBe('River');
      expect(edited.chart).toEqual(initial.chart); expect(edited.capturedAtMs).toBe(now);
      expect(edited.avatar).toMatchObject({bodyStyle:'armor',garmentColor:'#ab12cd'});
      expect(edited.avatar.skinColor).toBe(initial.avatar.skinColor);
    }
    expect(JSON.stringify(initial)).toBe(serialized);
    expect(() => updatePlayerSetup(initial,{faction:10})).toThrow('faction');
    expect(() => updatePlayerSetup(initial,{handle:'<script>'})).toThrow('name');
    expect(updatePlayerSetup(initial,{now:now+10000}).chart.birth_unix).toBe(Math.floor(now/1000)+10);
  });

  test('birth mode uses validated timezone-aware inputs and retains only editable birth fields', () => {
    const setup = createPlayerSetup({ now,handle:'Nova',chartSource:'birth',birth:{...birth,unexpected:'drop'} as any,faction:8 });
    expect(setup.chart).toEqual(prepareNatal({...birth,handle:'Nova'},now).chart);
    expect(setup.birthInput).toEqual(birth);
    expect(setup.faction).toBe(8);
    expect(updatePlayerSetup(setup,{handle:'Star'}).chart).toEqual(setup.chart);
    expect(() => createPlayerSetup({now,chartSource:'birth',birth:{...birth,date:'2001-02-29'}})).toThrow('valid birth date');
    expect(() => createPlayerSetup({now,chartSource:'birth',birth:{...birth,date:'2020-11-01',time:'01:30'}})).toThrow('occurred twice');
    const noTime = createPlayerSetup({now,chartSource:'birth',birth:{...birth,time:'',unknownTime:true}});
    expect(noTime.chart.time_known).toBe(false); expect(noTime.chart.ascendant).toBe(0);
    const changed = updatePlayerSetup(setup,{chartSource:'moment',now:now+1000});
    expect(changed.chartSource).toBe('moment'); expect(changed.birthInput).toBeNull();
    expect(changed.chart.birth_unix).toBe(Math.floor(now/1000)+1);
  });

  test('safe local persistence preserves the frozen chart and strips server claims or extra chart fields', () => {
    const storage = memoryStorage(), setup = createPlayerSetup({now,chartSource:'birth',birth});
    const saved = savePlayerSetup({...setup,identity:'not-a-player',registered:true,
      chart:{...setup.chart,privateField:'drop'}} as any,storage);
    expect(loadPlayerSetup(storage)).toEqual(saved);
    expect((saved as any).identity).toBeUndefined(); expect((saved as any).registered).toBeUndefined();
    expect((saved.chart as any).privateField).toBeUndefined(); expect(saved.birthInput).toEqual(birth);
    saved.chart.placements[0].sign = 11;
    expect(loadPlayerSetup(storage)?.chart).toEqual(setup.chart);
    storage.setItem(PLAYER_SETUP_STORAGE_KEY,JSON.stringify({...setup,kind:'server-player'}));
    expect(loadPlayerSetup(storage)).toBeNull();
  });

  test('malformed or unavailable storage and invalid chart state cannot block a new practice player', () => {
    expect(loadPlayerSetup(null)).toBeNull();
    expect(loadPlayerSetup({ getItem:() => '{bad' } as any)).toBeNull();
    const unavailable = {getItem() {throw new Error('unavailable');},setItem() {throw new Error('quota');}};
    const setup = createPlayerSetup({now});
    expect(loadPlayerSetup(unavailable)).toBeNull(); expect(savePlayerSetup(setup,unavailable)).toEqual(setup);
    const storage = memoryStorage();
    storage.setItem(PLAYER_SETUP_STORAGE_KEY,JSON.stringify({...setup,chart:{...setup.chart,placements:[]}}));
    expect(loadPlayerSetup(storage)).toBeNull();
    storage.setItem(PLAYER_SETUP_STORAGE_KEY,JSON.stringify({...setup,capturedAtMs:now+60000}));
    expect(loadPlayerSetup(storage)).toBeNull();
    expect(() => createPlayerSetup({now:NaN})).toThrow('captured time');
    expect(() => prepareMomentChart({now,lat:91})).toThrow('coordinates');
  });

  test('the selected chart produces deterministic training cards with preserved inversion and no live mint', () => {
    const setup = createPlayerSetup({now}), cards = practiceCardsForSetup(setup);
    expect(cards.length).toBeGreaterThanOrEqual(25);
    expect(new Set(cards.map(card => card.card_id)).size).toBe(cards.length);
    expect(cards.every((card,index) => card.card_id === 50000+index && card.inverted === !!card.retro)).toBe(true);
    expect(cards).toEqual(practiceCardsForSetup(updatePlayerSetup(setup,{handle:'New Name',avatar:{hairStyle:'bun'}})));
    const earlier = practiceCardsForSetup(createPlayerSetup({now:Date.UTC(2000,0,1,12)}));
    expect(cards.map(card => [card.suit,card.rank,card.inverted])).not.toEqual(earlier.map(card => [card.suit,card.rank,card.inverted]));
    const hand = dealHandFromCards(cards,123);
    expect(hand).toHaveLength(12); expect(hand.filter(card => card.is_major).length).toBeLessThanOrEqual(3);
    expect(hand.every(card => card.inverted === cards.find(source => source.card_id === card.card_id)?.inverted)).toBe(true);
  });
});
