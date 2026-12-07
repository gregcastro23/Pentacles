// ============================================================
// Pentacles — Constellation DEX logic (ASOL on-chain)
// ============================================================
// Six canonical ASOL pairs are mapped to the twelve chart constellations.
// Legacy trace helpers below remain for consumers of the game ledger only.

import { wallet } from './wallet.js'
import { ESMS_DECIMALS } from './esms.js'
import { createAsolDex } from './asol-dex.js'
import { solanaConnection, SOLANA_CAIP2 } from './solana.js'
import { parseUnits, formatUnits } from './esms-units.js'
const live = createAsolDex({ connection: solanaConnection, caip2: SOLANA_CAIP2, wallet, baseUrl: import.meta.env.VITE_ASOL_BASE_URL, metadata: () => globalThis.PentaclesSky?.CONSTELLATIONS || [] })
import { waitForTraceAttestation } from '../net/trace-attestation.js'

export const NUM_POOLS = 12

export const fmtEsms = raw => formatUnits(raw ?? 0n, ESMS_DECIMALS)
export const toEsms = human => parseUnits(human, ESMS_DECIMALS)
export const readAllPools = () => live.readAllPools()

/** Spot price of element B per element A (reserveB/reserveA), or null if empty. */
export function spotPrice(pool) {
  if (!pool || pool.reserveA === 0n || pool.reserveB == null) return null
  const a = Number(pool.reserveA) / (10 ** ESMS_DECIMALS)
  const b = Number(pool.reserveB) / (10 ** ESMS_DECIMALS)
  if (!a) return null
  return b / a
}

/** Quote for an exact-in swap; returns bigint outAmt or null. */
export const quoteSwap = (...args) => live.quoteSwap(...args)

/** Price impact (0..1) comparing executed rate to the spot rate. */
export function priceImpact(pool, inId, inAmt, outAmt) {
  if (!pool || !outAmt || inAmt <= 0n) return null
  const inIsA = inId === pool.elemA
  const rIn = inIsA ? pool.reserveA : pool.reserveB
  const rOut = inIsA ? pool.reserveB : pool.reserveA
  if (rIn === 0n || rOut === 0n) return null
  const spotOut = (inAmt * rOut) / rIn
  if (spotOut === 0n) return null
  const impact = 1 - Number(outAmt) / Number(spotOut)
  return Math.max(0, impact)
}

export const minOut = (outAmt, slippageBps) =>
  (outAmt * BigInt(10000 - slippageBps)) / 10000n

export const discoverPositions = trader => live.discoverPositions(trader)

// ---- trace → attestation (SpacetimeDB) -------------------------------------
/** Ask the module to emit a trace_intent so the attestor signs a visibility attestation. */
export async function requestTrace(constId) {
  const sol = wallet.solanaAddress
  if (!sol) throw new Error('Connect a Solana wallet first.')
  const { default: spacetime } = await import('../net/spacetime.js')
  if (!spacetime.isLive) throw new Error('SpacetimeDB offline — cannot request an attestation.')
  await spacetime.callReducer('trace_constellation', [constId, sol])
}

export async function awaitAttestationFor(constId, trader, opts = {}) {
  const { default: spacetime } = await import('../net/spacetime.js')
  return waitForTraceAttestation(spacetime, constId, trader, opts)
}

export async function awaitAttestation(constId, opts = {}) {
  return awaitAttestationFor(constId, wallet.solanaAddress, opts)
}

export const seedLiquidity = args => live.seedLiquidity(args)
export const swap = args => live.swap(args)
export const withdraw = (deedId, shareBps) => live.withdraw(deedId, shareBps)

export function explainRevert(err) {
  return err?.message || String(err)
}
