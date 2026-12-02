// The run's patron (events.json blessings.patrons): one god drawn by the
// world's seed when the run starts, whose effects every member's villages
// take for the whole run.
import type { GameData } from '../data/index.js';
import { createRng } from './rng.js';

export function drawPatron(data: GameData, seed: number): string | null {
  const ids = Object.keys(data.events.blessings.patrons).sort();
  const rng = createRng((seed ^ 0x9a7e0) >>> 0);
  return ids[Math.floor(rng() * ids.length)] ?? null;
}

export function patronBonuses(data: GameData, patron: string | null): Record<string, number> {
  return patron ? { ...(data.events.blessings.patrons[patron]?.effects ?? {}) } : {};
}
