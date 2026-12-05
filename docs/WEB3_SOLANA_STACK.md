# Pentacles Web3 and Solana stack

ASOL issues the four elemental tokens on Solana. Pentacles runs the USDC StarVault program and keeps player, match and reward records in SpacetimeDB. The Base Sepolia bridge was retired during the Solana migration. The July 2026 report preserves its contract addresses, worker snapshot and test results for historical lookup. [July stack report](https://github.com/gregcastro23/Pentacles/blob/b1a96a66a274232c88294f7aa80a0028a378900d/docs/WEB3_SOLANA_STACK.md) · [Migration commit](https://github.com/gregcastro23/Pentacles/commit/1e6ab561418c13d9a1ba2e97648c72bac800ae11)

| Component | What the checked-in code does |
| --- | --- |
| ESMS | Derives ASOL's four Token-2022 mint addresses and uses four decimals for Spirit, Essence, Matter and Substance. The chain registry maps devnet and mainnet-beta separately. [Chain registry](../src/web3/chains.js) |
| StarVault | The Pentacles Anchor program configures the vault and implements star activation, USDC staking and unstaking, stake-position closure and the transfer hook. [Program instructions](../programs/pentacles-solana/src/lib.rs) |
| Event settlement | The Solana sync worker decodes StarVault events and filters ASOL token balance changes by instruction. The owner-gated `sync_solana_event` reducer checks the bound wallet and scopes replay protection by cluster. [Event ingestion](../feeder/solana-sync-service.ts) · [Settlement reducers](../server/src/reducers.rs) |
| Constellation pools on main | The browser reads simulated reserves and routes swaps, seeding and withdrawals through its local simulator. A separate action can request a trace from SpacetimeDB. [Pool operations](../src/web3/dex.js) |
| Feeders | The supervisor registers ten children, including `solana-sync`. The registry test checks the entrypoints on disk. Deployment health requires an observation of the running service. [Worker registry](../feeder/all.ts) · [Registry test](../tests/feeder-services.test.ts) |

## Check a checkout

Run from the repository root with Bun installed. The Solana suite exercises fixtures for wallet binding, staking, event decoding and settlement. The registry test imports the list of workers without starting them.

```sh
bun install --frozen-lockfile
bun run test:solana
bun test tests/feeder-services.test.ts
```

For cluster configuration and release prerequisites, see the [Solana conformance record](SOLANA_MAINNET_CONFORMANCE.md). The [elemental economy roadmap](../Pentacles_Solana_Roadmap.md) describes proposed SOL rewards.
