// Seasons (data/seasons.json): one game day each, in turn. A world at
// normal speed made with its host's clock (clockUtcOffset) turns them at the
// host's midnight. Its first spring is never shorter than a day: a run
// started after midnight has the rest of that day and the whole next one
// in spring (the long spring). A faster world (its days shorter), or one
// from before the clock, turns them a game day from the run's start. Spring changes nothing; summer doubles the grain, winter stops it,
// autumn toughens every soldier, and each season favours some fronts.
import type { GameData, Season } from '../data/index.js';
import type { Front } from './mapgen.js';
const MS_PER_HOUR = 3_600_000;

export interface SeasonAt {
  readonly season: Season;
  // Game days since the start (0 for the first).
  readonly day: number;
  readonly startsAt: Date;
  readonly endsAt: Date;
}

export function dayMs(data: GameData, worldSpeed: number): number {
  return (data.seasons.dayHours * MS_PER_HOUR) / worldSpeed;
}

export interface Calendar {
  readonly startedAt: Date | null;
  readonly speed: number;
  // The host's clock, minutes ahead of UTC (null: a world from before the
  // clock, its days counted from the run's start).
  readonly clockUtcOffset?: number | null;
}

// Whether the world's days are the host's: at normal speed, made with its clock.
export function onHostClock(world: Calendar): boolean {
  return world.clockUtcOffset != null && world.speed === 1;
}

// Whether the run began in a long spring: on the host's clock, started
// after midnight, its first day too short to be a season of its own.
export function longSpring(data: GameData, world: Calendar): boolean {
  return world.startedAt !== null && onHostClock(world) && dayZero(data, world, world.startedAt) < world.startedAt.getTime();
}

// When the run's first game day began: the host's midnight before the start,
// or the start itself in a world not on the host's clock.
export function dayZero(data: GameData, world: Calendar, start: Date): number {
  if (!onHostClock(world)) return start.getTime();
  const length = dayMs(data, world.speed);
  const local = start.getTime() + world.clockUtcOffset! * 60_000;
  return start.getTime() - (((local % length) + length) % length);
}

// The season at `at` in a world that started at `startedAt` (before the
// start: its first season).
export function seasonAt(data: GameData, world: Calendar, at: Date): SeasonAt {
  const start = world.startedAt ?? at;
  const length = dayMs(data, world.speed);
  const zero = dayZero(data, world, start);
  // The long spring: the short first day and the next are both day 0.
  const extra = longSpring(data, { ...world, startedAt: start }) ? 1 : 0;
  const day = Math.max(0, Math.floor((at.getTime() - zero) / length) - extra);
  const startsAt = day === 0 ? start : new Date(zero + (day + extra) * length);
  const endsAt = new Date(zero + (day + extra + 1) * length);
  return { season: data.seasons.order[day % data.seasons.order.length]!, day, startsAt, endsAt };
}

// What a season adds to every unit's defense in battle, as a factor.
export function seasonDefense(data: GameData, season: Season): number {
  return 1 + data.seasons.seasons[season].defense;
}

// The settlement bonus a season gives (added to the village's bonuses as
// `season.grain`; none in spring).
export function seasonBonuses(data: GameData, season: Season): Record<string, number> {
  const grain = data.seasons.seasons[season].grain;
  return grain === 0 ? {} : { 'season.grain': grain };
}

// How likely a front is to send a horde in `season`.
export function frontWeight(data: GameData, season: Season, front: Front): number {
  return data.seasons.seasons[season].fronts[front] ?? 1;
}
