import { test, expect } from 'bun:test'
import nacl from 'tweetnacl'
import { fixture, caip2, bn } from './asol-fixtures'
import { ASOL_PROGRAM_ID } from '../src/web3/chains.js'
import { asolAmmPool } from '../src/web3/asol-custody.js'
import { createAsolDex, poolForConstellation } from '../src/web3/asol-dex.js'
import { makeTradeProvider } from '../src/web3/chart-trade.js'

test('wallet approval uses the reviewed minimum once and binds it to the wallet and amount', async () => {
  const account = { solanaAddress: 'wallet-a' }
  const pool = { constId: 4 }
  let quotes = 0
  const submitted: any[] = []
  const trade = makeTradeProvider({ account, quoteSwapAmount: async () => { quotes++; return 12345n }, executeSwap: async input => { submitted.push(input) } })
  const quote = await trade.quote(pool, 1, '1.5')
  const input = { pool, inId: 1, inAmtHuman: '1.5', quote, observer: { lat: 0, lon: 0 } }
  await expect(trade.swap({ ...input, inAmtHuman: '2' })).rejects.toThrow('Review')
  account.solanaAddress = 'wallet-b'
  await expect(trade.swap(input)).rejects.toThrow('Review')
  account.solanaAddress = 'wallet-a'
  await trade.swap(input)
  expect(quotes).toBe(1)
  expect(submitted[0].minOutAmt).toBe(12221n)
  await expect(trade.swap(input)).rejects.toThrow('Review')
})
test('constellations map by canonical pair, never by a coincident numeric ID', async () => {
  const f = await fixture(), metadata = [{ id: 0, pair: [0, 3] }, { id: 7, pair: [0, 3] }]
  expect(poolForConstellation(0, metadata)).toBe(2)
  expect(() => poolForConstellation(2, metadata)).toThrow('canonical')
  await f.put(asolAmmPool(2), 'ConstellationPool', { version: 1, pool_id: 2, element_a: 0, element_b: 3, fee_bps: 50, reserve_a: bn(500000), reserve_b: bn(2000000), total_shares: bn(1000000), bootstrapped: true, paused: false, bump: 1 })
  const dex = createAsolDex({ connection: f.connection, caip2, wallet: {}, baseUrl: 'https://asol.example', metadata })
  const pools = await dex.readAllPools()
  expect(pools.map(p => p.constId)).toEqual([0, 7])
  expect(pools.every(p => p.asolPoolId === 2 && p.reserveB === 2000000n)).toBe(true)
  f.connection.getGenesisHash = async () => 'wrong'
  await expect(dex.readAllPools()).rejects.toThrow('cluster mismatch')
})
test('ASOL quote/attestation produces a verified wallet swap; a forged quote cannot become a trade', async () => {
  const f = await fixture(), sent: any[] = [], requests: any[] = [], owner = f.holder.publicKey.toBase58()
  const row = { version: 1, pool_id: 0, element_a: 0, element_b: 1, fee_bps: 50, reserve_a: bn(500000), reserve_b: bn(2000000), total_shares: bn(1000000), bootstrapped: true, paused: false, bump: 1 }
  await f.put(asolAmmPool(0), 'ConstellationPool', row)
  let quoteOut = '180991'
  const fetcher = async (url: any, options: any) => {
    if (String(url).endsWith('/redeem')) return Response.json(f.metadata)
    if (String(url).includes('/amm-quote')) return Response.json({ ok: true, poolId: 0, inElement: 0, outElement: 1, inAmountAtoms: '50000', outAtoms: quoteOut, minOutAtoms: '179181', paused: false, bootstrapped: true })
    const request = JSON.parse(options.body); requests.push(request)
    const deadline = String(Math.floor(Date.now() / 1000) + 600)
    const attestation = { trader: owner, poolId: 0, op: 'swap', opCode: 1, regionCommit: '05'.repeat(32), visibleStars: 7, nonce: '0', deadline, clusterDomain: f.metadata.clusterDomain }
    const nums = Buffer.alloc(16); nums.writeBigInt64LE(BigInt(deadline), 8)
    const message = Buffer.concat([Buffer.from('ASOL_AMM_VISIBILITY_V1'), ASOL_PROGRAM_ID.toBuffer(), Buffer.from(f.config.cluster_domain), f.holder.publicKey.toBuffer(), Buffer.from([0, 0, 1]), Buffer.alloc(32, 5), Buffer.from([7]), nums])
    return Response.json({ attestation, signature: Buffer.from(nacl.sign.detached(message, f.attestor.secretKey)).toString('base64') })
  }
  const dex = createAsolDex({ connection: f.connection, caip2, wallet: { solanaAddress: owner }, baseUrl: 'https://asol.example', metadata: [{ id: 9, pair: [0, 1] }], fetcher, send: async args => { sent.push(args); return { signature: 'confirmed' } } })
  expect(await dex.quoteSwap(9, 0, 50000n)).toBe(180991n)
  quoteOut = '999999'
  await expect(dex.quoteSwap(9, 0, 50000n)).rejects.toThrow('quote changed')
  expect(sent).toHaveLength(0)
  expect(await dex.swap({ constId: 9, inId: 0, inAmt: 50000n, minOutAmt: 179181n, observer: { lat: 40, lon: -74, planets: 'untrusted' } })).toEqual({ signature: 'confirmed' })
  expect(requests[0]).toEqual({ trader: owner, poolId: 0, op: 'swap', observer: { lat: 40, lon: -74 } })
  expect(sent[0].instructions).toHaveLength(2)
  expect(sent[0].owner).toBe(owner)
  await expect(dex.swap({ constId: 9, inId: 0, inAmt: 1n, minOutAmt: 1n, observer: { lat: 91, lon: 0 } })).rejects.toThrow('observer')
})
