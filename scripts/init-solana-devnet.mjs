// Produces an unsigned instruction only. ESMS issuance belongs to ASOL.
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'

export const PROGRAM_ID = new PublicKey('7MPHZUmxFcLQiqmhnfvgVtTsMRu7jHdmGzjZbKbECE5R')
export const DEVNET_GENESIS_HASH = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG'
export function anchorDiscriminator(name) {
  return createHash('sha256').update(`global:${name}`).digest().subarray(0, 8)
}
export function gameAuthorityAddress() {
  return PublicKey.findProgramAddressSync([Buffer.from('game_authority')], PROGRAM_ID)[0]
}
export function buildInitializeGameAuthorityInstruction(payer, usdcMint) {
  if (!usdcMint) throw new Error('An explicit six-decimal USDC mint is required')
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: new PublicKey(payer), isSigner: true, isWritable: true },
      { pubkey: gameAuthorityAddress(), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(usdcMint), isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: anchorDiscriminator('initialize_game_authority'),
  })
}
export function serializeInstruction(instruction) {
  return {
    programId: instruction.programId.toBase58(),
    keys: instruction.keys.map(({ pubkey, ...flags }) => ({ pubkey: pubkey.toBase58(), ...flags })),
    dataBase64: instruction.data.toString('base64'),
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.error('Retired: new custody uses ASOL. Use scripts/prepare-asol-governance.mjs for unsigned mainnet preparation. This module retains legacy ABI helpers only for historical contract checks.')
  process.exitCode = 1
}
