import type { LineState, Move, SideId } from '../sim/lines.js';
import type { Afflictions } from '../sim/battle.js';
import type { Stance } from '../data/index.js';
import { NotFoundError } from '../errors.js';
import type { Resources } from '../sim/resources.js';
import type { Units } from '../sim/training.js';
import type { DbClient } from './pool.js';

// An army storming a camp ends 'cleared' or 'repelled'.
export type BattleStatus = 'ongoing' | 'defended' | 'raided' | 'cleared' | 'repelled';

export interface RoundLog {
  round: number;
  at: string;
  // A maneuver made this round, a breakthrough (battle.json lines).
  maneuver?: { by: SideId; kind: Move };
  breakthrough?: { by: SideId; kind: Move };
  attackerLosses: Record<string, number>;
  defenderLosses: Record<string, number>;
  attackerLeft: number;
  defenderLeft: number;
  // Armies that fought for the first time this round, with their bonus
  // (and stance).
  // (`hammer`: the bonus is for pinning the horde against standing walls).
  joined?: { armyId: number; villageId: number; orders: string; units: Record<string, number>; bonus: number; stance?: string; hammer?: boolean }[];
  // Armies that broke this round and fell back home, and whether the home
  // force (garrison, guard) broke.
  broke?: { armyId: number; villageId: number; stance: string; units: Record<string, number> }[];
  homeBroke?: boolean;
  // At walls: what is left of them after the round, whether it fell this
  // round, and the engines the ballistae smashed (also in attackerLosses).
  wallLeft?: number;
  breach?: boolean;
  // Field engines (walls.json fieldEngines): the rough engines the besieger
  // built this round, or has working, and how many stood aside for them.
  engines?: { built: number; aside: number };
  // A siege's last round run out: the enemy's walls fell and a field battle
  // followed with those left (sim/raids.ts raidBattle).
  wallsFell?: boolean;
  // The side that broke in a field battle (or once the walls were down) and
  // what it lost as it fled (battle.json rout), on top of the round's losses.
  rout?: { side: SideId; lost: Record<string, number> };
  // At a fort: the ring (0 inner, 2 outer) the horde battered this round.
  ring?: number;
  smashed?: Record<string, number>;
  // The share of the horde's fighters its climbers carried over the walls.
  over?: number;
  // The horde was still building its engines before the walls: only the
  // archers of both sides shot (and an army falling on the horde's back).
  volley?: boolean;
  // The garrison left its walls this round to fight in the open.
  sally?: boolean;
  // The village's own garrison's part of defenderLosses, when armies fought
  // beside it.
  garrisonLosses?: Record<string, number>;
  // A village that held: the garrison's fallen its hospital saved.
  healed?: Record<string, number>;
}

// What the ground gave the defenders of a field battle; at the Holy City,
// its guard (what is left of it). At a village's walls: their level and
// integrity (what is left, and in full), and the engines the horde built
// on site before its assault (sim/walls.ts).
export interface BattleSetup {
  // Hordes fighting beside the battle's own that keep to their own roads
  // after it (retaliation hordes): each and the troops it brought.
  joined?: { waveId: number; units: Record<string, number> }[];
  // Another player's attack (armies.json pvp): who attacked, with which army, to raze.
  pvp?: { attackerAccountId: number | null; armyId: number; raze: boolean };
  ambush?: boolean;
  // The horde's scouts found the ambush (sim/enemyForces.ts).
  ambushFound?: boolean;
  choke?: boolean;
  fort?: boolean;
  holyCity?: boolean;
  guard?: Record<string, number>;
  // The Holy City's works: how much better its defenders defend behind its
  // walls, and what its temple towers struck down before the battle.
  cityWalls?: number;
  towersStruck?: Record<string, number>;
  // The walls (and the level of the moat before them) and what is left of them.
  wall?: { level: number; integrity: number; max: number; moat?: number };
  siege?: { engine: string; count: number; readyAt: string };
  // Rough engines the horde built at the walls in its first assault round
  // (walls.json fieldEngines), and that round.
  fieldEngines?: { count: number; round: number };
  // Rounds shot while the horde built its engines: they don't count
  // against the battle's length.
  volleys?: number;
  // The defenders charged out: the walls play no part any more.
  sally?: boolean;
  // A battle of a raid beyond the map's edge: the front, the field (or stronghold) and the stage.
  raid?: { front: string; name: string; stronghold: boolean; stage: number; strike?: boolean; band?: boolean; siege?: boolean };
  // The horde crossed a river into the fight.
  river?: boolean;
  // The horde came off a temporary bridge or out of a lake it swam
  // (sim/crossing.ts): that much weaker in attack and defense until then.
  crossing?: { weakness: number; until: string };
  // The defense a wagon fort gives the holders (sim/field.ts).
  wagonFort?: number;
  // The home force (a village's garrison, the Holy City's guard): what it
  // started with, and whether it has broken (it fights no more).
  home?: { initial: Record<string, number>; broken?: boolean };
  // What burns and poisons each side carries into the next round
  // (battle.json afflictions), while anything does.
  afflictions?: Afflictions;
  // The battle lines' state: a maneuver under way, a breakthrough.
  lines?: LineState;
  // A fort's battle (forts.json): the fort, and its wall rings the horde
  // meets, outer to inner, with what is left of each.
  fortId?: number;
  // Ring 3: a gatehouse on an edge of the fort's hex (sim/edgeWalls.ts
  // GATE_RING), at its tier, along a|b.
  rings?: { ring: number; integrity: number; max: number; tier?: number; edge?: { aq: number; ar: number; bq: number; br: number; side?: 0 | 1 | 2 } }[];
}

// What a horde that won decided to do (see sim/horde.ts).
export interface BattleDecision {
  choice: 'raid' | 'raze';
  reasons: string[];
}

export interface Battle {
  id: number;
  worldId: number;
  // null: an army storming a camp (campId) or a site's guardians (siteId).
  waveId: number | null;
  campId: number | null;
  siteId: number | null;
  // null: a field battle at (q, r).
  villageId: number | null;
  q: number;
  r: number;
  setup: BattleSetup;
  status: BattleStatus;
  round: number;
  attackerStance: Stance;
  attackerInitial: Units;
  defenderInitial: Units;
  rounds: RoundLog[];
  loot: Resources | null;
  decision: BattleDecision | null;
  startedAt: Date;
  endedAt: Date | null;
}

interface BattleRow {
  id: number;
  world_id: number;
  wave_id: number | null;
  camp_id: number | null;
  site_id: number | null;
  village_id: number | null;
  q: number;
  r: number;
  setup: BattleSetup;
  status: BattleStatus;
  round: number;
  attacker_stance: Stance;
  attacker_initial: Units;
  defender_initial: Units;
  rounds: RoundLog[];
  loot: Resources | null;
  decision: BattleDecision | null;
  started_at: Date;
  ended_at: Date | null;
}

function fromRow(row: BattleRow): Battle {
  return {
    id: row.id,
    worldId: row.world_id,
    waveId: row.wave_id,
    campId: row.camp_id,
    siteId: row.site_id,
    villageId: row.village_id,
    q: row.q,
    r: row.r,
    setup: row.setup,
    status: row.status,
    round: row.round,
    attackerStance: row.attacker_stance,
    attackerInitial: row.attacker_initial,
    defenderInitial: row.defender_initial,
    rounds: row.rounds,
    loot: row.loot,
    decision: row.decision,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  };
}

export async function insertBattle(
  client: DbClient,
  battle: Pick<Battle, 'worldId' | 'waveId' | 'villageId' | 'q' | 'r' | 'attackerStance' | 'attackerInitial' | 'defenderInitial' | 'startedAt'> &
    Partial<Pick<Battle, 'setup' | 'campId' | 'siteId'>>,
): Promise<Battle> {
  const { rows } = await client.query<BattleRow>(
    `INSERT INTO battles (world_id, wave_id, village_id, q, r, setup, attacker_stance, attacker_initial, defender_initial, started_at, camp_id, site_id)
     VALUES ($1, $2, $3, $8, $9, $10, $4, $5, $6, $7, $11, $12) RETURNING *`,
    [
      battle.worldId,
      battle.waveId,
      battle.villageId,
      battle.attackerStance,
      JSON.stringify(battle.attackerInitial),
      JSON.stringify(battle.defenderInitial),
      battle.startedAt,
      battle.q,
      battle.r,
      JSON.stringify(battle.setup ?? {}),
      battle.campId ?? null,
      battle.siteId ?? null,
    ],
  );
  return fromRow(rows[0]!);
}

export async function loadBattle(client: DbClient, id: number): Promise<Battle> {
  const { rows } = await client.query<BattleRow>('SELECT * FROM battles WHERE id = $1', [id]);
  if (!rows[0]) throw new NotFoundError(`Battle ${id} not found`);
  return fromRow(rows[0]);
}

export async function recordRound(
  client: DbClient,
  id: number,
  log: RoundLog,
  end: { status: Exclude<BattleStatus, 'ongoing'>; at: Date; loot: Resources | null } | null,
): Promise<void> {
  await client.query(
    `UPDATE battles SET round = $2, rounds = rounds || $3::jsonb, status = $4, ended_at = $5, loot = $6 WHERE id = $1`,
    [
      id,
      log.round,
      JSON.stringify([log]),
      end?.status ?? 'ongoing',
      end?.at ?? null,
      end?.loot ? JSON.stringify(end.loot) : null,
    ],
  );
}

// Ongoing battles and the most recent finished ones, newest first.
export async function listRecentBattles(client: DbClient, worldId: number, limit = 10): Promise<Battle[]> {
  const { rows } = await client.query<BattleRow>(
    `SELECT * FROM battles WHERE world_id = $1
     ORDER BY (status = 'ongoing') DESC, started_at DESC, id DESC LIMIT $2`,
    [worldId, limit],
  );
  return rows.map(fromRow);
}

// An army joined: its troops count towards the defenders' starting strength.
export async function addDefenders(client: DbClient, id: number, units: Units): Promise<void> {
  const battle = await loadBattle(client, id);
  const sum: Record<string, number> = { ...battle.defenderInitial };
  for (const [unit, n] of Object.entries(units)) sum[unit] = (sum[unit] ?? 0) + n;
  await client.query('UPDATE battles SET defender_initial = $2 WHERE id = $1', [id, JSON.stringify(sum)]);
}

// A horde joined: its troops count towards the attackers' starting strength.
export async function addAttackers(client: DbClient, id: number, units: Units): Promise<void> {
  const battle = await loadBattle(client, id);
  const sum: Record<string, number> = { ...battle.attackerInitial };
  for (const [unit, n] of Object.entries(units)) sum[unit] = (sum[unit] ?? 0) + n;
  await client.query('UPDATE battles SET attacker_initial = $2 WHERE id = $1', [id, JSON.stringify(sum)]);
}

export async function setDecision(client: DbClient, id: number, decision: BattleDecision): Promise<void> {
  await client.query('UPDATE battles SET decision = $2 WHERE id = $1', [id, JSON.stringify(decision)]);
}

// The battle a horde is fighting at a village right now (null: none).
export async function ongoingBattleAt(client: DbClient, villageId: number): Promise<Battle | null> {
  const { rows } = await client.query<{ id: number }>(
    "SELECT id FROM battles WHERE village_id = $1 AND status = 'ongoing' AND wave_id IS NOT NULL ORDER BY id LIMIT 1",
    [villageId],
  );
  return rows[0] ? loadBattle(client, rows[0].id) : null;
}

export async function saveSetup(client: DbClient, id: number, setup: BattleSetup): Promise<void> {
  await client.query('UPDATE battles SET setup = $2 WHERE id = $1', [id, JSON.stringify(setup)]);
}
