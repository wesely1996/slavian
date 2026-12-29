import { describe, expect, it } from 'vitest';
import { loadGameData, type TerrainId } from '../src/data/index.js';
import { hex } from '../src/sim/hex.js';
import { hordeLure, merchantsRefused, notorietyBonuses } from '../src/sim/notoriety.js';
import { routeFrom } from '../src/sim/waves.js';
import { createRng } from '../src/sim/rng.js';

const data = loadGameData();
const n = data.armies.pvp.notoriety;

describe('notoriety', () => {
  it('lowers the Market rate a point at a time, up to its cap', () => {
    expect(notorietyBonuses(data, 0)).toEqual({});
    expect(notorietyBonuses(data, 2).marketRate).toBeCloseTo(-2 * n.marketPerPoint);
    expect(notorietyBonuses(data, 1000).marketRate).toBeCloseTo(-n.marketMax);
  });

  it('has merchants refused from a threshold', () => {
    expect(merchantsRefused(data, n.merchantsRefusedAt - 1)).toBe(false);
    expect(merchantsRefused(data, n.merchantsRefusedAt)).toBe(true);
  });

  it('draws hordes to a notorious player\'s village over a nearer one', () => {
    // A strip of plains: village 1 two hexes off one way, village 2 four the
    // other (so the road to either never comes beside the other: villages
    // have a zone of control, horde.json passBy).
    const terrain = new Map<string, TerrainId>();
    for (let q = -5; q <= 4; q++) for (let r = -1; r <= 1; r++) terrain.set(`${q},${r}`, 'plains');
    const input = {
      terrain: Object.assign(terrain, {}) as never,
      from: hex(0, 0),
      targets: [{ id: 1, cell: hex(2, 0) }, { id: 2, cell: hex(-4, 0) }],
      front: 'north' as const,
      composition: { grey_wolf: 5 },
      rng: createRng(1),
      startMs: 0,
      worldSpeed: 1,
    };
    expect(routeFrom(data, input)?.targetVillageId).toBe(1);
    const lure = new Map([[2, hordeLure(data, 10)]]);
    expect(routeFrom(data, { ...input, rng: createRng(1), lure })?.targetVillageId).toBe(2);
  });
});
