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

Validation: 141 Rust tests passed (one existing ignored test), WebAssembly compiled,
and bindings generated. No Unity Editor or .NET compiler is installed on this Mac;
a real Unity import/build remains required. No production module was published.
Before release, validate append-default migration against a restored staging
snapshot, inspect legacy pending claims, import the generated client in Unity, and
verify two identities cannot see each other's Oracle messages. Production feeder
currently targets paused `asol`; resolve the intended database before publishing.
