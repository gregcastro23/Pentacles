// Offline, unsigned artifacts only. No RPC, key files, AWS calls or submission.
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { PublicKey, TransactionInstruction, TransactionMessage, SystemProgram } from '@solana/web3.js'
import { BorshInstructionCoder } from '@coral-xyz/anchor'
import { getVaultPda, instructions } from '@sqds/multisig'
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token'
import idl from '../src/idl/asol_program.json' with { type: 'json' }
import { ASOL_PROGRAM_ID, SQUADS_V4_PROGRAM_ID, asolProgramConfig, ASOL_CLUSTER_DOMAINS, CAIP2, chainFor } from '../src/web3/chains.js'
import { asolStarVault, buildAsolInitializeVault, buildAsolVaultConfig } from '../src/web3/asol-custody.js'
import { assertU64 } from '../src/web3/esms-units.js'
import { serializeInstruction } from './init-solana-devnet.mjs'

const key = value => new PublicKey(value)
const DEVNET_MULTISIG = '4V6oUAf2jm5qfGFkM4LP3NT5MNi5XCx9YWT7xKodq784'
const DEVNET_VAULT = '3DUq9j5STnoF8kuBSJ3VZ8ryEs9b4PhWKF3eQomdtPEU'
const MAINNET_USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
const coder = new BorshInstructionCoder(idl)
function asolInstruction(name, args, accounts) {
  return new TransactionInstruction({ programId: ASOL_PROGRAM_ID, data: coder.encode(name, args), keys: idl.instructions.find(i => i.name === name).accounts.map(m => ({ pubkey: key(m.address || accounts[m.name]), isSigner: !!m.signer, isWritable: !!m.writable })) })
}
export function prepareAsolGovernance(input) {
  const multisig = key(input.multisig), creator = key(input.creator), admin = key(input.currentAdmin), attestor = key(input.attestor), pauser = key(input.pauser)
  const [vault] = getVaultPda({ multisigPda: multisig, index: 1, programId: SQUADS_V4_PROGRAM_ID })
  if (multisig.toBase58() === DEVNET_MULTISIG || vault.toBase58() === DEVNET_VAULT) throw new Error('Devnet governance addresses cannot be reused on mainnet')
  if (input.vault && !vault.equals(key(input.vault))) throw new Error('Squads vault does not match index 1')
  if (pauser.equals(attestor) || pauser.equals(vault) || pauser.equals(admin) || attestor.equals(vault)) throw new Error('Use separate service, emergency pause, and admin authorities')
  const index = assertU64(input.transactionIndex, 'transaction index')
  if (index === 0n) throw new Error('Transaction index must be positive')
  const pendingAdmin = PublicKey.findProgramAddressSync([Buffer.from('pending_admin')], ASOL_PROGRAM_ID)[0]
  const loader = key('BPFLoaderUpgradeab1e11111111111111111111111')
  const programData = PublicKey.findProgramAddressSync([ASOL_PROGRAM_ID.toBuffer()], loader)[0]
  const upgradeData = Buffer.alloc(4); upgradeData.writeUInt32LE(4)
  const transferUpgrade = new TransactionInstruction({ programId: loader, data: upgradeData, keys: [
    { pubkey: programData, isWritable: true, isSigner: false }, { pubkey: key(input.currentUpgradeAuthority), isWritable: false, isSigner: true }, { pubkey: vault, isWritable: false, isSigner: false },
  ] })
  const accept = asolInstruction('accept_admin', {}, { program_config: asolProgramConfig(), pending_admin: pendingAdmin, authority: vault })
  const inner = [accept,
    asolInstruction('set_service_authorities', { attestor, pauser }, { program_config: asolProgramConfig(), authority: vault }),
    buildAsolVaultConfig({ admin: vault, maxRate: 500n }),
  ]
  const transactionMessage = new TransactionMessage({ payerKey: vault, recentBlockhash: SystemProgram.programId.toBase58(), instructions: inner })
  return {
    mode: 'unsigned-offline', programId: ASOL_PROGRAM_ID.toBase58(), caip2: CAIP2.solanaMainnet, expectedGenesisHash: chainFor(CAIP2.solanaMainnet).genesisHash,
    clusterDomain: ASOL_CLUSTER_DOMAINS[CAIP2.solanaMainnet],
    governance: { programId: SQUADS_V4_PROGRAM_ID.toBase58(), multisig: multisig.toBase58(), vault: vault.toBase58(), vaultIndex: 1, launchThreshold: 2, launchMembers: 3, timeLockSeconds: 86400, postLaunchThreshold: 3, postLaunchMembers: 5, transactionIndex: index.toString() },
    kms: { defaultProvider: 'aws', region: 'us-east-1', keyType: 'asymmetric Ed25519', serviceKeyEnv: 'AWS_KMS_KEY_ID', publicKeyEnv: 'SOLANA_SERVICE_PUBLIC_KEY', alternative: 'GCP_KMS_KEY_NAME', pauser: pauser.toBase58(), attestor: attestor.toBase58(), productionLocalKeyFallback: false },
    maxRateAtomsPerUsdcDay: '500',
    prerequisites: ['Deploy the matching verified ASOL binary and initialize ProgramConfig with the recorded domain.', 'Create the mainnet Squads multisig with 2-of-3 quorum and 86400-second timelock; verify members, permissions, vault and next transaction index on chain.', 'Provision separate service/attestor and pause-only KMS keys; verify public keys and signing permissions.', 'Confirm the vault is uninitialized before using initializeVault; for an existing vault use only the configuration proposal.', 'Revalidate genesis, account owners, current admin and upgrade authority before each phase.'],
    initializeVault: [createAssociatedTokenAccountIdempotentInstruction(admin, getAssociatedTokenAddressSync(MAINNET_USDC, asolStarVault(), true), asolStarVault(), MAINNET_USDC, TOKEN_PROGRAM_ID), buildAsolInitializeVault({ admin, usdcMint: MAINNET_USDC, starRoot: input.starRoot, maxRate: 500n })].map(serializeInstruction),
    proposeAdmin: serializeInstruction(asolInstruction('propose_admin', { new_admin: vault }, { program_config: asolProgramConfig(), pending_admin: pendingAdmin, authority: admin })),
    // Creation leaves a draft. Activation, approvals, 24-hour wait and execution are operator steps.
    createDraftProposal: [instructions.vaultTransactionCreate({ multisigPda: multisig, transactionIndex: index, creator, vaultIndex: 1, ephemeralSigners: 0, transactionMessage, memo: 'Accept ASOL admin; separate service/pauser; set 500-atom StarVault cap', programId: SQUADS_V4_PROGRAM_ID }), instructions.proposalCreate({ multisigPda: multisig, transactionIndex: index, creator, isDraft: true, programId: SQUADS_V4_PROGRAM_ID })].map(serializeInstruction),
    proposalInstructions: inner.map(serializeInstruction),
    transferUpgradeAfterAdminVerified: serializeInstruction(transferUpgrade),
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [input, output, ...extra] = process.argv.slice(2)
  if (!input || !output || extra.length) throw new Error('Usage: node scripts/prepare-asol-governance.mjs <public-inputs.json> <new-output.json>')
  const result = prepareAsolGovernance(JSON.parse(await readFile(input, 'utf8')))
  await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  console.log(`Wrote unsigned ASOL governance plan to ${output}`)
}
