// A siege whose rounds run out (battle.json maxRounds) with both sides
// standing: the walls fall, the defenders come out and a field battle
// follows with those left. An army that vastly outnumbers a camp's
// garrison takes it almost always, whatever its walls.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { playerStats, total } from '../src/sim/battle.js';
import { commandOf } from '../src/sim/lines.js';
import { raidBattle, siegeWallDefense, type RaidStage } from '../src/sim/raids.js';

const data = loadGameData();
const army = { spearman: 80, archer: 30, warrior: 40 };
const garrison = { zealot: 6, crossbowman: 3, sergeant_rider: 1 };
const stage: RaidStage = { stage: 1, name: 'Camp', stronghold: false, field: null, enemy: garrison };

function siege(tier: number, seed: number) {
  return raidBattle(data, {
    army,
    armyStats: playerStats(data),
    armyStance: 'balanced',
    stage,
    front: 'south',
    seed,
    id: 1,
    lines: { attacker: commandOf(data, [{ hero: null, general: null }]), defender: commandOf(data, []) },
    wallDefense: tier > 0 ? siegeWallDefense(data, [{ tier }]) : undefined,
  });
}

describe('walls falling in a siege', () => {
  it('150 men take a camp of 10 almost always, whatever its walls', () => {
    for (const tier of [0, 1, 2, 3]) {
      const results = Array.from({ length: 50 }, (_, seed) => siege(tier, seed + 1));
      const won = results.filter((r) => r.won).length;
      expect(won, `tier ${tier}`).toBeGreaterThanOrEqual(48);
    }
  });

  it('opens the walls once the siege runs out of rounds, then fights in the open', () => {
    const results = Array.from({ length: 50 }, (_, seed) => siege(2, seed + 1));
    const fell = results.filter((r) => r.rounds.some((x) => x.wallsFell));
    expect(fell.length).toBeGreaterThan(0);
    for (const r of fell) {
      const at = r.rounds.findIndex((x) => x.wallsFell);
      // The siege's last round, then the field battle's rounds go on counting.
      expect(r.rounds[at]!.round).toBe(data.battle.maxRounds);
      expect(r.rounds.length).toBeGreaterThan(data.battle.maxRounds);
      expect(r.rounds.length).toBeLessThanOrEqual(2 * data.battle.maxRounds);
      expect(r.rounds.map((x) => x.round)).toEqual(r.rounds.map((_, i) => i + 1));
    }
    // Without walls there is nothing to fall.
    expect(Array.from({ length: 20 }, (_, seed) => siege(0, seed + 1)).some((r) => r.rounds.some((x) => x.wallsFell))).toBe(false);
  });

  it('a strong garrison still holds its walls and wins the field after', () => {
    const strong = { ...stage, enemy: { zealot: 120, crossbowman: 60, sergeant_rider: 20 } };
    const r = raidBattle(data, {
      army,
      armyStats: playerStats(data),
      armyStance: 'balanced',
      stage: strong,
      front: 'south',
      seed: 3,
      id: 1,
      lines: { attacker: commandOf(data, []), defender: commandOf(data, []) },
      wallDefense: siegeWallDefense(data, [{ tier: 2 }]),
    });
    expect(r.won).toBe(false);
    expect(total(r.enemyNow)).toBeGreaterThan(0);
  });
});
