/* ============================================================
   Melee Table — multi-seat War Table UI (DOM-free & embeddable)
   ============================================================
   Renders 2 to 6 seats in orbital layout around the central Singularity WebGL
   core for autonomous historical agent battles and queued human contenders.

   Binds to normalized game-server rows (melee_table, melee_seat, melee_play,
   melee_hand, melee_trick) via war-model.js and arcanaTrickEngine.js.

   The live module deals the hands, resolves tricks and settles the table.
   This view renders those server observations and animates their transitions.
   Demo practice uses a local controller, the card engine and training hands;
   its results and four-resource training rewards stay in the demo session. A card
   flies in when `melee_play` gains a row; the pot sweeps to the winner when
   `melee_trick` gains one. Legality greying is the ONE thing computed locally,
   from the same engine the server was ported from, so the prediction and the
   `play_melee_card` refusal always agree.
   ============================================================ */

import { h, clear } from "./dom.js";
import { zoneName, planetIdx, roundClock, PLANET_NAMES } from "./war-model.js";
import { initSingularityShaderCanvas } from "./singularity-shader.js";
// ARCANA_* are indexed by arcana 0..21, which is what a Major's `rank` IS, and
// what the Arcana Ladder is keyed by. MAJOR_* are indexed by PLANET body 0..9 —
// a different table of the same shape. Reading a rank out of those renders The
// Fool as The Sun and leaves every arcana above X blank.
import { rankName, SUIT_GLYPHS, SUIT_GLYPH_NAMES, SUIT_COLORS, SUIT_ART, ARCANA_NAMES, ARCANA_NUMERALS } from "./deck.js";
import { normalizeTarotCard, SHIPPED_CARD_ART } from "./card-model.js";
import { historicalSeatIdentity, FACTION_HEX_COLORS } from '../lib/agents/historical-agent-identity.js';
import { buildPlayGuidance } from './play-guidance.js';
import { openCardInspector } from '../ui/card-inspector.js';
import { bindCardInspection } from '../ui/card-inspection-gesture.js';

const PLANET_GLYPHS = ["☉", "☽", "☿", "♀", "♂", "♃", "♄", "♅", "♆", "♇"];
const PLANET_COLORS = FACTION_HEX_COLORS;

const suitCap = (s) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "Wands");

/** `melee_result.winner_esms` is 10^4 fixed point. */
const ESMS_SCALE = 10000;
const RESOURCE_AXES = [
  ['essence', 'Essence'], ['spirit', 'Spirit'], ['matter', 'Matter'], ['substance', 'Substance'],
];
const esmsAmount = value => (Number.isFinite(Number(value)) ? Number(value) : 0).toFixed(4);
const signed = (n) => { const v = Number(n) || 0; return v > 0 ? `+${v}` : `${v}`; };
const renderKey = value => JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? String(item) : item);
const ownerName = (v) => { const i = planetIdx(v); return i != null ? PLANET_NAMES[i] : "Neutral"; };
/** A Timestamp as epoch ms: HTTP /sql decodes it to {__timestamp_micros_since_unix_epoch__}. */
function timestampMs(v) {
  if (v == null) return null;
  if (typeof v === "object") {
    const us = v.__timestamp_micros_since_unix_epoch__ ?? v.microsSinceUnixEpoch;
    return us != null && Number.isFinite(Number(us)) ? Number(us) / 1000 : null;
  }
  const us = Number(v);
  return Number.isFinite(us) ? us / 1000 : null;
}
function utcLabel(ms) {
  return Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC` : "";
}

/** How long the pot lingers so the sweep to the winner is visible. Matches the
 *  `mt-sweep` keyframe duration in alchm-chart.css; change both together. */
const SWEEP_MS = 760;
const RESULT_RETRY_DELAYS = [750, 2000, 5000];
const AGENT_PACE_MS = { watch: 650, fast: 160 };
let handGuidanceSequence = 0;
/** Where seat `idx` of `n` sits on the ring, in percent of the arena box. */
function seatPoint(idx, n) {
  const angle = (2 * Math.PI * idx) / n - Math.PI / 2;
  const r = n >= 5 ? 35 : 37;
  return { x: 50 + r * Math.cos(angle), y: 50 + r * Math.sin(angle) };
}

export class MeleeTableInstance {
  constructor(opts = {}) {
    this.opts = opts;
    this.el = this.opts.el || null;
    this.table = this.opts.table || null;
    this.seats = Array.isArray(this.opts.seats) ? this.opts.seats : [];
    this.plays = Array.isArray(this.opts.plays) ? this.opts.plays : [];
    this.myFaction = this.opts.myFaction != null ? this.opts.myFaction : null;
    this.myIdentity = this.opts.myIdentity ? String(this.opts.myIdentity) : null;
    this.myHand = Array.isArray(this.opts.myHand) ? this.opts.myHand : [];
    this.liveReady = this.opts.liveReady !== false;
    this._pendingPlay = null;
    this._playError = '';
    this._destroyed = false;
    this.isQueued = Boolean(this.opts.isQueued);
    this.queueCount = Number(this.opts.queueCount || 0);
    this.canAccess = this.opts.canAccess != null ? Boolean(this.opts.canAccess) : true;
    this.accessReason = this.opts.accessReason ? String(this.opts.accessReason) : "";
    this.hooks = this.opts.hooks || {};
    // (tableId) => Promise<melee_result row | null>, read once a table settles.
    this.fetchResult = typeof this.opts.fetchResult === "function" ? this.opts.fetchResult : null;
    this._result = null; // { tableId, status: loading|ready|missing|error, row }
    this._resultTableId = null;
    this._resultAttempts = 0;
    this._resultRetryTimer = null;
    this.nextRound = this.opts.nextRound || null;
    this._openLiveTricks = new Set();
    this._liveLogTableId = null;
    this.showLadder = false;
    this.showSettlement = false;
    this._settlementDismissed = false;
    this.dom = {};
    this._clockTimer = null;
    this._animFrame = null;
    this._glCleanup = null;
    this._coreCanvas = null;
    this._shaderTimer = null;
    // Animation bookkeeping. `_seenPlays` is what stops a repaint (they arrive
    // several a second) from re-throwing cards that are already on the table.
    this._seenPlays = new Set();
    this._resolvedTricks = 0;
    this._sweep = null;
    this._sweepTimer = null;
    this.isFastForwarding = false;
    this._ffTimer = null;
    this.showPracticeReview = false;
    this.showPracticeHistory = false;
    this._reviewTrickNumber = null;
    this._continuePending = false;
    this._practiceError = '';
    this._playerAvatarPreview = null;
    this._playerAvatarHost = null;
    this._playerAvatarLoading = false;
    this._playerAvatarVersion = 0;
    this._agentReducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this._agentPace = this._agentReducedMotion ? 'paused' : 'watch';
    this._agentStepTimer = null;
    this._agentTimerKey = null;
    this._agentTimerVersion = 0;
    this._agentStepPending = null;
    this._practiceWalletState = null;
    this._handGuidanceId = `mt-hand-guidance-${++handGuidanceSequence}`;
    this._eventWindow = null;
    this._practiceStorageListener = null;
    this._inspectionCards = new WeakMap();
  }

  static create(opts) {
    return new MeleeTableInstance(opts);
  }

  mount(el) {
    if (el) this.el = el;
    if (!this.el) throw new Error("MeleeTable.mount: no element provided");
    clear(this.el);
    this.el.classList.add("alchm-melee-table");
    this._stopCardInspection?.();
    this._stopCardInspection=bindCardInspection(this.el,{
      selector:'.mt-hand-card,.mt-played-card',
      onInspect:(_event,node)=>this._inspectCard(node),
      onActivate:(_event,node)=>node.classList.contains('mt-hand-card')?false:this._inspectCard(node),
    });

    const d = this.dom;
    d.header = h("div", { class: "mt-header" });
    d.playScroll = h('div', { class:'mt-play-scroll', tabindex:'0', role:'region', 'aria-label':'Melee table and trick review' });
    d.practice = h("section", { class: "mt-practice-tools", hidden: true, "aria-label": "Demo wallet and round review" });
    d.arena = h("div", { class: "mt-arena" });
    d.ladder = h("section", { class: "mt-ladder", hidden: true, role:'region', tabindex:'-1', 'aria-label':'Frozen Arcana potency ladder' });
    d.playerArea = h("section", { class: "mt-player-area", 'aria-label':'Your hand and turn actions' });
    d.liveLog = h('section', { class: 'mt-public-round-log', hidden: true, 'aria-label': 'Live round public trick log' });
    d.settlement = h("div", { class: "mt-settlement-view", hidden: true });

    this.el.appendChild(d.header);
    d.playScroll.appendChild(d.arena);
    d.playScroll.appendChild(d.practice);
    d.playScroll.appendChild(d.ladder);
    d.playScroll.appendChild(d.liveLog);
    this.el.appendChild(d.playScroll);
    this.el.appendChild(d.playerArea);
    this.el.appendChild(d.settlement);

    this._resolvedTricks = this.table?.tricks?.length || 0;
    this.paint();
    if (typeof window!=='undefined' && window.addEventListener) {
      this._eventWindow=window;
      this._practiceStorageListener=event => {
        if (event.key==null || event.key===this.opts.practiceStorageKey) this._checkPracticeLedger();
      };
      window.addEventListener('storage',this._practiceStorageListener);
    }
    this._startClock();
    if (this.table?.isPractice && !this.table.practiceReadOnly && !this.table.reviewPending)
      this._focusPlayableHand();
    return this;
  }

  destroy() {
    this._destroyed = true;
    this._stopCardInspection?.();this._stopCardInspection=null;
    this._cardInspector?.destroy();this._cardInspector=null;
    if (this._practiceStorageListener) this._eventWindow?.removeEventListener('storage',this._practiceStorageListener);
    this._practiceStorageListener=null;this._eventWindow=null;
    this._cancelPracticeAgentTimer();
    this._playerAvatarVersion++;
    this._playerAvatarPreview?.destroy(); this._playerAvatarPreview = null; this._playerAvatarHost = null;
    if (this._clockTimer) clearInterval(this._clockTimer);
    if (this._sweepTimer) clearTimeout(this._sweepTimer);
    if (this._ffTimer) clearTimeout(this._ffTimer);
    if (this._resultRetryTimer) clearTimeout(this._resultRetryTimer);
    this._resultRetryTimer = null;
    clearTimeout(this._shaderTimer); this._shaderTimer = null;
    this.isFastForwarding = false;
    if (this._glCleanup) this._glCleanup();
    this._glCleanup = null; this._coreCanvas = null;
    if (this.el) clear(this.el);
  }

  stopFastForward() {
    this.isFastForwarding = false;
    if (this._ffTimer) {
      clearTimeout(this._ffTimer);
      this._ffTimer = null;
    }
    this.paint();
  }

  setData(data = {}) {
    const prevPot = this._pot();
    if (data.table && data.table !== this.table) {
      this._cancelPracticeAgentTimer();
      this._agentStepPending = null;
    }
    if (data.table) this.table = data.table;
    if (data.seats) this.seats = data.seats;
    if (data.plays) this.plays = data.plays;
    if (data.myHand) this.myHand = data.myHand;
    if (data.liveReady != null) this.liveReady = Boolean(data.liveReady);
    if ('nextRound' in data) this.nextRound = data.nextRound;
    if (data.myFaction != null) this.myFaction = data.myFaction;
    if (data.myIdentity != null) this.myIdentity = String(data.myIdentity);
    if (data.isQueued != null) this.isQueued = Boolean(data.isQueued);
    if (data.queueCount != null) this.queueCount = Number(data.queueCount || 0);
    if (data.canAccess != null) this.canAccess = Boolean(data.canAccess);
    if (data.accessReason != null) this.accessReason = String(data.accessReason || "");
    // HTTP acknowledgement can precede the subscription. Keep a successful
    // click locked until the public turn or private hand confirms it.
    if (this._pendingPlay && (!this.liveReady || this.table?.state === 'Resolved'
      || this.table?.tableId !== this._pendingPlay.tableId
      || this.table?.currentTrick !== this._pendingPlay.trickNumber
      || this._mySeat()?.hand?.some(c => c.card_id === this._pendingPlay.cardId && c.played))) {
      this._pendingPlay = null;
    }

    // A new `melee_trick` row means the pot just went to somebody. Hold the
    // outgoing cards on screen long enough to sweep them there — otherwise the
    // trick that decided the round vanishes between two frames and the player
    // never sees who took it.
    const resolved = (this.table && this.table.tricks ? this.table.tricks.length : 0);
    if (this.table?.isPractice && resolved > this._resolvedTricks) {
      this._reviewTrickNumber = this.table.tricks[resolved - 1].trickNumber;
      this.showPracticeReview = true;
    }
    if (resolved > this._resolvedTricks && (prevPot.length || this.table.isPractice)) {
      const last = this.table.tricks[resolved - 1];
      this._sweep = { plays: last.plays || prevPot, winnerSeat: last.winnerSeat, counters: last.counters };
      clearTimeout(this._sweepTimer);
      this._sweepTimer = setTimeout(() => {
        this._sweep = null;
        this.paint();
      }, SWEEP_MS);
    }
    this._resolvedTricks = resolved;

    this.paint();
    return this;
  }

  /** The cards currently on the table, in play order. */
  _pot() {
    if (this.table && Array.isArray(this.table.trickPlays)) return this.table.trickPlays;
    // Fallback for a caller that passed raw plays without the derived model.
    const n = (this.table && this.table.currentTrick) || 1;
    return (this.plays || []).filter((p) => p.trickNumber === n).sort((a, b) => a.playId - b.playId);
  }

  /** This seat's row, or null when spectating. */
  _mySeat() {
    if (this.table && this.table.isPractice) {
      const human = (this.seats || []).find((s) => s.isHuman);
      if (human) return human;
    }
    if (!this.myIdentity) return null;
    return (this.seats || []).find((s) => s.isHuman && s.occupant === this.myIdentity) || null;
  }

  /**
   * My unspent dealt cards. `melee_hand` is authoritative — the module refuses
   * anything else. A missing private snapshot must never become the collection.
   */
  _myCards() {
    const seat = this._mySeat();
    if (!this.table?.isPractice && (!this.liveReady || this.table?.state === 'Resolved')) return [];
    if (seat && Array.isArray(seat.hand) && seat.hand.length) {
      return seat.hand.filter((c) => !c.played);
    }
    // A settled real table has no hand left — the module deletes dealt cards at
    // settle — so show none rather than the Active loadout as a "final hand".
    if (seat && this.table && !this.table.isPractice && this.table.state === "Resolved") return [];
    return this.table?.isPractice ? (this.myHand || []) : [];
  }

  async _playCard(cardId) {
    const seat = this._mySeat();
    if (this._destroyed || this._pendingPlay || !seat || this.table?.state === 'Resolved'
      || this.table?.practiceReadOnly || this.table?.practiceSuspended || this.table?.reviewPending || this.isFastForwarding
      || this.table?.turnSeat !== seat.seatId || (!this.table?.isPractice && !this.liveReady)
      || !this._myCards().some(c => c.card_id === cardId)) return;
    if (!this._checkPracticeLedger()) return;
    const legal = this._legalIds();
    if (legal && !legal.has(cardId)) return;
    const pending = { tableId: this.table.tableId, cardId, trickNumber: this.table.currentTrick || 1 };
    this._pendingPlay = pending;
    this._playError = '';
    this._renderPlayerArea();
    try {
      await this.hooks.onPlayCard?.(pending.tableId, cardId, pending.trickNumber);
      if (this.table?.isPractice && this._pendingPlay === pending) this._pendingPlay = null;
    } catch (error) {
      if (this._pendingPlay === pending) {
        this._pendingPlay = null;
        this._playError = error?.message || 'Play failed. Try again.';
        if (this.table?.isPractice && this.table.practiceEntry && this.table.state==='Resolved' && !this.table.practiceReward)
          this._suspendPractice(error);
      }
    }
    if (!this._destroyed) {
      this._renderPlayerArea();
      // Keep the next action in the pinned tray. Reviewing a trick is explicit,
      // so an agent/feed update never scrolls the board away from the player.
    }
  }

  /**
   * Which of my cards the server will accept, computed with the engine the Rust
   * referee was ported from. A card greyed out here is a card `play_melee_card`
   * would reject; `scripts/melee-parity.test.mjs` is what keeps that true.
   */
  _legalIds() {
    const Engine = (typeof globalThis !== "undefined" && globalThis.ArcanaTrickEngine) || (typeof window !== "undefined" && window.ArcanaTrickEngine) || null;
    const cards = this._myCards();
    if (!Engine || !cards.length) return null; // null = "cannot tell", so allow all
    const pot = this._pot();
    const trick = pot.map((p) => ({
      player: p.seatId,
      card: { card_id: p.cardId, suit: p.suit, rank: p.rank, is_major: p.isMajor, inverted: !!p.inverted },
    }));
    const led = trick.length && !trick[0].card.is_major ? trick[0].card.suit : null;
    const trump = (this.table && this.table.trumpSuit) || "wands";
    const ladder = (this.table && this.table.ladder) || {};
    try {
      const moves = Engine.getLegalMoves(cards, led, trump, trick, ladder);
      return new Set(moves.filter((m) => m.legal).map((m) => m.card.card_id));
    } catch {
      return null;
    }
  }

  _startClock() {
    if (this._clockTimer) clearInterval(this._clockTimer);
    this._clockTimer = setInterval(() => {
      if (this.table && this.dom.clockPill) {
        const c = roundClock(this.table, Date.now());
        this.dom.clockPill.textContent = this.table.isPractice ? 'PRACTICE · YOUR PACE' : !this.liveReady ? 'RECONNECTING' : c.label;
        this.dom.clockPill.className = `mt-clock-pill mt-clock--${c.phase}`;
      }
    }, 1000);
  }

  paint() {
    this.el?.classList.toggle('is-demo', !!this.table?.isPractice);
    this._renderHeader();
    this._renderPractice();
    this._renderArena();
    this._renderLadder();
    this._renderPlayerArea();
    this._renderPublicRoundLog();
    this._renderSettlement();
    this._syncPracticeAgentTimer();
  }

  _practiceAgentTurn() {
    const t = this.table;
    if (!t?.isPractice || t.practicePacing !== 'watch' || t.practiceReadOnly || t.practiceSuspended || t.reviewPending
      || t.state === 'Resolved' || typeof this.hooks.onPracticeAgentStep !== 'function') return null;
    return (t.seats || this.seats).find(seat => seat.seatId === t.turnSeat && !seat.isHuman) || null;
  }

  _practiceAgentExpected() {
    return { trickNumber: this.table.currentTrick, playCount: this.table.plays?.length || 0, turnSeat: this.table.turnSeat };
  }

  _checkPracticeLedger() {
    const t=this.table;
    if (t?.practiceSuspended) return false;
    if (!t?.isPractice || !t.practiceEntry || t.practiceReadOnly
      || (t.state==='Resolved' && t.practiceReward && t.practiceSettlement?.status==='settled')
      || typeof this.hooks.onPracticeLedgerCheck!=='function') return true;
    try { this.hooks.onPracticeLedgerCheck(t); return true; }
    catch (failure) { this._suspendPractice(failure); return false; }
  }

  _suspendPractice(failure) {
    this.table.practiceSuspended=true;
    this._cancelPracticeAgentTimer();
    if (this._ffTimer) clearTimeout(this._ffTimer);
    this._ffTimer=null;this.isFastForwarding=false;this._agentPace='paused';this.showSettlement=false;
    this._practiceError=failure?.message || 'The demo entry changed in another tab. Close this round to refresh your player setup.';
    if (!this._destroyed) this.paint();
  }

  _cancelPracticeAgentTimer() {
    if (this._agentStepTimer != null) clearTimeout(this._agentStepTimer);
    this._agentStepTimer = null; this._agentTimerKey = null; this._agentTimerVersion++;
  }

  /** UI speed changes never select a different deal or skip a recorded play. */
  setPracticeAgentPace(pace) {
    if (!['watch', 'fast', 'paused'].includes(pace)) return;
    this._cancelPracticeAgentTimer(); this._agentPace = pace;
    if (!this._destroyed) this.paint();
  }

  _syncPracticeAgentTimer() {
    if (this._destroyed || !this._practiceAgentTurn() || this._agentPace === 'paused'
      || this.isFastForwarding || this.showSettlement || this._agentStepPending) {
      this._cancelPracticeAgentTimer(); return;
    }
    const expected = this._practiceAgentExpected(), table = this.table;
    const key = `${table.practiceId ?? table.tableId}:${expected.trickNumber}:${expected.playCount}:${expected.turnSeat}`;
    if (this._agentStepTimer != null && this._agentTimerKey === key) return;
    this._cancelPracticeAgentTimer(); this._agentTimerKey = key;
    const version = this._agentTimerVersion;
    this._agentStepTimer = setTimeout(() => {
      if (version !== this._agentTimerVersion || this._destroyed || this.table !== table) return;
      this._agentStepTimer = null; this._agentTimerKey = null;
      this._stepPracticeAgent(expected);
    }, AGENT_PACE_MS[this._agentPace]);
  }

  async _stepPracticeAgent(expected = this._practiceAgentExpected()) {
    if (this._destroyed || this._agentStepPending || this.isFastForwarding || this.showSettlement || !this._practiceAgentTurn()) return;
    if (!this._checkPracticeLedger()) return;
    const actual = this._practiceAgentExpected();
    if (Object.keys(actual).some(key => actual[key] !== expected[key])) return;
    this._cancelPracticeAgentTimer();
    const pending = { table: this.table, expected }; this._agentStepPending = pending;
    this._practiceError = ''; this._renderPractice();
    try { await this.hooks.onPracticeAgentStep(pending.table, this, expected); }
    catch (error) {
      if (!this._destroyed && this.table === pending.table) {
        this._agentPace = 'paused';
        this._practiceError = error?.message || 'Agent play could not be completed. Try Next agent play again.';
        if (this.table.practiceEntry && this.table.state==='Resolved' && !this.table.practiceReward) this._suspendPractice(error);
      }
    }
    if (this._agentStepPending !== pending) return;
    this._agentStepPending = null;
    if (!this._destroyed) this.paint();
  }

  _practiceAgentInteraction() {
    const t = this.table;
    if (t.practicePacing !== 'watch' || t.practiceReadOnly || typeof this.hooks.onPracticeAgentStep !== 'function') return null;
    const next = this._practiceAgentTurn(), expected = this._practiceAgentExpected();
    const panel = h('section', { class: 'mt-agent-interaction', 'aria-label': 'Historical agent plays' });
    panel.appendChild(h('h3', { text: 'Watch the historical agents' }));
    const status = t.practiceSuspended ? 'Demo paused. Close this round and return to player setup to refresh the changed entry.'
      : t.state === 'Resolved' ? 'All 12 tricks are recorded. Review the round result.'
      : t.reviewPending ? 'Trick complete. Inspect the result before continuing.'
      : next ? `Next: ${next.handle || 'Historical agent'} · card ${(t.trickPlays?.length || 0) + 1} of ${t.seats.length}.`
      : 'Your turn. Choose a highlighted card to answer the table.';
    panel.appendChild(h('p', { class: 'mt-agent-status', role: 'status', 'aria-live': 'polite', text: status }));
    if (t.state !== 'Resolved') {
      const pace = h('select', { 'aria-label': 'Agent play speed', 'data-agent-control': 'speed',
        onChange: event => this.setPracticeAgentPace(event.target.value),
      }, [['watch', 'Watch · one card at a time'], ['fast', 'Fast · one card at a time'], ['paused', 'Pause · manual steps']]
        .map(([value, text]) => h('option', { value, text, selected: this._agentPace === value })));
      pace.value = this._agentPace;
      panel.appendChild(h('div', { class: 'mt-agent-controls' }, [
        h('label', {}, [h('span', { text: 'Agent pace' }), pace]),
        h('button', { class: 'mt-action-btn-secondary', text: 'Next agent play', 'data-agent-control': 'next',
          disabled: !next || !!this._agentStepPending || this.isFastForwarding,
          onClick: () => this._stepPracticeAgent(expected),
        }),
      ]));
    }
    if (this._agentReducedMotion && this._agentPace === 'paused') panel.appendChild(h('p', {
      class: 'mt-round-guidance', text: 'Reduced motion: use Next agent play to reveal each card at your pace.',
    }));
    const plays = t.trickPlays || [], lead = plays[0];
    const cardName = play => `${play.isMajor ? ARCANA_NAMES[Number(play.rank)] || 'Major Arcana' : `${rankName(play.rank)} of ${suitCap(play.suit)}`}${play.inverted ? ' (inverted)' : ''}`;
    panel.appendChild(h('ol', { class: 'mt-agent-observations', 'aria-label': `Trick ${t.currentTrick} observed card plays` }, plays.map((play, index) => {
      const seat = t.seats.find(seat => seat.seatId === play.seatId);
      const context = play.isMajor ? ' Major Arcana enters the trick.'
        : index === 0 ? ` Leads ${suitCap(play.suit)}.`
        : play.suit?.toLowerCase() === t.trumpSuit?.toLowerCase() ? ` ${suitCap(t.trumpSuit)} is trump.`
        : !lead?.isMajor && play.suit?.toLowerCase() === lead?.suit?.toLowerCase() ? ` Follows ${suitCap(lead.suit)}.` : '';
      return h('li', { text: `${seat?.handle || 'Seat ' + play.seatId} plays ${cardName(play)}.${context}` });
    })));
    if (!plays.length) panel.appendChild(h('p', { class: 'mt-round-guidance', text: 'Each card will appear here in actual play order. Agent commentary describes visible cards and results.' }));
    return panel;
  }

  _practiceEntrySummary() {
    const t = this.table, entry = t?.practiceSettlement || t?.practiceEntry;
    const economy = t?.demoSession?.economy;
    if (!entry && !economy) return null;
    const panel = h('section', { class: 'mt-demo-entry', 'aria-label': 'Demo Pentacle entry and prize' }, [
      h('h4', { text: 'Demo Pentacles · Round entry' }),
      h('p', { class: 'mt-round-guidance', text: 'Local training balances; no cash value.' }),
    ]);
    if (economy) panel.appendChild(h('p', { class: 'mt-demo-pentacles', text: `Your current Demo Pentacles wallet: ${esmsAmount(economy.pentacles)}.` }));
    if (entry) {
      const cost = RESOURCE_AXES.map(([axis, name]) => `${esmsAmount(entry.cost?.[axis])} ${name}`).join(' + ');
      panel.appendChild(h('p', { class: 'mt-round-guidance', text: `Converted ${cost} into ${esmsAmount(entry.stakeUnits)} Demo Pentacles for your entry.` }));
      panel.appendChild(h('p', { class: 'mt-demo-pentacles', text: `${entry.seatCount || t.seats?.length || 0} seats · ${esmsAmount(entry.pot)} Demo Pentacles in the round prize.` }));
      const award = ['user-chart', 'historical-chart'].includes(t.practiceReward?.basis) ? 'chart-based E/S/M/S award' : 'E/S/M/S training award';
      panel.appendChild(h('p', { class: 'mt-round-guidance', text: `Opponent stakes are simulated. The highest final score wins the Demo Pentacle prize plus the ${award}.` }));
      if (entry.status === 'settled') panel.appendChild(h('p', { class: 'mt-round-guidance', text: `${entry.winnerHandle || 'Winner'} won the round. Your Demo Pentacle payout: ${esmsAmount(entry.payout)}${entry.playerWon ? ' · credited once to your demo wallet.' : ' · the historical agent took the prize.'}` }));
      else if (!t.practiceReadOnly) panel.appendChild(h('p', { class: 'mt-round-guidance', text: 'Leave before the round completes to return the unused entry resources to your demo wallet.' }));
    }
    return panel;
  }

  _renderHeader() {
    const host = this.dom.header;
    const t = this.table || { tableId: 0, zoneId: 0, roundIndex: 1, trumpSuit: "wands", state: "Mustering" };
    const key=renderKey([String(t.tableId),t.zoneId,t.roundIndex,t.trumpSuit,t.state,t.currentTrick,
      t.seatCount || this.seats.length,!!t.isPractice,!!t.practiceReadOnly,!!t.practiceSuspended,this.liveReady,
      this.isFastForwarding,this.showLadder,this.showSettlement,String(this.nextRound?.tableId ?? ''),
      this.nextRound?.roundIndex,!!this.hooks.onOpenCourt,!!this.hooks.onFastForward]);
    if (key===this._headerRenderKey && host.children.length) return;
    this._headerRenderKey=key;
    const previousTools=host.querySelector('.mt-more-tools');
    const toolsOpen=previousTools?.open ?? previousTools?.getAttribute('open') != null;
    const headerFocus=host.contains(document.activeElement) ? document.activeElement?.getAttribute('data-header-control') : null;
    clear(host);
    const clock = roundClock(t, Date.now());
    const trump = (t.trumpSuit || "wands").toLowerCase();
    const trumpCap = suitCap(trump);
    const trumpGlyph = SUIT_GLYPHS[trumpCap] || "✦";
    const trickNo = (t && t.currentTrick) || 1;

    const modeTag = t.isPractice ? t.practiceReadOnly ? "DEMO · READ-ONLY ROUND REVIEW" : "DEMO PRACTICE · NO LIVE REWARDS" : t.state === "Resolved" ? "SETTLED ROUND" : "LIVE ROUND";
    const left = h("div", { class: "mt-head-left" }, [
      h("span", { class: "mt-title-mark", text: "⚔" }),
      h("div", {}, [
        h("div", { class: "mt-title", text: `${zoneName(t.zoneId)} Melee` }),
        h("div", { class: "mt-sub aw-dim", text: t.isPractice ? `${t.practiceReadOnly ? "Recorded demo" : "Demo"} · ${t.seatCount || this.seats.length} seats · Trump: ${trumpCap}` : `${modeTag} · Table #${t.tableId} · Round #${t.roundIndex} · ${t.seatCount || this.seats.length} Seats` }),
      ]),
    ]);

    const trickPill = h("div", { class: "mt-trick-pill" }, [
      h("span", { class: "mt-trick-count", text: `TRICK ${Math.min(12, trickNo)} / 12` }),
    ]);

    const clockPill = h("span", {
      class: `mt-clock-pill mt-clock--${clock.phase}`,
      text: t.isPractice ? "PRACTICE · YOUR PACE" : !this.liveReady ? 'RECONNECTING' : clock.label,
    });
    this.dom.clockPill = clockPill;

    const trumpBadge = h("div", { class: `mt-trump-badge is-${trump}` }, [
      SUIT_ART[trumpCap]
        ? h("img", { class: "mt-trump-art", src: SUIT_ART[trumpCap], alt: trumpCap })
        : h("span", { class: "mt-trump-glyph", text: trumpGlyph }),
      h("span", { text: `TRUMP: ${trumpCap.toUpperCase()}` }),
    ]);

    const ffBtn = t.isPractice && !t.practiceReadOnly ? h("button", {
      "data-header-control":"autoplay",
      class: "mt-btn mt-btn-fastforward" + (this.isFastForwarding ? " is-active" : ""),
      title: "Autoplay chooses legal cards for you. These choices are not player-authored.",
      disabled: t.state === 'Resolved' || !!t.practiceSuspended,
      onClick: () => {
        if (!this._checkPracticeLedger()) return;
        if (this.hooks.onFastForward) {
          this.hooks.onFastForward(this.table, this);
        }
      },
    }, [h("span", { text: this.isFastForwarding ? "⏸ Pause autoplay" : "⏩ Autoplay demo" })]) : null;

    const ladderBtn = h("button", {
      "data-header-control":"ladder",
      class: "mt-btn mt-btn-ladder" + (this.showLadder ? " is-active" : ""),
      onClick: () => {
        this.showLadder = !this.showLadder;
        if (this.dom.ladder) this.dom.ladder.hidden = !this.showLadder;
        const tools=this.dom.header.querySelector('.mt-more-tools');
        if (tools) tools.open=false;
        this._renderHeader();
        if (this.showLadder) {
          this.dom.ladder?.focus({preventScroll:true});
          this.dom.ladder?.scrollIntoView?.({block:'start',behavior:'instant'});
        } else this.dom.header.querySelector('[data-header-control="tools"]')?.focus({preventScroll:true});
      },
    }, [h("span", { text: "⚡ Arcana Ladder" })]);

    const settlementBtn = h("button", {
      "data-header-control":"spoils",
      class: "mt-btn mt-btn-settlement"
        + (this.showSettlement ? " is-active" : "")
        + (t.state === "Resolved" ? " is-resolved-pulse" : ""),
      title: "View Victory Spoils & Match Settlement",
      disabled: !!t.practiceSuspended,
      onClick: () => {
        this.showSettlement = !this.showSettlement;
        // Reopening after a failed read tries again.
        if (this._result && ['error', 'missing'].includes(this._result.status)) this._resetResultRead();
        this.paint();
      },
    }, [h("span", { text: "🏆 Spoils" })]);

    const courtBtn = this.hooks.onOpenCourt ? h("button", {
      "data-header-control":"court",
      class: "mt-btn mt-btn-court",
      title: "Inspect this territory in the 3D Agent Court",
      onClick: () => this.hooks.onOpenCourt(t.zoneId, t),
    }, [h("span", { text: "✧ 3D Court" })]) : null;

    const closeBtn = h("button", {
      "data-header-control":"close",
      class: "mt-btn-close",
      "aria-label": "Close",
      title:t.isPractice && t.state!=='Resolved' ? 'End this round and return its entry. Use Explore Pentacles to pause and browse.' : 'Close round',
      onClick: () => this.hooks.onClose && this.hooks.onClose(),
    }, ["✕"]);

    const tools=t.isPractice ? h('details',{class:'mt-more-tools',open:toolsOpen,onKeydown:event => {
      if (event.key==='Escape' && tools.open) {
        event.preventDefault();event.stopPropagation?.();tools.open=false;
        tools.querySelector('summary')?.focus({preventScroll:true});
      }
    }},[
      h('summary',{class:'mt-btn','data-header-control':'tools',text:'Tools'}),
      h('div',{class:'mt-more-tools-body'},[
        h('span',{class:'mt-round-guidance',text:`No live rewards · Table #${t.tableId} · Round #${t.roundIndex}`}),
        trumpBadge,clockPill,
        this.hooks.onExploreDemo ? h('button',{class:'mt-btn','data-header-control':'explore',text:'Explore Pentacles',
          title:'Pause this round and explore. Resume with your original deal and entry.',onClick:()=>this.hooks.onExploreDemo(t)}) : null,
        this.hooks.onZoneGuide ? h('button',{class:'mt-btn',text:'Zones & factions',onClick:()=>this.hooks.onZoneGuide(t.zoneId)}) : null,
        courtBtn,ladderBtn]),
    ]) : null;
    const right = h("div", { class: "mt-head-right" }, t.isPractice
      ? [ffBtn,settlementBtn,tools,closeBtn]
      : [trumpBadge,clockPill,this._followNextRoundButton(),
        this.hooks.onZoneGuide ? h('button',{class:'mt-btn',text:'Zones & factions',onClick:()=>this.hooks.onZoneGuide(t.zoneId)}) : null,
        courtBtn,ffBtn,ladderBtn,settlementBtn,closeBtn]);
    host.appendChild(left);
    host.appendChild(trickPill);
    host.appendChild(right);
    if (headerFocus) host.querySelector(`[data-header-control="${headerFocus}"]`)?.focus({preventScroll:true});
  }

  _resourceGrid(values, label) {
    return h('dl', { class: 'mt-resource-grid', 'aria-label': label }, RESOURCE_AXES.map(([key, name]) => h('div', {}, [
      h('dt', { text: name }), h('dd', { text: esmsAmount(values?.[key]) }),
    ])));
  }

  _practiceRoundActions() {
    const buttons = [];
    if (typeof this.hooks.onRetryPractice === 'function') buttons.push(h('button', {
      'data-settlement-focus': 'retry-deal', disabled:!!this.table?.practiceSuspended,
      class: 'mt-action-btn-secondary', onClick: () => this._runPracticeAction(() => this.hooks.onRetryPractice(this.table)),
      text: 'Retry same deal', title: 'Restart with the same hands, trump, and frozen sky.',
    }));
    if (typeof this.hooks.onNewPractice === 'function') buttons.push(h('button', {
      'data-settlement-focus': 'new-deal', disabled:!!this.table?.practiceSuspended,
      class: 'mt-action-btn-primary', onClick: () => this._runPracticeAction(() => this.hooks.onNewPractice(this.table)),
      text: 'New deal', title: 'Start a fresh demo deal in this territory.',
    }));
    return h('div', { class: 'mt-practice-actions' }, buttons);
  }

  async _runPracticeAction(action) {
    this._practiceError = '';
    try { await action(); }
    catch (error) {
      if (!this._destroyed) {
        this._practiceError = error?.message || 'The demo action could not be completed. Try again.';
        this._renderPractice(); this._renderSettlement();
      }
    }
  }

  async _continuePractice() {
    const t = this.table;
    if (!t?.isPractice || t.practiceReadOnly || t.practiceSuspended || !t.reviewPending || this._continuePending || this.isFastForwarding) return;
    if (!this._checkPracticeLedger()) return;
    if (t.state === 'Resolved') {
      this.showSettlement = true; this._settlementDismissed = false; this.paint();
      return;
    }
    if (typeof this.hooks.onContinuePractice !== 'function') return;
    this._continuePending = true; this.showPracticeReview = false; this._renderPractice();
    await this._runPracticeAction(() => this.hooks.onContinuePractice(t, this));
    this._continuePending = false;
    if (!this._destroyed) {
      this._renderPractice(); this._renderPlayerArea();
      if (!t.reviewPending && this.dom.playScroll) this.dom.playScroll.scrollTop=0;
      this._focusPlayableHand();
    }
  }

  _focusPlayableHand() {
    const card=this.dom.playerArea?.querySelector('.mt-hand-card.is-playable');
    card?.focus({preventScroll:true});
    // The tray already fits vertically; bring a newly legal card into its
    // horizontal rail without moving the board back to a different section.
    card?.scrollIntoView?.({block:'nearest',inline:'nearest',behavior:'instant'});
  }

  _practiceHistory() {
    const rounds = this.table?.demoSession?.rounds || [];
    const panel = h('section', { class: 'mt-practice-history', 'aria-label': 'Local demo round history' }, [
      h('h3', { text: 'Local demo rounds' }),
      h('p', { class: 'mt-round-guidance', text: 'Saved in this demo session. Reviewing a recording does not play cards or award ESMS again.' }),
    ]);
    if (!rounds.length) panel.appendChild(h('p', { text: 'No completed demo rounds yet. Finish twelve tricks to save the result.' }));
    else panel.appendChild(h('ol', {}, rounds.map(record => h('li', {}, [
      h('span', { text: `Round ${record.roundIndex} · ${zoneName(record.zoneId)} · ${record.winnerHandle || 'Winner'} · ${record.winningScore ?? 0} Pentacles${record.playerWon ? ' · You won' : ''}` }),
      typeof this.hooks.onReviewPractice === 'function' ? h('button', {
        'data-settlement-focus': `history-${record.practiceId ?? record.id ?? record.roundIndex}`,
        class: 'mt-action-btn-secondary', text: `Review round ${record.roundIndex}`,
        'aria-label': `Review demo round ${record.roundIndex} in ${zoneName(record.zoneId)}`,
        onClick: () => this._runPracticeAction(() => this.hooks.onReviewPractice(record)),
      }) : null,
    ]))));
    return panel;
  }

  _practiceTrickReview(withContinue = true) {
    const t = this.table, tricks = t?.tricks || [];
    const panel = h('section', { class: 'mt-practice-review', tabindex: '-1', 'aria-label': 'Resolved trick review' }, [h('h3', { text: 'Review resolved tricks' })]);
    if (!tricks.length) {
      panel.appendChild(h('p', { class: 'mt-round-guidance', text: 'After your first play, inspect the complete trick here before continuing.' }));
      return panel;
    }
    let selected = tricks.find(trick => String(trick.trickNumber) === String(this._reviewTrickNumber)) || tricks.at(-1);
    const body = h('div', { class: 'mt-practice-trick-detail' });
    const select = h('select', { 'aria-label': 'Choose a resolved demo trick', 'data-settlement-focus': 'demo-trick-picker', onChange: event => {
      selected = tricks.find(trick => String(trick.trickNumber) === event.target.value) || selected;
      this._reviewTrickNumber = selected.trickNumber; renderDetail();
    } }, tricks.map(trick => h('option', { value: trick.trickNumber, text: `Trick ${trick.trickNumber}`, selected: trick === selected })));
    select.value = String(selected.trickNumber);
    const renderDetail = () => {
      clear(body);
      const plays = selected.plays || (t.plays || []).filter(play => Number(play.trickNumber) === Number(selected.trickNumber));
      const name = id => (t.seats || this.seats).find(seat => String(seat.seatId) === String(id))?.handle || `Seat ${id}`;
      const winner = selected.winnerSeat ?? selected.winner_seat;
      const winningPlay = plays.find(play => String(play.seatId) === String(winner));
      const cardName = play => `${play.isMajor ? ARCANA_NAMES[Number(play.rank)] || 'Major Arcana' : `${rankName(play.rank)} of ${suitCap(play.suit)}`}${play.inverted ? ' (inverted)' : ''}`;
      body.appendChild(h('p', { class: 'mt-trick-verdict', role: 'status', text: `Trick ${selected.trickNumber}: ${name(winner)} won${winningPlay ? ` with ${cardName(winningPlay)}` : ''} and captured ${Number(selected.counters) || 0} Pentacles.` }));
      const lead = plays[0];
      body.appendChild(h('p', { class: 'mt-round-guidance', text: `Leader: ${lead ? name(lead.seatId) : 'Not recorded'} · Lead: ${lead ? lead.isMajor ? 'Major Arcana' : suitCap(lead.suit) : 'Not recorded'} · Trump: ${suitCap(t.trumpSuit)}. Confirmed result from the recorded trick.` }));
      body.appendChild(h('ol', { class: 'mt-practice-card-order', 'aria-label': `Trick ${selected.trickNumber} cards in play order` }, plays.map((play, index) => h('li', {
        class: String(play.seatId) === String(winner) ? 'is-winning-card' : '',
      }, [
        h('p', { text: `${index + 1}. ${name(play.seatId)}${String(play.seatId) === String(winner) ? ' · Winning card' : ''}` }),
        this._renderPlayedCard(play), h('span', { text: cardName(play) }),
      ]))));
      const excuse = selected.excuseSeat ?? selected.excuse_seat;
      const excuseCounters = Number(selected.excuseCounters ?? selected.excuseCounter ?? selected.excuse_counters) || 0;
      if (excuse != null && excuse !== '' && Number(excuse) !== 0) body.appendChild(h('p', { class: 'mt-round-guidance', text: `The Fool / Excuse: ${name(excuse)} kept ${excuseCounters} Pentacles separately from the winner’s pot.` }));
      if (Number(selected.trickNumber) === 12) body.appendChild(h('p', { class: 'mt-round-guidance', text: 'The final-trick bonus of 10 Pentacles is included in captured Pentacles.' }));
    };
    panel.appendChild(h('label', { class: 'mt-practice-trick-picker' }, [h('span', { text: 'Resolved trick' }), select]));
    panel.appendChild(body); renderDetail();
    if (withContinue && t.reviewPending && !t.practiceReadOnly && !t.practiceSuspended) panel.appendChild(h('div', { class: 'mt-practice-continue' }, [
      h('p', { class: 'mt-round-guidance', text: t.state === 'Resolved'
        ? 'Round complete. All 12 tricks are recorded. Open the round results to review the winner, score, and rewards.'
        : this.isFastForwarding ? 'Autoplay is choosing legal cards for you.' : 'The demo is paused. Inspect this trick, then continue when you are ready.' }),
      h('button', { class: 'mt-action-btn-primary', 'data-practice-control':'review-continue', text: t.state === 'Resolved' ? 'See round results' : `Continue to trick ${Number(t.currentTrick) + 1}`,
        disabled: this._continuePending || this.isFastForwarding || (t.state !== 'Resolved' && typeof this.hooks.onContinuePractice !== 'function'),
        onClick: () => this._continuePractice(),
      }),
    ]));
    return panel;
  }

  _renderPractice() {
    const host = this.dom.practice;
    if (!host) return;
    const t = this.table;
    const session = t?.demoSession;
    const rounds = session?.rounds || [];
    // Live board subscriptions also repaint an isolated practice table. Keep
    // its native selects/disclosures mounted unless their own inputs change.
    // Project the small visible records rather than serializing replay bodies.
    const playKey = play => [play.playId,play.seatId,play.trickNumber,play.cardId,
      play.suit,play.rank,play.isMajor,play.inverted];
    const entry = t?.practiceSettlement || t?.practiceEntry;
    const renderKey = JSON.stringify([
      !!t?.isPractice,t?.practiceId,t?.tableId,t?.practiceReadOnly,t?.state,t?.currentTrick,
      t?.turnSeat,t?.reviewPending,t?.practicePacing,t?.trumpSuit,t?.practiceSeed,t?.practiceSeatOrderSource,
      (t?.seats || []).map(seat => [seat.seatId,seat.handle,seat.faction,seat.isHuman,seat.playerAvatar]),
      (t?.plays || []).map(playKey),(t?.trickPlays || []).map(playKey),
      (t?.tricks || []).map(trick => [trick.trickNumber,trick.winnerSeat ?? trick.winner_seat,
        trick.counters,trick.excuseSeat ?? trick.excuse_seat,
        trick.excuseCounters ?? trick.excuseCounter ?? trick.excuse_counters,trick.plays?.map(playKey)]),
      Array.from({length:22},(_,rank) => t?.ladder?.[rank]),
      RESOURCE_AXES.map(([axis]) => session?.balances?.[axis]),session?.economy?.pentacles,
      entry && [entry.status,entry.stakeUnits,entry.pot,entry.seatCount,entry.winnerHandle,entry.playerWon,
        entry.payout,RESOURCE_AXES.map(([axis]) => entry.cost?.[axis])],t?.practiceReward?.basis,
      rounds.map(record => [record.practiceId,record.id,record.roundIndex,record.zoneId,
        record.winnerHandle,record.winningScore,record.playerWon]),
      this.showPracticeReview,this.showPracticeHistory,this.isFastForwarding,this._continuePending,
      !!t.practiceSuspended,this._practiceError,this._agentPace,this._agentReducedMotion,!!this._agentStepPending,
      !!this.hooks.onPracticeAgentStep,!!this.hooks.onContinuePractice,
      !!this.hooks.onRetryPractice,!!this.hooks.onNewPractice,!!this.hooks.onReviewPractice,
    ],(_,value) => typeof value === 'bigint' ? String(value) : value);
    const avatarFocus = this._playerAvatarHost?.contains(document.activeElement) ? document.activeElement : null;
    const agentFocus = host.contains(document.activeElement) ? document.activeElement?.getAttribute('data-agent-control') : null;
    const walletFocus = host.contains(document.activeElement) ? document.activeElement?.getAttribute('data-wallet-control') : null;
    const practiceFocus = host.contains(document.activeElement)
      ? ['data-settlement-focus','data-practice-control'].map(key => [key,document.activeElement?.getAttribute(key)]).find(([,value]) => value)
      : null;
    const previousWallet = this._practiceWalletState;
    let walletNeedsReflection = false;
    if (previousWallet?.node) {
      // A native toggle event may still be queued when the next card repaints.
      const open = typeof previousWallet.node.open === 'boolean' ? previousWallet.node.open : previousWallet.node.getAttribute('open') != null;
      if (open !== previousWallet.open) { previousWallet.open = open; previousWallet.userSet = true; }
      // Native details reflects `open` into the attribute. Embedded DOM hosts
      // may require the next render to apply that reflection explicitly.
      walletNeedsReflection = open !== (previousWallet.node.getAttribute('open') != null);
    }
    const picker = host.querySelector('[data-settlement-focus="demo-trick-picker"]');
    // A native selection already updates its detail in place. An explicit
    // Review action may instead request another trick and needs a new render.
    const requestedTrickChanged = picker && this._reviewTrickNumber != null
      && picker.value !== String(this._reviewTrickNumber);
    const sameRecords = rounds.length === this._practiceRenderRecords?.length
      && rounds.every((record,index) => record === this._practiceRenderRecords[index]);
    if (this._practiceRenderHost === host && this._practiceRenderTable === t
      && this._practiceRenderKey === renderKey && sameRecords && !requestedTrickChanged && !walletNeedsReflection) return;
    const rememberRender = () => {
      this._practiceRenderHost=host; this._practiceRenderTable=t; this._practiceRenderKey=renderKey;
      this._practiceRenderRecords=[...rounds];
    };
    clear(host); host.hidden = !this.table?.isPractice;
    if (host.hidden) {
      this._playerAvatarVersion++; this._playerAvatarPreview?.destroy(); this._playerAvatarPreview = null;
      this._playerAvatarHost = null; this._playerAvatarLoading = false; rememberRender(); return;
    }
    const interaction = this._practiceAgentInteraction();
    if (interaction) host.appendChild(interaction);
    const human = this.table.seats?.find(seat => seat.isHuman && seat.playerAvatar);
    let overview = host;
    if (human) {
      const group = h('div', { class:'mt-practice-overview' });
      const vessel = h('section', { class:'mt-player-vessel', 'aria-label':`Your player avatar · ${human.handle}` });
      if (!this._playerAvatarHost) this._playerAvatarHost = h('div', { class:'mt-player-vessel-canvas' });
      vessel.appendChild(this._playerAvatarHost);
      vessel.appendChild(h('span', { class:'mt-player-vessel-name',text:human.handle || 'You (Seeker)' }));
      group.appendChild(vessel); overview = h('div', { class:'mt-practice-overview-wallet' }); group.appendChild(overview); host.appendChild(group);
      this._syncPlayerAvatar(human);
    } else if (this._playerAvatarHost) {
      this._playerAvatarVersion++; this._playerAvatarPreview?.destroy(); this._playerAvatarPreview = null;
      this._playerAvatarHost = null; this._playerAvatarLoading = false;
    }
    const walletKey = `${this.table.practiceId ?? this.table.tableId}:${!!this.table.practiceReadOnly}`;
    let walletState = this._practiceWalletState;
    if (!walletState || walletState.key !== walletKey) {
      walletState = { key: walletKey, open: this.table.state === 'Resolved', userSet: false, node: null };
      this._practiceWalletState = walletState;
    } else if (!walletState.userSet) walletState.open = this.table.state === 'Resolved';
    const wallet = h('details', { class: 'mt-practice-wallet', open: walletState.open,
      onToggle: () => {
        if (this._practiceWalletState !== walletState || walletState.node !== wallet) return;
        const open = typeof wallet.open === 'boolean' ? wallet.open : wallet.getAttribute('open') != null;
        if (open !== walletState.open) { walletState.open = open; walletState.userSet = true; }
      },
    });
    walletState.node = wallet;
    const total = RESOURCE_AXES.reduce((sum, [axis]) => sum + Math.round((Number(session?.balances?.[axis]) || 0) * 10000), 0) / 10000;
    wallet.appendChild(h('summary', { 'data-wallet-control': 'summary' }, [
      h('span', { class: 'mt-wallet-summary-label', text: 'Demo wallet and entry' }),
      h('span', { class: 'mt-wallet-summary-values' }, [
        h('span', { text: `Wallet ${esmsAmount(total)} ESMS` }),
        h('span', { text: entry ? `Entry ${esmsAmount(entry.stakeUnits)} P` : 'No entry staked' }),
        entry ? h('span', { text: `Prize ${esmsAmount(entry.pot)} P` }) : null,
        h('span', { text: `Pentacle wallet ${esmsAmount(session?.economy?.pentacles)}` }),
      ]),
    ]));
    const walletBody = h('div', { class: 'mt-practice-wallet-body' }, [
      h('h3', { text: 'Your Demo ESMS wallet' }),
      h('p', { class: 'mt-round-guidance', text: `P = Demo Pentacles. Demo balances stay separate from live resources and pools.${this.table.practiceSeed != null ? ` Deal seed ${this.table.practiceSeed}.` : ''}` }),
      session ? this._resourceGrid(session.balances, 'Your demo wallet balances') : h('p', { class: 'mt-round-guidance', text: 'Demo wallet is not available for this practice table.' }),
    ]);
    const entrySummary = this._practiceEntrySummary();
    if (entrySummary) walletBody.appendChild(entrySummary);
    wallet.appendChild(walletBody); overview.appendChild(wallet);
    if (this.table.practiceReadOnly) host.appendChild(h('p', { class: 'mt-round-guidance', text: 'Read-only recording. Cards, balances, and rewards do not change during review.' }));
    if (this.table.practiceSeatOrderSource) host.appendChild(h('p', { class: 'mt-round-guidance', text: this.table.practiceSeatOrderSource }));
    if (this.isFastForwarding) host.appendChild(h('p', { class: 'mt-round-guidance', role: 'status', text: 'Autoplay demo is choosing legal cards for you; these plays are not player-authored.' }));
    host.appendChild(h('div', { class: 'mt-practice-actions' }, [
      h('button', { class: 'mt-action-btn-secondary', 'data-practice-control':'review-toggle', text: 'Review this round', 'aria-expanded': String(this.showPracticeReview || !!this.table.reviewPending),
        onClick: () => { this.showPracticeReview = !this.showPracticeReview; this._renderPractice(); } }),
      h('button', { class: 'mt-action-btn-secondary', 'data-practice-control':'history-toggle', text: `Local rounds (${session?.rounds?.length || 0})`, 'aria-expanded': String(this.showPracticeHistory),
        onClick: () => { this.showPracticeHistory = !this.showPracticeHistory; this._renderPractice(); } }),
    ]));
    if (this._practiceError) host.appendChild(h('p', { role: 'alert', text: this._practiceError }));
    if (this.showPracticeReview || this.table.reviewPending) host.appendChild(this._practiceTrickReview());
    if (this.showPracticeHistory) host.appendChild(this._practiceHistory());
    host.appendChild(this._practiceRoundActions());
    if (avatarFocus?.isConnected) avatarFocus.focus({preventScroll:true});
    else if (agentFocus) host.querySelector(`[data-agent-control="${agentFocus}"]`)?.focus({preventScroll:true});
    else if (walletFocus) host.querySelector(`[data-wallet-control="${walletFocus}"]`)?.focus({preventScroll:true});
    else if (practiceFocus) [...host.querySelectorAll(`[${practiceFocus[0]}]`)]
      .find(node => node.getAttribute(practiceFocus[0])===practiceFocus[1])?.focus({preventScroll:true});
    rememberRender();
  }

  _syncPlayerAvatar(human) {
    const profile = {handle:human.handle,faction:human.faction,avatar:human.playerAvatar};
    if (this._playerAvatarPreview) { this._playerAvatarPreview.update(profile); return; }
    if (this._playerAvatarLoading || !this._playerAvatarHost) return;
    this._playerAvatarLoading = true;
    this._playerAvatarHost.textContent = `${human.handle || 'You'} · loading your avatar…`;
    const version = this._playerAvatarVersion, host = this._playerAvatarHost;
    import('../onboarding/player-avatar.ts')
      .then(({PlayerAvatarPreview}) => {
        if (this._destroyed || version !== this._playerAvatarVersion || host !== this._playerAvatarHost) return;
        this._playerAvatarLoading = false; clear(host);
        const current = this.table?.seats?.find(seat => seat.isHuman && seat.playerAvatar);
        if (current) this._playerAvatarPreview = new PlayerAvatarPreview(host,{handle:current.handle,faction:current.faction,avatar:current.playerAvatar});
      }).catch(() => {
        if (!this._destroyed && version === this._playerAvatarVersion) {
          this._playerAvatarLoading = false; host.textContent = `${human.handle || 'You'} · customized player avatar`;
        }
      });
  }

  _followNextRoundButton() {
    if (this.table?.isPractice || (!this.nextRound && this.table?.state !== 'Resolved') || typeof this.hooks.onFollowNextRound !== 'function') return null;
    return h('button', { class: 'mt-action-btn-primary mt-follow-next',
      'data-settlement-focus': 'follow-round',
      text: this.nextRound ? `Follow next round${this.nextRound.roundIndex != null ? ` · Round ${this.nextRound.roundIndex}` : ''}` : 'Check for next round',
      title: this.nextRound?.isSeated ? 'You have a seat in the newer live round. Open it explicitly.' : 'Check the current zone for a newer live round while keeping this result available.',
      onClick: () => this.hooks.onFollowNextRound(this.table),
    });
  }

  _publicTrickLog() {
    const t = this.table || {}, seats = t.seats || this.seats;
    const name = id => seats.find(seat => String(seat.seatId) === String(id))?.handle || `Seat ${id}`;
    const validNumber = n => Number.isInteger(n) && n >= 1 && n <= 12;
    const tricks = new Map((t.tricks || []).filter(trick => validNumber(Number(trick.trickNumber))).map(trick => [Number(trick.trickNumber), trick]));
    const plays = t.plays || this.plays || [];
    const numbers = [...new Set([...tricks.keys(), ...plays.map(play => Number(play.trickNumber)).filter(validNumber)])].sort((a, b) => a - b);
    let confirmed = 0; while (tricks.has(confirmed + 1) && confirmed < 12) confirmed++;
    const key = String(t.tableId);
    if (this._liveLogTableId !== key) {
      this._liveLogTableId = key; this._openLiveTricks.clear(); this._liveLogStarted = false;
    }
    if (!this._liveLogStarted && numbers.length) {
      this._openLiveTricks.add(numbers.at(-1)); this._liveLogStarted = true;
    }
    const body = h('div', { class: 'mt-public-log-body' }, [
      h('h3', { text: `Round ${t.roundIndex ?? '—'} · ${confirmed} of 12 tricks confirmed` }),
      h('progress', { max: 12, value: confirmed, 'aria-label': 'Confirmed live tricks completed', 'aria-valuetext': `${confirmed} of 12 tricks confirmed` }),
      h('p', { class: 'mt-round-guidance', role: 'status', text: `${!this.liveReady ? 'Reconnecting · last observed public data. ' : ''}${t.state === 'Resolved' ? 'Selected round settled' : t.state === 'Mustering' ? 'Mustering participants' : `Watching trick ${Math.min(12, confirmed + 1)}`} · ${plays.length} public cards observed · Table ${t.tableId ?? '—'} · Trump: ${suitCap(t.trumpSuit)}.` }),
      h('p', { class: 'mt-round-guidance', text: 'Open any observed trick to inspect card order and its confirmed result. Private hands and agent reasoning are not public. Card inversion and per-card Pentacle values may be unavailable in the live log.' }),
    ]);
    if (this.nextRound) body.appendChild(h('p', { class: 'mt-public-next-note', role: 'status', text: `A newer round is available in this zone.${this.nextRound.isSeated ? ' You have a seat there.' : ''} This view remains on round ${t.roundIndex ?? '—'} until you choose Follow next round.` }));
    if (!numbers.length) body.appendChild(h('p', { text: 'Waiting for the first public card or confirmed trick.' }));
    for (const number of numbers) {
      const trick = tricks.get(number);
      const cards = (trick?.plays || plays.filter(play => Number(play.trickNumber) === number)).slice().sort((a, b) => {
        const left = String(a.playId), right = String(b.playId);
        return /^\d+$/.test(left) && /^\d+$/.test(right) ? BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0 : 0;
      });
      const winner = trick?.winnerSeat;
      const winningPlay = cards.find(play => String(play.seatId) === String(winner));
      const cardName = play => `${play.isMajor ? ARCANA_NAMES[Number(play.rank)] || 'Major Arcana' : `${rankName(play.rank)} of ${suitCap(play.suit)}`}${play.inverted === true ? ' (inverted)' : ''}`;
      const detail = h('details', { class: 'mt-public-trick', 'data-settlement-key': `public-trick-${number}`, open: this._openLiveTricks.has(number) }, [
        h('summary', { 'data-live-focus': `trick-${number}`, text: trick
          ? `Trick ${number} · ${name(winner)} won · ${Number(trick.counters) || 0} Pentacles`
          : `Trick ${number} · ${cards.length} public ${cards.length === 1 ? 'card' : 'cards'} · awaiting confirmed winner` }),
      ]);
      detail.addEventListener('toggle', () => {
        if (detail.open) this._openLiveTricks.add(number); else this._openLiveTricks.delete(number);
      });
      const first = cards[0];
      detail.appendChild(h('p', { class: 'mt-round-guidance', text: `First observed play: ${first ? `${name(first.seatId)} · ${cardName(first)}` : 'No cards received yet'} · Trump: ${suitCap(t.trumpSuit)}.` }));
      detail.appendChild(h('ol', { 'aria-label': `Public cards in trick ${number}, in play order` }, cards.map(play => h('li', {
        class: trick && String(play.seatId) === String(winner) ? 'is-winning-card' : '',
        text: `${name(play.seatId)}: ${cardName(play)}${trick && String(play.seatId) === String(winner) ? ' · confirmed winning card' : ''}${Number.isFinite(play.counterValue ?? play.counter_value) ? ` · ${play.counterValue ?? play.counter_value} Pentacles` : ''}`,
      }))));
      if (cards.length < Number(t.seatCount || seats.length)) detail.appendChild(h('p', { class: 'mt-round-guidance', text: `${cards.length} of ${t.seatCount || seats.length} seat plays currently observed. The public card log may still be syncing.` }));
      if (trick) {
        detail.appendChild(h('p', { class: 'mt-round-guidance', text: `Confirmed winner: ${name(winner)}${winningPlay ? ` with ${cardName(winningPlay)}` : ''}. Recorded pot: ${Number(trick.counters) || 0} Pentacles.` }));
        if (trick.excuseSeat != null) detail.appendChild(h('p', { class: 'mt-round-guidance', text: `${name(trick.excuseSeat)} retained the Fool / Excuse.${Number.isFinite(trick.excuseCounters ?? trick.excuse_counters) ? ` ${trick.excuseCounters ?? trick.excuse_counters} Pentacles were retained separately.` : ' Its retained Pentacles are separate from the recorded pot.'}` }));
        if (number === 12) detail.appendChild(h('p', { class: 'mt-round-guidance', text: 'The final-trick bonus of 10 is included in the recorded pot.' }));
      }
      body.appendChild(detail);
    }
    return body;
  }

  _renderPublicRoundLog() {
    const host = this.dom.liveLog;
    if (!host) return;
    const focused = host.contains(document.activeElement) ? document.activeElement?.getAttribute('data-live-focus') : null;
    clear(host); host.hidden = !this.table || !!this.table.isPractice;
    if (host.hidden) return;
    host.appendChild(this._publicTrickLog());
    if (focused) host.querySelector(`[data-live-focus="${focused}"]`)?.focus();
  }

  _renderArena() {
    const host = this.dom.arena;
    const t = this.table || {};
    const tableKey = renderKey([!!t.isPractice, String(t.tableId ?? ''), t.practiceId, t.roundIndex]);
    if (this._arenaTableKey !== tableKey) {
      this._seenPlays.clear();
      if (this._arenaTableKey != null) {
        clearTimeout(this._sweepTimer); this._sweepTimer = null; this._sweep = null;
      }
      this._arenaTableKey = tableKey;
      this._arenaRenderKey = null;
    }
    const seatList = Array.isArray(this.seats) ? this.seats : [];
    const pot = this._sweep ? this._sweep.plays : this._pot();
    // Only public inputs rendered by this arena belong here. In particular,
    // resource/session/feed changes must not remove an entering card's DOM node.
    const leaderEngine = globalThis.ArcanaTrickEngine;
    const observedTrick=Number(pot[0]?.trickNumber ?? t.currentTrick);
    const confirmed=(t.tricks || []).find(trick => Number(trick.trickNumber)===observedTrick && trick.winnerSeat!=null);
    const key = renderKey([tableKey, t.zoneId, t.trumpSuit, t.state, t.currentTrick, t.turnSeat,
      !!t.reviewPending, !!t.practiceReadOnly, this.myIdentity,
      Object.entries(t.ladder ?? {}).sort(),
      seatList.map(seat => [String(seat.seatId), seat.faction, seat.handle, seat.key, seat.isHuman, seat.isAgent,
        seat.occupant, seat.archetype, seat.tactic, seat.hasDeal, seat.handRemaining,
        seat.score, seat.counters, seat.meldsValue, Object.entries(seat.playerAvatar ?? {}).sort(),
        historicalSeatIdentity(seat)]),
      pot.map(play => [String(play.playId), String(play.seatId), play.trickNumber, String(play.cardId ?? play.card_id),
        play.suit, play.rank, play.isMajor, !!play.inverted]),
      this._sweep ? [String(this._sweep.winnerSeat), this._sweep.counters] : null,
      confirmed ? [confirmed.trickNumber,String(confirmed.winnerSeat),confirmed.counters] : null,
    ]);
    if (this._arenaRenderHost === host && this._arenaRenderKey === key
      && this._arenaLeaderEngine === leaderEngine && host.firstChild) return;
    clear(host);

    const arenaRing = h("div", { class: "mt-ring" });

    // Gyroscopic Astrolabe Background SVG
    const astrolabe = h("svg", {
      class: "mt-astrolabe-bg",
      viewBox: "0 0 1000 1000",
      preserveAspectRatio: "xMidYMid slice",
    }, [
      h("circle", { cx: "500", cy: "500", r: "480", fill: "none", stroke: "rgba(246, 207, 131, 0.12)", "stroke-width": "1" }),
      h("circle", { cx: "500", cy: "500", r: "420", fill: "none", stroke: "rgba(246, 207, 131, 0.08)", "stroke-width": "1", "stroke-dasharray": "6 4" }),
      h("circle", { cx: "500", cy: "500", r: "340", fill: "none", stroke: "rgba(246, 207, 131, 0.1)", "stroke-width": "1" }),
      h("circle", { cx: "500", cy: "500", r: "260", fill: "none", stroke: "rgba(246, 207, 131, 0.08)", "stroke-width": "1", "stroke-dasharray": "4 4" }),
      h("line", { x1: "500", y1: "20", x2: "500", y2: "980", stroke: "rgba(246, 207, 131, 0.08)", "stroke-width": "1" }),
      h("line", { x1: "20", y1: "500", x2: "980", y2: "500", stroke: "rgba(246, 207, 131, 0.08)", "stroke-width": "1" }),
      h("line", { x1: "160", y1: "160", x2: "840", y2: "840", stroke: "rgba(246, 207, 131, 0.05)", "stroke-width": "1" }),
      h("line", { x1: "160", y1: "840", x2: "840", y2: "160", stroke: "rgba(246, 207, 131, 0.05)", "stroke-width": "1" }),
    ]);
    arenaRing.appendChild(astrolabe);

    // Singularity Core with Rotating Celestial Rings
    const core = h("div", { class: "mt-core" });
    const rings = h("div", { class: "mt-core-celestial-rings" }, [
      h("svg", { class: "mt-core-outer-ring", viewBox: "0 0 100 100" }, [
        h("circle", { cx: "50", cy: "50", r: "47", fill: "none", stroke: "rgba(246, 207, 131, 0.45)", "stroke-width": "1", "stroke-dasharray": "6 4" }),
        h("circle", { cx: "50", cy: "50", r: "43", fill: "none", stroke: "rgba(246, 207, 131, 0.2)", "stroke-width": "0.6" }),
      ]),
      h("svg", { class: "mt-core-inner-ring", viewBox: "0 0 100 100" }, [
        h("circle", { cx: "50", cy: "50", r: "40", fill: "none", stroke: "rgba(246, 207, 131, 0.35)", "stroke-width": "0.8", "stroke-dasharray": "3 4" }),
      ]),
    ]);
    core.appendChild(rings);

    // Keep one context through card/score paints. The DOM moves synchronously,
    // so the existing render loop sees the same connected canvas next frame.
    const canvas = this._coreCanvas ??= h("canvas", { class: "mt-singularity-canvas" });
    core.appendChild(canvas);

    const trickNo = (this.table && this.table.currentTrick) || 1;
    const coreBadge = h("div", { class: "mt-core-badge" }, [
      h("div", { class: "mt-core-trick", text: `TRICK ${Math.min(12, trickNo)} / 12` }),
      h("div", { class: "mt-core-sub aw-dim", text: "Singularity Core" }),
    ]);
    core.appendChild(coreBadge);
    arenaRing.appendChild(core);
    if (!seatList.length) arenaRing.appendChild(h('p', { class:'mt-arena-waiting', role:'status',
      text:'Waiting for participants. No seat data has been received for this table yet.',
    }));

    const N = seatList.length;
    const turnSeat = this.table ? this.table.turnSeat : null;
    const seatAt = {};

    // Radial SVG Lines connecting seats to core
    const radialLinesSvg = h("svg", {
      class: "mt-radial-lines",
      viewBox: "0 0 100 100",
      preserveAspectRatio: "none",
    });
    seatList.forEach((s, idx) => {
      const { x, y } = seatPoint(idx, N);
      radialLinesSvg.appendChild(h("line", {
        x1: x.toFixed(1),
        y1: y.toFixed(1),
        x2: "50",
        y2: "50",
        stroke: "rgba(246, 207, 131, 0.15)",
        "stroke-width": "0.4",
        "stroke-dasharray": "1 1.5",
      }));
    });
    arenaRing.appendChild(radialLinesSvg);

    seatList.forEach((s, idx) => {
      const { x, y } = seatPoint(idx, N);
      seatAt[s.seatId] = { x, y };

      const fIdx = s.faction != null ? s.faction : idx;
      const col = PLANET_COLORS[fIdx] || "var(--primary)";
      const glyph = PLANET_GLYPHS[fIdx] || "✦";
      const fName = PLANET_NAMES[fIdx] || "Faction";
      const isMe = this.myIdentity && s.occupant === this.myIdentity;
      const isTurn = turnSeat != null && s.seatId === turnSeat;
      const archName = s.archetype || (s.isHuman ? "Human Ally" : "Historical agent");
      const archTactic = s.tactic || (s.isHuman ? "Live Seeker player" : "Astrological combat archetype");
      const left = s.hasDeal === false ? null : s.handRemaining;
      const identity = historicalSeatIdentity(s);
      const avatarFallback = h('span', { class: 'mt-seat-glyph', style: { color: col }, text: glyph, 'aria-hidden': 'true' });
      const portrait = identity ? h('img', { class: 'mt-seat-portrait', src: identity.portrait,
        alt: `Portrait of ${identity.name}`, width: 36, height: 36,
        onError: event => event.currentTarget.replaceWith(avatarFallback) }) : avatarFallback;

      const avatarWrap = h("div", { class: "mt-seat-avatar-wrap" }, [
        h("svg", { class: "mt-seat-dial", viewBox: "0 0 36 36" }, [
          h("circle", { cx: "18", cy: "18", r: "15.5", class: "mt-seat-dial-bg" }),
          h("circle", {
            cx: "18", cy: "18", r: "15.5", class: "mt-seat-dial-prog",
            style: { stroke: col, strokeDashoffset: `${Math.max(0, 100 - (s.score || 0) * 1.5)}` },
          }),
        ]),
        portrait,
      ]);

      const station = h("div", {
        class: "mt-seat-station"
          + (isMe ? " is-me" : "")
          + (s.isHuman ? " is-human" : " is-agent")
          + (isTurn ? " is-turn" : ""),
        style: { left: `clamp(74px, ${x.toFixed(1)}%, calc(100% - 74px))`, top: `${y.toFixed(1)}%`, "--seat-color": col },
        title: `${s.handle} (${fName}) — ${archTactic}`,
      }, [
        h("div", { class: "mt-seat-head" }, [
          avatarWrap,
          h("div", { class: "mt-seat-meta" }, [
            h("div", { class: "mt-seat-name", text: identity?.name || s.handle || fName }),
            h('div', { class: 'mt-seat-faction', text: `${fName} faction` }),
            h("div", { class: "mt-seat-tag aw-dim", text: isMe ? "You (Ally)" : s.isHuman ? "Human Ally" : `AI · ${archName}` }),
          ]),
        ]),
        h("div", { class: "mt-seat-scores" }, [
          h("span", { class: "mt-score-pts", text: `${s.score} Pentacles`, title: 'Pentacle score: captured Pentacles + meld Pentacles' }),
          h("span", { class: "mt-score-counters", text: `${s.counters} captured`, title: 'Captured Pentacles, including the final-trick bonus' }),
          s.meldsValue > 0 ? h("span", { class: "mt-score-melds aw-dim", text: `+${s.meldsValue}` }) : null,
          Number.isFinite(left) ? h("span", { class: "mt-score-cards aw-dim", text: `🂠 ${left}` }) : null,
        ]),
        isTurn ? h("div", { class: "mt-turn-flag", text: isMe ? "YOUR TURN" : "THINKING…" }) : null,
      ]);

      arenaRing.appendChild(station);
    });

    // The pot: every card in the open trick, laid on the ring between its seat
    // and the core. A card that has not been seen before flies in from its own
    // seat; when the trick resolves the whole pot sweeps to the winner.
    const potHost = h("div", { class: "mt-pot" + (this._sweep ? " is-sweeping" : "") });
    pot.forEach((play, i) => {
      const from = seatAt[play.seatId] || { x: 50, y: 50 };
      const seatIdx = seatList.findIndex((s) => s.seatId === play.seatId);
      const rest = seatPoint(seatIdx < 0 ? i : seatIdx, Math.max(N, 1));
      // Rest position: a third of the way from the seat toward the core.
      const rx = 50 + (rest.x - 50) * 0.42;
      const ry = 50 + (rest.y - 50) * 0.42;
      const fresh = !this._seenPlays.has(play.playId);
      const style = {
        left: `${rx.toFixed(1)}%`,
        top: `${ry.toFixed(1)}%`,
        "--from-x": `${(from.x - rx).toFixed(1)}%`,
        "--from-y": `${(from.y - ry).toFixed(1)}%`,
      };
      if (this._sweep) {
        const to = seatAt[this._sweep.winnerSeat] || { x: 50, y: 50 };
        style["--to-x"] = `${(to.x - rx).toFixed(1)}%`;
        style["--to-y"] = `${(to.y - ry).toFixed(1)}%`;
      }
      const actor = seatList.find(seat => String(seat.seatId) === String(play.seatId))?.handle || `Seat ${play.seatId}`;
      const playedCard = this._renderPlayedCard(play);
      const card = h("div", {
        class: "mt-pot-card"
          + (fresh && !this._sweep ? " is-thrown" : "")
          + (this._sweep && this._sweep.winnerSeat === play.seatId ? " is-taker" : ""),
        style,
        role:'group',
        'aria-label':`${actor}: ${playedCard.getAttribute('aria-label')}`,
      }, [playedCard,h('span',{class:'mt-pot-actor',text:actor})]);
      potHost.appendChild(card);
      this._seenPlays.add(play.playId);
    });
    if (this._sweep) {
      const to = seatAt[this._sweep.winnerSeat] || { x: 50, y: 50 };
      potHost.appendChild(h("div", {
        class: "mt-sweep-tally",
        style: { left: `${to.x.toFixed(1)}%`, top: `${to.y.toFixed(1)}%` },
        text: `+${this._sweep.counters} Pentacles`,
      }));
    }
    arenaRing.appendChild(potHost);
    if (pot.length && !this._sweep) {
      const guidance = buildPlayGuidance({ table:{ ...t, seats:seatList, trickPlays:pot }, hand:[], engine:leaderEngine });
      const leader = guidance.currentLeader;
      const winner=confirmed ? seatList.find(seat => String(seat.seatId)===String(confirmed.winnerSeat)) : null;
      const text = confirmed ? `${winner?.handle || `Seat ${confirmed.winnerSeat}`} won trick ${confirmed.trickNumber} · ${confirmed.counters} captured Pentacles`
        : leader ? `Leading: ${leader.handle} · ${leader.name}${leader.inverted ? ' (inverted)' : ''}`
        : guidance.leaderStatus === 'excuse-only' ? 'No winning card yet · the Fool cannot win'
        : 'Current leader unavailable';
      host.appendChild(h('p', { class:'mt-current-leader', text,
        title:confirmed ? 'Confirmed trick result' : 'Leading so far; winner confirmed after all seats play.',
      }));
    }

    host.appendChild(arenaRing);
    this._arenaRenderHost = host; this._arenaRenderKey = key; this._arenaLeaderEngine = leaderEngine;

    // Mount Singularity Canvas Shader
    if (!this._glCleanup && this._shaderTimer == null) {
      this._shaderTimer = setTimeout(() => { this._shaderTimer = null; this._initShader(canvas); }, 30);
    }
  }

  _renderPlayedCard(play) {
    const isMaj = play.isMajor;
    const rank = isMaj ? (ARCANA_NUMERALS[play.rank] || "?") : rankName(play.rank);
    const suit = play.suit || "wands";
    const cap = suitCap(suit);
    const glyph = SUIT_GLYPHS[cap] || "✦";
    const glyphName = SUIT_GLYPH_NAMES[cap] || cap;
    const col = SUIT_COLORS[cap] || "var(--primary)";
    const trump = (this.table && this.table.trumpSuit) || "";
    const isTrump = !isMaj && suit.toLowerCase() === trump.toLowerCase();
    const titleText = isMaj ? (ARCANA_NAMES[play.rank] || "Major Arcana") : `${rankName(play.rank)} of ${cap}`;

    const normalized = normalizeTarotCard({
      card_id: play.cardId || play.card_id,
      is_major: play.isMajor,
      inverted: play.inverted,
      rank: play.rank,
      suit: play.suit,
    });
    const artSrc = normalized.artAsset || normalized.artSrc;
    const artImg = artSrc ? h("img", {
      class: "mt-card-illustration",
      src: artSrc,
      alt: titleText,
      loading: "lazy",
    }) : null;
    const fallbackGlyph = h("span", {
      class: "mt-card-glyph",
      style: { color: col, display: artSrc ? "none" : "flex" },
      text: isMaj ? (PLANET_GLYPHS[play.rank % 10] || "✦") : glyph,
    });
    if (artImg) {
      artImg.onerror = () => {
        artImg.style.display = "none";
        fallbackGlyph.style.display = "flex";
      };
    }

    const node=h("div", {
      class: `mt-played-card aw-card--${suit}`
        + (isMaj ? " aw-card--major" : "")
        + (isTrump ? " is-trump" : "")
        + (play.inverted ? " is-inverted" : ""),
      title: `${titleText}${play.inverted ? " · inverted" : ""}`,
      role: "button",tabindex:'0',
      'aria-description':'Click or hold to inspect this public card. I or F2 also opens its information pages.',
      "aria-label": `${titleText}${play.inverted ? " · inverted" : ""}`,
    }, [
      h("span", { class: "mt-card-pip top-left", "aria-hidden": "true", text: rank }),
      h("span", { class: "mt-card-pip top-right", "aria-hidden": "true", text: isMaj ? (PLANET_GLYPHS[play.rank % 10] || "✦") : glyph }),
      h("div", { class: "mt-card-art", "aria-hidden": "true" }, [
        artImg,
        fallbackGlyph,
      ]),
      h("div", { class: "mt-card-name", text: titleText }),
      h("span", { class: "mt-card-pip bottom-right", "aria-hidden": "true", text: rank }),
      h("span", { class: "ac-sr-only", text: isMaj ? titleText : `${titleText} (${glyphName})` }),
    ]);
    this._inspectionCards.set(node,{...play,is_major:play.isMajor,card_id:play.cardId??play.card_id});
    return node;
  }

  _inspectCard(node) {
    const raw=this._inspectionCards.get(node);if(!raw||this._destroyed)return;
    this._cardInspector?.destroy();
    const guidance=node.classList.contains('mt-hand-card')?this._handGuidance?.byCardId[String(raw.card_id)]:null;
    const open=this.opts.openCardInspector||openCardInspector;
    this._cardInspector=open({...raw,...(guidance?{legal:guidance.legal,legalityExplanation:guidance.explanation}:{})},{
      trigger:node,table:this.table,
      onClose:()=>{this._cardInspector=null;if(!node.isConnected&&!this._destroyed){
        const current=[...this.el.querySelectorAll('.mt-hand-card')].find(card=>card.getAttribute('data-card-id')===String(raw.card_id));
        (current||this.dom.playerArea.querySelector('[data-player-control="status"]'))?.focus({preventScroll:true});
      }},
    });
  }

  _renderLadder() {
    const host = this.dom.ladder;
    clear(host);
    const ladder = (this.table && this.table.ladder) || {};
    host.appendChild(h("div", { class: "mt-ladder-head" }, [
      h("span", { class: "mt-ladder-title", text: this.table?.isPractice ? `⚡ Arcana Ladder · ${this.table.practiceSky || "Practice sky"}` : "⚡ Arcana Potency Ladder (Frozen for Round)" }),
      h("span", { class: "aw-dim", text: "22 Majors ordered by celestial strength" }),
    ]));

    const grid = h("div", { class: "mt-ladder-grid" });
    const keys = Object.keys(ladder).map(Number).sort((a, b) => (ladder[b] || 0) - (ladder[a] || 0));
    if (!keys.length) {
      grid.appendChild(h("div", { class: "aw-dim mt-ladder-empty", text: "Ladder computing for active sky…" }));
    } else {
      for (const k of keys) {
        const potency = ladder[k];
        grid.appendChild(h("div", { class: "mt-ladder-row" }, [
          h("span", {
            class: "mt-ladder-numeral",
            text: ARCANA_NUMERALS[k] || String(k),
            title: ARCANA_NAMES[k] || `Arcana ${k}`,
          }),
          h("span", { class: "mt-ladder-val", text: `⚡ ${potency}` }),
        ]));
      }
    }
    host.appendChild(grid);
  }

  _renderJoinActions(zoneId) {
    const hasQueueHook = typeof this.hooks.onToggleQueue === "function";
    const hasPlayHook = typeof this.hooks.onPlayNow === "function";
    if (!hasQueueHook && !hasPlayHook) return null;

    const fName = this.myFaction != null ? (PLANET_NAMES[this.myFaction] || "Your Faction") : "Faction";
    const queueLabel = this.isQueued
      ? `✓ Queued for ${fName} Seat · Leave Queue`
      : !this.canAccess && this.myFaction != null
        ? `🔒 Queue Locked · ${this.accessReason || "Adjacent zone required"}`
        : `⚔ Queue for Next Live Deal${this.queueCount > 0 ? ` (${this.queueCount} queued)` : ""}`;

    const playBtn = hasPlayHook ? h("button", {
      class: "mt-btn mt-btn-play-now",
      title: "Jump straight into an interactive 12-trick Pentacles round at this zone right now",
      onClick: () => this.hooks.onPlayNow(zoneId, this.table),
    }, [h("span", { text: "Play a practice round" })]) : null;

    const queueBtn = hasQueueHook ? h("button", {
      class: "mt-btn mt-btn-queue-deal"
        + (this.isQueued ? " is-queued" : "")
        + (!this.canAccess && !this.isQueued && this.myFaction != null ? " is-locked" : ""),
      disabled: !this.canAccess && !this.isQueued && this.myFaction != null,
      title: !this.canAccess && !this.isQueued && this.myFaction != null
        ? (this.accessReason || "Zone locked for your faction")
        : "Take your faction's seat when the next live round opens in this zone",
      onClick: () => this.hooks.onToggleQueue(zoneId, this.isQueued),
    }, [h("span", { text: queueLabel })]) : null;

    return h("div", { class: "mt-spectator-actions" }, [playBtn, queueBtn]);
  }

  _renderPlayerArea() {
    const host = this.dom.playerArea;
    const seat = this._mySeat();
    const cards = this._myCards();
    const last=this.table?.tricks?.at(-1);
    const key=renderKey([String(this.table?.tableId),this.table?.roundIndex,this.table?.practiceId,this.table?.trumpSuit,this.table?.state,this.table?.currentTrick,
      this.table?.turnSeat,!!this.table?.isPractice,!!this.table?.practiceReadOnly,!!this.table?.practiceSuspended,!!this.table?.reviewPending,
      this.liveReady,this.isFastForwarding,this._continuePending,this._playError,!!this._pendingPlay,
      this.myIdentity,this.myFaction,seat?.seatId,seat?.hasDeal,seat?.meldsValue,
      this.isQueued,this.queueCount,this.canAccess,this.accessReason,
      this._practiceAgentTurn()?.handle,last?.trickNumber,last?.winnerSeat,last?.counters,
      this._pot().map(play => [String(play.cardId),String(play.seatId),play.suit,play.rank,play.isMajor,play.inverted]),
      Object.entries(this.table?.ladder ?? {}),
      cards.map(card => [String(card.card_id),card.suit,card.rank,!!card.is_major,!!card.inverted]),
      !!this.hooks.onContinuePractice,!!this.hooks.onPlayNow,!!this.hooks.onToggleQueue]);
    if (key===this._handRenderKey && host.children.length) return;
    this._handRenderKey=key;
    const oldStrip=host.querySelector('.mt-hand-strip');
    const handScroll=oldStrip?.scrollLeft || 0;
    const focused=host.contains(document.activeElement) ? document.activeElement : null;
    const focusedCard=focused?.getAttribute('data-card-id');
    const focusedControl=focused?.getAttribute('data-player-control');
    clear(host);

    const resolved = this.table && this.table.state === "Resolved";
    const zoneId = this.table ? Number(this.table.zoneId || 0) : 0;

    this.el?.classList.toggle('has-player-seat',!!seat);
    this.el?.classList.toggle('is-reviewing',!!this.table?.practiceReadOnly || !!this.table?.reviewPending);
    this.el?.classList.toggle('has-player-hand',!!seat && this._myCards().length > 0 && !this.table?.practiceReadOnly);
    if (!seat) {
      host.appendChild(h("div", { class: "mt-spectator-bar aw-dim" }, [
        h("span", {
          class: "mt-spectator-copy",
          text: resolved
            ? "✦ Table resolved · Control has moved. Queue for the next live deal or jump into an interactive round now."
            : "✦ Spectating War Table · Factions maneuver autonomously across the 12-trick melee.",
        }),
        this._renderJoinActions(zoneId),
      ]));
      return;
    }

    const disconnected = !this.table?.isPractice && !this.liveReady;
    const isMyTurn = this.table && this.table.turnSeat === seat.seatId && !resolved && !disconnected
      && !this.table.practiceReadOnly && !this.table.practiceSuspended && !this.table.reviewPending && !this.isFastForwarding;
    const legal = isMyTurn ? this._legalIds() : null;
    const handGuidance = buildPlayGuidance({table:this.table,hand:cards,engine:globalThis.ArcanaTrickEngine});
    this._handGuidance = handGuidance;

    // Say plainly whose move it is. A hand you cannot play looks identical to a
    // hand you can until something tells you which one you are looking at.
    const label = this.table?.practiceReadOnly ? 'Read-only demo round review'
      : this.table?.practiceSuspended ? 'Demo paused · close this round to refresh the entry changed in another tab.'
      : this.table?.isPractice && resolved ? 'Round complete — review the 12 recorded tricks and open round results.'
      : this.table?.reviewPending ? `Trick ${this.table.currentTrick} complete · review or continue.`
      : this.isFastForwarding ? 'Autoplay is choosing your legal cards.'
      : disconnected ? 'Reconnecting — waiting for your private hand.'
      : this._pendingPlay ? 'Submitting card — waiting for confirmation…'
      : resolved
      ? "Melee resolved — your final hand"
      : isMyTurn
        ? `Your turn — trick ${Math.min(12, (this.table && this.table.currentTrick) || 1)} of 12`
        : this._practiceAgentTurn() ? `Waiting for ${this._practiceAgentTurn().handle || 'the historical agent'} · trick ${this.table.currentTrick}/12`
        : "Waiting on the table…";
    const meta=h('div',{class:'mt-player-meta'});
    const status=h('div',{class:'aw-section-label'+(isMyTurn ? ' is-live' : ''),text:label,
      role:'status',tabindex:'-1','data-player-control':'status'});
    meta.appendChild(status);
    const actions=h('div',{class:'mt-player-actions'});
    const latest=this.table?.tricks?.at(-1);
    if (this.table?.isPractice && latest) actions.appendChild(h('button',{class:'mt-action-btn-secondary',
      'data-player-control':'review',text:`Review trick ${latest.trickNumber}`,
      onClick:() => {
        this.showPracticeReview=true; this._reviewTrickNumber=latest.trickNumber; this._renderPractice();
        const review=this.dom.practice.querySelector('.mt-practice-review');
        review?.focus({preventScroll:true}); review?.scrollIntoView?.({block:'start',behavior:'instant'});
      }}));
    if (this.table?.isPractice && this.table.reviewPending && !this.table.practiceReadOnly && !this.table.practiceSuspended && !resolved)
      actions.appendChild(h('button',{class:'mt-action-btn','data-player-control':'continue',
        text:`Next trick ${Math.min(12,this.table.currentTrick+1)} →`,disabled:this._continuePending || this.isFastForwarding,
        onClick:() => this._continuePractice()}));
    if (resolved && !this.table?.practiceSuspended) actions.appendChild(h('button',{class:'mt-action-btn','data-player-control':'results',text:'Round results',
      onClick:() => {this.showSettlement=true;this._settlementDismissed=false;this.paint();}}));
    if (actions.children.length) meta.appendChild(actions);
    host.appendChild(meta);
    const guidance=h('div',{class:'mt-player-guidance'});
    this.dom.handHint=null;
    this._handInteraction={isMyTurn:isMyTurn && !this._pendingPlay,label};
    if (this._playError) guidance.appendChild(h('p',{class:'mt-round-guidance',role:'alert',text:this._playError}));
    host.appendChild(guidance);
    if (disconnected) return;
    if (!this.table?.isPractice && !resolved) guidance.appendChild(h('p', { class: 'mt-round-guidance',
      text: 'Each human turn allows 45 seconds. After that, the server may play a legal card for you. Reconnecting does not reset the clock.' }));

    const lastTrick = this.table?.tricks?.at(-1);
    if (lastTrick && this.table?.reviewPending) {
      const winner = this.seats.find(s => s.seatId === lastTrick.winnerSeat);
      guidance.appendChild(h('p', { class: 'mt-round-guidance', text: `Trick ${lastTrick.trickNumber}: ${winner?.handle || 'Winner'} captured ${lastTrick.counters} Pentacles.` }));
    }
    if (!resolved && !this.table?.reviewPending && cards.length) {
      this.dom.handHint=h('p',{class:'mt-round-guidance mt-card-help',id:this._handGuidanceId,role:'status',
        text:isMyTurn ? handGuidance.summary : 'Swipe to inspect your hand. Your cards unlock on your turn.'});
      guidance.appendChild(this.dom.handHint);
    }

    if (this.table?.practiceReadOnly) {
      if (focusedControl) host.querySelector(`[data-player-control="${focusedControl}"]`)?.focus({preventScroll:true});
      return;
    }

    const fanContainer = h("div", { class: "mt-hand-fan-container" });
    host.appendChild(h('p',{class:'mt-hand-inspect-help',text:'Tap a legal card to play. Hold any card to enlarge it; I or F2 opens its information pages.'}));
    const handStrip = h("div", { class: "mt-hand-strip" + (isMyTurn ? " is-active" : ""), role:"group", tabindex:cards.length?'0':'-1',
      'aria-description':'Use Left and Right arrows to inspect cards, Home and End to reach either end. Enter or Space plays a legal card.',
      "aria-label":`Your ${cards.length}-card hand, swipe horizontally for more cards`,
      onKeydown:event => {
        if (event.target===handStrip && this._navigateHand(null,event.key)) {event.preventDefault();event.stopPropagation?.();}
      }});
    fanContainer.appendChild(handStrip);

    if (!cards.length) {
      handStrip.appendChild(h("div", {
        class: "aw-dim mt-hand-empty",
        text: this.table?.practiceSuspended ? 'Demo paused — close this round to refresh.' : resolved ? 'Round complete — no cards remain.' : seat.hasDeal ? "Hand spent — every card is on the table." : "Dealing…",
      }));
    } else {
      const numCards = cards.length;
      cards.forEach((c, idx) => {
        // `legal === null` means the engine could not be consulted, so nothing is
        // greyed out; the server refusal is still the backstop either way.
        const playable = isMyTurn && !this._pendingPlay && (legal === null || legal.has(c.card_id));
        const cardGuidance=handGuidance.byCardId[String(c.card_id)];
        const cap = suitCap(c.suit);
        const rank = c.is_major ? (ARCANA_NUMERALS[c.rank] || "?") : rankName(c.rank);
        const glyph = c.is_major ? "✦" : (SUIT_GLYPHS[cap] || "✦");
        const glyphName = SUIT_GLYPH_NAMES[cap] || cap;
        const cardTitle = c.is_major
          ? (ARCANA_NAMES[c.rank] || "Major Arcana")
          : `${rankName(c.rank)} of ${cap}`;

        // Gentle 3D fan curvature
        const mid = (numCards - 1) / 2;
        const rot = (idx - mid) * 2.5;
        const ty = Math.abs(idx - mid) * 2;
        const style = {
          "--card-rot": `${rot.toFixed(1)}deg`,
          "--card-ty": `${ty.toFixed(1)}px`,
        };

        const atk = c.attack != null ? c.attack : (c.is_major ? 20 + c.rank : (typeof c.rank === "number" ? c.rank * 2 : 15));
        const def = c.defense != null ? c.defense : (c.is_major ? 15 + c.rank : (typeof c.rank === "number" ? c.rank : 10));
        const engine = globalThis.ArcanaTrickEngine;
        const trickRank = c.is_major ? Number(c.rank) === 0 ? 'Excuse' : `Major ${this.table?.ladder?.[c.rank] ?? '—'}`
          : `${String(c.suit).toLowerCase() === String(this.table?.trumpSuit).toLowerCase() ? 'Trump' : 'Rank'} ${engine?.MINOR_TRICK_POWER?.[c.rank] ?? '—'}`;
        const counters = engine?.counterValue?.(c);

        const normalized = normalizeTarotCard({
          card_id: c.card_id,
          is_major: c.is_major,
          rank: c.rank,
          suit: c.suit,
          inverted: c.inverted,
          attack: atk,
          defense: def,
        });
        const handArtSrc = normalized.artAsset || normalized.artSrc;
        const handArtImg = handArtSrc ? h("img", {
          class: "mt-hand-illustration",
          src: handArtSrc,
          alt: cardTitle,
          loading: "lazy",
        }) : null;
        const handFallbackGlyph = h("span", {
          class: "mt-hand-glyph",
          style: { display: handArtSrc ? "none" : "flex" },
          text: c.is_major ? (PLANET_GLYPHS[c.rank % 10] || "✦") : glyph,
        });
        if (handArtImg) {
          handArtImg.onerror = () => {
            handArtImg.style.display = "none";
            handFallbackGlyph.style.display = "flex";
          };
        }

        const handNode=h("div", {
          class: `mt-hand-card aw-card--${c.suit || "wands"}`
            + (c.is_major ? " aw-card--major" : "")
            + (playable ? " is-playable" : " is-locked")
            + (c.inverted ? " is-inverted" : ""),
          style,
          role: "button",
          tabindex: playable ? "0" : "-1",
          "aria-disabled": playable ? "false" : "true",
          "data-card-id":String(c.card_id),
          "aria-label": `${cardTitle}${c.inverted ? " · inverted" : ""}${playable ? " (Playable)" : ""}`,
          'aria-description':`${isMyTurn ? cardGuidance?.explanation : label} Hold, I, or F2 to inspect without playing.`,
          title: playable
            ? (cardGuidance?.explanation || "Play into the current trick")
            : isMyTurn
              ? (cardGuidance?.explanation || "Follow suit, trump, or beat the winner")
              : "Not your turn",
          onFocus:() => this._showCardExplanation(c.card_id),
          onClick: () => {
            if (!playable) {this._showCardExplanation(c.card_id);return;}
            this._playCard(c.card_id);
          },
          onKeydown: (e) => {
            if (this._navigateHand(c.card_id,e.key)) {e.preventDefault();e.stopPropagation?.();return;}
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              if (playable) this._playCard(c.card_id);
              else this._showCardExplanation(c.card_id);
            }
          },
        }, [
          h("span", { class: "mt-card-pip top-left", "aria-hidden": "true", text: rank }),
          h("span", { class: "mt-card-pip top-right", "aria-hidden": "true", text: c.is_major ? (PLANET_GLYPHS[c.rank % 10] || "✦") : glyph }),
          h("div", { class: "mt-hand-art", "aria-hidden": "true" }, [
            handArtImg,
            handFallbackGlyph,
          ]),
          h("div", {
            class: "mt-hand-title",
            text: cardTitle,
          }),
          h("div", { class: "mt-hand-stats" }, [
            h("span", { text: trickRank, title: c.is_major ? 'Frozen Major potency; the Fool is the Excuse and cannot win.' : 'Minor trick rank; trump beats other minor suits.' }),
            h("span", { text: `${counters ?? '—'} Pentacles`, title: 'Pentacles captured with this card; inverted scoring cards carry half value.' }),
          ]),
          h("span", { class: "ac-sr-only", text: `${cardTitle} ${glyphName}` }),
        ]);
        this._inspectionCards.set(handNode,c);handStrip.appendChild(handNode);
      });
    }
    host.appendChild(fanContainer);
    handStrip.scrollLeft=handScroll;

    if (resolved && !this.table?.isPractice) {
      const nextActions = this._renderJoinActions(zoneId);
      if (nextActions) host.appendChild(nextActions);
    }
    if (focused) {
      const sameCard=focusedCard ? [...handStrip.querySelectorAll('.mt-hand-card')].find(card => card.getAttribute('data-card-id')===focusedCard) : null;
      const control=focusedControl ? host.querySelector(`[data-player-control="${focusedControl}"]`) : null;
      const target=sameCard || (focusedControl !== 'status' ? control : null)
        || (isMyTurn ? handStrip.querySelector('.is-playable') : null) || control || status;
      target?.focus({preventScroll:true});
      if (!sameCard && isMyTurn && target?.classList.contains('is-playable'))
        target.scrollIntoView?.({block:'nearest',inline:'nearest',behavior:'instant'});
      else handStrip.scrollLeft=handScroll;
    }

  }

  _navigateHand(cardId,key) {
    if (!['ArrowLeft','ArrowRight','Home','End'].includes(key)) return false;
    const cards=[...this.dom.playerArea.querySelectorAll('.mt-hand-card')];
    if (!cards.length) return false;
    const index=cards.findIndex(card => card.getAttribute('data-card-id')===String(cardId));
    const next=key==='Home' ? 0 : key==='End' ? cards.length-1
      : key==='ArrowLeft' ? index<0 ? cards.length-1 : Math.max(0,index-1)
      : index<0 ? 0 : Math.min(cards.length-1,index+1);
    cards[next].focus({preventScroll:true});
    cards[next].scrollIntoView?.({block:'nearest',inline:'nearest',behavior:'instant'});
    this._showCardExplanation(cards[next].getAttribute('data-card-id'));
    return true;
  }

  _showCardExplanation(cardId) {
    const hint=this.dom.handHint;
    if (!hint) return;
    const card=this._handGuidance?.byCardId[String(cardId)];
    const locked=this._handInteraction?.isMyTurn && card?.legal===false;
    hint.textContent=locked ? `${card.name}: ${card.explanation}`
      : this._handInteraction?.isMyTurn ? this._handGuidance.summary : this._handInteraction?.label || '';
    hint.classList.toggle('is-explanation',!!locked);
  }

  /**
   * The settled table's `melee_result` row: the real control, capture and ESMS
   * outcome. Read by exact table through `opts.fetchResult`; bounded retries
   * allow the result to arrive after the table's resolved notification. A practice table, a table still in play, or a view without a
   * fetcher has none.
   */
  _settledResult(t) {
    if (!t || t.isPractice || t.state !== "Resolved" || !this.fetchResult) return null;
    const id = Number(t.tableId);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (this._resultTableId !== id) { this._resetResultRead(); this._resultTableId = id; }
    if (this._result && this._result.tableId === id) return this._result;
    const entry = { tableId: id, status: "loading", row: null, attempt: ++this._resultAttempts };
    this._result = entry;
    Promise.resolve()
      .then(() => this.fetchResult(id))
      .then((row) => {
        entry.row = row || null;
        entry.status = row ? "ready" : "missing";
      })
      .catch(() => { entry.status = "error"; })
      .then(() => {
        if (this._destroyed || this._result !== entry) return;
        this._renderSettlement();
        if (['missing', 'error'].includes(entry.status) && entry.attempt <= RESULT_RETRY_DELAYS.length) {
          this._resultRetryTimer = setTimeout(() => {
            this._resultRetryTimer = null;
            if (this._destroyed || this._result !== entry || Number(this.table?.tableId) !== id) return;
            this._result = null; this._renderSettlement();
          }, RESULT_RETRY_DELAYS[entry.attempt - 1]);
        }
      });
    return entry;
  }

  _resetResultRead() {
    clearTimeout(this._resultRetryTimer); this._resultRetryTimer = null;
    this._result = null; this._resultAttempts = 0;
  }

  _renderSettlement() {
    const host = this.dom.settlement;
    if (!host) return;
    const wasHidden = host.hidden;
    const t = this.table || {};
    const tableKey = `${t.isPractice ? 'demo' : 'live'}:${t.practiceId ?? t.tableId}`;
    const sameTable = host.dataset.tableKey === tableKey;
    const openSections = new Map(sameTable ? [...host.querySelectorAll('[data-settlement-key]')]
      .map(section => [section.getAttribute('data-settlement-key'), section.open]) : []);
    const active = sameTable && host.contains(document.activeElement) ? document.activeElement : null;
    const focusAttribute = active?.getAttribute('data-settlement-focus') != null ? 'data-settlement-focus' : 'data-live-focus';
    const focusKey = active?.getAttribute(focusAttribute);
    const scrollTop = host.scrollTop;
    clear(host);
    host.dataset.tableKey = tableKey;

    const isResolved = t.state === "Resolved";
    const shouldShow = !t.practiceSuspended && (this.showSettlement || (isResolved && (!t.isPractice || !t.reviewPending || t.practiceReadOnly) && !this._settlementDismissed));
    for (const panel of [this.dom.header, this.dom.playScroll, this.dom.practice, this.dom.arena, this.dom.ladder, this.dom.playerArea, this.dom.liveLog]) if (panel) panel.inert = !!shouldShow;

    if (!shouldShow) {
      host.hidden = true;
      return;
    }
    if (host.hidden && this.el) this.el.scrollTop = 0;
    host.hidden = false;

    const result = this._settledResult(t);
    const row = result && result.status === "ready" ? result.row : null;
    const isVoid = !!(row && row.is_void);
    const outcomes = new Map();
    for (const o of (row && Array.isArray(row.seats) ? row.seats : [])) outcomes.set(Number(o.seat_id), o);

    // Seat rows: the live seats, with the server's final numbers laid over them.
    const lastTrick = (t.tricks && t.tricks.length) ? t.tricks[t.tricks.length - 1] : null;
    const lastTrickWinner = lastTrick ? (lastTrick.winnerSeat ?? lastTrick.winner_seat) : null;
    const baseSeats = this.seats && this.seats.length
      ? this.seats
      : [...outcomes.values()].map((o) => ({ seatId: Number(o.seat_id), handle: o.handle, faction: planetIdx(o.faction), occupant: o.occupant }));
    const seatRows = baseSeats.map((s) => {
      const o = outcomes.get(Number(s.seatId));
      return {
        seat: s,
        handle: (o && o.handle) || s.handle,
        faction: o ? planetIdx(o.faction) : s.faction,
        counters: o ? Number(o.counters) || 0 : s.counters || 0,
        melds: o ? Number(o.melds_value) || 0 : s.meldsValue || 0,
        score: o ? Number(o.score) || 0 : s.score || 0,
        tookLast: o ? !!o.took_final_trick : s.seatId === lastTrickWinner,
        controlDelta: o ? Number(o.control_delta) || 0 : null,
      };
    });

    // The winner is the seat the module settled; before the row arrives (and for
    // practice), the top score.
    const winnerSeatId = row && !isVoid ? Number(row.winner_seat_id) : null;
    seatRows.sort((a, b) => (Number(b.seat.seatId) === winnerSeatId) - (Number(a.seat.seatId) === winnerSeatId) || b.score - a.score);
    const top = seatRows[0] || null;
    const winnerFaction = row && !isVoid ? planetIdx(row.winner_faction) : top ? top.faction : null;
    const winFactionName = PLANET_NAMES[winnerFaction] || (top && top.handle) || "Dominant";
    const mySeat = this._mySeat();
    const tableNo = `Table #${t.tableId || 0}`;

    // 1. Header
    let title = `✦ Faction ${winFactionName} Triumphs in ${zoneName(t.zoneId)} ✦`;
    let sub;
    // A real table's winner is whoever the module settled; until its row is read,
    // name nobody (the table may have been voided).
    const named = !!row || t.isPractice || !isResolved;
    if (t.isPractice && !isResolved) {
      title = `✦ ${zoneName(t.zoneId)} · Practice in progress ✦`;
      sub = `${tableNo} · finish 12 tricks to see the result · Demo ESMS only`;
    } else if (t.isPractice) {
      sub = `Demo practice round · ${tableNo} · no live rewards${t.practiceReadOnly ? ' · read-only recording' : ''}`;
    } else if (!isResolved) {
      title = `✦ ${zoneName(t.zoneId)} · Table in play ✦`;
      sub = `${tableNo} · the settlement appears when the table resolves`;
    } else if (isVoid) {
      title = `✦ Void Table in ${zoneName(t.zoneId)} ✦`;
      sub = `${tableNo} · no trick scored: no control moved, no ESMS credited, nobody's win`;
    } else if (row) {
      const when = utcLabel(timestampMs(row.resolved_at));
      sub = `Game server record · ${tableNo}${when ? " · " + when : ""}`;
    } else {
      title = `✦ ${zoneName(t.zoneId)} · Table settled ✦`;
      sub = `${tableNo} · ${this._resultStatusText(result)}`;
    }
    const header = h("div", { class: "mt-settlement-header" }, [
      h("div", { class: "mt-triumph-title" }, [h("span", { text: title })]),
      h("div", { class: "mt-triumph-sub" }, [h("span", { text: sub })]),
    ]);

    // 2. Grid (Left: Score Table & Zone Control Shift, Right: Spoils)
    const grid = h("div", { class: "mt-settlement-grid" });

    // Left Panel
    const leftPanel = h("div", { class: "mt-settlement-panel" });
    leftPanel.appendChild(h("div", { class: "mt-panel-title", text: "Match Settlement Ledger" }));

    const tableEl = h("table", { class: "mt-score-table" }, [
      h("thead", {}, [
        h("tr", {}, [
          h("th", { text: "Seat" }),
          h("th", { text: "Captured Pentacles" }),
          h("th", { text: "Meld Pentacles" }),
          h("th", { text: "Last Trick" }),
          h("th", { text: "Pentacle Score" }),
          h("th", { text: "Control" }),
        ]),
      ]),
    ]);

    const tbody = h("tbody");
    seatRows.forEach((r, idx) => {
      const s = r.seat;
      const isWinner = idx === 0 && !isVoid && named;
      const isPlayer = mySeat && s.seatId === mySeat.seatId;
      const fName = PLANET_NAMES[r.faction] || "Faction";
      tbody.appendChild(h("tr", {
        class: (isWinner ? "is-winner " : "") + (isPlayer ? "is-player-row" : ""),
      }, [
        h("td", { text: `${isPlayer ? "★ You (" + (r.handle || fName) + ")" : (r.handle || fName)}` }),
        h("td", { text: `${r.counters}` }),
        h("td", { text: `+${r.melds}` }),
        // The last trick carries ten extra counters, already in Counters.
        h("td", { text: r.tookLast ? "+10" : "—", title: r.tookLast ? "Took the last trick: +10 Pentacles (already included in captured Pentacles)" : "" }),
        h("td", { style: { fontWeight: "700", color: isWinner ? "var(--primary)" : "inherit" }, text: `${r.score} Pentacles` }),
        h("td", { text: r.controlDelta == null ? "—" : signed(r.controlDelta) }),
      ]));
    });
    tableEl.appendChild(tbody);
    leftPanel.appendChild(h("div", { class: "mt-score-scroll", role: "region", tabindex: "0", "aria-label": "Round scores, scroll horizontally for all columns" }, [tableEl]));
    leftPanel.appendChild(h('p', { class: 'mt-round-guidance', text: 'Pentacle score = captured Pentacles + meld Pentacles. The final-trick bonus of 10 is already included in captured Pentacles. Scoring totals determine the winner; they do not directly add to the entry/prize wallet.' }));
    if (isResolved && !isVoid && top && seatRows.filter(seat => seat.score === top.score).length > 1)
      leftPanel.appendChild(h('p', { class: 'mt-round-guidance', text: 'Final scores are tied. The round tiebreak goes to the earliest dealt seat among the tied players.' }));
    leftPanel.appendChild(this._controlShiftBox(t, row, result, seatRows, winFactionName));
    grid.appendChild(leftPanel);

    // Right Panel: Spoils & game server record
    const rightPanel = h("div", { class: "mt-settlement-panel" });
    rightPanel.appendChild(h("div", { class: "mt-panel-title", text: t.isPractice ? "Demo ESMS · Training reward model" : "Spoils & Game Server Record" }));
    rightPanel.appendChild(this._spoilsDrawer(t, row, result));
    grid.appendChild(rightPanel);

    // 3. Actions
    const zoneId = Number(t.zoneId || 0);
    const playAgainBtn = (!t.isPractice || typeof this.hooks.onNewPractice !== 'function') && typeof this.hooks.onPlayNow === "function" ? h("button", {
      class: "mt-action-btn-primary",
      'data-settlement-focus': 'play-again',
      onClick: () => {
        this._settlementDismissed = true;
        this.showSettlement = false;
        this.hooks.onPlayNow(zoneId, t);
      },
    }, [h("span", { text: "Play another practice round" })]) : null;

    const queueNextBtn = !t.isolatedPractice && typeof this.hooks.onToggleQueue === "function" ? h("button", {
      'data-settlement-focus': 'queue',
      class: "mt-action-btn-secondary" + (this.isQueued ? " is-active" : ""),
      disabled: !this.canAccess && !this.isQueued && this.myFaction != null,
      onClick: () => this.hooks.onToggleQueue(zoneId, this.isQueued),
    }, [h("span", { text: this.isQueued ? "✓ Queued for Next Deal" : "⚔ Queue for Next Live Deal" })]) : null;

    const actions = h("div", { class: "mt-settlement-actions" }, [
      t.isPractice && this.hooks.onExploreDemo ? h('button',{class:'mt-action-btn-primary','data-settlement-focus':'explore',
        text:'Explore Pentacles →',onClick:()=>this.hooks.onExploreDemo(t)}) : null,
      this._followNextRoundButton(),
      playAgainBtn,
      queueNextBtn,
      h("button", {
        'data-settlement-focus': 'close',
        class: playAgainBtn ? "mt-action-btn-secondary" : "mt-action-btn-primary",
        onClick: () => {
          if (this.hooks.onClose) this.hooks.onClose();
        },
      }, [h("span", { text: "Close round" })]),
      h("button", {
        'data-settlement-focus': 'inspect',
        class: "mt-action-btn-secondary",
        onClick: () => {
          this._settlementDismissed = true;
          this.showSettlement = false;
          this.paint();
        },
      }, [h("span", { text: "Inspect Table / Arena" })]),
    ]);

    host.appendChild(header);
    host.appendChild(grid);
    if (t.isPractice) {
      host.appendChild(this._practiceRoundActions());
      host.appendChild(h('details', { class: 'mt-practice-settlement-review', 'data-settlement-key': 'demo-review' }, [h('summary', { 'data-settlement-focus': 'demo-review-summary', text: `Review this round · ${t.tricks?.length || 0} resolved tricks` }), this._practiceTrickReview(false)]));
      host.appendChild(h('details', { class: 'mt-practice-settlement-review', 'data-settlement-key': 'demo-history' }, [h('summary', { 'data-settlement-focus': 'demo-history-summary', text: `Local demo rounds (${t.demoSession?.rounds?.length || 0})` }), this._practiceHistory()]));
      if (this._practiceError) host.appendChild(h('p', { role: 'alert', text: this._practiceError }));
    } else {
      host.appendChild(h('details', { class: 'mt-public-settlement-log', 'data-settlement-key': 'public-log' }, [h('summary', { 'data-settlement-focus': 'public-log-summary', text: 'Review this selected round · public trick log' }), this._publicTrickLog()]));
      if (isResolved && result && ['missing', 'error'].includes(result.status)) host.appendChild(h('button', {
        class: 'mt-action-btn-secondary', text: 'Retry result', onClick: () => { this._resetResultRead(); this._renderSettlement(); },
        'data-settlement-focus': 'retry-result',
      }));
    }
    host.appendChild(actions);
    for (const section of host.querySelectorAll('[data-settlement-key]')) {
      const key = section.getAttribute('data-settlement-key');
      if (openSections.has(key)) section.open = openSections.get(key);
    }
    if (wasHidden) {
      host.setAttribute("tabindex", "-1");
      host.setAttribute("aria-label", isResolved ? "Round results" : "Round progress");
      host.focus?.({ preventScroll: true });
    } else if (active) {
      const target = focusKey == null ? host : [...host.querySelectorAll(`[${focusAttribute}]`)]
        .find(element => element.getAttribute(focusAttribute) === focusKey && !element.disabled);
      (target || host).focus?.({ preventScroll: true });
    }
    if (sameTable && !wasHidden) host.scrollTop = scrollTop;
  }

  /** Why there is no result row to show (yet). */
  _resultStatusText(result) {
    if (!this.fetchResult) return "settled result unavailable offline";
    if (!result || result.status === "loading") return "reading the settled result from the game server…";
    if (result.status === "error") return "couldn't read the settled result. Reopen Spoils to retry";
    return this._resultAttempts <= RESULT_RETRY_DELAYS.length ? 'waiting for the exact settled result; retrying shortly…' : "no settled result found yet. Retry result to check again (results are kept 7 days)";
  }

  /** Zone control: each seat's share of the push, and the zone before → after. */
  _controlShiftBox(t, row, result, seatRows, winFactionName) {
    const mono = { display: "flex", justifyContent: "space-between", fontSize: "12px", fontFamily: "JetBrains Mono, monospace" };
    const note = (text) => h("div", { style: { fontSize: "11px", color: "var(--on-surface-variant)", opacity: "0.8" }, text });
    const box = h("div", { class: "mt-control-shift-box" });

    if (t.isPractice) {
      const p = t.practiceOutcome;
      box.appendChild(h("div", { style: mono }, [
        h("span", { style: { color: "var(--primary)" }, text: p && p.recorded ? `Faction ${winFactionName} (+${p.controlShift} local control)` : `Faction ${winFactionName}` }),
        h("span", { style: { color: "var(--on-surface-variant)" }, text: "Practice" }),
      ]));
      box.appendChild(note(!p
        ? t.state === 'Resolved' ? "Demo results do not move live resources or territory." : "Practice table in play."
        : p.recorded
          ? "Offline practice: the shift applies to the local simulation only."
          : "Practice results don't move the live war."));
      return box;
    }
    if (!row) {
      box.appendChild(note(t.state === "Resolved" ? this._resultStatusText(result) : "Control moves when the table settles."));
      return box;
    }
    if (row.is_void) {
      box.appendChild(note("Void table: no control moved."));
      return box;
    }

    box.appendChild(h("div", { style: mono }, [
      h("span", { style: { color: "var(--primary)" }, text: `Faction ${winFactionName} (${signed(row.winner_control_delta)} control)` }),
      h("span", { style: { color: "var(--on-surface-variant)" }, text: "Zone Dominance Shift" }),
    ]));
    const moved = seatRows.filter((r) => r.controlDelta);
    const total = moved.reduce((sum, r) => sum + Math.abs(r.controlDelta), 0);
    box.appendChild(h("div", { class: "mt-control-bar-track" }, moved.map((r) => h("div", {
      class: "mt-control-bar-seg",
      title: `${r.handle || PLANET_NAMES[r.faction] || "Seat"} ${signed(r.controlDelta)}`,
      style: {
        width: `${((Math.abs(r.controlDelta) / total) * 100).toFixed(1)}%`,
        height: "100%",
        background: PLANET_COLORS[r.faction] || "#6a6c84",
        opacity: r.controlDelta > 0 ? "1" : "0.45",
      },
    }))));
    const before = `${ownerName(row.zone_owner_before)} ${Number(row.zone_control_before) || 0}`;
    const after = `${ownerName(row.zone_owner_after)} ${Number(row.zone_control_after) || 0}`;
    box.appendChild(note(`${zoneName(t.zoneId)}: ${before} → ${after}${row.captured ? ` · captured from ${ownerName(row.zone_owner_before)}` : ""}`));
    return box;
  }

  /** Allocated ESMS, confirmed game-pool credits, and where the record lives. */
  _rewardBreakdown(reward, demo = false) {
    const block = h('section', { class: 'mt-reward-breakdown', 'aria-label': demo ? 'Demo ESMS award' : 'Confirmed four-resource ESMS credit' });
    block.appendChild(h('h3', { text: demo ? `Winner’s Demo ESMS · ${reward.winnerHandle || 'Winner'}` : 'Credited ESMS · Game pools' }));
    block.appendChild(this._resourceGrid(reward.credited, demo ? 'Winner demo award by resource' : 'Actual credited resources'));
    block.appendChild(h('p', { class: 'mt-reward-total', text: `${esmsAmount(reward.creditedTotal)} ${demo ? 'Demo ESMS awarded to the winner' : 'ESMS actually credited'}` }));
    if (demo) {
      block.appendChild(h('p', { class: 'mt-round-guidance', text: reward.winnerIsHuman
        ? 'You won. This award was added to your demo wallet once.'
        : 'The historical agent won this demo award. Your demo wallet received 0.' }));
      const basis = reward.basis === 'user-chart' ? 'your selected chart’s E/S/M/S distribution'
        : reward.basis === 'historical-chart' ? 'the historical winner’s recorded natal chart distribution'
        : 'neutral 25% natal shares';
      block.appendChild(h('p', { class: 'mt-round-guidance', text: `Training reward model: ${basis}, neutral sky factors, and a favored-zone bonus. Live awards use the registered chart and server reward policy. Demo awards do not spend a live pool.` }));
      const entry = this._practiceEntrySummary();
      if (entry) block.appendChild(entry);
    } else if (reward.status === 'no-chart') {
      block.appendChild(h('p', { class: 'mt-round-guidance', text: 'The winner has no player chart to receive resources. The allocation was not credited to game pools.' }));
    } else if (reward.status === 'void') {
      block.appendChild(h('p', { class: 'mt-round-guidance', text: 'Void round: no resources were credited.' }));
    } else {
      block.appendChild(h('p', { class: 'mt-round-guidance', text: 'These four amounts are the confirmed credits to game pools. The nominal allocation may differ after resource allocation and rounding.' }));
    }
    block.appendChild(h('details', { class: 'mt-reward-allocation', 'data-settlement-key': 'reward-allocation' }, [
      h('summary', { 'data-settlement-focus': 'reward-allocation-summary', text: `Allocated ESMS · ${esmsAmount(reward.total)}` }),
      this._resourceGrid(reward.allocated, 'Nominal allocation by resource'),
    ]));
    return block;
  }

  _spoilsDrawer(t, row, result) {
    const drawer = h("div", { class: "mt-spoils-drawer" });
    const chip = (title, detail) => h("div", { class: "mt-spoils-chip" }, [
      h("div", { style: { display: "flex", alignItems: "center", justifyContent: "center", gap: "6px", marginBottom: detail ? "4px" : "0" } }, [
        h("span", { class: "mt-spoils-chip-beacon" }),
        h("span", { style: { fontFamily: "Space Grotesk", fontSize: "11px", fontWeight: "600", color: "var(--f-venus)" }, text: title }),
      ]),
      detail ? h("div", { style: { fontFamily: "JetBrains Mono", fontSize: "10px", color: "var(--on-surface-variant)", letterSpacing: "0.05em" }, text: detail }) : null,
    ]);

    if (t.isPractice) {
      if (t.practiceReward) drawer.appendChild(this._rewardBreakdown(t.practiceReward, true));
      else drawer.appendChild(chip("Demo ESMS · Training reward model", "Finish twelve tricks to see the winner’s four-resource demo award."));
      if (t.demoSession) {
        drawer.appendChild(h('h3', { text: 'Your Demo ESMS wallet' }));
        drawer.appendChild(this._resourceGrid(t.demoSession.balances, 'Your current demo wallet balances'));
      }
      drawer.appendChild(chip("Demo practice", "Local result · no live resource credit or server settlement"));
      return drawer;
    }
    if (!row) {
      drawer.appendChild(chip(t.state === "Resolved" ? "Settled result" : "Table in play", t.state === "Resolved" ? this._resultStatusText(result) : "Reward credits are confirmed when the table settles"));
      return drawer;
    }

    const esms = Number(row.winner_esms) || 0;
    const allocated = esms > 0 && !row.is_void;
    const reward = row.reward;
    if (reward) drawer.appendChild(this._rewardBreakdown(reward));
    drawer.appendChild(h("div", { class: "mt-spoils-card" }, [
      h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center" } }, [
        h("span", { style: { fontFamily: "JetBrains Mono", fontSize: "11px", color: "var(--primary)", fontWeight: "700" }, text: "ALLOCATED ESMS" }),
        h("span", { style: { color: "var(--primary)" }, text: row.flux_active ? "✦ flux" : "✦" }),
      ]),
      h("div", { style: { textAlign: "center", margin: "14px 0" } }, [
        h("div", { style: { fontFamily: "JetBrains Mono", fontSize: "22px", color: "var(--primary)", textShadow: "0 0 12px rgba(246, 207, 131, 0.6)" }, text: allocated ? (esms / ESMS_SCALE).toFixed(4) : "0" }),
        h("div", { style: { fontSize: "10px", color: "var(--on-surface-variant)", marginTop: "6px" }, text: reward ? `Nominal allocation for ${row.winner_handle || 'the winner'}; confirmed credits shown above.` : 'Allocated ESMS · per-resource credit unavailable on this server' }),
      ]),
      h("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "11px", fontFamily: "JetBrains Mono", borderTop: "1px solid rgba(246,207,131,0.2)", paddingTop: "8px" } }, [
        h("span", { text: row.is_void ? "Void" : row.captured ? "Zone captured" : "No capture" }),
        h("span", { text: `${Number(row.tricks_played) || 0} tricks` }),
      ]),
    ]));

    const turns = Number(row.agent_turns) || 0;
    const detail = [
      `melee_result · table #${row.table_id ?? t.tableId} · round ${row.round_index ?? t.roundIndex ?? "?"}`,
      turns ? `ASOL turns ${turns} (${Number(row.fallback_turns) || 0} fallback)` : null,
    ].filter(Boolean).join(" · ");
    drawer.appendChild(chip(row.refereed === false ? "Game server record (feeder report)" : "Refereed & recorded by game server", detail));
    return drawer;
  }

  _initShader(canvas) {
    if (!canvas || canvas !== this._coreCanvas || !this.dom.arena?.contains(canvas)) return;
    this._glCleanup = initSingularityShaderCanvas(canvas);
  }
}

export default MeleeTableInstance;
