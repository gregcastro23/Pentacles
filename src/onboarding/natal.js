import { geocentricEclipticLon, julianDay } from '../../feeder/ephemeris.ts'
import { dignityScore, SIGN_RULERS } from '../alchm-chart/dignity.js'

const norm = (n) => ((n % 360) + 360) % 360
const arcmin = (n) => Math.round(norm(n) * 60) % 21600
const rad = Math.PI / 180

/** Resolve a wall clock explicitly; never use the computer's local timezone. */
export function birthInstant({ date, time, timezone, unknownTime = false, utcOffset = '' }, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new Error('Enter a birth date.')
  const [year, month, day] = date.split('-').map(Number)
  const midnight = Date.UTC(year, month - 1, day)
  if (year < 1800 || new Date(midnight).toISOString().slice(0, 10) !== date) throw new Error('Use a valid birth date from 1800 onward.')
  const clock = unknownTime ? '12:00' : time
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock || '')) throw new Error('Enter a birth time or select “Time unknown”.')
  if (!timezone?.trim()) throw new Error('Enter the birth timezone, such as America/New_York.')
  let format
  try {
    format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone.trim(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  } catch { throw new Error('Use a recognized timezone, such as America/New_York or Europe/London.') }
  const wall = midnight + Number(clock.slice(0, 2)) * 3600000 + Number(clock.slice(3)) * 60000
  const localMillis = (ms) => {
    const p = Object.fromEntries(format.formatToParts(new Date(ms)).map(({ type, value }) => [type, Number(value)]))
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  }
  // Both sides of any nearby DST transition; offsets may contain fractional hours.
  const offsets = new Set()
  for (let hours = -36; hours <= 36; hours += 6) {
    const ms = wall + hours * 3600000
    offsets.add(localMillis(ms) - ms)
  }
  let candidates = [...offsets].map((offset) => wall - offset).filter((ms) => localMillis(ms) === wall)
  if (!candidates.length) throw new Error('That local time did not exist in this timezone because the clock moved forward. Check the time.')
  if (utcOffset.trim()) {
    if (!/^[+-](0\d|1[0-4]):[0-5]\d$/.test(utcOffset.trim())) throw new Error('Use a UTC offset like -04:00 or +05:30.')
    const sign = utcOffset.trim()[0] === '-' ? -1 : 1
    const offset = sign * (Number(utcOffset.trim().slice(1, 3)) * 60 + Number(utcOffset.trim().slice(4))) * 60000
    candidates = candidates.filter((ms) => wall - ms === offset)
    if (!candidates.length) throw new Error('The UTC offset does not match this date and timezone.')
  }
  if (candidates.length > 1) throw new Error('That local time occurred twice. Enter its UTC offset (for example -04:00 or -05:00) to choose the correct occurrence.')
  if (candidates[0] > now) throw new Error('Birth date and time must be in the past.')
  return { birth_unix: Math.floor(candidates[0] / 1000), time_known: !unknownTime, birth_timezone: format.resolvedOptions().timeZone }
}

export function prepareNatal(input, now) {
  const handle = String(input.handle || '').trim()
  if (new TextEncoder().encode(handle).length < 2 || new TextEncoder().encode(handle).length > 32 || !/^[\p{L}\p{N}_ -]+$/u.test(handle)) throw new Error('Use a name of 2–32 bytes with letters, numbers, spaces, hyphens or underscores.')
  const coordinates = [input.lat, input.lon].map((v) => String(v ?? '').trim())
  if (coordinates.some((v) => !v)) throw new Error('Enter both birthplace coordinates.')
  const [lat, lon] = coordinates.map(Number)
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) throw new Error('Birth latitude must be −90 to 90 and longitude −180 to 180.')
  const instant = birthInstant(input, now)
  const jd = julianDay(new Date(instant.birth_unix * 1000))
  const t = (jd - 2451545) / 36525
  const lst = norm(280.46061837 + 360.98564736629 * (jd - 2451545) + .000387933 * t * t - t * t * t / 38710000 + lon) * rad
  const eps = 23.439291 * rad
  const chart = {
    ...instant, birth_lat: lat, birth_lon: lon,
    ascendant: instant.time_known ? arcmin(Math.atan2(Math.cos(lst), -(Math.sin(eps) * Math.tan(lat * rad) + Math.cos(eps) * Math.sin(lst))) / rad) : 0,
    midheaven: instant.time_known ? arcmin(Math.atan2(Math.sin(lst), Math.cos(lst) * Math.cos(eps)) / rad) : 0,
    placements: Array.from({ length: 10 }, (_, body) => {
      const longitude = geocentricEclipticLon(body, jd)
      const sign = Math.floor(longitude / 30)
      const delta = norm(geocentricEclipticLon(body, jd + .5) - geocentricEclipticLon(body, jd - .5) + 180) - 180
      return { body, sign, arc_minutes: Math.min(1799, Math.round((longitude % 30) * 60)), retrograde: body > 1 && delta < 0, dignity: dignityScore(body, sign) }
    }),
  }
  return { handle, chart, picks: factionPicks(chart) }
}

/** Mirrors server chart::faction_scores, including f32 arithmetic and stable ties. */
export function factionPicks(chart) {
  const scores = Array(10).fill(0), boosts = Array(10).fill(0), f = Math.fround
  const add = (body, n) => { scores[body] = f(scores[body] + n) }
  if (chart.time_known) add(SIGN_RULERS[Math.floor(chart.ascendant / 1800)], 3)
  for (const p of chart.placements) {
    add(p.body, f(1 + f(p.dignity * f(.4))))
    const distance = (angle) => { const d = Math.abs(p.sign * 1800 + p.arc_minutes - angle); return Math.min(d, 21600 - d) }
    if (chart.time_known && (distance(chart.ascendant) < 600 || distance(chart.midheaven) < 600)) add(p.body, 1.5)
    if (p.body < 2) add(SIGN_RULERS[p.sign], 2)
    if (SIGN_RULERS[p.sign] !== p.body) boosts[p.body] += .5
  }
  chart.placements.forEach((a, i) => chart.placements.slice(i + 1).forEach((b) => {
    if (SIGN_RULERS[a.sign] === b.body && SIGN_RULERS[b.sign] === a.body) { boosts[a.body] += 1.5; boosts[b.body] += 1.5 }
  }))
  boosts.forEach((n, i) => add(i, n))
  return scores.map((score, id) => ({ id, score })).sort((a, b) => b.score - a.score || a.id - b.id).slice(0, 3)
}
