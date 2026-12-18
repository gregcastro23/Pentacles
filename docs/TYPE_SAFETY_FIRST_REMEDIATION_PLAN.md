# Type-Safety-First Release Remediation Plan

## Status of the September remediation

The September repair vendored the astrology crate, removed the deleted bridge
table lookup from profile claims, fixed wallet identity encoding and removed
the obsolete EVM workers from the supervisor. The September plan preserves the findings at the time. The walkthrough gives
the commands for the current checkout. [Original plan](https://github.com/gregcastro23/Pentacles/blob/45f88b639dc64f3c02844b47dcc8dc84672222f2/docs/TYPE_SAFETY_FIRST_REMEDIATION_PLAN.md) · [Contributor walkthrough](WALKTHROUGH.md)

The October two-identity rehearsal documented which private reads it exercised.
Each subsequent release still needs a schema comparison, access tests and a
restore path for its exact candidate and target. [Private-read verification](PRIVATE_PLAYER_READS_VERIFICATION.md) · [Publish runbook](SOLANA_SPACETIMEDB_PUBLISH_RUNBOOK.md)

## Phase 0 — Freeze production state and capture evidence (read-only)

1. Record the exact commit, `spacetime --version`, `cargo --version`, and the
   `spacetimedb` crate version actually resolved in `Cargo.lock`.
2. On the authenticated machine, capture the deployed module schema, table
   access rules, indexes, enum definitions, and row counts using read-only CLI
   commands or the approved admin console. Store the capture in the secured
   release record; do not copy player, wallet, deck, or natal records into a
   ticket.
3. Record the server URI and database name from the candidate’s effective
   release configuration. The browser can override its source defaults at build time.
4. Create or identify a disposable staging database. It must not contain
   production credentials or production user records unless the approved backup
   and privacy process explicitly permits that.
5. Verify a restore path and a backup policy before scheduling any future
   production publish. This is preparation only, not authorization to publish.

**Exit criterion:** there is a reviewable before-schema and a non-production
target for proving the migration. No production module or data has changed.

## Phase 1 — Make the server compile reproducibly

The server manifest points to the in-tree `alchm-astro-core`, and the committed
Cargo lockfile pins the dependencies. The wallet-binding fixture exercises
big-endian identity encoding, the signed message, valid signatures and
rejection cases in Rust and JavaScript. The retired bridge table is absent
from the profile ownership rewrite. [Server manifest](../server/Cargo.toml) · [Reducer implementation](../server/src/reducers.rs) · [Shared test vectors](../tests/fixtures/wallet-binding-vectors.json)

For a release candidate, run the [repository checks](WALKTHROUGH.md#reproduce-the-repository-checks)
on a clean checkout. Review schema compatibility separately in Phase 2.

## Phase 2 — Establish a schema compatibility contract

1. Generate the candidate module schema from the compiled server and compare it
   field-for-field with the Phase 0 deployed schema.
2. Classify every difference as one of: additive-compatible, value-preserving
   migration required, access-control change, index/key change, enum tag risk,
   or destructive removal. Include table names, fields, defaults, primary and
   unique keys, indexes, and enum discriminants.
3. Preserve legacy `Player.evm_address`, `VerifiedEvmWallet`, or
   `BridgeTransfer` only if the comparison proves that omitting it would drop or
   invalidate live data. Any retained definition must match the deployed shape
   exactly, including table accessor, primary/unique/index annotations,
   defaults, and enum tags. Mark it `deprecated` in source and give it a tracked
   removal release.
4. Do **not** change a table to `public` just to preserve it. If an access-rule
   change itself is not safely migratable, stop the privacy migration at this
   point and retain the current deployed access temporarily while removing
   unnecessary client subscriptions. Record the residual exposure plainly.
5. For the later privacy release, create narrow public projections for gameplay
   or leaderboard data (for example, a display handle and aggregate score), not
   public copies of wallet bindings, card inventory, deck slots, or natal data.

**Exit criterion:** a signed-off compatibility matrix states that the staging
publish is non-destructive, or an explicit migration design exists. “It built”
is not a schema-safety result.

## Phase 3 — Repair and validate the feeder supervisor

Run `bun test tests/feeder-services.test.ts` from the root. It checks the
expected ten worker names, verifies each entrypoint exists, and rejects the old
bridge and constellation workers. [Service registry](../feeder/all.ts) · [Registry test](../tests/feeder-services.test.ts)

For a staging candidate, observe the supervisor with the intended test
configuration. Record the revision, expected workers and their health across
at least one reporting interval. The registry test alone cannot detect a
worker repeatedly exiting under that configuration.

## Phase 4 — Prove the candidate in staging

Only after Phases 1–3 succeed:

1. Publish the compiled module to the disposable staging database with no
   destructive or conflict-bypass option.
2. Generate TypeScript bindings from the same local module source used to
   build the staging WASM. Compare them with the published staging schema.

   ```sh
   bun run gen
   git status --short -- src/module_bindings
   git diff --check
   git diff -- src/module_bindings
   ```

   Review and commit intended binding changes before a frontend deployment.
3. Rehearse caller-scoped reads with two test identities. The October check
   covered natal charts, star stakes, trace intents and trace attestations.
   At `25af54a`, the source declares `player`, `verified_solana_wallet`,
   `natal_decan`, `card` and `deck_slot` public. Moving those rows behind
   caller-scoped reads remains a separate migration with its own client and
   access tests. [Table declarations](../server/src/tables.rs) · [October test scope](PRIVATE_PLAYER_READS_VERIFICATION.md)
4. Run the real wallet-binding flow using devnet wallets, including the
   cross-identity replay/uniqueness rejection. Test live card/deck updates and
   optimistic rollback through the generated bindings.
5. Perform the existing fixture tests and, separately, a controlled devnet
   finalized-event test. The latter must show exactly-once `sync_solana_event`
   handling on replay; fixture-only tests cannot establish that property.

**Exit criterion:** staging proves the compiled module, generated bindings,
access controls, wallet protocol, and feeder behavior together.

## Phase 5 — Separate approval for production database work

This phase is deliberately outside the present repair authorization. It may be
scheduled only when every prior exit criterion is met and a reviewer approves a
specific schema diff and backup/rollback record.

The future runbook must require:

1. a verified backup/export and documented restoration owner;
2. a normal, non-destructive publish attempt first;
3. an immediate stop on schema conflict — never use a data-deletion or
   conflict-bypass flag as an improvised fix;
4. post-publish binding regeneration, authenticated private-data isolation,
   Solana wallet binding, card/deck synchronization, and finalized devnet
   idempotency checks;
5. a frontend release only after its bindings correspond to the published
   module.

Vercel deployment status is not evidence about the SpacetimeDB module: it
deploys the frontend and does not compile or publish `server/`.

## CI coverage and proposed release checks

The current pull-request workflow runs locked Rust tests and a frozen Bun
install, web build and `test:all`. Formatting, Clippy and generated-binding
drift are additional checks proposed for the release pipeline. [CI workflow](../.github/workflows/ci.yml)

```sh
cargo fmt --manifest-path server/Cargo.toml -- --check
cargo clippy --locked --manifest-path server/Cargo.toml --all-targets -- -D warnings
```

A binding-drift job should generate from the reviewed module and flag unexpected
changes, including new files. Keep production SpacetimeDB credentials out of
pull-request jobs.

## Explicit non-goals of this remediation

- No production database write, publish, migration, deletion, or access-rule
  change.
- No EVM/Base/Sepolia restoration.
- No claim that private data is protected until the deployed module and
  authenticated two-identity test demonstrate it.
- No reliance on Vercel frontend tests as proof of Rust compilation or database
  compatibility.
