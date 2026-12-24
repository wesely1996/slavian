// Retaliation hordes (raids.json retaliation): a raid into a front's lands
// that won a battle draws a horde of that front, setting out with the next
// horde due far enough ahead, against the village the raid came from.
import type { GameData } from '../data/index.js';
import type { Army } from '../db/armies.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, loadVillage } from '../db/villages.js';
import { endWave, insertWave, loadWave, setRetaliation, setWaveHatred, type Wave, type WaveErrand } from '../db/waves.js';
import { getWorld, listMembers, type World } from '../db/worlds.js';
import { waveStance } from '../sim/battle.js';
import type { Front } from '../sim/mapgen.js';
import { armyPower, hitsPower, hordeOfPower, retaliationHits, retaliationShare } from '../sim/retaliation.js';
import { drawBlessings } from '../sim/difficulty.js';
import { rngFor, threatOf } from '../sim/waves.js';
import { lastingHatred } from './blessings.js';
import { scheduleEvent } from './events.js';
import { tell } from './notices.js';

const MS_PER_HOUR = 3_600_000;

// The front's hatred a retaliation is sized by: what it holds now, and what
// it keeps for good.
function frontHatred(data: GameData, world: World, front: Front): number {
  return (world.hatred[front] ?? 0) + lastingHatred(data, world, front);
}

// The horde a retaliation sets out with: the first (not a band, not on an
// errand, not Ritual Night's) due to set out at least leadHours from `at`.
async function hordeToJoin(client: DbClient, data: GameData, world: World, at: Date): Promise<Wave | null> {
  const from = new Date(at.getTime() + (data.raids.retaliation.leadHours * MS_PER_HOUR) / world.speed);
  const { rows } = await client.query<{ id: number }>(
    `SELECT id FROM waves WHERE world_id = $1 AND status = 'scheduled' AND band_of IS NULL AND errand IS NULL AND NOT ritual AND spawn_at >= $2
     ORDER BY spawn_at, id LIMIT 1`,
    [world.id, from],
  );
  return rows[0] ? loadWave(client, rows[0].id) : null;
}

async function troopsFor(client: DbClient, data: GameData, world: World, front: Front, index: number, power: number, hatred: number) {
  const players = (await listMembers(client, world.id)).length;
  const composition = hordeOfPower(data, front, index, world.seed, players, power * retaliationShare(data, hatred));
  return { composition, threat: threatOf(data, composition) };
}

// A raid turns for home: if it won a battle (and isn't a strike on a
// gathering horde), its front will strike back, once. Several raids on the
// same village before that horde sets out make one retaliation.
export async function provokeRetaliation(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<void> {
  const raid = army.raid;
  if (!raid || raid.waveId !== undefined || raid.retaliated || army.ownerAccountId === null) return;
  // Each battle won may call it down (raids.json retaliation chanceStep).
  const hits = retaliationHits(data, raid.battles, raid.expedition !== undefined || raid.depth >= data.raids.maxDepth, rngFor(world.seed, army.id, 0x7e7a));
  const power = hitsPower(data, raid.power ?? armyPower(data, army.units), hits);
  if (power <= 0) return;
  const parent = await hordeToJoin(client, data, world, at);
  if (!parent) return;
  const front = raid.front as Front;
  const target = army.homeVillageId;
  world = await getWorld(client, world.id);
  const { rows } = await client.query<{ id: number }>(
    `SELECT id FROM waves WHERE world_id = $1 AND band_of = $2 AND front = $3 AND status = 'scheduled'
       AND errand->>'kind' = 'retaliation' AND (errand->>'target')::bigint = $4 ORDER BY id LIMIT 1`,
    [world.id, parent.id, front, target],
  );
  const hatred = frontHatred(data, world, front);
  if (rows[0]) {
    const wave = await loadWave(client, rows[0].id);
    const errand: WaveErrand = { ...wave.errand!, power: (wave.errand!.power ?? 0) + power };
    const { composition, threat } = await troopsFor(client, data, world, front, parent.index, errand.power!, hatred);
    await setRetaliation(client, wave.id, errand, composition, threat);
  } else {
    const { composition, threat } = await troopsFor(client, data, world, front, parent.index, power, hatred);
    const errand: WaveErrand = { kind: 'retaliation', target, raider: army.ownerAccountId, power };
    const wave = await insertWave(
      client,
      world.id,
      { index: parent.index, front, spawnAt: parent.spawnAt, composition, threat, stance: waveStance(data, front, world.seed, parent.index), blessings: drawBlessings(data, world.difficulty, front, rngFor(world.seed, parent.index, 0xb1e5)) },
      false,
      parent.id,
      errand,
    );
    await scheduleEvent(client, world.id, parent.spawnAt, 'wave_spawn', { waveId: wave.id });
  }
  const home = await loadVillage(client, target).catch(() => null);
  await tell(client, world, army.ownerAccountId, {
    kind: 'event',
    tier: 'push',
    title: 'The {faction} will strike back',
    body: 'Your raid will be avenged: a horde of the {faction} sets out with the next horde against {village}.',
    vars: { faction: data.enemies.fronts[front]?.faction ?? front, village: home?.name ?? '' },
  }, at);
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// A retaliation horde about to set out: it waits for the horde it goes
// with (put off since), goes for another of the raider's villages if its
// own is gone, and is made again from the front's hatred now. Returns it,
// or null when it isn't setting out now.
export async function readyRetaliation(client: DbClient, data: GameData, world: World, wave: Wave, at: Date): Promise<Wave | null> {
  const errand = wave.errand!;
  // A band of the old kind (before retaliation hordes) goes as it was.
  if (errand.power === undefined) return wave;
  const parent = wave.bandOf !== null ? await loadWave(client, wave.bandOf).catch(() => null) : null;
  if (parent && parent.status === 'scheduled' && parent.spawnAt.getTime() > at.getTime()) {
    await client.query('UPDATE waves SET spawn_at = $2 WHERE id = $1', [wave.id, parent.spawnAt]);
    await scheduleEvent(client, world.id, parent.spawnAt, 'wave_spawn', { waveId: wave.id });
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
    return null;
  }
  let village = errand.target !== null ? await loadVillage(client, errand.target).catch(() => null) : null;
  if (!village || village.ruin || village.ownerAccountId !== errand.raider) {
    village = (await listVillages(client, world.id)).filter((v) => !v.ruin && v.ownerAccountId === errand.raider).sort((a, b) => a.id - b.id)[0] ?? null;
  }
  if (!village) {
    await endWave(client, wave.id, 'dispersed', at);
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
    return null;
  }
  // It sets out now (its horde may have set out sooner than first planned).
  if (wave.spawnAt.getTime() !== at.getTime()) await client.query('UPDATE waves SET spawn_at = $2 WHERE id = $1', [wave.id, at]);
  world = await getWorld(client, world.id);
  // The horde it goes with may already have taken its front's hatred.
  const hatred = parent && parent.front === wave.front && parent.status !== 'scheduled' ? parent.hatred : frontHatred(data, world, wave.front);
  const { composition, threat } = await troopsFor(client, data, world, wave.front, wave.index, errand.power, hatred);
  await setRetaliation(client, wave.id, { ...errand, target: village.id }, composition, threat);
  await setWaveHatred(client, wave.id, lastingHatred(data, world, wave.front));
  return loadWave(client, wave.id);
}

// A horde sets out: the retaliations going with it set out now too.
export async function sendRetaliationsWith(client: DbClient, world: World, waveId: number, at: Date): Promise<void> {
  const { rows } = await client.query<{ id: number }>(
    `SELECT id FROM waves WHERE band_of = $1 AND status = 'scheduled' AND errand->>'kind' = 'retaliation' AND spawn_at > $2 ORDER BY id`,
    [waveId, at],
  );
  for (const r of rows) await scheduleEvent(client, world.id, at, 'wave_spawn', { waveId: r.id });
}

// Whether a horde is a retaliation, keeping to its own road after a battle
// it fought beside another horde.
export function isRetaliation(wave: Pick<Wave, 'errand'>): boolean {
  return wave.errand?.kind === 'retaliation' && wave.errand.power !== undefined;
}
