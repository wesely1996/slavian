// Ritual Night and the end of a run (PLAN.md §10): when the last bridge
// stage stands, or the Black Moon rises first, Ritual Night is called. The
// group may choose its hour; then it is fought in three watches (bridge.json
// ritualNight.watches): at dusk a horde from every front, at midnight each
// front's leader at the head of its great host (the Avatar of Černobog with
// one, if it ever rose), at dawn a horde from every front whose great host
// still stands. The run is won when the dawn's hordes, and all before them,
// are done and the Holy City still stands, and lost when its Sanctity
// reaches 0.
import { z } from 'zod';
import { achieveAll } from './achievements.js';
import type { GameData } from '../data/index.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient, Db } from '../db/pool.js';
import { cancelScheduledWaves, insertWave, lastWave, ritualWavesLeft } from '../db/waves.js';
import { getWorld, listMembers, markRitual, markWon, moveRitual, quietWindow, setRitualWatch, setRunRecord, type Watch, type World } from '../db/worlds.js';
import { oathsKept, runGrade } from '../sim/grades.js';
import { afterQuiet, waveFactor } from '../sim/difficulty.js';
import { planWave, waveFronts, waveLevel } from '../sim/waves.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';
import { groupPower, waveContext, type WavePayload } from './waves.js';
import { recordRunEnd } from '../db/telemetry.js';
import { missingStageFactor } from '../sim/blackMoon.js';
import { worldStagesStanding } from '../db/bridges.js';
import { ForbiddenError, RuleError } from '../errors.js';
import type { Account } from '../db/accounts.js';
import type { SchedulerDeps } from './events.js';
import { withWorld } from './world.js';
const MS_PER_HOUR = 3_600_000;

const watchPayload = z.object({ watch: z.enum(['dusk', 'midnight', 'dawn']) });

async function tellEveryone(client: DbClient, world: World, title: string, body: string, at: Date, vars?: Record<string, string | number>): Promise<void> {
  for (const member of await listMembers(client, world.id)) {
    await tell(client, world, member.accountId, { kind: 'ritual', tier: 'push', title, body, ...(vars ? { vars } : {}) }, at);
  }
}

// The bridge is whole, or the Black Moon has risen (`blackMoon`): the waves
// still to come are cancelled, and the night begins delayHours later (after
// quiet hours), unless the group chooses another hour. Called once a run.
export async function callRitualNight(
  client: DbClient,
  data: GameData,
  world: World,
  at: Date,
  black: { blackMoon: boolean } = { blackMoon: false },
): Promise<void> {
  if (world.ritualAt) return;
  const rules = data.bridge.ritualNight;
  const startAt = afterQuiet(quietWindow(world), new Date(at.getTime() + (rules.delayHours * MS_PER_HOUR) / world.speed));
  await cancelScheduledWaves(client, world.id);
  await markRitual(client, world.id, startAt, at);
  await scheduleEvent(client, world.id, startAt, 'ritual_watch', { watch: 'dusk' });
  if (black.blackMoon) await tellEveryone(client, world, data.bridge.blackMoon.title, data.bridge.blackMoon.story, at);
  else await tellEveryone(client, world, 'Ritual Night', rules.story, at);
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// When the group may set Ritual Night to begin: from minLeadHours after
// `now` to chooseHours after it was called.
export function ritualWindow(data: GameData, world: World, now: Date): { earliest: Date; latest: Date } | null {
  if (world.ritualWatch !== 'called' || !world.ritualCalledAt) return null;
  const rules = data.bridge.ritualNight;
  return {
    earliest: new Date(now.getTime() + (rules.minLeadHours * MS_PER_HOUR) / world.speed),
    latest: new Date(world.ritualCalledAt.getTime() + (rules.chooseHours * MS_PER_HOUR) / world.speed),
  };
}

// A member sets the hour Ritual Night begins, so it falls when the group
// can be there.
export async function setRitualHourCommand(db: Db, deps: SchedulerDeps, input: { account: Account; worldId: number; at: Date; now: Date }): Promise<World> {
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    if (!(await listMembers(client, world.id)).some((m) => m.accountId === input.account.id)) throw new ForbiddenError('You are not in this world');
    const window = ritualWindow(deps.data, world, input.now);
    if (!window || world.status !== 'running') throw new RuleError('Ritual Night has no hour to choose now');
    if (input.at < window.earliest) throw new RuleError('Too soon: give everyone time to get ready');
    if (input.at > window.latest) throw new RuleError('Too late: the rite cannot wait that long');
    await moveRitual(client, world.id, input.at);
    // The old dusk goes stale (its hour no longer matches).
    await scheduleEvent(client, world.id, input.at, 'ritual_watch', { watch: 'dusk' });
    const hours = Math.max(1, Math.round((input.at.getTime() - input.now.getTime()) / MS_PER_HOUR));
    await tellEveryone(client, world, 'The hour of the rite is set', '{player} has set the hour: Ritual Night begins in about {hours} hours.', input.now, { player: input.account.displayName, hours });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return getWorld(client, world.id);
  });
}

// Did the Avatar of Černobog ever rise in this run? Its front, if so.
async function avatarFront(client: DbClient, worldId: number): Promise<string | null> {
  const { rows } = await client.query<{ front: string }>(
    "SELECT front FROM waves WHERE world_id = $1 AND errand->>'kind' = 'avatar' ORDER BY id LIMIT 1",
    [worldId],
  );
  return rows[0]?.front ?? null;
}

// Is the front's great host broken (beaten before dawn)?
async function greatHostBroken(client: DbClient, worldId: number, front: string): Promise<boolean> {
  const { rows } = await client.query<{ status: string }>(
    "SELECT status FROM waves WHERE world_id = $1 AND ritual AND watch = 'midnight' AND front = $2 ORDER BY id DESC LIMIT 1",
    [worldId, front],
  );
  return rows[0] ? ['defeated', 'dispersed'].includes(rows[0].status) : false;
}

// A watch comes: a horde from every front (at dawn, only those whose great
// host still stands), each sizeFactor times the usual, bigger still for the
// stages missing; the next watch, or the checks for the end, after it.
async function sendWatch(client: DbClient, data: GameData, world: World, watch: Watch, at: Date): Promise<void> {
  const rules = data.bridge.ritualNight;
  const def = rules.watches[watch];
  const ctx = await waveContext(client, world);
  const missing = missingStageFactor(data, await worldStagesStanding(client, world.id));
  const avatar = watch === 'midnight' ? await avatarFront(client, world.id) : null;
  let index = ((await lastWave(client, world.id))?.index ?? -1) + 1;
  const broken: string[] = [];
  for (const front of waveFronts(data, world.activeFronts)) {
    if (watch === 'dawn' && (await greatHostBroken(client, world.id, front))) {
      broken.push(front);
      continue;
    }
    const sizeFactor = waveFactor(data, world.difficulty, await groupPower(client, data, world, waveLevel(data, ctx, at))) * def.sizeFactor * missing;
    let planned = planWave(data, { ...ctx, sizeFactor }, index++, null, front, at);
    // The Avatar's last walk: at the head of its front's great host.
    if (avatar === front) planned = { ...planned, composition: { ...planned.composition, [data.events.kinds.ritual.avatar]: 1 } };
    const wave = await insertWave(client, world.id, planned, true, null, null, watch);
    const payload: WavePayload = { waveId: wave.id };
    await scheduleEvent(client, world.id, at, 'wave_spawn', payload);
  }
  await setRitualWatch(client, world.id, watch);
  const start = world.ritualAt ?? at;
  if (watch === 'dusk') {
    await scheduleEvent(client, world.id, new Date(start.getTime() + (rules.watches.midnight.atHours * MS_PER_HOUR) / world.speed), 'ritual_watch', { watch: 'midnight' });
    await scheduleEvent(client, world.id, new Date(at.getTime() + (rules.checkHours * MS_PER_HOUR) / world.speed), 'ritual_check', {});
  } else if (watch === 'midnight') {
    await scheduleEvent(client, world.id, new Date(start.getTime() + (rules.watches.dawn.atHours * MS_PER_HOUR) / world.speed), 'ritual_watch', { watch: 'dawn' });
  }
  await tellEveryone(client, world, def.title, def.story, at);
  if (avatar) {
    await tellEveryone(client, world, 'The Avatar walks again', 'The Black God remembers the flesh it wore. The Avatar of Černobog walks at the head of the {front} great host.', at, { front: avatar });
  }
  if (broken.length) {
    await tellEveryone(client, world, 'Broken before dawn', 'The great host of the {fronts} was broken in the night: nothing more comes from there.', at, { fronts: broken.join(', ') });
  }
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// The run is over: how it is remembered (sim/grades.ts), its grade and the
// oaths it kept.
export async function recordRun(client: DbClient, data: GameData, worldId: number): Promise<void> {
  const world = await getWorld(client, worldId);
  if (world.status !== 'won' && world.status !== 'lost') return;
  const run = {
    status: world.status,
    victory: world.victory,
    speed: world.speed,
    sanctity: world.sanctity,
    lowestSanctity: world.lowestSanctity,
    ritualCalledAt: world.ritualCalledAt,
    blackMoonAt: world.blackMoonAt,
    endedAt: world.endedAt ?? new Date(),
    activeFronts: world.activeFronts,
    oaths: world.oaths,
    chronicle: world.chronicle,
  };
  await setRunRecord(client, world.id, runGrade(data, run), oathsKept(data, run));
}

// The Holy City has fallen; `cause` is the front of the horde that took it.
export async function runLost(client: DbClient, data: GameData, world: World, at: Date, cause: string | null = null): Promise<void> {
  await recordRun(client, data, world.id);
  await recordRunEnd(client, world.id, at, cause);
  const { title, story } = data.bridge.endings.lost;
  await tellEveryone(client, world, title, story, at);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

export const ritualHandlers: HandlerRegistry = {
  async ritual_watch({ client, data }, event) {
    const world = await getWorld(client, event.worldId);
    if (world.status !== 'running') return;
    const { watch } = watchPayload.parse(event.payload);
    // Dusk comes at the hour chosen (an earlier choice goes stale), once.
    if (watch === 'dusk' && (world.ritualWatch !== 'called' || world.ritualAt?.getTime() !== event.dueAt.getTime())) return;
    if (watch === 'midnight' && world.ritualWatch !== 'dusk') return;
    if (watch === 'dawn' && world.ritualWatch !== 'midnight') return;
    await sendWatch(client, data, world, watch, event.dueAt);
  },

  // Until Ritual Night's last horde is done; then, if the city stands, the run is won.
  async ritual_check({ client, data }, event) {
    const world = await getWorld(client, event.worldId);
    if (world.status !== 'running') return;
    // Not over before the dawn watch has come (a night from before the
    // watches is one volley).
    if ((world.ritualWatch !== null && world.ritualWatch !== 'dawn') || (await ritualWavesLeft(client, world.id)) > 0) {
      const next = new Date(event.dueAt.getTime() + (data.bridge.ritualNight.checkHours * MS_PER_HOUR) / world.speed);
      await scheduleEvent(client, world.id, next, 'ritual_check', {});
      return;
    }
    // With the Arch standing the full victory; without it (the Black Moon
    // came first) the lesser.
    const victory = (await worldStagesStanding(client, world.id)) >= data.bridge.stages.length ? 'full' : 'lesser';
    await markWon(client, world.id, event.dueAt, victory);
    await recordRun(client, data, world.id);
    await recordRunEnd(client, world.id, event.dueAt);
    const { title, story } = victory === 'full' ? data.bridge.endings.won : data.bridge.endings.lesser;
    await tellEveryone(client, world, title, story, event.dueAt);
    await achieveAll(client, data, world, 'victory', event.dueAt);
    // And the run's title: won as a Baron, a Viscount…
    await achieveAll(client, data, world, `title_${world.difficulty}`, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },
};
