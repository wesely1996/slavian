// Caravans on the scheduler: caravan_arrive unloads (or loads, when
// fetching from the vault, or bringing back from the owner's own
// settlement or fort) at the far end; caravan_return brings home
// whatever the caravan carries back. vault_upgrade finishes a vault level.
// A caravan on a supply route fills a fort's grain store;
// one sent to a shipyard pays toward its boat.
import { addTally } from '../db/chronicle.js';
import { z } from 'zod';
import { loadCaravan, markCaravanDone, markReturning, saveCaravanRoute, type Caravan } from '../db/caravans.js';
import { notifyWorld } from '../db/notify.js';
import { loadVault, saveVault } from '../db/vaults.js';
import { loadHero, saveHero } from '../db/heroes.js';
import { handGear, takeFromPack } from '../sim/heroes.js';
import type { GameData } from '../data/index.js';
import { loadVillage, saveVillageState } from '../db/villages.js';
import type { DbClient } from '../db/pool.js';
import type { World } from '../db/worlds.js';
import type { Resources } from '../sim/resources.js';
import { merchantEarnings, receive, store, total, vaultCapacity, withdraw, withoutHalts } from '../sim/logistics.js';
import { addDonation, amountsAt, emptyResources, mapResources, spend } from '../sim/resources.js';
import { loadShipyard } from '../db/shipyards.js';
import { payIntoShipyard } from './mapEvents.js';
import { loadFort, setFortGrain } from '../db/forts.js';
import { grainCapacity } from '../sim/forts.js';
import { tell } from './notices.js';
import { planAmbushes } from './camps.js';
import { returnHome } from '../sim/village.js';
import { tradeOf } from '../sim/events.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';

export const caravanPayload = z.object({ caravanId: z.number().int() });
export type CaravanPayload = z.infer<typeof caravanPayload>;

// Merchants reached another player's settlement: it gets what they earned
// (as far as its stores hold), and its owner hears of it.
async function merchantsTraded(client: DbClient, world: World, caravan: Caravan, earned: Resources, at: Date): Promise<void> {
  const village = await loadVillage(client, caravan.destinationVillageId!).catch(() => null);
  if (!village || village.ruin || village.ownerAccountId === null) return;
  const received = receive(village.state.ledger, at, earned);
  await saveVillageState(client, village.id, { ...village.state, ledger: received.ledger });
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  const sender = await loadVillage(client, caravan.villageId);
  await tell(client, world, village.ownerAccountId, {
    kind: 'caravan_delivered',
    tier: 'digest',
    title: 'Merchants from {sender} traded at {village}',
    body: 'Their trade left {amount} resources.',
    vars: { sender: sender.name, village: village.name, amount: total(earned) - total(received.leftover) },
  }, at);
}

// A caravan with gear reached where it goes: gear it brings goes into the
// Holy City's armory, or to the hero of the player whose settlement it
// reached (who doesn't take what it already has); gear it fetches is taken
// from the armory, as much as is still there and its hero still lacks.
// Returns the gear that comes home with it.
async function handOverGear(client: DbClient, data: GameData, world: World, caravan: Caravan, at: Date): Promise<string[]> {
  const sender = await loadVillage(client, caravan.villageId);
  if (caravan.kind === 'fetch') {
    const vault = await loadVault(client, world.id);
    const hero = sender.ownerAccountId === null ? null : await loadHero(client, world.id, sender.ownerAccountId).catch(() => null);
    if (!hero) return [];
    const wanted = handGear(hero, caravan.gear).taken;
    const fetched: string[] = [];
    let armory = vault.armory;
    for (const item of wanted) {
      const { pack, missing } = takeFromPack(armory, [item]);
      if (missing) continue;
      armory = pack;
      fetched.push(item);
    }
    if (fetched.length > 0) await saveVault(client, { ...vault, armory });
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
    return fetched;
  }
  if (caravan.kind !== 'deliver' || caravan.destinationFortId !== null || caravan.destinationShipyardId !== null) return caravan.gear;
  if (caravan.destinationVillageId === null) {
    const vault = await loadVault(client, world.id);
    await saveVault(client, { ...vault, armory: [...vault.armory, ...caravan.gear] });
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
    return [];
  }
  const village = await loadVillage(client, caravan.destinationVillageId).catch(() => null);
  const owner = village && !village.ruin ? village.ownerAccountId : null;
  if (owner === null || owner === sender.ownerAccountId) return caravan.gear;
  const hero = await loadHero(client, world.id, owner).catch(() => null);
  if (!hero) return caravan.gear;
  const { taken, left } = handGear(hero, caravan.gear);
  if (taken.length > 0) {
    await saveHero(client, { ...hero, inventory: [...hero.inventory, ...taken] });
    await notifyWorld(client, { worldId: world.id, type: 'heroes' });
    await tell(client, world, owner, {
      kind: 'caravan_delivered',
      tier: 'digest',
      title: 'Gear from {sender} for {name}',
      body: 'A caravan brought {items} for your hero.',
      vars: { sender: sender.name, name: hero.name, items: taken.map((item) => data.heroes.items[item]?.name ?? item).join(', ') },
    }, at);
  }
  return left;
}

export const caravanHandlers: HandlerRegistry = {
  async caravan_arrive({ client, data, world }, event) {
    const caravan = await loadCaravan(client, caravanPayload.parse(event.payload).caravanId);
    // Turned on the road since: a later arrival is planned, or none.
    if (caravan.status !== 'outbound' || caravan.arrivesAt.getTime() !== event.dueAt.getTime()) return;
    let carriedBack = emptyResources();
    // Gear it carries is handed over, or fetched; what isn't comes home.
    const gearBack = caravan.gear.length > 0 ? await handOverGear(client, data, world, caravan, event.dueAt) : [];
    if (caravan.kind === 'merchant') {
      // Merchants deliver nothing: they traded along the road, and bring it
      // home. The player they traded with gets as much.
      carriedBack = merchantEarnings(data, caravan.path);
      if (caravan.destinationVillageId !== null) await merchantsTraded(client, world, caravan, carriedBack, event.dueAt);
    } else if (caravan.destinationFortId !== null) {
      // A supply route: grain goes into the store as far as it fits; the
      // rest (everything, if the store is gone) comes back.
      const fort = await loadFort(client, caravan.destinationFortId);
      const room = fort?.status === 'standing' ? Math.max(0, grainCapacity(data, fort) - fort.grain) : 0;
      const grain = Math.min(room, caravan.cargo.grain);
      // And takes back what grain it was told to, as far as there is.
      const there = (fort?.grain ?? 0) + grain;
      const taken = fort?.status === 'standing' ? Math.min(there, caravan.retrieve?.grain ?? 0) : 0;
      if (fort && grain - taken !== 0) await setFortGrain(client, fort.id, there - taken);
      carriedBack = { ...caravan.cargo, grain: caravan.cargo.grain - grain + taken };
      await notifyWorld(client, { worldId: world.id, type: 'armies' });
    } else if (caravan.destinationShipyardId !== null) {
      // A shipyard takes what its boat still needs; the rest (everything,
      // if it is paid for or gone) comes back.
      const shipyard = await loadShipyard(client, caravan.destinationShipyardId);
      const trade = shipyard ? tradeOf(data, shipyard.kind) : null;
      if (shipyard && trade && shipyard.status === 'done') {
        // A built trading place trades: its goods (a mountain city's stone,
        // a forest fortress's wood, a mine's iron) for the grain brought
        // (the rest, sent while it was being paid for, comes back).
        carriedBack = { ...caravan.cargo, grain: 0, [trade.resource]: caravan.cargo[trade.resource] + Math.floor(caravan.cargo.grain * trade.perGrain) };
      } else if (shipyard && shipyard.status === 'open') {
        const sent = mapResources((k) => Math.max(0, Math.min(caravan.cargo[k], shipyard.cost[k] - shipyard.paid[k])));
        if (total(sent) > 0) await payIntoShipyard(client, data, world, shipyard, sent, event.dueAt, (await loadVillage(client, caravan.villageId)).ownerAccountId);
        carriedBack = mapResources((k) => caravan.cargo[k] - sent[k]);
      } else {
        carriedBack = { ...caravan.cargo };
      }
    } else if (caravan.destinationVillageId === null) {
      const vault = await loadVault(client, world.id);
      if (caravan.kind === 'deliver') {
        const stored = store(vault.amounts, vaultCapacity(data, vault.level), caravan.cargo);
        // What they gave the group: shown with the vault, and for the run's epilogue.
        const brought = mapResources((k) => caravan.cargo[k] - stored.leftover[k]);
        const given = total(brought);
        const sender = given > 0 ? (await loadVillage(client, caravan.villageId)).ownerAccountId : null;
        await saveVault(client, { ...vault, amounts: stored.amounts, donors: addDonation(vault.donors, sender, brought) });
        carriedBack = stored.leftover;
        if (sender !== null) await addTally(client, world.id, sender, 'vault', given);
      } else {
        const taken = withdraw(vault.amounts, caravan.cargo);
        await saveVault(client, { ...vault, amounts: taken.amounts });
        carriedBack = taken.taken;
      }
    } else {
      const village = await loadVillage(client, caravan.destinationVillageId);
      const received = receive(village.state.ledger, event.dueAt, caravan.cargo);
      // What it was told to bring back, as far as there is (from the
      // owner's own settlement only).
      const there = amountsAt(received.ledger, event.dueAt);
      const taken = caravan.retrieve ? mapResources((k) => Math.max(0, Math.min(caravan.retrieve![k], Math.floor(there[k])))) : emptyResources();
      const ledger = total(taken) > 0 ? spend(received.ledger, event.dueAt, taken) : received.ledger;
      await saveVillageState(client, village.id, { ...village.state, ledger });
      await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
      carriedBack = mapResources((k) => received.leftover[k] + taken[k]);
      const sender = await loadVillage(client, caravan.villageId);
      if (sender.ownerAccountId !== village.ownerAccountId) {
        await tell(client, world, village.ownerAccountId, {
          kind: 'caravan_delivered',
          tier: 'digest',
          title: 'A caravan from {sender} reached {village}',
          body: 'It brought {amount} resources.',
          vars: { sender: sender.name, village: village.name, amount: total(caravan.cargo) - total(received.leftover) },
        }, event.dueAt);
      }
    }
    await markReturning(client, caravan.id, carriedBack, gearBack);
    // The way home goes straight: no halts where it waited for a fire.
    const path = withoutHalts(caravan.path);
    const home: Caravan = { ...caravan, path, status: 'returning', carriedBack, gear: gearBack, returnsAt: new Date(caravan.arrivesAt.getTime() + path.at(-1)!.atMs) };
    if (path.length !== caravan.path.length) await saveCaravanRoute(client, home);
    await planAmbushes(client, data, world, home, 'back', event.dueAt);
    const payload: CaravanPayload = { caravanId: caravan.id };
    await scheduleEvent(client, world.id, home.returnsAt, 'caravan_return', payload);
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
  },

  // Home again. What doesn't fit in a full storehouse is lost.
  async caravan_return({ client, data, world }, event) {
    const caravan = await loadCaravan(client, caravanPayload.parse(event.payload).caravanId);
    if (caravan.status !== 'returning' || caravan.returnsAt.getTime() !== event.dueAt.getTime()) return;
    const village = await loadVillage(client, caravan.villageId);
    // Its escort is home too, back on garrison rations.
    let state = village.state;
    for (const [unit, n] of Object.entries(caravan.escort)) state = returnHome(data, state, unit, n, event.dueAt, world.speed);
    const received = receive(state.ledger, event.dueAt, caravan.carriedBack ?? emptyResources());
    await saveVillageState(client, village.id, { ...state, ledger: received.ledger });
    // Gear it brings goes into its owner's hero's pack (with no owner left,
    // to the Holy City's armory).
    if (caravan.gear.length > 0) {
      const hero = village.ownerAccountId === null ? null : await loadHero(client, world.id, village.ownerAccountId).catch(() => null);
      if (hero) await saveHero(client, { ...hero, inventory: [...hero.inventory, ...caravan.gear] });
      else {
        const vault = await loadVault(client, world.id);
        await saveVault(client, { ...vault, armory: [...vault.armory, ...caravan.gear] });
      }
      await notifyWorld(client, { worldId: world.id, type: 'heroes' });
    }
    await markCaravanDone(client, caravan.id);
    await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
  },

  async vault_upgrade({ client, world }) {
    const vault = await loadVault(client, world.id);
    if (vault.upgradingTo === null) return;
    await saveVault(client, { ...vault, level: vault.upgradingTo, upgradingTo: null, upgradeCompletesAt: null });
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
  },
};
