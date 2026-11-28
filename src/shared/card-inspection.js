import {getCard,STORED_PLANETARY_AXES,PLANET_BODIES} from '../cards/index.js';
import {ARCANA_NAMES,ARCANA_NUMERALS,rankName} from '../alchm-chart/deck.js';

const SUITS=['wands','cups','swords','pentacles'];
const SACRED=['power','resonance','wisdom','charisma','intuition','adaptability','vitality'];
const label=value=>String(value).replace(/([a-z])([A-Z])/g,'$1 $2').replace(/^./,char=>char.toUpperCase());
const text=value=>value==null?'':String(value);
const tag=value=>typeof value==='string'?value:typeof value?.tag==='string'?value.tag:'';
const finite=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const row=(name,value)=>({label:name,value:text(value)});
const known=value=>value!==null&&value!==undefined&&value!=='';
const fields=(source,keys)=>keys.flatMap(([key,name])=>known(source?.[key])?[row(name,source[key])]:[]);

/**
 * Read-only card pages. Catalog values are labeled separately from supplied
 * collection values and the current table's referee. `legal` and
 * `legalityExplanation` must be supplied by the caller's own-hand guidance;
 * this module never reads any seat's hand or calculates permission to play.
 */
export function buildCardInspection(raw,{table=null,engine=globalThis.ArcanaTrickEngine}={}) {
  const card=raw&&typeof raw==='object'?raw:{};
  if(card.faceDown===true||card.isFaceDown===true||card.face_down===true){
    return{title:'Face-down card',subtitle:'Not revealed',art:null,artSrc:null,isInverted:false,orientation:'unknown',orientationLabel:'Not revealed',hidden:true,
      pages:[{id:'artwork',title:'Face-down card',description:'This card has not been revealed. Its identity, artwork, and readings remain hidden.'}]};
  }
  const suit=tag(card.suit).trim().toLowerCase();
  const isMajor=card.is_major===true||card.isMajor===true||card.major===true||card.kind==='major'||card.arcana==='major'||suit==='major';
  const roman=typeof card.rank==='string'?ARCANA_NUMERALS.indexOf(card.rank.trim()):-1;
  const candidate=roman>=0&&isMajor?roman:Number(card.rank);
  const rank=known(card.rank)&&Number.isInteger(candidate)&&candidate>=(isMajor?0:1)&&candidate<=(isMajor?21:14)?candidate:null;
  const definition=rank===null?null:getCard(isMajor?'major':suit,rank);
  const title=definition?.name||card.title||card.name||(rank!==null?(isMajor?ARCANA_NAMES[rank]:SUITS.includes(suit)?`${rankName(rank)} of ${label(suit)}`:null):null)||'Unknown card';
  const inverted=typeof card.inverted==='boolean'?card.inverted:typeof card.is_inverted==='boolean'?card.is_inverted:typeof card.retrograde==='boolean'?card.retrograde:null;
  const orientation=inverted===true?'inverted':inverted===false?'upright':'unknown';
  const orientationLabel=inverted===null?'Orientation not recorded':inverted?'Inverted':'Upright';
  const art=card.artAsset||card.art_asset||card.styling?.artAsset||definition?.styling?.artAsset||null;
  const pages=[{id:'artwork',title:'Artwork',description:definition?.symbolism?.goldenDawnTitle||'Explore this card.',
    rows:[row('Card',title),row('Orientation',orientationLabel)]}];

  if(table){
    const trump=tag(table.trumpSuit??table.trump_suit).trim().toLowerCase();
    const normalized={card_id:card.card_id??card.cardId,rank,suit:SUITS.includes(suit)?suit:'wands',is_major:isMajor,inverted};
    const valid=rank!==null&&(isMajor||SUITS.includes(suit));
    const excuse=valid&&isMajor&&rank===(engine?.EXCUSE_ARCANA??0);
    let pentacles=null;
    if(valid&&inverted!==null&&typeof engine?.counterValue==='function'){
      try{const value=engine.counterValue(normalized);if(finite(value)!==null&&value>=0)pentacles=value;}catch{ /* Referee data remains unavailable. */ }
    }
    const rows=[row('Round trump',SUITS.includes(trump)?label(trump):'Not available'),row('Card Pentacles',pentacles===null?'Not available':pentacles)];
    const paragraphs=['These readings use this round’s frozen ladder and trick referee. Collection battle stats are shown on their own page.'];
    if(excuse){rows.push(row('Melee role','Excuse · cannot win a trick'));paragraphs.push('The Fool is the Excuse: it cannot win. Its retained Pentacles are recorded separately from the winning capture.');}
    else if(isMajor){
      const potency=valid?finite(table.ladder?.[rank]):null;
      rows.push(row('Frozen Major potency',potency===null?'Not available':potency));
      paragraphs.push('A Major Arcana beats a minor suit. The frozen round ladder orders the Majors.');
    }else{
      const power=valid?finite(engine?.MINOR_TRICK_POWER?.[rank]):null;
      rows.push(row('Minor trick rank',power===null?'Not available':power));
      rows.push(row('Suit role',!SUITS.includes(suit)||!SUITS.includes(trump)?'Not available':suit===trump?'Trump suit':'Non-trump suit'));
    }
    if(typeof card.legal==='boolean'){
      rows.push(row('Current rule eligibility',card.legal?'Legal for the current trick':'Not legal for the current trick'));
      if(typeof card.legalityExplanation==='string'&&card.legalityExplanation.trim())paragraphs.push(card.legalityExplanation);
      paragraphs.push('Rule eligibility does not change whose turn it is or submit a card.');
    }else rows.push(row('Current rule eligibility','Not confirmed'));
    if(inverted===null)paragraphs.push('Orientation was not recorded, so the card’s captured Pentacle value is not confirmed.');
    pages.push({id:'melee',title:'Melee',description:'Current round readings',rows,paragraphs});
  }

  const suppliedStats=[
    ['Attack',card.attack??card.atk],['Health',card.health??card.hp],['Armour',card.armour??card.arm],
    ['Cooldown (ms)',card.cooldown_ms??card.cooldownMs??card.cd],['Level',card.level],
  ].flatMap(([name,value])=>finite(value)!==null?[row(name,value)]:[]);
  if(suppliedStats.length)pages.push({id:'collection',title:'Collection stats',description:'Supplied card values for collection and siege play. Melee trick rank and captured Pentacles use the round’s rules.',rows:suppliedStats});
  if(definition){
    pages.push({id:'sacred-seven',title:'Sacred seven',description:'Static card catalog readings · 0–100',
      rows:SACRED.flatMap(key=>finite(definition.sacredStats?.[key])!==null?[row(label(key),definition.sacredStats[key])]:[])});
    pages.push({id:'planetary',title:'Planetary stats',description:'Eleven stored card catalog readings · 0–100. Kinetic alignment requires a separate live transit reading.',
      rows:STORED_PLANETARY_AXES.flatMap(key=>finite(definition.planetaryStats?.[key])!==null?[row(label(key),definition.planetaryStats[key])]:[])});
    const symbolic=definition.symbolism||{};
    const symbols=fields(symbolic,[['goldenDawnTitle','Traditional title'],['element','Element'],['planetaryBody','Planetary body'],['zodiacSign','Zodiac sign'],['chaldeanRuler','Decan ruler'],['triplicitySign','Triplicity sign'],['triplicityRuler','Triplicity ruler'],['hebrewLetter','Hebrew letter'],['treeOfLifePath','Tree of Life path']]);
    if(Array.isArray(symbolic.decanRange)&&symbolic.decanRange.length===2)symbols.push(row('Decan range',`${symbolic.decanRange[0]}°–${symbolic.decanRange[1]}°`));
    for(const [index,name]of PLANET_BODIES.entries()){
      const score=finite(definition.planetaryAffinity?.[index]);
      if(score!==null)symbols.push(row(`${name} affinity`,score>0?`+${score}`:score));
    }
    pages.push({id:'symbolism',title:'Symbolism & affinities',description:'Traditional correspondences and static catalog faction affinities.',rows:symbols});
    const lore=definition.lore||{};
    pages.push({id:'lore',title:'Meaning & description',description:'Card catalog interpretation',
      keywords:Array.isArray(lore.keywords)?lore.keywords.map(text):[],
      paragraphs:[lore.description,lore.upright?`Upright: ${lore.upright}`:null,lore.reversed?`Inverted: ${lore.reversed}`:null].filter(Boolean)});
  }
  return{title:text(title),subtitle:`${isMajor?'Major Arcana':SUITS.includes(suit)?label(suit):'Card'} · ${orientationLabel}`,
    art:art?text(art):null,artSrc:art?text(art):null,isInverted:inverted===true,orientation,orientationLabel,hidden:false,pages};
}
