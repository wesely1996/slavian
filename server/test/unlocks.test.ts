import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { allUnlocks, BASE_LEVEL_CAP, ELITE_KEY, levelCap, levelTech, unitUnlockProblem } from '../src/sim/unlocks.js';
import { newVillage, queueBuild, queueTraining, type VillageState } from '../src/sim/village.js';

const data = loadGameData();
const T0 = new Date('2026-06-01T00:00:00Z');
const rich = { wood: 1e7, stone: 1e7, grain: 1e7, iron: 1e7 };

// A village with its Hall and a Barracks at `level`, stores full.
function village(level: number, bonuses: Record<string, number> = {}): VillageState {
  const base = newVillage(data, T0, 1, { startingResources: rich, adminUpkeep: 0, bonuses });
  const plots = { ...base.plots, c0: { building: 'elder_hall', level }, c1: { building: 'barracks', level } };
  return { ...base, plots, levels: { ...base.levels, elder_hall: level, barracks: level }, ledger: { ...base.ledger, amounts: rich, capacity: rich } };
}

describe('unlocks', () => {
  it('caps building levels at 6 until research raises it: 8, 9, then 10', () => {
    expect(levelCap({})).toBe(BASE_LEVEL_CAP);
    expect(levelTech(data, 7)).toBe('Timber Framing');
    expect(levelTech(data, 8)).toBe('Timber Framing');
    expect(levelTech(data, 9)).toBe('Stone Masonry');
    expect(levelTech(data, 10)).toBe("Masters' Lodge");
    expect(() => queueBuild(data, village(6), { plot: 'c0' }, T0, 1)).toThrow(/level 7 needs Timber Framing/);
    expect(queueBuild(data, village(6, { buildLevelCap: 2 }), { plot: 'c0' }, T0, 1).queued.targetLevel).toBe(7);
    expect(() => queueBuild(data, village(8, { buildLevelCap: 2 }), { plot: 'c0' }, T0, 1)).toThrow(/level 9 needs Stone Masonry/);
  });

  it('keeps third-tier troops for their research, and the elite for a stronghold sacked', () => {
    expect(unitUnlockProblem(data, 'spearman', {})).toBeNull();
    expect(unitUnlockProblem(data, 'champion_of_perun', {})).toMatch(/needs Veteran Drill/);
    expect(unitUnlockProblem(data, 'champion_of_perun', { 'unlock.barracks': 1 })).toBeNull();
    expect(unitUnlockProblem(data, 'warlords_guard', { 'unlock.barracks': 1 })).toMatch(/stronghold/);
    expect(unitUnlockProblem(data, 'warlords_guard', { 'unlock.barracks': 1, [ELITE_KEY]: 1 })).toBeNull();
    expect(() => queueTraining(data, village(9, { buildLevelCap: 4 }), 'champion_of_perun', 1, T0, 1)).toThrow(/Veteran Drill/);
    expect(queueTraining(data, village(9, { buildLevelCap: 4, 'unlock.barracks': 1 }), 'champion_of_perun', 1, T0, 1).batch.count).toBe(1);
  });

  it('unlocks everything at once for runs from before', () => {
    const all = allUnlocks(data);
    expect(levelCap(all)).toBe(10);
    for (const unit of Object.keys(data.units.units)) expect(unitUnlockProblem(data, unit, all)).toBeNull();
  });
});
