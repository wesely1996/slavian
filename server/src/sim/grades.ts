// How a run is remembered (bridge.json oaths and grades): its grade, 0 for
// a defeat (a red stamp) to 3 (a crowned two-headed eagle), and the oaths
// it kept (a sword in the eagle's talons for each), from its chronicle.
import type { GameData } from '../data/index.js';
import type { Front } from './mapgen.js';

export type Oath = 'unbroken' | 'swift_bridge' | 'strongholds' | 'holy_ground';

// A moment of the run, kept for its epilogue and its grade.
export type Moment =
  | { kind: 'stage'; at: string; stage: number; name: string; day: number }
  | { kind: 'razed'; at: string; village: string; accountId: number | null }
  | { kind: 'stronghold'; at: string; front: string; accountId: number | null }
  | { kind: 'leader_slain'; at: string; front: string; name: string }
  | { kind: 'avatar_risen' | 'avatar_slain' | 'leshen_felled' | 'black_moon'; at: string };

export interface RunRecord {
  status: 'won' | 'lost';
  victory: 'full' | 'lesser' | null;
  speed: number;
  sanctity: number;
  lowestSanctity: number | null;
  ritualCalledAt: Date | null;
  blackMoonAt: Date | null;
  endedAt: Date;
  activeFronts: readonly Front[];
  oaths: readonly string[];
  chronicle: readonly Moment[];
}

export function runGrade(data: GameData, run: RunRecord): number {
  if (run.status === 'lost') return 0;
  const rules = data.bridge.grades;
  const archFirst = run.victory === 'full' && run.ritualCalledAt !== null && (run.blackMoonAt === null || run.ritualCalledAt < run.blackMoonAt);
  if (!archFirst || run.sanctity <= rules.sanctityAbove) return 1;
  const since = run.endedAt.getTime() - (rules.cleanDays * 86_400_000) / run.speed;
  const razedLate = run.chronicle.some((m) => m.kind === 'razed' && new Date(m.at).getTime() > since);
  return razedLate ? 2 : 3;
}

// The oaths a run kept: none if it was lost.
export function oathsKept(data: GameData, run: RunRecord): Oath[] {
  if (run.status !== 'won') return [];
  const kept: Oath[] = [];
  for (const oath of run.oaths as Oath[]) {
    if (oath === 'unbroken' && !run.chronicle.some((m) => m.kind === 'razed')) kept.push(oath);
    if (oath === 'swift_bridge' && run.chronicle.some((m) => m.kind === 'stage' && m.stage === data.bridge.stages.length && m.day < data.bridge.oaths.swiftDays)) kept.push(oath);
    if (oath === 'strongholds' && run.activeFronts.every((f) => run.chronicle.some((m) => m.kind === 'stronghold' && m.front === f))) kept.push(oath);
    if (oath === 'holy_ground' && (run.lowestSanctity === null || run.lowestSanctity >= data.horde.holyCity.sanctity)) kept.push(oath);
  }
  return kept;
}

// Oaths a group may swear: known ones, at most maxOaths, each once.
export function oathProblem(data: GameData, oaths: readonly string[]): string | null {
  if (new Set(oaths).size !== oaths.length) return 'Each oath is sworn once';
  if (oaths.length > data.bridge.oaths.maxOaths) return `At most ${data.bridge.oaths.maxOaths} oaths`;
  const unknown = oaths.find((o) => !(o in data.bridge.oaths.list));
  return unknown ? `Unknown oath "${unknown}"` : null;
}
