/** Local appearance choices only: no historical identity or remote asset URLs. */
export const PLAYER_BODY_STYLES = Object.freeze(['robe', 'coat', 'armor']);
export const PLAYER_HAIR_STYLES = Object.freeze(['short', 'long', 'bun', 'shaved']);
export const PLAYER_FACE_STYLES = Object.freeze(['soft', 'oval', 'angular']);
export const PLAYER_FACE_ACCENTS = Object.freeze(['none', 'glasses', 'goatee', 'beard']);
export const PLAYER_HEADWEAR = Object.freeze(['none', 'gem', 'crown', 'plume', 'ribbon']);
export const PLAYER_RELICS = Object.freeze(['astrolabe', 'prism', 'phial', 'quill']);
export const DEFAULT_PLAYER_AVATAR = Object.freeze({
  bodyStyle: 'robe', hairStyle: 'short', garmentColor: '#314f73',
  trimColor: '#e5c47a', skinColor: '#bd865f', hairColor: '#35251e',
  height: 1, build: 1, faceStyle: 'oval', faceAccent: 'none', headwear: 'none',
  relic: 'astrolabe', eyeColor: '#8be4ff',
});

export function normalizePlayerAvatar(input) {
  const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const color = key => typeof value[key] === 'string' && /^#[\da-f]{6}$/i.test(value[key])
    ? value[key].toLowerCase() : DEFAULT_PLAYER_AVATAR[key];
  const choice = (key, options) => options.includes(value[key]) ? value[key] : DEFAULT_PLAYER_AVATAR[key];
  const proportion = (key, min, max) => {
    const raw = value[key];
    const number = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    return Number.isFinite(number) ? Math.round(Math.max(min, Math.min(max, number)) * 100) / 100 : DEFAULT_PLAYER_AVATAR[key];
  };
  return {
    bodyStyle: PLAYER_BODY_STYLES.includes(value.bodyStyle) ? value.bodyStyle : DEFAULT_PLAYER_AVATAR.bodyStyle,
    hairStyle: PLAYER_HAIR_STYLES.includes(value.hairStyle) ? value.hairStyle : DEFAULT_PLAYER_AVATAR.hairStyle,
    garmentColor: color('garmentColor'), trimColor: color('trimColor'),
    skinColor: color('skinColor'), hairColor: color('hairColor'),
    height: proportion('height', .88, 1.12), build: proportion('build', .82, 1.18),
    faceStyle: choice('faceStyle', PLAYER_FACE_STYLES), faceAccent: choice('faceAccent', PLAYER_FACE_ACCENTS),
    headwear: choice('headwear', PLAYER_HEADWEAR), relic: choice('relic', PLAYER_RELICS), eyeColor: color('eyeColor'),
  };
}
