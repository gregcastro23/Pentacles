//! The database schema. Public tables stream to every client as the live map;
//! Private tables are readable by the module owner; per-sender views expose
//! only a player's own rows. Clients never write — only reducers do.

use crate::types::*;
use spacetimedb::{Identity, ScheduleAt, Timestamp};
use crate::reducers::{tick_sky, resolve_round, prune_war_history};

// ── Identity & natal chart ────────────────────────────────────────────────

#[spacetimedb::table(accessor = player, public)]
#[derive(Clone)]
pub struct Player {
    #[primary_key]
    pub identity: Identity,
    pub handle: String,
    pub faction: Planet,
    pub deck_seed: u64,
    pub created_at: Timestamp,
    pub last_active: Timestamp,
    /// Tokens won in Word Duels of the Spheres (the Lettered-Arcana reward currency).
    #[default(0u64)]
    pub tokens: u64,
    /// Word duels won (vs a planetary agent) — the ladder.
    #[default(0u32)]
    pub word_wins: u32,
    #[default(None::<String>)]
    pub evm_address: Option<String>,
    #[default(None::<String>)]
    pub solana_pubkey: Option<String>,
}

/// An EVM binding whose holder signed a short-lived EIP-712 proof containing
/// this SpacetimeDB identity. Only the owner-authenticated verifier can write it.
#[spacetimedb::table(accessor = verified_evm_wallet)]
#[derive(Clone)]
pub struct VerifiedEvmWallet {
    #[primary_key]
    pub identity: Identity,
    #[unique]
    pub evm_address: String,
    pub proof_hash: String,
    pub verified_at: Timestamp,
}

/// A Solana binding whose holder signed a short-lived proof containing this
/// SpacetimeDB identity. Verified and bound directly to ctx.sender() in bind_solana_wallet.
#[spacetimedb::table(accessor = verified_solana_wallet, public)]
#[derive(Clone)]
pub struct VerifiedSolanaWallet {
    #[primary_key]
    pub identity: Identity,
    #[unique]
    pub solana_pubkey: String,
    pub proof_hash: String,
    pub verified_at: Timestamp,
}

/// Private birth data; a player reads their own chart through `my_natal_chart`.
#[spacetimedb::table(accessor = natal_chart)]
#[derive(Clone)]
pub struct NatalChart {
    #[primary_key]
    pub identity: Identity,
    pub birth_unix: i64,    // resolved birth instant (UTC seconds)
    pub birth_lat: f64,
    pub birth_lon: f64,
    pub time_known: bool,   // false => solar chart, noon default
    pub placements: Vec<Placement>,
    pub ascendant: u16,     // absolute zodiac arc-minutes (0..21599)
    pub midheaven: u16,
    /// Twelve house cusps in absolute arc-minutes (0..21599); cusp[0]=Asc,
    /// cusp[9]=MC. Derived server-side in `create_player` (authoritative), so the
    /// client may submit it empty — it is always recomputed before persistence.
    #[default(None::<Vec<u16>>)]
    pub house_cusps: Option<Vec<u16>>,
    /// The system `house_cusps` was built under (Placidus, or a Whole-Sign fallback).
    #[default(HouseSystem::WholeSign)]
    pub house_system: HouseSystem,
    /// Signs containing no cusp (Placidus interceptions). Always empty for a
    /// Whole-Sign or time-unknown chart — interception is never claimed without
    /// a trustworthy birth time.
    #[default(None::<Vec<u8>>)]
    pub intercepted_signs: Option<Vec<u8>>,
}

/// PUBLIC chart projection for NPC "historical agent" players only. `natal_chart`
/// is private, so a seeded agent's chart would otherwise be
/// invisible to everyone; this mirrors it (plus a denormalized `handle`) for
/// agents that opt in via `seed_agent_player`. Real players are never written
/// here — their chart stays private. Same shape as NatalChart.
#[spacetimedb::table(accessor = agent_chart, public)]
#[derive(Clone)]
pub struct AgentChart {
    #[primary_key]
    pub identity: Identity,
    pub handle: String,       // denormalized display name (the figure)
    pub birth_unix: i64,
    pub birth_lat: f64,
    pub birth_lon: f64,
    pub time_known: bool,
    pub placements: Vec<Placement>,
    pub ascendant: u16,
    pub midheaven: u16,
    #[default(None::<Vec<u16>>)]
    pub house_cusps: Option<Vec<u16>>,
    #[default(HouseSystem::WholeSign)]
    pub house_system: HouseSystem,
    #[default(None::<Vec<u8>>)]
    pub intercepted_signs: Option<Vec<u8>>,
}

/// Public, versioned rating projection. Only the owner feeder can publish for
/// Identity::from_claims("pentacles:agent", agent_key) with an existing NPC chart.
#[spacetimedb::table(accessor = agent_rating, public)]
#[derive(Clone)]
pub struct AgentRating {
    #[primary_key]
    pub identity: Identity,
    pub agent_key: String,
    pub snapshot_json: String,
    pub observed_at_ms: u64,
    pub received_at_ms: u64,
}

/// A player's 36-decan natal attribution — one row per placement, the raw
/// Golden Dawn Minor-Arcana card for each body by degree. PUBLIC and queryable
/// id-for-id, so any alchm surface (agents site, constellation LP) can read a
/// player's decan cards without touching the private `natal_chart`.
///
/// Distinct from the game `Card` deck: `mint_deck` elevates the chart ruler to
/// an Ace and angular / sign-ruling bodies to courts; this table is the plain
/// astrological truth (always a 2..10 pip). Mirrors the client `decanCard()` in
/// src/alchm-chart/decans.js, which mirrors `pip_rank`/`decan` in chart.rs.
#[spacetimedb::table(accessor = natal_decan, public)]
#[derive(Clone)]
pub struct NatalDecan {
    #[primary_key]
    #[auto_inc]
    pub decan_id: u64,
    #[index(btree)]
    pub owner: Identity,      // indexed: per-player lookups are O(player's placements)
    pub body: Planet,         // the placement this decan card belongs to
    pub sign: u8,             // 0..11 (Aries..Pisces)
    pub decan: u8,            // 0..2 within the sign (0–9° · 10–19° · 20–29°)
    pub abs_decan: u8,        // 0..35 across the wheel (sign*3 + decan) — title key
    pub suit: Suit,           // the sign's triplicity
    pub rank: u8,             // 2..10 — the Minor pip
    pub decan_ruler: Planet,  // Chaldean "face" ruler of the decan
    pub retrograde: bool,     // mirrors the placement
}

#[spacetimedb::table(accessor = player_location)] // private to owner (not public)
#[derive(Clone)]
pub struct PlayerLocation {
    #[primary_key]
    pub identity: Identity,
    pub lat: f64,           // east-positive, like the charts
    pub lon: f64,
    pub updated_at: Timestamp,
}

// ── Cards & inventory ─────────────────────────────────────────────────────

#[spacetimedb::table(accessor = card, public)]
#[derive(Clone)]
pub struct Card {
    #[primary_key]
    #[auto_inc]
    pub card_id: u64,
    #[index(btree)]
    pub owner: Identity, // indexed: per-player lookups are O(player's cards), not O(all cards)
    pub suit: Suit,
    pub rank: u8,        // Minor: 1..14 (Ace..King); Major: the arcana index 0..21
    pub health: u16,
    pub attack: u16,
    pub armour: u16,
    pub cooldown_ms: u16,
    pub source_body: Planet, // which placement minted it
    pub inverted: bool,      // from a retrograde body
    pub is_major: bool,      // a planetary Major Arcana (rank = arcana index)
    pub level: u8,            // combine level; 1 = freshly minted (gentle-plateau bonus)
    pub minted_at: Timestamp, // the sky-moment this card came into being
    /// The card's Scrabble letter (ASCII 'A'..'Z'), drawn from the 98-tile bag by id.
    /// Your collection's letters are your rack in Word Duels. 0 = unlettered (legacy
    /// rows minted before the Lettered Arcana; they simply contribute no tiles).
    #[default(0u8)]
    pub letter: u8,
}

#[spacetimedb::table(accessor = deck_slot, public)]
#[derive(Clone)]
pub struct DeckSlot {
    #[primary_key]
    #[auto_inc]
    pub slot_id: u64,
    #[index(btree)]
    pub owner: Identity,
    #[index(btree)]
    pub card_id: u64,
    #[index(btree)]
    pub loadout: Loadout, // indexed: sentinel sweeps touch only Defense slots, not every slot
}

/// A two-sided card trade: both parties stake card_ids and must confirm before
/// ownership swaps. Public so both clients can watch it resolve.
#[spacetimedb::table(accessor = trade, public)]
#[derive(Clone)]
pub struct Trade {
    #[primary_key]
    #[auto_inc]
    pub trade_id: u64,
    #[index(btree)]
    pub proposer: Identity,
    #[index(btree)]
    pub partner: Identity,
    pub offer: Vec<u64>,      // proposer's staked card_ids
    pub request: Vec<u64>,    // partner's staked card_ids
    pub proposer_ok: bool,
    pub partner_ok: bool,
    pub state: TradeState,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

// ── Global map state ──────────────────────────────────────────────────────

#[spacetimedb::table(accessor = zone, public)]
#[derive(Clone)]
pub struct Zone {
    #[primary_key]
    pub zone_id: u8,          // 0..10 (0-4 house, 5-9 spire, 10 crown)
    pub kind: ZoneKind,
    pub owner: Option<Planet>, // None = neutral
    pub control: i32,          // -1000..+1000 tug-of-war meter
    pub updated_at: Timestamp,
    #[default(false)]
    pub in_flux: bool,
    #[default(0u8)]
    pub flux_level: u8,        // 0..100 intensity of flux
    #[default(None::<u16>)]
    pub flux_constellation: Option<u16>, // Constellation driving the flux
    #[default(None::<Identity>)]
    pub flux_triggered_by: Option<Identity>, // Historical agent or system identity
    #[default(None::<Timestamp>)]
    pub flux_expires_at: Option<Timestamp>,
}

// ── The War Table (multi-seat zone melee) ──────────────────────────────────
//
// One table per zone per round. The feeder daemon opens a round, plays it with
// the shared JS trick engine, and submits the result; both writes are owner-gated
// (the `report_service_health` trusted-bridge pattern). Humans only ever touch
// the queue, which is player-callable and gated by `can_access_zone`.
//
// These tables are ADDITIVE — SpacetimeDB 2.x cannot rename or drop a column,
// but a new table is a compatible update. Nothing here touches an existing row.

/// One melee at one zone for one round. `seat_count` is 2..6 — the factions that
/// mustered a champion there, capped at the six highest claims.
#[spacetimedb::table(accessor = melee_table, public)]
#[derive(Clone)]
pub struct MeleeTable {
    #[primary_key]
    #[auto_inc]
    pub table_id: u64,
    #[index(btree)]
    pub zone_id: u8, // indexed: the UI and `agent_war` both ask "did this zone run?"
    pub round_index: u64,
    pub trump_suit: Suit, // the zone's element — SIGN_SUITS[zone_id % 12]
    /// Indexed so `tick_sky` and the live checks read only Mustering/Seated tables
    /// instead of every table ever opened. (Adding an index is a compatible publish.)
    #[index(btree)]
    pub state: MeleeState,
    pub seat_count: u8,
    pub ladder_raw: String, // JSON-encoded frozen Arcana Ladder {"0": 50, ...}
    /// Indexed for the backlog drain in `prune_war_history`, which walks history in
    /// narrow `opened_at` windows so no single call copies the whole backlog.
    #[index(btree)]
    pub opened_at: Timestamp,
    pub resolved_at: Option<Timestamp>,
}

/// One play of a card into a trick at a War Table.
#[spacetimedb::table(accessor = melee_play, public)]
#[derive(Clone)]
pub struct MeleePlay {
    #[primary_key]
    #[auto_inc]
    pub play_id: u64,
    #[index(btree)]
    pub table_id: u64,
    pub trick_number: u8,
    pub seat_id: u64,
    pub card_id: u64,
    pub is_major: bool,
    pub rank: u8,
    pub suit: Suit,
    pub played_at: Timestamp,
}

/// One seat at a table: a faction, and whoever is playing it this round. An agent
/// champion holds the seat until a queued human of that faction claims it.
#[spacetimedb::table(accessor = melee_seat, public)]
#[derive(Clone)]
pub struct MeleeSeat {
    #[primary_key]
    #[auto_inc]
    pub seat_id: u64,
    #[index(btree)]
    pub table_id: u64, // indexed: settlement reads only its own table's seats
    #[index(btree)]
    pub occupant: Identity, // indexed: "am I seated anywhere?" without a full scan
    pub faction: Planet,
    pub is_human: bool,
    pub claim: u16,        // the Zone Claim that won this seat
    pub counters: u16,     // trick counters harvested
    pub melds_value: u16,  // melds declared before trick 1
    pub score: u16,        // counters + melds + the final-trick 10
}

/// A human waiting for their faction's seat at a zone. One row per player: you
/// queue for one zone at a time, and the row is consumed when you are seated.
#[spacetimedb::table(accessor = melee_queue, public)]
#[derive(Clone)]
pub struct MeleeQueue {
    #[primary_key]
    pub identity: Identity,
    #[index(btree)]
    pub zone_id: u8,
    pub faction: Planet,
    pub queued_at: Timestamp,
}

/// One card dealt to one seat, and whether it has been spent.
///
/// This is what makes the module the referee rather than the scorekeeper: until
/// hands lived on chain, `play_melee_card` could only ask "does the sender own
/// this card?", so a player could spend any card in their collection, twice, in
/// any order. Now legality is checked against the twelve they were actually
/// dealt, by the same rules the AI seats play under.
///
/// PRIVATE. A seated human reads their own cards through the per-sender
/// `my_melee_hand` view (reducers.rs), which is the supported 2.x way to expose
/// a private table row-by-row; nobody else can see a hand. Rows are deleted when
/// the table settles — a spent hand has no reader left.
#[spacetimedb::table(accessor = melee_hand)] // private to table/match (not public)
#[derive(Clone)]
pub struct MeleeHand {
    #[primary_key]
    #[auto_inc]
    pub hand_id: u64,
    #[index(btree)]
    pub table_id: u64, // indexed: the referee reads one table's hands per play
    #[index(btree)]
    pub seat_id: u64,  // indexed: legality reads exactly one seat's hand
    pub card_id: u64,
    pub suit: Suit,
    pub rank: u8,
    pub is_major: bool,
    pub inverted: bool,
    pub played: bool,
}

/// One authoritative request for ASOL to choose an NPC seat's next card.
///
/// Pentacles computes and publishes the legal card IDs. The owner-authenticated
/// ASOL worker may answer with one of them before `expires_at`; otherwise the
/// scheduled sky tick applies the existing deterministic archetype fallback.
/// Rows remain as a compact audit trail of whether ASOL or the fallback acted.
#[spacetimedb::table(accessor = agent_melee_turn, public)]
#[derive(Clone)]
pub struct AgentMeleeTurn {
    #[primary_key]
    #[auto_inc]
    pub turn_id: u64,
    #[index(btree)]
    pub table_id: u64,
    #[index(btree)]
    pub seat_id: u64,
    #[index(btree)]
    pub occupant: Identity,
    pub trick_number: u8,
    pub legal_card_ids: Vec<u64>,
    /// Indexed: the 1-day retention is one range delete in `prune_war_history`
    /// (it used to be a full scan inside `tick_sky`).
    #[index(btree)]
    pub requested_at: Timestamp,
    pub expires_at: Timestamp,
    pub selected_card_id: Option<u64>,
    pub answered_at: Option<Timestamp>,
    pub resolved_at: Option<Timestamp>,
    pub fallback_used: bool,
}

/// One resolved trick: who led, who took it, and what it was worth.
///
/// The module writes this as each trick closes, so the client can animate a
/// finished trick from state rather than guessing at it from `melee_play`
/// ordering, and so a settled table can be audited trick by trick.
#[spacetimedb::table(accessor = melee_trick, public)]
#[derive(Clone)]
pub struct MeleeTrick {
    #[primary_key]
    #[auto_inc]
    pub trick_id: u64,
    #[index(btree)]
    pub table_id: u64,
    pub trick_number: u8,
    pub leader_seat: u64,
    /// None when a Major was led — no minor suit was in play.
    pub led_suit: Option<Suit>,
    pub winner_seat: u64,
    pub counters: u16,
    /// The seat that played the Excuse, which keeps its own Honour.
    pub excuse_seat: Option<u64>,
    pub resolved_at: Timestamp,
}

/// An agent that held a seat last round. Rest makes the 71-agent roster visibly
/// cycle instead of the same eleven playing forever — but it is ROSTER-RELATIVE
/// and waived for thin factions, so Neptune's two agents never vanish from the war.
#[spacetimedb::table(accessor = agent_rest, public)]
#[derive(Clone)]
pub struct AgentRest {
    #[primary_key]
    pub identity: Identity,
    pub rested_at_round: u64,
}

// ── War results: what a settled table leaves behind ─────────────────────────
//
// The raw War Table rows above are play-by-play: ~160 rows per table, useful for
// the minutes a table is live and worthless after. They are pruned a few minutes
// after settle (`prune_war_history`). What survives is written here, in the same
// transaction as the settle, so nothing is ever recorded that did not happen:
//
//   melee_result         one row per settled table           (kept 7 days)
//   melee_career         per-occupant lifetime totals         (permanent)
//   faction_war_standing per-faction decan points + crowns    (permanent, 10 rows)
//   war_epoch            decan and season champions           (permanent, append-only)
//   war_state            the war's own clock + prune cursors  (singleton)
//
// All of these are NEW tables, which publish as a compatible update. SpacetimeDB
// 2.x cannot add a column to an existing table without disconnecting every client.

/// The outcome of one settled War Table. Written by `melee_settle` (and the legacy
/// `submit_melee_result` path), never by a feeder. Kept 7 days; long-term value
/// lives in the aggregates below.
#[spacetimedb::table(
    accessor = melee_result,
    public,
    index(accessor = zone_resolved, btree(columns = [zone_id, resolved_at]))
)]
#[derive(Clone)]
pub struct MeleeResult {
    #[primary_key]
    pub table_id: u64, // 1:1 with the melee_table row it summarises
    pub zone_id: u8,
    pub round_index: u64,
    pub opened_at: Timestamp,
    #[index(btree)]
    pub resolved_at: Timestamp, // indexed: retention is one range delete
    pub trump_suit: Suit,
    /// The Sun's decan (0..35) at settle, from the ephemeris Sun's true ecliptic
    /// longitude. None when the feeder has not pushed a Sun row yet.
    pub decan_id: Option<u8>,
    pub seat_count: u8,
    pub tricks_played: u8,
    /// True when the module played the tricks itself; false for a feeder report.
    pub refereed: bool,
    /// Nobody played: no trick resolved, or every seat scored zero (e.g. agents
    /// whose decks dealt no cards, or a long-stalled table voided on cleanup).
    /// A void table moves no control, pays no ESMS and counts as no one's win;
    /// the `winner_*` fields then just name seat 0 and should be ignored.
    pub is_void: bool,
    /// The seat `melee_control_deltas` paid the winner's bonus — the same seat the
    /// ESMS yield and the career win go to.
    pub winner_seat_id: u64,
    pub winner_faction: Planet,
    pub winner_occupant: Identity,
    pub winner_is_human: bool,
    pub winner_handle: String,
    pub winning_score: u16,
    /// The winner's control share (also inside `seats`, repeated here so a plain
    /// SQL reader never has to decode the nested struct array).
    pub winner_control_delta: i32,
    pub seats: Vec<MeleeSeatOutcome>,
    pub zone_owner_before: Option<Planet>,
    pub zone_control_before: i32,
    pub zone_owner_after: Option<Planet>,
    pub zone_control_after: i32,
    /// The winner took the zone from a RIVAL faction in this settle (claiming a
    /// neutral zone does not count). Control moves as one net push by the winner
    /// (`melee_net_push`), so seat order cannot change who ends up holding it.
    pub captured: bool,
    pub flux_active: bool,
    /// Nominal ESMS allocated to the winner, 10^4 fixed point (0 when none).
    /// `melee_reward` records exact pool credit after rounding and saturation.
    pub winner_esms: u32,
    /// External-agent (ASOL) card handoffs at this table, and how many of those
    /// timed out into the deterministic fallback.
    pub agent_turns: u16,
    pub fallback_turns: u16,
}

/// One immutable public recording per settled table, retained for seven days.
/// Clients subscribe to the small index below and fetch this payload by table_id.
#[spacetimedb::table(accessor = melee_replay, public)]
#[derive(Clone)]
pub struct MeleeReplay {
    #[primary_key]
    pub table_id: u64,
    pub zone_id: u8,
    #[index(btree)]
    pub resolved_at: Timestamp,
    pub replay_json: String,
}

/// The newest thirty result summaries at one zone. Older seven-day recordings
/// remain addressable by table_id without streaming every retained card log.
#[spacetimedb::table(accessor = melee_replay_index, public)]
#[derive(Clone)]
pub struct MeleeReplayIndex {
    #[primary_key]
    pub zone_id: u8,
    pub matches_json: String,
}

/// Immutable four-axis allocation and actual game-pool credit for one match.
/// The JSON uses named token axes in displayed ESMS units; retained seven days.
#[spacetimedb::table(accessor = melee_reward, public)]
#[derive(Clone)]
pub struct MeleeReward {
    #[primary_key]
    pub table_id: u64,
    #[index(btree)]
    pub resolved_at: Timestamp,
    pub reward_json: String,
}

/// Lifetime War Table record per occupant — humans and historical agents alike.
/// Replaces scanning every `melee_seat` row ever written.
#[spacetimedb::table(accessor = melee_career, public)]
#[derive(Clone)]
pub struct MeleeCareer {
    #[primary_key]
    pub identity: Identity,
    pub handle: String,
    pub faction: Planet,  // as of the last table played
    pub is_human: bool,   // as of the last table played
    pub tables_played: u32,
    pub wins: u32,
    pub total_score: u64,
    pub total_counters: u64,
    pub total_melds: u64,
    pub tricks_won: u32,
    pub best_score: u16,
    pub zones_captured: u32,
    pub esms_earned: u64, // 10^4 fixed point, from War Table wins only
    pub last_table_id: u64,
    pub last_score: u16,
    pub last_counters: u16,
    pub last_melds: u16,
    pub last_played_at: Timestamp,
}

/// Running per-faction War Table tally. Keyed by `Planet::idx()` rather than the
/// enum itself (enum primary keys trip the TS codegen — see patch-bindings.mjs).
#[spacetimedb::table(accessor = faction_war_standing, public)]
#[derive(Clone)]
pub struct FactionWarStanding {
    #[primary_key]
    pub faction_idx: u8,
    pub faction: Planet,
    /// Points this decan: a won table's score, +50 when it captured the zone.
    pub decan_points: u64,
    pub decan_tables_won: u32,
    pub lifetime_points: u64,
    pub tables_played: u32,
    pub tables_won: u32,
    pub zones_captured: u32,
    pub decan_crowns: u32,
    pub season_crowns: u32,
    pub updated_at: Timestamp,
}

/// One concluded decan (≈10 days of the Sun) or Great Wheel season (360 sky
/// ticks ≈ one hour). Append-only and small: the war's permanent history.
#[spacetimedb::table(accessor = war_epoch, public)]
#[derive(Clone)]
pub struct WarEpoch {
    #[primary_key]
    #[auto_inc]
    pub epoch_id: u64,
    pub kind: WarEpochKind,
    /// `kind == Decan`, as a bool because SQL cannot filter an enum column:
    /// readers ask `WHERE is_decan = true` for the 36-a-year decan history
    /// without paging through the hourly seasons.
    #[index(btree)]
    pub is_decan: bool,
    pub decan_id: Option<u8>,      // Decan only
    pub season_number: Option<u64>, // Season only
    /// None = no contest (nobody scored).
    pub champion: Option<Planet>,
    pub champion_score: u64,
    /// Ten entries by `Planet::idx()`: decan points, or season zone weight
    /// (House 1, Spire 2, Crown 3).
    pub standings: Vec<u64>,
    pub tables_settled: u32,
    pub started_at: Timestamp,
    pub settled_at: Timestamp,
}

/// Singleton (id = 0): the war's public clock. A new table rather than new
/// `game_config` columns, which would be a breaking publish. Written only when
/// one of these fields changes (the prune cursors live in `war_prune_state`).
#[spacetimedb::table(accessor = war_state, public)]
#[derive(Clone)]
pub struct WarState {
    #[primary_key]
    pub id: u8,
    /// The decan War Table points are being credited to (0..35).
    pub current_decan: Option<u8>,
    pub decan_started_at: Timestamp,
    pub decan_tables: u32,
    pub season_number: u64,
    pub season_started_at: Timestamp,
    pub season_tables: u32,
    /// Highest round_index any table has opened with — the feeder resumes from
    /// here after a restart instead of from 1.
    pub last_round_index: u64,
    /// A Sun reading that is not the next decan (a bad push, or the far side of
    /// a feeder outage). The clock only re-anchors to it once the same reading
    /// has held for `DECAN_REANCHOR_CONFIRM_SECS`; one stray push changes nothing.
    pub pending_decan: Option<u8>,
    pub pending_since: Timestamp,
}

/// Private singleton (id = 0): where `prune_war_history` has got to.
#[spacetimedb::table(accessor = war_prune_state)]
#[derive(Clone)]
pub struct WarPruneState {
    #[primary_key]
    pub id: u8,
    /// Lower edge of the next `opened_at` window the melee backlog drain reads.
    pub melee_prune_cursor: Timestamp,
    pub melee_backlog_drained: bool,
    /// Lower edge of the next window of faction-agent raids to expire.
    pub battle_prune_cursor: Timestamp,
}

/// Schedule table for `prune_war_history`. Pruning runs in its own reducer so a
/// heavy prune can never roll back `tick_sky`. Seeded by `tick_sky` when empty,
/// because `init` does not re-run on a module update.
#[spacetimedb::table(accessor = war_prune_timer, scheduled(prune_war_history))]
#[derive(Clone)]
pub struct WarPruneTimer {
    #[primary_key]
    #[auto_inc]
    pub scheduled_id: u64,
    pub scheduled_at: ScheduleAt,
}

/// Verified AR camera capture of a constellation by a human player.
/// Grants a temporary 4x Meta Advantage multiplier in that constellation's zone,
/// and awards high-precision astronomical telemetry data and ESMS tokens.
#[spacetimedb::table(accessor = ar_constellation_capture)] // private to player (not public)
#[derive(Clone)]
pub struct ArConstellationCapture {
    #[primary_key]
    #[auto_inc]
    pub capture_id: u64,
    #[index(btree)]
    pub player: Identity,
    pub constellation_id: u16,
    pub zone_id: u8,
    pub precision_score: u8, // 0..100 alignment score from AR camera sensors
    #[default(0u32)]
    pub azimuth_deg: u32,    // Device compass heading in arc-degrees
    #[default(0i32)]
    pub altitude_deg: i32,   // Device tilt angle in arc-degrees
    #[default(0u64)]
    pub tokens_harvested: u64, // Word/ESMS tokens awarded for camera alignment precision
    pub captured_at: Timestamp,
    pub expires_at: Timestamp,
}

/// Player 3D Volumetric Depth and Environment Tracking State (Indoor vs Outdoor).
#[spacetimedb::table(accessor = seeker_state)] // private to player (not public)
#[derive(Clone)]
pub struct SeekerState {
    #[primary_key]
    pub player: Identity,
    pub is_indoor: bool,     // True if indoor (volumetric spatial deep dive), False if outdoor (optical sky harvest)
    pub x: f64,              // 3D Cartesian X coordinate in parsecs
    pub y: f64,              // 3D Cartesian Y coordinate in parsecs
    pub z: f64,              // 3D Cartesian Z coordinate / Depth in parsecs
    pub active_layer: u8,    // 1: Ephemeris, 2: Bound, 3: Arm, 4: Deep Field
    pub last_updated: Timestamp,
}

/// Encrypted Deep Space Cache Nodes seeded in volumetric Cartesian 3D space.
#[spacetimedb::table(accessor = deep_space_cache)] // private to prevent coordinate scraping (not public)
#[derive(Clone)]
pub struct DeepSpaceCache {
    #[primary_key]
    #[auto_inc]
    pub cache_id: u64,
    pub center_x: f64,
    pub center_y: f64,
    pub center_z: f64,
    pub esms_yield: u32,
    pub encryption_status: u8, // 0..100%
    pub active_seekers: u32,   // Number of players currently anchored to this cache
    pub created_at: Timestamp,
}

/// Per-player Deep Space Cache claim records preventing duplicate yield farming.
#[spacetimedb::table(accessor = deep_space_claim)] // private (not public)
#[derive(Clone)]
pub struct DeepSpaceClaim {
    #[primary_key]
    #[auto_inc]
    pub claim_id: u64,
    #[index(btree)]
    pub cache_id: u64,
    #[index(btree)]
    pub player: Identity,
    pub claimed_at: Timestamp,
}

/// Per-player action cooldown tracker preventing automated script spam.
#[spacetimedb::table(accessor = player_action_cooldown)] // private (not public)
#[derive(Clone)]
pub struct PlayerActionCooldown {
    #[primary_key]
    pub key: String, // format: "{identity}:{action}"
    pub last_executed_at: Timestamp,
}




#[spacetimedb::table(accessor = star_node, public)]
#[derive(Clone)]
pub struct StarNode {
    #[primary_key]
    pub hip_id: u32,          // Hipparcos catalogue id
    pub name: String,
    pub ra: f64,              // equatorial — projected client-side
    pub dec: f64,
    pub magnitude: f32,       // -> node weight (brighter = worth more)
    pub constellation: String, // e.g. "Orion", "Canis Major"
    pub zodiac_sign: String,   // e.g. "Gemini", "Aries"
    pub ecliptic_deg: u8,      // 0..29°
    pub ecliptic_min: u8,      // 0..59'
    pub ecliptic_sec: u8,      // 0..59"
    pub refracted_alt: f32,    // live apparent altitude on horizon
    pub azimuth: f32,          // live azimuth heading (0..360°)
    pub horizon_state: String, // ON_HORIZON_BAND | ABOVE_HORIZON | BELOW_HORIZON
    pub held_by: Option<Planet>,
    pub region_hint: u8,      // cached current zone at the last server tick
}

/// Real-time ephemeris — one row per body, fed by `push_ephemeris`.
#[spacetimedb::table(accessor = ephemeris, public)]
#[derive(Clone)]
pub struct Ephemeris {
    #[primary_key]
    pub body: Planet,
    pub ra: f64,
    pub dec: f64,
    pub transiting_zone: u8,  // drives the transit capture buff
    pub tick: Timestamp,
    /// moving retrograde in the live sky → inverts a drafted card
    #[default(false)]
    pub retrograde: bool,
}

// ── Coordination ──────────────────────────────────────────────────────────

/// `agent_war` writes up to ten of these every tick, so retention is two-tier:
/// faction-agent raids keep an hour (via `battle_attacker_at`), everything keeps a
/// week (via `created_at`). Both are range deletes — no full-table prune scan.
#[spacetimedb::table(
    accessor = battle,
    public,
    index(accessor = battle_attacker_at, btree(columns = [attacker, created_at]))
)]
#[derive(Clone)]
pub struct Battle {
    #[primary_key]
    #[auto_inc]
    pub battle_id: u64,
    pub star_id: u32,
    pub attacker: Identity,
    pub won: bool,
    pub attacker_score: u32,
    pub defense_rating: u32,
    #[index(btree)]
    pub created_at: Timestamp,
}

/// Singleton (id = 0). Captures the module owner for authz + the season marker.
#[spacetimedb::table(accessor = game_config, public)]
#[derive(Clone)]
pub struct GameConfig {
    #[primary_key]
    pub id: u8,
    pub owner: Identity,
    pub season_degree: u16,   // the Great Wheel ingress marker, 0..359
    pub ascendant_degree: u16, // live world ascendant clock, 0..359
    pub seeded: bool,
    /// How far into `catalog::STARS` seeding has progressed. `init` seeds the
    /// brightest batch; `tick_sky` backfills the rest of the naked-eye sky in
    /// gentle batches (and an already-published module catches up the same way
    /// after an upgrade — `#[default]` keeps the publish non-destructive).
    #[default(0u32)]
    pub star_seed_cursor: u32,
    /// Whether the constellation-pool catalogue has been seeded. `init` seeds it;
    /// `tick_sky` backfills after an upgrade. `#[default]` keeps publishes non-destructive.
    #[default(false)]
    pub constellations_seeded: bool,
}

/// Live-PvP matchmaking intents, drained by `enqueue_duel`.
#[spacetimedb::table(accessor = duel_queue, public)]
#[derive(Clone)]
pub struct DuelQueue {
    #[primary_key]
    #[auto_inc]
    pub ticket_id: u64,
    #[index(btree)]
    pub zone_id: u8, // indexed: matchmaking probes only this zone's tickets
    pub seeker: Identity,
    pub enqueued_at: Timestamp,
}

/// A live 3-lane duel between two players contesting a zone.
#[spacetimedb::table(accessor = duel, public)]
#[derive(Clone)]
pub struct Duel {
    #[primary_key]
    #[auto_inc]
    pub duel_id: u64,
    pub zone_id: u8,
    pub player_a: Identity,
    pub player_b: Identity,
    pub faction_a: Planet,
    pub faction_b: Planet,
    pub a_cards: Vec<u64>, // 3 entries, one card per lane (0 = unset)
    pub b_cards: Vec<u64>,
    pub a_committed: bool,
    pub b_committed: bool,
    pub state: DuelState,
    pub lanes_a: u8,
    pub lanes_b: u8,
    pub winner: Option<Identity>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

// ── Oracle (Claude companion) ───────────────────────────────────────────────

/// A player's question for the Oracle. The companion service watches these,
/// asks Claude, and answers via `answer_oracle`. `context` is a derived
/// chart/state summary — never birth data.
///
/// Private, so only the module owner (the companion service) can read it. The
/// asker reads their own rows through the `my_oracle_request` view.
#[spacetimedb::table(accessor = oracle_request)]
#[derive(Clone)]
pub struct OracleRequest {
    #[primary_key]
    #[auto_inc]
    pub request_id: u64,
    #[index(btree)] // views read through indexes only
    pub asker: Identity,
    pub question: String,
    pub context: String,   // derived summary the client attaches; no private birth data
    pub cacheable: bool,   // rules/lore (cacheable) vs live strategy (not)
    pub qhash: u64,        // normalized-question hash, for the answer cache
    pub answered: bool,
    pub created_at: Timestamp,
}

/// The Oracle's answer to a request (1:1 by request_id). Private; the asker
/// reads their own replies through the `my_oracle_reply` view.
#[spacetimedb::table(accessor = oracle_reply)]
#[derive(Clone)]
pub struct OracleReply {
    #[primary_key]
    pub request_id: u64,
    #[index(btree)] // views read through indexes only
    pub asker: Identity,
    pub text: String,
    pub model: String,     // which tier answered: "haiku", "sonnet", or "cache"
    pub created_at: Timestamp,
}

/// Cache of generic Q&A (rules/lore), keyed by normalized-question hash, so a
/// repeated question is answered instantly without troubling Claude.
#[spacetimedb::table(accessor = oracle_cache, public)]
#[derive(Clone)]
pub struct OracleCache {
    #[primary_key]
    pub qhash: u64,
    pub question: String,
    pub text: String,
    pub model: String,
    pub created_at: Timestamp,
}

/// Per-player Oracle rate state, backing the ask cooldown (private).
#[spacetimedb::table(accessor = oracle_rate)]
#[derive(Clone)]
pub struct OracleRate {
    #[primary_key]
    pub identity: Identity,
    pub last_at: Timestamp,
    pub count: u32,
}

// ── Word Duels of the Spheres (the Lettered Arcana) ─────────────────────────

/// A completed word duel: the player's Word of Power vs a planetary agent's best
/// word, the token reward, and the verdict. Public so clients can show the result
/// and a token/word-win ladder.
#[spacetimedb::table(accessor = word_duel, public)]
#[derive(Clone)]
pub struct WordDuel {
    #[primary_key]
    #[auto_inc]
    pub duel_id: u64,
    #[index(btree)]
    pub player: Identity,
    pub opponent: Planet,     // the planetary agent the player challenged
    pub player_word: String,
    pub player_score: u32,
    pub agent_word: String,   // the agent's best word (empty if its rack made none)
    pub agent_score: u32,
    pub won: bool,            // player_score >= agent_score
    pub tokens_awarded: u64,
    pub created_at: Timestamp,
    #[default(None::<String>)]
    pub agent_rationale: Option<String>, // characterful explanation
}

/// Per-player word-duel rate state, backing the duel cooldown (private). Stops token
/// farming by re-casting the same word in a tight loop.
#[spacetimedb::table(accessor = word_rate)]
#[derive(Clone)]
pub struct WordRate {
    #[primary_key]
    pub identity: Identity,
    pub last_at: Timestamp,
    pub plays: u32,
}

#[spacetimedb::table(accessor = duel_challenge, public)]
#[derive(Clone)]
pub struct DuelChallenge {
    #[primary_key]
    #[auto_inc]
    pub challenge_id: u64,
    #[index(btree)]
    pub player: Identity,
    pub opponent: Planet,
    pub player_word: String,
    pub player_score: u32,
    pub agent_rack: String,  // e.g. "AEIONRS"
    pub candidates: String,  // JSON string array of valid words
    pub answered: bool,
    pub created_at: Timestamp,
}

// ── The Ascendant clock (per-round re-draft) ────────────────────────────────

/// Per-player round bookkeeping for the Ascendant clock: which round we're on, plus
/// the live battle tally that decides this round's success (won ≥1 battle → a draft).
/// Public so a client can show the round counter and react to a fresh draft.
#[spacetimedb::table(accessor = round_state, public)]
#[derive(Clone)]
pub struct RoundState {
    #[primary_key]
    pub identity: Identity,
    pub round_index: u64,        // monotonically increasing; seeds the deterministic draft
    pub wins: u32,               // battles won since the last resolution
    pub fights: u32,             // battles fought since the last resolution
    pub last_resolved_at: Timestamp,
}

/// Per-player Ascendant clock: one self-re-arming row per player, fired by
/// `resolve_round` at an interval that lengthens as the deck grows past 25 cards.
/// One-shot `Time` schedules let each fire recompute the next interval from deck size.
#[spacetimedb::table(accessor = round_timer, scheduled(resolve_round))]
#[derive(Clone)]
pub struct RoundTimer {
    #[primary_key]
    #[auto_inc]
    pub scheduled_id: u64,
    #[index(btree)]
    pub player: Identity, // indexed: re-register clears one player's clocks, not a full scan
    pub scheduled_at: ScheduleAt,
}

// ── Scheduled tick ────────────────────────────────────────────────────────

/// Schedule table: SpacetimeDB calls `tick_sky` per row at the cadence below.
#[spacetimedb::table(accessor = sky_tick_timer, scheduled(tick_sky))]
#[derive(Clone)]
pub struct SkyTickTimer {
    #[primary_key]
    #[auto_inc]
    pub scheduled_id: u64,
    pub scheduled_at: ScheduleAt,
}

// ── Constellation liquidity pools (the Web3 sky DEX) ────────────────────────
//
// Each real constellation is a constant-product AMM pool over a *pair* of ESMS
// elements (0=Spirit,1=Essence,2=Matter,3=Substance). The pair, fee and member
// set are frozen properties baked at generation time (see constellations.rs);
// only *visibility* changes minute to minute. A pool may be traced/seeded/swapped
// only while ≥ `visible_threshold` of its stars are above the trader's horizon —
// the same hard horizon gate `resolve_star_battle` uses for star strikes.

/// A constellation pool's frozen metadata, seeded from `constellations::CONSTELLATIONS`.
#[spacetimedb::table(accessor = constellation, public)]
#[derive(Clone)]
pub struct Constellation {
    #[primary_key]
    pub constellation_id: u16,
    pub abbr: String,            // IAU 3-letter (e.g. "Ori")
    pub name: String,            // display name (e.g. "Orion")
    pub elem_a: u8,              // ESMS id of the pool's first token
    pub elem_b: u8,              // ESMS id of the pool's second token
    pub degenerate: bool,        // true => single-element figure paired with its opposite
    pub fee_bps: u16,            // swap fee tier (brighter/bigger figures trade cheaper)
    pub member_count: u16,
    pub visible_threshold: u16,  // min member stars above MIN_ALT to trade the pool
}

/// One member star of a constellation figure (indexed for per-figure visibility sweeps).
#[spacetimedb::table(accessor = constellation_star, public)]
#[derive(Clone)]
pub struct ConstellationStar {
    #[primary_key]
    #[auto_inc]
    pub id: u64,
    #[index(btree)]
    pub constellation_id: u16,
    pub hip_id: u32,
}

/// One stick-figure line segment of a constellation (a HIP-id pair), for the
/// client to draw and the data model to expose.
#[spacetimedb::table(accessor = constellation_line, public)]
#[derive(Clone)]
pub struct ConstellationLine {
    #[primary_key]
    #[auto_inc]
    pub id: u64,
    #[index(btree)]
    pub constellation_id: u16,
    pub hip_a: u32,
    pub hip_b: u32,
}

/// A trader's request to trace a constellation right now. The reducer
/// `trace_constellation` only inserts this once it has authoritatively confirmed
/// the figure is risen over the trader's location. The attestor service watches
/// for `attested == false` rows, re-verifies, signs the EIP-712 attestation, and
/// writes a `trace_attestation`. Private; the trader reads their own requests
/// through `my_trace_intent`.
#[spacetimedb::table(accessor = trace_intent)]
#[derive(Clone)]
pub struct TraceIntent {
    #[primary_key]
    #[auto_inc]
    pub intent_id: u64,
    #[index(btree)]
    pub trader: Identity,     // the SpacetimeDB player who traced
    pub evm_address: String,  // their EVM wallet (0x-hex) — the on-chain attestation subject
    pub constellation_id: u16,
    pub visible_stars: u16,   // member stars above the horizon at request time
    pub attested: bool,       // flipped true once the attestor has signed
    pub created_at: Timestamp,
    #[default(None::<String>)]
    pub solana_pubkey: Option<String>, // their Solana wallet (base58)
}

/// The signed VisibilityAttestation for Solana horizon proofs.
/// Written by the attestor service (owner-gated `answer_trace`). Private; the
/// trader reads their own proofs through `my_trace_attestation`.
#[spacetimedb::table(accessor = trace_attestation)]
#[derive(Clone)]
pub struct TraceAttestation {
    #[primary_key]
    pub intent_id: u64,       // 1:1 with the trace_intent it answers
    #[index(btree)]
    pub trader: Identity,
    pub constellation_id: u16,
    pub region_commit: String, // 0x-hex bytes32 or base58 commit
    pub visible_stars: u8,
    pub nonce: u64,            // trader sequence nonce
    pub deadline: u64,         // unix seconds; rejected after this
    pub signature: String,     // Solana ed25519 signature
    pub created_at: Timestamp,
}

// ── Constellation resolution: "mint blocks by adding stars" ─────────────────
// A constellation's resolution rises as members are added at runtime via
// `add_star_to_constellation`. Each added star mints a ConstellationBlock — the
// authoritative trophy of raising a figure's resolution (optionally stamped with
// the on-chain ConstellationDeed block when the richer pool is later seeded).

/// Per-constellation runtime resolution state (one row per figure).
#[spacetimedb::table(accessor = constellation_resolution, public)]
#[derive(Clone)]
pub struct ConstellationResolution {
    #[primary_key]
    pub constellation_id: u16,
    pub baseline_members: u16,  // member_count at seed time
    pub added_members: u16,     // stars added at runtime
    pub resolution_level: u16,  // = added_members / STARS_PER_BLOCK
    pub updated_at: Timestamp,
}

/// One minted block: a star added to a figure, raising its resolution. Append-only.
#[spacetimedb::table(accessor = constellation_block, public)]
#[derive(Clone)]
pub struct ConstellationBlock {
    #[primary_key]
    #[auto_inc]
    pub block_id: u64,
    #[index(btree)]
    pub constellation_id: u16,
    pub minter: Identity,
    pub hip_id: u32,            // the star that was added
    pub level_after: u16,
    #[default(None::<u64>)]
    pub onchain_block: Option<u64>, // ConstellationDeed.mintedAtBlock, if seeded on-chain
    pub created_at: Timestamp,
}

// ── Star agents: bright catalogue stars promoted to interactive agents ───────

/// A bright catalogue star promoted to an agent (chat + jings), keyed by the same
/// hip_id as its StarNode — no new identity space, no Planet-enum growth.
#[spacetimedb::table(accessor = star_agent, public)]
#[derive(Clone)]
pub struct StarAgent {
    #[primary_key]
    pub hip_id: u32,           // 1:1 with star_node
    pub display_name: String,  // "Sirius", "Vega", "Polaris" …
    pub element: u8,           // dominant ESMS id 0..3
    pub composition: Vec<u16>, // [fire,water,earth,air] % for the Jing ≥30 gate
    pub specialty: String,     // flavour for the chat voice
    pub active: bool,
}

// ── Comets: a category of their own (NOT planets) ───────────────────────────
// Chiron is classified as both a minor planet AND a comet (95P/Chiron), so it
// joins as the game's first comet — its own kind, kept out of the ten-faction
// `Planet` enum (which is a primary-key type; growing it would force a
// destructive migration). New rows = new comets; the client reads the osculating
// elements to place each comet on the ecliptic.
#[spacetimedb::table(accessor = comet, public)]
#[derive(Clone)]
pub struct Comet {
    #[primary_key]
    pub comet_id: u16,         // 0 = Chiron
    pub name: String,
    pub designation: String,   // e.g. "2060 Chiron · 95P/Chiron"
    pub element: u8,           // dominant ESMS id 0..3
    pub composition: Vec<u16>, // [fire,water,earth,air] % for the Jing ≥30 gate
    pub specialty: String,
    // Osculating Keplerian elements (epoch ~J2000) — the authoritative orbit.
    pub semi_major_au: f64,
    pub eccentricity: f64,
    pub inclination_deg: f64,
    pub mean_long_deg: f64,    // L at epoch
    pub long_peri_deg: f64,    // ϖ
    pub long_node_deg: f64,    // Ω
    pub mean_long_rate: f64,   // deg per Julian century (the fast element)
    pub active: bool,
}

// ── The Jing Arena (cast → counter → resolve) ───────────────────────────────

/// A standalone Jing duel thread. Public so both sides watch it resolve. Exactly
/// one of `target_player` / `target_agent` is set (agent duels are answered by the
/// owner-gated `answer_jing`, mirroring answer_oracle/answer_trace).
#[spacetimedb::table(accessor = jing_duel, public)]
#[derive(Clone)]
pub struct JingDuel {
    #[primary_key]
    #[auto_inc]
    pub duel_id: u64,
    #[index(btree)]
    pub initiator: Identity,
    pub target_player: Option<Identity>,
    pub target_agent: Option<Planet>,
    pub opening_move: JingMove,
    pub state: JingState,
    #[default(None::<bool>)]
    pub winner_is_initiator: Option<bool>, // None until resolved (or a draw)
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

/// One cast in a duel thread (cast or counter). Append-only; pruned by `prune_stale`
/// alongside its parent `jing_duel` when the duel ages out.
#[spacetimedb::table(accessor = jing_cast, public)]
#[derive(Clone)]
pub struct JingCast {
    #[primary_key]
    #[auto_inc]
    pub cast_id: u64,
    #[index(btree)]
    pub duel_id: u64,
    pub caster: Identity,          // ZERO identity = the agent (via answer_jing)
    pub caster_agent: Option<Planet>,
    pub mv: JingMove,
    pub cost_sacred7: u8,          // Sacred-7 stat index drained
    pub cost_esms: u8,            // Primary ESMS id drained
    pub deflects: Option<JingMove>, // what this cast counters in the thread
    pub voice: String,            // characterful line (agent casts)
    pub created_at: Timestamp,
    #[default(None::<u8>)]
    pub secondary_cost_esms: Option<u8>, // Erode also drains Matter; legacy rows stay unknown.
}

/// The player's Sacred-7 + ESMS consciousness pools a Jing cast drains
/// (game-side, mirrored — ESMS on-chain is soulbound and never burned here).
/// Private; the player reads their own pool through the `my_jing_pool` view.
#[spacetimedb::table(accessor = jing_pool)]
#[derive(Clone)]
pub struct JingPool {
    #[primary_key]
    pub identity: Identity,
    pub sacred7: Vec<u16>,        // 7 stats
    pub esms: Vec<u16>,          // 4 element pools, tenths of an ESMS (ESMS_ATOMS_PER_POOL_UNIT)
    pub updated_at: Timestamp,
}

/// Per-player Jing cast cooldown (private). Stops spam-draining.
#[spacetimedb::table(accessor = jing_rate)]
#[derive(Clone)]
pub struct JingRate {
    #[primary_key]
    pub identity: Identity,
    pub last_at: Timestamp,
    pub casts: u32,
}

// ── The Fourteen Alchemical Pillars Arena ───────────────────────────────────

/// 14-Pillars pool with exact f64 precision. Preserves fractional deltas without integer truncation.
#[spacetimedb::table(accessor = pillar_pool, public)]
#[derive(Clone)]
pub struct PillarPool {
    #[primary_key]
    pub identity: Identity,
    pub esms: Vec<f64>, // tenths of an ESMS, same unit as jing_pool.esms
    pub updated_at: Timestamp,
}

/// A live 14-Pillars duel thread. Public so both sides and spectators watch it resolve.
#[spacetimedb::table(accessor = pillar_duel, public)]
#[derive(Clone)]
pub struct PillarDuel {
    #[primary_key]
    #[auto_inc]
    pub duel_id: u64,
    #[index(btree)]
    pub initiator: Identity,
    pub target_player: Option<Identity>,
    pub target_agent: Option<Planet>,
    pub sky: SkySect,
    pub opening_pillar: AlchemicalPillar,
    pub opening_power_ratio: f64,
    pub state: PillarDuelState,
    #[default(None::<bool>)]
    pub winner_is_initiator: Option<bool>,
    pub initiator_pools: Vec<f64>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

/// One cast in a 14-Pillars duel or standalone alchemical operation.
#[spacetimedb::table(accessor = pillar_cast, public)]
#[derive(Clone)]
pub struct PillarCast {
    #[primary_key]
    #[auto_inc]
    pub cast_id: u64,
    #[index(btree)]
    pub duel_id: u64,
    pub caster: Identity,
    pub caster_agent: Option<Planet>,
    pub pillar: AlchemicalPillar,
    pub charge_spent: u16,
    pub magnitude: f64,
    pub power_ratio: f64,
    pub applied_delta: Vec<i16>,
    pub voice: String,
    pub created_at: Timestamp,
}

/// Group room stored tension from the P=IV admittance circuit.
#[spacetimedb::table(accessor = pillar_tension, public)]
#[derive(Clone)]
pub struct PillarTension {
    #[primary_key]
    pub room_id: String,
    pub stored_tension: f64,
    pub threshold: f64,
    pub last_decay_at: Timestamp,
    pub burst_count: u32,
}

// ── Star Staking & Yield Accrual (Solana Bridge integration) ───────────

/// One staker's position on one star. Mirrors the on-chain StarVault stake.
/// Private; the staker reads their own positions through `my_star_stake`.
#[spacetimedb::table(accessor = star_stake)]
#[derive(Clone)]
pub struct StarStake {
    #[primary_key]
    #[auto_inc]
    pub stake_id: u64,
    #[index(btree)]
    pub staker: Identity,
    #[index(btree)]
    pub star_id: u32,            // Hipparcos hip_id (FK → star_node)
    pub element: u8,             // 0..3, the star's ESMS id (frozen at stake time)
    pub principal_usdc: u64,     // 6-dp USDC mirrored from the on-chain stake
    pub shares: u128,            // pool shares (pro-rata)
    pub accrued_essence: u128,   // 18-dp ESMS accrued and not yet claimed
    pub claimed_essence: u128,   // 18-dp ESMS already settled on-chain
    #[default(0u128)]
    pub pending_essence: u128,   // 18-dp ESMS locked in a two-phase yield claim
    #[default(0u64)]
    pub claim_nonce: u64,        // Unique claim nonce assigned during request_yield_claim
    pub staked_at: Timestamp,
    pub last_accrual_at: Timestamp,
    #[default(None::<Timestamp>)]
    pub claim_requested_at: Option<Timestamp>, // Independent of the moving accrual clock.
}

/// Per-star aggregate (shared pool).
#[spacetimedb::table(accessor = star_stake_pool, public)]
#[derive(Clone)]
pub struct StarStakePool {
    #[primary_key]
    pub star_id: u32,
    pub total_principal_usdc: u64,
    pub total_shares: u128,
}

// ── Round Tracking & Yield Distribution ──────────────────────────────────────

/// Tracker for duel rounds.
#[spacetimedb::table(accessor = duel_round, public)]
#[derive(Clone)]
pub struct DuelRound {
    #[primary_key]
    pub round_id: u64,
    pub plays_count: u32,
    pub target_plays: u32,
    pub created_at: Timestamp,
}

/// Contributions within the current active round.
#[spacetimedb::table(accessor = round_participant, public)]
#[derive(Clone)]
pub struct RoundParticipant {
    #[primary_key]
    #[auto_inc]
    pub id: u64,
    #[index(btree)]
    pub round_id: u64, // indexed: round settlement reads only its own round's plays
    pub identity: Identity,
    pub element: u8,             // 0..3 (Spirit, Essence, Matter, Substance)
    pub weight: u32,             // Word score or Jing weight
}

// ── Service health (the Observatory's cross-service heartbeat) ──────────────

/// One heartbeat row per companion service, upserted by the owner-gated
/// `report_service_health` (the `answer_oracle` trusted-bridge pattern). The
/// table stays a handful of rows — one per service, updated in place — so it
/// never grows and needs no pruning. Note a dead service can't report its own
/// death: it simply stops upserting, and the client flags the row STALE by
/// `updated_at` age — staleness IS the signal.
#[spacetimedb::table(accessor = service_status, public)]
#[derive(Clone)]
pub struct ServiceStatus {
    #[primary_key]
    pub service: String,      // e.g. "planetary-agents", "wten", "feeders"
    pub healthy: bool,
    pub detail: String,       // short human text, e.g. "db connected" or "HTTP 503"
    pub latency_ms: u32,      // probe round-trip; 0 for self-reports
    pub updated_at: Timestamp,
}


// ── Identity linking (Google sign-in claim flow) ─────────────────────────────

/// A short-lived, single-use grant that lets a signed-in (OIDC) identity claim
/// the profile of the anonymous identity that opened it. The client generates a
/// random one-time code, calls `open_identity_link(sha256(code))` while still
/// connected with the OLD anonymous token, then reconnects with the OIDC token
/// and calls `claim_profile(code)`. Private: only the module reads codes. One
/// grant per old identity; grants are deleted on claim and pruned on expiry.
#[spacetimedb::table(accessor = claim_grant)]
#[derive(Clone)]
pub struct ClaimGrant {
    #[primary_key]
    pub code_hash: String, // lowercase hex sha256 of the client's one-time code
    #[index(btree)]
    pub old_identity: Identity,
    pub created_at: Timestamp,
    pub expires_at: Timestamp,
}

// ── RPC Log Idempotency ───────────────────────────────────────────────────────

/// Prevents double-processing of on-chain event logs (replays).
#[spacetimedb::table(accessor = processed_tx, public)]
#[derive(Clone)]
pub struct ProcessedTx {
    #[primary_key]
    pub tx_hash: String,        // base58 Solana signature
    pub chain: String,          // "solana_token_2022" | "solana_mainnet_token_2022"
    pub event_type: String,     // "mint" | "burn" | "stake"
    pub processed_at: Timestamp,
}

/// One attested horizon intent may authorize a given StarDex mutation only
/// once, even if a caller supplies fresh transaction-hash-shaped strings.
#[spacetimedb::table(accessor = horizon_action_receipt, public)]
#[derive(Clone)]
pub struct HorizonActionReceipt {
    #[primary_key]
    pub action_key: String,
    #[index(btree)]
    pub intent_id: u64,
    pub tx_hash: String,
    pub processed_at: Timestamp,
}

/// A claimed source-chain burn waiting for the feeder/attestor to verify it and
/// mint the equivalent ESMS on the destination chain.
#[spacetimedb::table(accessor = bridge_transfer)]
#[derive(Clone)]
pub struct BridgeTransfer {
    #[primary_key]
    pub burn_tx_hash: String,
    #[index(btree)]
    pub player: Identity,
    pub source_chain: BridgeChain,
    pub target_chain: BridgeChain,
    pub source_address: String,
    pub target_address: String,
    pub element_id: u8,
    pub amount: u128,
    pub status: BridgeStatus,
    #[default(None::<String>)]
    pub destination_tx_hash: Option<String>,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

// ── ADR-014 Universal Astrological Faucet Tables ─────────────────────────────

/// Per-player daily sign-in faucet state and streak tracking.
#[spacetimedb::table(accessor = player_faucet_state, public)]
#[derive(Clone)]
pub struct PlayerFaucetState {
    #[primary_key]
    pub identity: Identity,
    pub last_daily_claim_at: Timestamp,
    pub lifetime_claims: u32,
    pub current_streak_days: u32,
    pub last_claim_yield: Vec<u32>, // 4 canonical elements in 10^4 fixed point (e.g. 60000 = 6.0000)
}

/// 10-day decan cycle zone control payouts and sovereign champion distributions.
#[spacetimedb::table(accessor = decan_yield_distribution, public)]
#[derive(Clone)]
pub struct DecanYieldDistribution {
    #[primary_key]
    #[auto_inc]
    pub distribution_id: u64,
    pub decan_id: u16,               // 0..35
    pub sign_index: u8,              // 0..11
    pub winner_faction: Planet,
    pub total_esms_distributed: u64, // 10^4 fixed point
    pub settled_at: Timestamp,
}

/// Immutable audit log for all faucet, melee, zone capture, and decan mints.
#[spacetimedb::table(accessor = faucet_transaction, public)]
#[derive(Clone)]
pub struct FaucetTransaction {
    #[primary_key]
    #[auto_inc]
    pub tx_id: u64,
    #[index(btree)]
    pub recipient: Identity,
    pub source: String, // "daily_sign_in" | "melee_round_win" | "zone_capture" | "decan_retention" | "decan_champion"
    pub spirit: u32,    // 10^4 fixed point
    pub essence: u32,
    pub matter: u32,
    pub substance: u32,
    pub total: u32,
    pub created_at: Timestamp,
}

// ── Phase 4.5: ASOL Pentacle ↔ ESMS Conversion & Natal Gate Tables ──────────

/// Committed natal conversion gates per user/wallet identity (PENTACLE_GATE_V1).
#[spacetimedb::table(accessor = pentacle_gate, public)]
#[derive(Clone)]
pub struct PentacleGate {
    #[primary_key]
    pub identity: String,
    pub spirit_gate: f64,
    pub essence_gate: f64,
    pub matter_gate: f64,
    pub substance_gate: f64,
    pub dominant_element: String,
    pub is_immutable: bool,
    pub updated_at: Timestamp,
}

/// Per-identity free and bound Pentacle atom balances ([spirit, essence, matter, substance]).
#[spacetimedb::table(accessor = pentacle_balance, public)]
#[derive(Clone)]
pub struct PentacleBalance {
    #[primary_key]
    pub identity: String,
    pub free_atoms: Vec<String>,
    pub bound_atoms: Vec<String>,
    pub updated_at: Timestamp,
}

/// Two-phase conversion escrow row tracked by ASOL reconciler.
#[spacetimedb::table(accessor = pentacle_conversion_escrow, public)]
#[derive(Clone)]
pub struct PentacleConversionEscrow {
    #[primary_key]
    pub conversion_id: String,
    #[index(btree)]
    pub identity: String,
    #[index(btree)]
    pub status: String, // "escrowed" | "settled" | "refunded"
    pub created_at: String,
    pub atoms: Vec<String>,
}

/// Active non-owner client connections (excludes `cfg.owner` feeders and database identity).
/// Used by `tick_sky` so background ticks idle cleanly when the court has no human viewers.
#[spacetimedb::table(accessor = connected_session)]
#[derive(Clone)]
pub struct ConnectedSession {
    #[primary_key]
    pub identity: Identity,
    pub connection_count: u32,
    pub last_seen_at: Timestamp,
}

/// Persists the last full `tick_sky` timestamp so idle ticks can fast-exit between baseline sweeps.
#[spacetimedb::table(accessor = sky_tick_state)]
#[derive(Clone)]
pub struct SkyTickState {
    #[primary_key]
    pub id: u8,
    pub last_full_tick_at: Timestamp,
}


