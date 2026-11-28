/* ============================================================
   Faction War — embeddable view (Sky Board · Standings · Faction Detail · Ticker · War Tables)
   ============================================================
   Framework-agnostic, like AlchmChart. Renders the live faction war from the
   on-chain zone / player / agent_chart / melee_table / melee_seat / melee_queue tables.
   Pass a `spacetime` client and it subscribes itself; or drive it headlessly with
   `setData({zones,players,agents,tables,seats,queue})` (used by the test harness).
   All numbers come from war-model.js and zone-access.js.

     const war = FactionWar.create({ el, spacetime, hooks:{ onJoin, onJoinQueue, onLeaveQueue } })
     war.mount(); … war.destroy()
   ============================================================ */
import { h, clear } from "./dom.js";
import {
  buildZones, computeStandings, factionRoster, deriveEvents, standingsTrend,
  agentIdentitySet, agentByIdentity, buildTables, roundClock, canAccessZone,
  accessRefusalReason, PLANET_NAMES, zoneName,
} from "./war-model.js";
import { agentDeck, dealHandFromCards, MAJOR_NUMERALS, MAJOR_NAMES, ARCANA_NUMERALS, ARCANA_NAMES, SUIT_GLYPHS, SUIT_COLORS, SUIT_ART, rankName } from "./deck.js";
import { categoricalChartAnalytics } from "./sign-character.js";
import MeleeTable from "./melee-table.js";
import { playPracticeCard, continuePracticeRound, startPracticeRound, advancePracticeAgent } from "./practice-round.js";
import { registerDemoRound, completeDemoRound, retryDemoRound, getDemoSession } from "./demo-session.js";
import { calculatePracticeReward } from "./demo-rewards.js";
import { pickContenders, getFactionChampion, getAgentsByFaction, getAgentByHandle, getAgentByKey } from "./historical-agents.js";
import { normalizeTarotCard, SHIPPED_CARD_ART } from "./card-model.js";

const suitCap = (s) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : "Wands");

const PLANET_GLYPHS = ["☉", "☽", "☿", "♀", "♂", "♃", "♄", "♅", "♆", "♇"];
const PLANET_COLORS = ["#e8b84b", "#cbd0db", "#9aa7c4", "#d98fb0", "#cf4d4d", "#cf9a52", "#9a937c", "#5fb6c4", "#6470c8", "#8a6aa0"];
const SIGN_GLYPHS = ["♈", "♉", "♊", "♋", "♌", "♍", "♎", "♏", "♐", "♑", "♒", "♓"];
const SIGN_NAMES = ["Aries", "Taurus", "Gemini", "Cancer", "Leo", "Virgo", "Libra", "Scorpio", "Sagittarius", "Capricorn", "Aquarius", "Pisces"];
const planetIdxOf = (v) => (typeof v === "number" ? v : Math.max(0, PLANET_NAMES.findIndex((n) => n.toLowerCase() === String(v).toLowerCase())));

const PASSIVE = [
  "Radiance — vitality and command", "Tides — intuition and reach", "Quicksilver — cunning and signal",
  "Concord — harmony and allure", "Onslaught — +attack, breaks armour", "Expansion — fortune and momentum",
  "Endurance — +health, holds longest", "Upheaval — sudden reversals", "Dissolution — mist and illusion",
  "Transformation — depth and ruin",
];
const KIND_ORDER = { crown: 0, spire: 1, house: 2 };
const EVENT_CAP = 40;

function nowLabel() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export class FactionWarInstance {
  constructor(opts) {
    this.opts = opts || {};
    this.el = this.opts.el || null;
    this.spacetime = this.opts.spacetime || (typeof window !== "undefined" && window.Pentacles ? window.Pentacles.net || window.Pentacles.spacetime : null);
    const g = this.opts.glyphs || {};
    this.PG = g.planet || PLANET_GLYPHS;
    this.PN = g.planetName || PLANET_NAMES;
    this.PC = g.planetColor || PLANET_COLORS;
    this.hooks = this.opts.hooks || {};
    this.myFaction = this.opts.myFaction != null ? this.opts.myFaction : null; // viewer's faction idx
    this.myIdentity = this.opts.myIdentity ? String(this.opts.myIdentity) : null;
    this.myCards = Array.isArray(this.opts.myCards) ? this.opts.myCards : []; // viewer's Active hand (deployable)
    this._dragging = null;
    this.data = {
      zones: this.opts.zones || (this.opts.data && this.opts.data.zones) || [],
      players: this.opts.players || (this.opts.data && this.opts.data.players) || [],
      agents: this.opts.agents || (this.opts.data && this.opts.data.agents) || [],
      tables: this.opts.tables || (this.opts.data && this.opts.data.tables) || [],
      seats: this.opts.seats || (this.opts.data && this.opts.data.seats) || [],
      queue: this.opts.queue || (this.opts.data && this.opts.data.queue) || [],
      plays: this.opts.plays || (this.opts.data && this.opts.data.plays) || [],
    };
    this.events = Array.isArray(this.opts.events) ? this.opts.events.slice() : [];
    this.selected = this.opts.selected != null ? this.opts.selected : null; // selected faction idx
    this.selectedZone = this.opts.selectedZone != null ? this.opts.selectedZone : null; // selected zone id (0..10)
    this._prev = null;
    this._unsub = [];
    this._queuePending = false;
    this._queueError = '';
    this.dom = {};
  }

  static create(opts) {
    return new FactionWarInstance(opts);
  }

  mount(el) {
    if (el) this.el = el;
    if (!this.el) throw new Error("FactionWar.mount: no element");
    clear(this.el);
    this.el.classList.add("alchm-war");
    const d = this.dom;
    d.header = h("div", { class: "aw-header" });
    d.board = h("div", { class: "aw-board" });
    d.standings = h("div", { class: "aw-standings" });
    d.detail = h("div", { class: "aw-detail" });
    d.ticker = h("div", { class: "aw-ticker" });
    d.left = h("div", { class: "aw-col aw-col--left" }, [d.board, d.standings]);
    d.right = h("div", { class: "aw-col aw-col--right" }, [d.detail, d.ticker]);
    d.body = h("div", { class: "aw-body" }, [d.left, d.right]);
    d.tray = h("div", { class: "aw-card-tray" });
    d.pop = h("div", { class: "aw-pop", hidden: true });
    this.el.appendChild(d.header);
    this.el.appendChild(d.body);
    this.el.appendChild(d.tray);
    this.el.appendChild(d.pop);
    this._popEsc = (e) => {
      if(e.defaultPrevented || document.querySelector('dialog[open]'))return;
      if(e.key==='Escape' && !d.pop.hidden){e.preventDefault();
        if(this.opts.practiceOnly && this.hooks.onClose)this.hooks.onClose();else this.closeAgentProfile();}
    };
    document.addEventListener("keydown", this._popEsc);
    this._subscribeLive();
    this.paint();
    return this;
  }

  destroy() {
    this._cancelPractice();
    this._pendingBoardTable = null;
    this._meleeView?.instance?.destroy(); this._meleeView = null;
    if (this._popEsc) document.removeEventListener("keydown", this._popEsc);
    for (const u of this._unsub) { try { if (typeof u === "function") u(); } catch {} }
    this._unsub = [];
    if (this.el) clear(this.el);
  }

  _subscribeLive() {
    const st = this.spacetime;
    if (!st || typeof st.subscribe !== "function") return;
    const sub = (table, key) => {
      try { this._unsub.push(st.subscribe(table, (rows) => this.setData({ [key]: rows }))); } catch {}
    };
    sub("zone", "zones");
    sub("player", "players");
    sub("agent_chart", "agents");
    sub("melee_table", "tables");
    sub("melee_seat", "seats");
    sub("melee_queue", "queue");
    sub("melee_play", "plays");
    // Dealt hands and resolved tricks: the module writes both now that it
    // referees, and the arena animates straight off them. `melee_hand` itself is
    // private (subscribing to it fails the WHOLE combined subscription); the
    // `my_melee_hand` view returns exactly this player's own cards.
    sub("my_melee_hand", "hands");
    sub("melee_trick", "tricks");
    if (typeof st.onStatus === 'function') this._unsub.push(st.onStatus(() => {
      if (!st.isLive) this.data.hands = [];
      this.paint();
    }));
  }

  _liveReady() {
    const st = this.spacetime;
    return Boolean(st?.isLive && (typeof st.isApplied !== 'function'
      || ['melee_table', 'melee_seat', 'melee_play', 'melee_trick', 'my_melee_hand'].every(t => st.isApplied(t))));
  }

  /** Merge new rows and repaint. Partial = any of {zones, players, agents, tables, seats, queue, plays, hands, tricks}. */
  setData(partial) {
    Object.assign(this.data, partial || {});
    this.paint();
    if (this._pendingBoardTable) this.selectZone(this._pendingBoardTable.zoneId, this._pendingBoardTable.opts);
    return this;
  }

  _model() {
    const zones = buildZones(this.data.zones, this.PN);
    const agentIds = agentIdentitySet(this.data.agents);
    const agentMap = agentByIdentity(this.data.agents);
    const standings = computeStandings(zones, this.data.players, agentIds, this.PN);
    const tables = buildTables(
      this.data.tables, this.data.seats, this.data.players, agentMap, this.PN,
      this.data.plays, this.data.hands, this.data.tricks,
    );
    const zoneOwners = new Array(11).fill(null);
    for (const z of zones) zoneOwners[z.id] = z.ownerIdx;
    return { zones, standings, agentIds, agentMap, tables, zoneOwners };
  }

  paint() {
    const m = this._model();
    const hasData = (this.data.zones && this.data.zones.length) || (this.data.players && this.data.players.length);
    if (this._prev && this._baselined) {
      const fresh = deriveEvents(this._prev.zones, m.zones, this._prev.standings, m.standings, this.PN, this.PG, nowLabel());
      if (fresh.length) this.events = fresh.concat(this.events).slice(0, EVENT_CAP);
    }
    this._trend = this._baselined ? standingsTrend(m.standings, this._prev && this._prev.standings) : {};
    this._prev = { zones: m.zones, standings: m.standings };
    if (hasData) this._baselined = true;

    const champ = m.standings.find((r) => r.weight > 0);
    if (!this._manual && champ && this.selected == null) this.selected = champ.idx;
    else if (this.selected == null && champ) this.selected = champ.idx;

    if (!this.dom.header) return;

    this._renderHeader(m);
    this._renderBoard(m);
    this._renderStandings(m.standings);
    this._renderDetail(m);
    this._renderTicker();
    this._renderCardTray();
    this._refreshMeleeView(m);
  }

  _renderHeader(m) {
    const champ = m.standings.find((r) => r.weight > 0);
    clear(this.dom.header);
    this.dom.header.appendChild(h("div", { class: "aw-title" }, [
      h("span", { class: "aw-title-mark", text: "⚔" }),
      h("span", { text: "Faction War" }),
    ]));
    this.dom.header.appendChild(h("div", { class: "aw-sub", text: "Planetary agents hold the sky · historical agents & allies tip the scales" }));
    this.dom.header.appendChild(h("div", { class: "aw-champ" }, champ ? [
      h("span", { class: "aw-champ-k", text: "Leading faction" }),
      h("span", { class: "aw-champ-glyph", style: { color: this.PC[champ.idx] }, text: this.PG[champ.idx] }),
      h("span", { class: "aw-champ-name", text: this.PN[champ.idx] }),
    ] : [h("span", { class: "aw-dim", text: "the sky is neutral" })]));
  }

  // ── Sky Board: 11 zones, Crown first, then Spires, then Houses ──
  _renderBoard(m) {
    const host = this.dom.board;
    clear(host);
    const activeCount = Object.keys(m.tables?.activeByZone || {}).length;
    host.appendChild(h("div", { class: "aw-section-label" }, [
      h("span", { text: "Sky Board — zones of the heavens" }),
      activeCount > 0 ? h("span", { class: "aw-live-rounds-pill", text: ` · ${activeCount} LIVE ROUND${activeCount === 1 ? "" : "S"}` }) : null,
    ]));
    const grid = h("div", { class: "aw-zone-grid" });
    const ordered = m.zones.slice().sort((a, b) => (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || a.id - b.id);
    for (const z of ordered) {
      const activeTable = (m.tables && m.tables.activeByZone && m.tables.activeByZone[z.id])
        || (m.tables && m.tables.byZone && m.tables.byZone[z.id]);
      grid.appendChild(this._zoneCard(z, activeTable, m));
    }
    host.appendChild(grid);
  }

  _zoneCard(z, table, m) {
    const owned = z.ownerIdx != null;
    const col = owned ? this.PC[z.ownerIdx] : "var(--ac-dim)";
    const isSelected = this.selectedZone === z.id;
    const isLiveRound = Boolean(table && table.state !== "Resolved");
    const cls = "aw-zone aw-zone--" + z.kind
      + (z.contested ? " is-contested" : "")
      + (owned ? "" : " is-neutral")
      + (isSelected ? " is-selected" : "")
      + (isLiveRound ? " has-live-round" : "");

    const queueRows = this.data.queue || [];
    const isQueuedHere = Boolean(this.myIdentity && queueRows.some((q) => Number(q.zone_id) === z.id && String(q.identity) === this.myIdentity));
    const isSeatedHere = Boolean(table && table.seats && table.seats.some((s) => s.isHuman && this.myIdentity && s.occupant === this.myIdentity));

    let tableBadge = null;
    if (table) {
      const c = roundClock(table, Date.now());
      const trickLabel = isLiveRound ? `Trick ${Math.min(12, table.currentTrick || 1)}/12` : "SETTLED";
      const statusSuffix = isSeatedHere ? " · ★ SEATED" : isQueuedHere ? " · ✓ QUEUED" : "";
      tableBadge = h("div", { class: "aw-zone-table-badge" + (isLiveRound ? " is-live" : " is-settled") }, [
        h("span", { class: "aw-table-dot" }),
        h("span", { text: `⚔ R${table.roundIndex} · ${trickLabel} · ${table.seats.length} Seats · ${c.phase.toUpperCase()}${statusSuffix}` }),
      ]);
    } else if (isQueuedHere) {
      tableBadge = h("div", { class: "aw-zone-table-badge is-queued" }, [
        h("span", { class: "aw-table-dot" }),
        h("span", { text: "✓ QUEUED FOR NEXT DEAL" }),
      ]);
    }

    const actionRow = h("div", { class: "aw-zone-actions" }, [
      h("button", {
        class: "aw-zone-action-btn" + (isLiveRound ? " is-live" : ""),
        type: "button",
        title: isLiveRound ? "Watch or play in this zone's active round" : "Start an isolated practice round in this zone",
        onClick: (e) => {
          e.stopPropagation();
          this.selectZone(z.id, { autoOpenTable: true, mode: "watch", practiceOnly: !isLiveRound });
        },
      }, [isLiveRound ? (isSeatedHere ? "Resume live round" : "Watch live round") : "Play a practice round"]),
    ]);

    return h("div", {
      class: cls, tabindex: "0", role: "button",
      "aria-label": `${z.name}, ${owned ? this.PN[z.ownerIdx] + " control " + z.control : "neutral"}`,
      onClick: () => this.selectZone(z.id),
      onKeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.selectZone(z.id); } },
      onDragover: (e) => { if (this._dragging != null) { e.preventDefault(); e.currentTarget.classList.add("is-drop-active"); } },
      onDragleave: (e) => { e.currentTarget.classList.remove("is-drop-active"); },
      onDrop: (e) => {
        e.preventDefault(); e.currentTarget.classList.remove("is-drop-active");
        const raw = (e.dataTransfer && e.dataTransfer.getData("text/plain")) || this._dragging;
        const id = parseInt(raw, 10);
        if (!isNaN(id)) this._deployCard(id, z);
      },
    }, [
      h("div", { class: "aw-zone-top" }, [
        h("span", { class: "aw-zone-kind", text: z.kind }),
        z.contested ? h("span", { class: "aw-zone-flag", text: "contested" }) : null,
      ]),
      h("div", { class: "aw-zone-mid" }, [
        h("span", { class: "aw-zone-glyph", style: { color: col, borderColor: col }, text: owned ? this.PG[z.ownerIdx] : "·" }),
        h("div", { class: "aw-zone-id" }, [
          h("div", { class: "aw-zone-name", text: z.name }),
          h("div", { class: "aw-zone-owner aw-dim", text: owned ? this.PN[z.ownerIdx] : "neutral" }),
        ]),
      ]),
      tableBadge,
      h("div", { class: "aw-zone-meter" }, [
        h("span", { class: "aw-zone-fill", style: { width: Math.round(z.pct * 100) + "%", background: col } }),
      ]),
      h("div", { class: "aw-zone-ctrl aw-dim", text: `${z.control} / 1000` }),
      actionRow,
    ]);
  }

  // ── Standings leaderboard ──
  _renderStandings(standings) {
    const host = this.dom.standings;
    clear(host);
    host.appendChild(h("div", { class: "aw-section-label", text: "Faction Standings" }));
    const maxCtrl = Math.max(1, ...standings.map((r) => r.control));
    const list = h("div", { class: "aw-rank-list" });
    standings.forEach((r, i) => {
      const tr = (this._trend && this._trend[r.idx]) || 0;
      const isChamp = i === 0 && r.weight > 0;
      list.appendChild(h("div", {
        class: "aw-rank" + (isChamp ? " is-champ" : "") + (r.idx === this.selected && this.selectedZone == null ? " is-selected" : ""),
        tabindex: "0", role: "button", onClick: () => this.selectFaction(r.idx),
        onKeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.selectFaction(r.idx); } },
      }, [
        h("span", { class: "aw-rank-n", text: String(i + 1).padStart(2, "0") }),
        h("span", { class: "aw-rank-glyph", style: { color: this.PC[r.idx], borderColor: this.PC[r.idx] }, text: this.PG[r.idx] }),
        h("div", { class: "aw-rank-id" }, [
          h("div", { class: "aw-rank-name", text: this.PN[r.idx] }, isChamp ? [h("span", { class: "aw-rank-crown", text: " ♔" })] : null),
          h("div", { class: "aw-rank-sub aw-dim", text: `${r.zones} zones · ${r.agents}⊙ ${r.humans}☺` }),
        ]),
        h("div", { class: "aw-rank-meter" }, [
          h("span", { class: "aw-rank-fill", style: { width: Math.round((r.control / maxCtrl) * 100) + "%", background: this.PC[r.idx] } }),
        ]),
        h("span", { class: "aw-rank-trend aw-trend--" + (tr > 0 ? "up" : tr < 0 ? "down" : "flat"), text: tr > 0 ? "▲" : tr < 0 ? "▼" : "—" }),
      ]));
    });
    host.appendChild(list);
  }

  // ── Faction / Zone Detail + War Table Queue ──
  _renderDetail(m) {
    const host = this.dom.detail;
    clear(host);

    // If a zone is selected, render Zone Detail + Melee Table manifest + Queue
    if (this.selectedZone != null) {
      this._renderZoneDetail(host, m, this.selectedZone);
      return;
    }

    // Otherwise render Faction detail
    const idx = this.selected;
    if (idx == null) { host.appendChild(h("div", { class: "aw-dim aw-detail-empty", text: "Select a faction or zone" })); return; }
    const col = this.PC[idx];
    const st = m.standings.find((r) => r.idx === idx) || { zones: 0, control: 0, agents: 0, humans: 0 };
    let roster = factionRoster(idx, this.data.players, m.agentMap, this.PN);
    if (!roster.length) {
      const historical = getAgentsByFaction(idx);
      roster = historical.map((ag) => ({
        identity: ag.identity,
        handle: ag.handle,
        isAgent: true,
        historicalAgent: ag,
      }));
    }

    host.appendChild(h("div", { class: "aw-detail-hero" }, [
      h("span", { class: "aw-detail-glyph", style: { color: col, borderColor: col }, text: this.PG[idx] }),
      h("div", {}, [
        h("div", { class: "aw-detail-name", text: this.PN[idx] }),
        h("div", { class: "aw-detail-passive aw-dim", text: PASSIVE[idx] }),
      ]),
    ]));
    host.appendChild(h("div", { class: "aw-detail-stats" }, [
      this._stat(st.zones, "zones"), this._stat(st.control, "control"),
      this._stat(st.agents || roster.filter(r => r.isAgent).length, "agents"), this._stat(st.humans, "allies"),
    ]));

    host.appendChild(h("div", { class: "aw-section-label", text: `Roster — ${roster.length} node${roster.length === 1 ? "" : "s"}` }));
    const list = h("div", { class: "aw-roster" });
    if (!roster.length) list.appendChild(h("div", { class: "aw-dim", text: "No agents yet — held by the planetary agent alone." }));
    for (const a of roster) {
      const openable = a.isAgent && (m.agentMap[a.identity] || a.historicalAgent || getAgentByHandle(a.handle));
      list.appendChild(h("div", {
        class: "aw-roster-row" + (openable ? " is-open" : ""),
        tabindex: openable ? "0" : null, role: openable ? "button" : null,
        title: openable ? "View Tarot Pentacles & Natal Dossier" : null,
        onClick: openable ? () => this.showAgentProfile(a, m.agentMap) : null,
        onKeydown: openable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this.showAgentProfile(a, m.agentMap); } } : null,
      }, [
        h("span", { class: "aw-roster-mark", style: { borderColor: col, color: col }, text: (a.handle[0] || "✦").toUpperCase() }),
        h("span", { class: "aw-roster-name", text: a.handle }),
        h("span", { class: "aw-roster-tag aw-dim", text: a.isAgent ? "agent" : "ally" }),
        openable ? h("span", { class: "aw-roster-go", text: "⤢" }) : null,
      ]));
    }
    host.appendChild(list);

    const mine = this.myFaction === idx;
    host.appendChild(h("button", {
      class: "aw-join" + (mine ? " is-mine" : ""), disabled: mine,
      onClick: () => !mine && this.hooks.onJoin && this.hooks.onJoin(idx, this.PN[idx]),
    }, [mine ? `✦ Your faction — ${this.PN[idx]}` : `Join ${this.PN[idx]} — tip the scales`]));
  }

  _zoneQueueMeta(zoneId, m) {
    const model = m || this._model();
    const queueRows = this.data.queue || [];
    const zoneQueue = queueRows.filter((q) => Number(q.zone_id) === Number(zoneId));
    const isQueued = Boolean(this.myIdentity && zoneQueue.some((q) => String(q.identity) === this.myIdentity));
    const canAccess = this.myFaction != null ? canAccessZone(zoneId, this.myFaction, model.zoneOwners) : true;
    const accessReason = this.myFaction != null && !canAccess
      ? accessRefusalReason(zoneId, this.myFaction, model.zoneOwners, this.PN)
      : "";
    return {
      isQueued,
      queueCount: zoneQueue.length,
      canAccess,
      accessReason,
    };
  }

  _renderZoneDetail(host, m, zoneId) {
    const z = m.zones.find((zn) => zn.id === zoneId) || { id: zoneId, name: zoneName(zoneId), control: 0 };
    const owned = z.ownerIdx != null;
    const col = owned ? this.PC[z.ownerIdx] : "var(--ac-dim)";
    const activeTable = m.tables && m.tables.activeByZone && m.tables.activeByZone[zoneId];
    const table = activeTable || (m.tables && m.tables.byZone && m.tables.byZone[zoneId]);
    const isLiveRound = Boolean(table && table.state !== "Resolved");
    const clock = table ? roundClock(table, Date.now()) : null;

    // Header with back button
    host.appendChild(h("div", { class: "aw-zone-detail-head" }, [
      h("button", { class: "aw-back-btn", text: "← Back to Factions", onClick: () => { this.selectedZone = null; this.paint(); } }),
      h("div", { class: "aw-zone-detail-title" }, [
        h("span", { class: "aw-zone-glyph", style: { color: col, borderColor: col }, text: owned ? this.PG[z.ownerIdx] : "·" }),
        h("div", {}, [
          h("div", { class: "aw-detail-name", text: z.name }),
          h("div", { class: "aw-dim", text: `${owned ? this.PN[z.ownerIdx] : "Neutral"} · Control ${z.control}/1000` }),
        ]),
      ]),
    ]));

    // War Table Manifest
    if (table) {
      const labelPrefix = isLiveRound
        ? `Live War Table #${table.tableId} · Round ${table.roundIndex} · Trick ${Math.min(12, table.currentTrick || 1)}/12`
        : `Settled Table #${table.tableId} · Round ${table.roundIndex}`;
      host.appendChild(h("div", { class: "aw-section-label", text: labelPrefix }));
      host.appendChild(h("div", { class: "aw-table-status-bar" }, [
        h("span", { class: `mt-clock-pill mt-clock--${clock.phase}`, text: clock.label }),
        h("span", { class: "aw-dim", text: `Trump: ${(table.trumpSuit || "wands").toUpperCase()}` }),
      ]));

      const seatList = h("div", { class: "aw-seat-list" });
      for (const s of table.seats) {
        const scol = this.PC[s.faction] || "var(--ac-gold)";
        seatList.appendChild(h("div", { class: "aw-seat-row" }, [
          h("span", { class: "aw-seat-glyph", style: { color: scol, borderColor: scol }, text: this.PG[s.faction] || "✦" }),
          h("div", { class: "aw-seat-id" }, [
            h("div", { class: "aw-seat-name", text: s.handle }),
            h("div", { class: "aw-seat-tag aw-dim", text: `${this.PN[s.faction]} · Claim ${s.claim}` }),
          ]),
          h("div", { class: "aw-seat-score", text: `${s.score} Pentacles (★${s.counters})` }),
        ]));
      }
      host.appendChild(seatList);

      // Watch Table button
      host.appendChild(h("button", {
        class: "aw-watch-btn",
        onClick: () => this.showMeleeTable(table),
      }, [isLiveRound ? "👁 Enter Live Melee Table" : "👁 Review Settled Table & Spoils"]));
    } else {
      const myF = this.myFaction != null ? this.myFaction : 0;
      const musteringContenders = pickContenders(zoneId, myF, 5);
      host.appendChild(h("div", { class: "aw-section-label", text: `Practice opponents · ${z.name}` }));
      const musterList = h("div", { class: "aw-seat-list aw-seat-list--muster" });
      for (const ag of musteringContenders) {
        const acol = this.PC[ag.faction] || "var(--ac-gold)";
        musterList.appendChild(h("div", { class: "aw-seat-row" }, [
          h("span", { class: "aw-seat-glyph", style: { color: acol, borderColor: acol }, text: this.PG[ag.faction] || "✦" }),
          h("div", { class: "aw-seat-id" }, [
            h("div", { class: "aw-seat-name", text: ag.handle }),
            h("div", { class: "aw-seat-tag aw-dim", text: `${this.PN[ag.faction]} · ${ag.title || "Historical Sage"}` }),
          ]),
          h("div", { class: "aw-seat-score aw-dim", text: "Catalog" }),
        ]));
      }
      host.appendChild(musterList);
    }

    // Instant Practice Skirmish Melee button — unblocks offline and instant play
    host.appendChild(h("button", {
      class: "aw-practice-btn",
      title: "Play an isolated 12-trick round with historical agents",
      onClick: () => {
        const practiceTable = this._createPracticeTable(zoneId, m);
        if (practiceTable) {
          this.showMeleeTable(practiceTable);
        }
      },
    }, ["Play a practice round"]));

    if (typeof window !== "undefined" && typeof window.openAgentCourt === "function") {
      host.appendChild(h("button", {
        class: "aw-watch-btn aw-court-btn",
        onClick: () => window.openAgentCourt({ zoneId }),
      }, ["✧ Inspect Zone in 3D Agent Court"]));
    }

    // Join Queue button & Access Refusal Logic
    const myF = this.myFaction;
    const queueRows = this.data.queue || [];
    const isQueuedHere = this.myIdentity && queueRows.some((q) => Number(q.zone_id) === zoneId && String(q.identity) === this.myIdentity);
    const isSeatedHere = table && table.seats.some((s) => s.isHuman && this.myIdentity && s.occupant === this.myIdentity);

    if (myF == null) {
      host.appendChild(h("div", { class: "aw-dim aw-queue-note", text: "Join a faction to queue for Zone Melees." }));
    } else if (!this._isLive()) {
      host.appendChild(h('p', { role: 'status', class: 'aw-dim', text: 'Reconnect to join or leave a live queue.' }));
    } else if (isSeatedHere && table.state !== 'Resolved') {
      host.appendChild(h("div", { class: "aw-queue-badge is-seated", text: `★ You are seated for ${this.PN[myF]} this round!` }));
    } else if (isQueuedHere) {
      host.appendChild(h("button", {
        class: "aw-queue-btn is-queued",
        disabled: this._queuePending,
        onClick: () => this._leaveQueue(),
      }, ["✓ Queued for Next Deal · Click to Leave Queue"]));
    } else {
      const canAccess = canAccessZone(zoneId, myF, m.zoneOwners);
      const refusalReason = accessRefusalReason(zoneId, myF, m.zoneOwners, this.PN);

      host.appendChild(h("button", {
        class: "aw-queue-btn" + (canAccess ? "" : " is-locked"),
        disabled: !canAccess || this._queuePending,
        title: canAccess ? "Queue for next deal" : refusalReason,
        onClick: () => canAccess && this._joinQueue(zoneId),
      }, [canAccess ? `⚔ Join Queue — Take ${this.PN[myF]} Seat at Next Deal` : `🔒 Locked — ${refusalReason}`]));
    }
    host.appendChild(h('p', { class: 'aw-dim aw-queue-note', text: 'A queue requests your faction’s seat at the next server deal; it does not guarantee a seat or a start time. You may leave before seating.' }));
    if (this._queuePending) host.appendChild(h('p', { role: 'status', text: 'Updating queue…' }));
    if (this._queueError) host.appendChild(h('p', { role: 'alert', text: this._queueError }));
  }

  _stat(v, label) {
    return h("div", { class: "aw-stat" }, [
      h("span", { class: "aw-stat-v", text: String(v) }),
      h("span", { class: "aw-stat-k aw-dim", text: label }),
    ]);
  }

  _joinQueue(zoneId) {
    return this._changeQueue('onJoinQueue', 'join_melee_queue', [zoneId]);
  }

  _leaveQueue() {
    return this._changeQueue('onLeaveQueue', 'leave_melee_queue', []);
  }

  async _changeQueue(hook, reducer, args) {
    if (this._queuePending) return;
    this._queueError = '';
    this._queuePending = true;
    this.paint();
    try {
      if (!this._isLive()) throw new Error('Reconnect before changing your live queue.');
      if (this.hooks[hook]) await this.hooks[hook](...args);
      else await this.spacetime.callReducer(reducer, args);
    } catch (error) {
      this._queueError = error?.message || 'Queue update failed. Try again.';
      if (typeof window !== 'undefined' && window.toast) window.toast(this._queueError, { type: 'error' });
    } finally {
      this._queuePending = false;
      this.paint();
    }
  }

  // ── Live war ticker ──
  _renderTicker() {
    const host = this.dom.ticker;
    clear(host);
    host.appendChild(h("div", { class: "aw-section-label" }, [
      h("span", { class: "aw-live-dot" }), h("span", { text: "Live War Ticker" }),
    ]));
    const feed = h("div", { class: "aw-feed" });
    if (!this.events.length) feed.appendChild(h("div", { class: "aw-dim aw-feed-empty", text: "Awaiting movement across the sky…" }));
    for (const e of this.events) {
      feed.appendChild(h("div", { class: "aw-feed-row aw-feed--" + e.kind }, [
        h("span", { class: "aw-feed-t aw-dim", text: e.t }),
        h("span", { class: "aw-feed-glyph", style: { color: this.PC[e.idx] }, text: e.glyph }),
        h("span", { class: "aw-feed-text", text: `${e.faction} ${e.text}` }),
      ]));
    }
    host.appendChild(feed);
  }

  // ── Deploy card-tray ──
  setMyCards(cards) { this.myCards = Array.isArray(cards) ? cards : []; this._renderCardTray(); return this; }

  _renderCardTray() {
    const host = this.dom.tray;
    if (!host) return;
    clear(host);
    const canDeploy = !!this.hooks.onDeploy;
    host.appendChild(h("div", { class: "aw-section-label" }, [
      h("span", { text: "Your Hand — drag a card onto a zone to deploy" }),
      canDeploy ? null : h("span", { class: "aw-dim aw-tray-hint", text: " · connect to deploy" }),
    ]));
    const strip = h("div", { class: "aw-tray-strip" });
    const cards = this.myCards || [];
    if (!cards.length) {
      strip.appendChild(h("div", {
        class: "aw-dim aw-tray-empty",
        text: canDeploy ? "No Active cards in hand — draft a deck to deploy." : "Forge your chart to field a hand.",
      }));
    } else {
      for (const c of cards) strip.appendChild(this._trayCard(c));
    }
    host.appendChild(strip);
  }

  _trayCard(c) {
    const norm = normalizeTarotCard(c);
    const cap = suitCap(norm.suitKey || c.suit);
    const scol = norm.suitColor || SUIT_COLORS[cap] || "var(--ac-gold)";
    const pcol = this.PC[norm.bodyIdx != null ? norm.bodyIdx : c.source_body] || scol;
    const isMajor = !!norm.isMajor;
    const rank = isMajor ? norm.rankDisplay : (norm.rankCorner || rankName(c.rank));
    const name = norm.title || c.title || (isMajor ? (ARCANA_NAMES[c.rank] || MAJOR_NAMES[c.source_body] || "Major Arcana") : `${rank} of ${cap}`);
    const cls = "aw-tray-card aw-card--" + (norm.suitKey || "wands").toLowerCase() + (isMajor ? " aw-card--major" : "") + (norm.isInverted ? " aw-card--inv" : "");
    const artSrc = norm.artAsset || norm.artSrc;

    const artImg = artSrc ? h("img", {
      class: "aw-tray-illustration",
      src: artSrc,
      alt: name,
      loading: "lazy",
    }) : null;
    const fallbackGlyph = h("span", {
      class: "aw-tray-glyph",
      style: { color: pcol, display: artSrc ? "none" : "inline-block" },
      text: isMajor ? (this.PG[norm.bodyIdx % 10] || "✦") : (SUIT_GLYPHS[cap] || "✦"),
    });
    if (artImg) {
      artImg.onerror = () => {
        artImg.style.display = "none";
        fallbackGlyph.style.display = "inline-block";
      };
    }

    return h("div", {
      class: cls, draggable: "true", title: "Drag onto a zone to deploy",
      dataset: { cardId: String(c.card_id) },
      onDragstart: (e) => this._onCardDragStart(e, c.card_id),
      onDragend: () => this._onCardDragEnd(),
    }, [
      h("div", { class: "aw-tray-top" }, [
        fallbackGlyph,
        h("span", { class: "aw-tray-rank aw-dim", text: rank }),
      ]),
      artImg ? h("div", { class: "aw-tray-art" }, [artImg]) : null,
      h("div", { class: "aw-tray-title", text: name }),
      h("div", { class: "aw-tray-stats" }, [
        h("span", { text: `⚔ ${norm.attack != null ? norm.attack : (c.attack || 0)}` }),
        h("span", { text: `♥ ${norm.health != null ? norm.health : (c.health || 0)}` }),
        h("span", { text: `🛡 ${norm.armour != null ? norm.armour : (c.armour || 0)}` }),
      ]),
      h("div", { class: "aw-tray-foot aw-dim" }, [
        h("span", { style: { color: pcol }, text: `${this.PG[norm.bodyIdx] || ""} Lv ${c.level || 1}` }),
        c.letter ? h("span", { class: "aw-tray-letter", text: String(c.letter) }) : null,
        norm.isInverted ? h("span", { text: "℞" }) : null,
      ]),
    ]);
  }

  _onCardDragStart(e, cardId) {
    try { e.dataTransfer.setData("text/plain", String(cardId)); e.dataTransfer.effectAllowed = "move"; } catch {}
    this._dragging = Number(cardId);
    if (this.dom.board) this.dom.board.classList.add("is-deploy-mode");
  }
  _onCardDragEnd() {
    this._dragging = null;
    if (this.dom.board) this.dom.board.classList.remove("is-deploy-mode");
    if (this.el && this.el.querySelectorAll) this.el.querySelectorAll(".aw-zone.is-drop-active").forEach((n) => n.classList.remove("is-drop-active"));
  }
  _deployCard(cardId, z) {
    const onDeploy = this.hooks.onDeploy;
    if (!onDeploy) { if (typeof window !== "undefined" && window.toast) window.toast("Connect to deploy a card.", { type: "info", title: "Faction War" }); return; }
    Promise.resolve(onDeploy(cardId, z.id)).then((r) => {
      if (r && r.ok === false) return;
      this.myCards = (this.myCards || []).filter((c) => Number(c.card_id) !== Number(cardId));
      this._renderCardTray();
      if (typeof window !== "undefined" && window.toast) window.toast(`Deployed to ${z.name} — your faction pushes the meter and the card joins the garrison.`, { type: "success", title: "Faction War" });
    }).catch((err) => {
      if (typeof window !== "undefined" && window.toast) window.toast((err && err.message) || "Deploy failed", { type: "error", title: "Faction War" });
    });
  }

  selectFaction(idx) {
    this.selected = idx;
    this.selectedZone = null;
    this._manual = true;
    const m = this._model();
    if (this.dom.board) this._renderBoard(m);
    if (this.dom.standings) this._renderStandings(m.standings);
    if (this.dom.detail) this._renderDetail(m);
    if (this.hooks.onSelect) this.hooks.onSelect(idx);
  }

  selectZone(zoneId, opts = {}) {
    this.selectedZone = zoneId;
    const m = this._model();
    if (this.dom.board) this._renderBoard(m);
    if (this.dom.detail) this._renderDetail(m);
    if (this.hooks.onSelectZone) this.hooks.onSelectZone(zoneId);

    // A board avatar names a specific live table. Keep that destination while
    // subscriptions load; never silently replace it with a practice round.
    if (opts.tableId != null) {
      const table = m.tables?.tables?.find(t => String(t.tableId) === String(opts.tableId) && t.zoneId === zoneId);
      if (table && table.seats.length) {
        this._pendingBoardTable = null;
        this.showMeleeTable(table);
      } else {
        this._pendingBoardTable = { zoneId, opts };
        if (this.dom.detail) this.dom.detail.appendChild(h('p', { class: 'aw-dim', role: 'status', text: `Waiting for table ${opts.tableId}…` }));
      }
      return;
    }
    this._pendingBoardTable = null;
    if (opts.practiceOnly) {
      const practice = this._createPracticeTable(zoneId, m);
      practice.isolatedPractice = true;
      this.showMeleeTable(practice);
      return;
    }

    const activeLiveTable = m.tables?.activeByZone?.[zoneId]
      || (m.tables?.tables || []).find((t) => t.zoneId === zoneId && t.state !== "Resolved");
    const latestTable = m.tables?.byZone?.[zoneId];

    if (opts.queueForLive) {
      const qMeta = this._zoneQueueMeta(zoneId, m);
      if (!qMeta.isQueued && qMeta.canAccess && this.myFaction != null) {
        this._joinQueue(zoneId);
      }
    }

    if (opts.autoOpenTable || opts.playImmediately || opts.mode === "play" || opts.mode === "watch") {
      const isSeatedInActive = Boolean(
        activeLiveTable &&
        this.myIdentity &&
        activeLiveTable.seats?.some((s) => s.isHuman && s.occupant === this.myIdentity),
      );

      if ((opts.playImmediately || opts.mode === "play") && !isSeatedInActive) {
        const practiceTable = this._createPracticeTable(zoneId, m);
        if (practiceTable) {
          this.showMeleeTable(practiceTable);
          return;
        }
      }

      if (activeLiveTable) {
        this.showMeleeTable(activeLiveTable);
      } else if (opts.preferSettled && latestTable) {
        this.showMeleeTable(latestTable);
      } else if (opts.mode === "watch") {
        if (this.dom.detail) this.dom.detail.appendChild(h('p', { role: 'status', class: 'aw-dim',
          text: this._isLive() ? 'No active live table here. Start a practice round below or queue for the next deal.' : 'Live tables are unavailable while disconnected. Practice is available below.' }));
      } else {
        const practiceTable = this._createPracticeTable(zoneId, m);
        if (practiceTable) {
          this.showMeleeTable(practiceTable);
        } else if (latestTable) {
          this.showMeleeTable(latestTable);
        }
      }
    }
  }

  _cancelPractice() {
    if (this._activePracticeTable) getDemoSession().cancelRound(this._activePracticeTable);
    this._activePracticeTable = null;
  }

  /** Transfer the current deal to site navigation without cancelling its entry. */
  releasePracticeRound() {
    const table=this._meleeView?.instance?.table || this._activePracticeTable;
    if(!table?.isPractice || table.practiceReadOnly)return null;
    this._activePracticeTable=null;
    return table;
  }

  _createPracticeTable(zoneId, m) {
    const paused=this.hooks.onTakePausedPractice?.();
    if(paused)return paused;
    this._practiceRoundIndex = (this._practiceRoundIndex || 0) + 1;
    const baseSeed = Number.isInteger(this.opts.practiceSeed) ? this.opts.practiceSeed : Date.now();
    const practiceSeed = (baseSeed + Math.imul(this._practiceRoundIndex, 104729) + zoneId) >>> 0;
    const SIGN_ELEMENT_SUIT = ["wands", "pentacles", "swords", "cups", "wands", "pentacles", "swords", "cups", "wands", "pentacles", "swords", "cups"];
    const trumpSuit = (SIGN_ELEMENT_SUIT[zoneId % 12] || "wands").toLowerCase();
    const profile = this.opts.practiceProfile;
    const myF = profile?.faction ?? (this.myFaction != null ? this.myFaction : 0);
    const practiceIdentity = this.myIdentity || "0xplayer";
    
    // Select real historical agents from competing factions from the canonical ALCHM registry (ASOL)
    const contenders = pickContenders(zoneId, myF, 5);
    
    const Engine = globalThis.ArcanaTrickEngine;
    if (!Engine?.buildArcanaLadder || !Engine?.detectMelds) throw new Error("The card engine is still loading. Please try again.");
    // The server has no single observer: every body is up. Match its absolute
    // arc-minute precision before deriving signs, potency, and the seat order.
    const sourcePlanets = this.opts.practicePlanets ?? globalThis.window?.state?.planets ?? [];
    const planets = [...new Map((Array.isArray(sourcePlanets) ? sourcePlanets : [])
      .filter(planet => planet && Number.isInteger(Number(planet.body)) && Number(planet.body) >= 0 && Number(planet.body) < 10)
      .map(planet => {
        let longitude = Number.isFinite(planet.eclLon) ? planet.eclLon
          : Number.isFinite(planet.longitudeArcMinutes) ? planet.longitudeArcMinutes / 60 : null;
        const withinSign = planet.arcMin ?? planet.arc_minutes;
        if (longitude === null && Number.isFinite(withinSign) && Number.isFinite(planet.sign)) {
          longitude = planet.sign * 30 + withinSign / 60;
        }
        const eclLon = longitude === null ? null : ((longitude % 360) + 360) % 360;
        const longitudeArcMinutes = eclLon === null ? null : Math.round(eclLon * 60) % 21600;
        const sign = longitudeArcMinutes === null ? ((Math.trunc(Number(planet.sign) || 0) % 12) + 12) % 12
          : Math.floor(longitudeArcMinutes / 1800);
        const normalized = { body: Number(planet.body), sign, eclLon, longitudeArcMinutes,
          up: true, retrograde: !!planet.retrograde };
        return [normalized.body, normalized];
      })).values()].sort((a, b) => a.body - b.body);
    const ladder = Engine.buildArcanaLadder(planets);
    const practiceSky = "Server-style sky frozen at deal";

    const humanHand = dealHandFromCards(this.opts.practiceCards ?? this.myCards, practiceSeed);

    const seats = [
      {
        seatId: 1,
        faction: myF,
        handle: profile?.handle || (typeof window !== "undefined" && window.state && window.state.player && window.state.player.handle) || "You (Seeker)",
        playerAvatar: profile?.avatar ? { ...profile.avatar } : undefined,
        isHuman: true,
        isAgent: false,
        occupant: practiceIdentity,
        archetype: "Seeker",
        tactic: "Practice player",
        score: 0,
        counters: 0,
        meldsValue: 0,
        handRemaining: 12,
        hasDeal: true,
        hand: humanHand,
      },
      ...contenders.map((agent, idx) => ({
        seatId: idx + 2,
        faction: agent.faction,
        handle: agent.handle,
        key: agent.key,
        isHuman: false,
        isAgent: true,
        occupant: agent.identity,
        archetype: agent.title || "Historical Sage",
        tactic: agent.tactic || `${this.PN[agent.faction]} Astrological Tactics`,
        kitchenUrl: agent.kitchenUrl,
        glyph: agent.glyph,
        score: 0,
        counters: 0,
        meldsValue: 0,
        handRemaining: 12,
        hasDeal: true,
        hand: dealHandFromCards([], (practiceSeed + Math.imul(agent.faction + 1, 65537)) >>> 0),
      }))
    ];

    const longitudes = new Map(planets.map(planet => [planet.body, planet.longitudeArcMinutes]));
    seats.sort((a, b) => (longitudes.get(a.faction) ?? 0) - (longitudes.get(b.faction) ?? 0) || a.faction - b.faction);
    seats.forEach((seat, index) => { seat.seatId = index + 1; });
    const practiceSeatOrderSource = seats.some(seat => longitudes.get(seat.faction) == null)
      ? "Missing longitudes use 0′; other seats use frozen arc-minutes. Ties use faction order."
      : "Frozen ecliptic longitudes rounded to arc-minutes; ties use faction order.";

    for (const seat of seats) {
      seat.melds = Engine.detectMelds(seat.hand, trumpSuit, ladder);
      seat.meldsValue = seat.melds.reduce((sum, meld) => sum + meld.value, 0);
      seat.score = seat.meldsValue;
    }

    this._cancelPractice();
    const table = registerDemoRound({
      tableId: 9000 + zoneId,
      zoneId,
      roundIndex: this._practiceRoundIndex,
      trumpSuit,
      state: "Playing",
      seatCount: seats.length,
      seats,
      currentTrick: 1,
      turnSeat: 1,
      trickPlays: [],
      tricks: [],
      plays: [],
      ladder,
      practiceIdentity,
      practiceSky,
      practicePlanets: planets,
      practiceSeatOrderSource,
      practiceFaction: myF,
      practiceChart: profile?.chart ? structuredClone(profile.chart) : undefined,
      practicePacing: this.opts.practicePacing,
      practiceChartSource: profile?.chartSource,
      practiceChartCapturedAt: profile?.capturedAtMs,
      practiceSeed,
      pauseAfterTrick: true,
      isolatedPractice: true,
      isPractice: true,
    }, { entryUnits: profile?.chart ? this.opts.practiceEntryUnits : undefined });
    this._activePracticeTable = table;
    return startPracticeRound(table, Engine);
  }

  // ── Show Melee Table Modal ──
  showMeleeTable(table) {
    this.dom.pop?.classList.add("is-melee");
    if (this._activePracticeTable && this._activePracticeTable !== table) this._cancelPractice();
    if (table.isPractice && !table.practiceReadOnly) this._activePracticeTable = table;
    const pop = this.dom.pop;
    if (!pop) return;
    this._meleeView?.instance?.destroy(); this._meleeView = null;
    clear(pop);
    pop.appendChild(h("button", { class: "aw-pop-close", text: "✕", "aria-label": "Close", onClick: () => this.opts.practiceOnly && this.hooks.onClose ? this.hooks.onClose() : this.closeAgentProfile() }));
    const wrap = h("div", { class: "aw-pop-table-wrap" });
    pop.appendChild(wrap);
    pop.hidden = false;
    for (const panel of [this.dom.header, this.dom.body, this.dom.tray]) if (panel) panel.inert = true;

    const practiceId = table.isPractice ? (this.myIdentity || table.practiceIdentity || "0xplayer") : this.myIdentity;
    const practiceF = table.isPractice ? (table.practiceFaction ?? this.myFaction ?? 0) : this.myFaction;
    const practiceHand = table.isPractice ? (table.seats.find((s) => s.isHuman)?.hand || this.myCards) : this.myCards;
    const qMeta = this._zoneQueueMeta(table.zoneId);

    const mt = MeleeTable.create({
      el: wrap,
      table,
      seats: table.seats,
      plays: table.plays,
      myFaction: practiceF,
      myIdentity: practiceId,
      myHand: practiceHand,
      liveReady: this._liveReady(),
      isQueued: qMeta.isQueued,
      queueCount: qMeta.queueCount,
      canAccess: qMeta.canAccess,
      accessReason: qMeta.accessReason,
      fetchResult: table.isPractice ? null : (id) => this._fetchMeleeResult(id),
      practiceStorageKey: table.isPractice ? getDemoSession().storageKey : null,
      hooks: {
        onExploreDemo: table.isPractice && this.hooks.onExploreDemo ? ()=>this.hooks.onExploreDemo(table) : undefined,
        onZoneGuide: this.hooks.onZoneGuide ? ()=>this.hooks.onZoneGuide(table.zoneId) : undefined,
        onPracticeLedgerCheck: t => getDemoSession().assertEntryActive(t),
        onClose: () => this.opts.practiceOnly && this.hooks.onClose ? this.hooks.onClose() : this.closeAgentProfile(),
        onToggleQueue: (zid, currentlyQueued) => {
          if (currentlyQueued) this._leaveQueue();
          else this._joinQueue(zid);
        },
        onFollowNextRound: (previous) => {
          const next = this._model()?.tables?.byZone?.[Number(previous.zoneId)];
          if (next && String(next.tableId) !== String(previous.tableId) && next.state !== 'Resolved') this.showMeleeTable(next);
          else if (typeof window !== 'undefined' && typeof window.toast === 'function') window.toast('No newer live round is available in this zone yet.', { type: 'info' });
        },
        onPlayNow: (zid) => {
          const pt = this._createPracticeTable(zid, this._model());
          if (pt) { pt.isolatedPractice = table.isolatedPractice; this.showMeleeTable(pt); }
        },
        onPracticeAgentStep: (t, view, expected) => {
          const outcome = advancePracticeAgent(t, globalThis.ArcanaTrickEngine, expected);
          if (outcome) this._handlePracticeOutcome(t, outcome, view);
        },
        onContinuePractice: (t, view) => {
          const engine = globalThis.ArcanaTrickEngine;
          if (continuePracticeRound(t, engine)) view.setData({ table: t, seats: t.seats, plays: t.plays,
            myHand: t.seats.find(seat => seat.isHuman)?.hand.filter(card => !card.played) || [] });
        },
        onRetryPractice: (t) => {
          this._cancelPractice();
          this.showMeleeTable(startPracticeRound(retryDemoRound(t), globalThis.ArcanaTrickEngine));
        },
        onNewPractice: (t) => this.showMeleeTable(this._createPracticeTable(t.zoneId, this._model())),
        onReviewPractice: (record) => {
          const recording = structuredClone(record.recording);
          recording.practiceReadOnly = true; recording.isolatedPractice = true;
          recording.demoSession = getDemoSession().snapshot();
          this.showMeleeTable(recording);
        },
        onOpenCourt: (zid) => {
          if(this.hooks.onBrowseCourt){this.hooks.onBrowseCourt(zid);return;}
          this.closeAgentProfile();
          if (typeof window !== "undefined" && typeof window.openAgentCourt === "function") {
            window.openAgentCourt({ zoneId: zid });
          }
        },
        onFastForward: (t, mtInstance) => {
          if (this.hooks.onFastForward) {
            this.hooks.onFastForward(t, mtInstance);
            return;
          }
          if (table.isPractice) {
            this._handlePracticeFastForward(table, mtInstance);
            return;
          }
          if (typeof window !== "undefined" && window.toast) {
            window.toast("Fast-forwarding Melee table...", { type: "info" });
          }
        },
        onPlayCard: (tableId, cardId, trickNumber) => {
          if (this.hooks.onPlayCard) {
            return this.hooks.onPlayCard(tableId, cardId, trickNumber);
          }
          if (table.isPractice) {
            this._handlePracticeCardPlay(table, cardId, mt);
            return;
          }
          if (!this._liveReady()) throw new Error('Reconnect before playing a card.');
          return this.spacetime.callReducer("play_melee_card", [tableId, cardId, trickNumber]);
        },
      },
    });
    mt.mount();
    this._meleeView = { instance: mt, tableId: table.tableId };
  }

  /**
   * One settled table's `melee_result` row, by a one-off SQL read. Never a
   * whole-table subscription: melee_result keeps 7 days of rows.
   */
  async _fetchMeleeResult(tableId) {
    const st = this.spacetime;
    const id = Number(tableId);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    // Offline is a failed read, not a missing row: reopening Spoils retries.
    if (!st || !st.isLive || typeof st.query !== "function") throw new Error("SpacetimeDB offline");
    const [rows, rewards] = await Promise.all([
      st.query(`SELECT * FROM melee_result WHERE table_id = ${id}`),
      st.query(`SELECT * FROM melee_reward WHERE table_id = ${id}`).catch(() => []),
    ]);
    const row = (Array.isArray(rows) && rows[0]) || null;
    if (row && rewards[0]?.reward_json) {
      try { row.reward = JSON.parse(rewards[0].reward_json); } catch { /* Older or unreadable detail: keep the confirmed total. */ }
    }
    return row;
  }

  /** Connected to the live module (practice must then leave the war alone). */
  _isLive() {
    const net = this.spacetime || (typeof window !== "undefined" && window.Pentacles && window.Pentacles.net) || null;
    return !!(net && net.isLive);
  }

  _handlePracticeCardPlay(table, cardId, mt, opts = {}) {
    const Engine = (typeof globalThis !== "undefined" && globalThis.ArcanaTrickEngine) || (typeof window !== "undefined" && window.ArcanaTrickEngine) || null;
    let outcome;
    try { outcome = playPracticeCard(table, cardId, Engine); }
    catch (error) {
      if (!opts.silent && typeof window !== "undefined" && window.toast) window.toast(error.message, { type: "warn" });
      return;
    }
    if (outcome) this._handlePracticeOutcome(table, outcome, mt, opts);
  }

  _handlePracticeOutcome(table, outcome, mt, opts = {}) {
    const humanSeat = table.seats.find(s => s.isHuman) || table.seats[0];
    const isFinished = table.state === "Resolved";
    if (isFinished) {
      table.state = "Resolved";
      let overallWinner = table.seats[0];
      for (const s of table.seats) {
        if ((s.score || 0) > (overallWinner.score || 0)) {
          overallWinner = s;
        }
      }

      table.practiceOutcome = { winnerFaction: overallWinner.faction, controlShift: 0, capturedZone: false, recorded: false };
      try { completeDemoRound(table, calculatePracticeReward(table)); }
      catch (error) {
        mt._suspendPractice(error);
        return;
      }
      if (!opts.silent && typeof window !== "undefined" && window.toast) {
        window.toast(`12-trick demo complete. ${overallWinner.handle} won with ${overallWinner.score} Pentacles. Review the result and four-resource demo reward in Spoils.`, { type: "success" });
      }
    }

    mt.setData({
      table,
      seats: table.seats,
      plays: table.plays,
      myHand: (humanSeat.hand || []).filter((c) => !c.played),
      myIdentity: table.isPractice ? (this.myIdentity || table.practiceIdentity || "0xplayer") : this.myIdentity,
      myFaction: table.isPractice ? (table.practiceFaction ?? this.myFaction ?? 0) : this.myFaction,
    });
  }

  _handlePracticeFastForward(table, mt) {
    if (!table || table.practiceReadOnly || table.practiceSuspended) return;
    const Engine = (typeof globalThis !== "undefined" && globalThis.ArcanaTrickEngine) || (typeof window !== "undefined" && window.ArcanaTrickEngine) || null;
    if (!Engine) {
      if (typeof window !== "undefined" && window.toast) window.toast("Arcana engine not available", { type: "warn" });
      return;
    }

    if (mt.isFastForwarding) {
      mt.stopFastForward();
      if (typeof window !== "undefined" && window.toast) window.toast("Fast-forward paused.", { type: "info" });
      return;
    }

    const humanSeat = table.seats.find((s) => s.isHuman) || table.seats[0];
    if (table.state === "Resolved") return;

    mt.isFastForwarding = true;
    mt.paint();
    if (typeof window !== "undefined" && window.toast) {
      window.toast("⏩ Fast-forwarding Melee trick rounds...", { type: "info" });
    }

    const stepTrick = () => {
      if (!mt.isFastForwarding) return;
      if (typeof mt._checkPracticeLedger==='function' && !mt._checkPracticeLedger()) { mt.stopFastForward(); return; }
      if (table.reviewPending && table.state !== "Resolved") continuePracticeRound(table, Engine);
      if (table.state === "Resolved") { mt.stopFastForward(); return; }
      const turn = table.seats.find(seat => String(seat.seatId) === String(table.turnSeat));
      if (table.practicePacing === 'watch' && turn && !turn.isHuman) {
        const outcome = advancePracticeAgent(table, Engine);
        if (outcome) this._handlePracticeOutcome(table, outcome, mt, {silent:true});
        if (table.state === 'Resolved') mt.stopFastForward();
        else mt._ffTimer = setTimeout(stepTrick, 160);
        return;
      }
      const unspent = (humanSeat.hand || []).filter(c => !c.played);
      if (!unspent.length) { mt.stopFastForward(); return; }

      // Pick legal card for human
      const pot = table.trickPlays || [];
      const currentTrickPlays = pot.map((p) => ({
        player: p.seatId,
        card: { card_id: p.cardId, suit: p.suit, rank: p.rank, is_major: p.isMajor },
      }));
      const ledSuit = currentTrickPlays.length && !currentTrickPlays[0].card.is_major ? currentTrickPlays[0].card.suit : null;
      let cardToPlay = null;

      if (typeof Engine.getLegalMoves === "function") {
        try {
          const legalMoves = Engine.getLegalMoves(unspent, ledSuit, table.trumpSuit, currentTrickPlays, table.ladder);
          const legal = legalMoves.filter((m) => m.legal);
          if (legal.length) cardToPlay = legal[0].card;
        } catch {}
      }
      if (!cardToPlay) cardToPlay = unspent[0];

      this._handlePracticeCardPlay(table, cardToPlay.card_id, mt, { silent: true });

      if (table.state === "Resolved") mt.stopFastForward();
      else mt._ffTimer = setTimeout(stepTrick, 160);
    };

    stepTrick();
  }

  /** Push the latest rows for the open melee modal, if there is one. */
  _refreshMeleeView(model) {
    const view = this._meleeView;
    if (!view || !view.instance) return;
    if (this.dom.pop && this.dom.pop.hidden) {
      view.instance.destroy();
      this._meleeView = null;
      return;
    }
    const live = view.instance.table?.isPractice ? view.instance.table
      : model?.tables?.byId[view.tableId] ?? (view.instance.table?.state === 'Resolved' ? view.instance.table : null);
    if (!live) return;

    const zoneId = Number(live.zoneId || 0);
    const activeInZone = model?.tables?.activeByZone?.[zoneId];
    const nextRound = !live.isPractice && activeInZone && String(activeInZone.tableId) !== String(view.tableId)
      ? { tableId: activeInZone.tableId, roundIndex: activeInZone.roundIndex,
        isSeated: !!(this.myIdentity && activeInZone.seats?.some(s => s.isHuman && s.occupant === this.myIdentity)) }
      : null;

    const qMeta = this._zoneQueueMeta(zoneId, model);
    view.instance.setData({
      table: live,
      seats: live.seats,
      plays: live.plays,
      myFaction: live.isPractice ? (live.practiceFaction ?? this.myFaction ?? 0) : this.myFaction,
      myIdentity: live.isPractice ? (this.myIdentity || live.practiceIdentity || "0xplayer") : this.myIdentity,
      isQueued: qMeta.isQueued,
      queueCount: qMeta.queueCount,
      canAccess: qMeta.canAccess,
      accessReason: qMeta.accessReason,
      liveReady: this._liveReady(),
      nextRound,
    });
  }

  // ── Agent Dossier & Planetary Pentacles ──
  showAgentProfile(a, agentMap) {
    this.dom.pop?.classList.remove("is-melee");
    let chart = (agentMap && agentMap[a.identity]) || null;
    const hist = a.historicalAgent || getAgentByHandle(a.handle) || getAgentByKey(a.key);
    if (!chart && hist) {
      chart = {
        handle: hist.handle,
        time_known: hist.timeKnown,
        birth_unix: 0,
        placements: [
          { body: hist.faction, sign: (hist.faction * 2) % 12, arc_minutes: 300, retrograde: false, dignity: 5 },
          { body: 0, sign: 4, arc_minutes: 0, retrograde: false, dignity: 3 },
        ],
        ascendant: 0,
        midheaven: 1800,
        kitchenUrl: hist.kitchenUrl,
      };
    }
    const pop = this.dom.pop;
    if (!chart || !pop) return;
    const factionIdx = this.selected != null ? this.selected : 0;
    const col = this.PC[factionIdx] || "var(--ac-gold)";
    const placements = (chart.placements || []).map((p) => ({
      body: planetIdxOf(p.body), sign: Number(p.sign) || 0, arcMin: Number(p.arc_minutes) || 0,
      retrograde: !!p.retrograde, dignity: Number(p.dignity) || 0,
    }));
    const ascMin = Number(chart.ascendant) || 0, mcMin = Number(chart.midheaven) || 0;
    const timeKnown = chart.time_known !== false;
    const deck = agentDeck(placements, ascMin, mcMin);
    const analytics = categoricalChartAnalytics(placements, ascMin, mcMin, timeKnown);

    clear(pop);
    pop.appendChild(h("button", { class: "aw-pop-close", text: "✕", "aria-label": "Close", onClick: () => this.closeAgentProfile() }));
    const card = h("div", { class: "aw-pop-card" });

    const birth = this._birthLine(chart);
    const kitchenUrl = (hist && hist.kitchenUrl) || `https://agents.alchm.kitchen/profile?agent=${encodeURIComponent(a.handle || "agent")}&faction=${factionIdx}`;

    card.appendChild(h("div", { class: "aw-pop-head" }, [
      h("span", { class: "aw-pop-medallion", style: { color: col, borderColor: col }, text: this.PG[factionIdx] || "✦" }),
      h("div", { class: "aw-pop-id" }, [
        h("div", { class: "aw-pop-name", text: a.handle }),
        h("div", { class: "aw-pop-faction aw-dim" }, [
          h("span", { style: { color: col }, text: `${this.PG[factionIdx]} ${this.PN[factionIdx]}` }),
          h("span", { text: " · planetary agent" }),
        ]),
        h("div", { class: "aw-pop-birth aw-dim", text: birth }),
      ]),
      h("div", { class: "aw-pop-actions" }, [
        h("a", {
          class: "aw-kitchen-btn",
          href: kitchenUrl,
          target: "_blank",
          rel: "noopener noreferrer",
          text: "agents.alchm.kitchen/profile ↗",
          title: "View full live agent dossier on Planetary Kitchen"
        }),
      ]),
      h("div", { class: "aw-pop-angles" }, timeKnown ? [
        this._angle("ASC", ascMin), this._angle("MC", mcMin),
      ] : [h("span", { class: "aw-pop-solar", text: "solar chart" })]),
    ]));

    // Categorical Chart Specific Analytics
    card.appendChild(h("div", { class: "aw-section-label", text: "Categorical Chart Analytics" }));
    card.appendChild(this._analyticsSection(analytics));

    // Lunar Nodes (Caput & Cauda Draconis)
    card.appendChild(h("div", { class: "aw-section-label", text: "Lunar Nodes · Karmic Axis" }));
    card.appendChild(this._lunarNodesSection(analytics.lunarNodes));

    card.appendChild(h("div", { class: "aw-section-label", text: "Placements · Decans" }));
    card.appendChild(this._decanTable(deck));

    card.appendChild(h("div", { class: "aw-section-label", text: `The Deck · ${deck.length} Cards (Full Astrological Archetype)` }));
    const grid = h("div", { class: "aw-deck-grid" });
    for (const c of deck) grid.appendChild(this._tarotCard(c));
    card.appendChild(grid);

    pop.appendChild(card);
    pop.hidden = false;
    pop.scrollTop = 0;
  }
  closeAgentProfile() {
    this.dom.pop?.classList.remove("is-melee");
    this._cancelPractice();
    this._pendingBoardTable = null;
    this._meleeView?.instance?.destroy(); this._meleeView = null;
    const p = this.dom.pop; if (p) { p.hidden = true; clear(p); }
    for (const panel of [this.dom.header, this.dom.body, this.dom.tray]) if (panel) panel.inert = false;
  }

  _analyticsSection(analytics) {
    const wrap = h("div", { class: "aw-analytics-grid" });

    // 1. Elements
    const elemCol = h("div", { class: "aw-analytics-col" }, [
      h("div", { class: "aw-analytics-title", text: "Elemental Triplicities" }),
      h("div", { class: "aw-bar-wrap" }, [
        this._metricBar("Fire", analytics.elements.fire, "#cf4d4d", "🔥"),
        this._metricBar("Earth", analytics.elements.earth, "#74ab6c", "🌍"),
        this._metricBar("Air", analytics.elements.air, "#aebbd6", "💨"),
        this._metricBar("Water", analytics.elements.water, "#5f93d8", "🌊"),
      ]),
      h("div", { class: "aw-dim aw-analytics-sub", text: `Dominant: ${analytics.elements.dominant.toUpperCase()}` }),
    ]);
    wrap.appendChild(elemCol);

    // 2. Modalities & Polarities
    const modCol = h("div", { class: "aw-analytics-col" }, [
      h("div", { class: "aw-analytics-title", text: "Modalities & Polarities" }),
      h("div", { class: "aw-bar-wrap" }, [
        this._metricBar("Cardinal", analytics.modalities.cardinal, "#e8b84b", "⚡"),
        this._metricBar("Fixed", analytics.modalities.fixed, "#d98fb0", "🏛"),
        this._metricBar("Mutable", analytics.modalities.mutable, "#5fb6c4", "🌀"),
      ]),
      h("div", { class: "aw-polarity-row aw-dim" }, [
        h("span", { text: `Yang ${analytics.polarities.yang}% · Yin ${analytics.polarities.yin}%` }),
        h("span", { text: ` · ${analytics.diurnal ? "Diurnal (Day ☉)" : "Nocturnal (Night ☽)"}` }),
      ]),
    ]);
    wrap.appendChild(modCol);

    return wrap;
  }

  _metricBar(label, pct, color, icon) {
    return h("div", { class: "aw-metric-row" }, [
      h("span", { class: "aw-metric-label", text: `${icon} ${label}` }),
      h("div", { class: "aw-metric-track" }, [
        h("div", { class: "aw-metric-fill", style: { width: `${Math.min(100, Math.max(0, pct))}%`, background: color } })
      ]),
      h("span", { class: "aw-metric-val aw-dim", text: `${pct}%` }),
    ]);
  }

  _lunarNodesSection(nodes) {
    const wrap = h("div", { class: "aw-nodes-grid" });

    // North Node
    const nn = nodes.northNode;
    const nnCard = h("div", { class: "aw-node-card north" }, [
      h("div", { class: "aw-node-head" }, [
        h("span", { class: "aw-node-glyph", text: "☊" }),
        h("span", { class: "aw-node-name", text: "North Node (Caput Draconis / Rahu)" }),
      ]),
      h("div", { class: "aw-node-pos", text: `${SIGN_GLYPHS[nn.sign]} ${SIGN_NAMES[nn.sign]} ${nn.degree}°` }),
      h("div", { class: "aw-node-desc aw-dim", text: "Destiny Vector: Spiritual aspiration, soul evolution, future growth." }),
    ]);
    wrap.appendChild(nnCard);

    // South Node
    const sn = nodes.southNode;
    const snCard = h("div", { class: "aw-node-card south" }, [
      h("div", { class: "aw-node-head" }, [
        h("span", { class: "aw-node-glyph", text: "☋" }),
        h("span", { class: "aw-node-name", text: "South Node (Cauda Draconis / Ketu)" }),
      ]),
      h("div", { class: "aw-node-pos", text: `${SIGN_GLYPHS[sn.sign]} ${SIGN_NAMES[sn.sign]} ${sn.degree}°` }),
      h("div", { class: "aw-node-desc aw-dim", text: "Karmic Origin: Innate mastery, past wisdom, anchor of power." }),
    ]);
    wrap.appendChild(snCard);

    return wrap;
  }

  _birthLine(chart) {
    const unix = Number(chart.birth_unix);
    if (!unix) return "Birth data unrecorded";
    const d = new Date(unix * 1000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }
  _angle(label, min) {
    const sign = Math.floor((min % 21600) / 1800);
    const deg = Math.floor((min % 1800) / 60);
    return h("div", { class: "aw-pop-angle" }, [
      h("span", { class: "aw-pop-angle-k aw-dim", text: label }),
      h("span", { class: "aw-pop-angle-v", text: `${SIGN_GLYPHS[sign]} ${deg}°` }),
    ]);
  }
  _decanTable(deck) {
    const wrap = h("div", { class: "aw-decan-tbl" });
    wrap.appendChild(h("div", { class: "aw-decan-h aw-dim" }, [
      h("span", { text: "Body" }), h("span", { text: "Sign" }), h("span", { text: "Decan" }),
      h("span", { text: "Ruler" }), h("span", { text: "Card" }), h("span", { text: "Suit" }),
    ]));
    for (const c of deck.filter((c) => !c.is_major).slice(0, 12)) {
      const cap = suitCap(c.suit);
      const isNode = c.role && c.role.includes("node");
      wrap.appendChild(h("div", { class: "aw-decan-r" }, [
        h("span", { text: isNode ? (c.role === "north node" ? "☊ North Node" : "☋ South Node") : (this.PN[c.source_body] || "—") }),
        h("span", { text: SIGN_NAMES[c.sign] || "—" }),
        h("span", { text: `${c.decan || 1}st` }),
        h("span", { text: this.PN[c.decanRuler] || "—" }),
        h("span", { text: c.name || c.title || rankName(c.rank) }),
        h("span", { style: { color: SUIT_COLORS[cap] }, text: `${SUIT_GLYPHS[cap] || ""} ${cap}` }),
      ]));
    }
    return wrap;
  }
  _tarotCard(c) {
    const cap = suitCap(c.suit);
    const isMajor = !!c.is_major || !!c.major;
    const rank = isMajor ? (c.rank || "major") : rankName(c.rank);
    const glyph = c.glyph || SUIT_GLYPHS[cap] || "✦";
    const name = c.name || c.title || (isMajor ? "Major Arcana" : `${rank} of ${cap}`);
    return h("div", {
      class: "aw-card aw-card--" + (c.suit || "wands").toLowerCase() + (isMajor ? " aw-card--major" : "") + (c.inverted ? " aw-card--inv" : ""),
    }, [
      SUIT_ART[cap] && !isMajor
        ? h("img", { class: "aw-card-suit-art", src: SUIT_ART[cap], alt: cap })
        : h("span", { class: "aw-card-glyph", style: { color: c.color || SUIT_COLORS[cap] }, text: glyph }),
      h("div", { class: "aw-card-title", text: name }),
      h("div", { class: "aw-card-sub aw-dim", text: isMajor ? (c.role ? c.role.toUpperCase() : "MAJOR ARCANA") : `${rank} of ${cap}` }),
      h("div", { class: "aw-card-sep" }),
      h("div", { class: "aw-card-foot aw-dim", text: `⚔ ${c.attack || 12} · ♥ ${c.health || 24}` }),
    ]);
  }
}

export default FactionWarInstance;
