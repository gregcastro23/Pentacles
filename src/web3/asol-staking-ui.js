import wallet from './wallet.js'
import { solanaConnection as connection, SOLANA_CAIP2 as caip2, USDC_MINT } from './solana.js'
import { assertAsolCluster, readAsolVault, readAsolPositions, readAsolPosition, readAsolAccount, asolStarPool, buildAsolStake, buildAsolUnstake, buildAsolClosePosition } from './asol-custody.js'
import { sendAsolTransaction } from './asol-transactions.js'
import { formatUnits, parseUnits, assertU64 } from './esms-units.js'

let generation = 0, subscribed = false, pending = false
const element = (tag, text) => { const node = document.createElement(tag); node.textContent = text; return node }
export async function refreshAsolStakes() {
  const host = document.getElementById('asol-custody-panel')
  if (!host) return
  if (!subscribed) { subscribed = true; wallet.onChange(() => { void refreshAsolStakes() }); return }
  const current = ++generation, owner = wallet.solanaAddress
  host.replaceChildren(element('h3', 'ASOL StarVault'), element('p', `${caip2} · USDC custody on Solana`))
  const status = element('p', owner ? 'Loading on-chain positions…' : 'Connect a Solana wallet to view or stake USDC.')
  status.setAttribute('role', 'status'); host.append(status)
  const refresh = element('button', 'Refresh ASOL positions'); refresh.type = 'button'; refresh.onclick = refreshAsolStakes; host.append(refresh)
  if (!owner) return
  try {
    await assertAsolCluster(connection, caip2)
    const [vault, positions] = await Promise.all([readAsolVault(connection, USDC_MINT), readAsolPositions(connection, owner)])
    if (generation !== current || owner !== wallet.solanaAddress) return
    status.textContent = positions.length ? `${positions.length} on-chain position(s).` : 'No ASOL star positions.'
    host.append(element('p', `Vault cap: ${formatUnits(vault.max_yield_rate_per_usdc_day.toString(), 4)} ESMS per USDC per day. This is a ceiling, not a promised yield.`))
    const form = element('form', '')
    const starLabel = element('label', 'Star HIP ID '), star = document.createElement('input')
    star.type = 'number'; star.min = '1'; star.max = '4294967295'; star.required = true; starLabel.append(star)
    const amountLabel = element('label', 'USDC amount '), amount = document.createElement('input')
    amount.type = 'text'; amount.inputMode = 'decimal'; amount.required = true; amountLabel.append(amount)
    const deposit = element('button', 'Stake USDC'); deposit.type = 'submit'; deposit.disabled = pending
    form.append(starLabel, amountLabel, deposit)
    form.onsubmit = async event => {
      event.preventDefault()
      await act(async () => {
        const starId = Number(star.value), atoms = assertU64(parseUnits(amount.value, 6))
        const pool = await readAsolAccount(connection, asolStarPool(starId), 'StarPool')
        if (!pool.activated || pool.star_id !== starId) throw new Error('Star has not been activated by ASOL')
        const latestVault = await readAsolVault(connection, USDC_MINT)
        return buildAsolStake({ starId, staker: owner, amount: atoms, vault: latestVault })
      }, owner, status)
    }
    host.append(form)
    for (const row of positions) {
      const article = element('article', '')
      article.append(element('h4', `Star HIP ${row.star_id}`), element('p', `${formatUnits(row.principal.toString(), 6)} USDC principal · ${formatUnits(row.accrued_cap.toString(), 4)} ESMS checkpointed claim cap`))
      article.append(element('p', 'Yield claims require an ASOL attestation. A claim cap is not a settled token balance.'))
      const withdraw = element('button', 'Withdraw all USDC'); withdraw.type = 'button'; withdraw.disabled = pending || row.principal.isZero()
      withdraw.onclick = () => act(async () => {
        const [latest, latestVault] = await Promise.all([readAsolPosition(connection, row.star_id, owner), readAsolVault(connection, USDC_MINT)])
        if (!latest) throw new Error('Position no longer exists')
        return buildAsolUnstake({ starId: row.star_id, staker: owner, amount: latest.principal.toString(), vault: latestVault })
      }, owner, status)
      const close = element('button', 'Close empty position'); close.type = 'button'; close.disabled = pending || !row.principal.isZero() || !row.shares.isZero() || !row.accrued_cap.isZero()
      close.onclick = () => act(async () => buildAsolClosePosition({ starId: row.star_id, staker: owner }), owner, status)
      article.append(withdraw, close); host.append(article)
    }
  } catch (error) {
    if (generation === current) status.textContent = `ASOL positions unavailable: ${error.message}`
  }
}
async function act(build, owner, status) {
  if (pending) return
  pending = true
  try {
    status.textContent = 'Preparing transaction for your wallet…'
    const instruction = await build()
    const { signature } = await sendAsolTransaction({ connection, caip2, wallet, owner, instructions: [instruction] })
    window.toast?.(`ASOL transaction confirmed: ${signature}`, { type: 'success' })
    pending = false
    await refreshAsolStakes()
  } catch (error) { status.textContent = error.message }
  finally { pending = false }
}
