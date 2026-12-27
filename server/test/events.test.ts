import { describe, expect, it } from 'vitest';
import { loadGameData, type TerrainId } from '../src/data/index.js';
import { mountainCitySpot, planMapEvent, tradeOf, TRADING_PLACES } from '../src/sim/events.js';
import { hex, hexKey, type Hex } from '../src/sim/hex.js';
import { riverWater } from '../src/sim/land.js';
import { FRONTS } from '../src/sim/mapgen.js';

const data = loadGameData();

// A river zigzagging west to east along row `r`: every edge shares a bank
// hex with the next, so it is one river.
function river(r: number): { a: Hex; b: Hex }[] {
  const edges: { a: Hex; b: Hex }[] = [];
  for (let q = -8; q <= 8; q++) edges.push({ a: hex(q, r - 1), b: hex(q, r) }, { a: hex(q, r), b: hex(q + 1, r - 1) });
  return edges;
}

describe('map events', () => {
  it('raise one shipyard to a river: never on the banks of one that has a shipyard', () => {
    const terrain = new Map<string, TerrainId>();
    for (let q = -12; q <= 12; q++) for (let r = -12; r <= 12; r++) terrain.set(`${q},${r}`, 'plains');
    const north = river(-3);
    const south = river(5);
    const rivers = [...north, ...south];
    const shipyards = [{ cell: hex(0, -3), edge: north[16]! }];
    const banned = riverWater(rivers, north[16]!, terrain);
    let raised = 0;
    for (let day = 1; day <= 120; day++) {
      const plan = planMapEvent(data, {
        terrain,
        radius: 12,
        villages: [hex(0, 1)],
        taken: new Set([hexKey(hex(0, 1))]),
        sites: [],
        rivers,
        shipyards,
        activeFronts: [FRONTS[0]],
        seed: 7,
        day,
        players: 1,
      });
      if (plan?.kind !== 'shipyard') continue;
      raised++;
      expect(banned.has(hexKey(plan.cell))).toBe(false);
    }
    // The other river still gets them.
    expect(raised).toBeGreaterThan(0);
  });

  it('raise each trading place where it belongs, and each at most once a run', () => {
    // A land of forest and mountains around plains.
    const terrain = new Map<string, TerrainId>();
    for (let q = -12; q <= 12; q++) {
      for (let r = -12; r <= 12; r++) terrain.set(`${q},${r}`, (q + 3 * r) % 5 === 0 ? 'mountain' : (q - r) % 3 === 0 ? 'forest' : 'plains');
    }
    const plan = (day: number, seed: number, risen: string[] = []) =>
      planMapEvent(data, { terrain, radius: 12, villages: [hex(0, 0)], taken: new Set([hexKey(hex(0, 0))]), sites: [], rivers: [], shipyards: [], activeFronts: [FRONTS[0]], seed, day, players: 1, risen });
    const seen = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      for (let day = 1; day <= 30; day++) {
        const p = plan(day, seed);
        if (!p || !(TRADING_PLACES as readonly string[]).includes(p.kind)) continue;
        seen.add(p.kind);
        const type = terrain.get(hexKey(p.cell))!;
        if (p.kind === 'forest_fortress') expect(data.events.kinds.forest_fortress.terrain).toContain(type);
        else expect(mountainCitySpot(data, terrain, p.cell)).toBe(true);
        // Once risen, never again that run.
        for (let later = day + 1; later <= day + 10; later++) expect(plan(later, seed, [p.kind])?.kind).not.toBe(p.kind);
      }
    }
    expect([...seen].sort()).toEqual([...TRADING_PLACES].sort());
    expect(data.events.oncePerRun).toEqual(['mountain_city', 'forest_fortress', 'mountain_mine']);
    // As rare as one another.
    expect(data.events.kinds.forest_fortress.weight).toBe(data.events.kinds.mountain_city.weight);
    expect(data.events.kinds.mountain_mine.weight).toBe(data.events.kinds.mountain_city.weight);
  });

  it('trade wood, stone and iron for grain, one for one', () => {
    expect(tradeOf(data, 'mountain_city')).toEqual({ resource: 'stone', perGrain: 1 });
    expect(tradeOf(data, 'forest_fortress')).toEqual({ resource: 'wood', perGrain: 1 });
    expect(tradeOf(data, 'mountain_mine')).toEqual({ resource: 'iron', perGrain: 1 });
    expect(tradeOf(data, 'boat')).toBeNull();
  });
});
