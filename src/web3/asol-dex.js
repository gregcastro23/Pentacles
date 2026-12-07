import { ASOL_PAIRS, assertAsolCluster, asolAmmPool, asolAmmNonce, asolDeedPosition, asolPoolIdForPair, readAsolAccount, readAsolPools, quoteAsolSwap, buildAsolSwap, buildAsolAddLiquidity, buildAsolWithdrawLiquidity } from './asol-custody.js'
import { asolProgramConfig } from './chains.js'
import { asolEndpoint, asolJson, discoverAsolRelayer } from './asol-relayers.js'
import { assertU64 } from './esms-units.js'
import { sendAsolTransaction } from './asol-transactions.js'

/** Chart constellation IDs are not ASOL pool IDs. Map exclusively by element pair. */
export function poolForConstellation(constId, metadata) {
  const constellation = metadata.find(m => (m.constId ?? m.id) === constId)
  const id = constellation?.pair?.length === 2 ? asolPoolIdForPair(...constellation.pair) : -1
  if (id < 0) throw new Error('Constellation has no canonical ASOL pair')
  return id
}
export function createAsolDex({ connection, caip2, wallet, baseUrl, metadata, fetcher, send = sendAsolTransaction }) {
  const meta = () => typeof metadata === 'function' ? metadata() : metadata
  const canonical = id => poolForConstellation(id, meta())
  const pool = async id => {
    const rows = await readAsolPools(connection), row = rows[id]
    if (!row) throw new Error('ASOL pool is not initialized')
    return row
  }
  const owner = () => {
    if (!wallet.solanaAddress) throw new Error('Connect a Solana wallet first')
    return wallet.solanaAddress
  }
  async function authorization(poolId, trader, op, observer) {
    if (!observer || !Number.isFinite(observer.lat) || !Number.isFinite(observer.lon) || Math.abs(observer.lat) > 90 || Math.abs(observer.lon) > 180) throw new Error('Select a valid observer location')
    const { config } = await discoverAsolRelayer({ endpoint: asolEndpoint(baseUrl, 'redeem'), connection, caip2, fetcher })
    const response = await asolJson(asolEndpoint(baseUrl, 'amm-attestation'), { fetcher, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trader, poolId, op, observer: { lat: observer.lat, lon: observer.lon } }) })
    const nonce = await readAsolAccount(connection, asolAmmNonce(poolId, trader), 'PoolTraderNonce', { optional: true })
    if (nonce && (nonce.pool_id !== poolId || nonce.trader.toBase58() !== trader)) throw new Error('ASOL AMM nonce identity mismatch')
    return { config, attestation: response.attestation, signature: response.signature, expectedNonce: nonce?.nonce.toString() ?? '0' }
  }
  return {
    async readAllPools() {
      await assertAsolCluster(connection, caip2)
      const rows = await readAsolPools(connection)
      return meta().map(m => {
        const constId = m.constId ?? m.id, poolId = canonical(constId), row = rows[poolId]
        return row ? { constId, asolPoolId: poolId, elemA: row.element_a, elemB: row.element_b, reserveA: BigInt(row.reserve_a.toString()), reserveB: BigInt(row.reserve_b.toString()), totalShares: BigInt(row.total_shares.toString()), feeBps: row.fee_bps, exists: row.bootstrapped, failed: row.paused || !row.bootstrapped } : { constId, asolPoolId: poolId, exists: false, failed: true }
      })
    },
    async quoteSwap(constId, inId, inAmount, slippageBps = 100) {
      const amount = assertU64(inAmount)
      if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > 1000) throw new Error('Slippage must be 0–1000 basis points')
      await discoverAsolRelayer({ endpoint: asolEndpoint(baseUrl, 'redeem'), connection, caip2, fetcher })
      const id = canonical(constId), row = await pool(id)
      const url = new URL(asolEndpoint(baseUrl, 'amm-quote'))
      url.search = new URLSearchParams({ poolId: String(id), inElement: String(inId), inAmountAtoms: amount.toString(), slippageBps: String(slippageBps) }).toString()
      const quote = await asolJson(url.href, { fetcher })
      const out = quoteAsolSwap(row, inId, amount)
      if (quote.ok !== true || quote.poolId !== id || quote.inElement !== inId || quote.outElement !== ASOL_PAIRS[id].find(e => e !== inId) || quote.inAmountAtoms !== amount.toString() || assertU64(quote.outAtoms) !== out || assertU64(quote.minOutAtoms) !== out * BigInt(10000 - slippageBps) / 10000n || quote.paused || !quote.bootstrapped) throw new Error('ASOL quote changed or does not match the on-chain pool; refresh')
      return out
    },
    async swap({ constId, inId, inAmt, minOutAmt, observer }) {
      const trader = owner(), id = canonical(constId)
      const auth = await authorization(id, trader, 'swap', observer)
      const row = await pool(id)
      const instructions = buildAsolSwap({ ...auth, pool: row, trader, inElement: inId, amount: inAmt, minOut: minOutAmt })
      return send({ connection, caip2, wallet, owner: trader, instructions })
    },
    async discoverPositions(trader) {
      if (!trader) return []
      await assertAsolCluster(connection, caip2)
      const rows = await Promise.all(ASOL_PAIRS.map((_, id) => readAsolAccount(connection, asolDeedPosition(id, trader), 'DeedPosition', { optional: true })))
      return rows.flatMap((row, poolId) => {
        if (!row) return []
        if (row.pool_id !== poolId || row.owner.toBase58() !== trader) throw new Error('ASOL deed identity mismatch')
        return [{ poolId, owner: trader, deedId: asolDeedPosition(poolId, trader).toBase58(), shares: BigInt(row.shares.toString()) }]
      })
    },
    async seedLiquidity({ constId, amtA, amtB, minShares, observer }) {
      const trader = owner(), id = canonical(constId)
      const auth = await authorization(id, trader, 'add_liquidity', observer)
      const row = await pool(id)
      return send({ connection, caip2, wallet, owner: trader, instructions: buildAsolAddLiquidity({ ...auth, pool: row, trader, amountA: amtA, amountB: amtB, minShares }) })
    },
    async withdraw(deedId, shareBps) {
      const trader = owner()
      await assertAsolCluster(connection, caip2)
      const id = ASOL_PAIRS.findIndex((_, i) => asolDeedPosition(i, trader).toBase58() === deedId)
      if (id < 0) throw new Error('Deed does not belong to the connected wallet')
      const row = await pool(id)
      return send({ connection, caip2, wallet, owner: trader, instructions: [buildAsolWithdrawLiquidity({ pool: row, owner: trader, shareBps })] })
    },
  }
}
