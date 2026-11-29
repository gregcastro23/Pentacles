/** Display only the server-provided flux flag and expiry; never invent duration. */
export function zoneFluxLabel(zone, nowMs = Date.now()) {
  if (!(zone?.in_flux ?? zone?.inFlux)) return ''
  const expiry = zone.flux_expires_at ?? zone.fluxExpiresAt
  const micros = expiry?.microsSinceUnixEpoch ?? expiry?.__timestamp_micros_since_unix_epoch__ ?? expiry
  if (micros == null) return 'Flux · expiry unavailable'
  let remaining
  try { remaining = Number((BigInt(micros) - BigInt(Math.trunc(nowMs)) * 1000n + 999999n) / 1000000n) }
  catch { return 'Flux · expiry unavailable' }
  if (remaining <= 0) return 'Flux expired · awaiting server update'
  return `Flux · ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} remaining`
}
