# Playability audit — 2026-11-16

**Continuation, 2026-11-17:** explicit recorded-round playback is now on the main
map, alongside guest exploration and a non-overlapping, scrollable navigation
layout. See [BOARD_ROUND_REPLAY.md](BOARD_ROUND_REPLAY.md) for implementation,
verification, limits, and the updated continuation priorities. The human live
journey is now locally verified in [HUMAN_MULTIPLAYER.md](HUMAN_MULTIPLAYER.md),
including a server turn-grace fix. Onboarding recovery/timezones and naming are
the next client priorities; operational staging acceptance remains separate.

## Outcome and scope

A first-time visitor can now open a free, isolated practice round from the welcome screen, play all twelve tricks against historical agents, see the result, and start another round. No account, birth details, wallet, new dependency, or paid API is required for this path.

This pass covered welcome → practice → legal card choice → AI turns → result → rematch/close, plus the live-round entry bar. It did **not** certify human multiplayer, registration, wallets, trading, AR, or production infrastructure. Existing avatar work remains in place; see [AGENT_COURT.md](AGENT_COURT.md). No deployment or commit was performed.

## Fixed

- **A real progression bug:** practice used to stop when an AI won and became the next leader. [practice-round.js](../src/alchm-chart/practice-round.js) advances AI turns before and after the human choice, validates cards against the shared rules engine, records each completed trick, and resolves exactly twelve. Zero-counter tricks remain zero; stale clicks never spend a different card.
- **First-play friction:** the welcome screen offers “Try a practice round” before registration. Explicit guest practice stays isolated from queues, territory, rewards, and live seat updates, including when a local table ID collides with a real table ID.
- **Unreachable cards:** long hands no longer center their first cards outside the scrollable area. Round panels scroll; compact laptop layouts show six readable seat cards; phones place the hand before the arena. Historical portraits and faction colors remain visible.
- **Navigation and results:** keyboard play, modal focus containment, Escape/focus restoration, result focus, a scrollable score ledger, and rematch with a fresh hand. Practice has no fabricated timer or live rewards. Opening Spoils mid-practice no longer declares a winner.
- **Misleading live signals:** the round bar waits for applied table/seat snapshots, distinguishes disconnected/empty/active states, and offers Watch/Resume for actual tables. Removed fabricated starting events from the live war ticker. Opening an empty zone in Watch mode no longer silently starts practice.
- **Lifecycle/race errors:** late HTTP responses cannot paint a newer war instance, subscription refresh cannot replace isolated practice, and switching to a newly seated live table remounts its callbacks. Onboarding handlers replace inline fallbacks instead of submitting twice.

Primary integration files: [faction-war.js](../src/alchm-chart/faction-war.js), [melee-table.js](../src/alchm-chart/melee-table.js), [main.js](../src/main.js), [dashboards.js](../src/net/dashboards.js), [index.html](../index.html), [app.js](../public/app.js), and their CSS.

## Verification

- `bun run test:client` — passing, including 207 court tests and the new practice tests.
- `bun test tests/practice-round.test.ts tests/live-standings.test.ts` — 26 passing, 2,040 assertions.
- The practice regression traverses all eleven zones: 132 complete tricks / 792 card plays, checking legality, winner-led turn order, exact counters, unique play IDs, and complete hand consumption.
- `bun run build` and `bun run test:smoke` — passing, with `index.html` and `observatory.html` entry points.
- Browser: a manually played twelve-trick guest round; desktop 1280×720 and phone 390×844; keyboard Enter play; fast-forward completion; result; twelve-card rematch; Escape returning focus to the welcome practice button. No console errors in the final check.
- Build still warns about large chunks: approximately 1,016 kB main and 725 kB Three.js (minified, before gzip). This is an outstanding performance concern, not a build failure. No FPS or low-end-device performance claim was verified.

## Next priorities and acceptance criteria

### 1. Make live historical rounds observable on the main map

**Highest impact for the avatar vision.** The browser showed changing live standings but no active historical participants. Code explains a likely cause: `melee_advance` in [server/src/reducers.rs](../server/src/reducers.rs) can run 96 steps, plays historical seats immediately, and is invoked inside `open_melee_round`. An all-historical twelve-trick game can therefore open and settle in one transaction. [board-participants.ts](../src/lib/agents/board-participants.ts) correctly projects only `Mustering` / `Seated` tables; resolved participants are not active players.

The explicit replay alternative was implemented on 2026-11-17; see the continuation above. A server-paced lifecycle remains optional future work. Investigate scheduler frequency, round opening cadence, storage/transaction cost, human grace periods, external-agent deadlines, and existing result retention before changing the reducer. Do not keep settled avatars falsely labeled as live or invent faction champions.

**Done when:** all actual historical participants appear in their real zone, each confirmed play/trick produces ordered avatar reactions, refresh/reconnect recovers the same state, and settlement occurs exactly once. A replay must say “Replay” and never change scores or territory. Preserve deterministic local rendering and avoid per-avatar runtime API calls.

### 2. Verify the complete human live journey

**Local acceptance completed 2026-11-17:** see [HUMAN_MULTIPLAYER.md](HUMAN_MULTIPLAYER.md)
for the real two-player/browser checks, fixes and remaining staging boundary.

Registration → explicit queue → seat assignment → private hand → legal play → reconnect → result needs an end-to-end check against an appropriate test database/account. A connected socket and a green local practice round are not proof of multiplayer readiness.

**Done when:** a fresh test player can complete a live round; queue and turn deadlines are explained; duplicate clicks/reconnection cannot duplicate a play; the private hand is never exposed; standings and settlement match authoritative rows. Include negative cases for no deck, closed zone, disconnect, and rejected reducer calls. Keep paid/wallet operations outside this free-play check.

### 3. Unify onboarding, navigation, and rules presentation

- Validate the existing natal-chart/registration flow and its fallback/default inputs; this pass only removed duplicate handlers. Explain pending/error states and allow recovery without repeating submission.
- Use consistent zone names. `live-standings.js` / `dashboards.js` still expose zero-based “House 0”, whereas the round view uses “House I”. Main zone cards still say “Skirmish Ready”; finish applying explicit Practice / Watch / Queue / Resume semantics across all entry points.
- Add a short rules explanation: legal-card restrictions, counter values, final-trick bonus, and score breakdown. Practice currently uses a simplified ladder and zero melds; reconcile that intentionally with live rules before claiming full scoring parity.
- If practice avatars are shown on the main board, use an explicitly labeled practice source that cannot enter the live participant feed or persist territory/rewards.

**Done when:** a new player understands the next action without knowing implementation terms, can recover from errors, and sees consistent names and rules across welcome, map, round, and results.

### 4. Measure and reduce startup/rendering cost

Profile the main bundle and first meaningful interaction on a modest phone. Investigate lazy loading wallet/DEX/secondary views and avoid rendering hidden surfaces. Preserve shared Three.js assets, the existing render budgets, and reduced-motion handling. Measure before choosing new rendering technology or adding dependencies.

### 5. Revalidate older infrastructure work separately

[PENDING.md](PENDING.md) contains older deployment, ledger, oracle, and chain notes. Their historical “Verified” labels are dated observations, not current service health. Do not activate unrelated services or rely on those notes as proof of production readiness. They do not block isolated practice.
