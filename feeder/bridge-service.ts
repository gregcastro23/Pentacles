// Authenticated ASOL destination adapter. The retired cross-chain worker is not
// restarted: callers must already have a durable, authorized, locked claim.
// Never derive new claim IDs during retries or mint from historical bridge rows.
import { PublicKey } from '@solana/web3.js'
import { asolEndpoint, asolJson, discoverAsolRelayer, ledgerAmountsToSolana, nonzeroHex32, verifyAsolReceipt } from '../src/web3/asol-relayers.js'

export async function mintSolanaDestination(
  claim: { claimId: string; ledgerReferenceHash: string; recipient: string; ledgerAmounts: Array<string | bigint> },
  options: { connection: any; caip2: string; env?: Record<string, string | undefined>; fetcher?: typeof fetch },
) {
  const env = options.env ?? process.env
  const secret = env.INTERNAL_API_SECRET || env.ALCHM_KITCHEN_SYNC_SECRET
  if (!secret) throw new Error('ASOL internal authentication is not configured')
  const claimId = nonzeroHex32(claim.claimId, 'claim ID')
  const ledgerReferenceHash = nonzeroHex32(claim.ledgerReferenceHash, 'ledger reference')
  const recipient = new PublicKey(claim.recipient).toBase58()
  const amounts = ledgerAmountsToSolana(claim.ledgerAmounts)
  const { config } = await discoverAsolRelayer({ ...options, endpoint: asolEndpoint(env.ASOL_BASE_URL, 'redeem') })
  if (config.pause_claims) throw new Error('ASOL claims are paused')
  const result = await asolJson(asolEndpoint(env.ASOL_BASE_URL, 'claim-mint'), {
    fetcher: options.fetcher, method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body: JSON.stringify({ claimId: `0x${claimId}`, ledgerReferenceHash: `0x${ledgerReferenceHash}`, recipient, amounts: amounts.map(String) }),
  })
  if (result.ok !== true || nonzeroHex32(result.claimId, 'response claim ID') !== claimId) throw new Error('ASOL returned an invalid claim response')
  const receipt = await verifyAsolReceipt({ connection: options.connection, kind: 'claim', id: claimId, owner: recipient, amounts, ledgerReferenceHash })
  return { claimId, signature: result.signature ?? null, alreadyProcessed: result.alreadyProcessed === true, receipt }
}
