# Solana custody and settlement

New deposits use the ASOL StarVault at program `5QheuqaicKvPPRFEoEXwaE5xaFp7gauvJCfsjpQv8WzD`. The Pools screen also displays historical Pentacles ledger positions with their original withdrawal path. ASOL positions hold one share per six-decimal USDC atom. ASOL issues the four Token-2022 ESMS mints at four decimals. Convert ledger amounts from 18 decimals with `src/web3/esms-units.js`. Settlement rejects amounts that would lose precision.

## Client and feeder configuration

Set `VITE_SOLANA_CLUSTER`, its matching RPC, and `VITE_ASOL_BASE_URL` to the ASOL application serving the four Solana routes. The browser origin must be able to call these routes. `VITE_SOLANA_RELAYER_URL` optionally overrides the complete redeem endpoint. Set `ASOL_BASE_URL` and either `INTERNAL_API_SECRET` or `ALCHM_KITCHEN_SYNC_SECRET` in the feeder. Keep bearer credentials server-side.

| Operation | Entry point | Settlement evidence |
| --- | --- | --- |
| Mint a locked ledger claim | `mintSolanaDestination` posts to `/api/solana/claim-mint` | ASOL receipt matches claim ID, ledger reference, recipient, and four amounts |
| Redeem a holder-authorized order | `redeemSolanaEsms` discovers mints and domain with GET, then posts the holder's detached Ed25519 signature to `/api/solana/redeem` | ASOL receipt matches order ID, holder, and four amounts |
| Swap | The chart reads ASOL pools, requests `/api/solana/amm-quote`, and validates `/api/solana/amm-attestation` before wallet signing | Confirmed on-chain swap bounded by the reviewed minimum output |
| Deposit or withdraw USDC | Pools → ASOL StarVault | Confirmed transaction and refreshed wallet-owned positions |

ASOL defines six canonical element pairs with pool IDs from 0 through 5. Each chart constellation maps to its matching pair. Fees and reserves come from ASOL. The signed visibility attestation is tied to the trader, operation, observer region, pool, expiry and nonce. Yield claims require a valid ASOL attestation for that position. The historical bridge runner is retired. Claim and redeem callers must persist an authorized source claim or order before submission and reuse its ID when reconciling an uncertain result.

## Verify a release

```sh
bun test tests/
bun run test:solana
node scripts/build-solana-idl.mjs --check
node scripts/inspect-solana-readiness.mjs solana:devnet
node scripts/inspect-solana-readiness.mjs solana:mainnet-beta
node scripts/star-activation-tree.mjs --catalog /tmp/pentacles-activation.json
```

With the compiled ASOL binary and Agave 4.1.1 on the path, run `node scripts/test-asol-validator.mjs /path/to/asol_program.so`. This starts a disposable loopback validator with generated keys. The November 30 rehearsal initialized the vault at 500, activated a star, deposited 1.000000 test USDC, withdrew 0.400000 and 0.600000, recovered the original wallet balance, and closed the empty position. The tested binary's SHA-256 was `7262da6e73b9ed05385a549d7d7d10e54d7da356f99fb35afa2083f8c82e68f4`.

The readiness command verifies the RPC genesis and reads program accounts and the ASOL configuration. The November 29 reading found both programs executable on devnet and neither executable at their expected addresses on mainnet. Compare the deployed binary and vault layout separately before enabling custody. The shipped 8,870-star catalog produces root `0xfecb3bab3b00b8ed2fd436839d7c818a1c237ebd26019ea21427477e98e4f162`. Supply a JSON export of the intended star set in place of `--catalog` if it differs. Keep the manifest alongside its release.

## Mainnet handover

1. Establish the 2-of-3 Squads v4 multisig with a 24-hour timelock. Derive vault index 1 for program `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`. The post-launch target is 3-of-5.
2. Provision distinct service and emergency pause signing keys. The default is AWS KMS in `us-east-1` with `ECC_NIST_EDWARDS25519`, `ED25519_SHA_512`, and raw messages. Pair `AWS_KMS_KEY_ID` with the base58 `SOLANA_SERVICE_PUBLIC_KEY`. GCP Cloud KMS uses `GCP_KMS_KEY_NAME`. The production feeder requires a KMS signer. [AWS Sign API](https://docs.aws.amazon.com/kms/latest/APIReference/API_Sign.html)
3. Prepare a JSON object containing public values for `multisig`, `creator`, `currentAdmin`, `currentUpgradeAuthority`, `attestor`, `pauser`, `starRoot`, and the next `transactionIndex` as a decimal string. Optionally supply `vault` to verify its derivation. Run `node scripts/prepare-asol-governance.mjs public-inputs.json unsigned-plan.json`.
4. Check the finalized mainnet genesis, ASOL binary, program owners, configuration domain, mint and custody ATA, multisig membership and current authorities. The output includes unsigned initialization for a new vault, an admin nomination, and a draft proposal for the vault to accept admin, rotate service keys and set the rate. Existing vaults use the configuration proposal. The mainnet rate is **500 atoms per USDC per day**, or **0.0500 ESMS**. Verify the resulting state before the separate upgrade-authority transfer.

The ASOL pause authority can set or clear the claims and redemptions flags. If clearing either flag requires a quorum under the launch policy, enforce that restriction before assigning the emergency key. Record the public addresses, executed transaction signatures, confirmed cap and role assignments after the ceremony.
