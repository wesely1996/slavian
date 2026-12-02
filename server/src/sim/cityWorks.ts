// The Holy City's works (horde.json holyCity.works): city walls, temple
// towers, the sacred fire and the guard hall, raised one level at a time
// from the vault once enough of the bridge stands.
import { CITY_WORKS, type CityWork, type GameData } from '../data/index.js';
import { mapResources, type Resources } from './resources.js';

export interface CityWorks {
  readonly levels?: Partial<Record<CityWork, number>>;
  // The level being raised, until when (ISO).
  readonly building?: { work: CityWork; level: number; until: string } | null;
}

export function workLevel(works: CityWorks, work: CityWork): number {
  return works.levels?.[work] ?? 0;
}

export function isCityWork(work: string): work is CityWork {
  return (CITY_WORKS as readonly string[]).includes(work);
}

// What a level costs (resources from the vault) and how long it takes (ms).
export function workCost(data: GameData, work: CityWork, level: number, speed: number): { cost: Resources; ms: number } {
  const def = data.horde.holyCity.works[work];
  const cost = mapResources((k) => Math.round(def.cost[k] * def.costGrowth ** (level - 1)));
  return { cost, ms: (def.hours * def.hoursGrowth ** (level - 1) * 3_600_000) / speed };
}

// The Holy City's guard with its hall.
export function guardWithHall(data: GameData, works: CityWorks, guard: Record<string, number>): Record<string, number> {
  const more = 1 + workLevel(works, 'hall') * data.horde.holyCity.works.hall.perLevel;
  return Object.fromEntries(Object.entries(guard).map(([unit, n]) => [unit, Math.round(n * more)]));
}

// How much better the city's defenders defend behind its walls.
export function cityWallsDefense(data: GameData, works: CityWorks): number {
  return workLevel(works, 'walls') * data.horde.holyCity.works.walls.perLevel;
}

// What the temple towers strike down of a horde coming for the city.
export function towerStrike(data: GameData, works: CityWorks, composition: Readonly<Record<string, number>>): Record<string, number> {
  const share = Math.min(0.5, workLevel(works, 'towers') * data.horde.holyCity.works.towers.perLevel);
  const killed: Record<string, number> = {};
  if (share <= 0) return killed;
  for (const [unit, n] of Object.entries(composition)) {
    const k = Math.floor(n * share);
    if (k > 0) killed[unit] = k;
  }
  return killed;
}
