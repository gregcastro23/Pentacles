// Run only against a fresh validator owned by this process, using ephemeral keys.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import anchor from '@coral-xyz/anchor'
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from '@solana/web3.js'
import { createMint, getOrCreateAssociatedTokenAccount, mintTo, getAccount } from '@solana/spl-token'
import idl from '../src/idl/asol_program.json' with { type: 'json' }
import { ASOL_PROGRAM_ID, asolProgramConfig } from '../src/web3/chains.js'
import { asolStarVault, buildAsolActivateStar, buildAsolInitializeVault, buildAsolStake, buildAsolUnstake, buildAsolClosePosition, readAsolPositions, readAsolVault } from '../src/web3/asol-custody.js'
import { buildStarActivationTree } from './star-activation-tree.mjs'

const [programFile] = process.argv.slice(2)
if (!programFile) throw new Error('Usage: node scripts/test-asol-validator.mjs <asol_program.so>')
const binary = await realpath(programFile)
const admin = Keypair.generate(), staker = Keypair.generate()
const ledger = await mkdtemp(join(tmpdir(), 'pentacles-asol-test-'))
const rpcPort = 21899
const connection = new Connection(`http://127.0.0.1:${rpcPort}`, 'confirmed')
const validator = spawn('solana-test-validator', [
  '--quiet', '--ledger', ledger, '--bind-address', '127.0.0.1',
  '--rpc-port', String(rpcPort), '--faucet-port', '21901', '--dynamic-port-range', '21902-21950',
  '--mint', admin.publicKey.toBase58(), '--upgradeable-program', ASOL_PROGRAM_ID.toBase58(), binary, admin.publicKey.toBase58(),
], { env: { ...process.env, COPYFILE_DISABLE: '1' }, stdio: ['ignore', 'inherit', 'inherit'] })
let startupError
validator.on('error', error => { startupError = error })
const exited = new Promise(resolve => validator.once('close', resolve))
const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(admin), { commitment: 'confirmed' })
const program = new anchor.Program(idl, provider)
const send = (instruction, signer) => sendAndConfirmTransaction(connection, new Transaction().add(instruction), [signer], { commitment: 'confirmed' })
try {
  let ready = false
  for (let attempt = 0; attempt < 90 && !ready; attempt++) {
    if (startupError) throw startupError
    if (validator.exitCode !== null) {
      const log = await readFile(join(ledger, 'validator.log'), 'utf8').catch(() => '')
      throw new Error('Local validator stopped during startup: ' + log.slice(-1800))
    }
    try { ready = await connection.getSlot() > 2 && await connection.getBalance(admin.publicKey) > 0 } catch {}
    if (!ready) await delay(500)
  }
  if (!ready) throw new Error('Local validator failed to fund the ephemeral genesis admin')
  const programData = PublicKey.findProgramAddressSync([ASOL_PROGRAM_ID.toBuffer()], new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'))[0]
  await program.methods.initializeConfig(admin.publicKey, Keypair.generate().publicKey, [...Buffer.alloc(32, 7)])
    .accounts({ programConfig: asolProgramConfig(), admin: admin.publicKey, program: ASOL_PROGRAM_ID, programData }).rpc()
  const mint = await createMint(connection, admin, admin.publicKey, null, 6)
  const starId = 677, tree = buildStarActivationTree([starId])
  await getOrCreateAssociatedTokenAccount(connection, admin, mint, asolStarVault(), true)
  await send(buildAsolInitializeVault({ admin: admin.publicKey, usdcMint: mint, starRoot: tree.root }), admin)
  const vault = await readAsolVault(connection, mint)
  assert.equal(vault.max_yield_rate_per_usdc_day.toString(), '500')
  await send(buildAsolActivateStar({ starId, payer: admin.publicKey, proof: tree.getProof(0) }), admin)
  await provider.sendAndConfirm(new Transaction().add(anchor.web3.SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: staker.publicKey, lamports: 100_000_000 })))
  const account = await getOrCreateAssociatedTokenAccount(connection, admin, mint, staker.publicKey)
  await mintTo(connection, admin, mint, account.address, admin, 1_000_000n)
  const position = { starId, staker: staker.publicKey, vault }
  await send(buildAsolStake({ ...position, amount: 1_000_000n }), staker)
  const [opened] = await readAsolPositions(connection, staker.publicKey)
  assert.equal(opened.principal.toString(), '1000000')
  assert.equal(opened.shares.toString(), '1000000')
  await send(buildAsolUnstake({ ...position, amount: 400_000n }), staker)
  const [partial] = await readAsolPositions(connection, staker.publicKey)
  assert.equal(partial.principal.toString(), '600000')
  assert.equal((await getAccount(connection, account.address)).amount, 400_000n)
  await send(buildAsolUnstake({ ...position, amount: 600_000n }), staker)
  assert.equal((await getAccount(connection, account.address)).amount, 1_000_000n)
  assert.equal((await getAccount(connection, vault.vault_usdc_ata)).amount, 0n)
  await send(buildAsolClosePosition(position), staker)
  assert.equal((await readAsolPositions(connection, staker.publicKey)).length, 0)
  console.log('ASOL validator passed initialization at 500 atoms, activation, deposit, partial and full withdrawal, and closure.')
} finally {
  if (validator.exitCode === null && !validator.signalCode) validator.kill('SIGTERM')
  await exited
  await rm(ledger, { recursive: true, force: true })
}
// web3.js v1 reconnects its WebSocket when the local validator exits.
// All assertions and ledger cleanup have completed in this standalone process.
process.exit(0)
