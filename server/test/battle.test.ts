import { describe, expect, it } from 'vitest';
import { loadGameData, type Stance } from '../src/data/index.js';
import { combatants } from '../src/sim/scouting.js';
import { NO_COMMAND } from '../src/sim/lines.js';
import {
  battleOutcome,
  battleRng,
  championOf,
  enemyLastStand,
  enemyStats,
  playerStats,
  raidLoot,
  resolveRound,
  subtractUnits,
  total,
  waveStance,
  type Outcome,
  type Side,
} from '../src/sim/battle.js';

const data = loadGameData();
const players = playerStats(data);
const monsters = enemyStats(data, 'north');

const horde = (units: Record<string, number>, stance: Stance = 'balanced'): Side => ({ units, stance, stats: monsters, home: false });
const garrison = (units: Record<string, number>, stance: Stance = 'balanced'): Side => ({ units, stance, stats: players, home: true });

// Average kills over many seeded rounds, to compare setups without noise.
function averageKills(attacker: Side, defender: Side, rounds = 400): { attackerLosses: number; defenderLosses: number } {
  let a = 0;
  let d = 0;
  for (let i = 0; i < rounds; i++) {
    const r = resolveRound(data, attacker, defender, battleRng(1, i, 1));
    a += total(r.attackerLosses);
    d += total(r.defenderLosses);
  }
  return { attackerLosses: a / rounds, defenderLosses: d / rounds };
}

function fight(attacker: Side, defender: Side, battleId = 1): { outcome: Outcome; rounds: number; attackerLeft: number; defenderLeft: number } {
  let a = attacker.units;
  let d = defender.units;
  for (let round = 1; ; round++) {
    const r = resolveRound(data, { ...attacker, units: a }, { ...defender, units: d }, battleRng(42, battleId, round));
    a = subtractUnits(a, r.attackerLosses);
    d = subtractUnits(d, r.defenderLosses);
    const outcome = battleOutcome(data, {
      round,
      attackerStance: attacker.stance,
      attackerInitial: attacker.units,
      attackerNow: a,
      defenderStance: defender.stance,
      defenderInitial: defender.units,
      defenderNow: d,
    });
    if (outcome !== 'ongoing') return { outcome, rounds: round, attackerLeft: total(a), defenderLeft: total(d) };
  }
}

describe('a battle round', () => {
  it('is deterministic for a seed', () => {
    const a = horde({ grey_wolf: 10 });
    const d = garrison({ spearman: 10 });
    expect(resolveRound(data, a, d, battleRng(5, 1, 1))).toEqual(resolveRound(data, a, d, battleRng(5, 1, 1)));
  });

  it('never kills more than are there', () => {
    const r = resolveRound(data, horde({ cave_bear: 200 }), garrison({ scout: 3 }), battleRng(1, 1, 1));
    expect(r.defenderLosses.scout).toBe(3);
  });

  it('applies counters: spears beat cavalry (wolves), archers beat infantry (thralls)', () => {
    // Kills × what it takes to fell one (health over the share armor lets
    // through) measures damage dealt; the counter adds 50%.
    const north = data.enemies.fronts.north!.units;
    const toughness = (unit: string) => (north[unit]!.health * (data.battle.armorConstant + north[unit]!.defense)) / data.battle.armorConstant;
    const wolfDefense = toughness('grey_wolf');
    const thrallDefense = toughness('leshy_thrall');
    const damage = (units: Record<string, number>, target: string, defense: number) =>
      averageKills(horde({ [target]: 200 }), garrison(units)).attackerLosses * defense;

    const spearRatio = damage({ spearman: 20 }, 'grey_wolf', wolfDefense) / damage({ spearman: 20 }, 'leshy_thrall', thrallDefense);
    expect(spearRatio).toBeCloseTo(1.5, 1);
    const archerRatio = damage({ archer: 20 }, 'leshy_thrall', thrallDefense) / damage({ archer: 20 }, 'grey_wolf', wolfDefense);
    expect(archerRatio).toBeCloseTo(1.5, 1);
    // A unit's own counters stand in for its family's: horse cutters hit
    // riders twice as hard, ambushers hit archers (upyrs) and riders.
    const cutterRatio = damage({ horse_cutter: 20 }, 'grey_wolf', wolfDefense) / damage({ horse_cutter: 20 }, 'leshy_thrall', thrallDefense);
    expect(cutterRatio).toBeCloseTo(2, 1);
    const upyrDefense = toughness('upyr');
    const ambushRatio = damage({ ambusher: 20 }, 'upyr', upyrDefense) / damage({ ambusher: 20 }, 'leshy_thrall', thrallDefense);
    expect(ambushRatio).toBeCloseTo(1.5, 1);
  });

  it('stances trade attack for defense', () => {
    const balanced = averageKills(horde({ leshy_thrall: 20 }), garrison({ spearman: 20 }, 'balanced'));
    const offensive = averageKills(horde({ leshy_thrall: 20 }), garrison({ spearman: 20 }, 'offensive'));
    const defensive = averageKills(horde({ leshy_thrall: 20 }), garrison({ spearman: 20 }, 'defensive'));
    expect(offensive.attackerLosses).toBeGreaterThan(balanced.attackerLosses);
    expect(defensive.defenderLosses).toBeLessThan(balanced.defenderLosses);
  });

  it('fighting at home makes defenders tougher', () => {
    const home = averageKills(horde({ leshy_thrall: 20 }), garrison({ spearman: 20 }));
    const field = averageKills(horde({ leshy_thrall: 20 }), { ...garrison({ spearman: 20 }), home: false });
    expect(home.defenderLosses).toBeLessThan(field.defenderLosses);
  });
});

describe('the opening round', () => {
  // Round 1 of a battle fought in lines: only archers shoot, unless a side's
  // stance charges.
  const opening = { opening: true, attacker: NO_COMMAND, defender: NO_COMMAND };
  const round = (stance: Stance) =>
    resolveRound(
      data,
      { units: { spearman: 40 }, stance, stats: players, home: false },
      { units: { spearman: 40 }, stance: 'balanced', stats: players, home: false },
      battleRng(7, 1, 1),
      undefined,
      undefined,
      opening,
    );

  it('an offensive side charges at once; the others wait for the arrows', () => {
    expect(data.battle.stances.offensive.charge).toBe(true);
    expect(total(round('offensive').defenderLosses)).toBeGreaterThan(0);
    expect(total(round('balanced').defenderLosses)).toBe(0);
    expect(total(round('defensive').defenderLosses)).toBe(0);
    // Nobody shoots back with spears.
    expect(total(round('offensive').attackerLosses)).toBe(0);
  });
});

describe('battle outcome', () => {
  const base = {
    round: 1,
    attackerStance: 'balanced' as Stance,
    attackerInitial: { grey_wolf: 10 },
    defenderStance: 'balanced' as Stance,
    defenderInitial: { spearman: 10 },
  };

  it('ends when a side is wiped out, the defenders holding if both fall', () => {
    expect(battleOutcome(data, { ...base, attackerNow: {}, defenderNow: { spearman: 3 } })).toBe('defended');
    expect(battleOutcome(data, { ...base, attackerNow: { grey_wolf: 3 }, defenderNow: {} })).toBe('raided');
    expect(battleOutcome(data, { ...base, attackerNow: {}, defenderNow: {} })).toBe('defended');
  });

  it('ends when a side has lost its stance retreat share', () => {
    // Balanced breaks at 60% losses.
    expect(battleOutcome(data, { ...base, attackerNow: { grey_wolf: 5 }, defenderNow: { spearman: 10 } })).toBe('ongoing');
    expect(battleOutcome(data, { ...base, attackerNow: { grey_wolf: 4 }, defenderNow: { spearman: 10 } })).toBe('defended');
    expect(battleOutcome(data, { ...base, attackerNow: { grey_wolf: 10 }, defenderNow: { spearman: 4 } })).toBe('raided');
  });

  it('a disciplined faction holds longer, a skittish one breaks sooner', () => {
    // Balanced breaks at 60% losses; nerve scales that.
    const lost = (n: number, nerve: number) => battleOutcome(data, { ...base, attackerNow: { grey_wolf: n }, defenderNow: { spearman: 10 }, attackerNerve: nerve });
    expect(lost(4, 1.25)).toBe('ongoing');
    expect(lost(2, 1.25)).toBe('defended');
    expect(lost(5, 0.8)).toBe('defended');
    // Even the steadiest breaks before the last man.
    expect(battleOutcome(data, { ...base, attackerInitial: { grey_wolf: 100 }, attackerNow: { grey_wolf: 4 }, defenderNow: { spearman: 10 }, attackerNerve: 9 })).toBe('defended');
  });

  it('a side fighting to the last man never breaks', () => {
    expect(battleOutcome(data, { ...base, defenderLastStand: true, attackerNow: { grey_wolf: 10 }, defenderNow: { spearman: 1 } })).toBe('ongoing');
    expect(battleOutcome(data, { ...base, attackerLastStand: true, attackerNow: { grey_wolf: 1 }, defenderNow: { spearman: 10 } })).toBe('ongoing');
    expect(battleOutcome(data, { ...base, attackerNow: { grey_wolf: 10 }, defenderNow: { spearman: 1 } })).toBe('raided');
  });

  it('the North always fights to the last man, other hordes once their hatred passes 100%', () => {
    expect(enemyLastStand(data, 'north')).toBe(true);
    expect(enemyLastStand(data, 'east')).toBe(false);
    expect(enemyLastStand(data, 'east', 1)).toBe(false);
    expect(enemyLastStand(data, 'east', 1.2)).toBe(true);
  });

  it('the horde withdraws when the last round passes undecided', () => {
    expect(
      battleOutcome(data, { ...base, round: data.battle.maxRounds, attackerNow: { grey_wolf: 9 }, defenderNow: { spearman: 9 } }),
    ).toBe('defended');
  });
});

describe('whole battles', () => {
  it('a solid garrison holds against the first wave', () => {
    const result = fight(horde({ grey_wolf: 5, leshy_thrall: 3 }), garrison({ spearman: 15 }));
    expect(result.outcome).toBe('defended');
    expect(result.defenderLeft).toBeGreaterThan(10);
  });

  it('a token garrison is overrun', () => {
    expect(fight(horde({ grey_wolf: 14, leshy_thrall: 7, cave_bear: 4 }), garrison({ spearman: 2 })).outcome).toBe('raided');
  });

  it('battles last several rounds, not one', () => {
    const result = fight(horde({ grey_wolf: 10, leshy_thrall: 6 }), garrison({ spearman: 10, archer: 6 }));
    expect(result.rounds).toBeGreaterThan(1);
  });
});

describe('raids and stances', () => {
  it('loot shrinks with the horde', () => {
    const stores = { wood: 1000, stone: 500, grain: 100, iron: 0 };
    expect(raidLoot(data, stores, { grey_wolf: 10 }, { grey_wolf: 10 })).toEqual({ wood: 300, stone: 150, grain: 30, iron: 0 });
    expect(raidLoot(data, stores, { grey_wolf: 10 }, { grey_wolf: 5 })).toEqual({ wood: 150, stone: 75, grain: 15, iron: 0 });
  });

  it('greedy factions carry off more', () => {
    const stores = { wood: 1000, stone: 500, grain: 100, iron: 0 };
    expect(raidLoot(data, stores, { steppe_raider: 10 }, { steppe_raider: 10 }, {}, 1.5)).toEqual({ wood: 450, stone: 225, grain: 45, iron: 0 });
    expect(raidLoot(data, stores, { steppe_raider: 10 }, { steppe_raider: 10 }, {}, 10).wood).toBe(1000);
  });

  it('wave stances follow the front temperament', () => {
    const counts: Record<string, number> = {};
    for (let index = 0; index < 1000; index++) {
      const stance = waveStance(data, 'north', 9, index);
      counts[stance] = (counts[stance] ?? 0) + 1;
    }
    expect(counts.offensive).toBeGreaterThan(counts.balanced!);
    expect(counts.balanced).toBeGreaterThan(counts.defensive!);
    expect(waveStance(data, 'north', 9, 3)).toBe(waveStance(data, 'north', 9, 3));
  });
});

describe('champions', () => {
  it('heroes and generals fight in the ranks: they strike, and fall when struck down', () => {
    const hero = championOf(data, 'hero', 1);
    const general = championOf(data, 'general', 1);
    // A general is the lesser champion; both grow with their level.
    expect(general.attack).toBeLessThan(hero.attack);
    expect(general.health).toBeLessThan(hero.health);
    expect(championOf(data, 'hero', 5).attack).toBeGreaterThan(hero.attack);
    // The hero adds to the garrison's blows.
    const plain = averageKills(horde({ leshy_thrall: 40 }), garrison({ spearman: 10 }));
    const led = averageKills(horde({ leshy_thrall: 40 }), { ...garrison({ spearman: 10 }), champions: [hero] });
    expect(led.attackerLosses).toBeGreaterThan(plain.attackerLosses);
    // A weak champion before a great horde is struck down.
    const frail = { id: 'general', attack: 1, defense: 0, health: 1 };
    const r = resolveRound(data, horde({ cave_bear: 200 }), { ...garrison({ spearman: 1 }), champions: [frail] }, battleRng(1, 1, 1));
    expect(r.defenderFallen[0]).toEqual(['general']);
    expect(r.defenderLosses.general).toBeUndefined();
  });
});

describe('afflictions (battle.json)', () => {
  const stats = playerStats(data);
  const rng = () => 0.5;
  it('a poisoner poisons the side it strikes for the next rounds; poison weakens it', () => {
    const r1 = resolveRound(data, { units: { poison_archer: 20 }, stance: 'balanced', stats, home: false }, { units: { spearman: 40 }, stance: 'balanced', stats, home: false }, rng);
    expect(r1.afflictions.defender.poisoned).toBe(data.battle.afflictions.poison.rounds);
    expect(r1.afflictions.attacker.poisoned).toBe(0);
    // Poisoned, the spearmen kill fewer and fall more.
    const clean = resolveRound(data, { units: { archer: 20 }, stance: 'balanced', stats, home: false }, { units: { spearman: 40 }, stance: 'balanced', stats, home: false }, rng);
    const sick = resolveRound(data, { units: { archer: 20 }, stance: 'balanced', stats, home: false }, { units: { spearman: 40 }, stance: 'balanced', stats, home: false }, rng, {
      attacker: { burn: [], poisoned: 0 },
      defender: { burn: [], poisoned: 1 },
    });
    expect(total(sick.attackerLosses)).toBeLessThanOrEqual(total(clean.attackerLosses));
    expect(total(sick.defenderLosses)).toBeGreaterThanOrEqual(total(clean.defenderLosses));
    // The poison wears off.
    expect(sick.afflictions.defender.poisoned).toBe(0);
  });

  it('burning blows burn on: a share of each in the next rounds, which land like a blow', () => {
    const burning = playerStats(data, { 'burn.unit.archer': 1 });
    const r1 = resolveRound(data, { units: { archer: 400 }, stance: 'balanced', stats: burning, home: false }, { units: { spearman: 40 }, stance: 'balanced', stats, home: false }, rng);
    const owed = r1.afflictions.defender.burn;
    expect(owed).toHaveLength(data.battle.afflictions.burn.rounds);
    expect(owed[0]!).toBeGreaterThan(0);
    // Without striking at all, the burning still fells spearmen.
    const r2 = resolveRound(data, { units: { archer: 400 }, stance: 'balanced', stats: (u) => ({ ...stats(u), attack: 0 }), home: false }, { units: { spearman: 40 }, stance: 'balanced', stats, home: false }, rng, r1.afflictions);
    expect(total(r2.defenderLosses)).toBeGreaterThan(0);
    expect(r2.afflictions.defender.burn).toHaveLength(data.battle.afflictions.burn.rounds - 1);
  });
});

describe('the wagon wall (units.json wagon)', () => {
  const stats = playerStats(data);
  it('wagons in the fight shield their side\'s archers: the blows aimed at them fall on the wagons', () => {
    const rng = () => 0.5;
    const attacker = { units: { axeman: 60 }, stance: 'offensive' as const, stats, home: false };
    const walled = resolveRound(data, attacker, { units: { archer: 20, supply_wagon: 6 }, stance: 'balanced', stats, home: false }, rng);
    expect(walled.defenderLosses.archer ?? 0).toBe(0);
    expect(walled.defenderLosses.supply_wagon ?? 0).toBeGreaterThan(0);
    const open = resolveRound(data, attacker, { units: { archer: 20 }, stance: 'balanced', stats, home: false }, rng);
    expect(open.defenderLosses.archer ?? 0).toBeGreaterThan(0);
  });
  it('support units never fight: scouts, healers and wagons stay out of combatants unless the wagons stand in a ring', () => {
    const army = { spearman: 5, scout: 2, shaman: 3, supply_wagon: 2 };
    expect(combatants(data, army)).toEqual({ spearman: 5 });
    expect(combatants(data, army, true)).toEqual({ spearman: 5, supply_wagon: 2 });
  });
});
