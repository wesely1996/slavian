// A side that breaks in a field battle, or once the walls are down, is run
// down as it flees (battle.json rout): it loses a fifth of what it had left,
// all of it against more than ten times its power. A player's army flees to
// its owner's nearest village, else an ally's; the enemy's to their front's
// nearest standing settlement, else another front's.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadGameData } from '../src/data/index.js';
import { addToGarrison, insertEnemySettlement, listEnemySettlements, refugeOf, setSacked, type EnemySettlement } from '../src/db/enemySettlements.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { pickShelter } from '../src/scheduler/armies.js';
import { forcePower, playerStats, routLosses, total } from '../src/sim/battle.js';
import { hex } from '../src/sim/hex.js';
import { commandOf } from '../src/sim/lines.js';
import { raidBattle, siegeWallDefense, type RaidStage } from '../src/sim/raids.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const data = loadGameData();

describe('a side that breaks is run down', () => {
  it('loses a fifth of what it has left, each unit rounded', () => {
    expect(data.battle.rout).toEqual({ losses: 0.2, crushRatio: 10 });
    expect(routLosses(data, { spearman: 50, archer: 7, warrior: 2 }, 100, 300)).toEqual({ spearman: 10, archer: 1 });
  });

  it('none survive against more than ten times their power', () => {
    expect(routLosses(data, { spearman: 50, archer: 7 }, 100, 1001)).toEqual({ spearman: 50, archer: 7 });
    expect(routLosses(data, { spearman: 50, archer: 7 }, 100, 1000)).toEqual({ spearman: 10, archer: 1 });
  });

  it('weighs power as attack + defense times the count', () => {
    const stats = playerStats(data);
    const spear = data.units.units.spearman!;
    expect(forcePower({ spearman: 3 }, stats)).toBeCloseTo(3 * (stats('spearman').attack + stats('spearman').defense));
    expect(stats('spearman').attack).toBeCloseTo(spear.attack);
  });
});

const lines = { attacker: commandOf(data, []), defender: commandOf(data, []) };
const fight = (army: Record<string, number>, enemy: Record<string, number>, seed: number, wallDefense?: number) =>
  raidBattle(data, {
    army,
    armyStats: playerStats(data),
    armyStance: 'balanced',
    stage: { stage: 1, name: 'Camp', stronghold: false, field: null, enemy } satisfies RaidStage,
    front: 'south',
    seed,
    id: 1,
    lines,
    wallDefense,
  });

describe('a raid battle', () => {
  it('runs down an enemy that breaks in the field, none surviving a tenfold army', () => {
    const results = Array.from({ length: 10 }, (_, i) => fight({ spearman: 60 }, { zealot: 12, crossbowman: 4 }, i + 1));
    const routed = results.filter((r) => r.routed === 'defender');
    expect(routed.length).toBeGreaterThan(0);
    for (const r of routed) {
      expect(r.won).toBe(true);
      expect(r.rounds.at(-1)!.rout!.side).toBe('defender');
      // Ten times their power and more: nobody gets away.
      expect(total(r.enemyNow)).toBe(0);
    }
  });

  it('lets a fifth less of a closer enemy get away', () => {
    const results = Array.from({ length: 10 }, (_, i) => fight({ spearman: 25 }, { zealot: 12 }, i + 1));
    const escaped = results.filter((r) => r.routed === 'defender' && total(r.enemyNow) > 0);
    expect(escaped.length).toBeGreaterThan(0);
    for (const r of escaped) {
      const lost = r.rounds.at(-1)!.rout!.lost.zealot ?? 0;
      expect(lost).toBe(Math.round((total(r.enemyNow) + lost) * 0.2));
    }
  });

  it('runs down an army that breaks in the field', () => {
    const results = Array.from({ length: 20 }, (_, i) => fight({ spearman: 20 }, { zealot: 30, crossbowman: 10 }, i + 1));
    const routed = results.filter((r) => r.routed === 'attacker');
    expect(routed.length).toBeGreaterThan(0);
    for (const r of routed) {
      expect(r.won).toBe(false);
      const last = r.rounds.at(-1)!;
      expect(total(last.rout!.lost)).toBeGreaterThan(0);
      expect(last.attackerLeft).toBe(total(r.armyNow));
    }
  });

  it('does not rout a side that breaks behind standing walls', () => {
    const walls = siegeWallDefense(data, [{ tier: 2 }]);
    const results = Array.from({ length: 20 }, (_, i) => fight({ spearman: 80, archer: 30, warrior: 40 }, { zealot: 6, crossbowman: 3, sergeant_rider: 1 }, i + 1, walls));
    for (const r of results) {
      if (!r.rounds.some((x) => x.wallsFell)) expect(r.routed).toBeNull();
    }
    expect(results.some((r) => r.routed === null && r.won)).toBe(true);
  });
});

describe('where the routed flee', () => {
  const v = (id: number, owner: number, q: number) => ({ id, ownerAccountId: owner, q, r: 0 });
  it('an army to its owner\'s nearest village, its home or not, else an ally\'s', () => {
    expect(pickShelter([v(1, 7, 9), v(2, 7, 3), v(3, 8, 2)], 7, hex(2, 0))).toEqual({ village: v(2, 7, 3), own: true });
    expect(pickShelter([v(3, 8, 2), v(4, 9, 5)], 7, hex(2, 0))).toEqual({ village: v(3, 8, 2), own: false });
  });
  it('the enemy to their front\'s nearest standing settlement, else another front\'s', () => {
    const at = new Date('2026-06-01T00:00:00Z');
    const s = (id: number, front: string, q: number, sackedUntil: Date | null = null): EnemySettlement => ({
      id, front, kind: 'camp', band: 1, cell: hex(q, 0), status: 'standing', garrison: {}, foundedAt: at, sallyReadyAt: null, sackedUntil, championSlainAt: null,
    });
    const list = [s(1, 'south', 0), s(2, 'south', 6), s(3, 'south', 2, new Date('2026-06-02T00:00:00Z')), s(4, 'east', 1)];
    expect(refugeOf(list, 'south', hex(0, 0), at, 1)?.id).toBe(2);
    expect(refugeOf(list.filter((x) => x.id !== 2), 'south', hex(0, 0), at, 1)?.id).toBe(4);
    expect(refugeOf([s(1, 'south', 0)], 'south', hex(0, 0), at, 1)).toBeNull();
  });
});

describe.skipIf(!TEST_DATABASE_URL)('refugees in a settlement (postgres)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  beforeAll(async () => {
    ({ db, cleanup } = await createTestDb());
  });
  afterAll(async () => {
    await cleanup?.();
  });

  it('join its garrison, and are lost with it when it is sacked', async () => {
    const at = new Date('2026-06-01T00:00:00Z');
    const { rows } = await db.query<{ id: string }>("INSERT INTO worlds (name, seed) VALUES ('Rout', 1) RETURNING id");
    const worldId = Number(rows[0]!.id);
    await inTransaction(db, async (c) => {
      const id = await insertEnemySettlement(c, worldId, { front: 'south', kind: 'camp', band: 1, cell: hex(3, 0), foundedAt: at });
      await addToGarrison(c, id, { zealot: 4 });
      await addToGarrison(c, id, { zealot: 1, crossbowman: 2 });
      expect((await listEnemySettlements(c, worldId))[0]!.garrison).toEqual({ zealot: 5, crossbowman: 2 });
      await setSacked(c, id, new Date('2026-06-02T00:00:00Z'));
      expect((await listEnemySettlements(c, worldId))[0]!.garrison).toEqual({});
    });
  });
});
