import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { FRONTS } from '../sim/mapgen.js';
import { RESOURCE_KINDS } from '../sim/resources.js';

// Shared game data lives in /data at the repository root.
export const DATA_DIR = fileURLToPath(new URL('../../../data/', import.meta.url));

export const TERRAIN_IDS = [
  'plains',
  'forest',
  'hills',
  'wooded_hills',
  'mountain',
  'swamp',
  'lake',
  'holy_city',
  'ocean',
  'dark_forest',
  'ice',
  'steppe',
  'hallowed',
  // A mountain city's hex (events.json mountain_city): open land in the mountain.
  'mountain_city',
  // A great mountain mine's hex (events.json mountain_mine), the same.
  'mountain_mine',
  // The enemy lands beyond the edge (enemy-lands.json).
  'frozen_bog',
  'barrow_field',
  'salt_flat',
  'kurgan_ridge',
  'vineyard',
  'olive_grove',
  'mill_meadow',
  'abbey_orchard',
  'rift',
] as const;
export type TerrainId = (typeof TERRAIN_IDS)[number];

const resourcesSchema = z.object({
  wood: z.number().nonnegative(),
  stone: z.number().nonnegative(),
  grain: z.number().nonnegative(),
  iron: z.number().nonnegative(),
});

const buildingSchema = z.object({
  name: z.string(),
  /** What it does, in a line (the client's building card). */
  description: z.string(),
  // 'field': a resource plot around the village; 'center': a building slot;
  // 'outpost': built on a resource hex near the village; 'wall': the walls
  // (plot "w"); 'tower': a wall slot's defensive work (plots "t0"...).
  // 'module': a Garrison's module (plots "m:<module>"), levels of its own.
  kind: z.enum(['field', 'center', 'outpost', 'wall', 'tower', 'module']),
  maxLevel: z.number().int().positive(),
  cost: resourcesSchema,
  costGrowth: z.number().min(1),
  buildSeconds: z.number().positive(),
  timeGrowth: z.number().min(1),
  production: z
    .object({
      resource: z.enum(RESOURCE_KINDS),
      basePerHour: z.number().positive(),
      growth: z.number().min(1),
    })
    .optional(),
  capacityGrowth: z.number().min(1).optional(),
  // A grain silo: like a storehouse, for grain alone.
  grainCapacityGrowth: z.number().min(1).optional(),
  // Outposts: resources per hour at level 1, by the terrain they stand on.
  yields: z.partialRecord(z.enum(TERRAIN_IDS), resourcesSchema.partial()).optional(),
  yieldGrowth: z.number().min(1).optional(),
  // Outposts: what one is called and drawn as on each terrain (a sawmill in
  // the woods, a fishing boat on a lake); the rules are the same.
  kinds: z.partialRecord(z.enum(TERRAIN_IDS), z.object({ name: z.string(), art: z.string(), description: z.string() })).optional(),
  // A clan's own building: only that clan builds it; its effects add to the
  // village's bonuses per level.
  clan: z.string().optional(),
  effects: z.record(z.string(), z.number()).optional(),
  // A Garrison module's defenders, of each kind at level 1 (buildings.json garrison).
  defenders: z.record(z.string(), z.number().positive()).optional(),
  // May stand in more than one slot of a village (otherwise one per village).
  multiple: z.boolean().optional(),
  // Buildings (and their levels) the village needs before it can build this.
  requires: z.record(z.string(), z.number().int().positive()).optional(),
  // Only where the land allows: 'water' (a village beside a lake or on a
  // river), 'hills' or 'plains' (a village on them) or 'mountain' (a
  // village next to one).
  site: z.enum(['water', 'hills', 'plains', 'mountain']).optional(),
  // The Academy: research per hour at level 1, times growth per level above.
  research: z.object({ basePerHour: z.number().positive(), growth: z.number().min(1) }).optional(),
  // Svarog's Embers (the group's) every level takes, besides its cost.
  embers: z.number().int().positive().optional(),
  // The Shrine: the gods its village may pick (once); the god's effects,
  // times the level, add to the owner's bonuses in all their villages.
  deities: z.record(z.string(), z.object({ name: z.string(), description: z.string(), effects: z.record(z.string(), z.number()) })).optional(),
  // The Shrine: Embers it takes to turn to another god.
  switchEmbers: z.number().int().nonnegative().optional(),
});

const buildingsFileSchema = z.object({
  version: z.number().int(),
  garrison: z
    .object({
      militia: z.array(z.number().int().nonnegative()),
      slingerShare: z.number().min(0).max(1),
      musterShare: z.number().positive(),
      musterHours: z.number().positive(),
      defenderGrowth: z.number().min(1),
      upkeepPerDefender: z.number().nonnegative(),
      stance: z.string(),
    })
    .default({ militia: [3, 10, 30, 90, 250], slingerShare: 0.5, musterShare: 0.1, musterHours: 1, defenderGrowth: 1.25, upkeepPerDefender: 0.3, stance: 'defensive' }),
  village: z.object({
    startingResources: resourcesSchema,
    baseProductionPerHour: resourcesSchema,
    baseCapacity: z.number().positive(),
    fields: z.array(z.string()).min(1),
    centerSlots: z.number().int().positive(),
    slotsUnlockedAtStart: z.number().int().positive(),
    slotsPerHallLevel: z.number().int().nonnegative(),
    baseQueueLimit: z.number().int().positive(),
    hallLevelsPerQueueSlot: z.number().positive(),
    hallBuildSpeedup: z.number().positive().max(1),
    outpostRange: z.number().int().positive(),
    baseOutposts: z.number().int().nonnegative(),
    hallLevelsPerOutpost: z.number().positive(),
    demolishRefund: z.number().min(0).max(1),
    // What a cancelled build gives back: base, plus per Hall level above 1.
    cancelRefund: z.object({ base: z.number().min(0).max(1), perHallLevel: z.number().min(0) }),
    abandonRefund: z.number().min(0).max(1),
    market: z.object({
      baseRate: z.number().positive(),
      ratePerLevel: z.number().nonnegative(),
      // Each other village joined to it by roads (own, or an ally's) adds this;
      // no rate is ever better than maxRate.
      perConnectedCity: z.number().nonnegative(),
      maxRate: z.number().positive(),
      gearValue: resourcesSchema,
      // The bounty board: the fee, how many open bounties a Market keeps, how much each.
      bounties: z.object({ feeShare: z.number().min(0).max(1), levelsPerBounty: z.number().positive(), amountPerLevel: z.number().int().positive() }),
    }),
  }),
  buildings: z.record(z.string(), buildingSchema),
});


const terrainSchema = z.object({
  name: z.string(),
  moveCost: z.number().positive().nullable(),
  // Impassable land a road can be cut through (mountain passes): the cost of
  // entering it along a standing road, before the road's factor.
  roadMoveCost: z.number().positive().optional(),
  // false: hordes never enter it (a mountain city's hex).
  hordesPass: z.boolean().optional(),
  // Terrain of the enemy lands beyond the edge (enemy-lands.json).
  enemy: z.boolean().optional(),
  settleable: z.boolean(),
  edge: z.boolean(),
  // What a battle fought on it counts it as (battle.json terrain).
  ground: z.array(z.enum(['flat', 'woods', 'hills', 'wetland'])).optional(),
});

const terrainFileSchema = z.object({
  version: z.number().int(),
  terrain: z.record(z.enum(TERRAIN_IDS), terrainSchema),
});

// Seasons (data/seasons.json): one game day each, in turn.
const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];
const seasonsFileSchema = z.object({
  version: z.number().int(),
  dayHours: z.number().positive(),
  order: z.array(z.enum(SEASONS)).length(4),
  // What everyone hears when the long spring ends (sim/seasons.ts longSpring).
  longSpring: z.object({ endTitle: z.string(), endBody: z.string() }),
  // Frozen lakes (sim/ice.ts).
  ice: z.object({
    season: z.enum(SEASONS),
    moveCost: z.number().positive(),
    drownPerUnit: z.number().min(0).max(1),
    hordes: z.object({ partySize: z.number().int().positive(), riskCost: z.number().nonnegative() }),
  }),
  seasons: z.record(
    z.enum(SEASONS),
    z.object({
      name: z.string(),
      description: z.string(),
      // Added to the grain production factor (1: twice, -1: none).
      grain: z.number().min(-1),
      // Added to every unit's defense in every battle.
      defense: z.number().min(-0.9),
      // How likely each front is to send the day's horde (default 1).
      fronts: z.partialRecord(z.enum(FRONTS), z.number().nonnegative()),
    }),
  ),
});
export type SeasonsData = z.infer<typeof seasonsFileSchema>;

// The enemy lands beyond the map's edge (docs/mechanics/18-enemy-lands.md).
const enemyLandsFileSchema = z.object({
  version: z.number().int(),
  // From the edge outward: each band's rings.
  bands: z.array(z.object({ id: z.string(), name: z.string(), rings: z.number().int().positive() })).min(1),
  // Impassable terrain where two fronts' lands meet.
  seam: z.enum(TERRAIN_IDS),
  // Bands seen from the start (deeper ones lie in fog until an army reaches the band before).
  sight: z.number().int().nonnegative(),
  fronts: z.record(
    z.string(),
    z.object({
      // Added to the noise for each band past the first (deeper lands change).
      shift: z.number(),
      palette: z.array(z.object({ terrain: z.enum(TERRAIN_IDS), upTo: z.number() })).min(1),
    }),
  ),
  // The enemy's settlements (sim/enemySettlements.ts): founded the deepest
  // band first, each building its walls, road and moat in turn.
  settlements: z.object({
    everyDays: z.number().positive(),
    minApart: z.number().int().positive(),
    worksEveryHours: z.number().positive(),
    // A level every growHours game hours, up to maxLevel; walls a tier
    // higher every levelsPerWallTier levels.
    growHours: z.number().positive(),
    maxLevel: z.number().int().positive(),
    levelsPerWallTier: z.number().int().positive(),
    kinds: z.record(
      z.string(),
      z.object({ band: z.number().int().nonnegative(), max: z.number().int().nonnegative(), wallTier: z.number().int().nonnegative(), moat: z.boolean(), builds: z.boolean() }),
    ),
    // The North's lairs, deepest first: how many in each band.
    lairs: z.array(z.object({ band: z.number().int().positive(), max: z.number().int().positive() })),
    names: z.record(z.string(), z.record(z.string(), z.string())),
  }),
  // Rivers through each front's lands, from deep inside towards the edge.
  rivers: z.object({ perFront: z.number().int().nonnegative(), fordEvery: z.number().int().positive(), minLength: z.number().int().positive() }),
  // The enemy's forces (sim/enemyForces.ts): garrisons, scouts, sallies and patrols.
  forces: z.object({
    watchHours: z.number().positive(),
    sightRange: z.number().int().positive(),
    pullRange: z.number().int().positive(),
    scoutChance: z.number().min(0).max(1),
    speed: z.number().positive(),
    scouts: z.object({ perLevels: z.number().int().positive(), hordeUnitsPerScout: z.number().int().positive() }),
    garrison: z.object({ baseUnits: z.number().positive(), perLevel: z.number().nonnegative(), kinds: z.record(z.string(), z.number().positive()) }),
    sally: z.object({ share: z.number().positive(), cooldownHours: z.number().nonnegative(), chaseRange: z.number().int().nonnegative() }),
    patrols: z.object({ perFront: z.number().int().nonnegative(), everyHours: z.number().positive(), share: z.number().positive(), scouts: z.number().int().nonnegative(), restHours: z.number().nonnegative() }),
  }),
  // A hero or general stationed in a settlement (sim/enemyChampions.ts).
  champions: z.object({
    chances: z.record(z.string(), z.object({ hero: z.number().min(0).max(1), general: z.number().min(0).max(1) })),
    hero: z.object({
      attack: z.number().nonnegative(),
      defense: z.number().nonnegative(),
      emberChance: z.number().min(0).max(1),
      // Late in the run it may carry a blessed item (heroes.json).
      blessed: z.object({
        fromDay: z.number().int().min(0),
        chance: z.number().min(0).max(1),
        perDay: z.number().min(0),
        maxChance: z.number().min(0).max(1),
        attack: z.number().nonnegative(),
        defense: z.number().nonnegative(),
      }),
    }),
    general: z.object({ attack: z.number().nonnegative(), defense: z.number().nonnegative() }),
    generalTitles: z.record(z.string(), z.string()),
  }),
  // Worlds made with front maps (sim/frontMap.ts): each front's lands a
  // small map of places, made afresh for each expedition.
  frontMap: z.object({
    lanes: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
    rows: z.object({ base: z.number().int().min(4), perDays: z.number().positive(), perHatred: z.number().nonnegative(), max: z.number().int().min(4) }),
    level: z.object({ base: z.number().int().positive(), perDays: z.number().positive(), perRow: z.number().nonnegative(), max: z.number().int().positive() }),
    // The shares of the rows before the last that are the March, the Forts and the Heartland.
    bands: z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]),
    placeChance: z.number().min(0).max(1),
    watchShare: z.number().min(0).max(1),
    kinds: z.record(
      z.string(),
      z.object({ scouts: z.number().int().nonnegative(), garrison: z.number().nonnegative().optional(), wallTier: z.number().int().nonnegative().optional() }),
    ),
    names: z.record(z.string(), z.record(z.string(), z.string())),
    seatFeatures: z.array(z.enum(['shrine', 'forge'])).min(1),
    paths: z.object({
      minHours: z.number().positive(),
      maxHours: z.number().positive(),
      pace: z.number().positive(),
      fordChance: z.number().min(0).max(1),
      fordHours: z.number().nonnegative(),
      entryHours: z.number().nonnegative(),
      walks: z.number().int().positive(),
    }),
    patrols: z.object({ min: z.number().int().nonnegative(), max: z.number().int().nonnegative(), share: z.number().positive(), scouts: z.number().int().nonnegative() }),
    fog: z.object({ scoutsPerRow: z.number().int().positive() }),
    spotting: z.object({ range: z.number().int().nonnegative(), sallyRange: z.number().int().nonnegative(), sallyShare: z.number().positive().max(1) }),
    effects: z.object({
      camp: z.object({ on: z.boolean(), reveal: z.number().int().nonnegative() }),
      watch: z.object({ on: z.boolean() }),
      fort: z.object({ on: z.boolean() }),
      town: z.object({ on: z.boolean(), waveCut: z.number().min(0).max(1), maxCut: z.number().min(0).max(1), ruinHours: z.number().positive() }),
      muster: z.object({ on: z.boolean() }),
      seat: z.object({ on: z.boolean(), quietHours: z.number().nonnegative(), lastingHatred: z.number().nonnegative() }),
    }),
  }),
});
export type EnemyLandsData = z.infer<typeof enemyLandsFileSchema>;

export const UNIT_FAMILIES = ['infantry', 'archers', 'cavalry', 'scout'] as const;
// What a battle's hex gives (battle.json terrain): its own ground, and the
// mountains beside it and the waters along it, each counted.
export const GROUND_FEATURES = ['flat', 'woods', 'hills', 'wetland', 'mountain', 'water'] as const;
export type GroundFeature = (typeof GROUND_FEATURES)[number];
const terrainShares = z.partialRecord(z.enum(GROUND_FEATURES), z.object({ attack: z.number().optional(), defense: z.number().optional() }));
// What a unit's blows leave behind (battle.json afflictions): burning, which
// keeps hurting, or poison, which weakens.
export const AFFLICTIONS = ['burn', 'poison'] as const;
export type Affliction = (typeof AFFLICTIONS)[number];
export type UnitFamily = (typeof UNIT_FAMILIES)[number];
export const STANCES = ['defensive', 'balanced', 'offensive'] as const;
// How far a side maneuvers in battle at most (battle.json lines).
export const MANEUVERS = ['none', 'flank', 'pincer', 'encircle'] as const;
export type Maneuver = (typeof MANEUVERS)[number];
export type Stance = (typeof STANCES)[number];

const familyMultipliers = z.partialRecord(z.enum(UNIT_FAMILIES), z.number().positive());

const unitSchema = z.object({
  name: z.string(),
  /** What it is for, in a line (the client's unit card). */
  description: z.string(),
  family: z.enum(UNIT_FAMILIES),
  building: z.string(),
  requiresLevel: z.number().int().positive(),
  cost: resourcesSchema,
  costGrowthPerVillage: z.number().min(1).optional(),
  // Dearer by `growth` for every `every` of them the player has bought.
  costStep: z.object({ every: z.number().int().positive(), growth: z.number().min(1) }).optional(),
  // Trains one at a time, and not while another is in training there.
  oneAtATime: z.boolean().optional(),
  // Among the mightiest: trained only once an enemy stronghold is sacked (research.json).
  elite: z.boolean().optional(),
  // A scout's worth (family scout): scouting.json.
  scouting: z
    .object({ stealth: z.number().min(0), intel: z.number().nonnegative(), assassinate: z.number().min(0).max(1).optional() })
    .optional(),
  trainSeconds: z.number().positive(),
  upkeepPerHour: z.number().nonnegative(),
  // A mercenary (units.json mercenaries): the unit it copies, at a dearer
  // price and upkeep; it takes no army slots and leaves when unfed.
  mercenary: z.string().optional(),
  // The Garrison's militia: kept by it, never trained or sent anywhere.
  defender: z.boolean().optional(),
  // Its blows fall only on the enemy's front line (its infantry).
  frontOnly: z.boolean().optional(),
  // Army slots it takes of its owner's (units.json armySlots).
  slots: z.number().int().nonnegative(),
  // Game hours of its own upkeep it carries when it marches out with an army.
  supplyHours: z.number().positive(),
  // Grain it carries on top of that (a Military Caravan's wagon).
  supplyGrain: z.number().nonnegative().optional(),
  // A wagon, no soldier: it can be drawn into a wagon fort (field.json).
  wagon: z.boolean().optional(),
  speed: z.number().positive(),
  attack: z.number().nonnegative(),
  defense: z.number().nonnegative(),
  // Damage it takes to fell one (battle.json).
  health: z.number().positive(),
  carry: z.number().nonnegative(),
  // Its own counters, in place of its family's (battle.json).
  counters: familyMultipliers.optional(),
  // Its own strength on some ground, on top of its family's (battle.json terrain).
  terrain: terrainShares.optional(),
  // What its blows inflict (battle.json afflictions), without any forging.
  inflicts: z.array(z.enum(AFFLICTIONS)).optional(),
  // A clan's own unit: only that clan trains it.
  clan: z.string().optional(),
  // A healer (the Shaman): each one gives every soldier who falls beside it
  // `perUnit` chance to get up again, at most `max`.
  heals: z.object({ perUnit: z.number().min(0).max(1), max: z.number().min(0).max(1) }).optional(),
  // A pathfinder marching with an army takes `perUnit` of harsh terrain's
  // slowness off its march (at most `max`).
  pathfinding: z.object({ perUnit: z.number().min(0).max(1), max: z.number().min(0).max(1) }).optional(),
  // A siege engine: it rides in a transport before any foot soldier.
  engine: z.boolean().optional(),
  // A battering ram: the share of a stronghold's walls each one takes off its defenders.
  breach: z.number().min(0).max(1).optional(),
  // Each one carries `engines` siege engines or else `infantry` foot
  // soldiers (family infantry) of its army.
  transports: z.object({ infantry: z.number().int().nonnegative(), engines: z.number().int().nonnegative() }).optional(),
});

const unitsFileSchema = z.object({
  version: z.number().int(),
  trainingQueueLimit: z.number().int().positive(),
  // One more training batch for every few levels of each of these buildings.
  trainingSlotBuildings: z.array(z.string()),
  buildingLevelsPerTrainingSlot: z.number().positive(),
  maxBatch: z.number().int().positive(),
  // Each standing village's army slots: base + perHallLevel x its Elder's Hall level.
  mercenaries: z
    .object({
      costFactor: z.number().positive(),
      upkeepFactor: z.number().positive(),
      // Of those who leave unfed, the share that set up a bandit camp.
      campShare: z.number().min(0).max(1),
      // Hiring a bandit camp whole: this times the mercenaries' price.
      hireFactor: z.number().positive(),
      hireRange: z.number().int().positive(),
      checkHours: z.number().positive(),
    })
    .default({ costFactor: 1.5, upkeepFactor: 3, campShare: 0.2, hireFactor: 1.25, hireRange: 6, checkHours: 1 }),
  armySlots: z.object({
    base: z.number().int().nonnegative(),
    perHallLevel: z.number().int().nonnegative(),
    // More for each level of each building where troops are recruited.
    perMilitaryLevel: z.number().int().nonnegative().default(0),
    military: z.array(z.string()).default([]),
  }),
  trainingSpeedup: z.number().positive().max(1),
  units: z.record(z.string(), unitSchema),
});

const enemyUnitSchema = z.object({
  name: z.string(),
  family: z.enum(UNIT_FAMILIES),
  // 0: never in a wave of its own (an engine built on site).
  weight: z.number().nonnegative(),
  // A tier (1-4) joins the hordes from tiers.minWave; a unit with none
  // (a siege engine) from its own minWave.
  tier: z.number().int().min(1).max(4).optional(),
  minWave: z.number().int().nonnegative().default(0),
  // Only groups of at least this many players see it.
  minPlayers: z.number().int().positive().optional(),
  // Kept out of the almanac (the Avatar of Černobog).
  hidden: z.boolean().optional(),
  attack: z.number().nonnegative(),
  defense: z.number().nonnegative(),
  health: z.number().positive(),
  speed: z.number().positive(),
  // What its blows inflict (battle.json afflictions).
  inflicts: z.array(z.enum(AFFLICTIONS)).optional(),
  // Its own strength on some ground, on top of its family's (battle.json terrain).
  terrain: terrainShares.optional(),
  // How hard it batters walls each round (walls.json).
  siege: z.number().nonnegative().optional(),
  // Sanctity a survivor of it takes at the Holy City, in place of its tier's.
  sanctity: z.number().nonnegative().optional(),
  // A climbing engine: how many men it carries over the walls a round.
  escalade: z.number().nonnegative().optional(),
  // How long building it on site takes (x walls.siege.setupHours x siegeCraft).
  setupFactor: z.number().positive().default(1),
});

const enemiesFileSchema = z.object({
  version: z.number().int(),
  // When each tier joins the hordes (wave index), and how much a unit's
  // weight shrinks for each tier unlocked after its own.
  tiers: z.object({ minWave: z.array(z.number().int().nonnegative()).length(4), fade: z.number().positive().max(1) }),
  fronts: z.partialRecord(
    z.enum(FRONTS),
    z.object({
      faction: z.string(),
      signature: z.string(),
      personality: z.object({
        lootFactor: z.number().nonnegative(),
        nerve: z.number().positive(),
        razeBias: z.number(),
        erratic: z.number().min(0).max(1),
        // How long it takes to build siege engines on site (x walls.siege.setupHours); 0: never.
        siegeCraft: z.number().nonnegative().default(1),
        // It always fights to the last man (never breaks).
        lastStand: z.boolean().optional(),
      }),
      // The engine it builds on site, one of its units.
      engine: z.string().optional(),
      spawnTerrain: z.array(z.enum(TERRAIN_IDS)).min(1),
      units: z.record(z.string(), enemyUnitSchema),
      stances: z.partialRecord(z.enum(STANCES), z.number().positive()),
    }),
  ),
});

const wavesFileSchema = z.object({
  version: z.number().int(),
  enabledFronts: z.array(z.enum(FRONTS)).min(1),
  graceHours: z.number().nonnegative(),
  intervalHours: z.tuple([z.number().positive(), z.number().positive()]),
  // Horde pressure (sim/waves.ts pressureAt): from `fromDay` game days after
  // the first horde, `hordes` set out together; each bridge stage standing
  // turns the clock back `pushDaysPerStage` days.
  pressure: z.object({
    phases: z.array(z.object({ fromDay: z.number().nonnegative(), hordes: z.number().int().positive() })).min(1),
    pushDaysPerStage: z.number().nonnegative(),
  }),
  upcoming: z.number().int().positive(),
  baseUnits: z.number().positive(),
  growthPerWave: z.number().min(1),
  perExtraPlayer: z.number().nonnegative(),
  threatLevels: z.array(z.object({ name: z.string(), maxUnits: z.number().int().positive().nullable() })).min(1),
});

const scoutingFileSchema = z.object({
  version: z.number().int(),
  survival: z.partialRecord(z.enum(FRONTS), z.number().min(0).max(1)),
  defaultSurvival: z.number().min(0).max(1),
  maxScouts: z.number().int().positive(),
  // What scouts marching with an army add to its attack and defense.
  intel: z.object({ perPoint: z.number().nonnegative(), max: z.number().nonnegative() }),
  // Scouts sent to search the land around their village for a forgotten ruin.
  ruinSearch: z.object({
    minScouts: z.number().int().positive(),
    maxScouts: z.number().int().positive(),
    // Game hours between a player's searches (from when the last set out).
    cooldownHours: z.number().nonnegative(),
    // Away for searchHours + 2 x hoursPerHex for each hex to what they find
    // (or to the map's edge, finding nothing).
    searchHours: z.number().nonnegative(),
    hoursPerHex: z.number().nonnegative(),
    spacing: z.number().int().nonnegative(),
    chancePerScout: z.number().min(0).max(1),
    maxChance: z.number().min(0).max(1),
  }),
  tiers: z
    .array(
      z.object({
        name: z.string(),
        minSurvivors: z.number().int().positive(),
        sizeError: z.number().min(0),
        unitError: z.number().min(0).nullable(),
        revealsStance: z.boolean(),
      }),
    )
    .min(1),
});

const stanceMultipliers = z.partialRecord(z.enum(STANCES), z.number().positive());

const battleFileSchema = z.object({
  version: z.number().int(),
  roundMinutes: z.number().positive(),
  maxRounds: z.number().int().positive(),
  casualtyScale: z.number().positive(),
  // Armor (defense) lets armorConstant / (armorConstant + armor) of damage through.
  armorConstant: z.number().positive(),
  homeBonus: z.number().positive(),
  // Attack and defense are ranges: each round's roll is within 1 ± this.
  statSpread: z.number().min(0).max(0.9),
  raidShare: z.number().min(0).max(1),
  counters: z.partialRecord(z.enum(UNIT_FAMILIES), familyMultipliers),
  stances: z.record(
    z.enum(STANCES),
    z.object({
      name: z.string(),
      attack: z.number().positive(),
      defense: z.number().positive(),
      retreatAt: z.number().positive().max(1),
      // Its infantry, cavalry and champions strike in the opening round too.
      charge: z.boolean().optional(),
    }),
  ),
  matchups: z.partialRecord(z.enum(STANCES), stanceMultipliers),
  terrain: z.object({ maxStack: z.number().int().positive(), families: z.partialRecord(z.enum(UNIT_FAMILIES), terrainShares) }),
  lines: z.object({
    flank: z.object({ ratio: z.number().positive(), surplusDealt: z.number().nonnegative(), surplusTaken: z.number().nonnegative() }),
    pincer: z.object({ ratio: z.number().positive(), mixedRatio: z.number().positive(), surplusDealt: z.number().nonnegative(), surplusTaken: z.number().nonnegative() }),
    encircle: z.object({ ratio: z.number().positive(), dealt: z.number().positive(), taken: z.number().positive() }),
    commander: z.object({ general: z.number().int(), battleFury: z.number().int(), horseLord: z.number().int(), spearhead: z.number().int(), leader: z.number().int() }),
    breakthrough: z.object({ dealtBonus: z.number().nonnegative() }),
    traitCap: z.number().nonnegative(),
    shieldBearer: z.object({ rank: z.number().int().positive(), taken: z.number().positive() }),
    road: z.object({ ratioCut: z.number().min(0).max(1), rankCut: z.number().int().nonnegative() }),
    fort: z.object({ holderFactor: z.number().positive(), attackerFactor: z.number().positive() }),
  }),
  // Burning: `share` of a burning unit's blow hurts its target again in
  // each of the next `rounds` rounds. Poison: a side struck by a poisoner
  // fights at `factor` of its attack and defense for the next `rounds` rounds.
  // A side that breaks in a field battle (or once walls fell) is run down
  // as it flees (sim/battle.ts routLosses).
  rout: z.object({ losses: z.number().min(0).max(1), crushRatio: z.number().positive() }),
  afflictions: z.object({
    burn: z.object({ share: z.number().min(0).max(1), rounds: z.number().int().positive() }),
    poison: z.object({ factor: z.number().positive().max(1), rounds: z.number().int().positive() }),
  }),
});

const logisticsFileSchema = z.object({
  version: z.number().int(),
  // Merchant caravans: trading along the road, per hex out and back.
  merchant: z.object({
    perHex: resourcesSchema,
    cooldownHours: z.number().positive(),
    cooldownPerYardLevel: z.number().nonnegative(),
    minCooldownHours: z.number().positive(),
  }),
  caravan: z.object({
    capacity: z.number().int().positive(),
    speed: z.number().positive(),
    caravansPerYardLevel: z.number().int().positive(),
  }),
  vault: z.object({
    baseCapacity: z.number().positive(),
    capacityGrowth: z.number().min(1),
    maxLevel: z.number().int().positive(),
    upgradeCost: resourcesSchema,
    costGrowth: z.number().min(1),
    upgradeSeconds: z.number().positive(),
    timeGrowth: z.number().min(1),
  }),
});

const expansionFileSchema = z.object({
  version: z.number().int(),
  settlersNeeded: z.number().int().positive(),
  minVillageDistance: z.number().int().positive(),
  minHolyCityDistance: z.number().int().nonnegative(),
  startingResources: resourcesSchema,
  adminUpkeepPerVillage: z.number().nonnegative(),
  recommendedGarrison: z.object({ base: z.number().int().nonnegative(), perVillage: z.number().int().nonnegative() }),
});

export const RESEARCH_BRANCHES = ['economy', 'military', 'fortification', 'scouting', 'faith'] as const;

const researchFileSchema = z.object({
  version: z.number().int(),
  researchPerSecond: z.number().nonnegative(),
  // That much more research for every member after the first.
  perPlayer: z.number().nonnegative().default(0),
  // The share of production a member gives to the research (percent).
  share: z.object({ max: z.number().int().min(0).max(100), step: z.number().int().positive(), everyHours: z.number().positive() }).default({ max: 50, step: 5, everyHours: 1 }),
  // Techs that may wait behind the one under way (the old queue).
  queueMax: z.number().int().nonnegative(),
  branches: z.record(z.enum(RESEARCH_BRANCHES), z.string()),
  techs: z.record(
    z.string(),
    z.object({
      name: z.string(),
      branch: z.enum(RESEARCH_BRANCHES),
      academyLevel: z.number().int().positive(),
      requires: z.array(z.string()),
      cost: resourcesSchema,
      seconds: z.number().positive(),
      effects: z.record(z.string(), z.number()),
      description: z.string(),
      // A rare tech: only once the group has found this lore scroll.
      requiresScroll: z.string().optional(),
      // The mightiest: the group's Svarog's Embers it takes, spent when it is started.
      embers: z.number().int().positive().optional(),
      // A capstone: only once this many stages of the bridge stand.
      bridgeStages: z.number().int().positive().optional(),
    }),
  ),
});

export const HERO_SLOTS = ['weapon', 'armor', 'amulet', 'banner', 'mount'] as const;
export type HeroSlot = (typeof HERO_SLOTS)[number];
const effectsSchema = z.record(z.string(), z.number());

// Names for new towns (sim/names.ts).
const namesFileSchema = z.object({
  version: z.number().int(),
  whole: z.array(z.string().min(1)).min(1),
  roots: z.array(z.string().min(1)).min(1),
  endings: z.array(z.string().min(1)).min(1),
});

// Walls and siege (sim/walls.ts).
const wallsFileSchema = z.object({
  version: z.number().int(),
  tiers: z
    .array(
      z.object({
        minLevel: z.number().int().positive(),
        name: z.string(),
        material: z.enum(['wood', 'timber', 'stone', 'fortress']),
        // Multiplies the integrity of walls of this tier.
        toughness: z.number().positive(),
      }),
    )
    .min(1),
  integrityPerLevel: z.number().positive(),
  defensePerLevel: z.number().nonnegative(),
  slotsAt: z.array(z.number().int().positive()),
  breachLevelsLost: z.number().int().nonnegative(),
  towers: z.object({
    archer_tower: z.object({ attackPerLevel: z.number().nonnegative() }),
    gate_tower: z.object({ integrityPerLevel: z.number().nonnegative() }),
    ballista: z.object({ enginesPerLevel: z.number().nonnegative() }),
    murder_holes: z.object({ defensePerLevel: z.number().nonnegative() }),
    ditch: z.object({
      siegeCutPerLevel: z.number().min(0).max(0.2),
      setupPerLevel: z.number().nonnegative(),
      escaladeCutPerLevel: z.number().min(0).max(0.2),
      // The moat holds water from this level.
      waterAt: z.number().int().positive(),
    }),
    watchtower: z.object({ warningHoursPerLevel: z.number().nonnegative() }),
  }),
  manning: z.object({ menPerLevel: z.number().positive(), archerAttackPerLevel: z.number().nonnegative() }),
  escalade: z.object({ meleeHeld: z.number().min(0).max(1), climbShare: z.number().positive().max(1) }),
  siege: z.object({
    unitSiegeShare: z.number().nonnegative(),
    breachRounds: z.number().int().positive(),
    setupHours: z.number().nonnegative(),
  }),
  // Rough engines built on the spot at the walls (sim/walls.ts fieldEngines).
  fieldEngines: z
    .object({ builders: z.number().int().positive(), crew: z.number().int().nonnegative(), breach: z.number().positive(), siege: z.number().positive(), maxAside: z.number().positive().max(1) })
    .default({ builders: 20, crew: 10, breach: 0.25, siege: 40, maxAside: 0.5 }),
});

// Enemy heroes: one named leader per front (sim/leaders.ts).
const leadersFileSchema = z.object({
  version: z.number().int(),
  maxLevel: z.number().int().positive(),
  levelXp: z.object({ base: z.number().positive(), growth: z.number().min(1) }),
  xp: z.object({ battle: z.number().min(0), win: z.number().min(0), raze: z.number().min(0), perKill: z.number().min(0), escape: z.number().min(0) }),
  woundHours: z.number().positive(),
  grudge: z.object({ attack: z.number().min(0) }),
  riseShare: z.number().min(0).max(1),
  skills: z.record(
    z.string(),
    z.object({ name: z.string(), maxRank: z.number().int().positive(), effectsPerRank: effectsSchema, description: z.string() }),
  ),
  fronts: z.record(
    z.string(),
    z.object({
      names: z.array(z.string()).min(1),
      ranks: z.array(z.object({ minLevel: z.number().int().positive(), title: z.string() })).min(1),
      skills: z.array(z.string()).min(1),
    }),
  ),
});

const championSchema = z.object({
  attack: z.number().nonnegative(),
  defense: z.number().nonnegative(),
  health: z.number().positive(),
  growthPerLevel: z.number().nonnegative(),
});

const skillSchema = z.object({
  name: z.string(),
  branch: z.string(),
  // battle: for the troops it leads only; realm: for all of its player's.
  scope: z.enum(['battle', 'realm', 'quest']).default('battle'),
  maxRank: z.number().int().positive(),
  effectsPerRank: effectsSchema,
  description: z.string(),
});

const heroesFileSchema = z.object({
  version: z.number().int(),
  speed: z.number().positive(),
  // Friendly territory: a hero or general goes to a standing army within
  // this many hexes of a village of the group's.
  assignRange: z.number().int().positive(),
  woundHours: z.number().positive(),
  maxLevel: z.number().int().positive(),
  levelXp: z.object({ base: z.number().positive(), growth: z.number().min(1) }),
  dropChance: z.number().min(0).max(1),
  // The hero fighting in the ranks (sim/battle.ts Champion).
  champion: championSchema,
  // Lesser heroes recruited at a Hero's Hall (sim/generals.ts).
  generals: z.object({
    champion: championSchema,
    names: z.array(z.string()).min(1),
    speed: z.number().positive(),
    maxLevel: z.number().int().positive(),
    levelXp: z.object({ base: z.number().positive(), growth: z.number().min(1) }),
    effectsPerLevel: effectsSchema,
    // Their combat skill tree: one point a level after the first.
    branches: z.record(z.string(), z.string()),
    skills: z.record(z.string(), skillSchema),
    // One each, by its id (sim/generals.ts generalTrait).
    traits: z.array(z.object({ name: z.string(), description: z.string(), effects: effectsSchema })).min(1),
    cost: resourcesSchema,
    costGrowth: z.number().min(1),
    recruitHours: z.number().positive(),
    perHall: z.number().int().min(0),
    hallLevelsPerGeneral: z.number().positive(),
    hallRecoveryPerLevel: z.number().min(0).max(0.2),
  }),
  names: z.array(z.string()).min(1),
  branches: z.record(z.string(), z.string()),
  // The hero's apotheosis: at maxLevel it chooses one, for good.
  legends: z.record(z.string(), z.object({ name: z.string(), description: z.string(), effects: effectsSchema })),
  skills: z.record(z.string(), skillSchema),
  slots: z.array(z.enum(HERO_SLOTS)),
  items: z.record(
    z.string(),
    z.object({
      name: z.string(),
      slot: z.enum(HERO_SLOTS),
      effects: effectsSchema,
      set: z.string().optional(),
      // Forged at the God Forge (or taken from an enemy hero): never drops.
      blessed: z.boolean().optional(),
      description: z.string(),
    }),
  ),
  // The Holy City's God Forge: items sacrificed and Embers paid for a blessed item.
  godForge: z.object({ sacrifice: z.number().int().positive(), embers: z.number().int().min(0) }),
  sets: z.record(z.string(), z.object({ name: z.string(), items: z.array(z.string()).min(2), effects: effectsSchema })),
  // The heroes to pick from: strengths and weaknesses, and traits.
  roster: z.record(
    z.string(),
    z.object({
      name: z.string(),
      title: z.string(),
      story: z.string(),
      effects: effectsSchema,
      traits: z.array(z.object({ name: z.string(), description: z.string(), effects: effectsSchema })).min(1),
    }),
  ),
});

export const QUEST_KINDS = ['ambush', 'scout', 'caravan', 'hoard', 'ruins', 'hunt', 'tribute', 'shrine'] as const;
export const ARMY_QUEST_KINDS = ['warband', 'warlord', 'barrow'] as const;
export type ArmyQuestKind = (typeof ARMY_QUEST_KINDS)[number];
export type QuestKind = (typeof QUEST_KINDS)[number];

const questKindSchema = z.object({
  name: z.string(),
  description: z.string(),
  hours: z.number().positive(),
  distance: z.number().int().nonnegative(),
  xp: z.number().int().nonnegative(),
  risk: z.number().min(0).max(1),
  delayHours: z.number().positive().optional(),
  // Ambush: risk and XP grow with the targeted horde's hatred.
  hatredRisk: z.number().nonnegative().optional(),
  hatredXp: z.number().nonnegative().optional(),
  maxRisk: z.number().min(0).max(1).optional(),
  resources: z.object({ wood: z.number(), stone: z.number(), grain: z.number(), iron: z.number() }).optional(),
});

const armyQuestKindSchema = z.object({
  name: z.string(),
  description: z.string(),
  minDistance: z.number().int().positive(),
  maxDistance: z.number().int().positive(),
  // How many hold its place: a share, drawn between these, of the most the
  // army could just beat.
  strength: z.tuple([z.number().positive(), z.number().positive()]),
  lastsHours: z.number().positive(),
  xp: z.number().int().nonnegative(),
  resources: z.object({ wood: z.number(), stone: z.number(), grain: z.number(), iron: z.number() }).optional(),
});

// Achievements (scheduler/achievements.ts).
export const ACHIEVEMENTS = [
  'first_defense', 'field_victory', 'camp_cleared', 'lair_cleared', 'captives_freed', 'site_explored', 'ember_found', 'scroll_found',
  'hero_quest', 'army_quest', 'second_village', 'fort_built', 'bridge_stage',
  'hero_fallen', 'hordes_united', 'stronghold_sacked', 'village_ruined', 'boat_built', 'victory',
  'ritual_broken', 'avatar_risen', 'avatar_slain',
  // A run won on each difficulty title.
  'title_baron', 'title_viscount', 'title_count', 'title_marquess', 'title_duke',
] as const;
export type Achievement = (typeof ACHIEVEMENTS)[number];
const achievementsFileSchema = z.object({
  version: z.number().int(),
  achievements: z.object(
    Object.fromEntries(ACHIEVEMENTS.map((k) => [k, z.object({ name: z.string(), description: z.string(), hidden: z.boolean() })])) as Record<
      Achievement,
      z.ZodObject<{ name: z.ZodString; description: z.ZodString; hidden: z.ZodBoolean }>
    >,
  ),
});

// Hero quests (sim/quests.ts).
const questsFileSchema = z.object({
  version: z.number().int(),
  offers: z.number().int().positive(),
  refreshHours: z.number().positive(),
  perLevel: z.number().nonnegative(),
  // The danger bonus: a quest's reward times `factor` for every `step` of
  // its chance to fail (sim/quests.ts dangerBoost).
  danger: z.object({ step: z.number().positive(), factor: z.number().min(1) }),
  // A quest the hero fails comes home wounded with a share of its reward,
  // drawn between these (more with the questing skills).
  failure: z.object({ minShare: z.number().min(0).max(1), maxShare: z.number().min(0).max(1) }),
  kinds: z.object(Object.fromEntries(QUEST_KINDS.map((k) => [k, questKindSchema])) as Record<QuestKind, typeof questKindSchema>),
  // Quests the hero takes its army on (sim/quests.ts armyQuestOffers).
  army: z.object({
    offers: z.number().int().positive(),
    // Battles simulated to tell an army quest's chance to fail.
    spread: z.number().positive().lt(1),
    kinds: z.object(Object.fromEntries(ARMY_QUEST_KINDS.map((k) => [k, armyQuestKindSchema])) as Record<ArmyQuestKind, typeof armyQuestKindSchema>),
  }),
});

const ordersFileSchema = z.object({
  version: z.number().int(),
  checkMinutes: z.number().positive(),
  maxPerVillage: z.number().int().positive(),
  // One more standing order every this many Elder's Hall levels.
  hallLevelsPerOrder: z.number().positive(),
  minSurplus: z.number().nonnegative(),
  // Supply routes send grain once at least this much is missing.
  supplyMinLoad: z.number().int().positive(),
  surplusShare: z.object({ min: z.number().min(0).max(1), max: z.number().min(0).max(1) }),
  // One-shot orders (build when affordable, march at a time) a village keeps.
  oneShotMax: z.number().int().positive(),
  // A march sets out at most this many real hours ahead.
  marchMaxHours: z.number().positive(),
  // The caretaker of a player away (scheduler/caretaker.ts).
  caretaker: z.object({
    absentHours: z.number().positive(),
    everyHours: z.number().positive(),
    unit: z.string(),
    spendShare: z.number().min(0).max(1),
    storageShare: z.number().min(0).max(1),
  }),
});

const notificationsFileSchema = z.object({
  version: z.number().int(),
  waveWarningHours: z.number().positive(),
  bigBuildLevel: z.number().int().positive(),
  pushExpiryHours: z.number().positive(),
  topics: z.record(z.string(), z.array(z.string())),
});

const armiesFileSchema = z.object({
  version: z.number().int(),
  // Field armies carry their own grain (sim/supply.ts).
  supply: z.object({ garrisonUpkeep: z.number().min(0).max(1) }),
  attrition: z.object({
    slowFactor: z.number().positive().max(1),
    lossAfterHours: z.number().min(0),
    lossShare: z.number().positive().max(1),
    checkHours: z.number().positive(),
    lostAfterHours: z.number().positive(),
  }),
  pincer: z.object({ minAngle: z.number().min(0).max(180), maxBonus: z.number().nonnegative(), scale: z.number().nonnegative() }),
  hammer: z.object({ maxBonus: z.number().nonnegative(), scale: z.number().nonnegative() }),
  harass: z.object({
    minCavalryShare: z.number().min(0).max(1),
    maxBonus: z.number().nonnegative(),
    scale: z.number().nonnegative(),
    lossFactor: z.number().min(0).max(1),
  }),
  // Quartered in a settlement or fort: the share of its
  // upkeep the place feeds it, and how low a settlement's grain may fall for
  // armies (a share of its grain storage) unless its owner sets a floor.
  quarters: z.object({ upkeep: z.number().min(0).max(1), settlementFloor: z.number().min(0).max(1) }),
  // A standing army answers battles this many hexes away.
  respond: z.object({ range: z.number().int().nonnegative() }),
  // PvP worlds: a village is safe from other players for protectionHours
  // after it is founded; a won attack plunders lootShare of every store.
  pvp: z.object({
    protectionHours: z.number().nonnegative(),
    lootShare: z.number().min(0).max(1),
    // Notoriety for attacking other players (scheduler/pvp.ts).
    notoriety: z.object({
      perAttack: z.number().int().nonnegative(),
      perRaze: z.number().int().nonnegative(),
      decayHours: z.number().positive(),
      marketPerPoint: z.number().nonnegative(),
      marketMax: z.number().min(0).max(1),
      merchantsRefusedAt: z.number().int().positive(),
      hordeLurePerPoint: z.number().nonnegative(),
    }),
  }),
  // Army groups: at most maxPerPlayer each, of at most maxUnits troops; the
  // missing are recruited every checkMinutes game minutes (divided by world speed).
  groups: z.object({ maxPerPlayer: z.number().int().positive(), maxUnits: z.number().int().positive(), checkMinutes: z.number().positive() }),
});

const fieldFileSchema = z.object({
  version: z.number().int(),
  ambush: z.object({ terrain: z.array(z.enum(TERRAIN_IDS)), prepMinutes: z.number().nonnegative(), bonus: z.number().nonnegative() }),
  choke: z.object({
    minBlockedNeighbors: z.number().int().min(1).max(6),
    attackerFactor: z.number().positive().max(1),
    defensiveDefense: z.number().nonnegative(),
  }),
  // A horde that crossed a river (over a bridge) into the fight.
  river: z.object({ attackerFactor: z.number().positive().max(1) }),
  // Wagons drawn into a ring on open ground.
  wagonFort: z.object({
    setupMinutes: z.number().nonnegative(),
    bonusPerWagon: z.number().nonnegative(),
    menPerWagon: z.number().int().positive(),
    maxBonus: z.number().nonnegative(),
  }),
  fort: z.object({
    range: z.number().int().positive(),
    cost: resourcesSchema,
    buildSeconds: z.number().positive(),
    defenseBonus: z.number().nonnegative(),
    attackBonus: z.number().nonnegative(),
    zoneDetour: z.number().nonnegative(),
  }),
  // Bridges players build over river edges (M5 step 3).
  bridge: z.object({
    range: z.number().int().positive(),
    cost: resourcesSchema,
    buildSeconds: z.number().positive(),
    // A temporary bridge an army, a horde or a war band throws across a
    // river with none: the game hours it takes, and how much weaker they
    // fight coming off it.
    temporary: z.object({ hours: z.number().positive(), vulnerability: z.number().min(0).max(1), weakHours: z.number().nonnegative() }),
  }),
  // A lake an army or a horde swims: the game hours each lake hex takes,
  // and how much weaker they fight for how long once out.
  swim: z.object({ hours: z.number().positive(), weakness: z.number().min(0).max(1), weakHours: z.number().nonnegative() }),
  // Roads between neighbouring hexes (M5 step 4), built and then improved
  // level by level: each level's `factor` of the move cost.
  terraform: z.object({
    range: z.number().int().positive(),
    actions: z.record(
      z.string(),
      z.object({
        name: z.string(),
        description: z.string(),
        from: z.partialRecord(z.enum(TERRAIN_IDS), z.enum(TERRAIN_IDS)),
        cost: resourcesSchema,
        hours: z.number().positive(),
        gain: resourcesSchema.optional(),
        // A fire: nothing enters the hex while it burns, and it may spread.
        fire: z.object({ spreadChance: z.number().min(0).max(1), spreadHours: z.number().positive(), generations: z.number().int().min(0) }).optional(),
        // Digs a river along the hex's edge toward a neighbour, on from a
        // river already there (the terrain stays as it is).
        river: z.boolean().optional(),
        // A river may run beside these too (one bank only: the other in `from`).
        alongside: z.array(z.enum(TERRAIN_IDS)).optional(),
        // A lake: made only where a river runs (along the hex or at its end).
        onRiver: z.boolean().optional(),
      }),
    ),
  }),
  road: z.object({
    range: z.number().int().positive(),
    // A road into impassable land with a roadMoveCost (a mountain pass) costs
    // and takes this many times as much.
    mountainFactor: z.number().min(1),
    // A step of an outpost's road link through a mountain pass counts this many times its level's outpostBonus.
    passOutpostFactor: z.number().min(1),
    // A road a fire reached: `effect` of its good until repaired, for
    // `repairShare` of its level's cost and time.
    damage: z.object({ effect: z.number().min(0).max(1), repairShare: z.number().positive() }),
    levels: z
      .array(z.object({ factor: z.number().positive().max(1), cost: resourcesSchema, buildSeconds: z.number().positive(), outpostBonus: z.number().min(0) }))
      .min(1),
  }),
  // Walls along hex edges: their tiers, and the gatehouse (a wall with a gate).
  edgeWalls: z.object({
    range: z.number().int().positive(),
    tiers: z.array(z.object({ name: z.string(), cost: resourcesSchema, buildSeconds: z.number().positive(), breakHours: z.number().positive() })).min(1),
    gatehouse: z.object({
      costFactor: z.number().positive(),
      iron: z.array(z.number().nonnegative()).min(1),
      timeFactor: z.number().positive(),
      breakFactor: z.number().positive(),
      // The fort wall ring level a gatehouse on a fort's hex counts as, by tier.
      fortRingLevels: z.array(z.number().int().positive()).min(1),
    }),
  }),
});

export type BuildingDef = z.infer<typeof buildingSchema>;
export type FieldData = z.infer<typeof fieldFileSchema>;

const cityWorkSchema = z.object({
  name: z.string(),
  description: z.string(),
  maxLevel: z.number().int().positive(),
  cost: resourcesSchema,
  costGrowth: z.number().positive(),
  hours: z.number().positive(),
  hoursGrowth: z.number().positive(),
  perLevel: z.number().nonnegative(),
});
export const CITY_WORKS = ['walls', 'towers', 'fire', 'hall'] as const;
export type CityWork = (typeof CITY_WORKS)[number];

const hordeFileSchema = z.object({
  version: z.number().int(),
  // How much stronger a horde grows for ambushes and harassment.
  hatred: z.object({ perAmbush: z.number().nonnegative(), perHarass: z.number().nonnegative(), campChance: z.number().nonnegative(), bandShare: z.number().min(0).max(1), lastStandAbove: z.number().nonnegative() }),
  fear: z.object({
    perDefeat: z.number().nonnegative(),
    perUnitLost: z.number().nonnegative(),
    decayPerWave: z.number().min(0).max(1),
    minimum: z.number().nonnegative(),
    targetWeight: z.number().nonnegative(),
    pathWeight: z.number().nonnegative(),
  }),
  holyCityExtraCost: z.number().nonnegative(),
  // A horde has at most perArmySlot times the players' army slots of troops.
  unitCap: z.object({ perArmySlot: z.number().positive() }).default({ perArmySlot: 1.2 }),
  // A village's zone of control: one within `reach` hexes of a horde's road is struck on the way.
  passBy: z.object({ reach: z.number().int().nonnegative() }).default({ reach: 1 }),
  // Each player's aggro with a front: its hordes go first for who angered it most.
  aggro: z.object({ lurePerHatred: z.number().nonnegative(), maxLure: z.number().nonnegative(), decayPerWave: z.number().min(0).max(1), lossShare: z.number().min(0).max(1) })
    .default({ lurePerHatred: 10, maxLure: 15, decayPerWave: 0.85, lossShare: 0.5 }),
  rampageHours: z.number().positive(),
  raid: z.object({ recruitShare: z.number().nonnegative() }),
  // Outposts: a horde burns one only by marching onto it, and takes its
  // supplies: each unit of its starting strength x recruitPerLevel x the
  // outpost's level (rounded down) joins it. It goes out of its way for one
  // within searchReach hexes of its road when level x valuePerLevel x its
  // faction's greed is more than the detour adds to its road (at most
  // maxDetours on one march).
  outposts: z.object({
    recruitPerLevel: z.number().nonnegative(),
    valuePerLevel: z.number().nonnegative(),
    searchReach: z.number().int().nonnegative(),
    maxDetours: z.number().int().nonnegative(),
  }),
  raze: z.object({
    graceWaves: z.number().int().nonnegative(),
    hours: z.number().positive(),
    minStrength: z.number().positive(),
    threshold: z.number(),
    weakenedPenalty: z.number().nonnegative(),
  }),
  ruins: z.object({ rebuildCostShare: z.number().nonnegative(), rebuildHours: z.number().positive(), homelessRebuildHours: z.number().positive() }),
  refugeeCamp: z.object({ minDistance: z.number().int().positive(), name: z.string() }),
  holyCity: z.object({
    sanctity: z.number().int().positive(),
    guard: z.record(z.string(), z.number().int().nonnegative()),
    guardGrowthPerWave: z.number().min(1),
    stance: z.enum(STANCES),
    damagePerUnit: z.number().nonnegative(),
    // Sanctity a survivor takes by its tier (1-4).
    damageByTier: z.array(z.number().nonnegative()).length(4),
    // The Holy City's works (scheduler/cityWorks.ts), paid from the vault.
    works: z.object({
      minStages: z.number().int().nonnegative(),
      // How many levels may be queued at once.
      queueSlots: z.number().int().positive(),
      walls: cityWorkSchema,
      towers: cityWorkSchema,
      fire: cityWorkSchema,
      hall: cityWorkSchema,
    }),
  }),
});
export type HordeData = z.infer<typeof hordeFileSchema>;

const campsFileSchema = z.object({
  version: z.number().int(),
  spawn: z.object({
    perWave: z.number().int().nonnegative(),
    max: z.number().int().nonnegative(),
    nearRoad: z.number().int().nonnegative(),
    minVillageDistance: z.number().int().nonnegative(),
    baseUnits: z.number().positive(),
    growthPerWave: z.number().min(1),
  }),
  growth: z.object({ everyHours: z.number().positive(), share: z.number().nonnegative(), maxUnits: z.number().int().positive() }),
  feed: z.object({ share: z.number().min(0).max(1) }),
  assault: z.object({ stance: z.enum(STANCES) }),
  loot: z.object({ perUnit: resourcesSchema, gearChance: z.number().min(0).max(1), emberChance: z.number().min(0).max(1) }),
  ambush: z.object({
    reach: z.number().int().nonnegative(),
    escortRatio: z.number().nonnegative(),
    cargoShare: z.number().min(0).max(1),
    escortLoss: z.number().min(0).max(1),
  }),
  starter: z.object({ units: z.number().int().positive(), minDistance: z.number().int().positive(), maxDistance: z.number().int().positive() }),
  // A bandit camp or lair burnt by fire: `fleeShare` (min-max) of its
  // troops flee as a small horde on the nearest village, and its front's
  // hatred rises by `hatred`.
  burnt: z.object({ fleeShare: z.object({ min: z.number().min(0).max(1), max: z.number().min(0).max(1) }), hatred: z.number().nonnegative() }),
});
export type CampsData = z.infer<typeof campsFileSchema>;
// Raids beyond the map's edge (raids.json).
const sideFactors = z.object({ attack: z.number().positive(), defense: z.number().positive() });
const resourceAmounts = z.object({ wood: z.number().nonnegative(), stone: z.number().nonnegative(), grain: z.number().nonnegative(), iron: z.number().nonnegative() });
const raidsFileSchema = z.object({
  version: z.literal(1),
  stageHours: z.number().positive(),
  // The road into the front's lands (sim/raids.ts raidRoad): steps in fog
  // slower, scouts cutting the extra.
  road: z.object({ fogFactor: z.number().min(1), scoutCut: z.number().nonnegative() }),
  maxDepth: z.number().int().min(1),
  fieldStance: z.enum(STANCES),
  // Deeper enemies fight harder: attack and defense x (1 + toughnessPerStage x (stage - 1)).
  enemy: z.object({ baseUnits: z.number().positive(), growthPerStage: z.number().min(1), growthPerWave: z.number().min(1), toughnessPerStage: z.number().nonnegative() }),
  stronghold: z.object({ sizeFactor: z.number().positive(), walls: z.number().nonnegative(), stance: z.enum(STANCES) }),
  // A siege at the enemy's walls on a raid's road (scheduler/raids.ts raid_wall).
  siege: z.object({ sackHours: z.number().nonnegative(), stance: z.enum(STANCES) }),
  // Loot x (1 + perStage x (stage - 1)) x (1 + perHatred x the front's hatred).
  loot: z.object({ perKill: resourceAmounts, stronghold: resourceAmounts, perStage: z.number().nonnegative(), perHatred: z.number().nonnegative() }),
  // A battle won refills this share of the army's full supply (sim/raids.ts raidSupplies).
  supplies: z.object({ field: z.number().min(0).max(1), stronghold: z.number().min(0).max(1) }),
  hatred: z.object({ perBattle: z.number().nonnegative(), stronghold: z.number().nonnegative() }),
  retaliation: z.object({ chanceStep: z.number().positive().max(1), powerStep: z.number().nonnegative(), leadHours: z.number().nonnegative(), minShare: z.number().nonnegative(), maxShare: z.number().nonnegative(), fullHatred: z.number().positive() }),
  strike: z.object({ name: z.string(), gatherHours: z.number().positive(), minShare: z.number().min(0).max(1), hatred: z.number().nonnegative() }),
  north: z.object({
    resourceShare: z.number().min(0).max(1),
    finds: z.object({ gear: z.number().min(0).max(1), scroll: z.number().min(0).max(1), ember: z.number().min(0).max(1) }),
    strongholdFactor: z.number().positive(),
  }),
  fronts: z.record(
    z.string(),
    z.object({
      fields: z.array(z.object({ name: z.string(), army: sideFactors, enemy: sideFactors })).min(1),
      stronghold: z.string(),
    }),
  ),
});
export type RaidsData = z.infer<typeof raidsFileSchema>;


// Hereditary titles, easiest first (data/difficulty.json).
export const DIFFICULTIES = ['baron', 'viscount', 'count', 'marquess', 'duke'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
const presetSchema = z.object({
  name: z.string(),
  // What the title means, in a line (the numbers are spelled out by the client).
  description: z.string(),
  waveScale: z.number().positive(),
  floor: z.number().positive(),
  maxFactor: z.number().positive(),
  powerWeight: z.number().nonnegative(),
  // What a higher title adds instead of bigger hordes: horde units' attack
  // and defense, horde blessings each horde carries, the gap between
  // volleys (x), the enemy lands' troops (x).
  unitBuff: z.number().nonnegative(),
  blessings: z.number().int().nonnegative(),
  spawnGap: z.number().positive().max(1),
  landsScale: z.number().positive(),
  campRate: z.number().nonnegative(),
  fearWeight: z.number().nonnegative(),
  razeThreshold: z.number(),
  graceWaves: z.number().int().nonnegative(),
});
export type DifficultyPreset = z.infer<typeof presetSchema>;
const difficultyFileSchema = z.object({
  version: z.number().int(),
  default: z.enum(DIFFICULTIES),
  presets: z.record(z.enum(DIFFICULTIES), presetSchema),
  // The least a horde comes as (in players' average military power): a
  // horde perPlayer x the players (at least 1), a hatred band `band`.
  hordeFloor: z.object({ perPlayer: z.number().nonnegative(), band: z.number().nonnegative() }),
  // What a blessed horde gets (higher titles): shares added to its units'
  // attack and defense, its nerve, its loot.
  hordeBlessings: z.record(
    z.string(),
    z.object({
      name: z.string(),
      description: z.string(),
      attack: z.number().optional(),
      defense: z.number().optional(),
      nerve: z.number().optional(),
      loot: z.number().optional(),
      // The fronts whose hordes it blesses (their own powers, never the Slavic gods).
      fronts: z.array(z.string()).min(1),
    }),
  ),
  power: z.object({
    perPlayer: z.number().positive(),
    growthPerWave: z.number().nonnegative(),
    weights: z.object({ attack: z.number().nonnegative(), defense: z.number().nonnegative(), health: z.number().nonnegative() }),
  }),
});
export type DifficultyData = z.infer<typeof difficultyFileSchema>;

const sitesFileSchema = z.object({
  version: z.number().int(),
  // More hands search faster (sim/sites.ts searchMs); without scouts it
  // takes noScoutsFactor times as long, and scouts bring extra loot.
  search: z.object({
    perUnit: z.number().nonnegative(),
    minShare: z.number().min(0).max(1),
    noScoutsFactor: z.number().min(1),
    scoutLoot: z.object({ perScout: z.number().nonnegative(), max: z.number().nonnegative() }),
  }),
  placement: z.object({
    perPlayer: z.number().int().nonnegative(),
    min: z.number().int().nonnegative(),
    borderBand: z.number().int().nonnegative(),
    midShare: z.number().min(0).max(1),
    midRange: z.tuple([z.number().min(0), z.number().max(1)]),
    spacing: z.number().int().positive(),
    keepAway: z.number().int().nonnegative(),
  }),
  kinds: z.record(
    z.string(),
    z.object({
      name: z.string(),
      terrain: z.array(z.enum(TERRAIN_IDS)).min(1),
      exploreHours: z.number().positive(),
      guardianChance: z.number().min(0).max(1),
      finds: z.object({ resources: z.number().nonnegative(), gear: z.number().nonnegative(), scroll: z.number().nonnegative() }),
      // The chance of a Svarog's Ember on top of the find, divided by the players.
      emberChance: z.number().min(0).max(1),
      description: z.string(),
    }),
  ),
  guardians: z.object({ baseUnits: z.number().positive(), distanceGrowth: z.number().nonnegative(), waveIndex: z.number().int().nonnegative() }),
  loot: resourcesSchema,
});
export type SitesData = z.infer<typeof sitesFileSchema>;

const loreFileSchema = z.object({
  version: z.number().int(),
  scrolls: z.record(
    z.string(),
    z.object({ name: z.string(), effects: z.record(z.string(), z.number()), unlocks: z.string().optional(), description: z.string() }),
  ),
});
export type LoreData = z.infer<typeof loreFileSchema>;

const clansFileSchema = z.object({
  version: z.number().int(),
  clans: z.record(
    z.string(),
    z.object({
      name: z.string(),
      animal: z.string(),
      story: z.string(),
      /** The historic coat of arms its emblem follows. */
      arms: z.string(),
      best: z.string(),
      weakness: z.string(),
      effects: z.record(z.string(), z.number()),
      unique: z.union([z.object({ unit: z.string() }), z.object({ building: z.string() })]),
    }),
  ),
});
export type ClansData = z.infer<typeof clansFileSchema>;

export const ONBOARDING_STEPS = [
  'build', 'train', 'outpost', 'scout', 'camp', 'gift',
  // Hold the line (chains[0]).
  'walls', 'scout_horde', 'defend', 'hold', 'fortify',
  // Grow the realm (chains[1]).
  'second_village', 'unlock', 'raid', 'bridge', 'forge',
] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
const onboardingStepSchema = z.object({
  id: z.enum(ONBOARDING_STEPS),
  title: z.string(),
  hint: z.string(),
  story: z.string(),
  // What to tap, step by step, and what the quest card's Show me points at.
  how: z.array(z.string()).min(1),
  show: z.enum(['village', 'troops', 'outpost', 'threats', 'camp', 'caravans']),
  reward: resourcesSchema,
  // Its words in a solo world, where there are no teammates.
  solo: z.object({ title: z.string(), hint: z.string(), story: z.string(), how: z.array(z.string()).min(1) }).optional(),
});
const onboardingFinaleSchema = z.object({ title: z.string(), story: z.string(), reward: resourcesSchema });
const onboardingFileSchema = z.object({
  version: z.number().int(),
  steps: z.array(onboardingStepSchema),
  // The reward for claiming every step.
  finale: onboardingFinaleSchema,
  // The chains after the first, in order: each opens once the one before is over.
  chains: z.array(z.object({ id: z.string(), title: z.string(), steps: z.array(onboardingStepSchema), finale: onboardingFinaleSchema })).default([]),
  // Skipping the chain: this share of every unclaimed reward at once, and
  // this building raised on a free slot of the player's first village.
  skip: z.object({ share: z.number().min(0).max(1), building: z.string(), level: z.number().int().positive() }),
});
export type OnboardingData = z.infer<typeof onboardingFileSchema>;

const ritualWatchSchema = z.object({
  atHours: z.number().nonnegative(),
  sizeFactor: z.number().positive(),
  title: z.string(),
  story: z.string(),
});

export const BRIDGE_QUESTS = ['relic', 'grove', 'defense', 'artifact', 'site', 'lair', 'unscathed', 'choke', 'ritual'] as const;
export type BridgeQuest = (typeof BRIDGE_QUESTS)[number];
const bridgeFileSchema = z.object({
  version: z.number().int(),
  story: z.string(),
  buildHours: z.number().positive(),
  powerPerStage: z.number().nonnegative(),
  ritualEmbers: z.number().int().nonnegative(),
  stages: z
    .array(
      z.object({
        name: z.string(),
        // Why the bridge needs this stage, and each quest of it.
        story: z.string(),
        cost: resourcesSchema,
        embers: z.number().int().nonnegative(),
        quests: z.array(z.object({ kind: z.enum(BRIDGE_QUESTS), story: z.string() })),
        // What every member gets when the stage stands: resources to their
        // first village, and a blessing (effects, like research) for the run.
        reward: z
          .object({ resources: resourcesSchema, effects: z.record(z.string(), z.number()), name: z.string().optional() })
          .default({ resources: { wood: 0, stone: 0, grain: 0, iron: 0 }, effects: {} }),
      }),
    )
    .min(1),
  quests: z.record(z.enum(BRIDGE_QUESTS), z.object({ name: z.string(), description: z.string() })),
  // While a stage is raised, a small horde of units + unitsPerStage x the
  // stage's number sets out against each of the group's villages,
  // delayHours (game hours) after the raising starts.
  constructionRaids: z.object({ units: z.number().int().positive(), unitsPerStage: z.number().int().nonnegative(), delayHours: z.number().nonnegative() }),
  // The places and host the quests raise when their stage opens.
  questPlaces: z.object({
    relic: z.object({ name: z.string(), siteKind: z.string(), front: z.string(), minDistance: z.number().int().positive(), maxDistance: z.number().int().positive(), units: z.number().int().positive() }),
    grove: z.object({ name: z.string(), front: z.string(), minDistance: z.number().int().positive(), maxDistance: z.number().int().positive(), units: z.number().int().positive() }),
    defense: z.object({ name: z.string(), delayHours: z.number().nonnegative(), retryHours: z.number().positive(), units: z.number().int().positive() }),
  }),
  // When the last stage stands: every active front attacks at once, after
  // delayHours (game hours), sizeFactor times its usual strength.
  ritualNight: z.object({
    delayHours: z.number().nonnegative(),
    // The group may move its start: at least minLeadHours from now, at
    // most chooseHours after it was called.
    chooseHours: z.number().nonnegative(),
    minLeadHours: z.number().nonnegative(),
    checkHours: z.number().positive(),
    story: z.string(),
    // The three watches (scheduler/ritual.ts), atHours after it begins.
    watches: z.object({
      dusk: ritualWatchSchema,
      midnight: ritualWatchSchema,
      dawn: ritualWatchSchema,
    }),
  }),
  endings: z.object({
    won: z.object({ title: z.string(), story: z.string() }),
    // The city held through a Ritual Night the Black Moon brought, the
    // Arch not standing.
    lesser: z.object({ title: z.string(), story: z.string() }),
    lost: z.object({ title: z.string(), story: z.string() }),
  }),
  // Oaths sworn for a run (sim/grades.ts): each kept puts a sword in the
  // run's eagle.
  oaths: z.object({
    maxOaths: z.number().int().positive(),
    swiftDays: z.number().positive(),
    list: z.record(z.enum(['unbroken', 'swift_bridge', 'strongholds', 'holy_ground']), z.object({ name: z.string(), description: z.string() })),
  }),
  // A run's grade when it ends (sim/grades.ts): 0 lost to 3.
  grades: z.object({
    sanctityAbove: z.number().nonnegative(),
    cleanDays: z.number().nonnegative(),
    levels: z.array(z.object({ title: z.string(), description: z.string() })).length(4),
  }),
  // The deadline (sim/blackMoon.ts): days game days after the run starts
  // Ritual Night begins whether or not the Arch stands, each stage missing
  // making its hordes perMissingStage bigger. Runs under way when it came
  // get at least runningGraceDays. The omens warn of it, each daysLeft
  // before, at its tier.
  blackMoon: z.object({
    days: z.number().positive(),
    perMissingStage: z.number().nonnegative(),
    runningGraceDays: z.number().nonnegative(),
    title: z.string(),
    story: z.string(),
    omens: z.array(z.object({
      daysLeft: z.number().nonnegative(),
      tier: z.enum(['push', 'digest']),
      title: z.string(),
      body: z.string(),
    })).min(1),
  }),
});
export type BridgeData = z.infer<typeof bridgeFileSchema>;
export type ArmiesData = z.infer<typeof armiesFileSchema>;
export type NotificationsData = z.infer<typeof notificationsFileSchema>;
export type OrdersData = z.infer<typeof ordersFileSchema>;
export type HeroesData = z.infer<typeof heroesFileSchema>;
export type QuestsData = z.infer<typeof questsFileSchema>;
export type LeadersData = z.infer<typeof leadersFileSchema>;
export type WallsData = z.infer<typeof wallsFileSchema>;
export type NamesData = z.infer<typeof namesFileSchema>;
export type ResearchData = z.infer<typeof researchFileSchema>;
export type ExpansionData = z.infer<typeof expansionFileSchema>;
export type LogisticsData = z.infer<typeof logisticsFileSchema>;
export type BattleData = z.infer<typeof battleFileSchema>;
export type ScoutingData = z.infer<typeof scoutingFileSchema>;
export type EnemiesData = z.infer<typeof enemiesFileSchema>;
export type WavesData = z.infer<typeof wavesFileSchema>;
export type UnitDef = z.infer<typeof unitSchema>;
export type UnitsData = z.infer<typeof unitsFileSchema>;
export type BuildingsData = z.infer<typeof buildingsFileSchema>;
export type TerrainDef = z.infer<typeof terrainSchema>;
export type TerrainData = z.infer<typeof terrainFileSchema>;

// Daily map events (data/events.json).
// A trading place (events.json mountain_city, forest_fortress, mountain_mine):
// paid for and defended like a shipyard; built, a caravan that brings it
// grain brings back `trade.perGrain` of `trade.resource` for each.
const tradingPlaceSchema = z.object({
  weight: z.number().nonnegative(),
  cost: resourcesSchema,
  range: z.number().int().positive(),
  buildHours: z.number().positive(),
  raidEveryHours: z.number().positive(),
  maxBurns: z.number().int().positive(),
  setbackHours: z.number().nonnegative(),
  raiders: z.number().int().positive(),
  raiderStance: z.enum(STANCES),
  raiderFront: z.string(),
  trade: z.object({ resource: z.enum(['wood', 'stone', 'grain', 'iron']), perGrain: z.number().nonnegative() }),
});
const eventsFileSchema = z.object({
  version: z.number().int(),
  everyHours: z.number().positive(),
  lastsHours: z.number().positive(),
  range: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
  reward: z.object({ resources: resourcesSchema, growthPerDay: z.number().nonnegative() }),
  failure: z.object({ hatred: z.number().nonnegative() }),
  // The gods' blessings: once per world, for everyone.
  blessings: z.object({
    water: z.object({ riverLine: z.number().int().positive(), speed: z.number().min(1) }),
    forge: z.object({ costFactor: z.number().positive(), timeFactor: z.number().positive() }),
    // Mokosh's mercy: a catch-up blessing for one player, for a while.
    mercy: z.object({
      basePower: z.number().nonnegative(),
      powerPerDay: z.number().nonnegative(),
      maxPower: z.number().nonnegative(),
      baseHours: z.number().positive(),
      hoursPerDay: z.number().nonnegative(),
      maxHours: z.number().positive(),
      effects: z.record(z.string(), z.number()),
    }),
    // Each blessing: the North hates this much more, for good.
    northHatred: z.number().nonnegative(),
    // The run's patron (sim/patrons.ts): one god drawn when a run starts,
    // whose effects every member's villages take for the whole run.
    patrons: z.record(z.string(), z.object({
      god: z.string(),
      name: z.string(),
      story: z.string(),
      effects: z.record(z.string(), z.number()),
    })),
  }),
  // The Leshen, the wrath of nature: a forest a player burns may wake him.
  leshen: z.object({
    chance: z.number().min(0).max(1),
    unit: z.string(),
    minions: z.number().int().nonnegative(),
    bountyFactor: z.number().nonnegative(),
    // Felled: the North hates the more, and whoever felled it gets Embers.
    hatred: z.number().nonnegative(),
    embers: z.number().int().nonnegative(),
  }),
  kinds: z.object({
    captives: z.object({
      weight: z.number().nonnegative(),
      guards: z.number().int().positive(),
      growthPerDay: z.number().nonnegative(),
      unitsChance: z.number().min(0).max(1),
      units: z.array(z.string()).min(1),
      count: z.number().int().positive(),
      countPerDay: z.number().nonnegative(),
      resources: resourcesSchema,
    }),
    ruin: z.object({ weight: z.number().nonnegative(), guardianFactor: z.number().positive(), lootFactor: z.number().positive() }),
    // Cultists of Černobog working a ritual: the Avatar rises if it ends.
    ritual: z.object({
      weight: z.number().nonnegative(),
      guards: z.number().int().positive(),
      hours: z.number().positive(),
      minutesPerFallen: z.number().nonnegative(),
      avatar: z.string(),
      avatarBountyFactor: z.number().nonnegative(),
    }),
    shipyard: z.object({
      weight: z.number().nonnegative(),
      cost: resourcesSchema,
      range: z.number().int().positive(),
      buildHours: z.number().positive(),
      raidEveryHours: z.number().positive(),
      // Burned this many times, the shipyard is lost (the event fails).
      maxBurns: z.number().int().positive(),
      setbackHours: z.number().nonnegative(),
      raiders: z.number().int().positive(),
      raiderStance: z.enum(STANCES),
      laneSpeed: z.number().min(1),
      // A lake on its river is sailed at this move cost (before the lane's speed).
      lakeMoveCost: z.number().positive(),
    }),
    // A neutral city in a mountain, paid for and defended like a shipyard;
    // built, it raises every member's production for good, and trades.
    mountain_city: tradingPlaceSchema.extend({ productionBonus: z.number().nonnegative() }),
    // A fortress in a forest (on one of `terrain`) and a great mine in a
    // mountain, paid for and defended the same way; built, they trade.
    forest_fortress: tradingPlaceSchema.extend({ terrain: z.array(z.enum(TERRAIN_IDS)).min(1) }),
    mountain_mine: tradingPlaceSchema,
  }),
  // The events that rise at most once in a run.
  oncePerRun: z.array(z.string()).default([]),
});
export type EventsData = z.infer<typeof eventsFileSchema>;

// The Blacksmith's improvements (smithing.json).
export const SMITH_LINES = ['attack', 'defense', 'health', 'speed', 'burn', 'poison'] as const;
export type SmithLine = (typeof SMITH_LINES)[number];
// A line of the Blacksmith's work: `levels`, `smithyLevels` and its first
// level priced as level `costLevel` in place of the file's own (the
// afflictions: one level, dearer). `families` (or `engines`) are the units it
// serves; the stat lines serve every unit with that stat.
const smithLineSchema = z.object({
  name: z.string(),
  description: z.string(),
  levels: z.number().int().positive().optional(),
  smithyLevels: z.array(z.number().int().positive()).optional(),
  costLevel: z.number().int().positive().optional(),
  families: z.array(z.enum(UNIT_FAMILIES)).optional(),
  engines: z.boolean().optional(),
});

const smithingFileSchema = z.object({
  version: z.number().int(),
  levels: z.number().int().positive(),
  perLevel: z.number().positive(),
  smithyLevels: z.array(z.number().int().positive()),
  costFactor: z.number().positive(),
  // Improvements that may wait behind the one being forged.
  queueMax: z.number().int().nonnegative(),
  // Forging time x this for every other Blacksmith the player owns.
  otherSmithy: z.number().positive().max(1),
  hours: z.object({ base: z.number().nonnegative(), perTier: z.number().nonnegative() }),
  lines: z.object(Object.fromEntries(SMITH_LINES.map((k) => [k, smithLineSchema])) as Record<SmithLine, typeof smithLineSchema>),
});
export type SmithingData = z.infer<typeof smithingFileSchema>;

// Forts as strongholds (forts.json, sim/forts.ts).
const fortBuildingSchema = z.object({
  name: z.string(),
  description: z.string(),
  maxLevel: z.number().int().positive(),
  cost: resourcesSchema,
  costGrowth: z.number().positive(),
  buildSeconds: z.number().positive(),
  timeGrowth: z.number().positive(),
  // What each level gives at the fort only: its battles' fighters, or the
  // caravans bringing its grain.
  effectsPerLevel: z.record(z.string(), z.number()).default({}),
});
// The fort's buildings besides the Keep and its walls, by plot.
export const FORT_INNER = ['garrison', 'range', 'granary', 'smithy', 'yard'] as const;
const fortsFileSchema = z.object({
  version: z.number().int(),
  buildings: z.object({
    keep: fortBuildingSchema,
    garrison: fortBuildingSchema,
    range: fortBuildingSchema,
    granary: fortBuildingSchema,
    smithy: fortBuildingSchema,
    yard: fortBuildingSchema,
  }),
  // The Keep's levels: Camp, Fort, Fortress, Castle; the highest level the
  // fort's other buildings may reach at each.
  tiers: z.array(z.object({ name: z.string(), buildingCap: z.number().int().positive() })).min(1),
  // The wall rings, inner to outer.
  rings: z
    .array(z.object({ name: z.string(), keepLevel: z.number().int().positive(), slots: z.number().int().nonnegative(), costFactor: z.number().positive() }))
    .length(3),
  wallMaxLevel: z.number().int().positive(),
  towerMaxLevel: z.number().int().positive(),
  // A fort wall's integrity is a village wall's times this ^(level - 1).
  wallIntegrityGrowth: z.number().positive(),
  // How many levels may be queued in a fort at once.
  queueSlots: z.number().int().positive(),
  zone: z.object({ base: z.number().int().nonnegative(), every: z.number().int().positive() }),
  granary: z.object({ grainBase: z.number().nonnegative(), grainPerLevel: z.number().nonnegative() }),
  upkeep: z.object({ everyHours: z.number().positive(), grainPerHour: z.number().nonnegative(), perKeepLevel: z.number().nonnegative(), perDefender: z.number().nonnegative() }),
  // The Militia Garrison's defenders (by unit, per level), their muster and stance.
  garrison: z.object({
    perLevel: z.record(z.string(), z.number().int().nonnegative()),
    // Each level keeps this many times more for each kind (on top of the level).
    growth: z.number().positive(),
    musterHours: z.number().positive(),
    // Of the full garrison, coming back every musterHours (at least one).
    musterShare: z.number().positive(),
    stance: z.enum(STANCES),
  }),
  takeoverHours: z.number().positive(),
  banditUnits: z.number().int().positive(),
});
export type FortsData = z.infer<typeof fortsFileSchema>;

export interface GameData {
  buildings: BuildingsData;
  terrain: TerrainData;
  units: UnitsData;
  enemies: EnemiesData;
  waves: WavesData;
  scouting: ScoutingData;
  battle: BattleData;
  logistics: LogisticsData;
  expansion: ExpansionData;
  research: ResearchData;
  smithing: SmithingData;
  heroes: HeroesData;
  quests: QuestsData;
  achievements: z.infer<typeof achievementsFileSchema>;
  leaders: LeadersData;
  names: NamesData;
  walls: WallsData;
  orders: OrdersData;
  notifications: NotificationsData;
  armies: ArmiesData;
  field: FieldData;
  horde: HordeData;
  events: EventsData;
  camps: CampsData;
  raids: RaidsData;
  difficulty: DifficultyData;
  sites: SitesData;
  lore: LoreData;
  bridge: BridgeData;
  clans: ClansData;
  onboarding: OnboardingData;
  forts: FortsData;
  enemyLands: EnemyLandsData;
  seasons: SeasonsData;
}

export function loadGameData(dir: string = DATA_DIR): GameData {
  const read = (file: string): unknown => JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
  const data: GameData = {
    buildings: buildingsFileSchema.parse(read('buildings.json')),
    terrain: terrainFileSchema.parse(read('terrain.json')),
    units: unitsFileSchema.parse(read('units.json')),
    enemies: enemiesFileSchema.parse(read('enemies.json')),
    waves: wavesFileSchema.parse(read('waves.json')),
    scouting: scoutingFileSchema.parse(read('scouting.json')),
    battle: battleFileSchema.parse(read('battle.json')),
    logistics: logisticsFileSchema.parse(read('logistics.json')),
    expansion: expansionFileSchema.parse(read('expansion.json')),
    research: researchFileSchema.parse(read('research.json')),
    smithing: smithingFileSchema.parse(read('smithing.json')),
    heroes: heroesFileSchema.parse(read('heroes.json')),
    quests: questsFileSchema.parse(read('quests.json')),
    achievements: achievementsFileSchema.parse(read('achievements.json')),
    leaders: leadersFileSchema.parse(read('leaders.json')),
    walls: wallsFileSchema.parse(read('walls.json')),
    names: namesFileSchema.parse(read('names.json')),
    orders: ordersFileSchema.parse(read('orders.json')),
    notifications: notificationsFileSchema.parse(read('notifications.json')),
    armies: armiesFileSchema.parse(read('armies.json')),
    field: fieldFileSchema.parse(read('field.json')),
    horde: hordeFileSchema.parse(read('horde.json')),
    events: eventsFileSchema.parse(read('events.json')),
    camps: campsFileSchema.parse(read('camps.json')),
    raids: raidsFileSchema.parse(read('raids.json')),
    difficulty: difficultyFileSchema.parse(read('difficulty.json')),
    sites: sitesFileSchema.parse(read('sites.json')),
    lore: loreFileSchema.parse(read('lore.json')),
    bridge: bridgeFileSchema.parse(read('bridge.json')),
    clans: clansFileSchema.parse(read('clans.json')),
    onboarding: onboardingFileSchema.parse(read('onboarding.json')),
    forts: fortsFileSchema.parse(read('forts.json')),
    enemyLands: enemyLandsFileSchema.parse(read('enemy-lands.json')),
    seasons: seasonsFileSchema.parse(read('seasons.json')),
  };
  for (const front of data.waves.enabledFronts) {
    if (!data.enemies.fronts[front]) throw new Error(`Front "${front}" is enabled for waves but has no enemies`);
  }
  for (const front of ['north', 'east', 'south', 'west']) {
    const lands = data.enemyLands.fronts[front];
    if (!lands) throw new Error(`enemy-lands.json has no lands for front "${front}"`);
    for (const p of lands.palette) if (data.terrain.terrain[p.terrain].moveCost === null) throw new Error(`enemy-lands.json: "${p.terrain}" (front ${front}) is impassable`);
  }
  const { buildings } = data.buildings;
  if (buildings.elder_hall?.kind !== 'center') throw new Error('buildings.json needs a center building "elder_hall"');
  for (const [front, def] of Object.entries(data.enemies.fronts)) {
    const engine = def.engine ? def.units[def.engine] : undefined;
    if (def.engine && !engine?.siege && !engine?.escalade) throw new Error(`Front "${front}" builds "${def.engine}", which is not one of its siege units`);
  }
  for (const tower of Object.keys(data.walls.towers)) {
    if (data.buildings.buildings[tower]?.kind !== 'tower') throw new Error(`walls.json tower "${tower}" needs a tower in buildings.json`);
  }
  if (data.buildings.buildings.wall?.kind !== 'wall') throw new Error('buildings.json needs the walls ("wall", kind wall)');
  for (const front of Object.keys(data.enemies.fronts)) {
    const leaders = data.leaders.fronts[front];
    if (!leaders) throw new Error(`leaders.json has no leaders for front "${front}"`);
    for (const skill of leaders.skills) if (!data.leaders.skills[skill]) throw new Error(`Leader skill "${skill}" (front ${front}) is unknown`);
  }
  for (const [id, skill] of Object.entries(data.heroes.skills)) {
    if (!data.heroes.branches[skill.branch]) throw new Error(`Hero skill "${id}" is in unknown branch "${skill.branch}"`);
  }
  for (const [id, set] of Object.entries(data.heroes.sets)) {
    for (const item of set.items) if (data.heroes.items[item]?.set !== id) throw new Error(`Set "${id}" lists "${item}"`);
  }
  if (buildings.academy?.kind !== 'center') throw new Error('buildings.json needs a center building "academy"');
  for (const [id, tech] of Object.entries(data.research.techs)) {
    for (const required of tech.requires) {
      if (!data.research.techs[required]) throw new Error(`Tech "${id}" requires unknown tech "${required}"`);
    }
    if (tech.requiresScroll && data.lore.scrolls[tech.requiresScroll]?.unlocks !== id) {
      throw new Error(`Tech "${id}" needs scroll "${tech.requiresScroll}", which doesn't unlock it`);
    }
  }
  for (const [id, scroll] of Object.entries(data.lore.scrolls)) {
    if (scroll.unlocks && data.research.techs[scroll.unlocks]?.requiresScroll !== id) throw new Error(`Scroll "${id}" unlocks "${scroll.unlocks}"`);
  }
  if (data.units.units.settler?.building !== 'settlers_lodge') throw new Error('units.json needs a "settler" trained in the settlers_lodge');
  if (buildings.caravan_yard?.kind !== 'center') throw new Error('buildings.json needs a center building "caravan_yard"');
  if (buildings.outpost?.kind !== 'outpost' || !buildings.outpost.yields) {
    throw new Error('buildings.json needs an outpost building "outpost" with yields');
  }
  for (const field of data.buildings.village.fields) {
    if (buildings[field]?.kind !== 'field') throw new Error(`Village field "${field}" is not a field building`);
  }
  if (!buildings.academy.research) throw new Error('buildings.json: the academy needs its research per hour');
  if (buildings.heroes_hall?.kind !== 'center') throw new Error('buildings.json needs a center building "heroes_hall"');
  if (buildings.market?.kind !== 'center') throw new Error('buildings.json needs a center building "market"');
  for (const [id, def] of Object.entries(buildings)) {
    for (const needed of Object.keys(def.requires ?? {})) {
      if (!buildings[needed]) throw new Error(`Building "${id}" requires unknown building "${needed}"`);
    }
    if (def.multiple && def.kind !== 'center') throw new Error(`Only center buildings can be built more than once ("${id}")`);
  }
  for (const [id, unit] of Object.entries(data.units.units)) {
    if (!data.buildings.buildings[unit.building]) {
      throw new Error(`Unit "${id}" is trained in unknown building "${unit.building}"`);
    }
    if (unit.clan && !data.clans.clans[unit.clan]) throw new Error(`Unit "${id}" belongs to unknown clan "${unit.clan}"`);
  }
  for (const [id, building] of Object.entries(buildings)) {
    if (building.clan && !data.clans.clans[building.clan]) throw new Error(`Building "${id}" belongs to unknown clan "${building.clan}"`);
  }
  for (const [id, clan] of Object.entries(data.clans.clans)) {
    const unique = 'unit' in clan.unique ? data.units.units[clan.unique.unit] : buildings[clan.unique.building];
    if (unique?.clan !== id) throw new Error(`Clan "${id}" names a unique that isn't its own`);
  }
  return data;
}
