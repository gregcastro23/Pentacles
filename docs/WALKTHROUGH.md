# Type-safety remediation and contributor checks

The September 2026 repair brought the astrology crate into the repository, removed a legacy bridge-table lookup from `claim_profile`, and aligned the Rust and JavaScript wallet-binding challenge. Both implementations exercise the same fixture, including the identity encoding, signatures, cluster and deadline cases. [Remediation commit](https://github.com/gregcastro23/Pentacles/commit/45f88b639dc64f3c02844b47dcc8dc84672222f2) · [Vendored crate and provenance](../server/vendor/alchm-astro-core/README.md) · [Reducer and Rust fixture test](../server/src/reducers.rs) · [Shared vectors](../tests/fixtures/wallet-binding-vectors.json) · [JavaScript fixture test](../scripts/dryrun-solana.test.mjs)

## Reproduce the repository checks

Start in the repository root with Bun, Node.js and Rust available. The Rust toolchain file selects stable with the WebAssembly target. Cargo and Bun each have a committed lockfile. [Rust toolchain](../rust-toolchain.toml) · [Server lockfile](../server/Cargo.lock) · [Bun lockfile](../bun.lock)

```sh
bun install --frozen-lockfile
cargo test --locked --manifest-path server/Cargo.toml
bun run build
bun run test:all
```

This is the order used by the web CI job. The Rust job runs separately. For a quick check of the September fixes, run the shared fixture tests and verify that every supervised worker has an entrypoint. [CI workflow](../.github/workflows/ci.yml) · [Package scripts](../package.json) · [Feeder registry test](../tests/feeder-services.test.ts)

```sh
cargo test --locked --manifest-path server/Cargo.toml identity_conversion_and_challenge_matches_shared_fixture
node scripts/dryrun-solana.test.mjs
bun test tests/feeder-services.test.ts
```

## Check the module and TypeScript bindings

Use the SpacetimeDB CLI that matches the server crate. At main commit `25af54a`, Cargo resolves SpacetimeDB 2.10.0 and Bun resolves the web SDK to 2.13.0. To inspect another checkout, run `spacetime --version`, `cargo tree --locked --manifest-path server/Cargo.toml -p spacetimedb` and `bun pm ls` after installing dependencies.

```sh
cargo build --locked --release --target wasm32-unknown-unknown --manifest-path server/Cargo.toml
bun run gen
git status --short -- src/module_bindings
git diff -- src/module_bindings
```

The release build produces `server/target/wasm32-unknown-unknown/release/pentacles_server.wasm` with Cargo's default target directory. The generator uses the local `server/` module and runs the repository's binding patch. Review added, removed and modified files before committing. [Generator definition](../package.json) · [Binding patch](../scripts/patch-bindings.mjs)

On December 5, 2026, running `bun run gen` with CLI 2.10.0 against `25af54a` and comparing with the tracked TypeScript bindings produced seven file differences. The generator added files for the private `connected_session` and `sky_tick_state` tables and the `on_client_connected` and `on_client_disconnected` reducers. It also updated `index.ts`, `types.ts` and `types/reducers.ts`. The generator includes private definitions. Server-side table visibility still controls reads. [Table declarations](../server/src/tables.rs) · [Lifecycle reducers](../server/src/reducers.rs)

For two-identity checks on disposable data, use the [private-read rehearsal](PRIVATE_PLAYER_READS_VERIFICATION.md) or the [local multiplayer harness](HUMAN_MULTIPLAYER.md). Schema and deployment checks for a release have their own [publish runbook](SOLANA_SPACETIMEDB_PUBLISH_RUNBOOK.md).
