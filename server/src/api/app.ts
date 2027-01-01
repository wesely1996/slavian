import { pastRuns } from '../db/runHistory.js';
import { oathProblem } from '../sim/grades.js';
import { setRitualHourCommand } from '../scheduler/ritual.js';
import { buildWorkCommand } from '../scheduler/cityWorks.js';
import { markSeen } from '../scheduler/caretaker.js';
import { withWorld } from '../scheduler/world.js';
import { cancelSmithingCommand, startSmithingCommand } from '../commands/smithing.js';
import { cancelQueuedResearchCommand, giveResearchEmberCommand, queueResearchCommand, setResearchGoalCommand, setResearchShareCommand } from '../commands/research.js';
import { releaseFromEnv } from '../push/announce.js';
import { cancelBountyCommand, postBountyCommand, takeBountyCommand } from '../commands/bounties.js';
import websocket from '@fastify/websocket';
import { insertChatMessage, lastReadId, listChatMessages, markChatRead, sentSince, unreadCount } from '../db/chat.js';
import { delegateCommand, endDelegationCommand } from '../commands/delegation.js';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { loadPrefs, markAllRead, registerDevice, savePrefs } from '../db/notifications.js';
import { notifyWorld } from '../db/notify.js';
import { cancelOrderCommand, placeOrderCommand } from '../commands/orders.js';
import {
  buildCrossingCommand,
  buildFortCommand,
  stockStoreCommand,
  buildRoadCommand,
  buildEdgeWallCommand,
  tearDownEdgeWallCommand,
  terraformCommand,
  payShipyardCommand,
  disbandArmyCommand,
  moveArmyCommand,
  recallArmyCommand,
  armyStanceCommand,
  armyLastStandCommand,
  armyReturnHomeCommand,
  resupplyArmyCommand,
  circleWagonsCommand,
  sendArmyCommand,
  raidCommand,
  strikeCommand,
  setAnswerBattlesCommand, setVillageFloorCommand,
  setFortFloorCommand,
  buildInFortCommand,
  armyExpeditionCommand,
  armyFrontExpeditionCommand,
  expeditionRouteCommand,
  expeditionCommand,
  expeditionMapQuery,
  frontPlanQuery,
  tearDownFortCommand,
  armyHomeCommand,
  armyRespondCommand,
  armyHeroCommand,
  armyGeneralCommand,
  mergeArmiesCommand,
  splitArmyCommand,
} from '../commands/armies.js';
import { createArmyGroupCommand, disbandArmyGroupCommand, updateArmyGroupCommand } from '../commands/armyGroups.js';
import { dismissGeneralCommand, generalGearCommand, learnGeneralSkillCommand, moveGeneralCommand, recruitGeneralCommand } from '../commands/generals.js';
import { becomeLegendCommand, equipCommand, godForgeCommand, learnSkillCommand, moveHeroCommand, renameHeroCommand, startQuestCommand, unequipCommand, cancelQuestCommand } from '../commands/heroes.js';
import { armyQuestOf, heroQuestOffers } from '../scheduler/quests.js';
import { accountAchievements } from '../db/achievements.js';
import { ACHIEVEMENTS } from '../data/index.js';
import type { Hero } from '../db/heroes.js';
import { fetchFromVaultCommand, merchantCaravanCommand, sendCaravanCommand, upgradeVaultCommand, rerouteCaravanCommand } from '../commands/logistics.js';
import {
  abandonOutpostCommand,
  abandonVillageCommand,
  claimOutpostCommand,
  demolishCommand,
  foundVillageCommand,
  queueBuildCommand,
  dismissUnitsCommand,
  renameVillageCommand,
  rebuildCommand,
  sellGearCommand,
  sendScoutsCommand,
  searchRuinsCommand,
  setStanceCommand,
  setLastStandCommand,
  sallyCommand,
  startResearchCommand,
  fundResearchCommand,
  trainUnitsCommand,
  hireCampCommand,
  tradeCommand,
  cancelBuildCommand,
  cancelTrainingCommand,
  pickDeityCommand,
} from '../commands/village.js';
import { DIFFICULTIES, HERO_SLOTS, STANCES } from '../data/index.js';
import { RESOURCE_KINDS } from '../sim/resources.js';
import { claimOnboardingCommand, skipOnboardingCommand, createWorldCommand, joinWorldCommand, leaveWorldCommand, pickHeroCommand, setClanCommand, setQuietHoursCommand, setRallyCommand, startWorldCommand } from '../commands/worlds.js';
import { craftRitualCommand, donateCommand } from '../scheduler/bridge.js';
import {
  accountForToken,
  createGuestAccount,
  createSignInCode,
  deleteAccount,
  exportAccount,
  redeemSignInCode,
  renameAccount,
  setAccountLanguage,
  type Account,
} from '../db/accounts.js';
import { inTransaction, type Db } from '../db/pool.js';
import { saveReport } from '../db/reports.js';
import { loadCosts } from '../site.js';
import { getWorld, isMember, listWorldsForAccount, setOaths } from '../db/worlds.js';
import { ForbiddenError, NotFoundError, RuleError, UnauthorizedError } from '../errors.js';
import type { SchedulerDeps } from '../scheduler/events.js';
import { InsufficientResourcesError } from '../sim/resources.js';
import type { LiveHub } from './live.js';
import { alert } from '../alerts.js';
import {
  armyView,
  armyGroupView,
  caravanView,
  bountyView,
  expeditionView,
  heroView,
  generalView,
  inboxView,
  orderView,
  researchView,
  queuedTechView,
  missionView,
  ruinSearchView,
  vaultView,
  villageView,
  worldSummary,
  worldView,
  fortView,
} from './views.js';

export interface AppDeps {
  db: Db;
  scheduler: SchedulerDeps;
  clock: () => Date;
  live?: LiveHub;
  logger?: boolean;
}

const displayName = z.string().trim().min(1).max(32);
const idParams = z.object({ id: z.coerce.number().int().positive() });
// The group chat: one line of plain text (control characters become spaces).
const CHAT_MAX = 126;
const CHAT_BURST = { messages: 5, seconds: 10 };
const chatBody = z.object({
  body: z
    .string()
    .transform((text) => text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim())
    .pipe(z.string().min(1, 'Write something first').max(CHAT_MAX, `At most ${CHAT_MAX} characters`)),
});
const chatQuery = z.object({ before: z.coerce.number().int().positive().optional() });
const chatReadBody = z.object({ id: z.number().int().nonnegative() });

const guestBody = z.object({ displayName: displayName.optional() }).default({});
const signInCodeBody = z.object({ code: z.string().min(1).max(40) });
// Wrong sign-in codes the whole server takes in a minute before it asks
// for a pause: guessing a code takes far more than that.
const SIGN_IN_TRIES_PER_MINUTE = 60;
const renameBody = z.object({ name: displayName });
const meBody = z.object({ displayName: displayName.optional(), language: z.string().max(16).optional() });
const reportBody = z.object({
  message: z.string().trim().min(1).max(4000),
  worldId: z.number().int().positive().nullable().default(null),
  state: z.unknown().default({}),
});
const minuteOfDay = z.number().int().min(0).max(1439);
const createWorldBody = z.object({
  name: z.string().trim().min(1).max(48),
  maxPlayers: z.number().int().min(1).max(6).default(6),
  speed: z.number().min(1).max(100).default(1),
  difficulty: z.enum(DIFFICULTIES).default('baron'),
  // Players may attack each other's villages (armies.json pvp).
  pvp: z.boolean().default(false),
  // A solo world: for this player alone, with their clan and hero, started at once.
  solo: z.boolean().default(false),
  // The enemy lands as front maps made for each expedition (enemy-lands.json frontMap).
  frontMaps: z.boolean().default(false),
  // The host's clock, minutes ahead of UTC: the seasons turn at its midnight (sim/seasons.ts).
  utcOffsetMinutes: z.number().int().min(-14 * 60).max(14 * 60).optional(),
  clan: z.string().max(32).optional(),
  hero: z.string().max(32).optional(),
  // The oaths the group swears for the run (bridge.json oaths).
  oaths: z.array(z.string().max(32)).max(8).default([]),
  // The group's quiet hours from the start, in the host's clock (null: none).
  quiet: z.object({ start: minuteOfDay, end: minuteOfDay }).nullable().default(null),
});
const oathsBody = z.object({ oaths: z.array(z.string().max(32)).max(8) });
// A run under way can be joined too: the clan and hero chosen go with it.
const joinWorldBody = z.object({ inviteCode: z.string().min(1).max(16), clan: z.string().max(32).optional(), hero: z.string().max(32).optional() });
// `plot` targets a field, center slot, the walls ("w"), a wall slot ("t0")
// or an outpost ("o3,-2"); `building`
// names what to construct in an empty slot. Older clients send only
// `building`.
const deityBody = z.object({ deity: z.string().min(1).max(32) });
const cancelTrainBody = z.object({ index: z.number().int().min(0).max(99) });
const cancelBuildBody = z.object({ plot: z.string().min(1).max(32), targetLevel: z.number().int().positive() });
const buildBody = z
  .object({
    plot: z.string().regex(/^([fc]\d{1,2}|w|t\d{1,2}|m:[a-z_]{1,32}|o-?\d{1,3},-?\d{1,3})$/).optional(),
    building: z.string().min(1).max(64).optional(),
  })
  .refine((body) => body.plot || body.building, { message: 'Give a plot or a building' });
const plotBody = z.object({ plot: z.string().regex(/^([fc]\d{1,2}|w|t\d{1,2}|m:[a-z_]{1,32})$/) });
const tradeBody = z.object({ give: z.enum(RESOURCE_KINDS), get: z.enum(RESOURCE_KINDS), amount: z.number().int().positive().max(1_000_000) });
const trainBody = z.object({ unit: z.string().min(1).max(64), count: z.number().int().positive() });
const stanceBody = z.object({ stance: z.enum(STANCES) });
const lastStandBody = z.object({ lastStand: z.boolean() });
const returnHomeBody = z.object({ returnHome: z.boolean() });
const amount = z.number().int().min(0).max(1_000_000);
const loadSchema = z.object({ wood: amount, stone: amount, grain: amount, iron: amount });
// What a village sends to the group's research: as much of each as asked (none: all it can).
const fundBody = z.object({ amounts: z.object({ wood: amount, stone: amount, grain: amount, iron: amount }).partial().optional() }).optional();
// No destination: the Holy City vault.
const escortSchema = z.record(z.string().max(64), z.number().int().min(0).max(100_000)).optional();
const caravanBody = z.object({
  destinationVillageId: z.number().int().positive().nullable().default(null),
  // Or a fort (grain for its store), or a shipyard (what its boat needs).
  destinationFortId: z.number().int().positive().optional(),
  destinationShipyardId: z.number().int().positive().optional(),
  load: loadSchema,
  // What it brings back from there: only from your own settlement or fort.
  retrieve: loadSchema.optional(),
  escort: escortSchema,
  // Hero gear from the pack: to another player's hero or the armory.
  gear: z.array(z.string().max(64)).max(6).optional(),
});
// Gear too: items to take from the Holy City's armory.
const fetchBody = z.object({ load: loadSchema, escort: escortSchema, gear: z.array(z.string().max(64)).max(6).optional() });
const merchantBody = z.object({ destinationVillageId: z.number().int().nullable() });
const smithBody = z.object({ unit: z.string(), line: z.string() });
const queueIndexBody = z.object({ index: z.number().int().min(0) });

// A bounty: what the poster offers and what they ask for.
const bountyBody = z.object({ offer: loadSchema, want: loadSchema, items: z.array(z.string().max(64)).max(6).optional() });
const takeBountyBody = z.object({ villageId: z.number().int().positive() });
// A caravan turned on its way out: home, or to a village (null: the vault).
const rerouteBody = z.union([z.object({ home: z.literal(true) }), z.object({ villageId: z.number().int().positive().nullable() })]);
const hexBody = z.object({ q: z.number().int().min(-999).max(999), r: z.number().int().min(-999).max(999) });
const crossingBody = z.object({ a: hexBody, b: hexBody });
const edgeWallBody = crossingBody.extend({ kind: z.enum(['wall', 'gate']), bank: hexBody.optional() });
const tearWallBody = crossingBody.extend({ bank: hexBody.optional() });
const terraformBody = z.object({ q: z.number().int(), r: z.number().int(), action: z.string(), toward: z.object({ q: z.number().int(), r: z.number().int() }).optional() });
const heroMoveBody = z.object({ villageId: z.number().int().positive() });
const heroSkillBody = z.object({ skill: z.string().min(1).max(64) });
const heroLegendBody = z.object({ legend: z.string().min(1).max(32) });
// The God Forge: gear from the pack for a blessed item.
const godForgeBody = z.object({ items: z.array(z.string().max(64)).max(6), blessed: z.string().min(1).max(64) });
const heroEquipBody = z.object({ item: z.string().min(1).max(64) });
const heroUnequipBody = z.object({ slot: z.enum(HERO_SLOTS) });
const heroRenameBody = z.object({ name: displayName });
const generalRecruitBody = z.object({ name: z.string().trim().max(32).optional() });
const heroQuestBody = z.object({ offer: z.string().min(1).max(40) });
const emptyBody = z.object({}).default({});
const shipyardParams = z.object({ id: z.coerce.number().int().positive(), shipyardId: z.coerce.number().int().positive() });
const orderParams = z.object({ id: z.coerce.number().int().positive(), orderId: z.coerce.number().int().positive() });
// From the vault into the bridge's open stage.
const donateBody = z.object({ resources: loadSchema, embers: z.number().int().min(0).max(100).default(0) });
const clanBody = z.object({ clan: z.string().min(1).max(32) });
const heroPickBody = z.object({ kind: z.string().min(1).max(32) });
const claimBody = z.object({ step: z.string().min(1).max(32) });
const ritualHourBody = z.object({ at: z.string().datetime() });
const cityWorkBody = z.object({ work: z.string().min(1).max(16) });
const delegateBody = z.object({ to: z.number().int().positive(), days: z.number().int() });
const endDelegationBody = z.object({ owner: z.number().int().positive().optional() });
// A player's rally point: one of their villages or forts, or null for none.
const fortBuildBody = z.object({ plot: z.string().min(1).max(16), kind: z.string().min(1).max(40) });
const rallyBody = z.object({ villageId: z.number().int().positive().nullable(), fortId: z.number().int().positive().nullable().optional() });

// The group's quiet hours (null start/end: none), set by the host.
const quietBody = z.object({
  start: minuteOfDay.nullable(),
  end: minuteOfDay.nullable(),
  utcOffsetMinutes: z.number().int().min(-14 * 60).max(14 * 60).default(0),
});
const prefsBody = z.object({
  quietStart: minuteOfDay.nullable().optional(),
  quietEnd: minuteOfDay.nullable().optional(),
  utcOffsetMinutes: z.number().int().min(-14 * 60).max(14 * 60).optional(),
  digestHour: z.number().int().min(0).max(23).optional(),
  // Push topics to switch off (notifications.json `topics`); unknown ones
  // are dropped.
  pushOff: z.array(z.string().max(40)).max(40).optional(),
});
const deviceBody = z.object({ token: z.string().min(10).max(4096), platform: z.enum(['android', 'ios', 'web']) });
// A village to go to, or (orders 'hold') a hex to hold.
const armyBody = z.object({
  targetVillageId: z.number().int().positive().nullable().default(null),
  target: hexBody.optional(),
  units: z.record(z.string().max(64), z.number().int().min(0).max(100_000)),
  orders: z.enum(['support', 'reinforce', 'harass', 'hold', 'clear', 'explore', 'garrison', 'attack', 'raze']),
  withHero: z.boolean().optional(),
  // One of the caller's generals at home in the village leads it.
  generalId: z.number().int().positive().optional(),
  // Its battle stance (absent: the village's).
  stance: z.enum(STANCES).optional(),
  // It fights to the last man (absent: as the village's garrison does).
  lastStand: z.boolean().optional(),
  // It comes home by itself once its errand is done.
  returnHome: z.boolean().optional(),
  // It walks over frozen lakes in winter (seasons.json ice).
  crossIce: z.boolean().optional(),
  // Grain it takes from the granary (absent: all it can carry, down to the
  // village's floor for armies).
  grain: z.number().int().min(0).max(100_000_000).optional(),
});
const orderBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('train'), unit: z.string().min(1).max(64), batch: z.number().int(), target: z.number().int() }),
  z.object({ kind: z.literal('rebuild') }),
  z.object({ kind: z.literal('surplus'), share: z.number() }),
  // Keep a fort topped up to `target` grain from this village.
  z.object({ kind: z.literal('supply'), fortId: z.number().int().positive(), target: z.number().int() }),
  // Build when affordable: a building on an empty slot, or a plot's next level.
  z.object({ kind: z.literal('build'), plot: z.string().min(1).max(32), building: z.string().min(1).max(64).optional() }),
  // An army that sets out at a set time.
  z.object({ kind: z.literal('march'), at: z.string().datetime(), army: armyBody }),
]);
// A raid beyond the map's edge on a front's side, `depth` fields deep.
const raidBody = z.object({
  front: z.enum(['north', 'east', 'south', 'west']),
  depth: z.number().int().min(1).max(10),
  units: z.record(z.string().max(64), z.number().int().min(0).max(100_000)),
  withHero: z.boolean().optional(),
  generalId: z.number().int().positive().optional(),
  stance: z.enum(STANCES).optional(),
  lastStand: z.boolean().optional(),
});
// A strike on a horde still gathering beyond the map's edge.
const strikeBody = z.object({
  waveId: z.number().int().positive(),
  units: z.record(z.string().max(64), z.number().int().min(0).max(100_000)),
  withHero: z.boolean().optional(),
  generalId: z.number().int().positive().optional(),
  stance: z.enum(STANCES).optional(),
  lastStand: z.boolean().optional(),
});
// An expedition on a front map: the map planned on (its number and day)
// and the route on it (cell ids, from the first row to the target).
const expeditionFields = {
  front: z.enum(['north', 'east', 'south', 'west']),
  route: z.array(z.number().int().min(0).max(1000)).min(1).max(64),
  number: z.number().int().min(0),
  day: z.number().int().min(0),
  // Past the route's end it goes on by itself.
  pressOn: z.boolean().optional(),
};
const expeditionBody = z.object({
  ...expeditionFields,
  units: z.record(z.string().max(64), z.number().int().min(0).max(100_000)),
  withHero: z.boolean().optional(),
  generalId: z.number().int().positive().optional(),
  stance: z.enum(STANCES).optional(),
  lastStand: z.boolean().optional(),
});
const armyExpeditionBody = z.object(expeditionFields);
const expeditionRouteBody = z.object({ route: expeditionFields.route, pressOn: z.boolean().optional() });
const frontParams = z.object({ id: z.coerce.number().int().positive(), front: z.enum(['north', 'east', 'south', 'west']) });
const frontQuery = z.object({ scouts: z.coerce.number().int().min(0).max(100_000).default(0) });
// An army out in the field setting out on a raid or a strike.
const armyRaidBody = z.object({ front: z.enum(['north', 'east', 'south', 'west']), depth: z.number().int().min(1).max(10) });
const armyStrikeBody = z.object({ waveId: z.number().int().positive() });
const generalMoveBody = z.object({ villageId: z.number().int().positive() });
// Grain a standing army leaves in a fort.
const stockBody = z.object({ grain: z.number().int().positive().max(1_000_000) });
// Grain an army takes on where it stands (absent: all it can carry).
const resupplyBody = z.object({ grain: z.number().int().positive().max(1_000_000).optional() }).default({});
// A village of the owner's: `join` false stands there as an army (else it joins the garrison).
const armyMoveBody = z.object({ target: hexBody.optional(), villageId: z.number().int().positive().optional(), join: z.boolean().optional(), crossIce: z.boolean().optional() });
const floorBody = z.object({ grain: z.number().min(0).max(10_000_000).nullable() });
const answerBody = z.object({ answer: z.boolean() });
const armyHomeBody = z.object({ villageId: z.number().int().positive() });
const respondBody = z.object({ respond: z.boolean() });
const armyHeroBody = z.object({ join: z.boolean() });
const armyGeneralBody = z.object({ generalId: z.number().int().positive().nullable() });
const mergeBody = z.object({ armyId: z.number().int().positive() });
// An army group: its name (else "<home>'s Army"), home and troops.
const unitCounts = z.record(z.string(), z.number());
const armyGroupBody = z.object({ name: z.string().max(64).optional(), homeVillageId: z.number().int().positive(), composition: unitCounts });
const armyGroupUpdateBody = z.object({ name: z.string().max(64).optional(), homeVillageId: z.number().int().positive().optional(), composition: unitCounts.optional() });
const splitBody = z.object({ units: z.record(z.string().max(64), z.number().int().min(0).max(100_000)), withHero: z.boolean().optional(), withGeneral: z.boolean().optional() });
const dismissBody = z.object({ units: z.record(z.string().max(64), z.number().int().min(0).max(100_000)) });
const researchBody = z.object({ tech: z.string().min(1).max(64) });
const queueEntryBody = z.object({ entry: z.number().int().positive() });
const foundBody = hexBody.extend({ name: z.string().trim().max(32).optional() });
// Scouts by kind (units), or (count) that many plain scouts.
const scoutBody = z
  .object({
    waveId: z.number().int().positive(),
    count: z.number().int().min(0).optional(),
    units: z.record(z.string().max(64), z.number().int().min(0).max(100_000)).optional(),
  });
const ruinSearchBody = z.object({ count: z.number().int().positive() });

export async function authenticate(db: Db, request: FastifyRequest): Promise<Account> {
  const header = request.headers.authorization ?? '';
  const match = /^Bearer (\S+)$/.exec(header);
  if (!match) throw new UnauthorizedError('Missing bearer token');
  const account = await accountForToken(db, match[1]!);
  if (!account) throw new UnauthorizedError('Invalid token');
  return account;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { db, scheduler, clock } = deps;
  const app = Fastify({ logger: deps.logger ?? false });
  await app.register(websocket);

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: 'invalid_request', message: z.prettifyError(error) });
    }
    if (error instanceof InsufficientResourcesError) {
      return reply.status(400).send({ error: 'insufficient_resources', message: error.message, missing: error.missing });
    }
    if (error instanceof RuleError) return reply.status(400).send({ error: 'rule', message: error.message });
    if (error instanceof UnauthorizedError) return reply.status(401).send({ error: 'unauthorized', message: error.message });
    if (error instanceof ForbiddenError) return reply.status(403).send({ error: 'forbidden', message: error.message });
    if (error instanceof NotFoundError) return reply.status(404).send({ error: 'not_found', message: error.message });
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.status(status).send({ error: 'bad_request', message: (error as Error).message });
    request.log.error(error);
    void alert(`http:${request.routeOptions.url ?? request.url}`, `${request.method} ${request.url} failed: ${(error as Error).message}`);
    return reply.status(500).send({ error: 'internal', message: 'Internal server error' });
  });

  // Non-members get a 404 so world ids cannot be probed.
  async function requireMember(account: Account, worldId: number): Promise<void> {
    const member = await isMember(db, worldId, account.id);
    if (!member) throw new NotFoundError(`World ${worldId} not found`);
  }

  async function fullWorldView(worldId: number) {
    return inTransaction(db, async (client) => ({
      ...(await worldView(client, scheduler.data, await getWorld(client, worldId), clock())),
      serverTime: clock().toISOString(),
    }));
  }

  // For uptime monitors and the container's health check: up only while the
  // database answers.
  // The version this server was released as, and where to download its
  // app (null on a dev build): the main menu offers the download when it is
  // newer than the app.
  app.get('/v1/release', async () => releaseFromEnv() ?? { version: null, url: null, assets: null });

  app.get('/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false, error: 'database' });
    }
  });

  // All the game data, as the app bundles it for solo play (client/data/game.json):
  // a screen may read any of it.
  app.get('/v1/data', async () => scheduler.data);

  app.post('/v1/auth/guest', async (request) => {
    const body = guestBody.parse(request.body ?? {});
    const name = body.displayName ?? `Guest ${Math.floor(1000 + Math.random() * 9000)}`;
    const { account, token } = await inTransaction(db, (client) => createGuestAccount(client, name));
    return { token, account };
  });

  // Signing in on another device: the device signed in asks for a code...
  app.post('/v1/me/sign-in-code', async (request) => {
    const account = await authenticate(db, request);
    const { code, expiresAt } = await inTransaction(db, (client) => createSignInCode(client, account.id));
    return { code, expiresAt: expiresAt.toISOString() };
  });

  // ...and the other one types it in: a session of its own on that account.
  const wrongCodes: number[] = [];
  app.post('/v1/auth/code', async (request, reply) => {
    const body = signInCodeBody.parse(request.body ?? {});
    const now = Date.now();
    while (wrongCodes.length > 0 && wrongCodes[0]! < now - 60_000) wrongCodes.shift();
    if (wrongCodes.length >= SIGN_IN_TRIES_PER_MINUTE) {
      return reply.status(429).send({ error: 'too_many', message: 'Too many wrong codes just now. Wait a minute and try again.' });
    }
    const signedIn = await inTransaction(db, (client) => redeemSignInCode(client, body.code));
    if (!signedIn) {
      wrongCodes.push(now);
      throw new RuleError('That code is wrong or has run out. Make a new one on the device you play on.');
    }
    return signedIn;
  });

  app.get('/v1/me', async (request) => {
    const account = await authenticate(db, request);
    const worlds = await inTransaction(db, (client) => listWorldsForAccount(client, account.id));
    return { account, worlds: worlds.map(worldSummary) };
  });

  app.patch('/v1/me', async (request) => {
    const account = await authenticate(db, request);
    const body = meBody.parse(request.body);
    const updated = await inTransaction(db, async (client) => {
      if (body.language !== undefined) await setAccountLanguage(client, account.id, body.language);
      if (body.displayName !== undefined) return renameAccount(client, account.id, body.displayName);
      return body.language !== undefined ? { ...account, language: body.language } : account;
    });
    return { account: updated };
  });

  // When to be bothered: quiet hours (local minutes, may wrap midnight),
  // the device's UTC offset and the daily digest hour.
  // Every achievement the player has earned, in any run: when first, and how
  // many runs it came up in.
  const achievementsView = (earned: Awaited<ReturnType<typeof accountAchievements>>) => ({
    achievements: earned.map((e) => ({ id: e.achievement, earnedAt: e.earnedAt.toISOString(), times: e.times })),
  });
  app.get('/v1/me/achievements', async (request) => {
    const account = await authenticate(db, request);
    return achievementsView(await inTransaction(db, (client) => accountAchievements(client, account.id)));
  });

  // The account's runs that are over, newest first, each with its badge.
  app.get('/v1/me/runs', async (request) => {
    const account = await authenticate(db, request);
    const runs = await inTransaction(db, (client) => pastRuns(client, account.id));
    return {
      runs: runs.map((r) => ({ ...r, startedAt: r.startedAt?.toISOString() ?? null, endedAt: r.endedAt?.toISOString() ?? null })),
    };
  });

  app.get('/v1/me/notifications', async (request) => {
    const account = await authenticate(db, request);
    return { prefs: await inTransaction(db, (client) => loadPrefs(client, account.id)) };
  });

  app.patch('/v1/me/notifications', async (request) => {
    const account = await authenticate(db, request);
    const body = prefsBody.parse(request.body);
    const prefs = await inTransaction(db, async (client) => {
      const current = await loadPrefs(client, account.id);
      const next = {
        quietStart: body.quietStart === undefined ? current.quietStart : body.quietStart,
        quietEnd: body.quietEnd === undefined ? current.quietEnd : body.quietEnd,
        utcOffsetMinutes: body.utcOffsetMinutes ?? current.utcOffsetMinutes,
        digestHour: body.digestHour ?? current.digestHour,
        pushOff: body.pushOff === undefined ? current.pushOff : [...new Set(body.pushOff)].filter((topic) => topic in scheduler.data.notifications.topics),
      };
      await savePrefs(client, account.id, next);
      return next;
    });
    return { prefs };
  });

  // A phone's push token (FCM registration token).
  app.post('/v1/me/devices', async (request) => {
    const account = await authenticate(db, request);
    const body = deviceBody.parse(request.body);
    await inTransaction(db, (client) => registerDevice(client, account.id, body.token, body.platform));
    return { ok: true };
  });

  // The hand-updated server costs and donations (§11.8), shown in the app.
  app.get('/v1/costs', async () => loadCosts());

  // Download everything the team keeps about you.
  app.get('/v1/me/export', async (request) => {
    const account = await authenticate(db, request);
    const kept = await inTransaction(db, (client) => exportAccount(client, account.id));
    return { account, ...kept, exportedAt: clock().toISOString() };
  });

  // Delete the account and its data (sessions, memberships, devices cascade).
  app.delete('/v1/me', async (request) => {
    const account = await authenticate(db, request);
    await inTransaction(db, (client) => deleteAccount(client, account.id));
    return { ok: true };
  });

  // A bug report: the player's message plus the game state the app captured.
  app.post('/v1/reports', async (request) => {
    const account = await authenticate(db, request);
    const body = reportBody.parse(request.body);
    const id = await inTransaction(db, async (client) => {
      // A report names a world only if the sender plays in it (it may have
      // been deleted since, or never been theirs).
      const worldId = body.worldId !== null && (await isMember(client, body.worldId, account.id)) ? body.worldId : null;
      return saveReport(client, account.id, { ...body, worldId });
    });
    return { id };
  });

  app.get('/v1/worlds/:id/notifications', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    return { ...(await inTransaction(db, (client) => inboxView(client, account.id, id))), serverTime: clock().toISOString() };
  });

  app.post('/v1/worlds/:id/notifications/read', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    await inTransaction(db, async (client) => {
      await markAllRead(client, account.id, id, clock());
      await notifyWorld(client, { worldId: id, type: 'notifications', accountId: account.id });
    });
    return { ok: true };
  });

  app.post('/v1/worlds', async (request) => {
    const account = await authenticate(db, request);
    const body = createWorldBody.parse(request.body);
    if (body.solo) {
      if (!body.clan || !scheduler.data.clans.clans[body.clan]) throw new RuleError('Choose a clan');
      if (!body.hero || !scheduler.data.heroes.roster[body.hero]) throw new RuleError('Choose a hero');
    }
    const oathTrouble = oathProblem(scheduler.data, body.oaths);
    if (oathTrouble) throw new RuleError(oathTrouble);
    const { utcOffsetMinutes, ...rest } = body;
    const world = await createWorldCommand(db, { account, ...rest, clockUtcOffset: utcOffsetMinutes });
    // A solo world starts at once.
    if (body.solo) await startWorldCommand(db, scheduler, { account, worldId: world.id, now: clock() });
    return fullWorldView(world.id);
  });

  // The host swears the run's oaths, in the lobby.
  app.put('/v1/worlds/:id/oaths', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { oaths } = oathsBody.parse(request.body);
    const trouble = oathProblem(scheduler.data, oaths);
    if (trouble) throw new RuleError(trouble);
    await inTransaction(db, async (client) => {
      const world = await getWorld(client, id);
      if (world.hostAccountId !== account.id) throw new ForbiddenError('Only the host swears the oaths');
      if (world.status !== 'lobby') throw new RuleError('The oaths are sworn before the run starts');
      await setOaths(client, id, oaths);
      await notifyWorld(client, { worldId: id, type: 'world' });
    });
    return fullWorldView(id);
  });

  app.put('/v1/worlds/:id/quiet', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = quietBody.parse(request.body);
    await setQuietHoursCommand(db, { account, worldId: id, ...body });
    return fullWorldView(id);
  });

  app.put('/v1/worlds/:id/rally', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { villageId, fortId } = rallyBody.parse(request.body);
    await setRallyCommand(db, scheduler, { account, worldId: id, villageId, fortId: fortId ?? null, now: clock() });
    return fullWorldView(id);
  });

  app.put('/v1/worlds/:id/clan', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { clan } = clanBody.parse(request.body);
    await setClanCommand(db, scheduler, { account, worldId: id, clan, now: clock() });
    return fullWorldView(id);
  });

  app.put('/v1/worlds/:id/hero', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { kind } = heroPickBody.parse(request.body);
    await pickHeroCommand(db, scheduler, { account, worldId: id, kind, now: clock() });
    return fullWorldView(id);
  });

  app.post('/v1/worlds/:id/onboarding/claim', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { step } = claimBody.parse(request.body);
    const claimed = await claimOnboardingCommand(db, scheduler, { account, worldId: id, step, now: clock() });
    return { ...(await fullWorldView(id)), claimed };
  });

  // Skip the tutorial: a share of its unclaimed rewards now, and a storehouse.
  app.post('/v1/worlds/:id/onboarding/skip', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const skipped = await skipOnboardingCommand(db, scheduler, { account, worldId: id, now: clock() });
    return { ...(await fullWorldView(id)), skipped };
  });

  // Raise a Holy City work's next level from the vault (horde.json holyCity.works).
  app.post('/v1/worlds/:id/holy-city/works', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { work } = cityWorkBody.parse(request.body);
    await buildWorkCommand(db, scheduler, { account, worldId: id, work, now: clock() });
    return fullWorldView(id);
  });

  // Choose the hour Ritual Night begins (bridge.json ritualNight.chooseHours).
  app.post('/v1/worlds/:id/ritual/hour', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { at } = ritualHourBody.parse(request.body);
    await setRitualHourCommand(db, scheduler, { account, worldId: id, at: new Date(at), now: clock() });
    return fullWorldView(id);
  });

  app.put('/v1/worlds/:id/delegation', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = delegateBody.parse(request.body);
    await delegateCommand(db, scheduler, { accountId: account.id, worldId: id, ...body, now: clock() });
    return fullWorldView(id);
  });

  app.delete('/v1/worlds/:id/delegation', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = endDelegationBody.parse(request.body ?? {});
    await endDelegationCommand(db, scheduler, { accountId: account.id, worldId: id, owner: body.owner, now: clock() });
    return fullWorldView(id);
  });

  app.post('/v1/worlds/:id/bridge/donate', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = donateBody.parse(request.body);
    await donateCommand(db, scheduler, { accountId: account.id, worldId: id, resources: body.resources, embers: body.embers, now: clock() });
    return fullWorldView(id);
  });

  app.post('/v1/worlds/:id/bridge/ritual', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await craftRitualCommand(db, scheduler, { accountId: account.id, worldId: id, now: clock() });
    return fullWorldView(id);
  });

  app.post('/v1/worlds/join', async (request) => {
    const account = await authenticate(db, request);
    const body = joinWorldBody.parse(request.body);
    const world = await joinWorldCommand(db, scheduler, { account, inviteCode: body.inviteCode, clan: body.clan, hero: body.hero, now: clock() });
    return fullWorldView(world.id);
  });

  app.get('/v1/worlds/:id', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    // Opening a run under way: seen now (scheduler/caretaker.ts).
    await withWorld(db, id, clock(), scheduler, async (client, world) => {
      if (world.status === 'running') await markSeen(client, scheduler.data, world, account.id, clock());
    }).catch((error: unknown) => {
      if (!(error instanceof RuleError)) throw error;
    });
    return fullWorldView(id);
  });

  app.post('/v1/worlds/:id/start', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    await startWorldCommand(db, scheduler, { account, worldId: id, now: clock() });
    return fullWorldView(id);
  });

  // Quit a world: in the lobby, during a run (teammates take over the
  // villages) or after it ended. The last one out abandons it.
  app.post('/v1/worlds/:id/leave', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await leaveWorldCommand(db, scheduler, { account, worldId: id, now: clock() });
    return { ok: true };
  });

  // The group chat: the latest messages (older ones with ?before=id), what
  // you have read, and how many from others you haven't.
  // A front's map to plan the next expedition on, as `scouts` scouts see it from the edge.
  app.get('/v1/worlds/:id/fronts/:front/map', async (request) => {
    const account = await authenticate(db, request);
    const { id, front } = frontParams.parse(request.params);
    const { scouts } = frontQuery.parse(request.query);
    await requireMember(account, id);
    return { map: await frontPlanQuery(db, scheduler, { worldId: id, front, scouts, now: clock() }), serverTime: clock().toISOString() };
  });

  app.get('/v1/worlds/:id/chat', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { before } = chatQuery.parse(request.query);
    await requireMember(account, id);
    return inTransaction(db, async (client) => ({
      messages: await listChatMessages(client, id, 50, before ?? null),
      lastReadId: await lastReadId(client, id, account.id),
      unread: await unreadCount(client, id, account.id),
      serverTime: clock().toISOString(),
    }));
  });

  app.post('/v1/worlds/:id/chat', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { body } = chatBody.parse(request.body);
    await requireMember(account, id);
    const now = clock();
    const message = await inTransaction(db, async (client) => {
      const recent = await sentSince(client, id, account.id, new Date(now.getTime() - CHAT_BURST.seconds * 1000));
      if (recent >= CHAT_BURST.messages) throw new RuleError('Slow down: a few messages at a time');
      const sent = await insertChatMessage(client, { worldId: id, accountId: account.id, name: account.displayName, body, at: now });
      // Your own message is read.
      await markChatRead(client, id, account.id, sent.id);
      await notifyWorld(client, { worldId: id, type: 'chat', message: sent });
      return sent;
    });
    return { message, serverTime: now.toISOString() };
  });

  app.post('/v1/worlds/:id/chat/read', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { id: upTo } = chatReadBody.parse(request.body);
    await requireMember(account, id);
    return inTransaction(db, async (client) => ({
      lastReadId: await markChatRead(client, id, account.id, upTo),
      unread: await unreadCount(client, id, account.id),
    }));
  });

  app.post('/v1/villages/:id/build', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = buildBody.parse(request.body);
    const { village } = await queueBuildCommand(db, scheduler, {
      accountId: account.id,
      villageId: id,
      ...(body.plot ? { plot: body.plot } : {}),
      ...(body.building ? { building: body.building } : {}),
      now: clock(),
    });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/build/cancel', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = cancelBuildBody.parse(request.body);
    const { village, refund } = await cancelBuildCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { village: villageView(village), refund, serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/train/cancel', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = cancelTrainBody.parse(request.body);
    const { village, refund } = await cancelTrainingCommand(db, scheduler, { accountId: account.id, villageId: id, index: body.index, now: clock() });
    return { village: villageView(village), refund, serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/train', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = trainBody.parse(request.body);
    const { village } = await trainUnitsCommand(db, scheduler, {
      accountId: account.id,
      villageId: id,
      unit: body.unit,
      count: body.count,
      now: clock(),
    });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  // Hires a bandit camp near the village whole, as mercenaries.
  app.post('/v1/villages/:id/hire-camp', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = z.object({ campId: z.number().int().positive() }).parse(request.body);
    const { village, units } = await hireCampCommand(db, scheduler, { accountId: account.id, villageId: id, campId: body.campId, now: clock() });
    return { village: villageView(village), units, serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/scout', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = scoutBody.parse(request.body);
    const { village, mission } = await sendScoutsCommand(db, scheduler, {
      accountId: account.id,
      villageId: id,
      waveId: body.waveId,
      units: body.units ?? { scout: body.count ?? 0 },
      now: clock(),
    });
    return { village: villageView(village), mission: missionView(mission), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/scout/ruins', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = ruinSearchBody.parse(request.body);
    const { village, search } = await searchRuinsCommand(db, scheduler, { accountId: account.id, villageId: id, count: body.count, now: clock() });
    return { village: villageView(village), search: ruinSearchView(search), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/rename', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = renameBody.parse(request.body);
    const { village } = await renameVillageCommand(db, scheduler, { accountId: account.id, villageId: id, name: body.name, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  // The village's Shrine given its god (once).
  app.post('/v1/villages/:id/deity', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = deityBody.parse(request.body);
    const { village } = await pickDeityCommand(db, scheduler, { accountId: account.id, villageId: id, deity: body.deity, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/stance', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = stanceBody.parse(request.body);
    const { village } = await setStanceCommand(db, scheduler, { accountId: account.id, villageId: id, stance: body.stance, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  // Whether the garrison fights to the last man.
  app.post('/v1/villages/:id/last-stand', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { lastStand } = lastStandBody.parse(request.body);
    const { village } = await setLastStandCommand(db, scheduler, { accountId: account.id, villageId: id, lastStand, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  // Leave the walls and charge the horde (for the battle under way).
  app.post('/v1/villages/:id/sally', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { village } = await sallyCommand(db, scheduler, { accountId: account.id, villageId: id, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/outposts', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = hexBody.parse(request.body);
    const { village } = await claimOutpostCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/outposts/abandon', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = hexBody.parse(request.body);
    const { village } = await abandonOutpostCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  // Tears down the building on a slot, for a share of what it cost.
  app.post('/v1/villages/:id/demolish', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = plotBody.parse(request.body);
    const { village, refund } = await demolishCommand(db, scheduler, { accountId: account.id, villageId: id, plot: body.plot, now: clock() });
    return { village: villageView(village), refund, serverTime: clock().toISOString() };
  });

  // Gives up the village: a share of what stood goes to the Holy City vault.
  app.post('/v1/villages/:id/abandon', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { worldId } = await abandonVillageCommand(db, scheduler, { accountId: account.id, villageId: id, now: clock() });
    return fullWorldView(worldId);
  });

  app.post('/v1/villages/:id/market/trade', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = tradeBody.parse(request.body);
    const { village, got } = await tradeCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { village: villageView(village), got, serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/market/sell', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = heroEquipBody.parse(request.body);
    const { village } = await sellGearCommand(db, scheduler, { accountId: account.id, villageId: id, item: body.item, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/rebuild', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { village } = await rebuildCommand(db, scheduler, { accountId: account.id, villageId: id, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  // The caller's hero in a world.
  async function heroRoute<B>(
    request: FastifyRequest,
    schema: z.ZodType<B>,
    run: (input: { accountId: number; worldId: number; now: Date } & B) => Promise<Hero>,
  ) {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    const hero = await run({ accountId: account.id, worldId: id, now: clock(), ...schema.parse(request.body) });
    const [offers, armyQuest] = await inTransaction(db, async (client) => [
      await heroQuestOffers(client, scheduler.data, await getWorld(client, id), hero, clock()),
      await armyQuestOf(client, id, hero.accountId),
    ] as const);
    return { hero: heroView(scheduler.data, hero, offers, armyQuest), serverTime: clock().toISOString() };
  }
  app.post('/v1/worlds/:id/hero/quest', (request) => heroRoute(request, heroQuestBody, (input) => startQuestCommand(db, scheduler, input)));
  app.post('/v1/worlds/:id/hero/quest/cancel', (request) => heroRoute(request, emptyBody, (input) => cancelQuestCommand(db, scheduler, input)));
  app.post('/v1/worlds/:id/hero/move', (request) => heroRoute(request, heroMoveBody, (input) => moveHeroCommand(db, scheduler, input)));
  app.post('/v1/worlds/:id/hero/skills', (request) => heroRoute(request, heroSkillBody, (input) => learnSkillCommand(db, scheduler, input)));
  // The hero's apotheosis (heroes.json legends).
  app.post('/v1/worlds/:id/hero/legend', (request) => heroRoute(request, heroLegendBody, (input) => becomeLegendCommand(db, scheduler, input)));
  // The Holy City's God Forge (heroes.json godForge).
  app.post('/v1/worlds/:id/hero/god-forge', (request) => heroRoute(request, godForgeBody, (input) => godForgeCommand(db, scheduler, input)));
  app.post('/v1/worlds/:id/hero/equip', (request) => heroRoute(request, heroEquipBody, (input) => equipCommand(db, scheduler, input)));
  app.post('/v1/worlds/:id/hero/unequip', (request) => heroRoute(request, heroUnequipBody, (input) => unequipCommand(db, scheduler, input)));
  app.post('/v1/worlds/:id/hero/rename', (request) => heroRoute(request, heroRenameBody, (input) => renameHeroCommand(db, scheduler, input)));

  app.post('/v1/villages/:id/orders', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const spec = orderBody.parse(request.body);
    const { village, order } = await placeOrderCommand(db, scheduler, { accountId: account.id, villageId: id, spec, now: clock() });
    return { village: villageView(village), order: orderView(order), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/orders/:orderId/cancel', async (request) => {
    const account = await authenticate(db, request);
    const { id, orderId } = orderParams.parse(request.params);
    await cancelOrderCommand(db, scheduler, { accountId: account.id, villageId: id, orderId, now: clock() });
    return { ok: true, serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/armies', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = armyBody.parse(request.body);
    const army = await sendArmyCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/raids', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = raidBody.parse(request.body);
    const army = await raidCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // An expedition on a front map (worlds with front maps).
  app.post('/v1/villages/:id/expeditions', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = expeditionBody.parse(request.body);
    const army = await expeditionCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/strike', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = strikeBody.parse(request.body);
    const army = await strikeCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/generals', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    // An optional name for the new general (else one from names.json).
    const { name } = generalRecruitBody.parse(request.body ?? {});
    const { village, general } = await recruitGeneralCommand(db, scheduler, { accountId: account.id, villageId: id, name, now: clock() });
    return { village: villageView(village), general: generalView(scheduler.data, general), serverTime: clock().toISOString() };
  });

  app.post('/v1/generals/:id/move', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { villageId } = generalMoveBody.parse(request.body);
    const general = await moveGeneralCommand(db, scheduler, { accountId: account.id, generalId: id, villageId, now: clock() });
    return { general: generalView(scheduler.data, general), serverTime: clock().toISOString() };
  });

  // A general's combat skills and gear (from the hero's pack).
  app.post('/v1/generals/:id/skills', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { skill } = heroSkillBody.parse(request.body);
    const general = await learnGeneralSkillCommand(db, scheduler, { accountId: account.id, generalId: id, skill, now: clock() });
    return { general: generalView(scheduler.data, general), serverTime: clock().toISOString() };
  });

  app.post('/v1/generals/:id/equip', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { item } = heroEquipBody.parse(request.body);
    const general = await generalGearCommand(db, scheduler, { accountId: account.id, generalId: id, item, now: clock() });
    return { general: generalView(scheduler.data, general), serverTime: clock().toISOString() };
  });

  app.post('/v1/generals/:id/unequip', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { slot } = heroUnequipBody.parse(request.body);
    const general = await generalGearCommand(db, scheduler, { accountId: account.id, generalId: id, slot, now: clock() });
    return { general: generalView(scheduler.data, general), serverTime: clock().toISOString() };
  });

  app.post('/v1/generals/:id/dismiss', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await dismissGeneralCommand(db, scheduler, { accountId: account.id, generalId: id, now: clock() });
    return { ok: true, serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/move', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = armyMoveBody.parse(request.body);
    const army = await moveArmyCommand(db, scheduler, { accountId: account.id, armyId: id, target: body.target, villageId: body.villageId, join: body.join, crossIce: body.crossIce, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/disband', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const army = await disbandArmyCommand(db, scheduler, { accountId: account.id, armyId: id, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/resupply', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { grain } = resupplyBody.parse(request.body ?? {});
    const army = await resupplyArmyCommand(db, scheduler, { accountId: account.id, armyId: id, grain, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/wagon-fort', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const army = await circleWagonsCommand(db, scheduler, { accountId: account.id, armyId: id, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/store', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { grain } = stockBody.parse(request.body);
    const army = await stockStoreCommand(db, scheduler, { accountId: account.id, armyId: id, grain, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/dismiss', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { units } = dismissBody.parse(request.body);
    const { village } = await dismissUnitsCommand(db, scheduler, { accountId: account.id, villageId: id, units, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/stance', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { stance } = stanceBody.parse(request.body);
    const army = await armyStanceCommand(db, scheduler, { accountId: account.id, armyId: id, stance, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // Whether the army fights to the last man.
  app.post('/v1/armies/:id/last-stand', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { lastStand } = lastStandBody.parse(request.body);
    const army = await armyLastStandCommand(db, scheduler, { accountId: account.id, armyId: id, lastStand, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // Whether the army comes home by itself once its errand is done.
  app.post('/v1/armies/:id/return-home', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { returnHome } = returnHomeBody.parse(request.body);
    const army = await armyReturnHomeCommand(db, scheduler, { accountId: account.id, armyId: id, returnHome, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/recall', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const army = await recallArmyCommand(db, scheduler, { accountId: account.id, armyId: id, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/forts', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = hexBody.parse(request.body);
    const fort = await buildFortCommand(db, scheduler, { accountId: account.id, villageId: id, cell: body, now: clock() });
    return { fort: fortView(fort), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/crossings', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = crossingBody.parse(request.body);
    await buildCrossingCommand(db, scheduler, { accountId: account.id, villageId: id, a: body.a, b: body.b, now: clock() });
    const worldId = (await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [id])).rows[0]!.world_id;
    return fullWorldView(Number(worldId));
  });

  app.post('/v1/villages/:id/shipyards/:shipyardId', async (request) => {
    const account = await authenticate(db, request);
    const { id, shipyardId } = shipyardParams.parse(request.params);
    await payShipyardCommand(db, scheduler, { accountId: account.id, villageId: id, shipyardId, now: clock() });
    const worldId = (await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [id])).rows[0]!.world_id;
    return fullWorldView(Number(worldId));
  });

  // Reshapes a hex near the village: clear, plant, drain, flood, soak, or
  // dig a river on along its edge toward a neighbour (field.json terraform).
  app.post('/v1/villages/:id/terraform', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = terraformBody.parse(request.body);
    await terraformCommand(db, scheduler, { accountId: account.id, villageId: id, cell: { q: body.q, r: body.r }, action: body.action, toward: body.toward ?? null, now: clock() });
    const worldId = (await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [id])).rows[0]!.world_id;
    return fullWorldView(Number(worldId));
  });

  app.post('/v1/villages/:id/roads', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = crossingBody.parse(request.body);
    await buildRoadCommand(db, scheduler, { accountId: account.id, villageId: id, a: body.a, b: body.b, now: clock() });
    const worldId = (await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [id])).rows[0]!.world_id;
    return fullWorldView(Number(worldId));
  });

  // A wall or gatehouse along an edge (field.json edgeWalls): the first
  // tier, or the next on one standing.
  app.post('/v1/villages/:id/walls', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = edgeWallBody.parse(request.body);
    await buildEdgeWallCommand(db, scheduler, { accountId: account.id, villageId: id, a: body.a, b: body.b, kind: body.kind, bank: body.bank ?? null, now: clock() });
    const worldId = (await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [id])).rows[0]!.world_id;
    return fullWorldView(Number(worldId));
  });

  app.post('/v1/villages/:id/walls/tear', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = tearWallBody.parse(request.body);
    await tearDownEdgeWallCommand(db, scheduler, { accountId: account.id, villageId: id, a: body.a, b: body.b, bank: body.bank ?? null, now: clock() });
    const worldId = (await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [id])).rows[0]!.world_id;
    return fullWorldView(Number(worldId));
  });

  // How low a settlement's grain may fall for armies (null: the default).
  app.put('/v1/villages/:id/army-floor', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { grain } = floorBody.parse(request.body);
    await setVillageFloorCommand(db, { accountId: account.id, villageId: id, grain, now: clock() });
    return { armyFloor: grain === null ? null : Math.floor(grain), serverTime: clock().toISOString() };
  });

  // Whether the village's garrison answers battles nearby.
  app.put('/v1/villages/:id/answer', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { answer } = answerBody.parse(request.body);
    await setAnswerBattlesCommand(db, { accountId: account.id, villageId: id, answer, now: clock() });
    return { answerBattles: answer, serverTime: clock().toISOString() };
  });

  // How low a fort's grain may fall for armies (null: 0).
  app.put('/v1/forts/:id/army-floor', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { grain } = floorBody.parse(request.body);
    const fort = await setFortFloorCommand(db, { accountId: account.id, fortId: id, grain, now: clock() });
    return { fort: fortView(fort), serverTime: clock().toISOString() };
  });

  // Raises a fort's building (on `plot`, of `kind`) a level.
  app.post('/v1/forts/:id/build', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { plot, kind } = fortBuildBody.parse(request.body);
    const fort = await buildInFortCommand(db, scheduler, { accountId: account.id, fortId: id, plot, kind, now: clock() });
    return { fort: fortView(fort), serverTime: clock().toISOString() };
  });

  // Tears a fort down.
  app.delete('/v1/forts/:id', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await tearDownFortCommand(db, scheduler, { accountId: account.id, fortId: id, now: clock() });
    return { serverTime: clock().toISOString() };
  });

  // An army out in the field (or in a fort) sets out on a raid beyond the
  // map's edge, or a strike on a gathering horde, from where it stands.
  app.post('/v1/armies/:id/raid', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { front, depth } = armyRaidBody.parse(request.body);
    const army = await armyExpeditionCommand(db, scheduler, { accountId: account.id, armyId: id, order: { front, depth }, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/expedition', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = armyExpeditionBody.parse(request.body);
    const army = await armyFrontExpeditionCommand(db, scheduler, { accountId: account.id, armyId: id, ...body, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // A new route on for an expedition under way (the places it has been and
  // the one it is heading to stay); turning it back is /recall.
  app.post('/v1/armies/:id/expedition-route', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = expeditionRouteBody.parse(request.body);
    const army = await expeditionRouteCommand(db, scheduler, { accountId: account.id, armyId: id, ...body, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // An expedition's map as its army sees it now.
  app.get('/v1/armies/:id/front-map', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    return { map: await expeditionMapQuery(db, scheduler, { accountId: account.id, armyId: id, now: clock() }), serverTime: clock().toISOString() };
  });

  app.post('/v1/armies/:id/strike', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { waveId } = armyStrikeBody.parse(request.body);
    const army = await armyExpeditionCommand(db, scheduler, { accountId: account.id, armyId: id, order: { waveId }, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // An army's home: another of its owner's settlements.
  app.post('/v1/armies/:id/home', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { villageId } = armyHomeBody.parse(request.body);
    const army = await armyHomeCommand(db, scheduler, { accountId: account.id, armyId: id, villageId, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // Whether a standing army answers battles nearby.
  app.post('/v1/armies/:id/respond', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { respond } = respondBody.parse(request.body);
    const army = await armyRespondCommand(db, scheduler, { accountId: account.id, armyId: id, respond, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // The hero joins an army (at once where they stand, else on friendly ground by
  // walking there) or leaves one.
  app.post('/v1/armies/:id/hero', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { join } = armyHeroBody.parse(request.body);
    const army = await armyHeroCommand(db, scheduler, { accountId: account.id, armyId: id, join, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // A general takes command of an army, or the one leading it leaves (null).
  app.post('/v1/armies/:id/general', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { generalId } = armyGeneralBody.parse(request.body);
    const army = await armyGeneralCommand(db, scheduler, { accountId: account.id, armyId: id, generalId, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // Another standing army of the caller's on the same hex joins this one.
  app.post('/v1/armies/:id/merge', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { armyId } = mergeBody.parse(request.body);
    const army = await mergeArmiesCommand(db, scheduler, { accountId: account.id, armyId: id, otherId: armyId, now: clock() });
    return { army: armyView(army), serverTime: clock().toISOString() };
  });

  // A new army group (data/armies.json groups) in a world: its troops are
  // recruited by themselves from the owner's closest settlements.
  app.post('/v1/worlds/:id/army-groups', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    const body = armyGroupBody.parse(request.body);
    const group = await createArmyGroupCommand(db, scheduler, { accountId: account.id, worldId: id, ...body, now: clock() });
    return { armyGroup: armyGroupView(group), serverTime: clock().toISOString() };
  });

  // Renames a group, or gives it another home or composition.
  app.post('/v1/army-groups/:id', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = armyGroupUpdateBody.parse(request.body);
    const group = await updateArmyGroupCommand(db, scheduler, { accountId: account.id, groupId: id, ...body, now: clock() });
    return { armyGroup: armyGroupView(group), serverTime: clock().toISOString() };
  });

  // Gives a group up (its army stays).
  app.post('/v1/army-groups/:id/disband', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await disbandArmyGroupCommand(db, scheduler, { accountId: account.id, groupId: id, now: clock() });
    return { ok: true, serverTime: clock().toISOString() };
  });

  // Some of a standing army's troops become an army of their own.
  app.post('/v1/armies/:id/split', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = splitBody.parse(request.body);
    const { army, split } = await splitArmyCommand(db, scheduler, { accountId: account.id, armyId: id, ...body, now: clock() });
    return { army: armyView(army), split: armyView(split), serverTime: clock().toISOString() };
  });

  // Sends from the village what the group's research still needs (or as
  // much of each as asked, up to that).
  app.post('/v1/villages/:id/research/fund', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = fundBody.parse(request.body ?? undefined);
    const { village, research } = await fundResearchCommand(db, scheduler, { accountId: account.id, villageId: id, now: clock(), ...(body?.amounts ? { amounts: body.amounts } : {}) });
    return { village: villageView(village), research: researchView(research), serverTime: clock().toISOString() };
  });

  // Queues a tech behind the one under way, paid in full from the village.
  app.post('/v1/villages/:id/research/queue', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { tech } = researchBody.parse(request.body);
    const { village, queued } = await queueResearchCommand(db, scheduler, { accountId: account.id, villageId: id, tech, now: clock() });
    return { village: villageView(village), queued: queuedTechView(queued), serverTime: clock().toISOString() };
  });

  // The caller's research goal: a tech (null: none). The group's scholars
  // take up what the members' goals call for (research.json goals).
  app.put('/v1/worlds/:id/research/goal', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    const { tech } = z.object({ tech: z.string().nullable() }).parse(request.body);
    await setResearchGoalCommand(db, scheduler, { accountId: account.id, worldId: id, tech, now: clock() });
    return fullWorldView(id);
  });

  // The share of the caller's production given to the research (percent).
  app.put('/v1/worlds/:id/research/share', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    const { share } = z.object({ share: z.number().int() }).parse(request.body);
    await setResearchShareCommand(db, scheduler, { accountId: account.id, worldId: id, share, now: clock() });
    return fullWorldView(id);
  });

  // One of the caller's Svarog's Embers given to a tech, ahead of its turn.
  app.post('/v1/worlds/:id/research/embers', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    const { tech } = researchBody.parse(request.body);
    await giveResearchEmberCommand(db, scheduler, { accountId: account.id, worldId: id, tech, now: clock() });
    return fullWorldView(id);
  });

  // Takes a queued tech off the queue, refunded.
  app.post('/v1/worlds/:id/research-queue/cancel', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { entry } = queueEntryBody.parse(request.body);
    const { queue } = await cancelQueuedResearchCommand(db, scheduler, { worldId: id, accountId: account.id, id: entry, now: clock() });
    return { researchQueue: queue.map(queuedTechView), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/research', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = researchBody.parse(request.body);
    const { village, research } = await startResearchCommand(db, scheduler, { accountId: account.id, villageId: id, tech: body.tech, now: clock() });
    return { village: villageView(village), research: researchView(research), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/found', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = foundBody.parse(request.body);
    const { village, expedition } = await foundVillageCommand(db, scheduler, {
      accountId: account.id,
      villageId: id,
      q: body.q,
      r: body.r,
      ...(body.name ? { name: body.name } : {}),
      now: clock(),
    });
    return { village: villageView(village), expedition: expeditionView(expedition), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/caravans', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = caravanBody.parse(request.body);
    const { village, caravan } = await sendCaravanCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { village: villageView(village), caravan: caravanView(caravan), serverTime: clock().toISOString() };
  });

  app.post('/v1/caravans/:id/reroute', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const turn = rerouteBody.parse(request.body);
    const caravan = await rerouteCaravanCommand(db, scheduler, { accountId: account.id, caravanId: id, turn, now: clock() });
    return { caravan: caravanView(caravan), serverTime: clock().toISOString() };
  });

  // The Market's bounty board: post, call off, take.
  app.post('/v1/villages/:id/bounties', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = bountyBody.parse(request.body);
    const { village, bounty } = await postBountyCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { village: villageView(village), bounty: bountyView(bounty), serverTime: clock().toISOString() };
  });

  app.post('/v1/bounties/:id/cancel', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { village } = await cancelBountyCommand(db, scheduler, { accountId: account.id, bountyId: id, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  app.post('/v1/bounties/:id/take', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { villageId } = takeBountyBody.parse(request.body);
    const { village } = await takeBountyCommand(db, scheduler, { accountId: account.id, villageId, bountyId: id, now: clock() });
    return { village: villageView(village), serverTime: clock().toISOString() };
  });

  // The Blacksmith forges the next level of a unit's line (smithing.json),
  // or queues it while busy.
  app.post('/v1/villages/:id/smith', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { unit, line } = smithBody.parse(request.body);
    const { village, work, queued } = await startSmithingCommand(db, scheduler, { accountId: account.id, villageId: id, unit, line, now: clock() });
    return { village: villageView(village), smithWork: work, smithQueued: queued, serverTime: clock().toISOString() };
  });

  // Takes an improvement off the Blacksmith's queue, refunded.
  app.post('/v1/worlds/:id/smith-queue/cancel', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { index } = queueIndexBody.parse(request.body);
    const { refund, queue } = await cancelSmithingCommand(db, scheduler, { worldId: id, accountId: account.id, index, now: clock() });
    return { refund, smithQueue: queue, serverTime: clock().toISOString() };
  });

  // A merchant caravan to another settlement (null: the Holy City).

  app.post('/v1/villages/:id/caravans/merchant', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const { destinationVillageId } = merchantBody.parse(request.body);
    const { village, caravan } = await merchantCaravanCommand(db, scheduler, { accountId: account.id, villageId: id, destinationVillageId, now: clock() });
    return { village: villageView(village), caravan: caravanView(caravan), serverTime: clock().toISOString() };
  });

  app.post('/v1/villages/:id/caravans/fetch', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    const body = fetchBody.parse(request.body);
    const { village, caravan } = await fetchFromVaultCommand(db, scheduler, { accountId: account.id, villageId: id, ...body, now: clock() });
    return { village: villageView(village), caravan: caravanView(caravan), serverTime: clock().toISOString() };
  });

  app.post('/v1/worlds/:id/vault/upgrade', async (request) => {
    const account = await authenticate(db, request);
    const { id } = idParams.parse(request.params);
    await requireMember(account, id);
    const vault = await upgradeVaultCommand(db, scheduler, { worldId: id, now: clock() });
    return { vault: vaultView(scheduler.data, vault), serverTime: clock().toISOString() };
  });

  if (deps.live) {
    const live = deps.live;
    app.get(
      '/v1/live',
      {
        websocket: true,
        preValidation: async (request) => {
          (request as FastifyRequest & { account?: Account }).account = await authenticate(db, request);
        },
      },
      (socket, request) => {
        const account = (request as FastifyRequest & { account?: Account }).account!;
        live.attach(socket, account);
      },
    );
  }

  return app;
}
