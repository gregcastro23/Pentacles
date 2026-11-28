const PLANET_NAMES = ['Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto']
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1)
export const planetEnum = (idx) => ({ [lowerFirst(PLANET_NAMES[idx] || 'Sun')]: [] })
const ZERO_IDENTITY = { __identity__: '0x' + '0'.repeat(64) }

export function validateNatal(chart) {
  const integer = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
  if (!chart || !Number.isSafeInteger(chart.birth_unix) || typeof chart.time_known !== 'boolean' ||
      !Number.isFinite(chart.birth_lat) || Math.abs(chart.birth_lat) > 90 || !Number.isFinite(chart.birth_lon) || Math.abs(chart.birth_lon) > 180 ||
      !integer(chart.ascendant, 0, 21599) || !integer(chart.midheaven, 0, 21599)) throw new Error('A complete birth instant and birthplace are required.')
  if (chart.placements?.length !== 10 || new Set(chart.placements.map(p => p.body)).size !== 10 ||
      chart.placements.some(p => !integer(p.body, 0, 9) || !integer(p.sign, 0, 11) || !integer(p.arc_minutes, 0, 1799) || !integer(p.dignity, -5, 5) || typeof p.retrograde !== 'boolean')) {
    throw new Error('The natal chart must contain ten valid planetary placements.')
  }
}

/** Map the client's computed chart → the module's NatalChart SATS-JSON. */
export function chartToNatal(chart) {
  validateNatal(chart)
  const placements = (chart?.placements || []).map((p) => ({
    body: planetEnum(p.body),
    sign: p.sign | 0,
    arc_minutes: p.arc_minutes | 0,
    retrograde: !!p.retrograde,
    dignity: p.dignity | 0,
  }))
  return {
    identity: ZERO_IDENTITY, // server overrides with ctx.sender
    birth_unix: Number(chart?.birth_unix) || 0,
    birth_lat: Number(chart.birth_lat),
    birth_lon: Number(chart.birth_lon),
    time_known: chart?.time_known !== false,
    placements,
    ascendant: chart?.ascendant | 0,
    midheaven: chart?.midheaven | 0,
    house_cusps: { none: [] }, // server recomputes via populate_houses
    house_system: { placidus: [] }, // 2.x camelCase variant (was Placidus)
    intercepted_signs: { none: [] },
  }
}
