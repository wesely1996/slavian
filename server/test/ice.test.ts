import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { hex, hexKey } from '../src/sim/hex.js';
import { drownChance, drowns, hordeIceRisk, hordeParties, iceSteps, iceUntil, partiesLost } from '../src/sim/ice.js';
import { frozenLand, landOf, lanesOf } from '../src/sim/land.js';
import { roadRoute } from '../src/sim/logistics.js';
import type { TerrainId } from '../src/data/index.js';

const data = loadGameData();
const T0 = new Date('2026-03-01T00:00:00Z');
const HOUR = 3_600_000;

// A strip of plains three hexes wide with a lake across the middle row's
// way: (0,0) to (4,0), the lake on (2,-1), (2,0), (2,1); round it by (1..3, 2).
function strip(): Map<string, TerrainId> {
  const t = new Map<string, TerrainId>();
  for (let q = -1; q <= 5; q++) for (let r = -3; r <= 3; r++) t.set(hexKey(hex(q, r)), 'plains');
  for (const r of [-3, -2, -1, 0, 1]) t.set(hexKey(hex(2, r)), 'lake');
  return t;
}

describe('frozen lakes', () => {
  it('freeze in winter, until it ends', () => {
    const world = { startedAt: T0, speed: 1 };
    expect(iceUntil(data, world, new Date(T0.getTime() + HOUR))).toBeNull();
    const winter = new Date(T0.getTime() + 3 * 24 * HOUR + HOUR);
    expect(iceUntil(data, world, winter)).toEqual(new Date(T0.getTime() + 4 * 24 * HOUR));
  });

  it('a body drowns 1% for each unit in it, at most surely', () => {
    expect(drownChance(data, 30)).toBeCloseTo(0.3);
    expect(drownChance(data, 500)).toBe(1);
    expect(drowns(data, 500, 1, 7)).toBe(true);
    expect(drowns(data, 0, 5, 7)).toBe(false);
  });

  it('hordes cross in parties of ten, weighing the risk', () => {
    expect(hordeParties(data, 40)).toEqual({ size: 10, count: 4 });
    expect(hordeParties(data, 7)).toEqual({ size: 7, count: 1 });
    expect(hordeIceRisk(data, 40)).toBeCloseTo(data.seasons.ice.hordes.riskCost * 0.1);
    expect(partiesLost(data, 1000, 0, 1)).toBe(0);
  });

  it('an army told to cross the ice walks over it; otherwise round, and boats keep off', () => {
    const land = frozenLand(landOf(strip(), []), new Date(T0.getTime() + 10 * HOUR));
    const over = roadRoute(data, land, hex(0, 0), hex(4, 0), 1, 1, 0, T0.getTime());
    expect(iceSteps(land, over).length).toBeGreaterThan(0);
    const round = roadRoute(data, land, hex(0, 0), hex(4, 0), 1, 1);
    expect(iceSteps(land, round)).toEqual([]);
    expect(round.length).toBeGreaterThan(over.length);
    // Too late before the thaw: round.
    const late = frozenLand(landOf(strip(), []), new Date(T0.getTime() + HOUR));
    expect(iceSteps(late, roadRoute(data, late, hex(0, 0), hex(4, 0), 1, 1, 0, T0.getTime()))).toEqual([]);
    // Open water: no walking on it.
    const open = landOf(strip(), []);
    expect(iceSteps(open, roadRoute(data, open, hex(0, 0), hex(4, 0), 1, 1, 0, T0.getTime()))).toEqual([]);
    // A boat's lanes across a lake are gone while it is frozen.
    const boats = Object.assign(landOf(strip(), [], [], ['2,0|3,0']), { iceLanes: new Set<string>() });
    expect(lanesOf(boats)?.has('2,0|3,0')).toBe(true);
    expect(lanesOf(frozenLand(boats, T0))?.has('2,0|3,0')).toBe(false);
  });
});
