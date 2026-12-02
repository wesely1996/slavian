import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { mercyBonuses, mercyFor } from '../src/sim/mercy.js';

const data = loadGameData();
const m = data.events.blessings.mercy;
const start = new Date('2026-06-01T00:00:00Z');
const day = (n: number, speed = 1) => new Date(start.getTime() + (n * 24 * 3_600_000) / speed);

describe("Mokosh's mercy", () => {
  it('grows stronger and longer with every game day of the run, up to its caps', () => {
    expect(mercyFor(data, { startedAt: start, speed: 1 }, start)).toEqual({ power: m.basePower, hours: m.baseHours });
    expect(mercyFor(data, { startedAt: start, speed: 1 }, day(10))).toEqual({ power: m.basePower + 10 * m.powerPerDay, hours: m.baseHours + 10 * m.hoursPerDay });
    // Game days: at speed 2 a real day is two.
    expect(mercyFor(data, { startedAt: start, speed: 2 }, day(10, 2))).toEqual(mercyFor(data, { startedAt: start, speed: 1 }, day(10)));
    expect(mercyFor(data, { startedAt: start, speed: 1 }, day(400))).toEqual({ power: m.maxPower, hours: m.maxHours });
    expect(mercyFor(data, { startedAt: null, speed: 1 }, day(5))).toEqual({ power: m.basePower, hours: m.baseHours });
  });

  it('gives each of its effects times the power, and nothing without one', () => {
    const bonuses = mercyBonuses(data, 0.5);
    for (const [key, value] of Object.entries(m.effects)) expect(bonuses[key]).toBeCloseTo(value * 0.5);
    expect(mercyBonuses(data, null)).toEqual({});
  });
});
