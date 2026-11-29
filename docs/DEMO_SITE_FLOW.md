# Pentacles demo site flow

The card navigation follow-up adds [shared card inspection](CARD_INSPECTION.md): hold a melee hand card without playing, or click a public/collection card, then cycle through artwork, current round readings, catalog stats, symbolism, and descriptions. Closing returns to the same cards; collection management remains an explicit action.

The 2026-11-28 follow-up adds [Zones & factions and live-play routing](ZONES_AND_LIVE_PLAY.md): map, journey, tutorial, and melee Tools → selected zone → resume a live seat / queue for the next deal / watch / review results / inspect in 3D. A paused practice deal takes precedence over starting a new one. Active and last-observed map placements are labeled separately, and confirmed cross-zone deployments move the same agent marker.

A further local follow-up on 2026-11-28 connects requested pool selection and the current practice hand to the chart and Meld Map. These adapter changes are verified locally and are not included in the production release evidence below.

Audited 2026-11-27 against the repository. Most “pages” are views within `/`, implemented as overlays or native dialogs. They do not have independent URLs or browser-history entries. The exception for players is the shared match link `/?reviewMatch=<tableId>&reviewAt=<resolvedAtMicros>`, which opens the exact archived round. `/manifold.html` and `/singularity.html` redirect to `/`. `/observatory.html` is an admin telemetry entry, and `/Pentacles_GDD.html` is a static design reference; neither belongs in the player demo journey.

## Player journey

The connected loop is setup → play → review → explore → play again. `window.openDemoGuide()` is the shared demo journey hub, reached from the persistent map action, welcome Explore demo, and melee Tools/results Explore Pentacles. It introduces each view and provides explicit Resume and player-setup actions.

Exploring detaches the exact unfinished practice table in the current page, preserving its `practiceId`, frozen deal, ordered plays, hand, and reserved entry. Rendering and automatic-play timers are destroyed while browsing. Resume recreates the table view without collecting again or reserving a second stake. `FactionWar.releasePracticeRound()` and `practiceTable` restoration distinguish this from X/Close, which intentionally ends the round and uses the existing cancellation/refund lifecycle. Local recording review is read-only and does not reserve an entry. Reload remains explicit unfinished-entry recovery because an active board is not restored across reload.

`validatePausedDemo(session, table)` rechecks ownership before resuming or taking a detached table into another practice entry point. If another tab recovered its entry, the table becomes suspended and cancellation reads the latest ledger without double-refunding it; setup can then offer the next valid action. The Court's `onClose(reason)` distinguishes `dismiss` from `navigate`: dismissing a Court opened from the journey returns to the hub, while its explicit onward actions open their destination without reopening a blocking hub. Programmatic cleanup also uses the navigation reason.

```mermaid
flowchart TD
    Welcome[Player setup: chart, vessel, E/S/M/S]
    Melee[Twelve-trick practice melee]
    Result[Round results and recorded tricks]
    Map[Sky map and site exploration]
    Journey[Explore Pentacles journey hub]
    Guide[How to play]
    Shared[Recent matches and live rounds]
    Replay[Recorded map replay]
    Court[3D Agent Court]
    Deck[My Pentacles: profile and deck]
    Chart[Alchm Chart: sky and pools]
    Stars[Star-Dex]
    Dossier[Faction, planet, star and constellation dossiers]
    Pools[Constellation pools]
    Melds[Meld Map and rules]
    Vessel[Alchm Vessel treasury]
    Live[Registered live play]
    Welcome --> Melee --> Result
    Welcome --> Guide
    Welcome --> Map
    Welcome --> Journey
    Melee --> Journey
    Result --> Journey
    Journey --> Map
    Journey --> Melee
    Result --> Map
    Map --> Melee
    Map --> Welcome
    Map --> Shared --> Replay --> Shared
    Shared --> Live
    Map --> Court --> Melee
    Court --> Live
    Map --> Deck --> Vessel
    Deck --> Welcome
    Map --> Chart
    Map --> Stars --> Dossier --> Pools
    Map --> Dossier
    Map --> Pools
    Map --> Melds
    Map --> Guide --> Melee
    Guide --> Shared
```

This graph describes the player-facing journey; the disconnected paths found at audit start are recorded below. Individual destinations remain reusable from ordinary site controls as well as the journey hub.

## View inventory

| View | Goal and entry | Return and onward actions | Data scope / implementation |
|---|---|---|---|
| Player setup | First load; choose name, faction, moment/birth chart, avatar and entry | Collect/forge/play, explore map, tutorial; exact recovery of interrupted entry | Local profile, training wallet and appearance. `src/onboarding/quick-start.js`, `src/main.js`, `index.html` |
| Explore Pentacles journey hub | Welcome Explore demo; persistent map action; melee Tools/results | Resume current practice, setup, map, deck, Court, shared/local review, chart, Star-Dex, Meld Map, Pools, tutorial/live rounds | Shared transition owner; preserves the exact same-page practice reservation. `window.openDemoGuide()` and `src/main.js` integration |
| Practice melee | Setup primary action; map Practice; agent inspector; Court play action | Pinned hand, paced agents, twelve trick reviews; results, retry/new deal, Close | Browser-local legal-card engine and receipt, simulated opponents/stakes. `src/alchm-chart/faction-war.js`, `melee-table.js`, `practice-round.js`, `demo-session.js` |
| Practice results / local history | Finish twelve tricks; Spoils; Review this round; Local rounds | Per-trick choice, initial-deal retry, new deal, inspect arena, close | Newest twelve complete local recordings. Reviewing never awards twice. `melee-table.js`, `demo-session.js` |
| Sky map | Explore setup; close ordinary overlays; desktop map / mobile Sky Map | Zone practice/live tables, Court, My Pentacles, chart, Star-Dex, Meld Map, guide, recent matches and avatar inspectors | Current sky, live territory/feed where connected; local simulation where identified. `public/app.js`, `src/lib/agents/board-avatar-layer.ts` |
| Zones & factions | Map primary action; journey hub; tutorial; melee Tools; Court live options | Eleven territories and access requirements; ten faction rosters; actual active or last-observed participants; resume/play/watch/queue, results, setup and Court | Public subscribed ownership, seats, tables, player/agent identity and queues. Missing data stays unconfirmed. `src/shared/zone-guide.js`, `src/onboarding/zone-guide-view.js` |
| Melee Manifold / Faction War | Dashboard action, All Rounds, map zones, Court | Select any of eleven zones, watch current/settled table, practice, queue for eligible live seat, faction and agent inspections | Live public tables and owner state; own private hand only. `src/main.js`, `src/alchm-chart/faction-war.js` |
| Live table / settled spoils | Zone or exact public table action | Public ordered trick log, confirmed score/resource settlement, next live round, practice | Server-authoritative records; no private opponent hands. `melee-table.js`, `war-model.js` |
| Recent matches / live round browser | Map controls; tutorial review action; shared match URL | Zone filter, ongoing/completed modes, selected match results, recorded trick breakdown, replay, share link, Back to map | Shared seven-day archive; newest thirty completed matches per zone. `board-avatar-layer.ts`, `match-review.ts` |
| Map replay | Replay last round; replay selected completed match | Event/trick stepping, playback, Match results, Return to live | Recorded public play events on present-day map/profile presentation. `board-avatar-layer.ts`, `board-replay.ts` |
| Historical agent inspector / roster | Map avatar or Agents roster | Full figure/face view; current round progress; watch table or practice; Close | Public historical identity, avatar and metrics. `board-avatar-layer.ts` |
| 3D Agent Court | Dashboard; table Tools → 3D Court; zone inspector | Inspect zone/vessel, camera controls, live/examples toggle, rounds, practice, Back to sky | Live subscribed public data; example vessels require explicit choice. `src/main.js`, `src/lib/agents/court-view.ts` |
| My Pentacles | Journey hub; dashboard; Tarot Hand primary action; keyboard shortcut | Training view: saved vessel/chart, generated practice cards, wallet, setup and journey actions. Registered observatory: deck, siege loadout/fusion, Tip the Scales and Alchm Vessel treasury. Close returns to site | Explicit `demoProfile` adapter supplies training state from setup without changing the registered player or collection. The journey always selects training mode; the ordinary entry also uses it when no registered chart exists. `src/alchm-chart/my-pentacles.js`, `src/main.js` |
| Alchm Chart | Dashboard; pools Swap/Seed entry | Requested constellation inspector, including ID 0; mundane/natal/transit frames, observer/city/time changes, decans; missing-natal CTA to player setup; Close | Ephemeris and registered natal provider; current reserve provider is simulated and labeled separately from the training wallet. Seed is inspection only; unavailable swaps are explicit. `src/alchm-chart/index.js`, `render-pools.js`, `src/main.js` |
| Star-Dex | Dashboard; horizon/AR star action | Search/filter star catalog; locate selected star on map; enter selected zone; camera/AR action; Close | Real-sky catalog and observer data. `public/star-dex-ui.js` |
| Faction dossier | Faction standings, decan ruler, map factions | Browse ten factions, doctrine/deck/agents tabs, open planetary agent dossier, Close | Faction reference data and live readouts. `public/faction-page.js` |
| Planet / star dossier | Map planet marker; faction agent action; star action | Oracle/chat, jings, planet word-game tab, associated pools; Enter pool; Close | Separate legacy oracle/word-game mechanics, not the twelve-trick melee. `public/agent-page.js` |
| Constellation dossier | Map constellation shape | Members, horizon/pool status, constellation blocks, Enter pool, Close | Current sky/pool information and block actions. `public/constellation-page.js` |
| Constellation Pools | Right sidebar Pools tab; dossier Enter pool | Observer city selection, pool availability, trace/attestation/seed flow, Swap/Seed chart entry | Existing pool balances and wallet policy; not the local Demo Pentacle ledger. Mobile requires Hand view plus `tab-pools`. `public/app.js`, `src/web3/pools-ui.js` |
| Meld Map / Rules Codex | Dashboard action; journey hub | Current practice hand, labeled samples; Rules & Math; Tree, number/court/decan combinations; Close | Human-only detached remaining hand and frozen ladder via `readPracticeHand()`. Starting meld score is unchanged; remaining-card analysis is informational. No opponent hands or gameplay methods are exposed. `public/meld-map.js`, `src/alchm-chart/practice-hand.js` |
| Player guide | Setup How to play; journey hub; map Learn to play | Six steps, practice/resume, recent matches, return to caller | Read-only instruction; explicit action buttons change views. Setup and journey callbacks support shared review without registering a player. `src/lib/agents/player-guide.ts`, `src/main.js` |
| Alchm Vessel treasury | My Pentacles → Alchm Vessel | Cross-app resource/treasury readings; opens kitchen transmutation in a new tab; Close | Cross-app authenticated treasury, separate from local training balances. `src/ui/vessel-drawer.js` |
| Faucet | Daily/resource UI and notification action | Daily, gameplay, decan allocation explanations; claim where eligible; Close | Live/faucet policy, separate from 24-resource training collections. `src/faucet/faucet-ui.js` |
| Sign-in / live registration | Header sign-in; Ready for live play; faction queue onboarding | Profiles, Astral Key, Web3 tabs; registration/faction creation; cancel | Persistent live identity is optional for demo play. `public/app.js`, `src/net/register.js`, `index.html` |
| Privacy / device prompts | Storage choice; geolocation/AR controls | Return to caller after choice | Privacy policy external link; native device permissions only when explicitly used. `index.html`, `public/app.js` |
| Admin Observatory | Hidden admin action or `/observatory.html` | Owner-gated telemetry, return to site | Administrative readouts; no demo progression dependency. `observatory.html`, `src/main.js` |

## Disconnections resolved and remaining follow-ups

| Finding at audit start | User-visible consequence | Improvement / follow-up |
|---|---|---|
| Welcome-launched practice Close always reopens setup; results only offer replay/rematch/close | Completing a match does not introduce the rest of the site | Implemented persistent Explore demo launcher, welcome Explore demo, and Tools/results Explore Pentacles with resume, exploration, and recording actions. |
| Table Tools → 3D Court first calls `closeAgentProfile()` | An unfinished practice entry is cancelled/refunded and the current board is destroyed before inspection | Implemented table release/restore: browsing stops rendering and timers while preserving the original entry and deal. X/Close still intentionally ends the round. |
| `openAgentCourt` ignores its `{zoneId}` argument | Inspecting House/Spire/Crown from a table can land on an unrelated map selection | Implemented forwarding of the caller's zone to Court. |
| Quick-start profile differs from the registered state read by My Pentacles | Demo player creates a chart/avatar, then sees “No natal chart sealed yet” | Implemented an explicit training profile/deck/chart/wallet view without registering or minting live assets. Alchm Chart's natal provider remains the registered natal chart; its general sky exploration remains available. |
| Forge / missing-natal CTAs directly show legacy onboarding DOM | They bypass setup wallet refresh and focus behavior | My Pentacles and Alchm Chart now use the common player-setup opening method. |
| Welcome guide has no recent-match review callback | Tutorial review action is disabled in the first-time route | Implemented shared match review from both the welcome tutorial and journey tutorial. |
| Dossier Enter pool only activates the Pools tab | On a phone still showing Map/Dashboard, the requested Pools panel remains hidden | Implemented `switchMobileView('hand')` in both dossier actions. |
| All major overlays independently listen for Escape and manage body classes | Stacking unrelated overlays can close underlying views or lose intended focus/scroll state | Journey transitions close the previous exploration destination; melee Escape handlers respect native dialogs and handled events. Court dismissal returns to the hub; onward navigation suppresses that return. |
| Court onward actions invoke the same close callback as dismissal | An onward table opens behind the hub that was just reopened | Implemented `dismiss`/`navigate` close reasons so the requested table opens without a blocking hub. |
| Another tab recovers an entry while its table is detached | A stale Resume action or setup refresh could repeatedly fail | Implemented `validatePausedDemo`: ownership failure suspends the detached table and safely merges the latest ledger. Covered by a real two-session regression. |
| Pool Swap/Seed passes `constId` to `openAlchmChart`, whose wrapper ignores arguments | The general chart opens without selecting the requested pool | Implemented locally: pass pool ID and intent through a stable DEX navigation bridge into `selectPool()`, with loading/failure labels and protection against stale reads. The bridge works before and after lazy module loading. |
| Meld Map advisor's “Live Game Hand” reads the older `window.melee` | It may not reflect the current twelve-trick demo hand | Implemented locally: park the deal and inject a read-only snapshot of the remaining human hand. Samples are labeled, and unavailable practice never silently falls back to a sample. |

## Acceptance journeys

1. First visit → customize vessel/moment chart → collect/forge → play one card → explore the site → return to the same round, hand, trick, and entry. Exploring must not issue a second grant or stake.
2. Finish twelve tricks → review any recorded trick → inspect winner, score, Pentacle prize, and E/S/M/S → open map / Court / deck / guide → find a clear route to another practice round.
3. Select a particular zone from melee → inspect it in 3D → return to the same round. Check House 0, Spire 5, and Crown 10.
4. On a 390-pixel phone, open a constellation or planetary dossier from the Map, then Enter pool. The dossier closes, Hand view opens, Pools is selected, and the existing trace preparation targets the selected constellation.
5. Browse Recent matches → choose a completed match → inspect twelve trick results → replay → return to live; shared match links open the same archived record. Private hands remain hidden.
6. Explore without an account, wallet, WebGL, or live connection. Unavailable live features explain their state while practice remains available. No silent live registration, transfer, pool spend, or reward credit occurs.
7. Intentionally close an unfinished practice round → exactly one source-resource refund; reload an unfinished entry → explicit recovery; another tab's recovery pauses the stale board; completed recording review never pays twice.
8. Play one card → Meld Map → inspect eleven remaining cards and frozen ladder → select a labeled sample → return to your hand → resume with the same entry. Inspecting cannot change the starting meld score.
9. Open Swap for pool 0 before loading the Pools panel → Orion; open Seed for pool 2 on the reused chart → Cassiopeia with explicit inspection-only wording. Delayed reads must not replace another selection or reopen a closed inspector.

## Observed acceptance

Local browser acceptance confirmed one authored card and the remaining eleven-card hand survived My Pentacles → Resume and Court → Resume with the same reserved stake. Tools → Court → Escape returned through the journey hub. Court's own onward action opened the requested table without leaving the hub in front of it.

A saved local recording opened read-only with all twelve trick choices and no new wager or wallet change. The shared Recent matches archive was populated. At 390 × 844, the hub, Pools, Star-Dex, Meld Map, Alchm Chart, and tutorial were reachable and usable. These observations cover the connected exploration paths; the full acceptance list above also records ongoing regression scenarios, including the specific mobile dossier Enter pool flow.

The two classic dossier changes pass JavaScript syntax checks and `git diff --check`. There is no existing classic dossier DOM harness. Navigation/setup/pacing checks passed 31 tests with 420 assertions during the focused review, with later coverage added for detached ownership conflicts. See [training economy and recording policy](DEMO_TRAINING_LOOP.md) and [quantity definitions](MELEE_QUANTITIES.md) for the authoritative local demo rules.

## Local adapter verification — 2026-11-28

The full client suite passed. Final onboarding/navigation coverage passed 67 tests with 839 assertions, including six new adapter tests with 41 assertions. Tests cover real funded-practice park/resume, detached data, exclusion of other/private/review hands, sample and unavailable labeling, pool ID 0, delayed or failed reads, and focus restoration. Final production build and smoke checks passed, including eager navigation registration and preservation of that bridge after lazy DEX loading. Existing large-bundle warnings remain.

In the built app, one card was played before Tools → Explore → Meld Map. The advisor showed eleven remaining cards and the starting meld score; switching to a sample and back, closing, opening the chart and resuming retained the eleven-card hand, 23.0000 total E/S/M/S, 0.2500 reserved Demo Pentacles and 1.5000 pot. Phone acceptance at 390×844 covered Meld Map and pool inspector bounds. At 844×390, a 650 ms hold opened The Sun, keyboard paging reached Symbolism, and Escape returned focus to the same card without playing it; navigation controls remained visible.

A temporary browser harness called the actual `Pentacles.dex.openSwap(0)` and `openSeed(2)` routes before visiting Pools. First mount selected Orion (Spirit/Substance, simulated depth 60/60); chart reuse selected Cassiopeia (Essence/Matter, simulated depth 134/166), with unavailable seeding and swaps clearly stated. The top-level check had no console errors; the iframe harness also logged an unlocated `MutationObserver.observe` non-Node error, which remains unexplained. The test harness was removed and test entries explicitly refunded/recovered.

These checks do not establish production multiplayer, real touch-device scroll/hold behavior, low-end rendering performance, or correctness of all legacy Rules & Math / sample receipt content. Those remain separate follow-ups. No production frontend or database was changed by this adapter session.

## Prior release verification

The complete `test:client` command passed, including 545 Bun tests across its grouped suites plus the standalone gameplay, routing, card, and chart checks. The production build, smoke checks, and scoped whitespace checks passed. An old onboarding fixture now restores global property descriptors correctly so the new DOM suites can run in the same process.

The production deployment is `dpl_CsKxYiQzcryU8cYw5jmtGFqwFxj2`. Both `pentacles.alchm.kitchen` and `pentacles.vercel.app` served the tested HTML SHA-256 `b99bd25dec435c62573b538882cb0334d3dffebecdcad05421f6a115574ca11d` and all five existing response security headers.

Production browser acceptance played one card, browsed the player's training profile/deck/wallet, resumed with eleven cards and the original public plays, finished all twelve tricks, and opened results → Explore Pentacles → saved read-only recording → map. The player won with 155 Pentacles; the 1.5000 Demo Pentacle pot remained 1.5000 after recording review, with six saved matches before and after review. The map exposed the guide again with no new round running. Local two-tab acceptance also recovered a paused entry elsewhere: stale Resume disappeared, player setup became playable, and both tabs showed exactly the same wallet without a duplicate refund.

No database or server rollout was required for that release. Same-page resume is intentional; page reload uses explicit entry recovery rather than persisted active-board resumption. The two adapter follow-ups were subsequently implemented locally as recorded above; existing large-bundle warnings and broader acceptance work remain.

## Player-state follow-up — 2026-11-29

The Pools account panel now uses the caller's private stake view, preserves atom
precision, and distinguishes unavailable, empty, accrued, and pending states.
It uses a separate host from the sky list; demo hub navigation triggers the same
lazy loading boundary as tab navigation. The browser verified city changes do not
erase account state. Receipt trade/transfer actions remain explicitly unavailable.
Meld Rules & Math now reflects captured-plus-starting-meld scoring and local demo
entries. Keyboard opening was verified in the built site with no top-level console
errors. Full client/contract/parity/smoke suite passes. No deployment was performed.
