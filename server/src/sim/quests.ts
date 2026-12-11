// Hero quests (M5 step 22, data/quests.json): the hero rides out
// alone for real time, and comes home with experience and what it went for,
// or, failing, wounded with a share of it. A hero offers a few quests at a
// time, new ones every few game hours, drawn from what the world holds: a
// horde to ambush or count, an unguarded ancient site to search, a caravan
// or a hoard to find. The more likely a quest is to fail, the more it pays
// (dangerBoost). Army quests are sized to the army the hero leads.
import { ARMY_QUEST_KINDS, QUEST_KINDS, type ArmyQuestKind, type GameData, type QuestKind } from '../data/index.js';
import { hexDistance, type Hex } from './hex.js';
import { heroFactor } from './heroes.js';
import { createRng } from './rng.js';
import type { Front } from './mapgen.js';

const MS_PER_HOUR = 3_600_000;

export interface QuestOffer {
  // `${slot}:${kind}`: unique while the offer stands.
  readonly id: string;
  readonly kind: QuestKind;
  // The front whose next horde it is about (ambush, scout).
  readonly front: Front | null;
  // The site it searches (ruins).
  readonly siteId: number | null;
  // Hexes each way.
  readonly distance: number;
  // Game hours, there and back included.
  readonly hours: number;
  // Times the danger bonus (dangerBoost).
  readonly xp: number;
  // The chance to fail, the hero's questing skills counted.
  readonly risk: number;
  // The danger bonus on its reward (dangerBoost of the quest's own risk,
  // before the hero's skills); absent on a
  // quest taken before it, 1.
  readonly boost?: number;
}

// The danger bonus: `factor` times for every `step` of the chance to fail
// (1.2 for every 10%: a quest failing 94% of the time pays about 5.5 times).
export function dangerBoost(data: GameData, failure: number): number {
  const { step, factor } = data.quests.danger;
  return factor ** (Math.min(1, Math.max(0, failure)) / step);
}

// The share of its reward a failed quest still brings home, by the roll
// `roll` (0..1), and `bonus` from the questing skills (questFailShare).
export function failShare(data: GameData, roll: number, bonus = 0): number {
  const { minShare, maxShare } = data.quests.failure;
  return Math.min(1, minShare + roll * (maxShare - minShare) + bonus);
}

// What the world holds for quests right now.
export interface QuestWorld {
  readonly seed: number;
  readonly speed: number;
  readonly startedAt: Date;
  // Fronts with a horde not yet set out.
  readonly fronts: readonly Front[];
  // How much each front's next horde hates already (horde.json hatred).
  readonly hatred?: Partial<Record<Front, number>>;
  // Ancient sites nobody has searched and nothing guards.
  readonly sites: readonly { id: number; q: number; r: number }[];
  // Whether gear the hero doesn't have is left.
  readonly gearLeft: boolean;
}

// The offer period `at` falls in (new offers each period).
export function questSlot(data: GameData, world: Pick<QuestWorld, 'startedAt' | 'speed'>, at: Date): number {
  const gameHours = ((at.getTime() - world.startedAt.getTime()) * world.speed) / MS_PER_HOUR;
  return Math.max(0, Math.floor(gameHours / data.quests.refreshHours));
}

// When the current offers give way to new ones.
export function nextOffersAt(data: GameData, world: Pick<QuestWorld, 'startedAt' | 'speed'>, at: Date): Date {
  const slot = questSlot(data, world, at) + 1;
  return new Date(world.startedAt.getTime() + (slot * data.quests.refreshHours * MS_PER_HOUR) / world.speed);
}

// The quests a hero standing at `home` is offered at `at`, leaving out those
// it already went on (`done`, offer ids).
export function questOffers(
  data: GameData,
  world: QuestWorld,
  hero: { accountId: number; kind: string | null; legend?: string | null },
  home: Hex,
  at: Date,
  done: readonly string[] = [],
  // The hero's questing skills (heroBonuses scope 'quest'): questRisk is
  // added to every quest's chance to fail.
  skills: Readonly<Record<string, number>> = {},
): QuestOffer[] {
  const slot = questSlot(data, world, at);
  const rng = createRng((world.seed ^ Math.imul(hero.accountId + 1, 0x85ebca6b) ^ Math.imul(slot + 1, 0xc2b2ae35)) >>> 0);
  const speed = data.heroes.speed * heroFactor(data, hero.kind, 'heroSpeed', hero.legend ?? null);
  const nearest = [...world.sites].sort((a, b) => hexDistance(home, a) - hexDistance(home, b) || a.id - b.id)[0];
  const open: QuestKind[] = QUEST_KINDS.filter((kind) => {
    if (kind === 'ambush' || kind === 'scout') return world.fronts.length > 0;
    if (kind === 'hoard') return world.gearLeft;
    if (kind === 'ruins') return nearest !== undefined;
    return true;
  });
  // A shuffle by the seed, then the first few not yet done.
  for (let i = open.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [open[i], open[j]] = [open[j]!, open[i]!];
  }
  const offers: QuestOffer[] = [];
  for (const kind of open) {
    if (offers.length >= data.quests.offers) break;
    const id = `${slot}:${kind}`;
    if (done.includes(id)) continue;
    const def = data.quests.kinds[kind];
    const front = kind === 'ambush' || kind === 'scout' ? world.fronts[Math.floor(rng() * world.fronts.length)]! : null;
    const site = kind === 'ruins' ? nearest! : null;
    const distance = site ? hexDistance(home, site) : def.distance;
    // An ambush on a horde that hates already: riskier, and worth more.
    const hatred = kind === 'ambush' && front ? (world.hatred?.[front] ?? 0) : 0;
    // The danger bonus is the quest's own; the hero's questing skills only
    // make it likelier to come off.
    const danger = Math.min(def.maxRisk ?? 1, def.risk + hatred * (def.hatredRisk ?? 0));
    const risk = Math.min(1, Math.max(0, danger + (skills.questRisk ?? 0)));
    const boost = dangerBoost(data, danger);
    offers.push({
      id,
      kind,
      front,
      siteId: site?.id ?? null,
      distance,
      hours: def.hours + (2 * distance) / speed,
      xp: Math.round(def.xp * (1 + hatred * (def.hatredXp ?? 0)) * boost),
      risk,
      boost,
    });
  }
  return offers;
}

// How long a quest keeps the hero away, in real time.
export function questMs(offer: Pick<QuestOffer, 'hours'>, worldSpeed: number): number {
  return Math.round((offer.hours * MS_PER_HOUR) / worldSpeed);
}

// What the hero brings home from a caravan quest, more as it rises in level.
export function caravanFind(data: GameData, level: number): Record<'wood' | 'stone' | 'grain' | 'iron', number> {
  return questFind(data, data.quests.kinds.caravan.resources, level);
}

// A quest's `resources`, more as the hero rises in level.
export function questFind(
  data: GameData,
  resources: Record<'wood' | 'stone' | 'grain' | 'iron', number> | undefined,
  level: number,
): Record<'wood' | 'stone' | 'grain' | 'iron', number> {
  const base = resources ?? { wood: 0, stone: 0, grain: 0, iron: 0 };
  const scale = 1 + data.quests.perLevel * (level - 1);
  return {
    wood: Math.round(base.wood * scale),
    stone: Math.round(base.stone * scale),
    grain: Math.round(base.grain * scale),
    iron: Math.round(base.iron * scale),
  };
}

// The rolls for a quest, fixed by its seed: whether the hero fails (under
// the quest's risk it comes home wounded), and the share a failed one still
// brings home (failShare).
export function questRolls(seed: number, accountId: number, departsAt: Date): { fail: number; share: number } {
  const rng = createRng((seed ^ Math.imul(accountId + 1, 0x27d4eb2f) ^ Math.floor(departsAt.getTime() / 1000)) >>> 0);
  const fail = rng();
  return { fail, share: rng() };
}

// The XP a quest gives, times the hero's heroXp.
export function questXp(data: GameData, offer: Pick<QuestOffer, 'xp'>, kind: string | null): number {
  return Math.round(offer.xp * heroFactor(data, kind, 'heroXp'));
}

// A quest the hero takes its army on (data/quests.json army): its place is
// raised when it is taken, near where the army stands, held by a host sized
// to what the army could beat.
export interface ArmyQuestOffer {
  // `${slot}:army:${kind}`.
  readonly id: string;
  readonly kind: ArmyQuestKind;
  readonly army: true;
  // Hexes from the army, at most.
  readonly distance: number;
  // Game hours it stands, to be done in.
  readonly hours: number;
  // How many hold the place by the scouts' count, and the front they are of.
  readonly units: number;
  readonly front: Front;
  // The seed its troops are drawn by.
  readonly seed: number;
  // The chance the host there is more than the army could beat, and the
  // danger bonus it brings.
  readonly risk: number;
  readonly boost: number;
  // Times the bonus.
  readonly xp: number;
  readonly resources: Record<'wood' | 'stone' | 'grain' | 'iron', number> | null;
}

// An army quest before its size is known: its place, its front, and its
// share of what the army could just beat.
export type ArmyQuestDraw = Omit<ArmyQuestOffer, 'units' | 'risk' | 'boost' | 'xp' | 'resources'> & { readonly share: number };

// The army quests a hero leading an army is offered at `at`: each held by a
// share (the kind's `strength`, drawn) of the most the army could beat.
export function armyQuestDraws(
  data: GameData,
  world: Pick<QuestWorld, 'seed' | 'speed' | 'startedAt'> & { fronts: readonly Front[] },
  hero: { accountId: number },
  at: Date,
  done: readonly string[] = [],
): ArmyQuestDraw[] {
  const slot = questSlot(data, world, at);
  const rng = createRng((world.seed ^ Math.imul(hero.accountId + 1, 0x9e3779b1) ^ Math.imul(slot + 1, 0x27d4eb2f)) >>> 0);
  const open: ArmyQuestKind[] = [...ARMY_QUEST_KINDS];
  for (let i = open.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [open[i], open[j]] = [open[j]!, open[i]!];
  }
  const draws: ArmyQuestDraw[] = [];
  for (const kind of open) {
    if (draws.length >= data.quests.army.offers) break;
    const id = `${slot}:army:${kind}`;
    const def = data.quests.army.kinds[kind];
    const [low, high] = def.strength;
    const share = low + rng() * (high - low);
    const seed = (world.seed ^ Math.imul(hero.accountId + 1, 0x632be5ab) ^ Math.imul(slot + 1, 0x85ebca6b) ^ (ARMY_QUEST_KINDS.indexOf(kind) + 1)) >>> 0;
    const front = world.fronts[seed % Math.max(1, world.fronts.length)] ?? 'north';
    if (done.includes(id)) continue;
    draws.push({ id, kind, army: true, distance: def.maxDistance, hours: def.lastsHours, front, seed, share });
  }
  return draws;
}

// An army quest sized to an army that could just beat `breaking` of its
// troops: the scouts' count, the chance the host there is more than that
// (it is the count times 1 - spread to 1 + spread), and its XP and spoils
// times the danger bonus.
export function armyQuestOffer(data: GameData, draw: ArmyQuestDraw, breaking: number, level: number): ArmyQuestOffer {
  const def = data.quests.army.kinds[draw.kind];
  const units = Math.max(1, Math.round(breaking * draw.share));
  const risk = armyQuestRisk(data, units, breaking);
  const boost = dangerBoost(data, risk);
  const found = def.resources ? questFind(data, def.resources, level) : null;
  const { share: _share, ...rest } = draw;
  return {
    ...rest,
    units,
    risk,
    boost,
    xp: Math.round(def.xp * boost),
    resources: found ? { wood: Math.round(found.wood * boost), stone: Math.round(found.stone * boost), grain: Math.round(found.grain * boost), iron: Math.round(found.iron * boost) } : null,
  };
}

// The chance the host behind a count of `units` is more than `breaking`.
export function armyQuestRisk(data: GameData, units: number, breaking: number): number {
  const spread = data.quests.army.spread;
  return Math.min(1, Math.max(0, (1 + spread - breaking / units) / (2 * spread)));
}

// The host found at an army quest's place: the scouts' count, give or take
// the spread, by the seed.
export function armyQuestHost(data: GameData, units: number, seed: number): number {
  const spread = data.quests.army.spread;
  return Math.max(1, Math.round(units * (1 + spread * (2 * createRng(seed)() - 1))));
}

// The mark an army quest's camp or site carries: whose quest it is, and the
// XP it gives (with its danger bonus).
export function armyQuestMark(accountId: number, kind: ArmyQuestKind, xp?: number): string {
  return xp === undefined ? `hero:${accountId}:${kind}` : `hero:${accountId}:${kind}:${xp}`;
}

// The mark of a run's starter camp: the player it is for.
export function starterMark(accountId: number): string {
  return `starter:${accountId}`;
}

// The one player a camp or site is for (a hero's army quest, a starter
// camp), or null for one everyone sees. Nobody else sees it or may take it,
// and it is no part of the map's life: it doesn't grow, waylay caravans,
// join a horde or count among the camps of its front.
export function privateOwner(mark: string | null | undefined): number | null {
  const m = /^(?:hero|starter):(\d+)(?::|$)/.exec(mark ?? '');
  return m ? Number(m[1]) : null;
}

// Whether `accountId` sees (and may take) a camp or site with this mark
// (null: anyone's view, the scheduler's own).
export function visibleTo(mark: string | null | undefined, accountId: number | null | undefined): boolean {
  const owner = privateOwner(mark);
  return owner === null || accountId == null || owner === accountId;
}

export function parseArmyQuestMark(mark: string | null | undefined): { accountId: number; kind: ArmyQuestKind; xp: number | null } | null {
  const m = /^hero:(\d+):([a-z_]+)(?::(\d+))?$/.exec(mark ?? '');
  if (!m || !(ARMY_QUEST_KINDS as readonly string[]).includes(m[2]!)) return null;
  return { accountId: Number(m[1]), kind: m[2] as ArmyQuestKind, xp: m[3] === undefined ? null : Number(m[3]) };
}
