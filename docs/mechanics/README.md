# Slavian game mechanics

How the game works, rule by rule: what every building, unit, horde and event
does, with the numbers the game uses. Each page covers one part of the game
and links to the others where they meet.

The numbers come from the game data in [`data/`](../../data) (each file's
`_comment` states its rules) and from the server's simulation in
[`server/src/sim/`](../../server/src/sim), which runs every world, solo
ones too. When a number here and the data disagree, the data wins:
balance changes land there first.

## Pages

| # | Page | What it covers |
|---|---|---|
| 1 | [The world and the run](01-world-and-run.md) | The goal, the Holy City and its Sanctity, map size, fronts, difficulty titles, world speed, seasons, quiet hours, solo and co-op, the caretaker for players away, the getting-started quests |
| 2 | [Map, movement and terrain](02-map-and-movement.md) | Terrain, move costs, roads and mountain passes, rivers and bridges, getting across without one (temporary bridges, swimming), the river boat lanes, terraforming, fire |
| 3 | [Villages and buildings](03-villages-and-buildings.md) | Plots and slots, the Elder's Hall, build costs and times, every building, cancelling, demolishing, ruins |
| 4 | [Economy and logistics](04-economy-and-logistics.md) | Resources, production, storage, grain upkeep, outposts, the Market and bounty board, caravans, merchants, the vault, standing orders |
| 5 | [Units and training](05-units-and-training.md) | Unit families and tiers, the full unit list, training queues and speed, army slots, mercenaries, special units (healers, wagons, siege engines, scouts, settlers) |
| 6 | [Battles](06-battles.md) | Rounds, the damage formula, terrain, stances, counters, matchups, breaking, champions, burn and poison, loot |
| 7 | [Walls and sieges](07-walls-and-sieges.md) | Wall tiers, towers, manning, escalade, siege engines, volley rounds, breaching, charging out, the hospital, walls and gatehouses along hex edges, sieges at them, two wall lines |
| 8 | [Armies in the field](08-armies-and-field.md) | Armies on the map, orders, army groups (a set make-up recruited by itself), grain and quarters, attrition, reinforcements (pincer, hammer, harassment), field setups, forts and their grain, wagon forts |
| 9 | [Hordes and threats](09-hordes-and-threats.md) | Fronts and factions, the wave schedule and its rising pressure, wave size and the unit cap, enemy tiers, the horde AI, fear, raiding and razing, enemy leaders, hatred and aggro, retaliation hordes |
| 10 | [Heroes, generals and clans](10-heroes-generals-clans.md) | The hero roster, skills, becoming a legend, gear, blessed gear and the God Forge, wounds, quests and army quests, generals, the ten clans |
| 11 | [Research, faith and the Blacksmith](11-research-faith-smithing.md) | Shared research and its capstones, lore scrolls, Svarog's Embers, the Shrine and its gods, the Blacksmith's forging |
| 12 | [Scouting, exploration and expansion](12-scouting-and-expansion.md) | Scouts and reports, assassins, ruin searches, ancient sites, outposts, founding villages |
| 13 | [Events and raids beyond the edge](13-events-and-raids.md) | Daily map events (captives, ruins, shipyards, the cultist ritual, the trading places: the mountain city, the forest fortress and the great mountain mine, each once a run), the Leshen, the gods' blessings and the run's patron god, raids into enemy lands, strikes on gathering hordes, expeditions from the field, Mokosh's mercy for players catching up |
| 14 | [The Kalinov Bridge and the endgame](14-bridge-and-endgame.md) | The five bridge stages, their quests, construction raids, the Holy City's works, Ritual Night, the Black Moon and its omens, winning and losing, the run's badge, oaths and epilogue, achievements |
| 15 | [Player against player](15-player-vs-player.md) | PvP worlds: protection, attacking and razing other players' villages, the fight, rivals |
| 16 | [Battle lines and maneuvers](16-battle-lines.md) | The line's width, the opening volley, flank, pincer, encirclement, breakthrough, Shield Bearer, bridges, roads and forts |
| 17 | [Forts](17-forts.md) | The tiers (Camp, Fort, Fortress, Castle), the Keep, the inner buildings (Militia Garrison, Shooting Range, Granary, Blacksmith, Caravan Yard), wall rings and towers, its defenders, ring-by-ring sieges, the gatehouse ring, the zone of influence, grain upkeep and bandit takeover, sharing a hex, the rally point, tearing down |
| 18 | [The enemy lands](18-enemy-lands.md) | The lands beyond the edge: four bands per active front, their terrain, rifts between fronts, fog and sight, marching in, their rivers, the enemy's settlements, how they grow and what they build, their war bands and scouts, their heroes and generals, storming their walls and sacking them |
| 19 | [Front maps (experiment)](19-front-maps.md) | The world option: a map of the front made for each expedition, its lanes, rows and bands, places and their defenders, paths, fords and patrols, fog, planning a route, being spotted, what sacking each place does, retaliation, what a front remembers |
| 20 | [Camps and lairs](20-camps-and-lairs.md) | Bandit camps and monster lairs: where they rise after a horde, how they grow and waylay caravans, clearing them and what they hold (loot, gear, Svarog's Embers), hiring bandits as mercenaries |
| 21 | [The Garrison](21-garrison.md) | The village's own defenders: militia by level, modules with their own levels (wards of trained defenders, Drill Yard, Armory, Muster Hall), mustering back, grain, fighting beside the garrison |

## Reading the numbers

- **Game hours vs real time.** Most durations are *game hours*: the world's
  speed divides them. In a world at speed 2 a "6 game hour" fire burns 3 real
  hours. Production and upkeep are multiplied by world speed in the same way.
  The one exception is a **battle round, always 10 real minutes**, so
  reinforcements have time to arrive.
- **Bonuses add up.** Research, lore scrolls, clan, hero, gear, generals, the
  Shrine, bridge blessings, buildings and the Blacksmith all write into the
  same set of bonus keys (`attack.infantry`, `production.grain`,
  `buildTime`…). Values of the same key are added together before they are
  used, so +10% and +5% make +15%, not +15.5%.
- **"Level n costs base × growth^(n−1)."** Almost everything that has levels
  grows this way: building costs and times, production, storage, outpost
  yields, research per hour.
- **Hexes.** The map is a hex grid with the Holy City at its centre `(0, 0)`.
  "Within 4 hexes" means a hex distance of 4 or less.
