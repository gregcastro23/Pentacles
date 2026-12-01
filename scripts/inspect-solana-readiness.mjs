// Read-only cluster/config audit. Never reads a private key or sends a transaction.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { Connection, PublicKey } from '@solana/web3.js'
import { ASOL_PROGRAM_ID, PENTACLES_PROGRAM_ID, asolProgramConfig, chainFor } from '../src/web3/chains.js'

const discriminator = createHash('sha256').update('account:ProgramConfig').digest().subarray(0, 8)
export function decodeAsolConfig(account) {
  if (!account || !account.owner.equals(ASOL_PROGRAM_ID)) throw new Error('ASOL ProgramConfig missing or owned by another program')
  const data = Buffer.from(account.data)
  if (data.length !== 140 || !data.subarray(0, 8).equals(discriminator) || data[8] !== 1) throw new Error('Unsupported ASOL ProgramConfig layout/version')
  if (![0, 1].includes(data[137]) || ![0, 1].includes(data[138])) throw new Error('Invalid ASOL pause flags')
  const key = offset => new PublicKey(data.subarray(offset, offset + 32)).toBase58()
  const clusterDomain = data.subarray(105, 137).toString('hex')
  if (/^0+$/.test(clusterDomain)) throw new Error('ASOL cluster domain is unset')
  return { version: data[8], admin: key(9), attestor: key(41), pauser: key(73), clusterDomain,
    pauseClaims: !!data[137], pauseRedemptions: !!data[138] }
}
export async function inspectSolanaReadiness(connection, caip2) {
  const chain = chainFor(caip2)
  const genesisHash = await connection.getGenesisHash()
  if (genesisHash !== chain.genesisHash) throw new Error('RPC genesis does not match the requested cluster')
  const [asol, pentacles, config] = await connection.getMultipleAccountsInfo([ASOL_PROGRAM_ID, PENTACLES_PROGRAM_ID, asolProgramConfig()], 'finalized')
  return { caip2, genesisHash, asolExecutable: !!asol?.executable, pentaclesExecutable: !!pentacles?.executable,
    asolConfig: config ? decodeAsolConfig(config) : null }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [caip2 = 'solana:devnet', ...extra] = process.argv.slice(2)
  if (extra.length) throw new Error('Usage: node scripts/inspect-solana-readiness.mjs [solana:devnet|solana:mainnet-beta]')
  const chain = chainFor(caip2)
  const result = await inspectSolanaReadiness(new Connection(process.env.SOLANA_RPC_URL || chain.defaultRpc, 'finalized'), caip2)
  console.log(JSON.stringify(result, null, 2))
}
