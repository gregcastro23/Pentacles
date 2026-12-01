import { test, expect } from 'bun:test'
import nacl from 'tweetnacl'
import bs58 from 'bs58'
import { fixture, caip2, bn } from './asol-fixtures'
import { fromSolanaAtoms } from '../src/web3/esms-units.js'
import { checkedEndpoint, discoverAsolRelayer, redeemThroughAsol, receiptAddress, ledgerAmountsToSolana } from '../src/web3/asol-relayers.js'
import { mintSolanaDestination } from '../feeder/bridge-service'

const id = '01'.repeat(32), reference = '02'.repeat(32), endpoint = 'https://asol.example/api/solana/redeem'
test('relayer discovery rejects another cluster, mint and domain before signing', async () => {
  const f = await fixture()
  for (const patch of [{ caip2: 'solana:mainnet-beta' }, { clusterDomain: '03'.repeat(32) }, { esmsMints: {} }]) {
    await expect(discoverAsolRelayer({ endpoint, connection: f.connection, caip2, fetcher: async () => Response.json({ ...f.metadata, ...patch }) })).rejects.toThrow('mismatch')
  }
  expect(() => checkedEndpoint('http://public.example')).toThrow('HTTPS')
  expect(() => checkedEndpoint('https://user:secret@asol.example')).toThrow('HTTPS')
  expect(() => ledgerAmountsToSolana([1n, 0n, 0n, 0n])).toThrow('not representable')
  expect(() => ledgerAmountsToSolana([fromSolanaAtoms(1_000_000_000_000n), 0n, 0n, 0n])).toThrow('protocol limits')
})
test('redeem signs exact atoms and validates the durable on-chain receipt, including replay', async () => {
  const f = await fixture(), requests: any[] = [], owner = f.holder.publicKey.toBase58()
  const wallet = { solanaAddress: owner, solanaProvider: { signMessage: async (m: Uint8Array) => nacl.sign.detached(m, f.holder.secretKey) } }
  await f.put(receiptAddress('order', id), 'OrderReceipt', { version: 1, order_id: [...Buffer.from(id, 'hex')], holder: f.holder.publicKey, amounts: [bn(1), bn(2), bn(3), bn(4)], submitter: f.attestor.publicKey, mode: 1, settled_slot: bn(1), bump: 1 })
  const fetcher = async (_url: any, options: any) => {
    if (!options.method) return Response.json(f.metadata)
    requests.push(JSON.parse(options.body)); expect(options.redirect).toBe('error')
    return Response.json({ ok: true, orderId: `0x${id}`, clusterDomain: f.metadata.clusterDomain, alreadyProcessed: true })
  }
  const args = { endpoint, connection: f.connection, caip2, wallet, orderId: id, ledgerAmounts: [1n, 2n, 3n, 4n].map(fromSolanaAtoms), fetcher }
  expect((await redeemThroughAsol(args)).alreadyProcessed).toBe(true)
  expect(requests[0].amounts).toEqual(['1', '2', '3', '4'])
  expect(bs58.decode(requests[0].signature)).toHaveLength(64)
  f.rows.delete(receiptAddress('order', id).toBase58())
  await expect(redeemThroughAsol(args)).rejects.toThrow('missing')
  wallet.solanaProvider.signMessage = async m => { wallet.solanaAddress = f.attestor.publicKey.toBase58(); return nacl.sign.detached(m, f.holder.secretKey) }
  await expect(redeemThroughAsol(args)).rejects.toThrow('Wallet changed')
  expect(requests).toHaveLength(2)
})
test('claim-mint authenticates server-side, converts exactly, and verifies recipient/reference on replay', async () => {
  const f = await fixture(), requests: any[] = []
  const claim = { claimId: id, ledgerReferenceHash: reference, recipient: f.holder.publicKey.toBase58(), ledgerAmounts: [fromSolanaAtoms(500n), 0n, 0n, 0n] }
  const args = { connection: f.connection, caip2, env: { ASOL_BASE_URL: 'https://asol.example', INTERNAL_API_SECRET: 'fixture-only' }, fetcher: async (url: any, options: any) => {
    if (!options.method) return Response.json(f.metadata)
    requests.push({ url, ...options }); return Response.json({ ok: true, claimId: id, alreadyProcessed: true })
  } }
  const receipt = { version: 1, claim_id: [...Buffer.from(id, 'hex')], ledger_reference_hash: [...Buffer.from(reference, 'hex')], recipient: f.holder.publicKey, amounts: [bn(500), bn(0), bn(0), bn(0)], authority: f.attestor.publicKey, settled_slot: bn(1), bump: 1 }
  await f.put(receiptAddress('claim', id), 'ClaimReceipt', receipt)
  expect((await mintSolanaDestination(claim, args)).alreadyProcessed).toBe(true)
  expect(requests[0].url).toBe('https://asol.example/api/solana/claim-mint')
  expect(requests[0].headers.Authorization).toBe('Bearer fixture-only')
  expect(JSON.parse(requests[0].body).amounts).toEqual(['500', '0', '0', '0'])
  await f.put(receiptAddress('claim', id), 'ClaimReceipt', { ...receipt, ledger_reference_hash: Array(32).fill(3) })
  await expect(mintSolanaDestination(claim, args)).rejects.toThrow('reference mismatch')
  await expect(mintSolanaDestination(claim, { ...args, env: {} })).rejects.toThrow('authentication')
  await expect(mintSolanaDestination(claim, { ...args, fetcher: async () => new Response('upstream secret', { status: 503 }) })).rejects.toThrow('HTTP 503')
})
