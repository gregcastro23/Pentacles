import { Buffer } from 'buffer'
import { PublicKey } from '@solana/web3.js'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { ASOL_PROGRAM_ID, asolProgramConfig, asolEsmsMints, asolClusterDomain } from './chains.js'
import { assertAsolCluster, readAsolAccount } from './asol-custody.js'
import { toSolanaAtomsExact } from './esms-units.js'
import { buildRedeemAuthorizationMessage } from './asol-redeem-message.js'

export function checkedEndpoint(value) {
  if (!value) throw new Error('ASOL endpoint is not configured')
  const url = new URL(value)
  if (url.username || url.password || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw new Error('ASOL endpoint must use HTTPS')
  return url.href
}
export function asolEndpoint(base, route) {
  return new URL(`/api/solana/${route}`, checkedEndpoint(base)).href
}
export async function asolJson(endpoint, { fetcher = fetch, ...options } = {}) {
  const response = await fetcher(checkedEndpoint(endpoint), { ...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000) })
  // Do not echo upstream exception text, URLs or authenticated request headers.
  if (!response.ok) throw new Error(`ASOL request failed (HTTP ${response.status})`)
  return response.json()
}
export function nonzeroHex32(value, label) {
  if (typeof value !== 'string' || !/^(0x)?[a-f\d]{64}$/i.test(value)) throw new Error(`${label} must be 32-byte hex`)
  const hex = value.replace(/^0x/i, '').toLowerCase()
  if (/^0+$/.test(hex)) throw new Error(`${label} must be nonzero`)
  return hex
}
export function ledgerAmountsToSolana(values) {
  if (!Array.isArray(values) || values.length !== 4) throw new Error('Four ledger amounts are required')
  const atoms = values.map(toSolanaAtomsExact)
  // ASOL's supply protocol bounds a single amount more tightly than u64.
  if (atoms.some(v => v > 999_999_999_999n) || atoms.every(v => v === 0n)) throw new Error('ASOL supply amount outside protocol limits')
  return atoms
}
export async function discoverAsolRelayer({ endpoint, connection, caip2, fetcher }) {
  await assertAsolCluster(connection, caip2)
  const [metadata, config] = await Promise.all([
    asolJson(endpoint, { fetcher }), readAsolAccount(connection, asolProgramConfig(), 'ProgramConfig'),
  ])
  const domain = Buffer.from(config.cluster_domain)
  if (metadata.programId !== ASOL_PROGRAM_ID.toBase58() || metadata.caip2 !== caip2 || metadata.cluster !== caip2.slice(7)) throw new Error('ASOL relayer cluster/program mismatch')
  if (nonzeroHex32(metadata.clusterDomain, 'cluster domain') !== domain.toString('hex') || !domain.equals(Buffer.from(asolClusterDomain(caip2)))) throw new Error('ASOL relayer cluster domain mismatch')
  const mints = asolEsmsMints()
  if (['spirit', 'essence', 'matter', 'substance'].some((name, id) => metadata.esmsMints?.[name] !== mints[id].toBase58())) throw new Error('ASOL relayer mint mismatch')
  return { config, domain }
}
export function receiptAddress(kind, id) {
  return PublicKey.findProgramAddressSync([Buffer.from(kind === 'claim' ? 'claim_receipt' : 'order_receipt'), Buffer.from(nonzeroHex32(id, 'receipt ID'), 'hex')], ASOL_PROGRAM_ID)[0]
}
export async function verifyAsolReceipt({ connection, kind, id, owner, amounts, ledgerReferenceHash }) {
  const row = await readAsolAccount(connection, receiptAddress(kind, id), kind === 'claim' ? 'ClaimReceipt' : 'OrderReceipt')
  const identity = kind === 'claim' ? row.recipient : row.holder
  if (!identity.equals(new PublicKey(owner)) || Buffer.from(kind === 'claim' ? row.claim_id : row.order_id).toString('hex') !== nonzeroHex32(id, 'receipt ID') || row.amounts.some((v, i) => v.toString() !== amounts[i].toString())) throw new Error('ASOL receipt does not match the requested settlement')
  if (kind === 'claim' && Buffer.from(row.ledger_reference_hash).toString('hex') !== nonzeroHex32(ledgerReferenceHash, 'ledger reference')) throw new Error('ASOL receipt ledger reference mismatch')
  return row
}
/** No ledger mutation: the caller commits its durable order only after this receipt is verified. */
export async function redeemThroughAsol({ endpoint, connection, caip2, wallet, orderId, ledgerAmounts, fetcher, nowSeconds = Math.floor(Date.now() / 1000) }) {
  const id = nonzeroHex32(orderId, 'order ID'), amounts = ledgerAmountsToSolana(ledgerAmounts)
  const owner = wallet.solanaAddress, provider = wallet.solanaProvider
  if (!owner || !provider?.signMessage) throw new Error('Connect a Solana wallet that can sign messages')
  const unchanged = () => { if (wallet.solanaAddress !== owner || wallet.solanaProvider !== provider) throw new Error('Wallet changed; start again') }
  const { config, domain } = await discoverAsolRelayer({ endpoint, connection, caip2, fetcher })
  if (config.pause_redemptions) throw new Error('ASOL redemptions are paused')
  unchanged()
  const deadline = BigInt(nowSeconds + 600)
  const message = buildRedeemAuthorizationMessage({ holder: owner, orderId: id, amounts, deadline, clusterDomain: domain })
  const signed = await provider.signMessage(message, 'utf8')
  unchanged()
  const signature = typeof (signed.signature ?? signed) === 'string' ? bs58.decode(signed.signature ?? signed) : signed.signature ?? signed
  if (!nacl.sign.detached.verify(message, signature, new PublicKey(owner).toBytes())) throw new Error('Wallet returned an invalid signature')
  const result = await asolJson(endpoint, { fetcher, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ holder: owner, orderId: `0x${id}`, amounts: amounts.map(String), deadline: deadline.toString(), signature: bs58.encode(signature) }) })
  if (result.ok !== true || nonzeroHex32(result.orderId, 'response order ID') !== id || nonzeroHex32(result.clusterDomain, 'response domain') !== domain.toString('hex')) throw new Error('ASOL returned an invalid settlement response')
  const receipt = await verifyAsolReceipt({ connection, kind: 'order', id, owner, amounts })
  return { signature: result.signature ?? null, alreadyProcessed: result.alreadyProcessed === true, receipt, orderId: id }
}
