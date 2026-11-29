import { buildCardInspection } from '../shared/card-inspection.js';

/** A detached, human-only view for exploration. Never expose the mutable table,
 * opponent hands, ledger, or gameplay methods to the classic Meld Map. */
export function readPracticeHand(table) {
  if (!table?.isPractice || table.practiceReadOnly || table.practiceSuspended || table.state !== 'Playing') return null;
  const human = table.seats?.find(seat => seat.isHuman && seat.occupant === table.practiceIdentity);
  if (!human || !Array.isArray(human.hand)) return null;
  return structuredClone({
    practiceId: table.practiceId,
    trickNumber: table.currentTrick,
    trump: table.trumpSuit,
    ladder: table.ladder,
    startingMeldsValue: human.meldsValue,
    hand: human.hand.filter(card => !card.played).map(card => ({
      card_id: card.card_id, suit: card.suit, rank: card.rank,
      is_major: !!card.is_major, inverted: !!card.inverted,
      title: buildCardInspection(card).title,
    })),
  });
}
