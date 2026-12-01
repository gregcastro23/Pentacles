import { PublicKey, Transaction } from '@solana/web3.js'
import { assertAsolCluster } from './asol-custody.js'
import { withComputeBudget } from './priority-fee.js'

/** Wallet approval happens only here, after callers construct and validate the action. */
export async function sendAsolTransaction({ connection, caip2, wallet, owner, instructions, units = 250_000 }) {
  const provider = wallet.solanaProvider
  const unchanged = () => {
    if (wallet.solanaAddress !== owner || wallet.solanaProvider !== provider || !owner) throw new Error('Wallet changed; start again')
  }
  unchanged()
  if (!provider?.signTransaction) throw new Error('This wallet cannot sign Solana transactions')
  await assertAsolCluster(connection, caip2)
  const budget = await withComputeBudget(connection, instructions, { units })
  const latest = await connection.getLatestBlockhash('confirmed')
  const transaction = new Transaction({ feePayer: new PublicKey(owner), ...latest }).add(...budget.instructions)
  const message = transaction.serializeMessage()
  unchanged()
  const signed = await provider.signTransaction(transaction)
  unchanged()
  if (!signed.serializeMessage().equals(message)) throw new Error('Wallet changed the requested transaction')
  const signature = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false, maxRetries: 3 })
  // Preserve the transaction ID on uncertain confirmation; never retry with a new action automatically.
  try {
    const result = await connection.confirmTransaction({ signature, ...latest }, 'confirmed')
    if (result.value.err) throw new Error('Transaction failed on chain')
  } catch (error) {
    const uncertain = new Error(`${error.message}; check transaction ${signature} before retrying`)
    uncertain.signature = signature
    throw uncertain
  }
  return { signature, hash: signature }
}
