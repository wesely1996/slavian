# 1. The world and the run

[← Index](README.md) · Next: [Map, movement and terrain →](02-map-and-movement.md)

## The goal

Slavian is cooperative and has no player-versus-player. A group of 1 to 6
players founds villages around the **Holy City**, the last bastion of the old
faith, and holds off hordes that come from the edges of the map every day.

- **The group wins** by raising all five stages of the **Kalinov Bridge** in
  the Holy City and then surviving **Ritual Night**, three watches of hordes
  from every front, their leaders among them ([page 14](14-bridge-and-endgame.md#ritual-night)).
- **The deadline.** On the run's **42nd day** the **Black Moon** rises and
  Ritual Night begins, bridge finished or not. Holding the city without the
  Arch is the **lesser victory** ([page 14](14-bridge-and-endgame.md#the-black-moon)).
- **The group loses** when the Holy City's **Sanctity** falls to 0.

A world is one **run**: one map, one seed, one group, one difficulty. It ends
in a win or a loss, and the next run is a new world. A run lasts at most
six weeks at speed 1, the Black Moon's 42 days and its night.

A player is never knocked out. Villages can burn, but a player left with only
ruins gets a **refugee camp** near the Holy City ([page 9](09-hordes-and-threats.md#raid-or-raze)).

## The Holy City and Sanctity

The Holy City stands at the centre of the map, `(0, 0)`.

| | |
|---|---|
| Sanctity at the start | 100 |
| Its own guard | 20 Spearmen and 10 Archers, growing ×1.057 every wave |
| The guard's stance | Defensive |
| Damage from a horde that wins there | By what survives, by each soldier's tier ([below](#sanctity-damage)) |
| Rebuilding | Impossible: a fallen Holy City ends the run |
| Its works | Walls, temple towers, the sacred fire (Sanctity back) and a guard hall, paid from the vault once the bridge's first stage stands ([page 14](14-bridge-and-endgame.md#the-holy-citys-works)) |

- Every horde counts the Holy City as a possible target, as if it were the
  nearest settlement on its road ([page 9](09-hordes-and-threats.md#choosing-a-target)).
- The Holy City holds the group's shared **vault** ([page 4](04-economy-and-logistics.md#the-holy-city-vault))
  and the **Kalinov Bridge**.
- Armies of any player can stand there and fight its battles.

### Sanctity damage

A horde that beats the Holy City's defenders takes Sanctity for every soldier
still standing, by tier ([page 9](09-hordes-and-threats.md#enemy-units)):

| Survivor | Sanctity each |
|---|---|
| Tier 1 | 0.5 |
| Tier 2 | 1 |
| Tier 3 | 1.5 |
| Tier 4 | 2.5 |
| Siege engine (no tier) | 0.5 |
| The Avatar of Černobog | 100: the whole of it |
| The Leshen | 50 |

The total is rounded up. Example: 4 tier-1 and 2 tier-3 survivors take
4 × 0.5 + 2 × 1.5 = 5 Sanctity.

## The map

- **Grid.** Pointy-top hexes in axial coordinates, the Holy City at `(0, 0)`.
- **Made for the players picked.** The map is made for the number of
  players the world was made for (its *players* when it was made, up to 6),
  however many are in the lobby when the run starts. A world for 4 started
  by one gets a four's map and all four fronts, waiting for the others.
- **Starts.** The world has a seat for each of those players, on the ring 2
  hexes from the centre, spread evenly around it. Those there at the start
  take seats spread evenly among them (two of four sit across the Holy City
  from each other); the rest wait for latecomers.
- **Radius.** It grows with the number of players the world is made for:

| Players | Map radius |
|---|---|
| 1–2 | 10 |
| 3 | 12 (rounded from 11.5) |
| 4 | 13 |
| 5 | 15 (rounded from 14.5) |
| 6 | 16 |

- **Edge belt.** The outer rings are the unsettleable *edge belt*: ocean,
  dark forest, ice, steppe and the hallowed lands. Hordes come out of it.
- **The enemy lands.** Past the belt, behind each active front, its own
  lands run 10 rings further, four bands deep
  ([page 18](18-enemy-lands.md)).
- **Inside the belt.** Plains, forest, hills, wooded hills, swamp, lakes,
  mountains and rivers ([page 2](02-map-and-movement.md)). Woods cover about
  a fifth of the inner map and hills about an eighth.
- **Ancient sites.** At least 5 per world, 3 for each seat, mostly in the
  borderlands ([page 12](12-scouting-and-expansion.md#ancient-sites)).

## Fronts

The four sides of the map are the **fronts** hordes come from. How many are
active depends on the number of players the world is made for:

| Made for | Active fronts |
|---|---|
| Solo | North and South |
| 2 players | North, South and East |
| 3–6 players | All four: North, East, South, West |

| Front | Faction | Character |
|---|---|---|
| North | Monsters of the North | Beasts from Slavic folklore. Erratic targets, fight on past reason, never build siege engines, keep off roads |
| East | Nomad Horde | Fast horse archers. Raid rather than raze, carry off half again as much, go far out of their way for outposts |
| South | Order of the One Throne | Disciplined zealots with crossbows. Slow, hard to break, build siege rams |
| West | Order of the One Throne (western host) | Knights and crossbows. Build siege towers |

The Order is a fictional faction, not a real church. The factions and their
units are listed on [page 9](09-hordes-and-threats.md#fronts-and-factions).

## Difficulty: the five titles

The difficulty is chosen when a world is created. Each title is a
hereditary rank, easiest first:

Every title faces hordes of the **same size**: wave scale ×1.1, floor 0.8,
max factor 2, power weight 0.5 ([wave size](09-hordes-and-threats.md#wave-size)),
never weaker than [the horde floor](09-hordes-and-threats.md#the-horde-floor).
A higher title makes the enemy **stronger** instead:

| Title | Horde troops | Dark blessings | Time between hordes | Enemy lands' troops | Camps | Fear weight | Raze threshold | Raid-only waves |
|---|---|---|---|---|---|---|---|---|
| Baron | — | 0 | ×1 | ×1 | ×1 | ×1 | +0 | 5 |
| Viscount | +10% attack and defense | 0 | ×0.9 | ×1.25 | ×1.5 | ×1.25 | −0.5 | 3 |
| Count | +20% | 1 | ×0.85 | ×1.5 | ×2 | ×1.5 | −1 | 0 |
| Marquess | +30% | 1 | ×0.8 | ×1.75 | ×2.5 | ×1.75 | −1.5 | 0 |
| Duke | +40% | 2 | ×0.7 | ×2 | ×3 | ×2 | −2 | 0 |

- **Horde troops** fight with that much more attack and defense, on top of
  hatred and their leader.
- **Dark blessings** are drawn for each horde when it is planned, never the
  same twice on one horde, and shown on its card
  ([page 9](09-hordes-and-threats.md#dark-blessings)).
- **Time between hordes** multiplies the gap between volleys: hordes come
  sooner, each as big as it would be.
- **Enemy lands' troops** multiplies the garrisons of the enemy's
  settlements, and so their sallies and patrols
  ([page 18](18-enemy-lands.md#enemy-forces)).
- **Camps** multiplies how many bandit camps rise after each wave.
- **Fear weight** multiplies how much hordes avoid places where they were
  beaten.
- **Raze threshold** is added to the raze decision. Lower means hordes burn
  villages sooner.
- **Raid-only waves** is the grace: during these first waves, hordes only
  plunder and never raze.

Winning a run earns that title's achievement, from *Baron of the Bridge* to
*Duke of the Bridge* ([page 14](14-bridge-and-endgame.md#achievements)).

## World speed

- **What it does.** Speed divides every game-hour duration (building,
  training, marches, research, quests, fires, events). It multiplies
  production and upkeep.
- **Normal speed** is 1. Worlds can be faster, up to 100 for testing; the
  scenario tests run at 50.
- **Battle rounds** keep their 10 real minutes at any speed.

## Pacing

| | |
|---|---|
| First horde | sets out after 5 days (120 game hours) of grace |
| Afterwards | one horde a day (every 24 game hours), its front drawn by the season ([below](#seasons)); they come faster every day, then two (from day 14), three (day 22) and four (day 28) at once, each bridge stage turning that back 4 days ([page 9](09-hordes-and-threats.md#rising-pressure)) |
| Known ahead | the next 4 hordes are always on the schedule |
| Warning push | a horde due at your village within 6 game hours, plus 1 hour per Watchtower level |

The whole schedule is public. What a horde is made of stays hidden until it
is scouted ([page 12](12-scouting-and-expansion.md#scouting-a-horde)).

## Seasons

Every game day (24 game hours) is a season, in turn: spring, summer,
autumn, winter, then spring again. The run begins in spring.

- **At normal speed (x1)** the seasons keep the host's clock: they turn at
  midnight, the host's time when the world was made. A run started after
  midnight has a short first day, too short to be a season of its own, so
  it and the whole next day are spring: the long spring (between one and
  two days). When it ends, everyone hears that the long spring is over and
  the seasons have begun to turn, with summer. A run started at midnight
  has a full first day of spring and turns as usual. The first horde, 5
  days after the start, usually comes in the second spring.
- **In a faster world** the game days are shorter (24 hours divided by the
  speed), and so are its seasons: each lasts one game day, counted from the
  run's start, spring no longer than the rest. Worlds started on an older
  version of the game keep this calendar too.

The season and how long it lasts yet (HH:mm, hours and minutes) show under
your Embers; at x1 the countdown runs out at the host's midnight. A long
spring shows no countdown until its last 24 hours. Tap it for the season's
effects and when the next one comes. The map wears the season: golden grass in
summer, rust leaves in autumn, snow in winter, and frozen lakes. So do the
village and fort views: their ground, trees, fields and roofs take the
season's colours, with leaves falling in autumn and snow in winter. Every
turn of the season is pushed to every player.

| Season | Grain | Battles | The day's horde comes from |
|---|---|---|---|
| Spring | as it is | as they are | every front alike |
| Summer | ×2 | as they are | the East ×2, the South and West ×0.5 |
| Autumn | as it is | every unit +20% defense | the South and West ×1.5, never the East |
| Winter | none | as they are | the North ×2 |

- **Grain.** The season's factor multiplies every settlement's grain
  production (fields, outposts, Fisherman's Huts, Ranches,
  Granary-Temples) on top of all other bonuses: twice in summer, nothing at
  all in winter. Troops eat as ever, so the granary must carry them through
  the winter day ([page 4](04-economy-and-logistics.md#production)).
- **Battles.** In autumn every unit in every battle, players' and hordes'
  alike, defends 20% better ([page 6](06-battles.md#attack-and-defense-bonuses)).
- **Hordes.** Each horde's front is drawn at random among the active fronts,
  weighted by the season it sets out in (a front not named counts ×1). With
  only fronts weighted 0 active, they take turns. Ritual Night's hordes come
  from every front whatever the season.
- **Frozen lakes.** In winter the lakes freeze: armies told to, and
  hordes, may walk over them at a risk, and boats can't cross them
  ([page 2](02-map-and-movement.md#frozen-lakes)).
- **Numbers** are in `data/seasons.json`.

## Quiet hours

- **The window.** The group sets one daily window, in local time (in the
  app, "peaceful hours"): the hour it starts and the hour it ends, over
  midnight if need be, **at most 12 hours** long (22–06 is offered first),
  or none. The host turns it on when creating the world (off by default)
  and can change it any time in the world's settings.
- **Hordes wait.** A horde whose march would arrive inside it stops outside
  and arrives when the window ends. No horde arrives and no battle starts
  during quiet hours.
- **Pushes wait.** Push notifications are held until the window ends.

## Solo and co-op

- **Co-op worlds** run on the server. Players join with an invite code; there
  are no public lobbies. A run already under way can still be joined, up to
  the number of players the world was made for: the newcomer founds a
  village on a free seat (the one furthest from the villages there; if
  none is free, on free ground near the starting ring) and is blessed with
  [Mokosh's mercy](13-events-and-raids.md#mokoshs-mercy) to catch up.
- **Solo worlds** run on the server too, by the same rules: a world for one
  player, with the clan and hero picked when it is made, started at once.
  Nobody can join it. It needs a connection, like a group's.
- **Save slots.** A player keeps at most **3 solo** and **3 group** worlds
  under way (in the lobby or running). Ending one (leaving a solo world ends
  it) frees its slot.
- **What only co-op has.** The Market's bounty board, chat and gifting
  between players.
- **Solo instead.** The "gift a teammate" quest becomes "fill the Holy City's
  vault".

## The caretaker

A player who hasn't opened the world for **48 real hours** gets a
**caretaker** that runs their villages until they come back. It never
attacks or sends armies out; it keeps things growing and defended:

- **Every 2 game hours**, in every village of theirs, oldest first:
  1. **Defenders:** trains Spearmen up to the
     [recommended garrison](03-villages-and-buildings.md#the-garrison),
     spending at most half the stores (once there is a Barracks).
  2. **Storage:** raises the Storehouse when a store is 80% full.
  3. **Walls:** raises them up to the Elder's Hall's level.
  4. **Expansion:** claims a new outpost on the nearest free hex that yields
     something, when the Hall allows one more.
  5. **Growth:** raises the fields (the lowest first), the Elder's Hall once
     no field is below it, and the outposts up to the Hall's level.

  It queues only what the stores pay for and the build queue holds.
- **Ruins:** rebuilt when that is
  [free](03-villages-and-buildings.md#ruins-and-rebuilding).
- **Told.** A push tells the player it has stepped in, and teammates hear
  it in the digest. Opening the world again ends it: a notice explains why it
  stepped in and what it did (builds queued, outposts claimed, soldiers
  trained, villages rebuilt).
- **Numbers** are in `data/orders.json` (`caretaker`).

### Handing over to a teammate

In a co-op world, a player going away can hand their settlements to one
teammate for **1 to 7 days**, from the Hand-overs section.

- **What the teammate commands.** What the player could: their villages
  (building, cancelling builds and training, outposts, the shrine's god),
  armies, forts and caravans. Armies sent from the player's villages stay
  the player's, and take the player's hero and generals. Renaming or
  abandoning a town, the rally point and recruiting generals stay the
  player's own.
- **Logged.** Each thing the teammate does is logged for the player to see.
- **Ending it.** The teammate can hand everything back early, and the
  hand-over ends by itself when its days are up. A teammate looking after
  someone's settlements can't hand over their own in the meantime.

## Getting started

Each player has a chain of six getting-started quests for the first days:

| Step | Do it once | Reward (wood/stone/grain/iron) |
|---|---|---|
| Raise a building | Queue any building or field upgrade | 300 / 300 / 200 / 100 |
| Train defenders | Build a Barracks and train any unit | 200 / 100 / 300 / 200 |
| Claim an outpost | Claim a resource hex near the village | 400 / 400 / 200 / 200 |
| Send scouts | Build a Scout Lodge and scout a horde, camp or site | 200 / 200 / 200 / 100 |
| Clear your first camp | Storm a bandit camp or lair | 600 / 600 / 600 / 400 |
| Gift a teammate | Send a caravan to a teammate or the vault (solo: to the vault) | 400 / 400 / 400 / 400 |
| Finale: every step claimed | | 800 / 800 / 800 / 500 |

- **Order.** Steps can be done in any order. Each reward waits on the quest
  card until claimed, and goes to the player's first village.
- **A camp to clear.** Every village starts with a small bandit camp of 3
  units, 2–3 hexes away, seen and taken by its own player only
  ([starter camps](09-hordes-and-threats.md#camps-and-lairs)).
- **Skipping.** A player can skip the whole chain at once, from the welcome
  note or with Skip on the quest card. Every unclaimed reward then comes at
  55% of its value, and a Storehouse is raised to level 3 on a free slot of
  the first village to hold it.

### The later quests

Two more chains follow, each opening once the one before is over (its
finale claimed, or skipped):

**Hold the line**, on defence:

| Step | Do it once | Reward (wood/stone/grain/iron) |
|---|---|---|
| Raise the walls | Finish a level of the walls | 500 / 700 / 300 / 200 |
| Scout a horde | Send scouts to a horde | 300 / 300 / 400 / 200 |
| Research a fortification | Finish a tech of the Fortification branch | 500 / 700 / 400 / 300 |
| Finale: "The line holds" | | 1500 / 1500 / 1500 / 1000 |

**Grow the realm**, on growth:

| Step | Do it once | Reward (wood/stone/grain/iron) |
|---|---|---|
| Found a second village | Settle a second village | 1000 / 1000 / 1000 / 600 |
| Research Timber Framing | Finish a tech that opens higher building levels ([page 3](03-villages-and-buildings.md#levels-past-6)) | 800 / 1000 / 600 / 600 |
| Raid beyond the edge | Win a raid battle in enemy lands | 800 / 600 / 1000 / 800 |
| Build the bridge | Donate to the bridge | 700 / 900 / 700 / 500 |
| Forge at the Blacksmith | Finish a unit improvement | 600 / 600 / 600 / 900 |
| Beat a horde at home | Win a battle against a horde at your village | 600 / 600 / 600 / 400 |
| Hold a road | Beat a horde in the field with an army holding its road | 600 / 500 / 700 / 500 |
| Finale: "A realm, not a village" | | 3000 / 3000 / 3000 / 2000 |

- **Done early.** A step of a later chain done before its chain opens still
  counts, but its reward can be claimed only once the chain opens.
- **The hordes last.** The two steps that need a horde (beat one at home,
  hold a road) are the last of the tutorial: the first horde comes only
  days into the run, so nothing earlier waits on it.
- **Skipping** skips the open chain only, with Skip on the quest card: its
  unclaimed rewards come at the same 55%, without a Storehouse.
- **Runs already under way** when these came in have both chains done and
  claimed. A player who had claimed everything left in "Hold the line" when
  its horde steps moved gets its finale, and "Grow the realm" opens.

## Notifications

- **Push at once.** A horde due within the warning time, a horde on the
  march that turns its road on your village (after striking another; it
  stands for the warning too, when the horde is that close already), a
  battle at your village, a raided outpost, an Elder's Hall level, or any
  building reaching level 5.
- **Daily digest.** Everything else waits for it, at the player's chosen hour.
- **Expiry.** A push not delivered within 24 real hours is dropped.
- **Topics.** Players can turn pushes off by topic: hordes, battles,
  outposts, buildings, world news, digest.
