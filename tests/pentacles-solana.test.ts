import { describe, expect, test } from 'bun:test'
import { Keypair, SystemProgram } from '@solana/web3.js'
import { PROGRAM_ID, buildInitializeGameAuthorityInstruction, gameAuthorityAddress, serializeInstruction } from '../scripts/init-solana-devnet.mjs'

describe('current StarVault initialization', () => {
  test('uses the current zero-argument ABI with an explicit mint account', () => {
    const payer = Keypair.generate().publicKey, mint = Keypair.generate().publicKey
    const instruction = buildInitializeGameAuthorityInstruction(payer, mint)
    expect(PROGRAM_ID.toBase58()).toBe('7MPHZUmxFcLQiqmhnfvgVtTsMRu7jHdmGzjZbKbECE5R')
    expect(gameAuthorityAddress().toBase58()).toBe('4fhbhdU5yhn572eBbhrDu1axHFsYQhxF2S1oXWtb4Ns2')
    expect(instruction.data.toString('hex')).toBe('fc25eef894507ae1')
    expect(instruction.keys.map(({pubkey, isSigner, isWritable}) => [pubkey.toBase58(), isSigner, isWritable])).toEqual([
      [payer.toBase58(), true, true], [gameAuthorityAddress().toBase58(), false, true],
      [mint.toBase58(), false, false], [SystemProgram.programId.toBase58(), false, false],
    ])
    expect(Buffer.from(serializeInstruction(instruction).dataBase64, 'base64')).toEqual(instruction.data)
  })
  test('cannot prepare the retired mint ABI or infer a USDC mint', () => {
    expect(() => buildInitializeGameAuthorityInstruction(Keypair.generate().publicKey)).toThrow('explicit')
  })
})
