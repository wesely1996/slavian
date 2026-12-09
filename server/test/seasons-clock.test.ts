// The seasons on the host's clock (sim/seasons.ts): at normal speed they
// turn at the host's midnight, a short first day making a long spring;
// faster worlds, and worlds from before the clock, turn them a game day
// from the run's start.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { longSpring, seasonAt } from '../src/sim/seasons.js';

const data = loadGameData();
const HOUR = 3_600_000;
const at = (iso: string) => new Date(iso);

describe('seasons on the host clock', () => {
  // Started at 15:30 in Belgrade in summer time (UTC+2).
  const world = { startedAt: at('2026-06-01T13:30:00Z'), speed: 1, clockUtcOffset: 120 };

  it('a short first day makes a long spring: the rest of it and all the next', () => {
    expect(longSpring(data, world)).toBe(true);
    expect(seasonAt(data, world, at('2026-06-02T20:00:00Z'))).toMatchObject({
      season: 'spring',
      day: 0,
      startsAt: world.startedAt,
      endsAt: at('2026-06-02T22:00:00Z'),
    });
  });

  it('then a season a day, turning at midnight', () => {
    expect(seasonAt(data, world, at('2026-06-02T22:00:00Z'))).toMatchObject({ season: 'summer', day: 1, startsAt: at('2026-06-02T22:00:00Z'), endsAt: at('2026-06-03T22:00:00Z') });
    expect(seasonAt(data, world, at('2026-06-04T03:00:00Z'))).toMatchObject({ season: 'autumn', day: 2 });
    expect(seasonAt(data, world, at('2026-06-05T21:00:00Z'))).toMatchObject({ season: 'winter', day: 3 });
    expect(seasonAt(data, world, at('2026-06-05T22:00:00Z'))).toMatchObject({ season: 'spring', day: 4 });
  });

  it('started at midnight, the first spring is a day like the rest', () => {
    const midnight = { startedAt: at('2026-06-01T22:00:00Z'), speed: 1, clockUtcOffset: 120 };
    expect(longSpring(data, midnight)).toBe(false);
    expect(seasonAt(data, midnight, midnight.startedAt).endsAt).toEqual(at('2026-06-02T22:00:00Z'));
    expect(seasonAt(data, midnight, at('2026-06-02T22:00:00Z')).season).toBe('summer');
  });

  it('west of Greenwich too', () => {
    // 20:00 in New York (UTC-4): spring until midnight the day after.
    const ny = { startedAt: at('2026-06-02T00:00:00Z'), speed: 1, clockUtcOffset: -240 };
    expect(seasonAt(data, ny, ny.startedAt).endsAt).toEqual(at('2026-06-03T04:00:00Z'));
  });

  it('a faster world turns a game day from the start, its days shorter, no long spring', () => {
    const fast = { ...world, speed: 2 };
    expect(longSpring(data, fast)).toBe(false);
    expect(seasonAt(data, fast, world.startedAt).endsAt).toEqual(new Date(world.startedAt.getTime() + 12 * HOUR));
    expect(seasonAt(data, fast, new Date(world.startedAt.getTime() + 13 * HOUR)).season).toBe('summer');
  });

  it('a world from before the clock turns a day from the start', () => {
    const old = { startedAt: world.startedAt, speed: 1, clockUtcOffset: null };
    expect(seasonAt(data, old, world.startedAt).endsAt).toEqual(new Date(world.startedAt.getTime() + 24 * HOUR));
    expect(seasonAt(data, old, new Date(world.startedAt.getTime() + 25 * HOUR)).season).toBe('summer');
  });
});
