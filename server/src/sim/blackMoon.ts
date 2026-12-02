// The Black Moon (bridge.json blackMoon): the run's deadline. `days` game
// days after the run starts Ritual Night begins whether or not the Ritual
// Arch stands; omens warn of it as it nears.
import type { GameData } from '../data/index.js';

const MS_PER_DAY = 86_400_000;

// When the Black Moon rises for a run started at `startedAt`. A run already
// under way at `now` when it came gets at least runningGraceDays more.
export function blackMoonDue(data: GameData, startedAt: Date, speed: number, now: Date): Date {
  const rules = data.bridge.blackMoon;
  const due = startedAt.getTime() + (rules.days * MS_PER_DAY) / speed;
  const grace = now.getTime() + (rules.runningGraceDays * MS_PER_DAY) / speed;
  return new Date(Math.max(due, startedAt.getTime() >= now.getTime() ? due : grace));
}

// When each omen comes: daysLeft game days before the Black Moon.
export function omenDue(blackMoonAt: Date, daysLeft: number, speed: number): Date {
  return new Date(blackMoonAt.getTime() - (daysLeft * MS_PER_DAY) / speed);
}

// How much bigger Ritual Night's hordes are for the stages still missing.
export function missingStageFactor(data: GameData, stagesStanding: number): number {
  const missing = Math.max(0, data.bridge.stages.length - stagesStanding);
  return 1 + data.bridge.blackMoon.perMissingStage * missing;
}
