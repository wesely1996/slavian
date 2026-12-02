// Notoriety in PvP worlds (armies.json pvp.notoriety): what a player's
// notoriety costs them. The scheduler (scheduler/pvp.ts) raises it with
// every attack on another player and lets it fade.
import type { GameData } from '../data/index.js';

// What notoriety does to a player's bonuses: their Markets give less.
export function notorietyBonuses(data: GameData, notoriety: number): Record<string, number> {
  if (notoriety <= 0) return {};
  const n = data.armies.pvp.notoriety;
  return { marketRate: -Math.min(n.marketMax, n.marketPerPoint * notoriety) };
}

// Whether other players' settlements refuse a player's merchants.
export function merchantsRefused(data: GameData, notoriety: number): boolean {
  return notoriety >= data.armies.pvp.notoriety.merchantsRefusedAt;
}

// How much cheaper (road cost) a horde counts each village of a player.
export function hordeLure(data: GameData, notoriety: number): number {
  return Math.max(0, notoriety) * data.armies.pvp.notoriety.hordeLurePerPoint;
}
