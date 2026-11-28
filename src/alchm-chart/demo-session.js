// Browser-local practice receipts and a simulated four-axis wallet. This module
// never writes live game state or submits a reducer.
import { calculatePracticeReward } from './demo-rewards.js';
import { demoGrantForChart, quoteDemoEntry } from './demo-economy.js';

const AXES = ['essence', 'spirit', 'matter', 'substance'];
const STORAGE_KEY = 'pentacles.demo-session.v1';
const MAX_RECEIPTS = 512;
const STORAGE_CONFLICT = 'This demo changed in another tab. Return to player setup to refresh before continuing.';
const RECOVERY_REQUIRED = 'An unfinished demo is open or was interrupted in another tab. Return to player setup and explicitly recover its entry before starting another round.';
let idSequence = 0;

const copy = value => JSON.parse(JSON.stringify(value));
const axes = value => Object.fromEntries(AXES.map(axis => {
  const amount = Number(value?.[axis]);
  return [axis, Number.isFinite(amount) && amount >= 0 ? amount : 0];
}));
const freeze = value => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
};
const tableSnapshot = (table, includeInitial = false) => {
  const { demoSession: _session, initialDeal, ...state } = table;
  const snapshot = copy(state);
  if (includeInitial && initialDeal) snapshot.initialDeal = tableSnapshot(initialDeal);
  return snapshot;
};
const browserStorage = () => {
  try { return globalThis.localStorage ?? null; } catch { return null; }
};
const newId = () => globalThis.crypto?.randomUUID?.()
  ?? `practice-${Date.now().toString(36)}-${++idSequence}-${Math.random().toString(36).slice(2)}`;

const requireComplete = (condition, detail) => {
  if (!condition) throw new Error(`Cannot record demo round: ${detail}.`);
};
const identifier = value => /^(0|[1-9][0-9]*)$/.test(String(value))
  && (typeof value !== 'number' || Number.isSafeInteger(value))
  && BigInt(value) > 0n && BigInt(value) <= 18446744073709551615n;
const validCard = card => card && identifier(card.card_id)
  && ['wands', 'cups', 'swords', 'pentacles'].includes(card.suit)
  && typeof card.is_major === 'boolean' && typeof card.inverted === 'boolean'
  && Number.isInteger(card.rank) && card.rank >= (card.is_major ? 0 : 1) && card.rank <= (card.is_major ? 21 : 14);
const sameCard = (left, right) => String(left.card_id) === String(right.card_id)
  && ['suit', 'rank', 'is_major', 'inverted'].every(key => left[key] === right[key]);
const logKey = row => row && JSON.stringify([String(row.playId), String(row.tableId), String(row.seatId),
  row.trickNumber, String(row.cardId), row.suit, row.rank, row.isMajor, row.inverted]);
const sameLog = (rows, expected) => Array.isArray(rows) && rows.length === expected.length
  && rows.every((row, index) => logKey(row) === logKey(expected[index]));

/** Re-referee the public log against the immutable deal before creating a receipt. */
function validateCompletion(table, initial) {
  const engine = globalThis.ArcanaTrickEngine;
  requireComplete(engine?.getLegalMoves && engine?.evaluateTrick && engine?.detectMelds, 'the card engine is unavailable');
  requireComplete(initial?.isPractice && initial.state === 'Playing' && initial.currentTrick === 1
    && !initial.reviewPending && !initial.practiceReadOnly
    && ['plays', 'tricks', 'trickPlays'].every(key => Array.isArray(initial[key]) && initial[key].length === 0), 'the original deal is not pristine');
  requireComplete(['practiceId', 'tableId', 'zoneId', 'roundIndex', 'practiceSeed', 'trumpSuit'].every(key => table[key] === initial[key])
    && identifier(initial.tableId) && Number.isInteger(initial.zoneId) && initial.zoneId >= 0 && initial.zoneId <= 10
    && identifier(initial.roundIndex) && ['wands', 'cups', 'swords', 'pentacles'].includes(initial.trumpSuit)
    && JSON.stringify(table.practicePlanets) === JSON.stringify(initial.practicePlanets), 'the frozen round inputs changed');
  requireComplete(JSON.stringify(table.practiceChart) === JSON.stringify(initial.practiceChart)
    && JSON.stringify(table.practiceEntry) === JSON.stringify(initial.practiceEntry), 'the chart or entry changed');
  requireComplete(initial.ladder && table.ladder && Array.from({ length: 22 }, (_, rank) => rank)
    .every(rank => Number.isInteger(initial.ladder[rank]) && initial.ladder[rank] >= 1 && initial.ladder[rank] <= 100
      && table.ladder[rank] === initial.ladder[rank]), 'the frozen arcana ladder changed');
  const seats = initial.seats;
  requireComplete(Array.isArray(seats) && seats.length >= 2 && seats.length <= 6 && initial.seatCount === seats.length
    && seats.filter(seat => seat.isHuman === true).length === 1
    && new Set(seats.map(seat => seat.faction)).size === seats.length
    && seats.every((seat, index) => identifier(seat.seatId) && typeof seat.isHuman === 'boolean'
      && Number.isInteger(seat.faction) && seat.faction >= 0 && seat.faction <= 9
      && (!index || BigInt(seat.seatId) > BigInt(seats[index - 1].seatId)))
    && initial.turnSeat === seats[0].seatId, 'the original seat rotation is invalid');
  requireComplete(Array.isArray(table.seats) && table.seats.length === seats.length && table.seatCount === seats.length
    && table.currentTrick === 12 && table.turnSeat === null
    && Array.isArray(table.plays) && table.plays.length === seats.length * 12
    && Array.isArray(table.tricks) && table.tricks.length === 12, 'all twelve complete tricks are required');
  const remaining = new Map(), totals = new Map();
  for (const [index, seat] of seats.entries()) {
    const final = table.seats[index];
    requireComplete(Array.isArray(seat.hand) && seat.hand.length === 12 && seat.hand.every(card => validCard(card) && card.played === false)
      && new Set(seat.hand.map(card => String(card.card_id))).size === 12
      && seat.hand.filter(card => card.is_major).length <= 3 && seat.handRemaining === 12
      && (seat.tricksWon ?? 0) === 0 && seat.counters === 0, 'the original hand is incomplete or duplicated');
    const melds = engine.detectMelds(seat.hand, initial.trumpSuit, initial.ladder).reduce((sum, meld) => sum + meld.value, 0);
    requireComplete(seat.meldsValue === melds && seat.score === melds, 'the initial meld total is inconsistent');
    requireComplete(final && ['seatId', 'faction', 'isHuman', 'handle'].every(key => final[key] === seat[key])
      && JSON.stringify(final.chart) === JSON.stringify(seat.chart)
      && final.meldsValue === melds && Array.isArray(final.hand) && final.hand.length === 12
      && final.hand.every((card, cardIndex) => sameCard(card, seat.hand[cardIndex]) && card.played === true)
      && final.handRemaining === 0, 'the final hand or participant changed');
    remaining.set(String(seat.seatId), [...seat.hand]);
    totals.set(String(seat.seatId), { counters: 0, tricks: 0, melds });
  }
  const playIds = new Set(), trickIds = new Set();
  let leader = 0, previousPlayId = 0n;
  for (let number = 1; number <= 12; number++) {
    const rows = table.plays.slice((number - 1) * seats.length, number * seats.length), trick = [];
    for (const [offset, row] of rows.entries()) {
      const seatId = String(seats[(leader + offset) % seats.length].seatId);
      requireComplete(row && identifier(row.playId) && !playIds.has(String(row.playId)) && BigInt(row.playId) > previousPlayId
        && String(row.tableId) === String(initial.tableId) && String(row.seatId) === seatId && row.trickNumber === number,
      'the play IDs, trick numbers, or seat rotation are inconsistent');
      playIds.add(String(row.playId)); previousPlayId = BigInt(row.playId);
      const hand = remaining.get(seatId), cardIndex = hand.findIndex(card => String(card.card_id) === String(row.cardId));
      const card = hand[cardIndex];
      requireComplete(card && row.suit === card.suit && row.rank === card.rank && row.isMajor === card.is_major
        && row.inverted === card.inverted, 'a played card is absent, spent, or altered from the initial deal');
      const led = trick.length && !trick[0].card.is_major ? trick[0].card.suit : null;
      requireComplete(engine.getLegalMoves(hand, led, initial.trumpSuit, trick, initial.ladder)
        .some(move => move.legal && String(move.card.card_id) === String(row.cardId)), 'a card is not a legal play');
      hand.splice(cardIndex, 1); trick.push({ player: seatId, card });
    }
    const outcome = engine.evaluateTrick(trick, initial.trumpSuit, initial.ladder, number), row = table.tricks[number - 1];
    requireComplete(row && identifier(row.trickId) && !trickIds.has(String(row.trickId))
      && String(row.tableId) === String(initial.tableId) && row.trickNumber === number
      && String(row.winnerSeat) === String(outcome.winner) && row.counters === outcome.counters
      && (row.excuseSeat == null ? null : String(row.excuseSeat)) === (outcome.excusePlayer == null ? null : String(outcome.excusePlayer))
      && row.excuseCounters === outcome.excuseCounters && sameLog(row.plays, rows), 'a recorded trick outcome is inconsistent');
    trickIds.add(String(row.trickId));
    const winner = totals.get(String(outcome.winner));
    winner.counters += outcome.counters; winner.tricks++;
    if (outcome.excusePlayer != null) totals.get(String(outcome.excusePlayer)).counters += outcome.excuseCounters;
    leader = seats.findIndex(seat => String(seat.seatId) === String(outcome.winner));
  }
  for (const seat of table.seats) {
    const total = totals.get(String(seat.seatId));
    requireComplete(remaining.get(String(seat.seatId)).length === 0 && seat.counters === total.counters
      && (seat.tricksWon ?? 0) === total.tricks && seat.score === total.counters + total.melds, 'the final scoreboard is inconsistent');
  }
  requireComplete(sameLog(table.trickPlays, table.tricks[11].plays), 'the final trick pot is missing');
}

export class DemoSession {
  constructor({ storage = browserStorage(), storageKey = STORAGE_KEY, limit = 12, createId = newId } = {}) {
    this.storage = storage;
    this.storageKey = storageKey;
    this.limit = Math.max(1, Math.min(12, Math.trunc(limit) || 12));
    this.createId = createId;
    this._balances = axes();
    this._rounds = [];
    this._completed = new Set();
    this._initials = new Map();
    this._economyActive = false;
    this._pentacles = 0;
    this._claims = new Set();
    this._entries = new Map();
    this._entryHistory = [];
    this._lastCollection = null;
    this._sessionId = newId();
    this._activeEntryIds = new Set();
    this._revision = 0;
    this._expectedRaw = null;
    const stored = this._readStorage();
    if (stored.available) this._restore(stored.raw);
  }

  _readStorage() {
    try {
      if (!this.storage?.getItem || this.storage.isAvailable?.() === false) return { available:false };
      const raw = this.storage.getItem(this.storageKey);
      return { available:true, raw:typeof raw === 'string' ? raw : null };
    } catch { return { available:false }; }
  }

  /** Load observations only. Opening a page must never refund another page's entry. */
  _restore(raw) {
    let saved;
    try { saved = JSON.parse(raw ?? 'null'); } catch { saved = null; }
    if (saved?.version !== 1 && saved?.version !== 2) saved = null;
    this._expectedRaw = raw;
    this._revision = Number.isSafeInteger(saved?.revision) && saved.revision >= 0 ? saved.revision : 0;
    this._balances = axes(saved?.balances);
    this._rounds = (Array.isArray(saved?.rounds) ? saved.rounds : [])
      .filter(row => typeof row?.practiceId === 'string' && row.recording?.isPractice && row.recording.initialDeal)
      .slice(0, this.limit).map(row => freeze(copy(row)));
    const ids = Array.isArray(saved?.completedIds) ? saved.completedIds : [];
    this._completed = new Set([...ids, ...this._rounds.map(row => row.practiceId)]
      .filter(id => typeof id === 'string').slice(-MAX_RECEIPTS));
    this._economyActive = !!saved?.economy;
    this._pentacles = Number.isSafeInteger(saved?.economy?.pentaclesFixed) && saved.economy.pentaclesFixed >= 0
      ? saved.economy.pentaclesFixed : 0;
    this._claims = new Set((Array.isArray(saved?.economy?.claims) ? saved.economy.claims : [])
      .filter(id => typeof id === 'string').slice(-MAX_RECEIPTS));
    this._lastCollection = saved?.economy?.lastCollection ?? null;
    this._entryHistory = (Array.isArray(saved?.economy?.history) ? saved.economy.history : []).slice(0,24);
    this._entries = new Map();
    for (const entry of Array.isArray(saved?.economy?.pending) ? saved.economy.pending : []) {
      try {
        const quote = quoteDemoEntry(entry?.stakeUnits);
        if (typeof entry.id !== 'string' || !entry.id || entry.status !== 'staked' || this._completed.has(entry.id)
          || this._entries.has(entry.id) || entry.recipe !== quote.recipe || entry.stakeFixed !== quote.pentaclesFixed
          || !Number.isInteger(entry.seatCount) || entry.seatCount < 2 || entry.seatCount > 6
          || !Number.isSafeInteger(entry.potFixed) || entry.potFixed !== entry.stakeFixed * entry.seatCount
          || entry.pot !== entry.potFixed / 10000
          || AXES.some(axis => entry.cost?.[axis] !== quote.cost[axis])) continue;
        this._entries.set(entry.id, freeze(copy(entry)));
      } catch { /* An invalid local record cannot authorize a resource refund. */ }
    }
    this._activeEntryIds = new Set([...this._activeEntryIds].filter(id =>
      this._entries.get(id)?.ownerSessionId === this._sessionId));
  }

  _ownsEntry(entry) {
    return !!entry && entry.ownerSessionId === this._sessionId && this._activeEntryIds.has(entry.id);
  }

  _hasActiveEntry() { return [...this._entries.values()].some(entry => this._ownsEntry(entry)); }

  _requireNoForeignEntries() {
    if ([...this._entries.values()].some(entry => !this._ownsEntry(entry))) throw new Error(RECOVERY_REQUIRED);
  }

  /** Optimistic localStorage guard, not an atomic transaction across browser tabs. */
  _preflight() {
    const stored = this._readStorage();
    if (stored.available && stored.raw !== this._expectedRaw) {
      if (this._hasActiveEntry()) throw new Error(STORAGE_CONFLICT);
      this._restore(stored.raw);
    }
  }

  /** Safe for welcome/review pages; an active board must first be closed. */
  refresh() {
    this._preflight();
    return this.snapshot();
  }

  /** Validate a running entry without cloning its saved review history. */
  assertEntryActive(table) {
    this._preflight();
    if (!table?.practiceEntry) return true;
    const entry=this._entries.get(String(table.practiceId));
    if (!this._ownsEntry(entry) || entry.status!=='staked')
      throw new Error('This demo entry has ended or was recovered in another tab. Close the round to refresh your player setup.');
    return true;
  }

  /** Explicit takeover abandons unfinished entries; stale boards cannot settle them. */
  recoverPendingEntries() {
    this._preflight();
    if (this._hasActiveEntry()) throw new Error('Close your current demo round before recovering unfinished entries.');
    const pending = [...this._entries.values()];
    if (!pending.length) return this.snapshot();
    for (const entry of pending) {
      for (const axis of AXES) this._balances[axis] = Math.round((this._balances[axis] + entry.cost[axis]) * 10000) / 10000;
      this._entries.delete(entry.id);
      this._entryHistory = [{ ...entry, status:'refunded', reason:'Explicitly recovered unfinished demo' }, ...this._entryHistory].slice(0,24);
    }
    this._save();
    return this.snapshot();
  }

  snapshot() {
    return copy({ balances: this._balances, rounds: this._rounds,
      ...(this._economyActive ? { economy:{ pentacles:this._pentacles / 10000,
        collectionAvailable:!this._claims.has(this._collectionCycle()), lastCollection:this._lastCollection,
        recoveryAvailable:[...this._entries.values()].some(entry => !this._ownsEntry(entry)),
        pending:[...this._entries.values()].map(entry => ({ ...entry, recoverable:!this._ownsEntry(entry) })),
        history:this._entryHistory.slice(0,24) } } : {}) });
  }

  _collectionCycle() { return this._rounds[0]?.practiceId ?? 'starter'; }

  /** One rehearsal grant per completed-match cycle; chart edits never mint more. */
  collect(chart) {
    this._preflight();
    const grant = demoGrantForChart(chart), cycle = this._collectionCycle();
    this._economyActive = true;
    if (this._claims.has(cycle)) return this.snapshot();
    for (const axis of AXES) this._balances[axis] = Math.round((this._balances[axis] + grant.allocated[axis]) * 10000) / 10000;
    this._claims.add(cycle);
    if (this._claims.size > MAX_RECEIPTS) this._claims.delete(this._claims.values().next().value);
    this._lastCollection = { ...copy(grant), cycle };
    this._save();
    return this.snapshot();
  }

  /** Return a cancelled entry to its four source resources exactly once. */
  cancelRound(table, reason = 'Round closed before completion') {
    // Closing intentionally abandons this board, so reading a newer ledger is
    // safe here. Never refund an entry another page has already recovered.
    const stored = this._readStorage();
    if (stored.available && stored.raw !== this._expectedRaw) this._restore(stored.raw);
    const id = String(table?.practiceId), entry = this._entries.get(id);
    if (!this._ownsEntry(entry) || this._completed.has(id)) {
      this._activeEntryIds.delete(id);
      if (table) table.demoSession = this.snapshot();
      return false;
    }
    for (const axis of AXES) this._balances[axis] = Math.round((this._balances[axis] + entry.cost[axis]) * 10000) / 10000;
    this._entries.delete(id);
    this._activeEntryIds.delete(id);
    this._entryHistory = [{ ...entry, status:'refunded', reason }, ...this._entryHistory].slice(0,24);
    try { this._save(); }
    catch (error) {
      if (error.message !== STORAGE_CONFLICT) throw error;
      // Closing must still release the board/timers. The latest ledger was
      // restored by _save; any remaining reservation needs explicit recovery.
      if (table) table.demoSession = this.snapshot();
      return false;
    }
    if (table) table.demoSession = this.snapshot();
    return true;
  }

  _save() {
    const stored = this._readStorage();
    if (!stored.available || !this.storage?.setItem) return;
    if (stored.raw !== this._expectedRaw) {
      this._restore(stored.raw);
      throw new Error(STORAGE_CONFLICT);
    }
    const revision = this._revision + 1;
    const raw = JSON.stringify({ version: 2, revision,
      balances: this._balances, rounds: this._rounds, completedIds: [...this._completed],
      ...(this._economyActive ? { economy:{ pentaclesFixed:this._pentacles, claims:[...this._claims],
        lastCollection:this._lastCollection, pending:[...this._entries.values()], history:this._entryHistory } } : {}) });
    try {
      this.storage.setItem(this.storageKey, raw);
    } catch { return; /* Keep the working in-memory session when storage is unavailable. */ }
    const after = this._readStorage();
    if (after.available && after.raw !== raw) {
      if (after.raw === stored.raw) return; // A disabled storage proxy ignored the write.
      this._restore(after.raw);
      throw new Error(STORAGE_CONFLICT);
    }
    this._revision = revision;
    this._expectedRaw = raw;
  }

  _freshId() {
    let id = String(this.createId());
    if (!id || this._completed.has(id) || this._initials.has(id) || this._entries.has(id)
      || this._entryHistory.some(entry => entry.id === id)) {
      id = `${id || 'practice'}-${++idSequence}-${newId()}`;
    }
    return id;
  }

  /** Call once the initial deal and frozen sky are ready, before any play. */
  registerRound(table, { entryUnits, collect = true } = {}) {
    if (!table?.isPractice) throw new Error('Only practice tables belong to a demo session.');
    this._preflight();
    this._requireNoForeignEntries();
    if (!table.practiceId) table.practiceId = this._freshId();
    const id = String(table.practiceId);
    table.practiceId = id;
    if (entryUnits !== undefined && !this._entries.has(id)) {
      if (this._completed.has(id) || this._initials.has(id) || this._entryHistory.some(entry => entry.id === id))
        throw new Error('This demo entry has already been registered.');
      const quote = quoteDemoEntry(entryUnits);
      if (collect) this.collect(table.practiceChart);
      this._requireNoForeignEntries();
      if (AXES.some(axis => Math.round(this._balances[axis] * 10000) < quote.costFixed[axis])) {
        throw new Error('Not enough of each E/S/M/S resource. Choose a smaller demo stake.');
      }
      for (const axis of AXES) this._balances[axis] = (Math.round(this._balances[axis] * 10000) - quote.costFixed[axis]) / 10000;
      const stakeFixed = Math.round(quote.pentacles * 10000);
      const entry = freeze({ id, ownerSessionId:this._sessionId, status:'staked', recipe:quote.recipe, cost:copy(quote.cost),
        stakeUnits:quote.pentacles, stakeFixed, seatCount:table.seats.length,
        pot:stakeFixed * table.seats.length / 10000, potFixed:stakeFixed * table.seats.length,
        opponentStakes:'simulated' });
      this._entries.set(id, entry);
      this._activeEntryIds.add(id);
      table.practiceEntry = copy(entry);
      this._save();
    }
    if (!this._initials.has(id)) {
      const initial = tableSnapshot(table.initialDeal ?? table);
      initial.practiceId = id;
      this._initials.set(id, freeze(initial));
      if (this._initials.size > MAX_RECEIPTS) this._initials.delete(this._initials.keys().next().value);
    }
    table.initialDeal = this._initials.get(id);
    table.demoSession = this.snapshot();
    return table;
  }

  /** Record a finished table once. Reward amounts are human units, not fixed-point. */
  completeRound(table, _suppliedReward) {
    if (!table?.isPractice || table.state !== 'Resolved') {
      throw new Error('Finish the practice round before recording a demo award.');
    }
    this._preflight();
    const id = String(table.practiceId), existing = this._rounds.find(row => row.practiceId === id);
    if (this._completed.has(id)) {
      if (existing) {
        table.practiceReward = copy(existing.reward);
        if (existing.entry) table.practiceSettlement = copy(existing.entry);
      }
      table.demoSession = this.snapshot();
      return table;
    }
    const initial = this._initials.get(id) ?? table.initialDeal;
    if (!initial) {
      throw new Error('Register the initial practice deal before completing the round.');
    }
    validateCompletion(table, initial);
    const reward = calculatePracticeReward(table);
    const winner = table.seats?.find(seat => String(seat.seatId) === String(reward.winnerSeatId));
    const playerWon = reward.winnerIsHuman;
    const entry = this._entries.get(id);
    if (initial.practiceEntry && !this._ownsEntry(entry)) throw new Error('This demo entry was refunded or is no longer owned by this page. Start a new round.');
    if (entry && (!this._ownsEntry(entry) || JSON.stringify(entry) !== JSON.stringify(initial.practiceEntry)))
      throw new Error('This demo entry does not match the frozen round. Return to player setup.');
    const settlement = entry ? { ...entry, status:'settled', winnerHandle:reward.winnerHandle,
      playerWon, payout:playerWon ? entry.pot : 0 } : undefined;
    const summary = freeze({ practiceId: id, roundId: id, tableId: table.tableId,
      zoneId: table.zoneId, roundIndex: table.roundIndex,
      winnerHandle: reward.winnerHandle ?? winner?.handle ?? 'Winner',
      winningScore: Number(winner?.score) || 0, playerWon,
      reward: copy(reward), ...(settlement ? { entry:settlement } : {}),
      recording: tableSnapshot({ ...table, practiceReward: reward, ...(settlement ? { practiceSettlement:settlement } : {}), initialDeal: initial }, true) });
    if (playerWon) {
      for (const axis of AXES) this._balances[axis] = Math.round((this._balances[axis] + reward.credited[axis]) * 10000) / 10000;
    }
    if (entry) {
      if (playerWon) this._pentacles += entry.potFixed;
      this._entries.delete(id);
      this._activeEntryIds.delete(id);
      this._entryHistory = [settlement, ...this._entryHistory].slice(0,24);
    }
    this._rounds = [summary, ...this._rounds].slice(0, this.limit);
    this._completed.add(id);
    if (this._completed.size > MAX_RECEIPTS) this._completed.delete(this._completed.values().next().value);
    this._save();
    table.initialDeal = initial; table.practiceReward = copy(reward);
    if (settlement) table.practiceSettlement = copy(settlement);
    table.demoSession = this.snapshot();
    return table;
  }

  /** Retry the original deal, independent of later card collections or sky updates. */
  retryRound(recording) {
    const source = recording?.recording ?? recording;
    if (!source?.isPractice || !source.initialDeal) throw new Error('This practice recording has no initial deal.');
    const table = tableSnapshot(source.initialDeal);
    table.practiceId = this._freshId();
    delete table.practiceReward;
    const entryUnits = table.practiceEntry?.stakeUnits;
    delete table.practiceEntry;
    delete table.practiceSettlement;
    return this.registerRound(table, { entryUnits });
  }
}

let singleton;
export const getDemoSession = options => singleton ??= new DemoSession(options);
export const registerDemoRound = (table, options) => getDemoSession().registerRound(table, options);
export const completeDemoRound = (table, reward) => getDemoSession().completeRound(table, reward);
export const retryDemoRound = recording => getDemoSession().retryRound(recording);
