# Ledger and Unity refresh — 2026-11-29

This change appends nullable fields with explicit `None` defaults to two existing
tables; it does not re-key or wipe them. New Jing casts record `secondary_cost_esms`
(Erode drains both Essence and Matter). Historical nulls remain unknown.

Yield locks now record `claim_requested_at`, independent of recurring accrual ticks.
Only the staker can release an expired lock; the module owner can recover a failed
claim immediately. Legacy pending rows have no known request time and require owner
recovery after checking settlement. Claim nonces advance and are retained after
settlement or cancellation; the owner must confirm the exact current nonce.

The refresh generated TypeScript and public C# bindings with SpacetimeDB 2.10.0.
On the Unity host branch, `bun run gen:unity` also applies the SDK enum-index
fixes and preserves asset GUIDs. The Oracle panel reads `MyOracleRequest` and
`MyOracleReply`. The launch scene selects loopback `pentacles-local`. A
production player build selects Maincloud `asol`. [Android host guide](UNITY_ANDROID_HOST.md)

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

## Restored production export rehearsal, December 1, 2026

The November 27 `asol` export supplied 214,946 rows across 82 tables for a
loopback SpacetimeDB 2.10.0 instance. Staging used a local module owner and
deferred five scheduled rows to keep timers from firing during comparison.
Per-table, order-independent SHA-256 comparisons verified every other exported
field on the pristine `25af54a` baseline and after publishing the `f91c304`
module with `--delete-data=never`. The candidate WASM SHA-256 was
`ed876894c09a0628dcd14c4e34571b0333f4ce80de501254186687cfe3690d56`.

The export contained zero stakes and zero Jing casts. Staging added a locked
stake and an Erode cast under the old schema before upgrading. The migrated
stake kept its principal, shares and nonce 7. The module owner recovered the legacy
lock after the staker and an unrelated identity were denied. A fresh request
advanced the nonce to 8 and recorded its own timestamp. The server rejected an
early release, a duplicate request and confirmation with the old nonce. Valid
confirmation credited 500,000,000,000,000 ledger units and kept 3 units of dust
in accrued yield. The historical Erode row kept its primary charge of 1 and an
unknown secondary charge. A new Erode cast recorded charges of 1 and 2.

Three new identities subscribed through the generated TypeScript SDK on the
upgraded database. Two received their respective questions and replies, the
third received zero rows, and all six raw-table reads were denied.

## Production cutover

The operator restarted the paused production `asol` database on December 1.
On December 2, a production SQL query returned 8,870 stars over HTTP 200, all
four feeder health rows were healthy, and the owner query found zero stakes
with positive `pending_essence`. Recheck pending claims immediately before
publishing and reconcile any new ones with their settlement receipts.

The remaining PR gate is a successful Android player build from the in-repo
[AR Foundation host](UNITY_ANDROID_HOST.md). The tagged build targets the local
database. The [build tracker](UNITY_BUILD_TRACKER.md) records the latest attempt. The production build profile selects Maincloud `asol`. Coordinate
the client reconnect with the release train when publishing the schema.
