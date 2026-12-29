# 9. Hordes and threats

[← Armies in the field](08-armies-and-field.md) · [Index](README.md) · Next: [Heroes, generals and clans →](10-heroes-generals-clans.md)

## Fronts and factions

Each front has its own faction and personality:

| | North | East | South | West |
|---|---|---|---|---|
| Faction | Monsters of the North | Nomad Horde | Order of the One Throne | Order (western host) |
| Spawns in | Dark forest, ice | Steppe | Hallowed lands | Hallowed lands |
| Greed (loot, and outposts' worth) | ×0.6 | ×1.5 | ×0.8 | ×0.8 |
| Nerve | ×1.15 | ×0.85 | ×1.25 | ×1.25 |
| Raze bias | +0.5 | −2.5 | +1 | +1 |
| Erratic targeting | 0.6 | 0.15 | 0.05 | 0.05 |
| Siege engine | none | Scaling ladders | Siege ram | Siege tower |
| Favoured stances | Offensive | Offensive, Balanced | Defensive | Defensive, Balanced |
| Fights to the last man | Always | Over 100% hatred | Over 100% hatred | Over 100% hatred |

- **The North** keeps off roads and never builds engines.
- **The East** raids rather than razes.
- **The Order** razes readily and doesn't break easily.

### Enemy units

Each front has an infantry, an archer and a cavalry unit in each of **four
tiers**. A tier joins the hordes from level **0, 8, 15 and 25** (a horde's
level is the game days since the first was due, [below](#wave-size)). Once a newer tier joins, every older tier is half as common for each tier
added after it, so later hordes are mostly the newest troops.

| Tier | North | East | South / West |
|---|---|---|---|
| 1 | Leshy's Thrall, Rusalka, Grey Wolf | Steppe Levy, Horse Archer, Steppe Raider | Zealot, Crossbowman, Mounted Sergeant |
| 2 | Cave Bear, **Upyr** (poisons), Volkolak | **Steppe Shaman** (poisons), Kipchak Bowman, Lancer | Inquisitor, Arbalester, Knight-Brother |
| 3 | Likho, Storm Vila, Black Boar | Kurgan Guard, **Fire Archer** (burns), Khan's Guard | Templar, Pavise Crossbowman, Grand Knight |
| 4 | Div, **Firebird** (burns), **Zmey Whelp** (burns; groups of 3+) | Bagatur, Khan's Marksman, Steppe Cataphract | Champion of the Throne, **Fire Priest** (burns), Lord Marshal |

- **Siege engines on the march.** The Order's hordes may also bring Siege Rams
  (from level 10), Siege Towers (13) and Catapults (15), in groups of 2–3 or
  more.
- **The Avatar of Černobog** only appears through the cultist ritual
  ([page 13](13-events-and-raids.md#the-cultist-ritual)). It razes every
  village before it turns on the Holy City.
- **The Leshen** only rises from a forest a player burnt
  ([page 13](13-events-and-raids.md#the-leshen-the-wrath-of-nature)), with
  beasts of the North, and goes about it the same way.
- **Tiers and the Holy City.** A horde that wins at the Holy City takes more
  Sanctity for higher-tier survivors ([page 1](01-world-and-run.md#sanctity-damage)).
- **The almanac** lists every enemy with its numbers.

## The wave schedule

| | |
|---|---|
| Grace | 5 days (120 game hours) before the first horde sets out |
| Rhythm | One horde every 24 game hours after that, coming faster every day ([rising pressure](#rising-pressure)) |
| Fronts | Each horde's front is drawn by the season it sets out in ([page 1](01-world-and-run.md#seasons)) |
| Known ahead | The next 4 hordes, with their front, target, size class and arrival time |
| Quiet hours | A horde that would arrive inside them waits until they end |

### Rising pressure

The **pressure clock** counts game days from when the first horde was due
(the run's day 6). As it runs, the hordes come faster, then several at once.
Without a bridge stage standing:

| Run's days | Hordes setting out together | Gap between them |
|---|---|---|
| 1–5 | none (grace) | |
| 6–13 | 1 | 24 h, shrinking evenly to 12 h by day 14 |
| 14–21 | 2 | 24 h, shrinking evenly to 16 h by day 22 |
| 22–27 | 3 | 24 h, shrinking evenly to 18 h by day 28 |
| 28 on | 4 (the most a regular horde comes in) | 24 h |

- **No jumps.** Each gap shrinks until the next phase sets out as many hordes
  a day as the last one did: 2 every 24 h is as many as 1 every 12 h.
- **Together** means the same hour. Each horde of a volley comes from a front
  not already in it while there is one (with two active fronts, a volley of
  three or four repeats them).
- **The bridge buys time.** Every stage of the Kalinov Bridge standing turns
  the clock back **4 days** ([page 14](14-bridge-and-endgame.md)): with one
  standing, two at a time come from day 18 instead of 14; with all five, the
  clock is 20 days behind. A turned-back clock is felt from the
  next horde announced; those already announced keep their hour.
- **Size isn't doubled.** Each horde of a volley is as big as one horde
  would be that day ([wave size](#wave-size)): the pressure is in their
  number.

**Threat levels** describe a horde's size before it is scouted: Low (up to
12 units), Moderate (up to 25), High (up to 50), Severe (more).

## Wave size

```
level  = game days since the first horde was due, rounded
base   = 8 × 1.068^level × (1 + 0.5 × (players − 1))

factor = title's wave scale
         × (1 + power weight × (extra villages + extra army))
         × (1 + 0.1 × bridge stages finished)
         kept between the title's floor and max factor

size   = base × factor
```

These numbers are the same for every difficulty title (wave scale ×1.1,
floor 0.8, max factor 2, power weight 0.5); a higher title makes the hordes
stronger in other ways ([page 1](01-world-and-run.md#difficulty-the-five-titles)).

- **Extra villages:** villages per player above one.
- **Extra army:** how much the group's **collective power** is above what's
  expected. Collective power adds up every fighting unit the group has (at
  home, in training, out in the field), each counting attack + defense +
  0.1 × health. An Axe Levy counts 25 + 15 + 13 = 53. Expected is 1,250 per
  player, growing 6% a level. It is measured each time a horde is planned.
- **The point.** A group that grows faster than expected faces bigger hordes,
  so it's worth staying ahead.
- **Hatred** doesn't add troops: it makes them stronger ([below](#hatred)).
- **Composition.** The size is split among the front's unlocked units by
  weight.
- **Camps join.** Every camp of the front sends half its troops along when a
  horde sets out ([below](#camps-and-lairs)).

### The horde floor

So that one player can't stand against a horde alone, no horde is planned
weaker than the group can take on together:

```
average = the group's collective power ÷ players
floor   = average × max(1, 0.5 × players)
```

- **Lifted.** A horde whose own power is below the floor (or below the
  strongest horde lifted before) has every unit multiplied until it
  matches. Its power counts its units' attack + defense + 0.1 × health,
  like the group's.
- **Never weaker after.** Once a horde has been lifted, every later horde
  is at least as strong as it, whatever the group does.
- **Bands** a hating horde sends out ([below](#hatred)) come at least as
  strong as **one player's** average.
- **Examples.** Four players with 8,000 power together: every horde comes at
  4,000 or more, two players' worth. Alone with 1,500: 1,500.
- **When.** It is measured when the horde is planned, four hordes ahead
  (or when a band breaks away).

### Dark blessings

At the Count's title and above, each horde carries dark blessings (one, or
two for a Duke), drawn when it is planned and shown on its card. They come
from its own front's powers, never the Slavic gods:

| Effect | The North (demons and devils) | The East (the steppe) | South and West (the One Throne) |
|---|---|---|---|
| Its troops strike 15% harder | Viy's gaze | Tengri's wrath | The Throne's wrath |
| Its troops hold 15% better | Koschei's undying | Umay's shelter | The relics' ward |
| It breaks only after 15% more losses | Černobog's dread | Erlik's oath | The martyrs' zeal |
| It carries off 30% more loot | Likho's hunger | The Grey Wolf's hunger | The holy tithe |

A band a blessed horde sends out keeps its blessings; a retaliation horde
draws its own front's, whatever the horde it sets out with.

## Choosing a target

A horde goes for the **nearest settlement** by road, with costs that steer it:

- **Fear:** places where hordes were beaten ([below](#fear)).
- **The Holy City** is always a target, but the last a horde picks: its road
  counts at the land's full cost (roads to it save nothing) and 4 more on
  top, as if it were 4 hexes of open ground further off. A village as far
  away comes first, roads or not, and so does one a little harder to
  reach: two hexes from a village and two from the Holy City, a horde
  always takes the village. A tie goes to the village too.
- **Erratic fronts** jitter their costs: monsters choose wildly.
- **Notoriety** (PvP worlds): a notorious player's villages count 1 hex
  nearer for every point ([page 15](15-player-vs-player.md#notoriety)).
- **Forts an army holds** have a zone of control
  ([page 8](08-armies-and-field.md#forts)). A horde never steps onto a hex
  next to one, so it keeps two hexes away. If going round costs more than
  50% more than the straight road, it marches on the fort first, fights its
  holders, and goes on to its target after.
- **Frozen lakes** in winter: a horde may cross them in parties of 10, one
  after another, weighing the risk of drowning against the way round
  ([page 2](02-map-and-movement.md#frozen-lakes)).
- **Walls along edges** ([page 7](07-walls-and-sieges.md#walls-along-the-edges))
  cost the hours it takes to tear them down: a horde goes round when that is
  quicker, and through (leaving no wall) when it isn't.
- **Rivers and lakes** never shut a horde out: it throws a temporary bridge
  over a river (4 game hours) and swims a lake (6 game hours a hex) when
  that beats going round, and fights weaker for an hour after
  ([page 2](02-map-and-movement.md#getting-across)).

Once it reaches its first target, the horde's **rampage clock** starts:
**18 game hours**. Until the clock runs out it moves on to the next village it
hasn't hit. Then it settles into a bandit camp. A horde also ends when wiped
out, or when it reaches the Holy City.

**On the road,** a marching horde burns an outpost it marches onto down one
level ([below](#outposts-and-supplies)). It doesn't burn forts: those it
fights ([page 17](17-forts.md#sieges)).

## Outposts and supplies

A horde burns an outpost only by marching onto its hex, and it does so for
the supplies:

- **Supplies.** Burning an outpost of level *L* swells the horde: each unit of
  its first strength × 2% × *L* joins it, rounded down (a level-5 outpost: as
  much as a raided village, 10%). Only a horde on the march takes them.
- **Worth a detour?** When a horde plans its road (setting out, or moving on
  to its next village), it weighs every standing outpost within 3 hexes of
  that road. An outpost is worth its level × 1.5 × the faction's greed, in
  road cost (about one plains hex each). The horde takes the outpost worth
  most above what the detour adds, if any is; then weighs again from there, at
  most 2 detours on one march. Otherwise it goes straight for its target.
- **Who detours.** The greedy nomads (×1.5) go well out of their way, even
  for small outposts; the monsters (×0.6) rarely leave their road.
- **On the road anyway.** An outpost that lies on the road it takes is burned
  too.
- **Not the errand bands,** the Avatar or the Leshen: they keep to their
  errand's road (and burn what lies on it).
- **The forecast** of a coming horde's road already counts the detours for
  today's outposts.

## Fear

- **Building it up.** A horde beaten at a hex leaves fear there: 10, plus 0.2
  for every soldier it lost.
- **Fading.** Fear shrinks to 81.5% of itself every time a wave spawns, and is
  forgotten below 0.5.
- **Its effect.** Hordes add fear × 1 to a target's cost, and fear × 0.5 to
  every feared hex they would cross. The difficulty's fear weight multiplies
  both.

**Holding a place well therefore turns hordes elsewhere,** onto a teammate or
the Holy City.

## Raid or raze

A horde that beats a village either **raids** it (plunders) or **razes** it
(burns it to a ruin):

- **Grace.** During the title's first raid-only waves (Baron 5, Viscount 3,
  higher titles 0), hordes only raid.
- **Razing needs time:** at least 3 game hours of rampage left.
- **Razing needs strength:** at least 1.5× the help that could still come.
- **Razing needs the will.** Its front's raze bias + log₂(its strength) −
  (1 if it is under half its first numbers) must reach the threshold of 1,
  shifted by the title's raze threshold.
- **Otherwise it raids:** it carries off up to 30% of the stores, less the
  more of it fell ([page 6](06-battles.md#what-victory-brings)). A raid also
  recruits 10% of its starting strength.
- **The Avatar of Černobog** and **the Leshen** always raze ([page 13](13-events-and-raids.md#the-cultist-ritual)).

Armies whose home is razed turn for another village
([page 8](08-armies-and-field.md#armies-and-garrisons)).

**Ruins** rebuild at 40% of what stood, over 6 game hours (for free, over 8,
for a player with no village standing). A player with
nothing but ruins gets a **refugee camp**, which hordes raid but never raze
([page 3](03-villages-and-buildings.md#ruins-and-rebuilding)).

## Enemy leaders

Every front has one named **leader** at a time, who leads its hordes.

- **Ranks.** It rises through ranks with its level, up to level 15. For
  example, Beg Konchak becomes Khan Konchak at level 5 and Great Khan at 10.
- **Gaining XP:** 4 per battle, 14 per win, 18 per raze, 0.25 per kill, 6 for
  escaping. Level L needs 20 × 1.4^(L−1) more.
- **Skills.** One per level after the first, in its front's order:

| Skill | Per rank | Max |
|---|---|---|
| Savagery | +4% attack for the horde | 5 |
| Thick Hide | +4% defense | 5 |
| Dread | +6% nerve (holds longer before breaking) | 4 |
| Greed | +12% carried off from a raid | 4 |

- **Beaten,** it is wounded for 30 game hours and comes back with a
  **grudge** against the village that beat it: +15% attack there.
- **Killed** (its horde wiped out, or by assassins), it is replaced by a
  rival who starts at level 1 + a third of the fallen leader's level.
- **Ritual Night.** At its midnight watch every front's leader leads its
  great host in person, wounded or not ([page 14](14-bridge-and-endgame.md#the-three-watches)).

## Hatred

Hatred belongs to a **front**, not to one horde. It grows, with no limit, for:

| Cause | Hatred |
|---|---|
| A hero's ambush quest delaying the front's next horde | +0.1 |
| A harassing strike on one of its hordes | +0.05 |
| A raid battle won on its side | +0.05 (+0.15 for sacking its stronghold) |
| A strike on its gathering horde | +0.6 |
| A map event left undone on its land | +0.2 |
| One of its camps or lairs burnt by fire | +0.2 |
| The Leshen felled (the North) | +1 |
| Each blessing of the gods (the North, for good: every horde takes it) | +0.05 |

- **Spending it.** The front's next horde to set out **takes all of it**, as a
  share added to its attack and defense, and the front's hatred starts again
  from 0.
- **To the last man.** A horde that takes more than **100%** of it fights to
  the last man: it never breaks ([page 6](06-battles.md#to-the-last-man)).
- **More camps.** When that horde is over, hatred × 1 more camps of its front
  rise near its road, on top of the usual ones and beyond the cap. At 1.5,
  that is one camp, and a second one half the time.
- **Bands.** Each time a front's hatred passes another whole 100%, its next
  horde sends out a **band** of 10% of its troops (at least one), lifted to
  at least one player's average power ([the horde floor](#the-horde-floor)).
  The band is a small horde of its own that marches on the nearest player
  village other than the one the main horde is after. A band leaves no camps
  behind.

## Retaliation hordes

Each battle a raid wins in a front's lands may call down a **retaliation
horde** of that front ([page 13](13-events-and-raids.md#raids-beyond-the-edge)).
Front-map expeditions count as raids; strikes on a gathering horde don't.

- **The roll.** The 1st battle won hits with **25%**, the 2nd **50%**, the
  3rd **75%**, the 4th and later always (25% = 1 / (3 fields + the
  stronghold)). Winning the stronghold of a 3-field raid, or a front map's
  seat, always hits. The first hit calls it down; each later hit makes it
  **10%** stronger. A raid that wins every battle draws one:

  | Depth (battles) | Chance | Expected hits |
  |---|---|---|
  | 1 field (2) | 62.5% | 0.75 |
  | 2 fields (3) | 90.6% | 1.5 |
  | 3 fields (4) | 100% | 2.5 |

- **When.** Once the raid turns for home: with the first horde due to set
  out at least **3 game hours** later, at the same time, from the raided
  front's side (whatever that horde's front).
- **Target.** The village the raid came from (if it is gone, another of the
  raider's villages); then only the raider's villages, never the Holy City.
- **Size.** The raiding army's fighters' power as it crossed the edge, +10%
  for each hit after the first, times **50%** at no hatred, rising evenly to
  **100%** at 100% hatred and **150%** at 200% or more (counted as it sets
  out; it takes none of the hatred).
- **Several raids** from one village before it sets out make one horde.
- **Fighting together.** It fights as one with any horde on the same hex
  ([page 6](06-battles.md#hordes-fighting-together)), but each keeps to its
  own road after a field battle. It leaves no camps behind.

## Camps and lairs

Bandit camps (human fronts) and monster lairs (the North) rise on the map.

- **When.** When a wave ends, 1 camp of its front rises near its road
  (×the title's camp rate), within 1 hex of the road and at least 3 hexes from
  any village. There are at most 4 per front, more through hatred.
- **Size.** It starts with 6 × 1.057^level units of its front (the level of
  the horde whose end raised it, [wave size](#wave-size)), times
  the group's strength: 1 + power weight × (extra villages + extra army), as
  in [wave size](#wave-size). That factor is never below 1 and at most the
  title's max factor. It then grows 10% every 24 game hours, up to 150.
  Starter camps don't grow with the group.
- **Feeding hordes.** When a horde of its front sets out, every camp sends half
  its units with it.
- **Ambushes.** Caravans passing within 1 hex are ambushed
  ([page 4](04-economy-and-logistics.md#caravans)).
- **Abandoned forts** become camps of 8: with no grain and no army for 12
  game hours ([page 17](17-forts.md#grain-and-upkeep)).
- **Starter camps.** Every village gets a small one of 3 at the start of the
  run, 2–3 hexes away. It is its player's own, like the places of
  [army quests](10-heroes-generals-clans.md#army-quests): nobody else sees it
  or may take it, and it is no part of the map's life (it doesn't grow, feed
  hordes, ambush caravans, count toward its front's camps or keep others
  from building on its hex).

**Clearing a camp:**
- **The fight.** An army with orders *clear* storms it on arrival. The fight is
  resolved round by round at once, with the camp fighting from behind its
  palisade (home bonus, defensive stance).
- **Loot.** 15 wood, 15 stone, 15 grain and 8 iron per camp unit, sent to
  the army's home settlement at once.
- **For the hero** leading it, a 35% chance of gear.
- **Lairs** also give a 75% chance of a **Svarog's Ember**.
- **Burning it.** Fire can be set on a camp in forest or wooded hills, or
  spread onto one ([page 2](02-map-and-movement.md#fire)). The camp is gone,
  but 50–100% of its troops flee at once as a small horde on the nearest
  player village, and its front's hatred rises by +0.2. The fleeing horde
  waits out quiet hours like any other, leaves no new camps behind when it
  is over, and settles into a camp again if its rampage runs out.

## Bridge construction raids

While a bridge stage is being raised, one small horde of 5 + 2 × the
stage's number units sets out against **each of the group's villages**,
1 game hour after the raising starts ([page 14](14-bridge-and-endgame.md#while-a-stage-is-raised)).

- **Fronts.** The active fronts take the villages in turn: with two fronts
  and three villages, the first front sends two hordes.
- **Locked on.** Each horde marches on its own village and no other. Only
  once it has struck it, and if its rampage allows, does it go on, to the
  nearest village it hasn't struck yet (the Holy City once none is left).
- **No village left.** A single horde goes for the Holy City.
- **Intercepts.** Armies and forts can still catch them on the way.
