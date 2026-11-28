import {describe,expect,test} from 'bun:test';
import '../public/arcanaTrickEngine.js';
import {buildCardInspection} from '../src/shared/card-inspection.js';
import {getCard} from '../src/cards/index.js';

const engine=(globalThis as any).ArcanaTrickEngine;
const card=(extra:any={})=>({card_id:9,suit:'cups',rank:14,is_major:false,inverted:false,...extra});
const page=(model:any,id:string)=>model.pages.find((p:any)=>p.id===id);
const value=(model:any,id:string,name:string)=>page(model,id)?.rows?.find((r:any)=>r.label===name)?.value;

describe('Card inspection read model',()=>{
  test('surfaces canonical artwork, all stored stats, symbolism, and complete lore without a round',()=>{
    const model=buildCardInspection(card()),definition=getCard('cups',14)!;
    expect(model).toMatchObject({title:'King of Cups',orientation:'upright',hidden:false,art:definition.styling.artAsset});
    expect(model).toMatchObject({artSrc:definition.styling.artAsset,isInverted:false,subtitle:'Cups · Upright'});
    expect(model.pages.map(p=>p.id)).toEqual(['artwork','sacred-seven','planetary','symbolism','lore']);
    expect(page(model,'sacred-seven').rows).toHaveLength(7);
    expect(page(model,'planetary').rows).toHaveLength(11);
    expect(page(model,'planetary').rows.some((r:any)=>r.label==='Kinetic alignment')).toBe(false);
    expect(page(model,'lore').keywords).toEqual(definition.lore.keywords);
    expect(page(model,'lore').paragraphs).toContain(definition.lore.description);
    expect(page(model,'lore').paragraphs).toContain(`Inverted: ${definition.lore.reversed}`);
    expect(value(model,'symbolism','Sun affinity')).toBe(String(definition.planetaryAffinity[0]));
    expect(page(model,'melee')).toBeUndefined();
  });
  test('uses the current round ladder and referee rather than static card trick metadata',()=>{
    const major=card({rank:1,is_major:true,suit:'wands',inverted:true});
    const model=buildCardInspection(major,{table:{trumpSuit:'cups',ladder:{1:87}},engine});
    expect(value(model,'melee','Frozen Major potency')).toBe('87');
    expect(value(model,'melee','Card Pentacles')).toBe(String(engine.counterValue(major)));
    expect(value(model,'melee','Round trump')).toBe('Cups');
    expect(value(model,'melee','Current rule eligibility')).toBe('Not confirmed');
    expect(buildCardInspection(major,{table:{trumpSuit:'cups',ladder:{1:12}},engine}).pages).not.toEqual(model.pages);
  });
  test('describes the Fool as the Excuse despite the catalog trickPower value',()=>{
    const fool=card({rank:0,is_major:true,suit:'major'});
    expect(getCard('major',0)!.trickEngine.trickPower).toBe(1000);
    const model=buildCardInspection(fool,{table:{trumpSuit:'wands',ladder:{0:99}},engine});
    expect(value(model,'melee','Melee role')).toBe('Excuse · cannot win a trick');
    expect(value(model,'melee','Frozen Major potency')).toBeUndefined();
    expect(page(model,'melee').paragraphs.join(' ')).toContain('retained Pentacles');
  });
  test('minor power, trump and inverted Pentacles reflect actual round data, including zero values',()=>{
    const model=buildCardInspection(card({rank:2,inverted:true}),{table:{trumpSuit:'cups'},engine});
    expect(value(model,'melee','Minor trick rank')).toBe(String(engine.MINOR_TRICK_POWER[2]));
    expect(value(model,'melee','Card Pentacles')).toBe('0');
    expect(value(model,'melee','Suit role')).toBe('Trump suit');
    const king=buildCardInspection(card({inverted:true}),{table:{trumpSuit:'wands'},engine});
    expect(value(king,'melee','Card Pentacles')).toBe('5');
    expect(value(king,'melee','Suit role')).toBe('Non-trump suit');
  });
  test('only explicit caller guidance supplies rule eligibility and no seat hands are inspected',()=>{
    const table:any={trumpSuit:'cups',get seats(){throw Error('Private opponent hands must not be read');}};
    const model=buildCardInspection(card({legal:false,legalityExplanation:'Follow Wands first.'}),{table,engine});
    expect(value(model,'melee','Current rule eligibility')).toBe('Not legal for the current trick');
    expect(page(model,'melee').paragraphs).toContain('Follow Wands first.');
    expect(value(buildCardInspection(card({legal:true}),{table,engine}),'melee','Current rule eligibility')).toBe('Legal for the current trick');
  });
  test('does not expose any identity, art, values, or page data for a face-down card',()=>{
    const secret:any={faceDown:true,get title(){throw Error('Hidden data must not be read');}};
    const model=buildCardInspection(secret,{table:{trumpSuit:'cups'},engine});
    expect(model).toMatchObject({title:'Face-down card',art:null,orientation:'unknown',hidden:true});
    expect(model.pages.map(p=>p.id)).toEqual(['artwork']);
    for(const hidden of [{isFaceDown:true},{face_down:true}])expect(buildCardInspection(card(hidden)).hidden).toBe(true);
  });
  test('keeps collection values separate, preserves legitimate zero, and never fabricates missing stats',()=>{
    const model=buildCardInspection(card({attack:0,health:43,armour:null,cooldownMs:0,level:2}),{table:{trumpSuit:'cups'},engine});
    expect(value(model,'collection','Attack')).toBe('0');
    expect(value(model,'collection','Health')).toBe('43');
    expect(value(model,'collection','Cooldown (ms)')).toBe('0');
    expect(value(model,'collection','Armour')).toBeUndefined();
    expect(value(model,'collection','Level')).toBe('2');
    expect(page(buildCardInspection(card()),'collection')).toBeUndefined();
    expect(value(model,'melee','Minor trick rank')).toBe(String(engine.MINOR_TRICK_POWER[14]));
  });
  test('missing referee, ladder, and unknown orientation remain explicitly unavailable',()=>{
    const raw=card({rank:1,is_major:true,inverted:null});
    const model=buildCardInspection(raw,{table:{trumpSuit:'unknown'},engine:null});
    expect(model.orientation).toBe('unknown');
    expect(value(model,'melee','Card Pentacles')).toBe('Not available');
    expect(value(model,'melee','Frozen Major potency')).toBe('Not available');
    expect(value(model,'melee','Round trump')).toBe('Not available');
    expect(value(buildCardInspection(card(),{table:{trumpSuit:'cups'},engine:null}),'melee','Minor trick rank')).toBe('Not available');
  });
  test('supports SDK suit tags, camel casing, and generated roman Major rank without mutating input',()=>{
    const raw=Object.freeze({cardId:23,suit:{tag:'Wands'},rank:'XIX',isMajor:true,inverted:false,attack:31});
    const model=buildCardInspection(raw);
    expect(model.title).toBe('The Sun');
    expect(model.art).toBe(getCard('major',19)!.styling.artAsset);
    expect(value(model,'collection','Attack')).toBe('31');
    expect(raw.rank).toBe('XIX');
    expect(buildCardInspection(card({suit:{tag:'Cups'}})).title).toBe('King of Cups');
  });
  test('malformed card identity does not acquire a made-up catalog or round score',()=>{
    const model=buildCardInspection({title:'Unidentified card',rank:99,suit:'missing'},{table:{trumpSuit:'wands'},engine});
    expect(model.title).toBe('Unidentified card');
    expect(model.art).toBeNull();
    expect(page(model,'sacred-seven')).toBeUndefined();
    expect(value(model,'melee','Card Pentacles')).toBe('Not available');
    expect(value(model,'melee','Minor trick rank')).toBe('Not available');
  });
});
