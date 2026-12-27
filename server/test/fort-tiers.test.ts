// Fort tiers (forts.json): the Keep's four levels, a Camp to a Castle; a
// wall ring for each tier after the Camp; the cap on the other buildings;
// and the inner buildings' effects, at the fort only.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { fortBonuses, fortBuildProblem, fortTier, grainCapacity, startingPlots, type FortPlots, type FortWork } from '../src/sim/forts.js';

const data = loadGameData();
const withKeep = (level: number, more: FortPlots = {}): FortPlots => ({ ...startingPlots(), keep: { kind: 'keep', level }, ...more });

describe('fort tiers', () => {
  it('names the Keep\'s four levels', () => {
    expect(data.forts.buildings.keep.maxLevel).toBe(4);
    expect([1, 2, 3, 4].map((l) => fortTier(data, withKeep(l)).name)).toEqual(['Camp', 'Fort', 'Fortress', 'Castle']);
    expect(fortBuildProblem(data, withKeep(4), [], 'keep', 'keep')).toMatch(/highest level/);
  });

  it('opens a wall ring with each tier after the Camp', () => {
    expect(fortBuildProblem(data, withKeep(1), [], 'w0', 'wall')).toMatch(/needs a Fort/);
    expect(fortBuildProblem(data, withKeep(2), [], 'w0', 'wall')).toBeNull();
    expect(fortBuildProblem(data, withKeep(2), [], 'w1', 'wall')).toMatch(/needs a Fortress/);
    expect(fortBuildProblem(data, withKeep(3), [], 'w1', 'wall')).toBeNull();
    expect(fortBuildProblem(data, withKeep(3), [], 'w2', 'wall')).toMatch(/needs a Castle/);
    expect(fortBuildProblem(data, withKeep(4), [], 'w2', 'wall')).toBeNull();
  });

  it('caps the other buildings by the tier', () => {
    for (const [keep, tier] of data.forts.tiers.entries()) {
      const at = (level: number) => withKeep(keep + 1, { smithy: { kind: 'smithy', level } });
      expect(fortBuildProblem(data, at(tier.buildingCap - 1), [], 'smithy', 'smithy')).toBeNull();
      if (tier.buildingCap < data.forts.buildings.smithy.maxLevel) {
        expect(fortBuildProblem(data, at(tier.buildingCap), [], 'smithy', 'smithy')).toMatch(/raise the Keep/);
      }
    }
    // The Camp has its inner buildings, from level 1.
    for (const plot of ['garrison', 'range', 'smithy', 'yard']) expect(fortBuildProblem(data, withKeep(1), [], plot, plot)).toBeNull();
  });

  it('queues up to queueSlots levels, each checked against those before it', () => {
    const work = (plot: string, kind: string, level: number): FortWork => ({ plot, kind, level, completesAt: '2026-01-01T00:00:00.000Z' });
    expect(data.forts.queueSlots).toBe(3);
    // A wall queued at a Fort: a tower may follow it, no higher than the wall will stand.
    const queued = [work('w0', 'wall', 1)];
    expect(fortBuildProblem(data, withKeep(2), [], 't0-0', 'archer_tower')).toMatch(/wall first/);
    expect(fortBuildProblem(data, withKeep(2), queued, 't0-0', 'archer_tower')).toBeNull();
    expect(fortBuildProblem(data, withKeep(2), [...queued, work('t0-0', 'archer_tower', 1)], 't0-0', 'archer_tower')).toMatch(/above its wall/);
    // The Keep queued to a Fortress opens the middle ring.
    expect(fortBuildProblem(data, withKeep(2), [work('keep', 'keep', 3)], 'w1', 'wall')).toBeNull();
    // Three queued: no more.
    const full = [work('smithy', 'smithy', 1), work('smithy', 'smithy', 2), work('yard', 'yard', 1)];
    expect(fortBuildProblem(data, withKeep(2), full, 'range', 'range')).toMatch(/3 levels queued/);
  });

  it('gives its inner buildings\' effects at the fort', () => {
    const plots = withKeep(2, { range: { kind: 'range', level: 2 }, smithy: { kind: 'smithy', level: 3 }, yard: { kind: 'yard', level: 1 } });
    const b = fortBonuses(data, plots);
    expect(b['attack.archers']).toBeCloseTo(2 * data.forts.buildings.range.effectsPerLevel['attack.archers']!);
    expect(b['attack.all']).toBeCloseTo(3 * data.forts.buildings.smithy.effectsPerLevel['attack.all']!);
    expect(b['defense.all']).toBeCloseTo(3 * data.forts.buildings.smithy.effectsPerLevel['defense.all']!);
    expect(b.caravanCapacity).toBeCloseTo(data.forts.buildings.yard.effectsPerLevel.caravanCapacity!);
    expect(fortBonuses(data, startingPlots())).toEqual({});
    expect(grainCapacity(data, { plots })).toBe(data.forts.granary.grainBase + data.forts.granary.grainPerLevel);
  });
});
