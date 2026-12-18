# Human multiplayer verification — 2026-11-17

## Outcome and boundary

The November 17 run completed registration → explicit queue → human seat → private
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
  most recent play. The November 27 module rollout included this fix. The
  recorded production observations covered historical-agent rounds.
  [Rollout evidence](BOARD_ROUND_REPLAY.md#production-rollout--2026-11-27)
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

## November 17 verification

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

The logs and screenshots from that session were stored on the author’s machine.
The checked-in harness reproduces the gameplay assertions with synthetic players.
[Multiplayer smoke harness](../scripts/human-multiplayer-smoke.ts)

## December 5 loopback rehearsal

At main commit `25af54a`, a fresh release WASM ran on SpacetimeDB 2.10.0
with the delayed-turn check enabled. Two human test identities completed 24
legal plays across twelve tricks. The spectator saw no private hands, reconnect
preserved the player's hand, and a second advance left settlement unchanged.
The same run read back all three match archives, one human and two historical,
and checked the public plays, trick outcomes and reward axes in each.

## Reproduce without touching production

Use a fresh disposable database name for each investigation, particularly after
an interrupted/failing run leaves a seated player. The harness requires explicit
loopback host, a `pentacles-human-test` name prefix and a separate local owner
config. It overrides the production host for every test client. Tokens are never
printed; test players use synthetic charts, not personal birth information.

Run from the repository root after `bun install --frozen-lockfile`. Start the
in-memory server in one terminal and stop it with Ctrl-C when finished.

```sh
spacetime start --listen-addr 127.0.0.1:3105 \
  --data-dir "$(mktemp -d)" --in-memory --non-interactive
```

In a second terminal, build the module and run the harness. Keep this terminal
open for the optional browser check so it retains the database name.

```sh
scratch=$(mktemp -d)
db=pentacles-human-test-$(date +%s)
cargo build --locked --target wasm32-unknown-unknown --release --manifest-path server/Cargo.toml
spacetime --config-path "$scratch/owner.toml" publish \
  --server http://127.0.0.1:3105 --no-config --delete-data=never --yes=skip-login,migrate \
  --bin-path server/target/wasm32-unknown-unknown/release/pentacles_server.wasm "$db"
chmod 600 "$scratch/owner.toml"
MULTIPLAYER_TEST_URI=http://127.0.0.1:3105 \
MULTIPLAYER_TEST_DB="$db" \
MULTIPLAYER_TEST_OWNER_CONFIG="$scratch/owner.toml" \
MULTIPLAYER_TEST_GRACE_CHECK=1 \
  bun --no-env-file scripts/human-multiplayer-smoke.ts
```

Omit `MULTIPLAYER_TEST_GRACE_CHECK` to skip the 46-second delay. For a browser
check, start Vite with the same database selected. Use a fresh browser profile
for the disposable identities.

```sh
VITE_SPACETIMEDB_URI=http://127.0.0.1:3105 VITE_SPACETIMEDB_DB="$db" \
  bun run dev --host localhost --port 5176 --strictPort
```

Open `http://localhost:5176/`. To test a built preview, supply the same two
`VITE_` variables **at build time**. The resulting bundle contains that target.

## Follow-up

The client now uses shared House, Spire and Crown names, explicit queue actions,
and a practice round with melds and a frozen ladder. The original November
backlog for those features has been implemented. [Zone guide](ZONES_AND_LIVE_PLAY.md) · [Gameplay quantities](MELEE_QUANTITIES.md) · [Replay follow-up](BOARD_ROUND_REPLAY.md#further-work)

The harness opens rounds as the database owner. Feeder selection, queue
fairness, abandoned-table cleanup and two-human acceptance on a deployed
release still need their own evidence.
