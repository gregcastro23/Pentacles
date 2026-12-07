// The chart reviews exact-input ASOL quotes before requesting wallet approval.
import { ESMS, ESMS_DECIMALS, readEsmsBalances } from './esms.js'
import { formatUnits, parseUnits } from './esms-units.js'
import { quoteSwap, swap as execSwap, minOut } from './dex.js'
import wallet from './wallet.js'

const SLIPPAGE_BPS = 100
const formatAtoms = atoms => formatUnits(atoms, ESMS_DECIMALS)

export function makeTradeProvider({ account = wallet, quoteSwapAmount = quoteSwap, executeSwap = execSwap } = {}) {
  const issuedQuotes = new WeakSet()
  return {
    capabilities: () => ({ sponsored: false, solana: true, canTrade: Boolean(import.meta.env.VITE_ASOL_BASE_URL && account.solanaAddress && account.solanaProvider?.signTransaction) }),
    address: () => account.solanaAddress,
    traderAddress: () => account.solanaAddress,
    esmsMeta: ESMS,

    async esmsBalances() {
      if (!account.solanaAddress) throw new Error('Connect a Solana wallet to view trading balances.')
      const balances = await readEsmsBalances(account.solanaAddress)
      return balances.map((balance, i) => ({ ...ESMS[i], ...balance }))
    },

    async quote(pool, inId, inAmtHuman) {
      const owner = account.solanaAddress
      if (!owner) throw new Error('Connect a Solana wallet to review a swap.')
      const inRaw = parseUnits(inAmtHuman, ESMS_DECIMALS)
      if (inRaw <= 0n) throw new Error('Enter a positive amount.')
      const outRaw = await quoteSwapAmount(pool.constId, inId, inRaw, SLIPPAGE_BPS)
      if (!outRaw || account.solanaAddress !== owner) return null
      const minOutRaw = minOut(outRaw, SLIPPAGE_BPS)
      if (!minOutRaw) throw new Error('This amount is too small for a protected swap.')
      const quote = Object.freeze({
        owner, constId: pool.constId, inId, inRaw, minOutRaw,
        outFormatted: formatAtoms(outRaw), minOutFormatted: formatAtoms(minOutRaw), slippageBps: SLIPPAGE_BPS,
      })
      issuedQuotes.add(quote)
      return quote
    },

    async swap({ pool, inId, inAmtHuman, quote, observer }) {
      if (!issuedQuotes.has(quote) || quote.owner !== account.solanaAddress ||
          quote.constId !== pool.constId || quote.inId !== inId || quote.inRaw !== parseUnits(inAmtHuman, ESMS_DECIMALS)) {
        throw new Error('Review a new quote for this wallet, pair and amount.')
      }
      issuedQuotes.delete(quote)
      return executeSwap({ constId: quote.constId, inId: quote.inId, inAmt: quote.inRaw, minOutAmt: quote.minOutRaw, observer })
    },
  }
}
