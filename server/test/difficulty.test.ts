import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import type { World } from '../src/db/worlds.js';
import { holdForQuiet } from '../src/scheduler/waves.js';
import { afterQuiet, campFactor, campsPerWave, capHorde, drawBlessings, hordeBoons, hordeFloorPower, hordePower, liftHorde, unitPower, waveFactor } from '../src/sim/difficulty.js';
import { slotCap } from '../src/sim/slots.js';
import { composeWave } from '../src/sim/waves.js';
import { createRng } from '../src/sim/rng.js';
import { decideRaze } from '../src/sim/horde.js';

const data = loadGameData();
const quiet = { start: 22 * 60, end: 7 * 60, utcOffsetMinutes: 120 };

describe('difficulty', () => {
  const base = { players: 2, villages: 2, armyPower: 0, waveIndex: 3 };
  const normal = data.difficulty.presets.baron.waveScale;

  it('scales waves by preset, between floor and cap; the same for every title', () => {
    expect(waveFactor(data, 'baron', base)).toBeCloseTo(normal);
    expect(waveFactor(data, 'count', base)).toBeCloseTo(normal);
    expect(waveFactor(data, 'duke', base)).toBeCloseTo(normal);
    // A huge group hits the cap; nothing goes below the floor.
    expect(waveFactor(data, 'baron', { ...base, villages: 40 })).toBe(data.difficulty.presets.baron.maxFactor);
    expect(waveFactor(data, 'baron', { ...base, players: 0 })).toBeGreaterThanOrEqual(data.difficulty.presets.baron.floor);
  });

  it('gets harder title by title, Baron to Duke', () => {
    const titles = ['baron', 'viscount', 'count', 'marquess', 'duke'] as const;
    for (let i = 1; i < titles.length; i++) {
      const easier = data.difficulty.presets[titles[i - 1]!];
      const harder = data.difficulty.presets[titles[i]!];
      // The same horde numbers; a stronger enemy instead.
      expect(harder.waveScale).toBe(easier.waveScale);
      expect(harder.unitBuff).toBeGreaterThan(easier.unitBuff);
      expect(harder.blessings).toBeGreaterThanOrEqual(easier.blessings);
      expect(harder.spawnGap).toBeLessThan(easier.spawnGap);
      expect(harder.landsScale).toBeGreaterThan(easier.landsScale);
      expect(harder.campRate).toBeGreaterThan(easier.campRate);
      expect(harder.graceWaves).toBeLessThanOrEqual(easier.graceWaves);
    }
  });

  it('grows waves with extra villages and an army above the curve', () => {
    expect(waveFactor(data, 'baron', { ...base, villages: 4 })).toBeCloseTo(1.5 * normal);
    const expected = 2 * data.difficulty.power.perPlayer * (1 + data.difficulty.power.growthPerWave * 3);
    expect(waveFactor(data, 'baron', { ...base, armyPower: expected })).toBeCloseTo(normal);
    expect(waveFactor(data, 'baron', { ...base, armyPower: expected * 2 })).toBeCloseTo(1.5 * normal);
  });

  it('never sends a horde weaker than its share of the group, a band than one player', () => {
    // Four players with 4,000 power: an average of 1,000; a horde at least 2 players' worth.
    const group = { players: 4, armyPower: 4000 };
    expect(hordeFloorPower(data, group)).toBeCloseTo(2000);
    expect(hordeFloorPower(data, group, true)).toBeCloseTo(1000);
    // Alone: never below one player's own.
    expect(hordeFloorPower(data, { players: 1, armyPower: 900 })).toBeCloseTo(900);
    const weak = { grey_wolf: 10 };
    const front = 'north';
    const power = hordePower(data, front, weak);
    expect(power).toBeGreaterThan(0);
    const lifted = liftHorde(data, front, weak, power * 3.5);
    expect(lifted.grey_wolf).toBe(35);
    expect(hordePower(data, front, lifted)).toBeGreaterThanOrEqual(power * 3.5);
    // Strong enough already: unchanged.
    expect(liftHorde(data, front, weak, power / 2)).toEqual(weak);
  });

  it('gives higher titles blessed, harder hordes', () => {
    expect(drawBlessings(data, 'baron', 'north', createRng(1))).toEqual([]);
    expect(drawBlessings(data, 'count', 'north', createRng(1))).toHaveLength(1);
    const two = drawBlessings(data, 'duke', 'east', createRng(7));
    expect(two).toHaveLength(2);
    expect(new Set(two).size).toBe(2);
    // Each front is blessed by its own powers, never the Slavic gods: the
    // North's demons (Černobog among them), the steppe's spirits, the One Throne's relics.
    for (const front of ['north', 'east', 'south', 'west']) {
      for (let seed = 1; seed < 40; seed++) {
        for (const id of drawBlessings(data, 'duke', front, createRng(seed))) expect(data.difficulty.hordeBlessings[id]!.fronts).toContain(front);
      }
    }
    expect(data.difficulty.hordeBlessings.chernobog!.fronts).toEqual(['north']);
    const slavic = /Perun|Veles|Morana|Mokosh|Svarog|Dazhbog|Stribog|Svetovit|Jarilo|Lada|Rod\b/;
    for (const b of Object.values(data.difficulty.hordeBlessings)) expect(b.name).not.toMatch(slavic);
    expect(hordeBoons(data, 'baron', [])).toEqual({ attack: 0, defense: 0, nerve: 0, loot: 0 });
    const duke = hordeBoons(data, 'duke', ['tengri', 'boru']);
    expect(duke.attack).toBeCloseTo(0.4 + 0.15);
    expect(duke.defense).toBeCloseTo(0.4);
    expect(duke.loot).toBeCloseTo(0.3);
  });

  it('counts every unit by its attack, defense and health', () => {
    const w = data.difficulty.power.weights;
    const levy = data.units.units.axe_levy!;
    expect(unitPower(data, 'axe_levy')).toBeCloseTo(levy.attack * w.attack + levy.defense * w.defense + levy.health * w.health);
    expect(unitPower(data, 'nobody')).toBe(0);
  });

  it('grows the camps that rise after a wave with the group, never shrinks them', () => {
    const expected = 2 * data.difficulty.power.perPlayer * (1 + data.difficulty.power.growthPerWave * 3);
    expect(campFactor(data, 'baron', base)).toBe(1);
    expect(campFactor(data, 'baron', { ...base, armyPower: expected * 2 })).toBeCloseTo(1.5);
    expect(campFactor(data, 'baron', { ...base, villages: 40 })).toBe(data.difficulty.presets.baron.maxFactor);
  });

  it('sets how many camps rise and how hordes decide', () => {
    expect(campsPerWave(data, 'baron', 0.99)).toBe(1);
    expect(campsPerWave(data, 'viscount', 0.2)).toBe(2);
    expect(campsPerWave(data, 'viscount', 0.8)).toBe(1);
    expect(campsPerWave(data, 'count', 0.5)).toBe(2);
    const raze = { front: 'south' as const, waveIndex: 1, hordeNow: 60, hordeInitial: 80, helpNearby: 10, rampageLeftMs: 1e9, worldSpeed: 1 };
    expect(decideRaze(data, raze).choice).toBe('raid');
    expect(decideRaze(data, { ...raze, graceWaves: 0 }).choice).toBe('raze');
    expect(decideRaze(data, { ...raze, waveIndex: 5, thresholdOffset: 5 }).choice).toBe('raid');
  });
});

describe('quiet hours', () => {
  it('hold arrivals until the window ends, in the group\'s time', () => {
    // 21:30 UTC is 23:30 local (+2): inside 22:00–07:00, so 07:00 local = 05:00 UTC.
    expect(afterQuiet(quiet, new Date('2026-05-01T21:30:00Z')).toISOString()).toBe('2026-05-02T05:00:00.000Z');
    expect(afterQuiet(quiet, new Date('2026-05-02T03:15:00Z')).toISOString()).toBe('2026-05-02T05:00:00.000Z');
    const day = new Date('2026-05-02T10:00:00Z');
    expect(afterQuiet(quiet, day)).toBe(day);
    expect(afterQuiet(null, new Date('2026-05-01T21:30:00Z')).toISOString()).toBe('2026-05-01T21:30:00.000Z');
  });

  it('make the horde wait outside before its last step', () => {
    const world = { quietStart: quiet.start, quietEnd: quiet.end, quietUtcOffset: quiet.utcOffsetMinutes } as World;
    const spawnAt = new Date('2026-05-01T20:00:00Z');
    const march = { path: [{ q: 0, r: 0, atMs: 0 }, { q: 1, r: 0, atMs: 3_600_000 }, { q: 2, r: 0, atMs: 7_200_000 }], arrivesAt: new Date('2026-05-01T22:00:00Z') };
    const held = holdForQuiet(world, spawnAt, march);
    expect(held.arrivesAt.toISOString()).toBe('2026-05-02T05:00:00.000Z');
    expect(held.path.map((s) => s.atMs)).toEqual([0, 3_600_000, 9 * 3_600_000]);
    const free = { ...world, quietStart: null } as World;
    expect(holdForQuiet(free, spawnAt, march)).toBe(march);
  });
});

describe('the horde unit cap', () => {
  const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);

  it('is 20% above the army slots all the players could field', () => {
    // A at 100 of 200 slots and B at 200 of 200: the cap counts what they could field, 400.
    const village = (hall: number) => ({ state: { levels: { elder_hall: hall } } });
    const slots = slotCap(data, [village(9), village(9)]);
    expect(slots).toBe(2 * (data.units.armySlots.base + 9 * data.units.armySlots.perHallLevel));
    // Every level of a Barracks, Shooting Range or Stables adds 10 more.
    const armed = slotCap(data, [{ state: { levels: { elder_hall: 9, barracks: 5, shooting_range: 3, stables: 2 } } }]);
    expect(data.units.armySlots.perMilitaryLevel).toBe(10);
    expect(armed).toBe(data.units.armySlots.base + 9 * data.units.armySlots.perHallLevel + 10 * (5 + 3 + 2));
    expect(Math.round(data.horde.unitCap.perArmySlot * 400)).toBe(480);
  });

  it("keeps a bigger horde's power in better troops", () => {
    const big = composeWave(data, 'south', 20, 600, 7, 2);
    const power = hordePower(data, 'south', big);
    const capped = capHorde(data, 'south', big, 480);
    expect(total(capped)).toBe(480);
    expect(hordePower(data, 'south', capped)).toBeGreaterThanOrEqual(power);
    // Its troops are stronger, one for one.
    expect(hordePower(data, 'south', capped) / 480).toBeGreaterThan(power / total(big));
    // A horde within the cap is left as it is.
    expect(capHorde(data, 'south', { ...big }, 5000)).toEqual(big);
  });

  it("stops at the front's strongest troops", () => {
    const big = composeWave(data, 'north', 30, 100_000, 7, 4);
    const capped = capHorde(data, 'north', big, 100);
    expect(total(capped)).toBe(100);
    expect(hordePower(data, 'north', capped)).toBeLessThan(hordePower(data, 'north', big));
  });
});

