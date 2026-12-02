// Mokosh's mercy (events.json blessings.mercy): a catch-up blessing for one
// player who joins a run under way, or is left with no village standing.
// The longer the run has gone on, the stronger it is and the longer it lasts.
import type { GameData } from '../data/index.js';

const DAY_MS = 24 * 3_600_000;

// How strong the mercy is and how long it lasts (game hours) for a player
// blessed at `at`: more for every game day of the run.
export function mercyFor(data: GameData, world: { startedAt: Date | null; speed: number }, at: Date): { power: number; hours: number } {
  const m = data.events.blessings.mercy;
  const days = world.startedAt ? Math.max(0, Math.floor(((at.getTime() - world.startedAt.getTime()) * world.speed) / DAY_MS)) : 0;
  return { power: Math.min(m.maxPower, m.basePower + m.powerPerDay * days), hours: Math.min(m.maxHours, m.baseHours + m.hoursPerDay * days) };
}

// What a mercy of `power` gives every village of its player: each effect
// times the power.
export function mercyBonuses(data: GameData, power: number | null): Record<string, number> {
  if (!power) return {};
  return Object.fromEntries(Object.entries(data.events.blessings.mercy.effects).map(([key, value]) => [key, value * power]));
}
