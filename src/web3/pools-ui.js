// ============================================================
// Pentacles — Star Staking Hub & Constellation Pools (Phase 3)
// ============================================================
// Integrates the Google Stitch Design System for the Star Staking Hub:
//   • Observatory Hero (TVL, Accrued ESMS, Zenith Multiplier, Two-Phase Claim Yield)
//   • Liquid Star Receipts ("Celestial Receipts" with starUSDC, Trade & Transfer buttons)
//   • Available Constellations Table (Star Vaults, Element icons, Base APR, Multipliers, Stake)
// Binds directly to SpacetimeDB TypeScript reducers (request_yield_claim, confirm_yield_claim,
// transfer_star_stake, record_star_stake) and Solana Anchor Token-2022 bridges.

import { PublicKey, Transaction } from '@solana/web3.js'
import { ESMS } from './esms.js'
import { wallet } from './wallet.js'
import {
  buildStakeStarInstruction,
  buildUnstakeStarInstruction,
  prepareStarVaultTransaction,
  solanaConnection,
} from './solana.js'
import { CU_LIMITS } from './priority-fee.js'
import { parseUnits, formatUnits } from './esms-units.js'
import { readClaimableStarStake, readOwnStarStakes } from '../net/star-stake.js'

/** USDC is 6-decimal on every cluster. */
const USDC_DECIMALS = 6

let positionsCache = null
let refreshToken = 0
let loading = false
const toast = (...a) => window.toast?.(...a)
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const amount = (value, decimals = 18) => formatUnits(BigInt(value ?? 0), decimals)

function poolMeta() {
  return (window.PentaclesSky?.CONSTELLATIONS || []).map(c => ({ constId: c.id, name: c.name, pair: c.pair }))
}

export function renderPoolsPanel() {
  try { window.renderPoolsCityToggle?.() } catch {}
  return refreshPools()
}

async function refreshPools() {
  const token = ++refreshToken
  loading = true
  positionsCache = null
  paint()
  let positions = null
  try { positions = await readOwnStarStakes(window.Pentacles?.net) } catch {}
  if (token !== refreshToken) return
  positionsCache = positions
  loading = false
  paint()
}

function paint() {
  const list = document.getElementById('pools-list')
  if (!list) return
  const positions = positionsCache || []
  const total = positions.reduce((sum, row) => sum + BigInt(row.principal_usdc ?? 0), 0n)
  const pending = positions.reduce((sum, row) => sum + BigInt(row.pending_essence ?? 0), 0n)
  list.innerHTML = `
    <section class="glass-panel rounded-xl p-4 mb-4" aria-label="Your star stakes">
      <h3>Your star stakes</h3>
      <p>${loading ? 'Loading your ledger positions…' : positionsCache === null ? 'Connect to your player ledger to view positions. No balances are assumed.' : `Your recorded principal: ${amount(total, 6)} USDC · Pending settlement: ${amount(pending)} ESMS`}</p>
      <p>Ledger records describe confirmed game-side positions. They do not establish a liquid receipt market or a promised APR.</p>
      <button type="button" onclick="Pentacles.pools.renderPoolsPanel()">Refresh positions</button>
      <div id="receipts-grid">${positions.map(renderPosition).join('') || (!loading && positionsCache !== null ? '<p>No recorded star stakes.</p>' : '')}</div>
    </section>
    <section class="glass-panel rounded-lg p-4" aria-label="Constellation exploration">
      <h3>Constellation pools</h3>
      <p>Explore simulated pool reserves separately from your training wallet. A constellation ID is not a star vault ID.</p>
      ${poolMeta().map(pool => `<button type="button" onclick="window.openAlchmChart(${Number(pool.constId)})">Inspect ${escapeHtml(pool.name)}</button>`).join('') || '<p>Constellation catalog unavailable.</p>'}
    </section>`
}

function renderPosition(row) {
  const id = BigInt(row.stake_id).toString()
  const starId = Number(row.star_id)
  const pending = BigInt(row.pending_essence ?? 0)
  const element = ESMS[Number(row.element)]?.name || 'ESMS'
  return `<article class="glass-panel rounded-lg p-3 mb-2">
    <h4>Star HIP ${starId} · position ${id}</h4>
    <p>Principal ${amount(row.principal_usdc, 6)} USDC · Accrued ${amount(row.accrued_essence)} ${escapeHtml(element)}</p>
    ${pending > 0n ? `<p role="status">${amount(pending)} ${escapeHtml(element)} pending settlement. Settlement is not confirmed. A stale lock can be released after the server’s 600-second waiting period; an operator can investigate an unavailable settlement service.</p><button type="button" onclick="Pentacles.pools.cancelClaim('${id}')">Release stale claim</button>` : `<button type="button" onclick="Pentacles.pools.claimYield('${id}')" ${BigInt(row.accrued_essence ?? 0) === 0n ? 'disabled' : ''}>Request yield settlement</button>`}
    <button type="button" onclick="Pentacles.pools.unstake(${starId})" ${BigInt(row.principal_usdc ?? 0) === 0n ? 'disabled' : ''}>Withdraw USDC</button>
    <p>Liquid receipt trading and per-position transfers are unavailable.</p>
  </article>`
}

export async function cancelClaim(stakeId) {
  const client = window.Pentacles?.net
  if (!client?.isLive || !client.conn?.reducers?.cancelStaleClaim) { toast('Not connected to the ledger', { type: 'warn' }); return }
  try {
    await client.conn.reducers.cancelStaleClaim({ stakeId: BigInt(stakeId) })
    toast('Claim lock released back to accrued yield.', { type: 'success' })
    await refreshPools()
  } catch (error) { toast(`Claim remains pending: ${error.message || error}`, { type: 'warn' }) }
}

// ── Action handlers ─────────────────────────────────────────────────────────
//
// Settlement is chain-first: the player signs an on-chain transaction, the
// program emits an event, and the feeder mirrors it into the ledger. The client
// no longer writes settlement rows itself.
//
// It used to. `stake` called `record_star_stake` with a principal the client
// chose, and `claimYield` called `confirm_yield_claim` with the string
// `'sol_claim_tx_' + Date.now()` as its transaction hash — declaring a claim
// settled against a transaction that never existed. Both reducers are now
// owner-gated, so those calls would be rejected outright.

/**
 * Phase 1 of the yield claim: lock accrued yield so the attestor can mint
 * against a frozen amount.
 *
 * Phase 2 is deliberately not called here. Settlement is the feeder's to
 * record, once a real mint has confirmed on chain.
 */
export async function claimYield(stakeId) {
  const staker = wallet.solanaAddress || wallet.address
  if (!staker) {
    toast('Connect wallet first to claim yield', { type: 'warn' })
    return
  }
  const client = window.Pentacles?.net
  if (!client?.isLive || !client.conn?.reducers?.requestYieldClaim) {
    toast('Not connected to the ledger', { type: 'warn' })
    return
  }

  // The old call passed a literal `1` as the stake id, so it targeted whichever
  // position happened to be first in the table regardless of who was claiming.
  // Resolve the caller's own position with accrued yield instead.
  let target = stakeId
  if (!target) {
    try {
      const position = await readClaimableStarStake(client)
      target = position?.stake_id
    } catch {
      target = undefined
    }
  }
  if (!target) {
    toast('No stake position with accrued yield to claim', { type: 'warn' })
    return
  }

  toast('Locking accrued yield for settlement…')
  try {
    // The generated WebSocket reducer accepts u64 as BigInt, preserving IDs
    // beyond Number's safe integer range and awaiting the server's result.
    await client.conn.reducers.requestYieldClaim({ stakeId: BigInt(target) })
    toast('Yield locked; settlement is pending, not confirmed. Refresh positions to check its status.', { type: 'success' })
    refreshPools(true)
  } catch (err) {
    toast(`Claim failed: ${err.message || err}`, { type: 'error' })
  }
}

/**
 * Stake USDC by sending the real `stake_star_usdc` transaction. The ledger row
 * follows from the `StarStaked` event, not from this call.
 */
export async function stake(starId, amountStr) {
  const amount = amountStr || prompt(`Enter USDC amount to stake into Star Vault #${starId}:`, '100')
  if (amount === null || amount === undefined || amount === '') return

  let units
  try {
    units = parseUnits(String(amount), USDC_DECIMALS)
  } catch {
    toast(`"${amount}" is not a valid USDC amount`, { type: 'error' })
    return
  }
  if (units <= 0n) {
    toast('Stake amount must be greater than zero', { type: 'warn' })
    return
  }
  if (!wallet.solanaAddress) {
    toast('Connect a Solana wallet to stake into a Star Vault', { type: 'warn' })
    return
  }

  toast(`Staking ${amount} USDC into Star Vault #${starId}…`)
  try {
    const signature = await sendStarVaultTransaction(
      buildStakeStarInstruction({ staker: wallet.solanaAddress, starId, amount: units }),
      CU_LIMITS.stakeStar,
    )
    toast(`Stake submitted (${signature.slice(0, 8)}…). The ledger updates once it confirms.`, {
      type: 'success',
    })
    refreshPools(true)
  } catch (err) {
    toast(`Stake failed: ${err.message || err}`, { type: 'error' })
  }
}

/** Withdraw staked USDC. Always available — the vault has no pause. */
export async function unstake(starId, amountStr) {
  const amount = amountStr || prompt(`Enter USDC amount to withdraw from Star Vault #${starId}:`)
  if (amount === null || amount === undefined || amount === '') return
  if (!wallet.solanaAddress) {
    toast('Connect a Solana wallet to withdraw', { type: 'warn' })
    return
  }

  let units
  try {
    units = parseUnits(String(amount), USDC_DECIMALS)
  } catch {
    toast(`"${amount}" is not a valid USDC amount`, { type: 'error' })
    return
  }

  toast(`Withdrawing ${amount} USDC from Star Vault #${starId}…`)
  try {
    const signature = await sendStarVaultTransaction(
      buildUnstakeStarInstruction({ staker: wallet.solanaAddress, starId, amount: units }),
      CU_LIMITS.unstakeStar,
    )
    toast(`Withdrawal submitted (${signature.slice(0, 8)}…).`, { type: 'success' })
    refreshPools(true)
  } catch (err) {
    toast(`Withdrawal failed: ${err.message || err}`, { type: 'error' })
  }
}

/**
 * Sign and send one StarVault instruction, with an honest compute budget and a
 * priority fee priced off recent activity.
 */
async function sendStarVaultTransaction(instruction, units) {
  const provider = wallet.solanaProvider || globalThis.solana
  if (!provider) throw new Error('No Solana wallet provider is available.')

  const { instructions } = await prepareStarVaultTransaction([instruction], { units })
  const latest = await solanaConnection.getLatestBlockhash('confirmed')
  const transaction = new Transaction({
    feePayer: new PublicKey(wallet.solanaAddress),
    recentBlockhash: latest.blockhash,
  }).add(...instructions)

  let signature
  if (typeof provider.signAndSendTransaction === 'function') {
    const sent = await provider.signAndSendTransaction(transaction)
    signature = typeof sent === 'string' ? sent : sent?.signature
  } else if (typeof provider.signTransaction === 'function') {
    const signed = await provider.signTransaction(transaction)
    signature = await solanaConnection.sendRawTransaction(signed.serialize())
  }
  if (!signature) throw new Error('The Solana wallet returned no transaction signature.')

  const confirmation = await solanaConnection.confirmTransaction(
    { signature, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight },
    'confirmed',
  )
  if (confirmation.value.err) throw new Error('The StarVault transaction failed on chain.')
  return signature
}

/** No verified mapping exists from a position to liquid starUSDC units yet. */
export async function transfer() {
  toast('Per-position liquid receipt transfers are unavailable.', { type: 'warn' })
}

export function trade() {
  toast('Liquid star receipt trading is unavailable.', { type: 'warn' })
}

// Global binding
const Pentacles = (window.Pentacles = window.Pentacles || {})
Pentacles.pools = {
  renderPoolsPanel,
  claimYield,
  cancelClaim,
  unstake,
  stake,
  transfer,
  trade,
}
export function installPoolsUI() {
  const btn = document.querySelector('[data-tab="tab-pools"]')
  if (btn) {
    btn.addEventListener('click', () => renderPoolsPanel())
  }
}

export default {
  renderPoolsPanel,
  claimYield,
  cancelClaim,
  unstake,
  stake,
  transfer,
  trade,
  installPoolsUI,
}
