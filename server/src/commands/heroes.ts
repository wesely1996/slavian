import type { HeroSlot, TerrainId } from '../data/index.js';
import { loadLand } from '../db/rivers.js';
import { loadHero, saveHero, type Hero } from '../db/heroes.js';
import { notifyWorld } from '../db/notify.js';
import type { Db, DbClient } from '../db/pool.js';
import { loadVillage } from '../db/villages.js';
import { loadHexes, type World } from '../db/worlds.js';
import { RuleError } from '../errors.js';
import { scheduleEvent, type SchedulerDeps } from '../scheduler/events.js';
import type { HeroPayload } from '../scheduler/heroes.js';
import { startQuest, cancelQuest } from '../scheduler/quests.js';
import { refreshBonuses } from '../scheduler/research.js';
import { withWorld } from '../scheduler/world.js';
import { becomeLegend, equip, godForge, heroFactor, learnSkill, unequip } from '../sim/heroes.js';
import { spendEmbers } from '../db/worlds.js';
import { hex } from '../sim/hex.js';
import { roadRoute } from '../sim/logistics.js';

interface HeroCommandInput {
  accountId: number;
  worldId: number;
  now: Date;
}

// Runs a change to the caller's hero with the world locked and caught up.
async function heroCommand(
  db: Db,
  deps: SchedulerDeps,
  input: HeroCommandInput,
  apply: (ctx: { client: DbClient; world: World; hero: Hero }) => Promise<Hero>,
): Promise<Hero> {
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    const hero = await loadHero(client, world.id, input.accountId);
    const next = await apply({ client, world, hero });
    await saveHero(client, next);
    await notifyWorld(client, { worldId: world.id, type: 'heroes' });
    return next;
  });
}

// Sends the hero on one of the quests it is offered.
export async function startQuestCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput & { offer: string }): Promise<Hero> {
  return heroCommand(db, deps, input, ({ client, world, hero }) => startQuest(client, deps.data, world, hero, input.offer, input.now));
}

// Calls off the hero's quest: it turns for home.
export async function cancelQuestCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput): Promise<Hero> {
  return heroCommand(db, deps, input, ({ client, world, hero }) => cancelQuest(client, deps.data, world, hero, input.now));
}

// Sends the hero to another of the caller's villages.
export async function moveHeroCommand(
  db: Db,
  deps: SchedulerDeps,
  input: HeroCommandInput & { villageId: number },
): Promise<Hero> {
  return heroCommand(db, deps, input, async ({ client, world, hero }) => {
    if (hero.status === 'wounded') throw new RuleError(`${hero.name} is wounded`);
    if (hero.status === 'traveling') throw new RuleError(`${hero.name} is already on the road`);
    if (hero.status === 'with_army') throw new RuleError(`${hero.name} is leading an army`);
    if (hero.status === 'questing') throw new RuleError(`${hero.name} is away on a quest`);
    if (hero.villageId === input.villageId) throw new RuleError(`${hero.name} is already there`);
    const destination = await loadVillage(client, input.villageId).catch(() => null);
    if (!destination || destination.worldId !== world.id || destination.ownerAccountId !== input.accountId) {
      throw new RuleError('Heroes only travel between your own villages');
    }
    const from = hero.villageId === null ? null : await loadVillage(client, hero.villageId);
    if (!from) throw new RuleError(`${hero.name} has no village to leave from`);
    if (from.state.besieged) throw new RuleError(`${hero.name} won't leave ${from.name} in the middle of a battle`);
    const terrain = await loadLand(client, world.id);
    const path = roadRoute(deps.data, terrain, hex(from.q, from.r), hex(destination.q, destination.r), deps.data.heroes.speed * heroFactor(deps.data, hero.kind, 'heroSpeed', hero.legend), world.speed);
    const arrivesAt = new Date(input.now.getTime() + path.at(-1)!.atMs);
    const payload: HeroPayload = { accountId: input.accountId };
    await scheduleEvent(client, world.id, arrivesAt, 'hero_arrive', payload);
    return { ...hero, status: 'traveling', villageId: destination.id, path, departsAt: input.now, arrivesAt };
  });
}

export async function learnSkillCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput & { skill: string }): Promise<Hero> {
  return heroCommand(db, deps, input, async ({ client, world, hero }) => {
    const next = { ...hero, ...learnSkill(deps.data, hero, input.skill) };
    // A realm skill counts in every village and army of the player's.
    if (deps.data.heroes.skills[input.skill]?.scope === 'realm') {
      await saveHero(client, next);
      await refreshBonuses(client, deps.data, world, [hero.accountId], input.now);
    }
    return next;
  });
}

// The hero's apotheosis: at the highest level it becomes a legend.
export async function becomeLegendCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput & { legend: string }): Promise<Hero> {
  return heroCommand(db, deps, input, async ({ hero }) => ({ ...hero, ...becomeLegend(deps.data, hero, input.legend) }));
}

export async function equipCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput & { item: string }): Promise<Hero> {
  return heroCommand(db, deps, input, async ({ hero }) => ({ ...hero, ...equip(deps.data, hero, input.item) }));
}

export async function unequipCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput & { slot: HeroSlot }): Promise<Hero> {
  return heroCommand(db, deps, input, async ({ hero }) => ({ ...hero, ...unequip(hero, input.slot) }));
}

export async function renameHeroCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput & { name: string }): Promise<Hero> {
  return heroCommand(db, deps, input, async ({ hero }) => ({ ...hero, name: input.name }));
}

// The Holy City's God Forge: gear from the pack and a Svarog's Ember for a
// blessed item.
export async function godForgeCommand(db: Db, deps: SchedulerDeps, input: HeroCommandInput & { items: string[]; blessed: string }): Promise<Hero> {
  return heroCommand(db, deps, input, async ({ client, world, hero }) => {
    if (world.status !== 'running') throw new RuleError('The God Forge is cold outside a running world');
    const forged = godForge(deps.data, hero, input.items, input.blessed);
    const embers = deps.data.heroes.godForge.embers;
    if (embers > 0 && !(await spendEmbers(client, world.id, hero.accountId, embers))) {
      throw new RuleError(`The God Forge takes ${embers} Svarog's Ember${embers === 1 ? '' : 's'}`);
    }
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return { ...hero, inventory: [...forged.inventory] };
  });
}
