import { expect, test } from 'bun:test'
import { BorshAccountsCoder, BorshInstructionCoder, BN } from '@coral-xyz/anchor'
import { Keypair, PublicKey } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token'
import nacl from 'tweetnacl'
import idl from '../src/idl/asol_program.json'
import { ASOL_PROGRAM_ID, SQUADS_V4_PROGRAM_ID } from '../src/web3/chains.js'
import { asolStarVault, asolStarPool, asolStakePosition, asolPoolIdForPair, buildAsolStake, buildAsolUnstake, buildAsolVaultConfig, buildAsolSwap, buildAsolYieldClaim, quoteAsolSwap, decodeAsolAccount, readAsolPositions, assertAsolCluster } from '../src/web3/asol-custody.js'
const coder = new BorshInstructionCoder(idl as any), accountCoder = new BorshAccountsCoder(idl as any)
const owner = Keypair.generate().publicKey, mint = Keypair.generate().publicKey
const vault = { usdc_mint: mint, vault_usdc_ata: getAssociatedTokenAddressSync(mint, asolStarVault(), true, TOKEN_PROGRAM_ID) }

test('ASOL custody uses its own PDAs, current ABI and explicit USDC units', () => {
  const stake = buildAsolStake({ starId: 677, staker: owner, amount: '1000000', vault })
  const unstake = buildAsolUnstake({ starId: 677, staker: owner, amount: '9007199254740993', vault })
  expect(stake.programId.equals(ASOL_PROGRAM_ID)).toBe(true)
  expect(stake.keys[0].pubkey.equals(asolStarVault())).toBe(true)
  expect(stake.keys[1].pubkey.equals(asolStarPool(677))).toBe(true)
  expect(stake.keys[2].pubkey.equals(asolStakePosition(677, owner))).toBe(true)
  expect(stake.keys[7].pubkey.equals(TOKEN_PROGRAM_ID)).toBe(true)
  expect((coder.decode(stake.data)!.data as any).usdc_amount.toString()).toBe('1000000')
  expect((coder.decode(unstake.data)!.data as any).amount.toString()).toBe('9007199254740993')
  expect(() => buildAsolUnstake({ starId: 677, staker: owner, amount: 1, vault })).toThrow('not a JS number')
  expect(() => buildAsolStake({ starId: 677, staker: owner, amount: 0n, vault })).toThrow('positive')
  const config = buildAsolVaultConfig({ admin: owner })
  expect((coder.decode(config.data)!.data as any).max_yield_rate_per_usdc_day.toString()).toBe('500')
  expect(SQUADS_V4_PROGRAM_ID.toBase58()).toBe('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf')
})
test('canonical pair mapping and exact quotes match ASOL Rust vectors', () => {
  expect(asolPoolIdForPair(2, 0)).toBe(1)
  expect(asolPoolIdForPair(2, 2)).toBe(-1)
  const pool = { pool_id: 0, element_a: 0, element_b: 1, reserve_a: 500000n, reserve_b: 2000000n, fee_bps: 50, bootstrapped: true, paused: false }
  expect(quoteAsolSwap(pool, 0, 50000n)).toBe(180991n)
  expect(() => quoteAsolSwap({ ...pool, paused: true }, 0, 1n)).toThrow('unavailable')
  expect(() => quoteAsolSwap({ ...pool, element_b: 3 }, 0, 1n)).toThrow('pair mismatch')
})
test('account reads fail closed on wrong owners, versions and position identities', async () => {
  const row = { version: 1, staker: owner, star_id: 677, shares: new BN(9), principal: new BN(7), accrued_cap: new BN(0), last_checkpoint: new BN(0), index_snapshot: new BN(0), claim_nonce: new BN(0), bump: 1 }
  const data = await accountCoder.encode('StakePosition', row)
  const account = { owner: ASOL_PROGRAM_ID, data }
  expect(decodeAsolAccount(account, 'StakePosition').shares.toString()).toBe('9')
  expect(() => decodeAsolAccount({ ...account, owner }, 'StakePosition')).toThrow('owned')
  expect(() => decodeAsolAccount({ ...account, data: Buffer.alloc(data.length) }, 'StakePosition')).toThrow()
  const client = { getProgramAccounts: async () => [{ pubkey: asolStakePosition(677, owner), account }] }
  expect(await readAsolPositions(client, owner)).toHaveLength(1)
  await expect(readAsolPositions(client, Keypair.generate().publicKey)).rejects.toThrow('owner/PDA')
  await expect(assertAsolCluster({ getGenesisHash: async () => 'wrong' }, 'solana:devnet')).rejects.toThrow('cluster mismatch')
})
test('swap verifies the on-chain attestor, operation, owner, nonce, domain and expiry', () => {
  const attestor = nacl.sign.keyPair(), config = { cluster_domain: Buffer.alloc(32, 2), attestor: new PublicKey(attestor.publicKey) }
  const pool = { pool_id: 0, element_a: 0, element_b: 1, reserve_a: 500000n, reserve_b: 2000000n, fee_bps: 50, bootstrapped: true, paused: false }
  const attestation = { trader: owner.toBase58(), poolId: 0, op: 'swap', opCode: 1, regionCommit: '05'.repeat(32), visibleStars: 7, nonce: '42', deadline: '1900000000', clusterDomain: '02'.repeat(32) }
  const nums = Buffer.alloc(16); nums.writeBigUInt64LE(42n); nums.writeBigInt64LE(1900000000n, 8)
  const message = Buffer.concat([Buffer.from('ASOL_AMM_VISIBILITY_V1'), ASOL_PROGRAM_ID.toBuffer(), config.cluster_domain, owner.toBuffer(), Buffer.from([0, 0, 1]), Buffer.alloc(32, 5), Buffer.from([7]), nums])
  expect(message.length).toBe(170)
  const args = { pool, trader: owner, inElement: 0, amount: 50000n, minOut: 170000n, attestation, signature: nacl.sign.detached(message, attestor.secretKey), config, expectedNonce: 42n, nowSeconds: 1899999900 }
  const ix = buildAsolSwap(args)
  expect(ix).toHaveLength(2)
  expect((coder.decode(ix[1].data)!.data as any).min_out.toString()).toBe('170000')
  for (const patch of [{ nonce: '43' }, { opCode: 0 }, { trader: mint.toBase58() }, { clusterDomain: '03'.repeat(32) }, { deadline: '1899999899' }]) {
    expect(() => buildAsolSwap({ ...args, attestation: { ...attestation, ...patch } })).toThrow()
  }
  expect(() => buildAsolSwap({ ...args, signature: new Uint8Array(64) })).toThrow('signature')
})
test('yield claims verify exact signed amounts and preserve the 4-decimal atom amount', () => {
  const attestor = nacl.sign.keyPair(), config = { cluster_domain: Buffer.alloc(32, 2), attestor: new PublicKey(attestor.publicKey) }
  const values = Buffer.alloc(24); values.writeBigUInt64LE(500n); values.writeBigUInt64LE(42n, 8); values.writeBigInt64LE(1900000000n, 16)
  const star = Buffer.alloc(4); star.writeUInt32LE(677)
  const message = Buffer.concat([Buffer.from('ASOL_STAR_YIELD_V1'), ASOL_PROGRAM_ID.toBuffer(), config.cluster_domain, owner.toBuffer(), star, Buffer.from([1]), values])
  const args = { starId: 677, staker: owner, elementId: 1, amount: 500n, nonce: 42n, deadline: 1900000000n, signature: nacl.sign.detached(message, attestor.secretKey), config, expectedNonce: 42n, nowSeconds: 1899999900 }
  expect((coder.decode(buildAsolYieldClaim(args)[1].data)!.data as any).amount.toString()).toBe('500')
  expect(() => buildAsolYieldClaim({ ...args, amount: 501n })).toThrow('signature')
  expect(() => buildAsolYieldClaim({ ...args, expectedNonce: 43n })).toThrow('nonce')
})
