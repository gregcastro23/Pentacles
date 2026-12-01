# Ledger and Unity refresh — 2026-11-29

This change appends nullable fields with explicit `None` defaults to two existing
tables; it does not re-key or wipe them. New Jing casts record `secondary_cost_esms`
(Erode drains both Essence and Matter). Historical nulls remain unknown.

Yield locks now record `claim_requested_at`, independent of recurring accrual ticks.
Only the staker can release an expired lock; the module owner can recover a failed
claim immediately. Legacy pending rows have no known request time and require owner
recovery after checking settlement. Claim nonces advance and are retained after
settlement or cancellation; the owner must confirm the exact current nonce.

TypeScript and public C# bindings were generated from the updated module using
SpacetimeDB 2.10.0. `bun run gen:unity` reproduces C# generation. OraclePanel uses
`MyOracleRequest` and `MyOracleReply`, not owner-only tables. The Unity connection's
database is configurable in the Inspector and defaults to `pentacles`.

141 Rust tests passed, one existing test was ignored, WebAssembly compiled, and
the TypeScript and C# bindings generated.

## Local migration rehearsal — 2026-11-30

A disposable SpacetimeDB 2.10.0 database ran the module from main
(`25af54a`). The original owner reducers inserted a stake and an Erode cast.
Publishing the module from `a010b5f` to the same database with
`--delete-data=never` preserved both rows.

| Row | Result after the upgrade |
| --- | --- |
| Stake 1, star 32349 | Principal and shares both remained 987654. The new `claim_requested_at` was `None`. |
| Erode cast 1 | The original `cost_esms` remained 1 and `secondary_cost_esms` was `None`. |
| Erode cast 2, created after the upgrade | The same reducer recorded `cost_esms = 1` and `secondary_cost_esms = Some(2)`. |

SpacetimeDB's migration plan appended both columns with `None` defaults and
recreated the `my_star_stake` view. The CLI flagged a breaking client schema and
warned that it disconnects clients. Coordinate the generated client rollout and
reconnection with deployment.

Three non-owner identities subscribed to `my_oracle_request` and `my_oracle_reply`
through the generated TypeScript SDK. Two submitted distinct questions and
received only their own question and reply. The third received zero rows from
either view. The server rejected all six attempts to query the raw Oracle
tables over HTTP.

Release checks still require a restored staging snapshot, inspection of legacy
pending claims, and an import/build in the Unity Editor. This Mac has no Unity
Editor or .NET compiler. Confirm the intended deployment database before release
because the production feeder configuration previously pointed at paused `asol`.
