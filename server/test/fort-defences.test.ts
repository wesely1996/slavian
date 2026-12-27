// A fort's defences grow with its buildings' levels as hordes grow with
// each wave (forts.json): the Militia Garrison keeps perLevel x level x
// growth^(level - 1) of each kind and musters musterShare of itself an
// hour; a ring's wall holds a village wall's integrity times
// wallIntegrityGrowth^(level - 1). Rings fall outer first, and a fallen
// ring's towers no longer count.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { ringUnderSiege } from '../src/scheduler/field.js';
import { defendersWanted, musterDefenders, musterSize, ringIntegrity, startingPlots, type FortPlots } from '../src/sim/forts.js';
import { wallFactors, wallIntegrity } from '../src/sim/walls.js';

const data = loadGameData();
const rules = data.forts;
const garrison = (level: number): FortPlots => ({ ...startingPlots(), garrison: { kind: 'garrison', level } });
const total = (units: Record<string, number>) => Object.values(units).reduce((a, b) => a + b, 0);

describe('fort defences that keep up with the hordes', () => {
  it('keeps many more defenders at each Garrison level', () => {
    expect(defendersWanted(data, startingPlots())).toEqual({});
    expect(defendersWanted(data, garrison(1))).toEqual({ spearman: 2, archer: 2, horseman: 1 });
    // perLevel x level x growth^(level - 1), rounded.
    for (const level of [3, 5, 8, 10]) {
      const scale = level * rules.garrison.growth ** (level - 1);
      expect(defendersWanted(data, garrison(level))).toEqual({ spearman: Math.round(2 * scale), archer: Math.round(2 * scale), horseman: Math.round(scale) });
    }
    expect(total(defendersWanted(data, garrison(10)))).toBe(373);
    // Each level more than the last, by more each time.
    const counts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((l) => total(defendersWanted(data, garrison(l))));
    for (let i = 2; i < counts.length; i++) expect(counts[i]! - counts[i - 1]!).toBeGreaterThanOrEqual(counts[i - 1]! - counts[i - 2]!);
  });

  it('musters a share of the full garrison an hour, at least one', () => {
    expect(musterSize(data, garrison(1))).toBe(1);
    expect(musterSize(data, garrison(10))).toBe(Math.round(373 * rules.garrison.musterShare));
    // Twice the muster size: twice that many back, the kind most short first.
    const back = musterDefenders(data, garrison(10), { spearman: 100, archer: 149, horseman: 75 }, 2 * musterSize(data, garrison(10)));
    expect(back).toEqual({ spearman: 100 + 2 * musterSize(data, garrison(10)), archer: 149, horseman: 75 });
  });

  it('holds its walls the longer at each level', () => {
    for (const level of [1, 3, 5, 10]) {
      const plots: FortPlots = { keep: { kind: 'keep', level: 4 }, w1: { kind: 'wall', level } };
      expect(ringIntegrity(data, plots, 1)).toBe(Math.round(wallIntegrity(data, { w: { building: 'wall', level } }) * rules.wallIntegrityGrowth ** (level - 1)));
    }
    expect(ringIntegrity(data, { w1: { kind: 'wall', level: 10 } }, 1)).toBeGreaterThan(5 * wallIntegrity(data, { w: { building: 'wall', level: 10 } }));
    expect(ringIntegrity(data, {}, 1)).toBe(0);
  });

  it('lets only the standing ring\'s towers help: a fallen ring\'s archer tower no longer counts', () => {
    const fort = {
      plots: {
        keep: { kind: 'keep', level: 4 },
        w2: { kind: 'wall', level: 2 },
        't2-0': { kind: 'archer_tower', level: 2 },
        w1: { kind: 'wall', level: 5 },
      } satisfies FortPlots,
    };
    const rings = [
      { ring: 2, integrity: 300, max: 300 },
      { ring: 1, integrity: 1680, max: 1680 },
    ];
    // The outer ring stands: its archer tower strikes with the defenders.
    const outer = ringUnderSiege(data, rings, fort);
    expect(outer.index).toBe(0);
    expect(wallFactors(data, outer.plots!).attack).toBeCloseTo(1 + 2 * data.walls.towers.archer_tower.attackPerLevel);
    // Battered down: the middle ring stands alone, its tower gone with the wall.
    const inner = ringUnderSiege(data, [{ ...rings[0]!, integrity: 0 }, rings[1]!], fort);
    expect(inner.index).toBe(1);
    expect(inner.plots).toEqual({ w: { building: 'wall', level: 5 } });
    expect(wallFactors(data, inner.plots!).attack).toBe(1);
    // All down: no walls.
    expect(ringUnderSiege(data, rings.map((r) => ({ ...r, integrity: 0 })), fort)).toEqual({ index: -1, plots: null });
  });
});
