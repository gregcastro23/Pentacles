import { test, expect } from 'bun:test'
import { Keypair, SystemProgram } from '@solana/web3.js'
import { fixture, caip2 } from './asol-fixtures'
import { sendAsolTransaction } from '../src/web3/asol-transactions.js'
test('wallet changes and altered signed messages never reach RPC; failed confirmations retain the transaction ID', async () => {
  const f = await fixture(), owner = f.holder.publicKey.toBase58()
  let sends = 0, mode = 'change', confirms = 0
  const wallet = { solanaAddress: owner, solanaProvider: { signTransaction: async tx => {
    if (mode === 'change') wallet.solanaAddress = f.attestor.publicKey.toBase58()
    if (mode === 'tamper') tx.add(SystemProgram.transfer({ fromPubkey: f.holder.publicKey, toPubkey: f.attestor.publicKey, lamports: 1 }))
    tx.sign(f.holder); return tx
  } } }
  const connection = { ...f.connection, getRecentPrioritizationFees: async () => [], getLatestBlockhash: async () => ({ blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 42 }), sendRawTransaction: async () => { sends++; return 'fixture-signature' }, confirmTransaction: async () => { confirms++; return { value: { err: 'fixture failure' } } } }
  const args = { connection, caip2, wallet, owner, instructions: [SystemProgram.transfer({ fromPubkey: f.holder.publicKey, toPubkey: f.attestor.publicKey, lamports: 0 })] }
  await expect(sendAsolTransaction(args)).rejects.toThrow('Wallet changed')
  wallet.solanaAddress = owner; mode = 'tamper'
  await expect(sendAsolTransaction(args)).rejects.toThrow('changed the requested transaction')
  expect(sends).toBe(0)
  mode = 'valid'
  await expect(sendAsolTransaction(args)).rejects.toThrow('check transaction fixture-signature before retrying')
  expect([sends, confirms]).toEqual([1, 1])
})
