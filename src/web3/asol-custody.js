// ASOL owns custody and issuance. This module has no wallet, environment, or
// transaction-submission side effects. ABI source: ASOL 097ce313; forward-only yield index and amount withdrawals.
import { Buffer } from 'buffer'
import { BorshAccountsCoder, BorshInstructionCoder, BN } from '@coral-xyz/anchor'
import { PublicKey, TransactionInstruction, Ed25519Program, SYSVAR_INSTRUCTIONS_PUBKEY } from '@solana/web3.js'
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token'
import nacl from 'tweetnacl'
import idl from '../idl/asol_program.json' with { type: 'json' }
import { ASOL_PROGRAM_ID, asolProgramConfig, asolEsmsMint, chainFor } from './chains.js'
import { assertU64 } from './esms-units.js'

const accountsCoder = new BorshAccountsCoder(idl)
const instructionsCoder = new BorshInstructionCoder(idl)
export const ASOL_PAIRS = Object.freeze([[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]].map(Object.freeze))
export const ASOL_OPERATIONAL_RATE = 500n // 0.0500 ESMS per whole USDC per day
const key = value => new PublicKey(value)
const same = (a, b) => key(a).equals(key(b))
const u64 = (value, name) => new BN(assertU64(value, name).toString())
function uint(value, max, label) {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new Error(`Invalid ${label}`)
  return value
}
const bytes32 = (value, name) => {
  if (Array.isArray(value) && value.some(x => !Number.isInteger(x) || x < 0 || x > 255)) throw new Error(`${name} must contain bytes`)
  const bytes = typeof value === 'string' && /^(0x)?[a-f\d]{64}$/i.test(value) ? Buffer.from(value.replace(/^0x/, ''), 'hex') : value instanceof Uint8Array || Array.isArray(value) ? Buffer.from(value) : null
  if (!bytes || bytes.length !== 32) throw new Error(`${name} must be 32 bytes`)
  return bytes
}
function idBytes(value, size) {
  uint(value, size === 2 ? 65535 : 0xffffffff, 'ID')
  const data = Buffer.alloc(size); size === 2 ? data.writeUInt16LE(value) : data.writeUInt32LE(value); return data
}
function pda(...seeds) { return PublicKey.findProgramAddressSync(seeds.map(s => typeof s === 'string' ? Buffer.from(s) : s), ASOL_PROGRAM_ID)[0] }
export const asolStarVault = () => pda('star-vault')
export const asolStarPool = id => pda('star-pool', idBytes(id, 4))
export const asolStakePosition = (id, owner) => pda('stake', idBytes(id, 4), key(owner).toBuffer())
export const asolAmmPool = id => pda('constellation_pool', idBytes(uint(id, 5, 'pool ID'), 2))
export const asolAmmNonce = (id, owner) => pda('amm_nonce', idBytes(uint(id, 5, 'pool ID'), 2), key(owner).toBuffer())
export const asolDeedPosition = (id, owner) => pda('deed', idBytes(uint(id, 5, 'pool ID'), 2), key(owner).toBuffer())
export function asolPoolIdForPair(a, b) { return ASOL_PAIRS.findIndex(pair => pair[0] === Math.min(a, b) && pair[1] === Math.max(a, b)) }

export async function assertAsolCluster(connection, caip2) {
  if (await connection.getGenesisHash() !== chainFor(caip2).genesisHash) throw new Error('Solana RPC cluster mismatch')
  if (!(await connection.getAccountInfo(ASOL_PROGRAM_ID, 'confirmed'))?.executable) throw new Error('ASOL is not deployed on this cluster')
}
export function decodeAsolAccount(account, name) {
  if (!account || !account.owner.equals(ASOL_PROGRAM_ID)) throw new Error(`${name} missing or owned by another program`)
  if (account.data.length !== accountsCoder.size(name)) throw new Error(`Unsupported ${name} layout; deploy the matching ASOL release`)
  const row = accountsCoder.decode(name, Buffer.from(account.data))
  if (row.version !== 1) throw new Error(`Unsupported ${name} version`)
  return row
}
export async function readAsolAccount(connection, address, name, { optional = false } = {}) {
  const account = await connection.getAccountInfo(address, 'confirmed')
  if (!account && optional) return null
  return decodeAsolAccount(account, name)
}
export async function readAsolPosition(connection, starId, owner) {
  const row = await readAsolAccount(connection, asolStakePosition(starId, owner), 'StakePosition', { optional: true })
  if (row && (!same(row.staker, owner) || row.star_id !== starId)) throw new Error('ASOL stake identity mismatch')
  return row
}
export async function readAsolVault(connection, expectedUsdcMint) {
  const vault = await readAsolAccount(connection, asolStarVault(), 'StarVaultState')
  if (expectedUsdcMint && !same(vault.usdc_mint, expectedUsdcMint)) throw new Error('ASOL vault USDC mint differs from the configured mint')
  const mint = await connection.getAccountInfo(vault.usdc_mint, 'confirmed')
  if (!mint || !same(mint.owner, TOKEN_PROGRAM_ID) || mint.data[44] !== 6) throw new Error('ASOL vault requires standard six-decimal USDC')
  if (!same(vault.vault_usdc_ata, getAssociatedTokenAddressSync(vault.usdc_mint, asolStarVault(), true, TOKEN_PROGRAM_ID))) throw new Error('ASOL vault token account mismatch')
  return vault
}
function instruction(name, args, accounts) {
  const definition = idl.instructions.find(ix => ix.name === name)
  if (!definition) throw new Error(`Unknown ASOL instruction ${name}`)
  return new TransactionInstruction({ programId: ASOL_PROGRAM_ID,
    data: instructionsCoder.encode(name, args),
    keys: definition.accounts.map(meta => ({ pubkey: key(meta.address || accounts[meta.name]), isSigner: !!meta.signer, isWritable: !!meta.writable })) })
}
function stakeAccounts(starId, staker, vault) {
  return { star_vault_state: asolStarVault(), star_pool: asolStarPool(starId), stake_position: asolStakePosition(starId, staker), staker: key(staker),
    usdc_mint: vault.usdc_mint, vault_usdc_ata: vault.vault_usdc_ata,
    staker_usdc_ata: getAssociatedTokenAddressSync(key(vault.usdc_mint), key(staker), false, TOKEN_PROGRAM_ID), token_program: TOKEN_PROGRAM_ID }
}
export function buildAsolStake({ starId, staker, amount, vault }) {
  if (assertU64(amount) === 0n) throw new Error('Stake amount must be positive')
  return instruction('stake_star', { star_id: uint(starId, 0xffffffff, 'star ID'), usdc_amount: u64(amount) }, stakeAccounts(starId, staker, vault))
}
/** Updated ASOL ABI withdraws six-decimal USDC atoms; shares are 1:1. */
export function buildAsolUnstake({ starId, staker, amount, vault }) {
  if (assertU64(amount) === 0n) throw new Error('Withdrawal amount must be positive')
  return instruction('unstake_star', { star_id: uint(starId, 0xffffffff, 'star ID'), amount: u64(amount) }, stakeAccounts(starId, staker, vault))
}
export function buildAsolVaultConfig({ admin, starRoot = null, maxRate = ASOL_OPERATIONAL_RATE }) {
  if (starRoot != null && bytes32(starRoot, 'root').every(b => b === 0)) throw new Error('Star root must be nonzero')
  if (assertU64(maxRate) > 10_000_000_000n) throw new Error('Rate exceeds ASOL protocol ceiling')
  return instruction('set_star_vault_config', { star_root: starRoot == null ? null : [...bytes32(starRoot, 'root')], max_yield_rate_per_usdc_day: u64(maxRate) }, { star_vault_state: asolStarVault(), program_config: asolProgramConfig(), admin })
}
function deadlineBytes(value, nowSeconds) {
  const deadline = assertU64(value, 'deadline')
  if (deadline > (1n << 63n) - 1n || deadline <= BigInt(nowSeconds) || deadline > BigInt(nowSeconds) + 600n) throw new Error('Attestation deadline expired or outside the 600-second window')
  const bytes = Buffer.alloc(8); bytes.writeBigInt64LE(deadline); return bytes
}
function verifiedSignature(message, signature, attestor) {
  const bytes = typeof signature === 'string' ? Buffer.from(signature, 'base64') : Buffer.from(signature)
  if (bytes.length !== 64 || !nacl.sign.detached.verify(message, bytes, key(attestor).toBytes())) throw new Error('Invalid ASOL attestor signature')
  return Ed25519Program.createInstructionWithPublicKey({ publicKey: key(attestor).toBytes(), message, signature: bytes })
}
export function buildAsolYieldClaim({ starId, staker, elementId, amount, nonce, deadline, signature, config, expectedNonce, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (config.pause_claims) throw new Error('ASOL claims are paused')
  if (assertU64(nonce) !== assertU64(expectedNonce)) throw new Error('Stale yield nonce')
  if (assertU64(amount) === 0n) throw new Error('Claim amount must be positive')
  uint(elementId, 3, 'element'); uint(starId, 0xffffffff, 'star ID')
  const values = Buffer.alloc(16); values.writeBigUInt64LE(assertU64(amount), 0); values.writeBigUInt64LE(assertU64(nonce), 8)
  const message = Buffer.concat([Buffer.from('ASOL_STAR_YIELD_V1'), ASOL_PROGRAM_ID.toBuffer(), bytes32(config.cluster_domain, 'cluster domain'), key(staker).toBuffer(), idBytes(starId, 4), Buffer.from([elementId]), values, deadlineBytes(deadline, nowSeconds)])
  const mint = asolEsmsMint(elementId)
  return [verifiedSignature(message, signature, config.attestor), instruction('claim_star_yield', { star_id: starId, element_id: elementId, amount: u64(amount), nonce: u64(nonce), deadline: u64(deadline) }, {
    program_config: asolProgramConfig(), star_vault_state: asolStarVault(), stake_position: asolStakePosition(starId, staker), staker,
    element_mint: mint, staker_element_ata: getAssociatedTokenAddressSync(mint, key(staker), false, TOKEN_2022_PROGRAM_ID), instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
  })]
}
export function quoteAsolSwap(pool, inElement, amount) {
  const input = assertU64(amount)
  const pair = ASOL_PAIRS[pool.pool_id]
  if (!pair || pair[0] !== pool.element_a || pair[1] !== pool.element_b || !pair.includes(inElement)) throw new Error('ASOL pool pair mismatch')
  if (!pool.bootstrapped || pool.paused) throw new Error('ASOL pool unavailable')
  uint(pool.fee_bps, 1000, 'fee')
  const reserveIn = BigInt((inElement === pool.element_a ? pool.reserve_a : pool.reserve_b).toString())
  const reserveOut = BigInt((inElement === pool.element_a ? pool.reserve_b : pool.reserve_a).toString())
  const net = input * BigInt(10000 - pool.fee_bps) / 10000n
  return net === 0n || reserveIn === 0n || reserveOut === 0n ? 0n : reserveOut * net / (reserveIn + net)
}
function ammAuthorization({ pool, trader, attestation, signature, config, expectedNonce, opCode, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (config.pause_redemptions || config.pause_claims) throw new Error('ASOL supply operations are paused')
  if (!same(attestation.trader, trader) || attestation.poolId !== pool.pool_id || attestation.opCode !== opCode || attestation.op !== (opCode === 1 ? 'swap' : 'add_liquidity')) throw new Error('Attestation scope mismatch')
  if (assertU64(attestation.nonce) !== assertU64(expectedNonce)) throw new Error('Stale AMM nonce')
  if (!bytes32(attestation.clusterDomain, 'cluster domain').equals(bytes32(config.cluster_domain, 'cluster domain'))) throw new Error('Attestation cluster mismatch')
  const region = bytes32(attestation.regionCommit, 'region commitment'), nonce = assertU64(attestation.nonce)
  const values = Buffer.alloc(8); values.writeBigUInt64LE(nonce)
  const message = Buffer.concat([Buffer.from('ASOL_AMM_VISIBILITY_V1'), ASOL_PROGRAM_ID.toBuffer(), bytes32(config.cluster_domain, 'cluster domain'), key(trader).toBuffer(), idBytes(pool.pool_id, 2), Buffer.from([opCode]), region, Buffer.from([uint(attestation.visibleStars, 255, 'visible stars')]), values, deadlineBytes(attestation.deadline, nowSeconds)])
  return { region, nonce, verify: verifiedSignature(message, signature, config.attestor) }
}
export function buildAsolSwap(args) {
  const { pool, trader, inElement, amount, minOut, attestation } = args
  if (quoteAsolSwap(pool, inElement, amount) === 0n || assertU64(minOut) === 0n) throw new Error('Swap requires a nonzero input and minimum output')
  const { region, nonce, verify } = ammAuthorization({ ...args, opCode: 1 })
  const mintA = asolEsmsMint(pool.element_a), mintB = asolEsmsMint(pool.element_b)
  return [verify, instruction('swap_esms', {
    pool_id: pool.pool_id, in_element: inElement, in_amount: u64(amount), min_out: u64(minOut), region_commit: [...region], visible_stars: attestation.visibleStars, nonce: u64(nonce), deadline: u64(attestation.deadline),
  }, { program_config: asolProgramConfig(), pool: asolAmmPool(pool.pool_id), trader, nonce_account: asolAmmNonce(pool.pool_id, trader), mint_a: mintA, mint_b: mintB,
    trader_in_ata: getAssociatedTokenAddressSync(inElement === pool.element_a ? mintA : mintB, key(trader), false, TOKEN_2022_PROGRAM_ID), trader_out_ata: getAssociatedTokenAddressSync(inElement === pool.element_a ? mintB : mintA, key(trader), false, TOKEN_2022_PROGRAM_ID), instructions: SYSVAR_INSTRUCTIONS_PUBKEY })]
}

export async function readAsolPositions(connection, owner) {
  const rows = await connection.getProgramAccounts(ASOL_PROGRAM_ID, { commitment: 'confirmed', filters: [
    { dataSize: accountsCoder.size('StakePosition') }, { memcmp: { offset: 9, bytes: key(owner).toBase58() } },
  ] })
  return rows.map(({ pubkey, account }) => {
    const row = decodeAsolAccount(account, 'StakePosition')
    if (!same(row.staker, owner) || !same(pubkey, asolStakePosition(row.star_id, owner))) throw new Error('ASOL position owner/PDA mismatch')
    return row
  })
}
export async function readAsolPools(connection) {
  const rows = await connection.getMultipleAccountsInfo(ASOL_PAIRS.map((_, id) => asolAmmPool(id)), 'confirmed')
  return rows.map((account, id) => {
    if (!account) return null
    const row = decodeAsolAccount(account, 'ConstellationPool')
    if (row.pool_id !== id || row.element_a !== ASOL_PAIRS[id][0] || row.element_b !== ASOL_PAIRS[id][1]) throw new Error('ASOL pool address/pair mismatch')
    return row
  })
}

export function buildAsolAddLiquidity(args) {
  const { pool, trader, amountA, amountB, minShares, attestation } = args
  if (!pool.bootstrapped || pool.paused || [amountA, amountB, minShares].some(v => assertU64(v) === 0n)) throw new Error('Liquidity requires an active pool and positive amounts/minimum shares')
  const { region, nonce, verify } = ammAuthorization({ ...args, opCode: 0 })
  const mintA = asolEsmsMint(pool.element_a), mintB = asolEsmsMint(pool.element_b)
  return [verify, instruction('add_liquidity', { pool_id: pool.pool_id, amt_a: u64(amountA), amt_b: u64(amountB), min_shares: u64(minShares), region_commit: [...region], visible_stars: attestation.visibleStars, nonce: u64(nonce), deadline: u64(attestation.deadline) }, {
    program_config: asolProgramConfig(), pool: asolAmmPool(pool.pool_id), trader, nonce_account: asolAmmNonce(pool.pool_id, trader), mint_a: mintA, mint_b: mintB,
    trader_mint_a_ata: getAssociatedTokenAddressSync(mintA, key(trader), false, TOKEN_2022_PROGRAM_ID), trader_mint_b_ata: getAssociatedTokenAddressSync(mintB, key(trader), false, TOKEN_2022_PROGRAM_ID), deed_position: asolDeedPosition(pool.pool_id, trader), instructions: SYSVAR_INSTRUCTIONS_PUBKEY,
  })]
}
export function buildAsolWithdrawLiquidity({ pool, owner, shareBps }) {
  if (uint(shareBps, 10000, 'share basis points') === 0) throw new Error('Withdrawal must be positive')
  const mintA = asolEsmsMint(pool.element_a), mintB = asolEsmsMint(pool.element_b)
  return instruction('withdraw_liquidity', { pool_id: pool.pool_id, share_bps: shareBps }, {
    program_config: asolProgramConfig(), pool: asolAmmPool(pool.pool_id), owner, mint_a: mintA, mint_b: mintB,
    owner_mint_a_ata: getAssociatedTokenAddressSync(mintA, key(owner), false, TOKEN_2022_PROGRAM_ID), owner_mint_b_ata: getAssociatedTokenAddressSync(mintB, key(owner), false, TOKEN_2022_PROGRAM_ID), deed_position: asolDeedPosition(pool.pool_id, owner),
  })
}
export function buildAsolClosePosition({ starId, staker }) {
  return instruction('close_stake_position', { star_id: uint(starId, 0xffffffff, 'star ID') }, { staker, stake_position: asolStakePosition(starId, staker) })
}
export function buildAsolActivateStar({ starId, payer, proof }) {
  if (!Array.isArray(proof) || proof.length > 32) throw new Error('Invalid star activation proof')
  return instruction('activate_star', { star_id: uint(starId, 0xffffffff, 'star ID'), proof: proof.map(p => [...bytes32(p, 'proof node')]) }, { star_vault_state: asolStarVault(), star_pool: asolStarPool(starId), payer })
}
export function buildAsolInitializeVault({ admin, usdcMint, starRoot, maxRate = ASOL_OPERATIONAL_RATE }) {
  if (bytes32(starRoot, 'star root').every(b => b === 0) || assertU64(maxRate) > 10_000_000_000n) throw new Error('Invalid vault root/rate')
  return instruction('initialize_star_vault', { star_root: [...bytes32(starRoot, 'star root')], max_yield_rate_per_usdc_day: u64(maxRate) }, {
    star_vault_state: asolStarVault(), program_config: asolProgramConfig(), admin, usdc_mint: usdcMint, vault_usdc_ata: getAssociatedTokenAddressSync(key(usdcMint), asolStarVault(), true, TOKEN_PROGRAM_ID),
  })
}
