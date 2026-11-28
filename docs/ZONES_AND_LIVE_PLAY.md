# Zones, factions, and live play

Implemented and browser checked on 2026-11-28. The **Zones & factions** action is available on the sky map, in Explore Pentacles, in the tutorial, and in melee Tools. It opens one guide for the eleven territories, ten planetary factions, and 71 historical agents.

## Territory rules

| Territory | Entry requirement | Territory weight |
|---|---|---|
| Houses I–V (IDs 0–4) | Every faction may enter | 1 |
| Spires I–V (IDs 5–9) | Hold House j or House (j−1), wrapping I back to V | 2 |
| Crown (ID 10) | Hold at least two Spires | 3 |

For example, Spire I requires House I or V; Spire II requires House II or I. The guide uses the existing `canAccessZone` model and real subscribed ownership. Unknown ownership cannot grant access. Territory ownership, terrain trump, and a participant's faction are distinct. Historical agents can represent their factions at different zones between deals.

The faction catalog lists each agent's canonical faction. A roster entry alone never creates a marker or claims the agent is currently playing. The selected territory shows actual public participants and their factions separately from its owner.

## Play, watch, and review

The server deals fixed hands to 2–6 seats, at most one seat per faction. A new player cannot insert a seat into a hand already dealt. The interface therefore offers:

- **Play your live hand** for a registered player already seated, including a shortcut to a seat in another zone.
- **Join next deal** for an eligible registered player. The authoritative `join_melee_queue` reducer accepts or rejects the request. A queue requests the faction's next seat; it does not guarantee a seat or deal time.
- **Watch ongoing round** for an observed active table, passing its exact table ID. Queued players can watch while waiting and manage their queue from the table view.
- **Set up live player** for a guest. This opens registration preparation; viewing the guide never registers a player or queues them.
- **Recent round results** for the selected zone, opening its latest observed completed match when available. The shared archive has final scores, recorded rewards, territory outcomes, all twelve tricks, replay, and sharing within the seven-day retention policy.
- **Practice here**, or **Resume practice** when an existing deal is paused. Selecting another zone cannot silently replace a funded practice deal.

Court's **Live play options** enters the same guide. Its watch/results button describes the observed table state. No interface promises an immediate seat in an agent-only hand.

## Agent positions and movement

The map joins real seats, tables, and canonical agent identities. Its active tables are Mustering, Seated, or Playing. Fast worker matches may resolve within one database transaction, so a socket can receive a completed table without ever observing its active state.

Between deals, the map retains explicitly labeled **last observed** completed-table locations. The status reports active and last-observed counts separately. The inspector opens the relevant round results for a completed observation. Humans, unknown NPCs, missing identities, and unseated catalog agents are never invented as map markers.

Each historical agent has one stable marker identity. A newer observed deployment moves that marker instead of cloning it in both zones. The layer interpolates for 1.2 seconds along the shorter azimuth path; reduced-motion mode snaps to the confirmed destination. If a new table arrives before its seat rows, the old confirmed location remains until placement can be resolved. Reconnect establishes a new baseline without inventing a journey.

The zone guide records up to twelve real changes of table location observed during this visit. Each entry links to the destination in the 3D Court. This is an in-memory observation list, not a persistent server movement archive. The existing Court bridge also animates cross-zone deployment and exposes arrivals in its timeline.

## Implementation and verification

`src/shared/zone-guide.js` owns the public read model; `src/onboarding/zone-guide-view.js` owns subscriptions and explicit destinations. The map's placement/interpolation remains in `board-participants.ts` and `board-avatar-layer.ts`. `src/main.js` connects those actions to setup, live tables, archived review, practice, and Court.

Regression checks cover access gates, canonical identities, owner/participant separation, exact table IDs, duplicate queue guards, seats elsewhere, disconnects, real deployment observations, partial seat snapshots, stable marker identity, reduced motion, and preserving a paused wager. Court navigation is checked against its actual view controller.

Local browser acceptance confirmed eleven zones and ten rosters, House/Spire/Crown explanations, phone layout at 390×844 without horizontal overflow, exact Spire I results with all twelve tricks and E/S/M/S, guest setup without registration, and resuming the original practice stake after selecting a different zone. Natural live updates produced multiple deployment entries, including House III → Spire V and Crown → House V. Browser error logs were empty. Queue admission and private-hand resumption are covered by controller/server-contract tests; no real player was registered or queued during browser QA.

The full client suite passed before the final Court wording change; the focused 48-test run passed afterward, including Court, zones, and movement. The production build passed with the existing large-chunk warning. No server/schema change is part of this slice.

## Production verification

Deployed as `dpl_AeacwNAKFqaieYEv6ivvDvxNWzxk`. Both `pentacles.alchm.kitchen` and `pentacles.vercel.app` returned HTTP 200 with the tested HTML SHA-256 `ae1362cdd8e1893e019d5dfd5cdd893ab4bdcd82fb053402c673214270ac75c6` and all five existing security headers.

Production browser acceptance confirmed synced public territory/participant data, an eligible registered player's enabled **Join next deal** action, and House I match 58120 (round 7163) with its final scoreboard, E/S/M/S credits, and all twelve card-by-card trick results. Court → **Live play options** returned to the zone guide. Browser error logs were empty. No queue request, live play, or registration was submitted during this check.
