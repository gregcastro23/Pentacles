//! Immutable, public match recordings. No private hands, natal data or agent requests.

use crate::tables::{MeleeHand, MeleePlay, MeleeReplay, MeleeReplayIndex, MeleeResult, MeleeReward, MeleeTable, MeleeTrick,
    melee_hand, melee_play, melee_replay, melee_replay_index, melee_reward};
use crate::types::{MeleeState, Suit};
use serde_json::{json, Value};
use spacetimedb::{ReducerContext, Table, Timestamp};
use std::collections::BTreeSet;

const INDEX_LIMIT: usize = 30;
const MAX_REPLAY_BYTES: usize = 65_536;

fn suit_name(suit: Suit) -> &'static str {
    match suit { Suit::Wands => "wands", Suit::Cups => "cups", Suit::Swords => "swords", Suit::Pentacles => "pentacles" }
}

fn timestamp(time: Timestamp) -> Value {
    json!({ "microsSinceUnixEpoch": time.to_micros_since_unix_epoch().to_string() })
}

/// Allocations use 10^4 fixed point; pool deltas use tenths of one ESMS.
/// Reading the actual before/after values accounts for both flooring and caps.
pub(crate) fn reward_value(is_void: bool, allocated: Option<[u32; 4]>, before: &[u16], after: &[u16]) -> Value {
    let status = if is_void { "void" } else if allocated.is_some() { "credited" } else { "no-chart" };
    let allocated = if status == "credited" { allocated.unwrap() } else { [0; 4] };
    let credited: [u16; 4] = if status == "credited" {
        std::array::from_fn(|axis| after.get(axis).copied().unwrap_or(0)
            .saturating_sub(before.get(axis).copied().unwrap_or(0)))
    } else { [0; 4] };
    let axes = |values: [f64; 4]| json!({
        "spirit": values[0], "essence": values[1], "matter": values[2], "substance": values[3],
    });
    json!({
        "status": status,
        "allocated": axes(allocated.map(|amount| amount as f64 / 10_000.0)),
        "credited": axes(credited.map(|amount| amount as f64 / 10.0)),
        "total": allocated.iter().map(|&amount| u64::from(amount)).sum::<u64>() as f64 / 10_000.0,
        "creditedTotal": credited.iter().map(|&amount| u64::from(amount)).sum::<u64>() as f64 / 10.0,
    })
}

/// Written in the same transaction as the pool credit and settlement result.
pub fn record_reward(ctx: &ReducerContext, table: &MeleeTable, is_void: bool,
    allocated: Option<[u32; 4]>, before: &[u16], after: &[u16]) {
    if ctx.db.melee_reward().table_id().find(&table.table_id).is_some() { return; }
    ctx.db.melee_reward().insert(MeleeReward {
        table_id: table.table_id, resolved_at: ctx.timestamp,
        reward_json: reward_value(is_void, allocated, before, after).to_string(),
    });
}

/// Even a forced void may have real public plays worth retaining. Invalid legacy
/// joins cannot become a plausible recording merely by sharing a table ID.
fn consistent_public_log(result: &MeleeResult, table: &MeleeTable, plays: &[MeleePlay], tricks: &[MeleeTrick]) -> bool {
    if !result.refereed || table.state != MeleeState::Resolved || table.table_id != result.table_id
        || table.zone_id != result.zone_id || table.round_index != result.round_index || table.trump_suit != result.trump_suit
        || result.tricks_played as usize != tricks.len() || !(2..=6).contains(&result.seats.len())
        || result.seat_count as usize != result.seats.len() || table.seat_count != result.seat_count
        || plays.len() > result.seats.len() * 12 || tricks.len() > 12 { return false; }
    let seats: BTreeSet<_> = result.seats.iter().map(|seat| seat.seat_id).collect();
    let mut play_ids = BTreeSet::new();
    let mut played_seats = BTreeSet::new();
    let mut trick_ids = BTreeSet::new();
    let mut trick_numbers = BTreeSet::new();
    if seats.len() != result.seats.len() || plays.iter().any(|play| {
        play.table_id != result.table_id || !seats.contains(&play.seat_id)
            || !(1..=12).contains(&play.trick_number)
            || play.rank > if play.is_major { 21 } else { 14 } || (!play.is_major && play.rank == 0)
            || !play_ids.insert(play.play_id) || !played_seats.insert((play.trick_number, play.seat_id))
    }) || tricks.iter().any(|trick| {
        trick.table_id != result.table_id || !seats.contains(&trick.winner_seat) || !seats.contains(&trick.leader_seat)
            || trick.excuse_seat.is_some_and(|seat| !seats.contains(&seat))
            || !(1..=12).contains(&trick.trick_number) || !trick_ids.insert(trick.trick_id)
            || !trick_numbers.insert(trick.trick_number)
            || !plays.iter().any(|play| play.trick_number == trick.trick_number && play.seat_id == trick.winner_seat)
    }) { return false; }
    // Resolved tricks form a contiguous prefix; any remaining plays belong to
    // the next, unfinished trick. Never fabricate missing earlier observations.
    (1..=tricks.len() as u8).all(|number| trick_numbers.contains(&number))
        && plays.iter().all(|play| play.trick_number as usize <= tricks.len() + 1)
}

fn complete_public_log(result: &MeleeResult, table: &MeleeTable, plays: &[MeleePlay], tricks: &[MeleeTrick]) -> bool {
    if !result.refereed || result.is_void || table.state != MeleeState::Resolved
        || table.table_id != result.table_id || result.tricks_played != 12
        || !(2..=6).contains(&result.seats.len()) || result.seat_count as usize != result.seats.len()
        || plays.len() != result.seats.len() * 12 || tricks.len() != 12 { return false; }
    let seats: BTreeSet<_> = result.seats.iter().map(|seat| seat.seat_id).collect();
    if seats.len() != result.seats.len()
        || plays.iter().any(|play| play.table_id != result.table_id || !seats.contains(&play.seat_id))
        || tricks.iter().any(|trick| trick.table_id != result.table_id || !seats.contains(&trick.winner_seat)) {
        return false;
    }
    // These are completeness checks on recorded observations, not a second card referee.
    (1..=12).all(|number| tricks.iter().filter(|trick| trick.trick_number == number).count() == 1
        && seats.iter().all(|seat_id| plays.iter().filter(|play| play.trick_number == number && play.seat_id == *seat_id).count() == 1))
}

/// Only cards already committed to a public play can expose their dealt flags.
/// Unplayed hand rows never contribute to this projection.
fn played_card(play: &MeleePlay, hands: &[MeleeHand]) -> Option<crate::melee::MeleeCard> {
    hands.iter().find(|hand| hand.played && hand.table_id == play.table_id && hand.seat_id == play.seat_id
        && hand.card_id == play.card_id && hand.suit == play.suit && hand.rank == play.rank && hand.is_major == play.is_major)
        .map(|hand| crate::melee::MeleeCard { card_id: hand.card_id, suit: hand.suit,
            rank: hand.rank, is_major: hand.is_major, inverted: hand.inverted })
}

fn build_record(result: &MeleeResult, table: &MeleeTable, plays: &[MeleePlay], tricks: &[MeleeTrick], reward: Option<Value>, played_hands: &[MeleeHand]) -> Value {
    let consistent = consistent_public_log(result, table, plays, tricks);
    let available = consistent && complete_public_log(result, table, plays, tricks);
    let observed = consistent && (!plays.is_empty() || !tricks.is_empty());
    let mut summary = json!({
        "tableId": result.table_id.to_string(), "zoneId": result.zone_id,
        "roundIndex": result.round_index.to_string(),
        "resolvedAtMicros": result.resolved_at.to_micros_since_unix_epoch().to_string(),
        "trumpSuit": suit_name(result.trump_suit),
        "winnerSeatId": (!result.is_void).then(|| result.winner_seat_id.to_string()),
        "winnerHandle": (!result.is_void).then(|| result.winner_handle.clone()),
        "winningScore": (!result.is_void).then_some(result.winning_score),
        "isVoid": result.is_void, "seatCount": result.seat_count, "tricksPlayed": result.tricks_played,
        "captured": result.captured,
        "zoneOwnerBefore": result.zone_owner_before.map(|planet| planet.idx()),
        "zoneOwnerAfter": result.zone_owner_after.map(|planet| planet.idx()),
        "zoneControlBefore": result.zone_control_before, "zoneControlAfter": result.zone_control_after,
        // The database column is fixed-point. The versioned public summary displays ESMS units.
        "winnerEsms": result.winner_esms as f64 / 10_000.0,
        "replayAvailable": available,
        "recordingState": if available { "complete" } else if observed { "partial" } else { "result-only" },
        "recordedPlays": if observed { plays.len() } else { 0 },
        "recordedTricks": if observed { tricks.len() } else { 0 },
        "seats": result.seats.iter().map(|seat| json!({
            "seatId": seat.seat_id.to_string(), "handle": seat.handle,
            "faction": seat.faction.idx(), "isHuman": seat.is_human,
            "score": seat.score, "counters": seat.counters, "melds": seat.melds_value,
            "tricksWon": seat.tricks_won, "controlDelta": seat.control_delta,
        })).collect::<Vec<_>>(),
    });
    if let Some(reward) = reward { summary["reward"] = reward; }
    let snapshot = if observed {
        let mut plays: Vec<_> = plays.iter().collect();
        plays.sort_by_key(|play| play.play_id);
        let mut tricks: Vec<_> = tricks.iter().collect();
        tricks.sort_by_key(|trick| trick.trick_number);
        json!({
            "melee_table": [{
                "table_id": table.table_id.to_string(), "zone_id": table.zone_id,
                "round_index": table.round_index.to_string(), "state": "Resolved",
                "seat_count": result.seat_count, "trump_suit": suit_name(table.trump_suit),
                "ladder_raw": table.ladder_raw,
                "opened_at": timestamp(table.opened_at), "resolved_at": timestamp(result.resolved_at),
            }],
            "melee_seat": result.seats.iter().map(|seat| json!({
                "seat_id": seat.seat_id.to_string(), "table_id": result.table_id.to_string(),
                "occupant": seat.occupant.to_hex().to_string(), "faction": seat.faction.idx(),
                "is_human": seat.is_human, "claim": seat.claim, "counters": seat.counters,
                "melds_value": seat.melds_value, "score": seat.score,
            })).collect::<Vec<_>>(),
            "melee_play": plays.iter().map(|play| json!({
                "play_id": play.play_id.to_string(), "table_id": play.table_id.to_string(),
                "trick_number": play.trick_number, "seat_id": play.seat_id.to_string(),
                "card_id": play.card_id.to_string(), "is_major": play.is_major, "rank": play.rank,
                "inverted": played_card(play, played_hands).map(|card| card.inverted),
                "counter_value": played_card(play, played_hands).map(|card| crate::melee::counter_value(&card)),
                "suit": suit_name(play.suit), "played_at": timestamp(play.played_at),
            })).collect::<Vec<_>>(),
            "melee_trick": tricks.iter().map(|trick| json!({
                "trick_id": trick.trick_id.to_string(), "table_id": trick.table_id.to_string(),
                "trick_number": trick.trick_number, "leader_seat": trick.leader_seat.to_string(),
                "led_suit": trick.led_suit.map(suit_name), "winner_seat": trick.winner_seat.to_string(),
                "counters": trick.counters, "excuse_seat": trick.excuse_seat.map(|seat| seat.to_string()),
                "excuse_counters": match trick.excuse_seat {
                    None => Some(0),
                    Some(seat) => plays.iter().find(|play| play.trick_number == trick.trick_number
                        && play.seat_id == seat && play.is_major && play.rank == 0)
                        .and_then(|play| played_card(play, played_hands)).map(|card| crate::melee::counter_value(&card)),
                },
                "final_trick_bonus": if trick.trick_number == crate::melee::TOTAL_TRICKS { crate::melee::CLIMAX_BONUS } else { 0 },
                "resolved_at": timestamp(trick.resolved_at),
            })).collect::<Vec<_>>(),
            // Names are frozen public seat labels. Never copy an AgentChart or natal row.
            "agent_chart": result.seats.iter().map(|seat| json!({
                "identity": seat.occupant.to_hex().to_string(), "handle": seat.handle,
            })).collect::<Vec<_>>(),
            "agent_rating": [],
        })
    } else { Value::Null };
    let mut record = json!({ "version": 1, "result": summary, "rows": if available { snapshot.clone() } else { Value::Null } });
    if observed && !available { record["observations"] = snapshot; }
    if record.to_string().len() > MAX_REPLAY_BYTES {
        record["rows"] = Value::Null;
        record["result"]["replayAvailable"] = json!(false);
        record["result"]["recordingState"] = json!("result-only");
        record["result"]["recordedPlays"] = json!(0);
        record["result"]["recordedTricks"] = json!(0);
        record.as_object_mut().unwrap().remove("observations");
    }
    record
}

fn summary_time(value: &Value) -> Option<i64> {
    value.get("resolvedAtMicros")?.as_str()?.parse().ok()
}

fn retain_summaries(mut values: Vec<Value>, incoming: Option<Value>, cutoff_micros: i64) -> Vec<Value> {
    values.retain(|value| summary_time(value).is_some_and(|time| time >= cutoff_micros));
    if let Some(incoming) = incoming {
        if summary_time(&incoming).is_some_and(|time| time >= cutoff_micros)
            && !values.iter().any(|value| value["tableId"] == incoming["tableId"]) { values.push(incoming); }
    }
    values.sort_by(|left, right| summary_time(right).cmp(&summary_time(left)).then_with(|| {
        let id = |value: &Value| value.get("tableId").and_then(Value::as_str).and_then(|id| id.parse::<u64>().ok());
        id(right).cmp(&id(left))
    }));
    values.truncate(INDEX_LIMIT);
    values
}

/// Called inside the settlement transaction, before any raw observations can be pruned.
pub fn record_settlement(ctx: &ReducerContext, result: &MeleeResult, table: &MeleeTable, tricks: &[MeleeTrick], cutoff: Timestamp) {
    if ctx.db.melee_replay().table_id().find(&result.table_id).is_some() { return; }
    // A valid table has at most 72 plays. One sentinel beyond that rejects a
    // corrupt legacy log without copying an unbounded owner-report history.
    let plays: Vec<_> = ctx.db.melee_play().table_id().filter(&result.table_id).take(73).collect();
    let reward = ctx.db.melee_reward().table_id().find(&result.table_id)
        .and_then(|row| serde_json::from_str(&row.reward_json).ok());
    // This is before melee_settle deletes spent hands. Filter before projecting;
    // only a card that already has a public play receives any archived details.
    let played_hands: Vec<_> = ctx.db.melee_hand().table_id().filter(&result.table_id).filter(|hand| hand.played).collect();
    let record = build_record(result, table, &plays, tricks, reward, &played_hands);
    ctx.db.melee_replay().insert(MeleeReplay {
        table_id: result.table_id, zone_id: result.zone_id, resolved_at: result.resolved_at,
        replay_json: record.to_string(),
    });
    let existing = ctx.db.melee_replay_index().zone_id().find(&result.zone_id);
    let summaries = existing.as_ref().and_then(|row| serde_json::from_str(&row.matches_json).ok()).unwrap_or_default();
    let summaries = retain_summaries(summaries, Some(record["result"].clone()), cutoff.to_micros_since_unix_epoch());
    let index = MeleeReplayIndex { zone_id: result.zone_id, matches_json: json!(summaries).to_string() };
    if existing.is_some() { ctx.db.melee_replay_index().zone_id().update(index); }
    else { ctx.db.melee_replay_index().insert(index); }
}

/// Exact seven-day expiry shared with melee_result; only eleven small index rows are scanned.
pub fn prune(ctx: &ReducerContext, cutoff: Timestamp) {
    ctx.db.melee_reward().resolved_at().delete(..cutoff);
    ctx.db.melee_replay().resolved_at().delete(..cutoff);
    for mut row in ctx.db.melee_replay_index().iter().collect::<Vec<_>>() {
        let previous: Vec<Value> = serde_json::from_str(&row.matches_json).unwrap_or_default();
        let retained = retain_summaries(previous.clone(), None, cutoff.to_micros_since_unix_epoch());
        if retained.is_empty() { ctx.db.melee_replay_index().zone_id().delete(&row.zone_id); }
        else if previous != retained {
            row.matches_json = json!(retained).to_string();
            ctx.db.melee_replay_index().zone_id().update(row);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::{MeleeSeatOutcome, MeleeState, Planet, Suit};
    use spacetimedb::{Identity, Timestamp};

    #[test]
    fn neutral_practice_vectors_match_the_authoritative_melee_faucet() {
        let chart = crate::tables::NatalChart {
            identity: Identity::from_claims("test-reward", "neutral"), birth_unix: 0,
            birth_lat: 0.0, birth_lon: 0.0, time_known: false, placements: vec![],
            ascendant: 0, midheaven: 0, house_cusps: None,
            house_system: crate::types::HouseSystem::WholeSign, intercepted_signs: None,
        };
        let vectors: Vec<Value> = serde_json::from_str(include_str!("../../tests/fixtures/melee-reward-vectors.json")).unwrap();
        for vector in vectors {
            let score = vector["score"].as_u64().unwrap() as u16;
            let clean = vector["counters"].as_u64().unwrap() >= 120;
            let allocation = crate::faucet::compute_melee_round_yield(score, clean, Some(true),
                vector["finalTrick"].as_bool().unwrap(), &chart, None);
            assert_eq!(allocation.total, vector["total"].as_f64().unwrap());
            assert_eq!(serde_json::json!(allocation.to_fixed_points()), vector["fixed"]);
            let reward = reward_value(false, Some(allocation.to_fixed_points()), &[0; 4],
                &allocation.to_fixed_points().map(|fp| (fp / 1000) as u16));
            assert_eq!(reward["creditedTotal"].as_f64(), vector["creditedTotal"].as_f64());
        }
    }

    #[test]
    fn missing_chart_and_void_rewards_are_explicit_zeroes() {
        let missing = reward_value(false, None, &[], &[]);
        assert_eq!(missing["status"], "no-chart");
        assert_eq!(missing["total"], 0.0);
        assert_eq!(missing["creditedTotal"], 0.0);
        let void = reward_value(true, Some([10_000; 4]), &[0; 4], &[10; 4]);
        assert_eq!(void["status"], "void");
        assert_eq!(void["total"], 0.0);
        assert_eq!(void["creditedTotal"], 0.0);
        assert_eq!(void["allocated"], missing["allocated"]);
        assert_eq!(void["credited"], missing["credited"]);
    }

    fn fixture() -> (MeleeResult, MeleeTable, Vec<MeleePlay>, Vec<MeleeTrick>) {
        let table_id = 9_007_199_254_740_993;
        let resolved_at = Timestamp::from_micros_since_unix_epoch(1_795_000_000_000_001);
        let seats: Vec<MeleeSeatOutcome> = (0..2).map(|index| MeleeSeatOutcome {
            seat_id: table_id + index + 1,
            faction: if index == 0 { Planet::Mercury } else { Planet::Venus },
            occupant: Identity::from_claims("test-replay", &index.to_string()),
            handle: if index == 0 { "Socrates" } else { "Emily Dickinson" }.to_string(),
            is_human: false, claim: 70, counters: if index == 0 { 60 } else { 0 },
            melds_value: 10, score: if index == 0 { 70 } else { 10 },
            tricks_won: if index == 0 { 12 } else { 0 }, took_final_trick: index == 0,
            control_delta: if index == 0 { 100 } else { -100 },
        }).collect();
        let table = MeleeTable {
            table_id, zone_id: 2, round_index: table_id, trump_suit: Suit::Wands,
            state: MeleeState::Resolved, seat_count: 2, ladder_raw: "{}".into(),
            opened_at: Timestamp::from_micros_since_unix_epoch(1_795_000_000_000_000),
            resolved_at: Some(resolved_at),
        };
        let result = MeleeResult {
            table_id, zone_id: 2, round_index: table_id, opened_at: table.opened_at,
            resolved_at, trump_suit: Suit::Wands, decan_id: None, seat_count: 2,
            tricks_played: 12, refereed: true, is_void: false,
            winner_seat_id: seats[0].seat_id, winner_faction: Planet::Mercury,
            winner_occupant: seats[0].occupant, winner_is_human: false,
            winner_handle: seats[0].handle.clone(), winning_score: 70, winner_control_delta: 100,
            seats, zone_owner_before: Some(Planet::Venus), zone_control_before: 500,
            zone_owner_after: Some(Planet::Mercury), zone_control_after: 600,
            captured: true, flux_active: false, winner_esms: 12_500, agent_turns: 24, fallback_turns: 0,
        };
        let plays = (0..24).rev().map(|index| MeleePlay {
            play_id: table_id + index, table_id, trick_number: (index / 2 + 1) as u8,
            seat_id: result.seats[(index % 2) as usize].seat_id,
            card_id: table_id + index + 100, is_major: false, rank: (index / 2 + 1) as u8,
            suit: Suit::Wands, played_at: resolved_at,
        }).collect();
        let tricks = (1..=12).rev().map(|number| MeleeTrick {
            trick_id: table_id + number, table_id, trick_number: number as u8,
            leader_seat: result.seats[0].seat_id, led_suit: Some(Suit::Wands),
            winner_seat: result.seats[0].seat_id, counters: 5, excuse_seat: None,
            resolved_at,
        }).collect();
        (result, table, plays, tricks)
    }

    #[test]
    fn freezes_exact_public_replay_and_outcome_without_private_rows() {
        let (result, table, plays, tricks) = fixture();
        let record = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert_eq!(record["version"], 1);
        let summary = &record["result"];
        assert_eq!(summary["tableId"], "9007199254740993");
        assert_eq!(summary["roundIndex"], "9007199254740993");
        assert_eq!(summary["resolvedAtMicros"], "1795000000000001");
        assert_eq!(summary["replayAvailable"], true);
        assert_eq!(summary["winnerEsms"], 1.25); // Stored ESMS fixed-point is divided by 10,000 exactly once.
        assert_eq!(summary["seats"][0]["controlDelta"], 100);
        assert_eq!(summary["seats"][0]["tricksWon"], 12);
        assert_eq!(record["rows"]["melee_table"][0]["state"], "Resolved");
        assert_eq!(record["rows"]["melee_play"][0]["play_id"], "9007199254740993");
        assert_eq!(record["rows"]["melee_trick"][0]["trick_number"], 1);
        let rows = record["rows"].as_object().unwrap();
        assert_eq!(rows.len(), 6);
        assert_eq!(rows["agent_rating"], json!([]));
        assert!(rows["agent_chart"].as_array().unwrap().iter().all(|row| row.as_object().unwrap().len() == 2));
        assert!(record.to_string().len() <= MAX_REPLAY_BYTES);
        let frozen = record.to_string();
        let mut later_result = result.clone();
        later_result.seats[0].handle = "Changed later".into();
        assert!(!frozen.contains("Changed later"));
    }

    #[test]
    fn reward_is_frozen_with_the_result_without_recomputing_a_past_chart() {
        let (result, table, plays, tricks) = fixture();
        let reward = reward_value(false, Some([37468, 37466, 29350, 37466]), &[0; 4], &[37, 37, 29, 37]);
        let record = build_record(&result, &table, &plays, &tricks, Some(reward.clone()), &[]);
        assert_eq!(record["result"]["reward"], reward);
        let legacy = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert!(legacy["result"].get("reward").is_none());
    }

    #[test]
    fn partial_and_forced_void_rounds_retain_every_real_observation() {
        let (mut result, table, mut plays, mut tricks) = fixture();
        plays.retain(|play| play.trick_number <= 2
            || play.trick_number == 3 && play.seat_id == result.seats[0].seat_id);
        tricks.retain(|trick| trick.trick_number <= 2);
        result.tricks_played = 2;
        for is_void in [false, true] {
            result.is_void = is_void;
            let record = build_record(&result, &table, &plays, &tricks, None, &[]);
            assert_eq!(record["result"]["recordingState"], "partial");
            assert_eq!(record["result"]["recordedPlays"], 5);
            assert_eq!(record["result"]["recordedTricks"], 2);
            assert_eq!(record["result"]["replayAvailable"], false);
            assert!(record["rows"].is_null());
            assert_eq!(record["observations"]["melee_play"].as_array().unwrap().len(), 5);
            assert_eq!(record["observations"]["melee_trick"].as_array().unwrap().len(), 2);
            assert_eq!(record["observations"]["melee_play"][0]["play_id"], "9007199254740993");
            assert!(record["observations"]["melee_play"][0]["inverted"].is_null());
            assert!(record["observations"]["melee_play"][0]["counter_value"].is_null());
            assert_eq!(record["result"]["isVoid"], is_void);
        }
        // Even the first incomplete trick is a real record when no trick closed.
        plays.retain(|play| play.trick_number == 1 && play.seat_id == result.seats[0].seat_id);
        tricks.clear(); result.tricks_played = 0;
        let first_trick = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert_eq!(first_trick["result"]["recordingState"], "partial");
        assert_eq!(first_trick["result"]["recordedPlays"], 1);
        assert_eq!(first_trick["observations"]["melee_trick"], json!([]));
    }

    #[test]
    fn played_inversion_counter_values_and_excuse_are_frozen_without_unplayed_cards() {
        let (result, table, mut plays, mut tricks) = fixture();
        let excuse_seat = result.seats[1].seat_id;
        let fool = plays.iter_mut().find(|play| play.trick_number == 1 && play.seat_id == excuse_seat).unwrap();
        fool.is_major = true; fool.rank = 0;
        tricks.iter_mut().find(|trick| trick.trick_number == 1).unwrap().excuse_seat = Some(excuse_seat);
        let mut hands: Vec<_> = plays.iter().map(|play| MeleeHand {
            hand_id: play.play_id, table_id: play.table_id, seat_id: play.seat_id,
            card_id: play.card_id, suit: play.suit, rank: play.rank, is_major: play.is_major,
            inverted: play.trick_number == 1, played: true,
        }).collect();
        let mut unplayed = hands[0].clone();
        unplayed.played = false; unplayed.card_id = 18_000_000_000_000_001;
        hands.push(unplayed);
        let record = build_record(&result, &table, &plays, &tricks, None, &hands);
        assert_eq!(record["result"]["recordingState"], "complete");
        assert_eq!(record["result"]["recordedPlays"], 24);
        assert_eq!(record["result"]["recordedTricks"], 12);
        assert_eq!(record["rows"]["melee_play"][0]["inverted"], true);
        assert_eq!(record["rows"]["melee_play"][0]["counter_value"], 5); // inverted Ace
        assert_eq!(record["rows"]["melee_play"][1]["inverted"], true);
        assert_eq!(record["rows"]["melee_play"][1]["counter_value"], 5); // inverted Excuse
        assert_eq!(record["rows"]["melee_trick"][0]["excuse_counters"], 5);
        assert_eq!(record["rows"]["melee_trick"][0]["final_trick_bonus"], 0);
        assert_eq!(record["rows"]["melee_trick"][11]["final_trick_bonus"], 10);
        assert!(!record.to_string().contains("18000000000000001"));
        assert!(!record.to_string().contains("melee_hand"));
        assert_eq!(record["rows"]["melee_play"].as_array().unwrap().len(), 24);
        // Missing or unspent details stay unknown; never guess upright values.
        for hand in &mut hands { hand.played = false; }
        let unknown = build_record(&result, &table, &plays, &tricks, None, &hands);
        assert!(unknown["rows"]["melee_play"][0]["inverted"].is_null());
        assert!(unknown["rows"]["melee_play"][0]["counter_value"].is_null());
        assert!(unknown["rows"]["melee_trick"][0]["excuse_counters"].is_null());
    }

    #[test]
    fn corrupt_cross_match_or_duplicate_observations_cannot_claim_recording_coverage() {
        let (result, table, plays, tricks) = fixture();
        let rejected = |plays: &[MeleePlay], tricks: &[MeleeTrick]| {
            let record = build_record(&result, &table, plays, tricks, None, &[]);
            assert_eq!(record["result"]["recordingState"], "result-only");
            assert_eq!(record["result"]["recordedPlays"], 0);
            assert!(record["rows"].is_null());
            assert!(record.get("observations").is_none());
        };
        let mut bad = plays.clone(); bad[0].table_id += 1; rejected(&bad, &tricks);
        let mut bad = plays.clone(); bad[0].play_id = bad[1].play_id; rejected(&bad, &tricks);
        let mut bad = plays.clone(); bad[0].seat_id = u64::MAX; rejected(&bad, &tricks);
        let mut bad = tricks.clone(); bad[0].leader_seat = u64::MAX; rejected(&plays, &bad);
        let mut bad = tricks.clone(); bad[0].excuse_seat = Some(u64::MAX); rejected(&plays, &bad);
    }

    #[test]
    fn retains_summary_without_inventing_missing_or_legacy_play_logs() {
        let (mut result, table, mut plays, tricks) = fixture();
        plays.pop();
        let partial = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert_eq!(partial["result"]["replayAvailable"], false);
        assert!(partial["rows"].is_null());
        assert_eq!(partial["result"]["winningScore"], 70);
        result.refereed = false;
        let legacy = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert!(!legacy["result"]["replayAvailable"].as_bool().unwrap());
        result.is_void = true;
        let void = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert!(void["result"]["winnerSeatId"].is_null());
        assert!(void["result"]["winnerHandle"].is_null());
        assert!(void["result"]["winningScore"].is_null());
        assert_eq!(void["result"]["isVoid"], true);
    }

    #[test]
    fn six_seat_public_recordings_fit_the_payload_budget_and_reject_missing_tricks() {
        let (mut result, mut table, _, mut tricks) = fixture();
        let template = result.seats[0].clone();
        result.seats = (0..6).map(|index| {
            let mut seat = template.clone();
            seat.seat_id = result.table_id + index + 1;
            seat.occupant = Identity::from_claims("test-replay-six", &index.to_string());
            seat.handle = format!("Historical participant {index}");
            seat.is_human = index == 5;
            seat
        }).collect();
        result.seat_count = 6;
        table.seat_count = 6;
        let plays: Vec<_> = (0..72).map(|index| MeleePlay {
            play_id: result.table_id + index, table_id: result.table_id,
            trick_number: (index / 6 + 1) as u8, seat_id: result.seats[(index % 6) as usize].seat_id,
            card_id: result.table_id + index + 100, is_major: false, rank: (index / 6 + 1) as u8,
            suit: Suit::Cups, played_at: result.resolved_at,
        }).collect();
        let record = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert_eq!(record["result"]["replayAvailable"], true);
        assert_eq!(record["rows"]["melee_play"].as_array().unwrap().len(), 72);
        assert_eq!(record["result"]["seats"][5]["isHuman"], true);
        assert!(record.to_string().len() <= MAX_REPLAY_BYTES);
        tricks[0].trick_number = tricks[1].trick_number;
        let incomplete = build_record(&result, &table, &plays, &tricks, None, &[]);
        assert_eq!(incomplete["result"]["replayAvailable"], false);
        assert!(incomplete["rows"].is_null());
    }

    #[test]
    fn index_is_bounded_sorted_immutable_and_expires_at_seven_day_cutoff() {
        let entries = (0..35).map(|number| json!({
            "tableId": (9_007_199_254_740_993u64 + number).to_string(),
            "resolvedAtMicros": (1_795_000_000_000_000i64 + number as i64).to_string(),
            "winningScore": 70,
        })).collect();
        let cutoff = 1_795_000_000_000_005;
        let values = retain_summaries(entries, None, cutoff);
        assert_eq!(values.len(), INDEX_LIMIT);
        assert_eq!(values[0]["tableId"], "9007199254741027");
        assert_eq!(values[29]["resolvedAtMicros"], cutoff.to_string());
        let changed = json!({"tableId":"9007199254741027", "resolvedAtMicros":"1795000000000034", "winningScore":999});
        let duplicate = retain_summaries(values.clone(), Some(changed), cutoff);
        assert_eq!(duplicate, values);
        assert!(retain_summaries(duplicate, None, cutoff + 35).is_empty());
    }
}
