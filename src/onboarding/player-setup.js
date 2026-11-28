import { geocentricEclipticLon, julianDay } from '../../feeder/ephemeris.ts';
import { dignityScore } from '../alchm-chart/dignity.js';
import { agentDeck } from '../alchm-chart/deck.js';
import { factionPicks, prepareNatal } from './natal.js';
import { validateNatal } from '../net/natal-payload.js';
import { normalizePlayerAvatar } from './player-avatar-model.js';

export const PLAYER_SETUP_STORAGE_KEY = 'pentacles.practice-player.v1';
const norm = value => ((value % 360) + 360) % 360;
const clone = value => JSON.parse(JSON.stringify(value));
const coordinate = (value, limit) => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
const timestamp = value => Number.isSafeInteger(value) && value >= 0 && Number.isFinite(new Date(value).getTime());
const factionId = value => Number.isInteger(value) && value >= 0 && value <= 9;
const storageDefault = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Re-check the existing preference on every read/write, including after a toggle. */
export function consentAwarePlayerStorage(storage, allowed) {
  return {
    isAvailable() { return !!allowed(); },
    getItem(key) { return allowed() ? storage?.getItem(key) ?? null : null; },
    setItem(key,value) { if (allowed()) storage?.setItem(key,value); },
  };
}

function handleName(value) {
  const handle = String(value ?? '').trim() || 'Seeker';
  const length = new TextEncoder().encode(handle).length;
  if (length < 2 || length > 32 || !/^[\p{L}\p{N}_ -]+$/u.test(handle)) {
    throw new Error('Use a name of 2–32 bytes with letters, numbers, spaces, hyphens or underscores.');
  }
  return handle;
}

/** Capture a planetary chart once, without treating the moment as a person's birth. */
export function prepareMomentChart({ now = Date.now(), lat = 0, lon = 0 } = {}) {
  if (!timestamp(now)) throw new Error('The current chart needs a valid captured time.');
  if (!coordinate(lat, 90) || !coordinate(lon, 180)) throw new Error('Use valid sky-view coordinates.');
  const birth_unix = Math.floor(now / 1000), jd = julianDay(new Date(birth_unix * 1000));
  return {
    birth_unix, birth_timezone: 'UTC', birth_lat: lat, birth_lon: lon,
    // Planetary placements provide the quick-start deck. No birth-time or
    // ascendant/MC bonus is claimed for a chart of the current moment.
    time_known: false, ascendant: 0, midheaven: 0,
    placements: Array.from({ length: 10 }, (_, body) => {
      const longitude = geocentricEclipticLon(body, jd), sign = Math.floor(longitude / 30);
      const delta = norm(geocentricEclipticLon(body, jd + .5) - geocentricEclipticLon(body, jd - .5) + 180) - 180;
      return { body, sign, arc_minutes: Math.min(1799, Math.round((longitude % 30) * 60)),
        retrograde: body > 1 && delta < 0, dignity: dignityScore(body, sign) };
    }),
  };
}

const birthInputs = input => Object.fromEntries(['date', 'time', 'timezone', 'lat', 'lon', 'unknownTime', 'utcOffset']
  .filter(key => input?.[key] !== undefined).map(key => [key, key === 'unknownTime' ? input[key] === true : String(input[key])]));
const chartSnapshot = chart => ({
  birth_unix: chart.birth_unix, birth_lat: chart.birth_lat, birth_lon: chart.birth_lon,
  birth_timezone: typeof chart.birth_timezone === 'string' ? chart.birth_timezone : 'UTC',
  time_known: chart.time_known, ascendant: chart.ascendant, midheaven: chart.midheaven,
  placements: chart.placements.map(({ body, sign, arc_minutes, retrograde, dignity }) => ({ body, sign, arc_minutes, retrograde, dignity })),
});

/** A local practice player, intentionally separate from the server's player row. */
export function createPlayerSetup({ now = Date.now(), handle = 'Seeker', chartSource = 'moment', birth,
  observer = { lat: 0, lon: 0 }, faction, avatar } = {}) {
  if (!timestamp(now)) throw new Error('The player setup needs a valid captured time.');
  if (!['moment', 'birth'].includes(chartSource)) throw new Error('Choose the current moment or your birth chart.');
  const name = handleName(handle);
  const chart = chartSource === 'birth' ? prepareNatal({ ...birth, handle: name }, now).chart
    : prepareMomentChart({ now, lat: observer?.lat ?? 0, lon: observer?.lon ?? 0 });
  const picks = factionPicks(chart);
  if (faction !== undefined && !factionId(faction)) throw new Error('Choose a faction from Sun through Pluto.');
  return {
    version: 1, kind: 'practice-player', handle: name, chartSource, capturedAtMs: now,
    chart, picks, faction: faction ?? picks[0].id, avatar: normalizePlayerAvatar(avatar),
    birthInput: chartSource === 'birth' ? birthInputs(birth) : null,
  };
}

function normalizeStoredSetup(value) {
  if (!value || value.version !== 1 || value.kind !== 'practice-player'
    || !['moment', 'birth'].includes(value.chartSource) || !timestamp(value.capturedAtMs) || !factionId(value.faction)) {
    throw new Error('This practice player setup is unavailable.');
  }
  validateNatal(value.chart);
  if (value.chartSource === 'moment' && (value.chart.time_known !== false || value.chart.ascendant !== 0
    || value.chart.midheaven !== 0 || value.chart.birth_unix !== Math.floor(value.capturedAtMs / 1000))) {
    throw new Error('The captured moment chart is inconsistent.');
  }
  const chart = chartSnapshot(value.chart);
  return { version: 1, kind: 'practice-player', handle: handleName(value.handle), chartSource: value.chartSource,
    capturedAtMs: value.capturedAtMs, chart, picks: factionPicks(chart), faction: value.faction,
    avatar: normalizePlayerAvatar(value.avatar),
    birthInput: value.chartSource === 'birth' && value.birthInput ? birthInputs(value.birthInput) : null,
  };
}

/** Name, faction, and appearance edits preserve the exact captured chart. */
export function updatePlayerSetup(setup, changes = {}) {
  const current = normalizeStoredSetup(setup);
  if (changes.chartSource !== undefined && changes.chartSource !== current.chartSource
    || changes.birth !== undefined || changes.now !== undefined || changes.observer !== undefined) {
    return createPlayerSetup({ ...current, ...changes, birth: changes.birth ?? current.birthInput,
      now: changes.now ?? (changes.chartSource !== undefined && changes.chartSource !== current.chartSource ? Date.now() : current.capturedAtMs),
      avatar: changes.avatar === undefined ? current.avatar : { ...current.avatar, ...changes.avatar },
      observer: changes.observer ?? { lat: current.chart.birth_lat, lon: current.chart.birth_lon } });
  }
  if (changes.faction !== undefined && !factionId(changes.faction)) throw new Error('Choose a faction from Sun through Pluto.');
  return { ...current, handle: changes.handle === undefined ? current.handle : handleName(changes.handle),
    faction: changes.faction ?? current.faction,
    avatar: changes.avatar === undefined ? current.avatar : normalizePlayerAvatar({ ...current.avatar, ...changes.avatar }) };
}

/** Invalid or unavailable browser storage never blocks playing a practice round. */
export function loadPlayerSetup(storage = storageDefault()) {
  try {
    const raw = storage?.getItem(PLAYER_SETUP_STORAGE_KEY);
    if (typeof raw !== 'string' || raw.length > 16384) return null;
    return normalizeStoredSetup(JSON.parse(raw));
  } catch { return null; }
}

export function savePlayerSetup(setup, storage = storageDefault()) {
  const normalized = normalizeStoredSetup(setup);
  try { storage?.setItem(PLAYER_SETUP_STORAGE_KEY, JSON.stringify(normalized)); } catch { /* The caller keeps its working in-memory setup. */ }
  return clone(normalized);
}

/** A generated training pool for the captured chart; these are not owned live cards. */
export function practiceCardsForSetup(setup) {
  const { chart } = normalizeStoredSetup(setup);
  const placements = chart.placements.map(placement => ({ ...placement, arcMin: placement.arc_minutes }));
  return agentDeck(placements, chart.ascendant, chart.midheaven)
    .map((card, index) => ({ ...card, card_id: 50000 + index, inverted: !!card.retro }));
}
