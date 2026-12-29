import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { seasonAt } from '../src/sim/seasons.js';
import { hex, hexDistance, hexKey, spiral } from '../src/sim/hex.js';
import { edgeKey, landOf } from '../src/sim/land.js';
import type { TerrainId } from '../src/data/index.js';
import { frontOf, generateMap } from '../src/sim/mapgen.js';
import {
  composeWave,
  hatredCrossings,
  marchSpeed,
  planMarch,
  pickFront,
  planWave,
  raidsAlong,
  rngFor,
  pressureAt,
  pressureDays,
  spawnTime,
  waveLevel,
  routeFrom,
  waveUnits,
  targetsOf,
  splitBand,
  threatOf,
  waveFronts,
  waveHexAt,
  waveSize,
  type WaveContext,
} from '../src/sim/waves.js';

const data = loadGameData();
const T0 = new Date('2026-03-01T00:00:00Z');
const HOUR = 3_600_000;
const ctx: WaveContext = { seed: 4242, activeFronts: ['north', 'south', 'east'], playerCount: 2, startedAt: T0, worldSpeed: 1 };

describe('wave schedule', () => {
  it('only uses fronts that are both enabled and active', () => {
    expect(waveFronts(data, ['north', 'south'])).toEqual(['north', 'south']);
    expect(waveFronts(data, ['west', 'north', 'east', 'south'])).toEqual(['north', 'east', 'south', 'west']);
    const northOnly = { ...data, waves: { ...data.waves, enabledFronts: ['north' as const] } };
    expect(waveFronts(northOnly, ['north', 'south'])).toEqual(['north']);
    expect(() => waveFronts(northOnly, ['south'])).toThrow();
  });

  it('starts after the grace period, then at the set interval, shrinking day by day', () => {
    const first = spawnTime(data, ctx, 0, null);
    expect(first.getTime() - T0.getTime()).toBe(data.waves.graceHours * HOUR);
    let previous = first;
    let last = Infinity;
    for (let index = 1; index < 10; index++) {
      const next = spawnTime(data, ctx, index, previous);
      const gap = (next.getTime() - previous.getTime()) / HOUR;
      const { gap: share } = pressureAt(data, pressureDays(data, ctx, previous));
      expect(gap).toBeGreaterThanOrEqual(data.waves.intervalHours[0] * share - 1e-6);
      expect(gap).toBeLessThanOrEqual(data.waves.intervalHours[1] * share + 1e-6);
      expect(gap).toBeLessThanOrEqual(last);
      last = gap;
      previous = next;
    }
  });

  it('sends hordes together as the pressure grows, and the bridge turns it back', () => {
    const [, second, third] = data.waves.pressure.phases;
    const day = (d: number) => new Date(T0.getTime() + (data.waves.graceHours + d * 24) * HOUR);
    expect(pressureAt(data, 0)).toEqual({ hordes: 1, gap: 1 });
    // Just before the second phase: the gap is nearly half, as many a day.
    expect(pressureAt(data, second!.fromDay - 1e-9).gap).toBeCloseTo(1 / 2);
    expect(pressureAt(data, second!.fromDay)).toEqual({ hordes: 2, gap: 1 });
    expect(pressureAt(data, third!.fromDay)).toEqual({ hordes: 3, gap: 1 });
    expect(pressureAt(data, 1000)).toEqual({ hordes: 4, gap: 1 });
    // A volley not yet full: the next sets out with it.
    const at = day(second!.fromDay + 1);
    expect(spawnTime(data, { ...ctx, alongside: ['north'] }, 5, at)).toEqual(at);
    expect(spawnTime(data, { ...ctx, alongside: ['north', 'south'] }, 5, at).getTime()).toBeGreaterThan(at.getTime());
    // From another front.
    expect(planWave(data, { ...ctx, alongside: ['north'] }, 5, at).front).not.toBe('north');
    // Each bridge stage standing turns the clock back.
    expect(pressureDays(data, { ...ctx, bridgeStages: 2 }, at)).toBeCloseTo(second!.fromDay + 1 - 2 * data.waves.pressure.pushDaysPerStage);
    expect(spawnTime(data, { ...ctx, alongside: ['north'], bridgeStages: 1 }, 5, at).getTime()).toBeGreaterThan(at.getTime());
  });

  it('sizes hordes by how long they have been coming, not how many came', () => {
    const day = (d: number) => new Date(T0.getTime() + (data.waves.graceHours + d * 24) * HOUR);
    expect(waveLevel(data, ctx, day(0))).toBe(0);
    expect(waveLevel(data, ctx, day(12))).toBe(12);
    expect(waveLevel(data, ctx, T0)).toBe(0);
    expect(planWave(data, { ...ctx, alongside: ['north'] }, 30, day(12)).composition).toEqual(
      planWave(data, { ...ctx, alongside: ['north'] }, 30, day(12), undefined, day(12)).composition,
    );
  });

  it('world speed compresses the schedule', () => {
    expect(spawnTime(data, { ...ctx, worldSpeed: 10 }, 0, null).getTime() - T0.getTime()).toBe(
      (data.waves.graceHours * HOUR) / 10,
    );
  });

  it('grows with each wave and with more players', () => {
    expect(waveSize(data, 0, 1)).toBe(data.waves.baseUnits);
    expect(waveSize(data, 10, 1)).toBeGreaterThan(waveSize(data, 5, 1));
    expect(waveSize(data, 0, 4)).toBeGreaterThan(waveSize(data, 0, 1));
  });

  it('composes exactly the wave size from eligible units', () => {
    for (const index of [0, 2, 5, 9]) {
      const size = waveSize(data, index, 3);
      const composition = composeWave(data, 'north', index, size, 99);
      expect(Object.values(composition).reduce((a, b) => a + b, 0)).toBe(size);
      for (const unit of Object.keys(composition)) {
        const def = data.enemies.fronts.north!.units[unit]!;
        expect(def.tier ? data.enemies.tiers.minWave[def.tier - 1]! : def.minWave).toBeLessThanOrEqual(index);
      }
    }
    expect(composeWave(data, 'north', 0, 50, 1).likho).toBeUndefined();
  });

  it('brings in troops by tier, the older tiers fading as newer ones join', () => {
    const tiers = data.enemies.tiers.minWave;
    for (const front of ['north', 'east', 'south', 'west'] as const) {
      const units = Object.values(data.enemies.fronts[front]!.units).filter((u) => u.tier);
      // An infantry, an archer and a cavalry unit in each of four tiers.
      for (const tier of [1, 2, 3, 4]) {
        expect(units.filter((u) => u.tier === tier).map((u) => u.family).sort()).toEqual(['archers', 'cavalry', 'infantry']);
      }
    }
    const tierOf = (unit: string) => data.enemies.fronts.east!.units[unit]!.tier ?? 0;
    const share = (index: number, tier: number) => {
      const wave = composeWave(data, 'east', index, 1000, 7);
      return Object.entries(wave).filter(([unit]) => tierOf(unit) === tier).reduce((sum, [, n]) => sum + n, 0) / 1000;
    };
    expect(share(tiers[1]! - 1, 2)).toBe(0);
    expect(share(tiers[1]!, 2)).toBeGreaterThan(0);
    expect(share(tiers[3]!, 1)).toBeLessThan(share(tiers[1]! - 1, 1) / 4);
    expect(share(tiers[3]!, 4)).toBeGreaterThan(0.2);
  });

  it('gives every front its own roster, some units only for bigger groups', () => {
    for (const front of ['north', 'east', 'south', 'west'] as const) {
      const roster = data.enemies.fronts[front]!;
      const composition = composeWave(data, front, 9, 200, 5, 6);
      expect(Object.keys(composition).every((unit) => unit in roster.units)).toBe(true);
      expect(roster.personality.nerve).toBeGreaterThan(0);
    }
    // The zmey and the Order's southern siege rams wait for groups of three.
    expect(composeWave(data, 'north', 30, 500, 5, 2).zmey_whelp).toBeUndefined();
    expect(composeWave(data, 'north', 30, 500, 5, 3).zmey_whelp).toBeGreaterThan(0);
    expect(composeWave(data, 'south', 9, 500, 5, 1).siege_ram).toBeUndefined();
    // Nomads ride: their slowest unit outpaces the Order's.
    expect(marchSpeed(data, 'east', composeWave(data, 'east', 9, 200, 5, 6))).toBeGreaterThan(
      marchSpeed(data, 'south', composeWave(data, 'south', 9, 200, 5, 6)),
    );
  });

  it('draws each horde\'s front by its season\'s weights (data/seasons.json)', () => {
    const all = ['north', 'east', 'south', 'west'] as const;
    const draws = (season: 'spring' | 'summer' | 'autumn' | 'winter') => {
      const counts: Record<string, number> = { north: 0, east: 0, south: 0, west: 0 };
      for (let i = 0; i < 4000; i++) counts[pickFront(data, all, season, rngFor(1, i, 0x5e), i)]! += 1;
      return counts;
    };
    // Spring: every front alike.
    for (const n of Object.values(draws('spring'))) expect(n).toBeGreaterThan(850);
    // Summer: the East twice, the South and West half as often as the North.
    const summer = draws('summer');
    expect(summer.east! / summer.north!).toBeGreaterThan(1.7);
    expect(summer.south! / summer.north!).toBeLessThan(0.6);
    // Autumn: no East at all.
    expect(draws('autumn').east).toBe(0);
    // Winter: the North twice as often as the others.
    const winter = draws('winter');
    expect(winter.north! / winter.south!).toBeGreaterThan(1.7);
    // All weights nothing (only the East active, in autumn): in turn.
    expect(pickFront(data, ['east'], 'autumn', () => 0.5, 3)).toBe('east');
  });

  it('plans a horde\'s front for the season it sets out in', () => {
    // Day 2 of a run is autumn: no East horde then.
    const autumnSpawn = new Date(T0.getTime() + 2 * 24 * 3_600_000 + 3_600_000);
    for (let index = 1; index < 40; index++) {
      const planned = planWave(data, { ...ctx, startedAt: T0, activeFronts: ['north', 'east', 'south', 'west'] }, index, new Date(autumnSpawn.getTime() - 24 * 3_600_000));
      if (seasonAt(data, { startedAt: T0, speed: ctx.worldSpeed }, planned.spawnAt).season === 'autumn') expect(planned.front).not.toBe('east');
    }
  });

  it('labels threat by size', () => {
    expect(threatOf(data, { grey_wolf: 8 })).toBe('Low');
    expect(threatOf(data, { grey_wolf: 20 })).toBe('Moderate');
    expect(threatOf(data, { grey_wolf: 500 })).toBe('Severe');
  });

  it('is deterministic for a seed and index', () => {
    expect(planWave(data, ctx, 3, T0)).toEqual(planWave(data, ctx, 3, T0));
    expect(planWave(data, ctx, 3, T0).composition).not.toEqual(planWave(data, { ...ctx, seed: 7 }, 3, T0).composition);
  });
});

describe('wave march', () => {
  const map = generateMap(data, 2026, 2);
  const villages = map.startSites.map((site, i) => ({ id: i + 1, q: site.q, r: site.r }));
  const wave = planWave(data, ctx, 0, null);
  const march = planMarch(data, {
    terrain: map.terrain,
    radius: map.radius,
    wave,
    villages,
    seed: ctx.seed,
    departAt: wave.spawnAt,
    worldSpeed: 1,
  });

  it('marches from every active front of a full map', () => {
    const big = generateMap(data, 2026, 4);
    const sites = big.startSites.map((site, i) => ({ id: i + 1, q: site.q, r: site.r }));
    for (const front of ['north', 'east', 'south', 'west'] as const) {
      // The first horde of that front (they are drawn by season).
      const planned = Array.from({ length: 200 }, (_, index) => planWave(data, { ...ctx, activeFronts: big.activeFronts, playerCount: 4 }, index, T0)).find((w) => w.front === front)!;
      expect(planned).toBeDefined();
      const m = planMarch(data, { terrain: big.terrain, radius: big.radius, wave: planned, villages: sites, seed: 2026, departAt: T0, worldSpeed: 1 });
      expect(frontOf(m.spawn)).toBe(front);
      expect(data.enemies.fronts[front]!.spawnTerrain).toContain(big.terrain.get(hexKey(m.spawn)));
    }
  });

  it('spawns in the north spawn zone', () => {
    expect(frontOf(march.spawn)).toBe('north');
    expect(data.enemies.fronts.north!.spawnTerrain).toContain(map.terrain.get(hexKey(march.spawn)));
    expect(march.path[0]).toMatchObject({ q: march.spawn.q, r: march.spawn.r, atMs: 0 });
  });

  it('marches hex by hex to a village', () => {
    const target = villages.find((v) => v.id === march.targetVillageId)!;
    expect(target).toBeDefined();
    expect(march.path.at(-1)).toMatchObject({ q: target.q, r: target.r });
    for (let i = 1; i < march.path.length; i++) {
      const [a, b] = [march.path[i - 1]!, march.path[i]!];
      expect(hexDistance(hex(a.q, a.r), hex(b.q, b.r))).toBe(1);
      expect(b.atMs).toBeGreaterThan(a.atMs);
    }
    expect(march.arrivesAt.getTime()).toBe(wave.spawnAt.getTime() + march.path.at(-1)!.atMs);
  });

  it('moves at the pace of its slowest unit over the terrain', () => {
    const step = march.path[1]!;
    const cost = data.terrain.terrain[map.terrain.get(hexKey(hex(step.q, step.r)))!].moveCost!;
    expect(step.atMs).toBe(Math.round((cost / marchSpeed(data, 'north', wave.composition)) * HOUR));
  });

  it('heads for the Holy City when there are no villages', () => {
    const empty = planMarch(data, {
      terrain: map.terrain,
      radius: map.radius,
      wave,
      villages: [],
      seed: ctx.seed,
      departAt: wave.spawnAt,
      worldSpeed: 1,
    });
    expect(empty.targetVillageId).toBeNull();
    expect(empty.path.at(-1)).toMatchObject({ q: 0, r: 0 });
  });
});

describe('outpost raids', () => {
  const path = [
    { q: 0, r: -6, atMs: 0 },
    { q: 0, r: -5, atMs: 1000 },
    { q: 0, r: -4, atMs: 2000 },
    { q: 1, r: -4, atMs: 3000 },
  ];
  const outpost = (q: number, r: number) => ({ villageId: 7, plot: `o${q},${r}`, cell: hex(q, r) });

  it('hits outposts within reach of the route when the horde first comes close', () => {
    const raids = raidsAlong(path, [outpost(1, -6), outpost(2, -4), outpost(3, -4), outpost(0, -4)], 1);
    expect(raids.map((r) => [r.plot, r.atMs])).toEqual([
      ['o1,-6', 0],
      ['o2,-4', 3000],
      ['o0,-4', 1000],
    ]);
    expect(raidsAlong(path, [outpost(3, -4)], 2)).toHaveLength(1);
    expect(raidsAlong(path, [outpost(1, -6)], 0)).toHaveLength(0);
  });

  it('ignores the part of the route already behind the horde', () => {
    expect(raidsAlong(path, [outpost(1, -6)], 1, 500)).toEqual([{ ...outpost(1, -6), atMs: 1000 }]);
    expect(raidsAlong(path, [outpost(1, -6)], 1, 1500)).toEqual([]);
  });
});

describe('bands of a hating horde', () => {
  it('takes a tenth of each unit, or one of the most numerous, and leaves the rest', () => {
    expect(splitBand({ grey_wolf: 30, leshy_thrall: 12, rusalka: 5 }, 0.1)).toEqual({
      band: { grey_wolf: 3, leshy_thrall: 1 },
      rest: { grey_wolf: 27, leshy_thrall: 11, rusalka: 5 },
    });
    expect(splitBand({ grey_wolf: 3, rusalka: 5 }, 0.1)).toEqual({ band: { rusalka: 1 }, rest: { grey_wolf: 3, rusalka: 4 } });
    expect(splitBand({ grey_wolf: 1 }, 0.1).band).toEqual({});
  });

  it('counts each whole hundred of hatred passed', () => {
    expect(hatredCrossings(0.95, 1.05)).toBe(1);
    expect(hatredCrossings(0.9, 1.0000000000000002)).toBe(1);
    expect(hatredCrossings(0.9 + 0.1 - 1e-15, 1.1)).toBe(0);
    expect(hatredCrossings(0.5, 2.6)).toBe(2);
    expect(hatredCrossings(1.2, 1.9)).toBe(0);
  });

  it('finds where a horde on the march is', () => {
    const spawnAt = new Date('2026-01-01T00:00:00Z');
    const path = [
      { q: 0, r: 0, atMs: 0 },
      { q: 1, r: 0, atMs: 1000 },
      { q: 2, r: 0, atMs: 2000 },
    ];
    expect(waveHexAt({ spawnAt, path }, new Date(spawnAt.getTime() + 1500))).toEqual({ q: 1, r: 0 });
    expect(waveHexAt({ spawnAt, path: null }, spawnAt)).toBeNull();
  });
});

describe('the Holy City comes last', () => {
  // Open plains round the Holy City; a horde of the South (it takes the
  // roads) four hexes north of it.
  const terrain = new Map(spiral(hex(0, 0), 8).map((c) => [hexKey(c), (c.q === 0 && c.r === 0 ? 'holy_city' : 'plains') as TerrainId]));
  const from = hex(0, -4);
  const composition = Object.fromEntries(waveUnits(data, 'south', 1));
  // The best road all the way to the city; none to the village.
  const best = data.field.road.levels.length;
  const toCity: [string, number][] = [];
  for (let r = -4; r < 0; r++) toCity.push([edgeKey(hex(0, r), hex(0, r + 1)), best]);
  const route = (village: { q: number; r: number }, roads: [string, number][]) =>
    routeFrom(data, { terrain: landOf(terrain, [], roads), from, targets: [...targetsOf([{ id: 7, ...village }]), { id: null, cell: hex(0, 0) }], front: 'south', composition, rng: () => 0, startMs: 0, worldSpeed: 1 });

  it('takes a village as far away, even with a good road to the city and none to the village', () => {
    expect(hexDistance(from, hex(4, -4))).toBe(4);
    expect(route(hex(4, -4), toCity)!.targetVillageId).toBe(7);
  });

  it('two hexes from a village and two from the city: the village, always', () => {
    const near = hex(0, -2);
    const roads: [string, number][] = [[edgeKey(near, hex(0, -1)), best], [edgeKey(hex(0, -1), hex(0, 0)), best]];
    for (const ground of ['plains', 'forest', 'hills', 'swamp'] as TerrainId[]) {
      const land = new Map(terrain);
      for (const c of [hex(1, -2), hex(2, -2)]) land.set(hexKey(c), ground);
      const pick = routeFrom(data, { terrain: landOf(land, [], roads), from: near, targets: [...targetsOf([{ id: 7, q: 2, r: -2 }])], front: 'south', composition, rng: () => 0, startMs: 0, worldSpeed: 1 });
      expect(pick!.targetVillageId, ground).toBe(7);
    }
  });

  it('and a village a little harder to reach', () => {
    expect(route(hex(5, -4), toCity)!.targetVillageId).toBe(7);
  });

  it('but not one much further off', () => {
    expect(hexDistance(from, hex(-8, 8))).toBe(12);
    expect(route(hex(-8, 8), toCity)!.targetVillageId).toBeNull();
  });
});

