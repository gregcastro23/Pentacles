// ============================================================
// Pentacles — live player registration (create_player)
// ============================================================
// Online, onboarding also registers a server-side player so cast_word (and the
// rest of the live game) works. The server overrides identity with ctx.sender
// and recomputes house cusps, so we send a ZERO identity + None house Options.
// Encoding for SpacetimeDB 2.x: Identity is {__identity__:"0x…"}, Option None is
// {none:[]}, and unit-enum args use the camelCase (lower-first) variant name
// (sun, placidus, …) — 2.x rejects PascalCase variant names.

import spacetime from './spacetime.js'

import { chartToNatal, planetEnum } from './natal-payload.js'
export { chartToNatal } from './natal-payload.js'

/**
 * Register the seeker on the live module: set_location (needed for the trace
 * region-commit) then create_player. Resolves {ok} or throws on a real failure.
 */
export async function registerLive(handle, chart, factionIdx, observer) {
  const natal = chartToNatal(chart)
  if (!Number.isInteger(factionIdx) || factionIdx < 0 || factionIdx > 9) throw new Error('Choose a valid faction.')
  if (!spacetime.isLive) return { ok: false, reason: 'offline' }
  if (observer && Number.isFinite(observer.lat) && Number.isFinite(observer.lon)) {
    // Best-effort: registration shouldn't fail if location can't be set, but a silent
    // failure here surfaces later as a cryptic trace/region-commit error — so log it.
    await spacetime.callReducer('set_location', [observer.lat, observer.lon])
      .catch((e) => console.warn('[Pentacles] set_location failed — trace/seed may need a manual location set:', e?.message || e))
  }
  await spacetime.callReducer('create_player', [handle, natal, planetEnum(factionIdx)])
  return { ok: true }
}

export default { chartToNatal, registerLive }
