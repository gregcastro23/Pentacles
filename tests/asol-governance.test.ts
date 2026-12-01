import { test, expect } from 'bun:test'
import { Keypair } from '@solana/web3.js'
import { BorshInstructionCoder } from '@coral-xyz/anchor'
import idl from '../src/idl/asol_program.json'
import { prepareAsolGovernance } from '../scripts/prepare-asol-governance.mjs'
test('unsigned Squads plan encodes ASOL authority handover and the 500-atom cap', () => {
  const key = () => Keypair.generate().publicKey.toBase58()
  const input = { multisig: key(), creator: key(), currentAdmin: key(), currentUpgradeAuthority: key(), attestor: key(), pauser: key(), starRoot: '01'.repeat(32), transactionIndex: '7' }
  const plan = prepareAsolGovernance(input), coder = new BorshInstructionCoder(idl as any)
  expect(plan.mode).toBe('unsigned-offline')
  expect(plan.governance.vaultIndex).toBe(1)
  expect(plan.governance.timeLockSeconds).toBe(86400)
  expect(plan.createDraftProposal).toHaveLength(2)
  expect(plan.governance.programId).toBe('SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf')
  expect((coder.decode(Buffer.from(plan.proposalInstructions[2].dataBase64, 'base64'))!.data as any).max_yield_rate_per_usdc_day.toString()).toBe('500')
  expect((coder.decode(Buffer.from(plan.initializeVault[1].dataBase64, 'base64'))!.data as any).max_yield_rate_per_usdc_day.toString()).toBe('500')
  expect(() => prepareAsolGovernance({ ...input, pauser: input.attestor })).toThrow('separate')
  expect(() => prepareAsolGovernance({ ...input, multisig: '4V6oUAf2jm5qfGFkM4LP3NT5MNi5XCx9YWT7xKodq784' })).toThrow('Devnet')
  expect(() => prepareAsolGovernance({ ...input, vault: key() })).toThrow('index 1')
})
