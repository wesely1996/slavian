import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { aheadOf, firstRoad, frontMap, frontRows, legHours, placeLevel, redactMap, routeHours, routeProblem, rowBands, sallySource, seenRows, type FrontMapInput } from '../src/sim/frontMap.js';

const data = loadGameData();
const base: FrontMapInput = { seed: 1234, front: 'east', number: 0, day: 3, landsScale: 1, hatred: 0, ruins: 0, players: 2 };

describe('front maps', () => {
  it('makes the same map from the same inputs, and a new one for each expedition', () => {
    const a = frontMap(data, base);
    const again = frontMap(data, { ...base });
    expect(JSON.stringify(again)).toBe(JSON.stringify(a));
    // Made afresh (not the cached object) it is the same too.
    const fresh = frontMap(data, { ...base, players: 2, hatred: 0 + 0 });
    expect(JSON.stringify(fresh)).toBe(JSON.stringify(a));
    const next = frontMap(data, { ...base, number: 1 });
    expect(JSON.stringify(next.cells.map((c) => c.kind))).not.toBe(JSON.stringify(a.cells.map((c) => c.kind)));
  });

  it('grows deeper with the run and the hatred, up to 12 rows', () => {
    expect(frontRows(data, 0, 0)).toBe(6);
    expect(frontRows(data, 7, 0)).toBe(7);
    expect(frontRows(data, 14, 1.5)).toBe(9);
    expect(frontRows(data, 60, 3)).toBe(12);
    expect(frontMap(data, { ...base, day: 21, hatred: 2 }).rows).toBe(11);
  });

  it('splits its rows into the March, the Forts, the Heartland and the Seat', () => {
    expect(rowBands(data, 6)).toEqual([1, 1, 2, 3, 3, 4]);
    expect(rowBands(data, 12)).toEqual([1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 3, 4]);
    expect(rowBands(data, 4)).toEqual([1, 2, 3, 4]);
  });

  it('puts places by depth: one muster ground, the seat alone at the back', () => {
    for (let number = 0; number < 20; number++) {
      const map = frontMap(data, { ...base, number, day: 20 });
      expect(map.lanes).toBeGreaterThanOrEqual(3);
      expect(map.lanes).toBeLessThanOrEqual(5);
      expect(map.cells.filter((c) => c.kind === 'muster')).toHaveLength(1);
      expect(map.cells.find((c) => c.kind === 'muster')!.band).toBe(3);
      const last = map.cells.filter((c) => c.row === map.rows - 1);
      expect(last.filter((c) => c.kind === 'seat')).toHaveLength(1);
      expect(last.filter((c) => c.kind && c.kind !== 'seat')).toHaveLength(0);
      for (const c of map.cells) {
        if (c.band === 1) expect([null, 'camp', 'watch']).toContain(c.kind);
        if (c.band === 2) expect([null, 'fort']).toContain(c.kind);
        if (c.band === 3) expect([null, 'town', 'muster']).toContain(c.kind);
      }
      // Every row before the seat's leaves a way round.
      for (let row = 0; row < map.rows - 1; row++) expect(map.cells.some((c) => c.row === row && !c.kind)).toBe(true);
    }
    // The North: lairs throughout.
    const north = frontMap(data, { ...base, front: 'north' });
    expect(new Set(north.cells.filter((c) => c.kind).map((c) => c.kind))).toEqual(new Set(['lair', 'muster', 'seat']));
  });

  it('makes places stronger the deeper and the later', () => {
    expect(placeLevel(data, 0, 0)).toBe(1);
    expect(placeLevel(data, 4, 3)).toBe(6);
    expect(placeLevel(data, 30, 5)).toBe(10);
    const map = frontMap(data, { ...base, day: 6 });
    const seat = map.cells.find((c) => c.kind === 'seat')!;
    const size = (u: Record<string, number>) => Object.values(u).reduce((s, n) => s + n, 0);
    // v1's formula: 10 x (1 + 0.3 x (level - 1)) x 2.5 for the seat.
    expect(size(seat.garrison)).toBe(Math.round(10 * (1 + 0.3 * (seat.level - 1)) * 2.5));
    expect(seat.champion?.kind).toBe('hero');
    expect(seat.wallTier).toBeGreaterThan(0);
    // A Duke's lands hold twice the troops.
    const duke = frontMap(data, { ...base, day: 6, landsScale: 2 }).cells.find((c) => c.kind === 'seat')!;
    expect(size(duke.garrison)).toBe(Math.round(10 * (1 + 0.3 * (seat.level - 1)) * 2.5 * 2));
    // The muster ground's troops are the horde's, not its own.
    expect(size(map.cells.find((c) => c.kind === 'muster')!.garrison)).toBe(0);
  });

  it('leaves towns an earlier expedition sacked in ruins', () => {
    const map = frontMap(data, { ...base, day: 10, ruins: 1 });
    const towns = map.cells.filter((c) => c.kind === 'town');
    if (towns.length) {
      expect(towns[0]!.ruin).toBe(true);
      expect(Object.keys(towns[0]!.garrison)).toHaveLength(0);
    }
  });

  it('checks a route and reckons its hours', () => {
    const map = frontMap(data, base);
    expect(routeProblem(map, [])).not.toBeNull();
    expect(routeProblem(map, [map.lanes])).toBe('An expedition starts in the first row');
    const route = firstRoad(map, 3);
    expect(route).toHaveLength(3);
    expect(routeProblem(map, route)).toBeNull();
    expect(routeProblem(map, [route[0]!, route[2]!])).toBe('No path joins those places');
    // Back along a road to the row before: never.
    const back = map.paths.find((p) => p.b === route[1] && p.a !== route[0]);
    if (back) expect(routeProblem(map, [route[0]!, route[1]!, back.a])).toBe('An expedition only goes on deeper');
    const hours = routeHours(data, map, route, data.enemyLands.frontMap.paths.pace);
    expect(hours.in).toBeGreaterThanOrEqual(hours.out);
    expect(hours.out).toBeGreaterThanOrEqual(2 + 2 * 2);
    // Twice the pace, half the marching.
    expect(legHours(data, map, route[0]!, route[1]!, data.enemyLands.frontMap.paths.pace * 2, true)).toBeLessThan(legHours(data, map, route[0]!, route[1]!, data.enemyLands.frontMap.paths.pace, true));
  });

  it('lays its roads as walks to the seat that never cross', () => {
    for (let number = 0; number < 60; number++) {
      const map = frontMap(data, { ...base, number, day: 20 });
      const seat = map.cells.find((c) => c.kind === 'seat')!;
      const has = (a: number, b: number) => map.paths.some((p) => p.a === a && p.b === b);
      for (const p of map.paths) {
        const a = map.cells[p.a]!;
        const b = map.cells[p.b]!;
        if (b.id === seat.id) continue;
        expect(b.row).toBe(a.row + 1);
        expect(Math.abs(b.lane - a.lane)).toBeLessThanOrEqual(1);
        // A step aside: nobody steps the other way across it.
        if (b.lane !== a.lane) expect(has(a.row * map.lanes + b.lane, b.row * map.lanes + a.lane)).toBe(false);
      }
      // Every road leads on to the seat; cells off the roads hold nothing.
      for (const c of map.cells) {
        const onRoad = map.paths.some((p) => p.a === c.id || p.b === c.id);
        expect(Boolean(c.off)).toBe(!onRoad);
        if (c.off) expect(c.kind).toBeNull();
        if (onRoad && c.id !== seat.id) expect(aheadOf(map, c.id).length).toBeGreaterThan(0);
      }
      expect(map.paths.length).toBeLessThan(map.lanes * map.rows * 2);
    }
  });

  it('keeps what lies deeper than the army sees in fog', () => {
    const map = frontMap(data, base);
    expect(seenRows(data, -1, 0)).toBe(0);
    expect(seenRows(data, -1, 2)).toBe(2);
    expect(seenRows(data, 1, 0)).toBe(2);
    const view = redactMap(map, 0);
    expect(view.cells.filter((c) => c.known).every((c) => c.row === 0)).toBe(true);
    expect(view.cells.find((c) => c.row === 2)).not.toHaveProperty('garrison');
    // Standing on a cell, it sees those beside it.
    const near = redactMap(map, 0, [map.lanes * 2]);
    expect(near.cells.find((c) => c.id === map.lanes * 3)!.known).toBe(true);
    expect(near.cells.find((c) => c.id === map.lanes * 4)!.known).toBe(false);
  });

  it('draws a sally from the nearest place in reach', () => {
    const map = frontMap(data, { ...base, day: 8 });
    const place = map.cells.find((c) => c.kind && c.kind !== 'muster' && !c.ruin)!;
    expect(sallySource(map, place.id, 0, new Set())?.id).toBe(place.id);
    expect(sallySource(map, place.id, 0, new Set([place.id]))).toBeNull();
  });

  it('is small and quick to make at its largest', () => {
    const big: FrontMapInput = { ...base, day: 40, hatred: 3 };
    let made = 0;
    const start = performance.now();
    for (let number = 0; number < 200; number++) {
      const map = frontMap(data, { ...big, number: 1000 + number });
      made += map.cells.length;
    }
    const each = (performance.now() - start) / 200;
    expect(made).toBeGreaterThan(0);
    expect(each).toBeLessThan(5);
    const one = frontMap(data, { ...big, number: 5 });
    expect(one.rows).toBe(12);
    expect(JSON.stringify(one).length).toBeLessThan(20_000);
  });
});
