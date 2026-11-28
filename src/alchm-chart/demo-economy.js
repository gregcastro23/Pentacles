// Browser-local training allocations, mirroring server/src/faucet.rs (ADR-015).
// A neutral sky keeps the first grant at the 24 ESMS baseline. This is not a
// live faucet claim, an on-chain token balance, or a forecast of today's yield.
export const DEMO_ESMS_AXES = Object.freeze(['spirit', 'essence', 'matter', 'substance']);
export const DEMO_FAUCET_TOTAL = 24;
export const DEMO_AXIS_FLOOR = .5;
export const DEMO_FIXED_SCALE = 10000;
export const DEMO_ENTRY_STAKE = .25;
const PLANETS = ['sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto'];
const DAMPING = [1, 1, .75, 1];
const named = values => Object.fromEntries(DEMO_ESMS_AXES.map((axis, index) => [axis, values[index]]));

function planetIndex(body) {
  if (Number.isInteger(body) && body >= 0 && body < 10) return body;
  // Generated SpacetimeDB enums and SATS-JSON use named variants; setup charts
  // use numeric body indices. Both describe the same actual placements.
  const variant = typeof body === 'string' ? body : body?.tag ?? Object.keys(body ?? {})[0];
  return typeof variant === 'string' ? PLANETS.indexOf(variant.toLowerCase()) : -1;
}

/** Server natal weights, keyed by resource; unknown birth angles add no weight. */
export function chartElementalRatios(chart) {
  const placements = chart?.placements;
  const timed = chart?.time_known ?? chart?.timeKnown;
  if (!Array.isArray(placements) || placements.length !== 10 || typeof timed !== 'boolean'
    || placements.some(p => !p || planetIndex(p.body) < 0 || !Number.isInteger(p.sign) || p.sign < 0 || p.sign > 11)
    || new Set(placements.map(p => planetIndex(p.body))).size !== 10
    || (timed && (!Number.isInteger(chart.ascendant) || chart.ascendant < 0 || chart.ascendant > 21599))) {
    throw new Error('A complete chart with ten planetary placements is required for demo ESMS.');
  }
  // Fire→Spirit, Earth→Matter, Air→Substance, Water→Essence.
  const signAxis = sign => [0, 2, 3, 1][sign % 4];
  const scores = [0, 0, 0, 0];
  for (const placement of placements) scores[signAxis(placement.sign)] += planetIndex(placement.body) < 2 ? 3 : 1;
  if (timed) scores[signAxis(Math.floor(chart.ascendant / 1800))] += 3;
  const sum = scores.reduce((total, score) => total + score, 0);
  return named(scores.map(score => score / sum));
}

/** Floored neutral-sky allocation with the server's dominant-axis residual. */
export function allocateDemoYield(total, ratios) {
  const shares = DEMO_ESMS_AXES.map(axis => ratios?.[axis]);
  if (!Number.isFinite(total) || total < 0 || !Number.isSafeInteger(Math.round(total * DEMO_FIXED_SCALE))
    || shares.some(share => !Number.isFinite(share) || share < 0 || share > 1)
    || Math.abs(shares.reduce((sum, share) => sum + share, 0) - 1) > 1e-10) {
    throw new Error('A finite yield and four normalized elemental ratios are required.');
  }
  const totalFixed = Math.max(20000, Math.round(total * DEMO_FIXED_SCALE));
  const effectiveTotal = totalFixed / DEMO_FIXED_SCALE;
  const discretionary = effectiveTotal - 4 * DEMO_AXIS_FLOOR;
  const weights = shares.map((share, index) => share * .25 * DAMPING[index]);
  const weightTotal = weights.reduce((sum, value) => sum + value, 0);
  const fixed = weights.map(weight => Math.floor((DEMO_AXIS_FLOOR + discretionary * weight / weightTotal) * DEMO_FIXED_SCALE));
  let dominant = 0;
  for (let index = 1; index < weights.length; index++) if (weights[index] > weights[dominant]) dominant = index;
  fixed[dominant] += totalFixed - fixed.reduce((sum, value) => sum + value, 0);
  return { allocated: named(fixed.map(value => value / DEMO_FIXED_SCALE)), fixed: named(fixed), total: effectiveTotal, totalFixed };
}

/** One collectable training grant; collection/deduplication belongs to DemoSession. */
export function demoGrantForChart(chart) {
  const ratios = chartElementalRatios(chart);
  return { status: 'demo', basis: 'user-chart', policy: 'training-baseline', ratios,
    ...allocateDemoYield(DEMO_FAUCET_TOTAL, ratios) };
}

/**
 * Local teaching recipe: 1.0000 of EACH axis makes 1 Demo Pentacle.
 * Live conversion.rs records per-axis atom escrows and does not define this
 * combined melee-entry recipe. No live balance, wallet, or natal gate is used.
 */
export function quoteDemoEntry(stakeUnits = DEMO_ENTRY_STAKE) {
  const scaled = stakeUnits * DEMO_FIXED_SCALE;
  const fixed = Math.round(scaled);
  if (typeof stakeUnits !== 'number' || !Number.isFinite(stakeUnits) || stakeUnits <= 0
    || !Number.isSafeInteger(fixed) || fixed < 1 || fixed / DEMO_FIXED_SCALE !== stakeUnits
    || !Number.isSafeInteger(fixed * 4)) {
    throw new Error('Choose a positive Demo Pentacle stake with at most four decimal places.');
  }
  const pentacles = fixed / DEMO_FIXED_SCALE;
  return {
    status: 'demo', recipe: 'training-four-axis-v1', stakeUnits: pentacles, pentacles,
    pentaclesFixed: fixed,
    cost: named(DEMO_ESMS_AXES.map(() => pentacles)), costFixed: named(DEMO_ESMS_AXES.map(() => fixed)),
    totalCost: fixed * 4 / DEMO_FIXED_SCALE, totalCostFixed: fixed * 4,
  };
}
