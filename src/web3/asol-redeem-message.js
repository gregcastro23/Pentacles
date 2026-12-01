import { Buffer } from 'buffer'
import { PublicKey } from '@solana/web3.js'
import { ASOL_PROGRAM_ID, ASOL_REDEEM_DOMAIN } from './chains.js'
import { assertU64 } from './esms-units.js'

// ── ASOL redeem authorization ───────────────────────────────────────────────

/**
 * Build the exact message `asol_program.redeem_for_esms` verifies via Ed25519
 * precompile introspection.
 *
 * The holder signs this detached; a relayer submits it and pays the fee, so a
 * player spends ESMS without ever holding SOL. Field order and widths are
 * consensus-critical — the program re-serializes the same layout and compares
 * bytes, so any drift here fails verification rather than misbehaving quietly.
 *
 * Layout: domain tag ‖ program id ‖ cluster domain ‖ holder ‖ order id ‖
 *         4 × u64 amounts (LE) ‖ deadline (u64 LE)
 */
export function buildRedeemAuthorizationMessage({
  programId = ASOL_PROGRAM_ID,
  clusterDomain,
  holder,
  orderId,
  amounts,
  deadline,
}) {
  if (!(clusterDomain instanceof Uint8Array) || clusterDomain.length !== 32) {
    throw new Error('clusterDomain must be 32 bytes')
  }
  if (!Array.isArray(amounts) || amounts.length !== 4) {
    throw new Error('amounts must hold one value per ESMS element')
  }
  const orderBytes = typeof orderId === 'string' ? Buffer.from(orderId.replace(/^0x/, ''), 'hex') : Buffer.from(orderId)
  if (orderBytes.length !== 32) throw new Error('orderId must be 32 bytes')

  const domain = Buffer.from(ASOL_REDEEM_DOMAIN, 'utf8')
  const parts = [
    domain,
    new PublicKey(programId).toBuffer(),
    Buffer.from(clusterDomain),
    new PublicKey(holder).toBuffer(),
    orderBytes,
  ]
  const amountBytes = Buffer.alloc(8 * 4)
  amounts.forEach((amount, index) => {
    amountBytes.writeBigUInt64LE(assertU64(amount, `amounts[${index}]`), index * 8)
  })
  parts.push(amountBytes)

  const deadlineBytes = Buffer.alloc(8)
  deadlineBytes.writeBigUInt64LE(assertU64(deadline, 'deadline'), 0)
  parts.push(deadlineBytes)

  return Buffer.concat(parts)
}
