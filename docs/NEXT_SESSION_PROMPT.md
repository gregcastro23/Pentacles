# Prompt — Next Development Session

## Release handoff for December 2, 2026

Maincloud `asol` is serving production reads again. The #79 staging upgrade
preserved all 214,946 exported rows and passed the claim-recovery, Erode and
private Oracle checks. Build the AR Foundation release player before promoting
#79 and merging the four PRs. The production settlement ceremony and two-player
acceptance follow the merge. See [PR #79](https://github.com/gregcastro23/Pentacles/pull/79)
for the rehearsal record.

Review [PR #78](https://github.com/gregcastro23/Pentacles/pull/78) for gameplay and the legacy account UI, [PR #79](https://github.com/gregcastro23/Pentacles/pull/79) for ledger and Unity, and [PR #80](https://github.com/gregcastro23/Pentacles/pull/80) for ASOL custody and trading. The ASOL branch builds on #78. Review the operational follow-up after the ASOL branch. See the [release backlog](PENDING.md) for the production database, role and approval gates. The sections below preserve the earlier acceptance history.

A local Chromium run exercised the built `e76f48f` client from navigation through opening **Explore demo**. Each profile used three fresh browser contexts, a loopback Vite preview, blocked external HTTP and WebSockets, and Chromium's default motion preference. The table shows medians. The guided interaction includes browser automation and animation time.

| Profile | First contentful paint | Demo guide visible | Cumulative script time | Layout count |
| --- | ---: | ---: | ---: | ---: |
| 1440 × 900 desktop, native CPU | 88 ms | 1,637 ms | 175 ms | 20 |
| 390 × 844 touch viewport, 4× CPU slowdown | 132 ms | 2,340 ms | 460 ms | 27 |

The production build measured 353.30 kB gzipped for main, 184.98 kB for Three and 54.17 kB for the ASOL transaction chunk. Target-phone GPU timing and production network latency still need a device run.

Baseline: [#77 — Demo-first melee, match review, and card exploration](https://github.com/gregcastro23/Pentacles/pull/77) merged into `main` as `25af54a` on 2026-11-28. The original workspace remains preserved; new PRs are prepared in an isolated checkout from current main.

Updated 2026-11-28. Continue work in `/Users/cookingwithcastro/Desktop/Spacetimedbhackathon/Pentacles`.

## Objective

Keep improving the playable demo as the first experience, with clear navigation into the rest of Pentacles. Preserve the player’s customized vessel, chart, E/S/M/S wallet, reserved entry, hand, and recorded results while exploring. Use the implementation and measured browser behavior as evidence; do not assume the rendering, multiplayer, or settlement systems are feature-complete.

Read these first rather than repeating the initial audit:

- [Demo site flow and remaining disconnections](DEMO_SITE_FLOW.md)
- [Training economy, recording, recovery, and ownership rules](DEMO_TRAINING_LOOP.md)
- [Authoritative gameplay quantities](MELEE_QUANTITIES.md)
- [Zones, factions, live admission, and observed movement](ZONES_AND_LIVE_PLAY.md)
- [Shared seven-day replays and server rollout evidence](BOARD_ROUND_REPLAY.md)
- [Card inspection and latest release verification](CARD_INSPECTION.md)
- [Avatar/Court implementation](AGENT_COURT.md)
- [Local human multiplayer acceptance](HUMAN_MULTIPLAYER.md)

## Current shipped experience

- Welcome starts with name, faction, current-moment or birth chart, customizable procedural 3D avatar, chart-distributed demo E/S/M/S, and an explicit wager. The default 0.25 of each resource becomes 0.25 Demo Pentacles; five simulated opponents match the entry. Follow `MELEE_QUANTITIES.md` and the economy implementation before changing numbers. Scoring Pentacles, entry/prize Pentacles, and resource balances are distinct.
- The twelve-trick demo has a pinned, horizontally browsable hand, visible one-card-at-a-time historical-agent pacing, legal-card explanations, per-trick review, results, four-resource awards, saved local recordings, retry, and new deals. Reviewing cannot pay twice.
- Explore Pentacles parks the same-page practice deal, including its entry. Resuming cannot silently fund a replacement. Page reload uses explicit unfinished-entry recovery rather than persistent active-board resumption. Other-tab recovery invalidates stale ownership.
- The site journey links map, zones/factions, Court, My Pentacles training profile/deck/wallet, setup, chart, Star-Dex, Meld Map, pools, tutorial, and shared/local review. Classic dossier Enter pool closes the dossier and reaches the selected pool on phones.
- Zones & factions explains all eleven territories, their actual owners, access requirements, ten faction rosters, and 71 historical agents. Ownership and participant faction are separate. Houses are open; Spire j requires House j or the previous House (wrapping I to V); Crown requires two Spires.
- Live hands have fixed seats once dealt. Already-seated players can resume their private hand; new players request the next eligible deal and watch while waiting. Queueing does not guarantee a seat or start time. Registration and queueing remain explicit actions.
- The map separates active seats from last-observed completed-table locations. Each historical identity has one stable marker; real newer cross-zone observations move it instead of cloning it. Reduced motion snaps to the confirmed destination. Reconnect establishes a new baseline. The guide’s deployment list lasts only this visit; it is not a persistent movement archive.
- Shared completed-match review has exact final scores, territory outcomes, nominal versus actually credited E/S/M/S, twelve card-by-card tricks, replay, and share links. The chooser lists the newest thirty matches per zone; exact links can reach older recordings within seven days. Private opponent hands are never exposed. Historical-only avatar playback and mixed-human textual logs have different eligibility.
- Cards have a shared variable-page inspector: artwork, current melee readings when supplied, actual collection stats, Sacred Seven, eleven stored planetary attributes, symbolism/affinities, and meanings. Hold a hand card for 450 ms or use I/F2 to inspect without playing; a short tap/Enter still plays a legal hand card. Public and collection cards open on click. Escape returns focus to the same or replacement tile. Phone detail content scrolls while navigation remains visible.
- The card inspector uses the current referee and frozen round ladder for melee readings. Do not use the static registry’s trick power as authority; the Fool is the Excuse and cannot win. Face-down cards reveal no identity/readings. Roman-rank generated Majors and the Fool now have correct training-deck names/artwork; inspecting does not mutate the deal.
- Procedural historical likenesses, portrait faces, faction styling, customizable player vessels, foot rings, traversal, and clash choreography already exist. See the Court docs and source before adding a new asset pipeline. A loader/fallback path is not evidence that a full external humanoid asset catalog exists.

## Local navigation adapter follow-up — 2026-11-28

The first continuation slice is implemented and prepared on `codex/exploration-adapters` for a follow-up PR against merged main. It has not been deployed. Preserve the original workspace dirty tree on its old `main`.

- Pool Swap/Seed now carry `constId` (including 0) and intent into `AlchmChart.selectPool()`. The selected constellation is visible while reserves load; stale responses cannot replace a newer selection or reopen a closed inspector. Seed explicitly says inspection only. Simulated reserves are labeled separately from the training wallet, and unavailable swaps say so.
- `Pentacles.dex` now exposes a stable navigation bridge before the optional Pools UI loads. Lazy DEX loading adds its exports without mutating the read-only module namespace or losing navigation. Production smoke checks cover both phases.
- Meld Map consumes `readPracticeHand()` through an injected source instead of `window.melee`. It shows only the human's remaining cards and frozen deal ladder, with a detached copy and unchanged starting meld score. Samples are labeled; an explicitly requested unavailable practice hand never silently becomes a sample. Opening from practice parks the same deal. Keyboard sample switching retains focus; Escape closes and returns focus.
- Full `test:client` passed during this follow-up. Final `test:onboarding` passed 67 tests / 839 assertions, including six adapter tests / 41 assertions. Production build and smoke passed after the final DEX bridge fix; existing bundle warnings remain. No server, parity, or deployment checks were rerun for these frontend-only edits.
- Built-browser acceptance played one card, inspected the eleven remaining cards in Meld Map, switched samples and returned, browsed the chart, and resumed the same hand with 23.0000 total E/S/M/S, 0.2500 reserved Demo Pentacles and a 1.5000 pot. A 390×844 layout check covered Meld Map and the pool inspector; an 844×390 check covered a 650 ms card hold, keyboard paging and focus return without playing another card. A temporary route harness verified first-open Swap(0) → Orion and reused Seed(2) → Cassiopeia. Test reservations were explicitly refunded/recovered afterward.
- The top-level browser check had no console errors. The iframe-only route harness logged an unlocated `MutationObserver.observe` non-Node error, including on the final run; navigation still passed. Its source was not established, so do not describe all browser logs as clean. The temporary harness is removed from build output.

See `tests/exploration-adapters.test.ts`, `src/alchm-chart/practice-hand.js`, and [DEMO_SITE_FLOW.md](DEMO_SITE_FLOW.md) for the implementation boundaries and remaining acceptance work.

## Prior release and verification evidence

Latest frontend: [pentacles.alchm.kitchen](https://pentacles.alchm.kitchen/) and [pentacles.vercel.app](https://pentacles.vercel.app/), deployment `dpl_51TPnSZzyu9LPq8FBocSE7gP5S25`. Both returned the tested HTML SHA-256 `0026c16d8e84f65bad623f32516911e28454d66df6ed37bf51328c6986ae8b79` and all five existing security headers. `CARD_INSPECTION.md` records production navigation checks. No live player was registered, queued, fused, or reassigned during the latest browser acceptance.

The compatible replay/reward module was published on 2026-11-27; see `BOARD_ROUND_REPLAY.md` for natural historical-match acceptance and module evidence. Its rollout supersedes older local-only wording in `HUMAN_MULTIPLAYER.md`. The latest card/zone frontend releases did not republish the database. A fresh two-human production match still has not been accepted end to end.

Checks from the prior release session include the full client suite, production build/smoke, 50 focused card/navigation tests, generated training-deck tests, 139 Rust tests (one existing ignored harness), 420 JS/Rust parity cases, and a release WASM build. The complete CI-equivalent `test:all` result is recorded in the PR. Do not copy old test counts as current assertions.

PR #77 CI exposed an order-dependent test leak: a bridge settlement left authoritative seal tiers in the shared `liveWalletSync` cache, so a later Court test mounted an avatar with 11 shards while expecting the untouched 12-shard fixture. The fixture itself was not mutated and production cache rehydration was correct. Both test suites now reset the cache before/after each test. `test:court:isolation` runs the real bridge/Court suites with seed 7 and is included in `test:court`; keep that regression rather than lowering the shard expectation or pinning CI to an older Bun.

Browser checks covered a real 650 ms hold retaining twelve cards and the funded entry, normal legal play afterward, public-card inspection, all 28 generated chart-card names/art, the Fool’s metadata, focus restoration, desktop and 390×844 phone layouts, live zone observations, real deployments, exact shared results with twelve tricks, and production sidebar → inspector → My Pentacles → collection inspection. Error logs were empty. Bundle warnings remain; these checks do not establish low-end-device performance.

Useful commands (avoid automatic environment-file loading):

```sh
bun --no-env-file run test:client
bun --no-env-file run test:all
bun --no-env-file run build
bun --no-env-file run test:smoke
bun --no-env-file run test:parity
cargo test --locked --offline --manifest-path server/Cargo.toml
cargo build --locked --offline --release --target wasm32-unknown-unknown --manifest-path server/Cargo.toml
```

## Next useful slices

1. **Review and integrate the local navigation adapters.** The two adapters are now implemented and locally verified above. Inspect the scoped diff before integrating or releasing the follow-up PR. A separate content audit should reconcile the remaining legacy Meld Rules & Math text and the Pools panel's sample receipt / star-ID assumptions with current gameplay; the adapter fix does not establish those broader claims.
2. **Continue device and accessibility acceptance.** Check mouse/touch hold versus scroll/drag, keyboard card paging and focus return during live repaint, small-height screens, and navigating between review, Court, deck, setup, and the original practice round. Do not let inspection submit a card, fuse copies, equip a card, or create another entry.
3. **Complete production multiplayer acceptance separately.** Use designated test identities and explicit queue/deal actions; verify private hand visibility, human turn grace, reconnect, result recording, and requeue. Historical-agent archives do not prove the production human loop. Do not silently register or play using the user’s identity.
4. **Measure startup and rendering before optimizing.** Capture first meaningful interaction, CPU/GPU/render counts, and modest-phone behavior. Preserve shared Three.js assets, offscreen budgets, and reduced motion. The large main bundle is an observed warning, not an invented performance diagnosis.

## Working and release constraints

- Preserve unrelated changes. Before staging, inspect the dirty tree and PR scope; do not reset or clean the user’s workspace.
- Git fetch encountered a broken duplicate loose ref named `main 2` on 2026-11-28. The PR was prepared in an isolated checkout to preserve the original metadata. Inspect branch/ref health before new Git operations; do not remove duplicate refs or stashes without preserving them.
- Leave the unrelated duplicate `server/vendor/alchm-astro-core/LICENSE 2` untracked. Never include ignored database backups, environment files, credentials, node_modules, build output, or temporary deployment artifacts.
- Temp test/release artifacts: `/private/tmp/pentacles-card-inspect-RwxBNu`; isolated PR checkout: `/private/tmp/pentacles-pr-wrKpFQ/repo`. These may disappear; repository docs and PR evidence are the durable record.
- Deploy isolated prebuilt `dist/` output using the existing Vercel project and route/security-header config. Do not read the dataless `.vercelignore` or publish the whole dirty workspace. Confirm both production aliases and the built HTML hash after a release.
- Reuse the current local dev server if appropriate. Use the built preview for sustained browser acceptance so HMR edits cannot interrupt the funded round. Do not infer authorization for database resets, mainnet transactions, or unrelated infrastructure changes from this handoff.

## Suggested skills

Use `codebase-design` for the chart/Meld read adapters, `diagnosing-bugs` for reproduced navigation or performance failures, and `code-review` for a requested review of the PR against this scope. Use `use-railway` when actually inspecting or changing Railway infrastructure. Read each applicable skill before using it; keep ordinary demo UI work local to this repository.
