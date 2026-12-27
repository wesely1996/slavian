// Daily map events on the scheduler (data/events.json, sim/events.ts):
// map_event raises the day's event and plans the next day's; map_event_end
// takes it away again when its time is up, unless an army is on its way (or,
// for a shipyard, someone has sent resources), and the horde hates the more
// for it (scheduler/eventOutcomes.ts). A paid-for shipyard builds
// its boat (shipyard_done), struck by raiders (shipyard_raid) on the way.
import { seasonAt, seasonDefense } from '../sim/seasons.js';
import { achieveAll } from './achievements.js';
import { villageBonuses } from '../sim/clans.js';
import { z } from 'zod';
import { combatants, withIntel } from '../sim/scouting.js';
import type { GameData, TerrainId } from '../data/index.js';
import { armiesHolding, saveArmy } from '../db/armies.js';
import { deleteCamp, loadCamp } from '../db/camps.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { listRiverEdges } from '../db/rivers.js';
import { deleteShipyard, insertShipyard, listShipyards, loadShipyard, saveShipyard, type Shipyard } from '../db/shipyards.js';
import { deleteSite, insertHardSite, listSites, loadSite } from '../db/sites.js';
import { listVillages, loadVillage, saveVillageState } from '../db/villages.js';
import { RuleError } from '../errors.js';
import { playerStats, total } from '../sim/battle.js';
import { repelRaid } from '../sim/camps.js';
import { listMembers, loadHexes, markEventRisen, risenEvents, setHexTerrain, type World } from '../db/worlds.js';
import { eventFront, isTradingPlace, PLACE_LAND, PROJECT_NAMES, planMapEvent, type TradingPlace } from '../sim/events.js';
import { hex, hexKey, hexDistance } from '../sim/hex.js';
import type { Front } from '../sim/mapgen.js';
import { addDonation, amountsAt, mapResources, RESOURCE_KINDS, spend, type Resources } from '../sim/resources.js';
import { armyLosses, sendHome } from './armies.js';
import { createCamp } from './camps.js';
import { ritualEnds, startRitual } from './cultists.js';
import { bountyTotal, failEvent, rewardEvent } from './eventOutcomes.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { takenHexes } from './horde.js';
import { tell } from './notices.js';
import { refreshBonuses } from './research.js';
import { armyQuestGone } from './quests.js';
import { groundOf, roadAt } from './ground.js';
import { commandOf } from '../sim/lines.js';
import { heroWithArmy } from '../db/heroes.js';
import { generalWithArmy } from '../db/generals.js';

const MS_PER_HOUR = 3_600_000;
const mapEventPayload = z.object({ day: z.number().int().positive() });
const mapEventEndPayload = z.object({ campId: z.number().int().optional(), siteId: z.number().int().optional(), shipyardId: z.number().int().optional() });
const shipyardPayload = z.object({ shipyardId: z.number().int() });

// What each trading place's notices say (English templates, i18n.ts): its
// rising, its building begun, a raid held or not, work set back, lost
// (overrun or left unpaid), and standing.
type Words = { title: string; body: string };
const PLACE_WORDS: Record<TradingPlace, { rises: Words; begun: Words; held: string; broken: string; setback: Words; overrun: string; left: string; stands: Words }> = {
  mountain_city: {
    rises: { title: 'Masons would raise a city in the mountain at ({q}, {r})', body: 'Send them resources from your villages, and they build a city that makes every village of yours produce {bonus}% more, for good, with a bounty of at least {bounty} resources for everyone. Monsters from under the mountain will strike while it is built; armies standing there fight them. If nobody pays, the next horde from the {front} hates you the more.' },
    begun: { title: 'The mountain city at ({q}, {r}) is begun', body: 'Monsters from under the mountain will strike every {every} hours until it stands; armies standing there fight them.' },
    held: 'Your army drove the monsters back under the mountain at ({q}, {r})',
    broken: 'Monsters from under the mountain broke your army at ({q}, {r})',
    setback: { title: 'Monsters wrecked work on the mountain city at ({q}, {r})', body: 'The city is set back {hours} hours. Struck down {burns} times of {most}: at {most} the masons give up. Armies standing there fight the next monsters.' },
    overrun: 'Monsters from under the mountain overran the city at ({q}, {r})',
    left: 'The masons at ({q}, {r}) gave up and left',
    stands: { title: 'The mountain city at ({q}, {r}) stands', body: "Its trade makes every village of yours produce {bonus}% more of every resource, for good. The masons' bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron." },
  },
  forest_fortress: {
    rises: { title: 'Woodsmen would raise a fortress in the forest at ({q}, {r})', body: 'Send them resources from your villages, and they build a fortress that trades its timber for your grain, {per} wood for each grain a caravan brings, for good, with a bounty of at least {bounty} resources for everyone. Beasts of the forest will strike while it is built; armies standing there fight them. If nobody pays, the next horde from the {front} hates you the more.' },
    begun: { title: 'The forest fortress at ({q}, {r}) is begun', body: 'Beasts of the forest will strike every {every} hours until it stands; armies standing there fight them.' },
    held: 'Your army drove the beasts back into the forest at ({q}, {r})',
    broken: 'Beasts of the forest broke your army at ({q}, {r})',
    setback: { title: 'Beasts wrecked work on the forest fortress at ({q}, {r})', body: 'The fortress is set back {hours} hours. Struck down {burns} times of {most}: at {most} the woodsmen give up. Armies standing there fight the next beasts.' },
    overrun: 'Beasts of the forest overran the fortress at ({q}, {r})',
    left: 'The woodsmen at ({q}, {r}) gave up and left',
    stands: { title: 'The forest fortress at ({q}, {r}) stands', body: "A caravan that brings it grain brings back {per} wood for each, for good. The woodsmen's bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron." },
  },
  mountain_mine: {
    rises: { title: 'Miners would open a great mine in the mountain at ({q}, {r})', body: 'Send them resources from your villages, and they open a great mine that trades its iron for your grain, {per} iron for each grain a caravan brings, for good, with a bounty of at least {bounty} resources for everyone. Monsters from under the mountain will strike while it is dug; armies standing there fight them. If nobody pays, the next horde from the {front} hates you the more.' },
    begun: { title: 'The great mountain mine at ({q}, {r}) is begun', body: 'Monsters from under the mountain will strike every {every} hours until the mine is open; armies standing there fight them.' },
    held: 'Your army drove the monsters back under the mountain at ({q}, {r})',
    broken: 'Monsters from under the mountain broke your army at ({q}, {r})',
    setback: { title: 'Monsters wrecked work on the great mountain mine at ({q}, {r})', body: 'The mine is set back {hours} hours. Struck down {burns} times of {most}: at {most} the miners give up. Armies standing there fight the next monsters.' },
    overrun: 'Monsters from under the mountain overran the mine at ({q}, {r})',
    left: 'The miners at ({q}, {r}) gave up and left',
    stands: { title: 'The great mountain mine at ({q}, {r}) is open', body: "A caravan that brings it grain brings back {per} iron for each, for good. The miners' bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron." },
  },
};

// The numbers a trading place's notices fill in: its production bonus (a
// mountain city's) and what it trades for each grain.
function placeVars(data: GameData, kind: TradingPlace): Record<string, number> {
  return { per: data.events.kinds[kind].trade.perGrain, ...(kind === 'mountain_city' ? { bonus: Math.round(data.events.kinds.mountain_city.productionBonus * 100) } : {}) };
}

function hoursMs(hours: number, worldSpeed: number): number {
  return Math.round((hours * MS_PER_HOUR) / worldSpeed);
}

// A running world has its next day's event planned (a new run: the first
// a game day in; one from before daily events: the next day to come).
export async function ensureMapEvents(client: DbClient, data: GameData, world: World, now: Date): Promise<void> {
  if (world.status !== 'running' || !world.startedAt) return;
  const { rows } = await client.query("SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'map_event' AND status = 'pending'", [world.id]);
  if (rows.length) return;
  const every = hoursMs(data.events.everyHours, world.speed);
  const day = Math.max(1, Math.floor((now.getTime() - world.startedAt.getTime()) / every) + 1);
  await scheduleEvent(client, world.id, new Date(world.startedAt.getTime() + day * every), 'map_event', { day });
}

export const mapEventHandlers: HandlerRegistry = {
  async map_event({ client, data, world }, event) {
    const { day } = mapEventPayload.parse(event.payload);
    if (world.status !== 'running') return;
    const at = event.dueAt;
    const terrain = new Map<string, TerrainId>((await loadHexes(client, world.id)).map(([q, r, t]) => [`${q},${r}`, t] as const));
    const villages = (await listVillages(client, world.id)).filter((v) => !v.ruin && v.ownerAccountId !== null);
    const plan = planMapEvent(data, {
      terrain,
      radius: world.radius ?? 0,
      villages: villages.map((v) => hex(v.q, v.r)),
      taken: await takenHexes(client, world.id),
      sites: (await listSites(client, world.id)).map((s) => hex(s.q, s.r)),
      // (The heartland's: not those of the enemy lands.)
      rivers: (await listRiverEdges(client, world.id)).filter((e) => terrain.has(hexKey(e.a)) && terrain.has(hexKey(e.b))),
      shipyards: (await listShipyards(client, world.id)).map((s) => ({ cell: hex(s.q, s.r), edge: s.edge })),
      activeFronts: world.activeFronts,
      seed: world.seed,
      risen: await risenEvents(client, world.id),
      day,
      players: (await listMembers(client, world.id)).length,
    });
    const endsAt = new Date(at.getTime() + hoursMs(data.events.lastsHours, world.speed));
    if (plan?.kind === 'captives') {
      const camp = await createCamp(client, data, world, { kind: 'captives', front: plan.front, q: plan.cell.q, r: plan.cell.r, units: plan.guards, waveId: null, reward: plan.reward, endsAt }, at);
      await scheduleEvent(client, world.id, endsAt, 'map_event_end', { campId: camp.id });
    } else if (plan?.kind === 'ruin') {
      const siteId = await insertHardSite(client, world.id, plan.site, endsAt);
      await scheduleEvent(client, world.id, endsAt, 'map_event_end', { siteId });
    } else if (plan?.kind === 'ritual') {
      await startRitual(client, data, world, plan, at);
    } else if (plan?.kind === 'shipyard') {
      const shipyardId = await insertShipyard(client, world.id, { cell: plan.cell, edge: plan.edge, cost: data.events.kinds.shipyard.cost, front: plan.front, raiders: plan.raiders, endsAt });
      await scheduleEvent(client, world.id, endsAt, 'map_event_end', { shipyardId });
    } else if (plan && isTradingPlace(plan.kind)) {
      await raiseTradingPlace(client, data, world, plan.kind, plan, at);
    }
    // One that rises once a run has had its run.
    if (plan && data.events.oncePerRun.includes(plan.kind)) await markEventRisen(client, world.id, plan.kind);
    if (plan) {
      const vars = { q: plan.cell.q, r: plan.cell.r, front: eventFront(plan.cell, world.activeFronts), bounty: bountyTotal(data, world, at) };
      await tellAll(client, world, plan.kind === 'captives'
        ? { kind: 'event', tier: 'push', title: 'Captives are held at ({q}, {r})', body: 'Clear the camp to free them before they are taken away, for a bounty of at least {bounty} resources. If they are taken, the next horde from the {front} hates you the more.', vars }
        : plan.kind === 'ritual'
          ? { kind: 'event', tier: 'push', title: 'Cultists of Černobog gather at ({q}, {r})', body: 'They work a dark ritual. Scatter them before it ends, for a bounty of at least {bounty} resources; every soldier who falls fighting them brings its end nearer. If it ends, something terrible walks.', vars }
        : plan.kind === 'ruin'
          ? { kind: 'event', tier: 'push', title: 'A forbidding ruin rises at ({q}, {r})', body: 'Strong guardians watch it, and rich finds lie within, for a while. Searching it brings a bounty of at least {bounty} resources; left alone, it rouses the next horde from the {front}.', vars }
        : isTradingPlace(plan.kind)
          ? { kind: 'event', tier: 'push', ...PLACE_WORDS[plan.kind].rises, vars: { ...vars, ...placeVars(data, plan.kind) } }
          : { kind: 'event', tier: 'push', title: 'Boatwrights wait at ({q}, {r})', body: 'Send them resources from your villages, and they build a boat that carries armies and caravans fast along the river, with a bounty of at least {bounty} resources for everyone. If nobody does, the next horde from the {front} hates you the more.', vars }, at);
      await notifyWorld(client, { worldId: world.id, type: 'world' });
    }
    await scheduleEvent(client, world.id, new Date(at.getTime() + hoursMs(data.events.everyHours, world.speed)), 'map_event', { day: day + 1 });
  },

  // Its time is up: gone, unless an army is already on its way to it.
  async map_event_end({ client, data, world }, event) {
    const { campId, siteId, shipyardId } = mapEventEndPayload.parse(event.payload);
    if (campId !== undefined) {
      const camp = await loadCamp(client, campId);
      if (!camp || camp.status !== 'active') return;
      // A ritual waits for nobody.
      if (camp.kind === 'cultists') return ritualEnds(client, data, world, camp.id, event.dueAt);
      if ((await armiesHolding(client, world.id, camp.q, camp.r, ['marching', 'engaged'])).some((a) => a.orders === 'clear')) return;
      await deleteCamp(client, camp.id);
      if (await armyQuestGone(client, data, world, camp.quest, event.dueAt)) return notifyWorld(client, { worldId: world.id, type: 'world' });
      await failEvent(client, data, world, camp.front as Front, 'The captives at ({q}, {r}) were taken away', { q: camp.q, r: camp.r }, event.dueAt);
    }
    if (siteId !== undefined) {
      const site = await loadSite(client, siteId);
      if (!site || site.status !== 'unexplored') return;
      if ((await armiesHolding(client, world.id, site.q, site.r, ['marching', 'engaged', 'stationed'])).some((a) => a.orders === 'explore')) return;
      await deleteSite(client, site.id);
      if (await armyQuestGone(client, data, world, site.quest, event.dueAt)) return notifyWorld(client, { worldId: world.id, type: 'world' });
      await failEvent(client, data, world, eventFront(hex(site.q, site.r), world.activeFronts), 'The forbidding ruin at ({q}, {r}) sank back into the earth', { q: site.q, r: site.r }, event.dueAt);
    }
    if (shipyardId !== undefined) {
      const shipyard = await loadShipyard(client, shipyardId);
      // Gone only if nobody has sent anything, nor has a caravan on its way.
      if (!shipyard || shipyard.status !== 'open' || total(shipyard.paid) > 0) return;
      const { rows: coming } = await client.query("SELECT 1 FROM caravans WHERE destination_shipyard_id = $1 AND status = 'outbound'", [shipyard.id]);
      if (coming.length) return;
      await loseProject(client, data, world, shipyard, event.dueAt);
      await failEvent(client, data, world, shipyard.front as Front, isTradingPlace(shipyard.kind) ? PLACE_WORDS[shipyard.kind].left : 'The boatwrights at ({q}, {r}) gave up and left', { q: shipyard.q, r: shipyard.r }, event.dueAt);
    }
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },

  // Raiders strike the shipyard: the armies standing on it fight them one
  // after another; if none drives them off, work is lost.
  async shipyard_raid({ client, data, world }, event) {
    const shipyard = await loadShipyard(client, shipyardPayload.parse(event.payload).shipyardId);
    if (!shipyard || shipyard.status !== 'building' || shipyard.nextRaidAt?.getTime() !== event.dueAt.getTime()) return;
    const rules = projectRules(data, shipyard);
    const place = isTradingPlace(shipyard.kind) ? PLACE_WORDS[shipyard.kind] : null;
    const at = event.dueAt;
    let raiders: Record<string, number> = { ...shipyard.raiders };
    const where = { q: shipyard.q, r: shipyard.r };
    for (const [i, army] of (await armiesHolding(client, world.id, shipyard.q, shipyard.r, ['stationed'])).entries()) {
      if (total(raiders) === 0) break;
      // Scouts alone stand aside.
      if (total(combatants(data, army.units)) === 0) continue;
      const home = await loadVillage(client, army.homeVillageId);
      const result = repelRaid(data, {
        army: combatants(data, army.units),
        armyStats: withIntel(data, army.units, playerStats(data, villageBonuses(data, home.state), false)),
        armyStance: army.stance,
        armyLastStand: army.lastStand,
        raiders,
        raiderStance: rules.raiderStance,
        front: shipyard.front as Front,
        seed: world.seed,
        season: seasonDefense(data, seasonAt(data, world, at).season),
        id: shipyard.id * 64 + shipyard.raids * 8 + i,
        ground: await groundOf(client, data, world.id, where),
        lines: {
          attacker: commandOf(data, []),
          defender: commandOf(data, [{ hero: await heroWithArmy(client, army.id), general: await generalWithArmy(client, army.id) }], await roadAt(client, world.id, where)),
        },
      });
      const lost: Record<string, number> = {};
      for (const [unit, n] of Object.entries(combatants(data, army.units))) if (n - (result.armyNow[unit] ?? 0) > 0) lost[unit] = n - (result.armyNow[unit] ?? 0);
      const after = await armyLosses(client, data, world, army, lost, at);
      const kills = total(raiders) - total(result.raidersNow);
      raiders = result.held ? {} : result.raidersNow;
      if (result.held && total(after.units) > 0) await saveArmy(client, after);
      else await sendHome(client, world, after, at, data);
      await tell(client, world, army.ownerAccountId, {
        kind: 'battle_result',
        tier: 'digest',
        title: place
          ? (result.held ? place.held : place.broken)
          : (result.held ? 'Your army drove the raiders off the shipyard at ({q}, {r})' : 'Raiders broke your army at the shipyard at ({q}, {r})'),
        body: '{kills} of them fell, for {lost} of yours.',
        vars: { ...where, kills, lost: total(lost) },
      }, at);
    }
    const held = total(raiders) === 0;
    // Burned too often, the boatwrights give up: the event is lost.
    if (!held && shipyard.burns + 1 >= rules.maxBurns) {
      await loseProject(client, data, world, shipyard, at);
      await failEvent(client, data, world, shipyard.front as Front, place ? place.overrun : 'Raiders burned the shipyard at ({q}, {r}) to the ground', where, at);
      await notifyWorld(client, { worldId: world.id, type: 'armies' });
      await notifyWorld(client, { worldId: world.id, type: 'world' });
      return;
    }
    const completesAt = held ? shipyard.completesAt! : new Date(shipyard.completesAt!.getTime() + hoursMs(rules.setbackHours, world.speed));
    const next = new Date(at.getTime() + hoursMs(rules.raidEveryHours, world.speed));
    const after: Shipyard = { ...shipyard, raids: shipyard.raids + 1, burns: shipyard.burns + (held ? 0 : 1), completesAt, nextRaidAt: next < completesAt ? next : null };
    await saveShipyard(client, after);
    if (!held) {
      await scheduleEvent(client, world.id, completesAt, 'shipyard_done', { shipyardId: shipyard.id });
      await tellAll(client, world, place
        ? { kind: 'site', tier: 'push', ...place.setback, vars: { ...where, hours: rules.setbackHours, burns: after.burns, most: rules.maxBurns } }
        : { kind: 'site', tier: 'push', title: 'Raiders burned work at the shipyard at ({q}, {r})', body: 'The boat is set back {hours} hours. Burned {burns} times of {most}: at {most} the boatwrights give up. Armies standing there fight the next raiders.', vars: { ...where, hours: rules.setbackHours, burns: after.burns, most: rules.maxBurns } }, at);
    }
    if (after.nextRaidAt) await scheduleEvent(client, world.id, after.nextRaidAt, 'shipyard_raid', { shipyardId: shipyard.id });
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },

  // The boat is done: from now on its river is a fast lane.
  // Every member gets the bounty.
  async shipyard_done({ client, data, world }, event) {
    const shipyard = await loadShipyard(client, shipyardPayload.parse(event.payload).shipyardId);
    if (!shipyard || shipyard.status !== 'building' || shipyard.completesAt?.getTime() !== event.dueAt.getTime()) return;
    await saveShipyard(client, { ...shipyard, status: 'done', nextRaidAt: null });
    // Armies guarding it that were told to come home once done turn back.
    for (const army of await armiesHolding(client, world.id, shipyard.q, shipyard.r, ['stationed'])) {
      if (army.returnHome) await sendHome(client, world, army, event.dueAt, data);
    }
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
    const members = await listMembers(client, world.id);
    if (isTradingPlace(shipyard.kind)) {
      // A mountain city: every member's villages produce the more, from now on.
      if (shipyard.kind === 'mountain_city') await refreshBonuses(client, data, world, members.map((m) => m.accountId), event.dueAt);
      for (const member of members) {
        await rewardEvent(client, data, world, member.accountId, { ...PLACE_WORDS[shipyard.kind].stands, vars: { q: shipyard.q, r: shipyard.r, ...placeVars(data, shipyard.kind) } }, event.dueAt);
      }
      await notifyWorld(client, { worldId: world.id, type: 'world' });
      return;
    }
    for (const member of members) {
      await rewardEvent(client, data, world, member.accountId, {
        title: 'The boat at ({q}, {r}) is ready',
        body: "Armies, caravans and scouts move fast between hexes along its river. The boatwrights' bounty for {village}: {wood} wood, {stone} stone, {grain} grain and {iron} iron.",
        vars: { q: shipyard.q, r: shipyard.r },
      }, event.dueAt);
    }
    await achieveAll(client, data, world, 'boat_built', event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },
};

async function tellAll(client: DbClient, world: World, notice: Parameters<typeof tell>[3], at: Date): Promise<void> {
  for (const member of await listMembers(client, world.id)) await tell(client, world, member.accountId, notice, at);
}

// A village sends what the shipyard still needs (as much as it has); once
// it is all paid, the boat is begun, and raiders come.
export async function payShipyard(client: DbClient, data: GameData, world: World, villageId: number, shipyardId: number, at: Date): Promise<Shipyard> {
  const shipyard = await loadShipyard(client, shipyardId);
  if (!shipyard || shipyard.worldId !== world.id) throw new RuleError('No such shipyard in this world');
  const rules = projectRules(data, shipyard);
  const city = isTradingPlace(shipyard.kind);
  const name = PROJECT_NAMES[shipyard.kind];
  if (shipyard.status !== 'open') throw new RuleError(`${name} is already paid for`);
  const village = await loadVillage(client, villageId);
  if (hexDistance(hex(village.q, village.r), hex(shipyard.q, shipyard.r)) > rules.range) throw new RuleError(`Villages within ${rules.range} hexes send to ${name.replace(/^The /, 'the ')}`);
  const have = amountsAt(village.state.ledger, at);
  const sent: Resources = mapResources((k) => Math.max(0, Math.min(shipyard.cost[k] - shipyard.paid[k], Math.floor(have[k]))));
  if (total(sent) === 0) throw new RuleError(city ? 'The village has nothing the builders need' : 'The village has nothing the shipyard needs');
  await saveVillageState(client, village.id, { ...village.state, ledger: spend(village.state.ledger, at, sent) });
  const after = await payIntoShipyard(client, data, world, shipyard, sent, at, village.ownerAccountId);
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  return after;
}

// Resources reach an open shipyard (from a village nearby, or by caravan):
// once it is all paid, the boat is begun, and raiders come.
export async function payIntoShipyard(client: DbClient, data: GameData, world: World, shipyard: Shipyard, sent: Resources, at: Date, donor: number | null): Promise<Shipyard> {
  const rules = projectRules(data, shipyard);
  const paid = mapResources((k) => shipyard.paid[k] + sent[k]);
  let after: Shipyard = { ...shipyard, paid, donors: addDonation(shipyard.donors, donor, sent) };
  if (RESOURCE_KINDS.every((k) => paid[k] >= shipyard.cost[k])) {
    const completesAt = new Date(at.getTime() + hoursMs(rules.buildHours, world.speed));
    const raid = new Date(at.getTime() + hoursMs(rules.raidEveryHours, world.speed));
    after = { ...after, status: 'building', completesAt, nextRaidAt: raid < completesAt ? raid : null };
    await scheduleEvent(client, world.id, completesAt, 'shipyard_done', { shipyardId: shipyard.id });
    if (after.nextRaidAt) await scheduleEvent(client, world.id, after.nextRaidAt, 'shipyard_raid', { shipyardId: shipyard.id });
    await tellAll(client, world, isTradingPlace(shipyard.kind)
      ? { kind: 'site', tier: 'push', ...PLACE_WORDS[shipyard.kind].begun, vars: { q: shipyard.q, r: shipyard.r, every: rules.raidEveryHours } }
      : { kind: 'site', tier: 'push', title: 'The boat at ({q}, {r}) is begun', body: 'Raiders will come every {every} hours until it is done; armies standing there fight them.', vars: { q: shipyard.q, r: shipyard.r, every: rules.raidEveryHours } }, at);
  }
  await saveShipyard(client, after);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return after;
}

// The rules a project is built by: a boat's, or a trading place's.
export function projectRules(data: GameData, project: Pick<Shipyard, 'kind'>) {
  return isTradingPlace(project.kind) ? data.events.kinds[project.kind] : data.events.kinds.shipyard;
}

// A mountain city rises (events.json mountain_city).
export async function raiseMountainCity(
  client: DbClient,
  data: GameData,
  world: World,
  plan: { cell: { q: number; r: number }; front: Front; raiders: Record<string, number> },
  at: Date,
): Promise<number> {
  return raiseTradingPlace(client, data, world, 'mountain_city', plan, at);
}

// A trading place rises (events.json): a mountain city's or mine's hex
// opens up as its own land (a forest fortress's stays forest), and its
// builders wait for resources until the event ends.
export async function raiseTradingPlace(
  client: DbClient,
  data: GameData,
  world: World,
  kind: TradingPlace,
  plan: { cell: { q: number; r: number }; front: Front; raiders: Record<string, number> },
  at: Date,
): Promise<number> {
  const endsAt = new Date(at.getTime() + hoursMs(data.events.lastsHours, world.speed));
  const cell = hex(plan.cell.q, plan.cell.r);
  const id = await insertShipyard(client, world.id, {
    kind, cell, edge: { a: cell, b: cell }, cost: data.events.kinds[kind].cost, front: plan.front, raiders: plan.raiders, endsAt,
  });
  const land = PLACE_LAND[kind].land;
  if (land) await setHexTerrain(client, world.id, cell.q, cell.r, land);
  await scheduleEvent(client, world.id, endsAt, 'map_event_end', { shipyardId: id });
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return id;
}

// A project lost (left unpaid, or struck down too often). A mountain
// city's or mine's hex turns back into mountain, and armies standing there
// or on their way go home.
async function loseProject(client: DbClient, data: GameData, world: World, project: Shipyard, at: Date): Promise<void> {
  await deleteShipyard(client, project.id);
  const lost = isTradingPlace(project.kind) ? PLACE_LAND[project.kind].lost : null;
  if (!lost) return;
  await setHexTerrain(client, world.id, project.q, project.r, lost);
  for (const army of await armiesHolding(client, world.id, project.q, project.r, ['stationed', 'marching'])) {
    await sendHome(client, world, army, at, data);
  }
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
}
