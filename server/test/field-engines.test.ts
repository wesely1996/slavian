// Field engines (walls.json fieldEngines): a besieger short of what it needs
// builds rough engines at standing walls, 20 of its men to one, in its first
// round; 10 crew each after, and none of them fight. Recruited engines need
// no crew. Never more than half its fighters stand aside.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { playerStats, total } from '../src/sim/battle.js';
import { commandOf } from '../src/sim/lines.js';
import { raidBattle, siegeWallDefense, type RaidStage } from '../src/sim/raids.js';
import { armyEnginesNeeded, fieldEngineCount, hordeFieldEngines, setAside } from '../src/sim/walls.js';

const data = loadGameData();

describe('field engines', () => {
  it('one for every 20 men, as many as needed, never more than half of them aside', () => {
    expect(fieldEngineCount(data, 400, 4)).toBe(4);
    expect(fieldEngineCount(data, 400, 30)).toBe(10);
    expect(fieldEngineCount(data, 39, 4)).toBe(0);
    expect(fieldEngineCount(data, 80, 4)).toBe(2);
    // Each takes a quarter of the walls off, as a ram: 4 for bare walls, fewer with rams.
    expect(armyEnginesNeeded(data, 0)).toBe(4);
    expect(armyEnginesNeeded(data, 0.5)).toBe(2);
    expect(armyEnginesNeeded(data, 1)).toBe(0);
  });

  it('sets men aside from every kind by its share, never the engines brought along', () => {
    const { fighting, aside } = setAside({ spearman: 60, archer: 30, battering_ram: 2 }, 30, (u) => u === 'battering_ram');
    expect(aside).toEqual({ spearman: 20, archer: 10 });
    expect(fighting).toEqual({ spearman: 40, archer: 20, battering_ram: 2 });
  });

  it('an army without rams builds them in its first round at the walls, and their crews stand aside after', () => {
    const stage: RaidStage = { stage: 1, name: 'Camp', stronghold: false, field: null, enemy: { zealot: 40, crossbowman: 20 } };
    const r = raidBattle(data, {
      army: { spearman: 200, warrior: 100 },
      armyStats: playerStats(data),
      armyStance: 'balanced',
      stage,
      front: 'south',
      seed: 7,
      id: 1,
      lines: { attacker: commandOf(data, [{ hero: null, general: null }]), defender: commandOf(data, []) },
      wallDefense: siegeWallDefense(data, [{ tier: 2 }]),
    });
    expect(r.rounds[0]!.engines).toEqual({ built: 4, aside: 80 });
    expect(r.rounds[1]?.engines ?? { built: 0, aside: 40 }).toEqual({ built: 0, aside: 40 });
    // Rams enough: none built.
    const rammed = raidBattle(data, {
      army: { spearman: 200, warrior: 100, battering_ram: 4 },
      armyStats: playerStats(data),
      armyStance: 'balanced',
      stage,
      front: 'south',
      seed: 7,
      id: 1,
      wallDefense: siegeWallDefense(data, [{ tier: 2 }]),
    });
    expect(rammed.rounds[0]!.engines).toBeUndefined();
    expect(total(rammed.armyNow)).toBeGreaterThan(0);
  });

  it('hordes whose front builds engines make rough ones when short of battering; the North never does', () => {
    const plots = {};
    expect(hordeFieldEngines(data, 'north', { grey_wolf: 400 }, 5000, plots, 1).count).toBe(0);
    const south = hordeFieldEngines(data, 'south', { zealot: 400 }, 5000, plots, 1);
    expect(south.count).toBeGreaterThan(0);
    expect(south.count).toBeLessThanOrEqual(10);
    // Battering enough already: none.
    expect(hordeFieldEngines(data, 'south', { zealot: 400, siege_ram: 200 }, 500, plots, 1).count).toBe(0);
  });
});
