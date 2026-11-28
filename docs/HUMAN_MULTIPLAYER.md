# Human multiplayer verification — 2026-11-17

## Outcome and boundary

The current source completes registration → explicit queue → human seat → private
twelve-card hand → legal play → reconnect → authoritative result against an
isolated local SpacetimeDB 2.10 instance. Two independent test identities played
24 cards across twelve tricks through real HTTP reducers and WebSocket
subscriptions. The main browser UI also completed a two-human round, showing
the recorded 80–70 result. A second client controlled only its own test seat.

This verifies the application and module together, **not production readiness**.
The test owner opened rounds directly with `open_melee_round`; feeder selection,
production scheduling, network latency under load, OIDC migration, wallet
settlement, financial services and AR were not exercised. The local UI retains
existing “on chain”/ESMS wording, but those test results are disposable game
database rows, not external chain transactions. No production database writes,
deployment, commit, new dependency or paid service were used.

All existing avatar, practice and replay edits were preserved. See
[BOARD_ROUND_REPLAY.md](BOARD_ROUND_REPLAY.md) and [AGENT_COURT.md](AGENT_COURT.md).

## Faults fixed

- **A new human leader lost its turn after 45 seconds of table age.**
  `melee_advance` measured an empty trick from `table.opened_at`, including later
  tricks. A delayed two-player test recorded trick two's lead in the same
  transaction that closed trick one. The server now starts that grace window at
  the last confirmed trick's `resolved_at`; subsequent seats still start at the
  most recent play. No schema or binding change. This Rust change is loaded only
  in disposable local databases; a future authorized rollout is required for
  production to receive it.
- **Missing private hands could appear as the local Active collection.** Live
  play now waits for the caller-scoped deal and applied subscriptions. Disconnect
  clears the view's private cards and disables play until fresh snapshots arrive.
  Practice retains its own isolated hand.
- **Rapid/stale input and reducer failures lacked coherent feedback.** A card
  submission locks the exact card and trick until the server confirms the hand
  or turn update. Errors are visible and retryable; offline or stale selections
  do not submit. Queue changes are serialized, catch hook/reducer failures, and
  explain that a request does not guarantee a seat or start time.
- **The displayed 60/120-second round phases were fictional.** Live rounds now
  show an approximate 45-second human-turn allowance from public timestamps,
  then “Awaiting server auto-play.” Nonhuman turns await the server without a
  fabricated countdown. Reconnect does not reset the timer. Fast-forward is
  available only in practice.
- **Settled hands said “Dealing…”.** They now say the round is complete. The
  ledger explains that score is counters plus melds, with the final-trick bonus
  already inside counters.

## Verification

- `bun run test:client`: passes, including the existing 210 court tests and eight
  new multiplayer UI regressions in `tests/live-multiplayer.test.ts` (included in
  `test:war`). Practice traversal tests remain green.
- `cargo test --locked --offline --manifest-path server/Cargo.toml`: 127 pass,
  one ignored; release WASM build passes.
- `scripts/human-multiplayer-smoke.ts`: real registration; explicit/idempotent
  queue; two human seats; twelve private cards per identity; spectator sees no
  hands; raw private-table queries denied; unregistered, closed/invalid-zone,
  wrong-turn, undealt-card, illegal-card and duplicate-play rejections; stable
  identity/hand after reconnect; twelve complete tricks; final score, territory
  and faction standing agreement; repeat advance cannot settle twice; hands
  removed; requeue allowed.
- The optional delayed run waits 46 seconds before play. It failed before the
  Rust fix with `A new human turn was auto-played before its own 45-second grace`
  and passes after it. This is real elapsed time, not a mocked clock.
- Browser: synthetic registration through welcome, explicit House I queue,
  seat entry, real dealt hand, mouse and keyboard legal play, reload/resume,
  twelve-trick result, settled-table review and post-result queue access.
  Desktop 1280×720 and phone 390×844; no horizontal page overflow, result ledger
  scrolls within its region. Final browser error/warning log is empty.
- Final `bun run build` and `bun run test:smoke`: pass. Main/Three warnings remain
  at approximately 1,020 / 725 kB minified. No performance claim follows from
  these checks. Whitespace checks pass for this session's code changes; four
  earlier CSS files still have trailing blank-line warnings.

Logs in OS temp:

- `/tmp/pentacles-human-live-client-final.log`
- `/tmp/pentacles-human-live-rust.log`
- `/tmp/pentacles-human-live-grace-red.log` and `/tmp/pentacles-human-live-grace.log`
- `/tmp/pentacles-human-live-smoke-final.log`
- `/tmp/pentacles-human-live-browser-round-final.log`
- `/tmp/pentacles-human-live-build-final.log`
- `/tmp/pentacles-human-live-build-smoke-final.log`

Screenshots are in
`/Users/cookingwithcastro/.codex/visualizations/2026/11/17/01a1e9b8-e860-7492-ac77-187d533e008a/`:
`human-multiplayer-mobile.jpg` and `human-multiplayer-result.jpg`.

## Reproduce without touching production

Use a fresh disposable database name for each investigation, particularly after
an interrupted/failing run leaves a seated player. The harness requires explicit
loopback host, a `pentacles-human-test` name prefix and a separate local owner
config. It overrides the production host for every test client. Tokens are never
printed; test players use synthetic charts, not personal birth information.

```sh
# Terminal 1: no production feeder needed; data disappears when this process exits.
spacetime start --listen-addr 127.0.0.1:3105 \
  --data-dir /tmp/pentacles-human-live-20261117 --in-memory --non-interactive

# Terminal 2: choose a fresh suffix; preserve the ordinary CLI account/config.
cargo build --locked --offline --target wasm32-unknown-unknown --release --manifest-path server/Cargo.toml
spacetime --config-path /tmp/pentacles-human-live-cli.toml publish \
  --server http://127.0.0.1:3105 --no-config --yes \
  --bin-path server/target/wasm32-unknown-unknown/release/pentacles_server.wasm \
  pentacles-human-test-fresh
chmod 600 /tmp/pentacles-human-live-cli.toml
MULTIPLAYER_TEST_URI=http://127.0.0.1:3105 \
MULTIPLAYER_TEST_DB=pentacles-human-test-fresh \
MULTIPLAYER_TEST_OWNER_CONFIG=/tmp/pentacles-human-live-cli.toml \
MULTIPLAYER_TEST_GRACE_CHECK=1 \
  bun scripts/human-multiplayer-smoke.ts
```

Omit `MULTIPLAYER_TEST_GRACE_CHECK` for the quick journey. The default client suite
does not start a server or write gameplay data.

For a browser run, start a separate Vite preview with
`VITE_SPACETIMEDB_URI=http://127.0.0.1:3105` and the local database in
`VITE_SPACETIMEDB_DB`. Use `http://localhost:5176/` for this test instead of the
existing `127.0.0.1:5175` preview: cookies can cross ports on the same hostname,
and a production-issued identity is invalid on the local server. Never clear the
user's existing production identity to make a test connect.

At session end the local server (3105) and preview (5176) remain running; check
before starting another. Browser database: `pentacles-human-test`. Headless final
database: `pentacles-human-test-api3`. The original 5175 preview was left intact.
No test identity is a historical avatar or production participant.

## Ordered next work

1. **Onboarding correctness and recovery.** Registration still uses a local
   chart preview and fire-and-forget server registration. Make rejection
   recoverable without silently presenting a completed live player; validate
   missing/default inputs and birth-time/timezone semantics. The harness initially
   supplied only one placement and received only three minted cards—another
   reason not to treat incomplete charts as valid onboarding.
2. **Names and action labels.** Round view uses House I while the live banner
   still says House 0; map entries still mix Play/Skirmish/Watch terminology.
   Apply shared zone names and explicit practice/live actions.
3. **Scoring parity.** Practice still has its simplified ladder and zero melds.
   Choose and document intended parity before changing it.
4. **Operational multiplayer acceptance, separately authorized.** Verify actual
   feeder muster/selection, queue fairness, grace auto-advance under real ticks,
   abandoned-table cleanup and production version alignment on an appropriate
   staging deployment. No server rollout was authorized by this session.
5. Replay selection and measured startup/rendering costs remain in the replay
   and playability docs. Do not redo completed avatar searches or replay work.
