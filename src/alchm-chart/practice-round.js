// Headless rounds advance between human choices. A watch-paced UI instead
// commits one real agent card per step, using this same deal and referee.
const hand = seat => (seat.hand || []).filter(card => !card.played);
const trickCards = table => (table.trickPlays || []).map(play => ({
  player: play.seatId,
  card: { card_id: play.cardId, suit: play.suit, rank: play.rank, is_major: play.isMajor, inverted: !!play.inverted },
}));
const lead = trick => trick.length && !trick[0].card.is_major ? trick[0].card.suit : null;

export function practiceLegalCards(table, seat, engine) {
  if (table.reviewPending || table.practiceReadOnly || table.state === 'Resolved') return [];
  const trick = trickCards(table);
  return engine.getLegalMoves(hand(seat), lead(trick), table.trumpSuit, trick, table.ladder)
    .filter(move => move.legal).map(move => move.card);
}

function play(table, seat, card) {
  card.played = true;
  seat.handRemaining = hand(seat).length;
  const row = {
    playId: (table.plays.at(-1)?.playId || 0) + 1, tableId: table.tableId,
    seatId: seat.seatId, trickNumber: table.currentTrick,
    cardId: card.card_id, suit: card.suit.toLowerCase(), rank: card.rank, isMajor: !!card.is_major, inverted: !!card.inverted,
  };
  table.plays.push(row);
  table.trickPlays.push(row);
  const index = table.seats.indexOf(seat);
  table.turnSeat = table.seats[(index + 1) % table.seats.length].seatId;
  return row;
}

function agentCard(table, seat, engine) {
  const legal = practiceLegalCards(table, seat, engine);
  if (!legal.length) throw new Error('An AI seat has no legal card. Start a new practice round.');
  const trick = trickCards(table);
  const preferred = engine.archetypeMovePicker?.(seat.faction, legal, lead(trick), trick, table.ladder, table.currentTrick, table.trumpSuit);
  return legal.find(card => card.card_id === preferred?.card_id) || legal[0];
}

function advanceAI(table, engine) {
  if (table.practicePacing === 'watch') return;
  while (table.trickPlays.length < table.seats.length) {
    const seat = table.seats.find(s => s.seatId === table.turnSeat);
    if (!seat || seat.isHuman) return;
    play(table, seat, agentCard(table, seat, engine));
  }
}

/** Prime a fresh deal in its frozen rotation, stopping at the human's first turn. */
export function startPracticeRound(table, engine) {
  if (!table?.isPractice || table.practiceReadOnly || table.reviewPending || table.state === 'Resolved'
    || table.currentTrick !== 1 || table.tricks.length) return table;
  if (!engine?.getLegalMoves) throw new Error('The card engine is still loading. Please try again.');
  advanceAI(table, engine);
  return table;
}

function resolveCompletedTrick(table, engine) {
  if (table.trickPlays.length !== table.seats.length) return null;
  const trickNumber = table.currentTrick;
  const result = engine.evaluateTrick(trickCards(table), table.trumpSuit, table.ladder, trickNumber);
  const winner = table.seats.find(s => s.seatId === result.winner);
  if (!winner) throw new Error('The trick has no winner. Start a new practice round.');
  winner.tricksWon = (winner.tricksWon || 0) + 1;
  winner.counters = (winner.counters || 0) + result.counters;
  winner.score = (winner.score || 0) + result.counters;
  const excuse = table.seats.find(s => s.seatId === result.excusePlayer);
  if (excuse) {
    excuse.counters = (excuse.counters || 0) + result.excuseCounters;
    excuse.score = (excuse.score || 0) + result.excuseCounters;
  }
  table.tricks.push({ trickId: trickNumber, tableId: table.tableId, trickNumber,
    winnerSeat: winner.seatId, counters: result.counters, excuseSeat: result.excusePlayer, excuseCounters: result.excuseCounters, plays: table.trickPlays.slice() });
  if (trickNumber === 12) {
    table.state = 'Resolved'; table.turnSeat = null; table.reviewPending = !!table.pauseAfterTrick;
  } else if (table.pauseAfterTrick) {
    // Keep the complete pot visible until the player has inspected its outcome.
    table.reviewPending = true; table.turnSeat = null;
  } else {
    table.trickPlays = []; table.turnSeat = winner.seatId;
    table.currentTrick++;
    advanceAI(table, engine);
  }
  return { winningSeat: winner, harvestedCounters: result.counters, trickNumber };
}

/** Mutates only this disposable practice table, never the player or live rows. */
export function playPracticeCard(table, cardId, engine) {
  if (!table.isPractice || table.practiceReadOnly || table.reviewPending || table.state === 'Resolved') return null;
  if (!engine?.getLegalMoves || !engine?.evaluateTrick) throw new Error('The card engine is still loading. Please try again.');
  const human = table.seats.find(s => s.isHuman);
  if (!human || table.turnSeat !== human.seatId) return null;
  const card = practiceLegalCards(table, human, engine).find(c => String(c.card_id) === String(cardId));
  if (!card) return null; // A stale/double click must never spend a different card.
  const row = play(table, human, card), trickNumber = table.currentTrick;
  advanceAI(table, engine);
  if (table.practicePacing !== 'watch' && table.trickPlays.length !== table.seats.length) {
    throw new Error('The practice deal is incomplete. Start a new round.');
  }
  return { playedCard: card, playedSeat: human, play: row, trickNumber, ...resolveCompletedTrick(table, engine) };
}

/** Commit exactly one NPC card. UI timers/clicks carry the public turn they saw,
 * so a callback from an old render cannot consume the following agent's card. */
export function advancePracticeAgent(table, engine, expected = {}) {
  if (!table?.isPractice || table.practiceReadOnly || table.reviewPending || table.state === 'Resolved'
    || table.trickPlays.length >= table.seats.length) return null;
  if (('trickNumber' in expected && expected.trickNumber !== table.currentTrick)
    || ('playCount' in expected && expected.playCount !== table.plays.length)
    || ('turnSeat' in expected && expected.turnSeat !== table.turnSeat)) return null;
  const seat = table.seats.find(s => s.seatId === table.turnSeat);
  if (!seat || seat.isHuman) return null;
  if (!engine?.getLegalMoves || !engine?.evaluateTrick) throw new Error('The card engine is still loading. Please try again.');
  const card = agentCard(table, seat, engine), trickNumber = table.currentTrick;
  const row = play(table, seat, card);
  return { playedCard: card, playedSeat: seat, play: row, trickNumber, ...resolveCompletedTrick(table, engine) };
}

/** Advance only after an explicit review acknowledgement; repeated clicks do nothing. */
export function continuePracticeRound(table, engine) {
  if (!table.isPractice || table.practiceReadOnly || !table.reviewPending || table.state === 'Resolved') return false;
  if (!engine?.getLegalMoves) throw new Error('The card engine is still loading. Please try again.');
  const trick = table.tricks.at(-1);
  if (!trick || trick.trickNumber !== table.currentTrick || table.currentTrick >= 12) return false;
  table.reviewPending = false; table.trickPlays = [];
  table.currentTrick++; table.turnSeat = trick.winnerSeat;
  advanceAI(table, engine);
  return true;
}
