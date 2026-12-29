// Research effects: each finished tech adds its effects to its player's
// bonuses, which every one of their villages carries.
import type { GameData, ResearchData, UnitFamily } from '../data/index.js';
import { RuleError } from '../errors.js';
import { minutesBetween, type ResourceKind } from './resources.js';

export type Bonuses = Readonly<Record<string, number>>;
export const ACADEMY = 'academy';

// Effects of a set of finished techs, added up.
export function bonusesOf(data: GameData, techs: Iterable<string>): Record<string, number> {
  const bonuses: Record<string, number> = {};
  for (const tech of techs) {
    for (const [key, value] of Object.entries(data.research.techs[tech]?.effects ?? {})) {
      bonuses[key] = (bonuses[key] ?? 0) + value;
    }
  }
  return bonuses;
}

export function bonus(bonuses: Bonuses, key: string): number {
  return bonuses[key] ?? 0;
}

// Multiplier for producing `kind`.
export function productionFactor(bonuses: Bonuses, kind: ResourceKind): number {
  return 1 + bonus(bonuses, `production.${kind}`) + bonus(bonuses, 'production.all');
}

// Multiplier for a duration: never below a tenth.
export function timeFactor(bonuses: Bonuses, key: 'buildTime' | 'trainTime'): number {
  return Math.max(0.1, 1 + bonus(bonuses, key));
}

// Training time for `unit`: the general bonus and its own (trainTime.<unit>).
export function trainFactor(bonuses: Bonuses, unit: string): number {
  return Math.max(0.1, 1 + bonus(bonuses, 'trainTime') + bonus(bonuses, `trainTime.${unit}`));
}

export function attackFactor(bonuses: Bonuses, family: UnitFamily): number {
  return 1 + bonus(bonuses, `attack.${family}`) + bonus(bonuses, 'attack.all');
}

export function defenseFactor(bonuses: Bonuses, family: UnitFamily, home: boolean): number {
  return 1 + bonus(bonuses, `defense.${family}`) + bonus(bonuses, 'defense.all') + (home ? bonus(bonuses, 'homeDefense') : 0);
}

// Why a player can't start `tech` (null when they can).
export function researchProblem(
  data: GameData,
  tech: string,
  input: { academyLevel: number; done: ReadonlySet<string>; researching: boolean; scrolls?: ReadonlySet<string>; bridgeStages?: number },
): string | null {
  const def: ResearchData['techs'][string] | undefined = data.research.techs[tech];
  if (!def) return `Unknown tech "${tech}"`;
  if (input.done.has(tech)) return `${def.name} is already known`;
  if (input.researching) return "The group's scholars are busy; one tech at a time";
  if (def.requiresScroll && !input.scrolls?.has(def.requiresScroll)) {
    return `${def.name} needs the ${data.lore.scrolls[def.requiresScroll]?.name ?? def.requiresScroll} scroll`;
  }
  if (input.academyLevel < def.academyLevel) return `${def.name} needs an Academy of level ${def.academyLevel}`;
  if (def.bridgeStages && (input.bridgeStages ?? 0) < def.bridgeStages) return `${def.name} opens once ${def.bridgeStages} stages of the bridge stand`;
  const missing = def.requires.filter((t) => !input.done.has(t)).map((t) => data.research.techs[t]!.name);
  if (missing.length) return `${def.name} needs ${missing.join(' and ')} first`;
  return null;
}

export function researchMs(data: GameData, tech: string, worldSpeed: number, bonuses: Bonuses = {}): number {
  const def = data.research.techs[tech];
  if (!def) throw new RuleError(`Unknown tech "${tech}"`);
  return Math.round((def.seconds * 1000 * Math.max(0.1, 1 + bonus(bonuses, 'researchTime'))) / worldSpeed);
}

// Research needed to study `tech`, besides its cost in resources: more
// with every member after the first (their Academies bring in more too).
export function researchCost(data: GameData, tech: string, players = 1): number {
  const def = data.research.techs[tech];
  if (!def) throw new RuleError(`Unknown tech "${tech}"`);
  return Math.round(def.seconds * data.research.researchPerSecond * (1 + data.research.perPlayer * Math.max(0, players - 1)));
}

// The techs `goal` still needs, requirements first, the goal last ([]:
// known already).
export function researchPath(data: GameData, goal: string, known: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (tech: string) => {
    if (known.has(tech) || seen.has(tech) || !data.research.techs[tech]) return;
    seen.add(tech);
    for (const req of data.research.techs[tech]!.requires) visit(req);
    out.push(tech);
  };
  visit(goal);
  return out;
}

// The tech the group takes up next for its members' goals (null: none it
// can begin): the one on the most goals' paths that it can begin now, ties
// to the goal set first, then the lower Academy level. Shared requirements
// come first, so goals that meet are reached sooner together.
export function nextResearch(
  data: GameData,
  input: {
    goals: readonly { accountId: number; tech: string; setAt: Date }[];
    known: ReadonlySet<string>;
    academyLevel: number;
    scrolls: ReadonlySet<string>;
    bridgeStages: number;
  },
): { tech: string; accountId: number } | null {
  const goals = [...input.goals].sort((a, b) => a.setAt.getTime() - b.setAt.getTime() || a.accountId - b.accountId);
  const paths = goals.map((g) => ({ goal: g, path: researchPath(data, g.tech, input.known) }));
  const candidates = new Map<string, { count: number; first: number; accountId: number }>();
  paths.forEach(({ goal, path }, order) => {
    for (const tech of path) {
      const problem = researchProblem(data, tech, { academyLevel: input.academyLevel, done: input.known, researching: false, scrolls: input.scrolls, bridgeStages: input.bridgeStages });
      if (problem) continue;
      const c = candidates.get(tech);
      if (c) c.count += 1;
      else candidates.set(tech, { count: 1, first: order, accountId: goal.accountId });
    }
  });
  let best: { tech: string; count: number; first: number; level: number; accountId: number } | null = null;
  for (const [tech, c] of candidates) {
    const level = data.research.techs[tech]!.academyLevel;
    if (!best || c.count > best.count || (c.count === best.count && (c.first < best.first || (c.first === best.first && (level < best.level || (level === best.level && tech < best.tech)))))) {
      best = { tech, ...c, level };
    }
  }
  return best && { tech: best.tech, accountId: best.accountId };
}

// Research brought in by `at`: like the resource ledger, credited a
// minute's worth at every whole minute passed since it was settled.
export function researchPointsAt(points: { amount: number; settledAt: Date | null }, ratePerHour: number, at: Date): number {
  if (!points.settledAt) return points.amount;
  return points.amount + (ratePerHour * Math.max(0, minutesBetween(points.settledAt, at))) / 60;
}
