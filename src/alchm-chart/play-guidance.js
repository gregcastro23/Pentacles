// A display projection of the same referee used for play acceptance. Only the
// visible pot and this player's own hand belong here; no opponent hand is read.
import { ARCANA_NAMES, rankName } from './deck.js';

const SUITS = ['wands', 'cups', 'swords', 'pentacles'];
const cap = value => value ? value[0].toUpperCase() + value.slice(1) : '';
const idOf = card => card?.card_id ?? card?.cardId ?? null;
const isExcuse = (card, engine) => card?.is_major
  && Number(card.rank) === (engine?.EXCUSE_ARCANA ?? 0);
const nameOf = card => !card ? 'Unknown card' : card.is_major
  ? ARCANA_NAMES[Number(card.rank)] || 'Major Arcana'
  : `${rankName(card.rank)} of ${cap(card.suit)}`;

function normalizedCard(source) {
  if (!source || typeof source !== 'object') return null;
  const major = source.is_major ?? source.isMajor;
  const rank = source.rank;
  const suit = typeof source.suit === 'string' ? source.suit.toLowerCase() : null;
  if (typeof major !== 'boolean' || !Number.isInteger(rank)
    || rank < (major ? 0 : 1) || rank > (major ? 21 : 14)
    || (!major && !SUITS.includes(suit))) return null;
  const card = { card_id:idOf(source), rank, suit:SUITS.includes(suit) ? suit : 'wands',
    is_major:major, inverted:source.inverted === true };
  return { ...card, title:nameOf(card) };
}

function pentaclesFor(card, engine) {
  if (!card || typeof engine?.counterValue !== 'function') return null;
  try {
    const value = engine.counterValue(card);
    return Number.isFinite(value) && value >= 0 ? value : null;
  } catch { return null; }
}

function explanationFor(card, legal, engineReason, lead, trumpSuit, engine) {
  if (legal === null) return 'Card rules are unavailable; legality has not been confirmed.';
  if (!legal) return engineReason || 'This card is not legal for the visible trick.';
  if (isExcuse(card, engine)) return 'The Fool is the Excuse: legal in this trick, but it cannot win.';
  if (lead.kind === 'open') return 'Legal lead for a new trick.';
  if (card.is_major) return 'Legal Major Arcana play for this trick.';
  if (lead.kind === 'major') return 'Legal minor response to a Major Arcana lead.';
  if (lead.kind === 'minor' && card.suit === lead.suit) return `Legal play: follows ${cap(lead.suit)}.`;
  if (card.suit === trumpSuit) return `Legal trump play (${cap(trumpSuit)}).`;
  return 'Legal discard for this trick.';
}

/**
 * Rule eligibility for the current public pot, independent of turn/submission
 * locks. The caller must still enforce whose turn it is and any review pause.
 * A null `legal` or `legalCount` means unavailable, never permission to play.
 */
export function buildPlayGuidance({ table, hand = [], engine = globalThis.ArcanaTrickEngine } = {}) {
  const hasTable = table && typeof table === 'object' && !Array.isArray(table);
  const validRows = hasTable && (table.trickPlays == null || Array.isArray(table.trickPlays))
    && (table.plays == null || Array.isArray(table.plays));
  const trumpSuit = !hasTable ? null : typeof table.trumpSuit === 'string' ? table.trumpSuit.toLowerCase() : 'wands';
  const rows = Array.isArray(table?.trickPlays) ? table.trickPlays
    : (Array.isArray(table?.plays) ? table.plays.filter(play => play?.trickNumber === table.currentTrick) : []);
  const trick = rows.map(row => ({ player:row?.seatId ?? row?.seat_id,
    card:normalizedCard(row?.card ?? row) }));
  const first = trick[0]?.card;
  const lead = !validRows ? { kind:'unknown', suit:null, label:'Lead unavailable' }
    : !rows.length ? { kind:'open', suit:null, label:'Your lead' }
    : first?.is_major ? { kind:'major', suit:null,
      label:isExcuse(first, engine) ? 'Fool led (Major Arcana)' : 'Major Arcana led' }
    : first ? { kind:'minor', suit:first.suit, label:`${cap(first.suit)} led` }
    : { kind:'unknown', suit:null, label:'Lead unavailable' };
  const rawHand = Array.isArray(hand) ? hand.filter(card => !card?.played) : [];
  const ownCards = rawHand.map(normalizedCard);
  const validPot = validRows && trick.every(play => play.card && play.player != null);
  const validHand = Array.isArray(hand) && ownCards.every(card => card && card.card_id != null)
    && new Set(ownCards.map(card => String(card.card_id))).size === ownCards.length;
  const validInputs = validPot && validHand && SUITS.includes(trumpSuit);
  const legalById = new Map();
  let status = 'unavailable';
  if (validInputs && typeof engine?.getLegalMoves === 'function') {
    try {
      const moves = engine.getLegalMoves(ownCards, lead.kind === 'minor' ? lead.suit : null,
        trumpSuit, trick, table?.ladder || {});
      if (Array.isArray(moves) && moves.length === ownCards.length
        && moves.every(move => typeof move?.legal === 'boolean' && idOf(move.card) != null
          && ownCards.some(card => String(card.card_id) === String(idOf(move.card))))
        && new Set(moves.map(move => String(idOf(move.card)))).size === ownCards.length) {
        for (const move of moves) legalById.set(String(idOf(move.card)), move);
        status = 'ready';
      }
    } catch { /* Keep legality explicitly unknown while the referee is absent. */ }
  }
  const cards = ownCards.map((card, index) => {
    const cardId = idOf(rawHand[index]);
    const move = status === 'ready' ? legalById.get(String(cardId)) : null;
    const legal = move ? move.legal : null;
    const engineReason = !legal && typeof move?.reason === 'string' ? move.reason : null;
    const explanation = explanationFor(card, legal, engineReason, lead, trumpSuit, engine);
    return { cardId, name:nameOf(card), legal, engineReason, explanation, reason:explanation,
      pentacles:pentaclesFor(card, engine) };
  });
  const byCardId = Object.create(null);
  for (const card of cards) if (card.cardId != null) byCardId[String(card.cardId)] = card;

  let currentLeader = null;
  let leaderStatus = rows.length ? 'unavailable' : 'empty';
  if (validPot && rows.length && trick.every(play => isExcuse(play.card, engine))) leaderStatus = 'excuse-only';
  else if (validPot && SUITS.includes(trumpSuit) && rows.length && typeof engine?.evaluateTrick === 'function') {
    try {
      // Evaluation also works on a partial pot. Read only its provisional
      // taking card; trick 1 avoids inventing a final-trick bonus before play.
      const result = engine.evaluateTrick(trick, trumpSuit, table?.ladder || {}, 1);
      const leadingPlay = trick.find(play => String(play.player) === String(result?.winner)
        && play.card === result?.winningCard && !isExcuse(play.card, engine));
      if (leadingPlay) {
        const seat = (Array.isArray(table?.seats) ? table.seats : [])
          .find(seat => String(seat?.seatId ?? seat?.seat_id) === String(leadingPlay.player));
        const observation = rows[trick.indexOf(leadingPlay)];
        const sourceCard = observation?.card ?? observation;
        currentLeader = { seatId:leadingPlay.player, handle:seat?.handle || `Seat ${leadingPlay.player}`,
          cardId:leadingPlay.card.card_id, name:nameOf(leadingPlay.card),
          inverted:typeof sourceCard?.inverted === 'boolean' ? sourceCard.inverted : null,
          provisional:true };
        leaderStatus = 'known';
      }
    } catch { /* A missing evaluation never becomes a claimed winner. */ }
  }
  const legalCount = status === 'ready' ? cards.filter(card => card.legal).length : null;
  const leadText = lead.kind === 'open' ? 'Lead: you' : lead.kind === 'minor'
    ? `Lead: ${cap(lead.suit)}` : lead.kind === 'major' ? `Lead: ${lead.label}` : 'Lead unavailable';
  const summary = `${leadText} · Trump: ${SUITS.includes(trumpSuit) ? cap(trumpSuit) : 'unavailable'} · ${legalCount === null
    ? 'Legality unavailable' : `${legalCount} legal ${legalCount === 1 ? 'card' : 'cards'}`}`;
  return { status, lead, trumpSuit, leaderStatus, currentLeader, legalCount, cards, byCardId, summary };
}
