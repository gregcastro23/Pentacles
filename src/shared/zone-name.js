const ROMAN = ['I', 'II', 'III', 'IV', 'V']
/** Public labels are one-based within each ring; stored IDs remain 0–10. */
export function zoneName(id) {
  if (id == null || id === '') return 'Unknown zone'
  const n = Number(id)
  if (!Number.isInteger(n) || n < 0 || n > 10) return 'Unknown zone'
  if (n < 5) return `House ${ROMAN[n]}`
  if (n < 10) return `Spire ${ROMAN[n - 5]}`
  return 'The Crown'
}
