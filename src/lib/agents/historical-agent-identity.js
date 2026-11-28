import { HISTORICAL_AGENTS } from '../../alchm-chart/historical-agents.js';

const normalize = value => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/^sir\s+/, '').replace(/[^a-z0-9]+/g, '-');
const byName = new Map(HISTORICAL_AGENTS.map(agent => [normalize(agent.handle), agent]));
const byKey = new Map(HISTORICAL_AGENTS.map(agent => [agent.key, agent]));

/** Canonical NPC presentation only: a human with the same name stays a human. */
export function historicalSeatIdentity(seat) {
  if (seat.isHuman !== false) return null;
  const agent = byKey.get(seat.key) ?? byName.get(normalize(seat.handle));
  return agent ? { key: agent.key, name: agent.handle, portrait: `/avatars/historical/${agent.key}.webp` } : null;
}

/** Same team colors on the board, profile and melee seat ring. */
export const FACTION_HEX_COLORS = Object.freeze([
  '#ff9800', '#e0e0e0', '#00daf3', '#f6cf83', '#f44336',
  '#4caf50', '#cd7f32', '#00e5ff', '#7986cb', '#9c27b0',
]);
