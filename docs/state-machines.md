# State machines

Documented for version: 0.36.0

Most things in a world move through a lifecycle kept in a `status` column
(server `src/db/*.ts`). No single module owns these machines: each
transition happens in a command (`src/commands/`, a player's request) or a
scheduled event (`src/scheduler/`, the handler named on the arrow). This page
draws them all in one place.

**Keeping it current.** Review this page whenever the version in
`client/project.godot` is bumped for a release. Check it against what changed
since the last tag, then set the version line above to the new version.
`server/test/state-machines.test.ts` fails until the two versions match. It
also fails if a status value in the code is missing from its section here.

How to read the diagrams:
- Labels name the event handler (`snake_case`) or the player command that
  moves an entity. Plain words describe a rule that fires inside another
  handler.
- `[*]` at the end means the row is gone (deleted), or the state is final.

Contents: [World](#world) · [Wave (horde)](#wave-horde) ·
[Battle](#battle) · [Army](#army) · [Hero](#hero) · [General](#general) ·
[Caravan](#caravan) · [Expedition (settlers)](#expedition-settlers) ·
[Scout mission](#scout-mission) · [Ruin search](#ruin-search) ·
[Road](#road) · [River crossing](#river-crossing) ·
[Fort](#fort) · [Camp](#camp) ·
[Ancient site](#ancient-site) ·
[Shipyard and trading places](#shipyard-and-trading-places) ·
[Research](#research) · [Kalinov Bridge](#kalinov-bridge) ·
[Enemy leader](#enemy-leader) · [Bounty](#bounty) · [Village](#village)

## World

```mermaid
stateDiagram-v2
  [*] --> lobby: create world
  lobby --> running: start (seed, map, fronts, Sanctity)
  lobby --> abandoned: everyone leaves
  running --> won: Ritual Night's dawn watch survived (the Arch, or the Black Moon)
  running --> lost: Sanctity reaches 0 (a horde wins at the Holy City)
  running --> abandoned: everyone leaves
  won --> [*]
  lost --> [*]
  abandoned --> [*]
```

The worker runs no events for a world that is `won`, `lost` or `abandoned`.
A `won` world records its `victory`: `full` with the Ritual Arch standing,
`lesser` when the Black Moon (`black_moon_rise`, on the run's last day)
called the night without it. A run that ends records its grade, the oaths it
kept and its chronicle (the epilogue); none of them is a status.

### Ritual Night

While the world is `running`, Ritual Night moves through its watches
(`worlds.ritual_watch`):

```mermaid
stateDiagram-v2
  [*] --> called: the bridge's last stage raised, or black_moon_rise
  called --> called: set the hour (a member; the old dusk goes stale)
  called --> dusk: ritual_watch (dusk) at the chosen hour
  dusk --> midnight: ritual_watch (midnight): each front's great host, the Avatar's last walk
  midnight --> dawn: ritual_watch (dawn): a horde from each front whose great host is unbroken
  dawn --> [*]: ritual_check (no night horde left; the world is won)
```

Hordes sent in a watch carry it (`waves.watch`). A world from before the
watches has `ritual_watch` null and fights the night as one volley.

**Members.** A member away **48 hours** gets a caretaker for their villages
(`world_members.caretaker_since`, `caretaker_check`, `caretaker_turn`), and
loses it when they return. That is a flag, not a state.

## Wave (horde)

```mermaid
stateDiagram-v2
  [*] --> scheduled: wave planned (or a hatred band / burnt camp's fleeing / a retaliation horde, as a raid turns for home)
  scheduled --> marching: wave_spawn (after quiet hours)
  scheduled --> scheduled: a retaliation horde's wave_spawn waits for the horde it goes with
  scheduled --> dispersed: Ritual Night replaces it, or no road / nothing left (strike, or a muster ground's battle, or a retaliation with no raider's village)
  marching --> battling: wave_arrive at a village or the Holy City, field_intercept, wall_siege (defenders behind a wall), or fights beside another horde in the field (a retaliation)
  marching --> dispersed: joins another horde's battle on that hex, or wave_ice (every party fell through the ice)
  marching --> marching: a fire or new road on the way (detour)
  battling --> marching: field battle won (march resumes), raid done (moves on)
  battling --> razing: beats a village and decides to raze
  battling --> defeated: breaks or is wiped out
  razing --> marching: wave_raze, then on to the next target
  razing --> settled: wave_raze with the rampage over
  marching --> settled: rampage over, survivors make camp
  marching --> dispersed: rampage over and no camp site (the Avatar always)
  arrived --> dispersed: wave_disperse
  defeated --> [*]
  dispersed --> [*]
  settled --> [*]
```

- `arrived` survives only from old worlds: hordes that camped at an unguarded
  Holy City. New hordes never enter it.
- **Volleys.** Under rising pressure (waves.json pressure) several waves are
  planned for the same hour and each goes `scheduled → marching` on its own
  `wave_spawn`. Two of them meeting at one battle: the later one goes
  `marching → dispersed` into the first, which fights on with both fronts'
  troops.
- `settled` creates a [camp](#camp).
- **Sieges at walls.** As a horde comes up to a player's edge wall, a
  `wall_siege` checks who stands behind it. An army or manned fort holding
  the hex, a defended target village or the Holy City make it a battle there
  (`marching → battling`), the wall its outer wall ring. With nobody, its
  `wall_breach` tears the wall down as it passes.
- The **Avatar of Černobog** (errand `avatar`) and the **Leshen** (errand
  `leshen`) never settle. Their rampage has no end until no player village
  stands. They always raze, then march on the Holy City.
- **Retaliation hordes** (errand `retaliation`, `band_of` the horde it goes
  with) are made `scheduled` when a raid whose battles won called one down turns for home.
  Its `wave_spawn` waits for its horde (moved later with it), then it goes
  `marching` against the raider's village, or `dispersed` with none left.
  In a field battle beside another horde it stays its own: `marching →
  battling` without a battle of its own, then `battling → marching` with its
  share of the survivors, or `battling → defeated` with the rest.
- **Front maps.** A sacked seat holds the front's hordes `scheduled` (their
  `wave_spawn` moved later) until it is quiet no more.
- A **band sent at the bridge's builders** (errand `bridge`, one for each of
  the group's villages, setting out a few hours after a stage starts to be
  raised) moves on from each village it strikes to the nearest one it hasn't
  struck yet, then to the Holy City.

## Battle

```mermaid
stateDiagram-v2
  [*] --> ongoing: a horde reaches a village, the Holy City, a holding army or a manned fort, or lays siege at a wall; an army storms a camp, a site, a raid stage or the enemy's walls on its road; an enemy war band catches an army
  ongoing --> ongoing: battle_round (every 10 real minutes, at most 12)
  ongoing --> defended: the horde breaks (village, field, Holy City)
  ongoing --> raided: the horde wins (then raid or raze)
  ongoing --> cleared: camp, guardians or raid enemy beaten
  ongoing --> repelled: the attacking army is beaten there
  [*] --> raided: a player's attack wins (PvP, fought at once)
  [*] --> defended: a player's attack is beaten off (PvP)
  defended --> [*]
  raided --> [*]
  cleared --> [*]
  repelled --> [*]
```

Fights resolved at once (camps, sites, raid stages, sieges at the enemy's walls, war bands) go from
`ongoing` to their end in the same handler: a war band's is `defended` when
the army beats it off, `raided` when the band wins. A maneuver under way and a breakthrough
(battle.json lines) ride in the battle's setup (`lines`), not its status.
A siege behind the enemy's walls whose 12 rounds run out stays `ongoing`
in the same handler: its walls fall and a field battle follows in the same
record (rounds 13 to 24, the siege's last round marked `wallsFell`), which
ends it `cleared` or `repelled` as above.

## Army

```mermaid
stateDiagram-v2
  [*] --> marching: raise an army (dispatch), or a garrison answering a battle nearby
  [*] --> stationed: an army group's troops trained where it forms or stands (they stand there at once)
  marching --> stationed: army_arrive (holds, supports, explores, raids; support told to come home when done waits so while a horde is on its way)
  marching --> returning: army_arrive with its errand done and told to come home when done (no battle there and no horde on its way)
  marching --> engaged: army_arrive into a battle under way
  marching --> marching: move (turned on the road), shelter after its home is razed
  marching --> done: army_arrive into its own settlement (joins the garrison)
  marching --> returning: army_arrive attacking a rival's village (PvP: fought at once, then home)
  stationed --> engaged: a battle starts there, or it answers one within 3 hexes
  stationed --> marching: move, reinforce, an expedition (raid or strike from the field or a fort)
  stationed --> returning: recall, come home when done (army_wait: the horde it waited for turned away), routed by a war band (to its owner's nearest village)
  stationed --> marching: routed by a war band with no village of its owner's standing (to an ally's, `support`)
  stationed --> done: disband, merge, join the garrison where it stands
  engaged --> stationed: battle won and it stays
  engaged --> returning: beaten, or done and coming home
  engaged --> marching: goes back to where it stood (answered a battle; a garrison's fighters into the garrison, or on to another battle near home), or routed with no village of its owner's standing (to an ally's, `support`)
  marching --> marching: a garrison's fighters called home (a horde turned on their village)
  returning --> marching: move (turned), shelter after its home is razed
  returning --> done: army_return (troops, grain and loot into the garrison)
  stationed --> done: army_hunger (24 game hours without food), or none left after a war band's battle
  marching --> done: army_hunger, or army_ice (fell through a frozen lake)
  returning --> done: army_ice (fell through a frozen lake)
  marching --> stationed: army_wall (beaten at the enemy's walls: holds before them)
  returning --> stationed: army_wall (beaten at the enemy's walls: holds before them)
  marching --> returning: army_wall (broke once the walls fell: routed to its owner's nearest village)
  returning --> returning: army_wall (broke once the walls fell: routed to its owner's nearest village)
  done --> [*]
```

- **Shelter.** An army whose home is razed turns for its owner's nearest
  standing village, then the owner's refugee camp, then an ally's village (as
  `support`). A routed army (broke in the open, battle.json rout) does the
  same from where it broke, whether its home stands or not: an own village
  it reaches becomes its home.
- **Quarters.** A `stationed` army in a settlement or fort is
  quartered (`quarteredAt`). That is a flag, not a state.
- **Army groups.** An army group (`army_groups`, no status of its own) names
  the army it fields (`army_id`); troops marching to join it carry its id
  (`armies.group_id`) and, once `stationed` where its army stands, merge into
  it (`done`), or march on after it (`marching`). With no army standing, the
  first to stand becomes its army.
- **Enemy lands.** An army can march to and hold a hex beyond the map's edge
  (`sim/enemyLands.ts`), with the same states as on the map. Arriving in a
  band of a front's enemy lands reveals the band past it (`enemy_sight` on
  the world, not a status). There the enemy's scouts watch for it, and the
  war bands they send fight it where it stands ([below](#enemy-war-band)).
- **Raids.** A raiding army stands `stationed` at the map's edge while it
  marches its road into the enemy lands (`raid.road`, `raid.stageAt`): its
  stages come along the road, not as a status, and so does a siege at the
  enemy's walls on it (`raid_wall`). Beaten there, it goes
  `stationed → returning`.
- **Expeditions (front maps).** In a world of front maps an expedition is a
  raid on a map of the front made for it (`raid.expedition`): it stands
  `stationed` at the map's edge while it goes along its route
  (`expedition_step`, one per place: a patrol, a sally, the place's battle),
  its progress in `raid.expedition.at`, not a status. Its owner may change
  the route ahead of it (`raid.expedition.route`) while it goes; one sent to
  press on (`pressOn`) adds a place to its route at each end. At the route's
  end, beaten, or turned back by its owner (recall), it turns back (`outAt`)
  and `expedition_home` sends it `stationed → returning`.
- **Through the enemy's walls.** A marching or returning army with fighters
  whose road runs through the enemy's walls breaks them, or storms them when
  defended, as it comes up to them (`army_wall`). Won, it keeps its state
  and its road; beaten, it stands `stationed` on the hex before the walls
  (and `stationed → returning` at once when no fighters are left). Broken
  once the walls fell, it is routed: `returning` to its owner's nearest
  village.
- **Crossings.** Temporary bridges and swum lakes are hours on the road and
  a weakness after it, not a state (`sim/crossing.ts`); a horde's battle
  carries the weakness as `setup.crossing`.
- **Orders.** An army can be ordered to set out at a set time
  (`order_march`): until then it is an order on the village, not an army.

## Hero

```mermaid
stateDiagram-v2
  [*] --> home: chosen at the start of a run
  home --> with_army: leads an army out, joins a standing one
  home --> traveling: sent to another village, or to a standing army on friendly ground
  home --> questing: hero_quest (sent on a quest)
  traveling --> home: hero_arrive
  traveling --> with_army: hero_arrive at the army it was sent to
  with_army --> home: the army joins a garrison, the hero stays in a village
  with_army --> traveling: leaves the army in the field, or sent to another army
  with_army --> questing: hero_quest (leaves its army for a quest, home to the army's village)
  with_army --> wounded: falls in battle, or the army is lost
  questing --> home: quest done, or cancelled
  questing --> wounded: the quest fails (its risk roll), with a share of the reward
  wounded --> home: hero_recover
```

A hero at the highest level may choose a legend (`heroes.legend`: Bogatyr,
Volkhv or Wanderer), once. That is a field, not a state.

## General

```mermaid
stateDiagram-v2
  [*] --> recruiting: recruit at a Hero's Hall
  recruiting --> home: general_ready
  home --> with_army: leads an army
  home --> traveling: sent to another village, or to a standing army on friendly ground
  traveling --> home: general_arrive
  traveling --> with_army: general_arrive at the army it was sent to
  with_army --> home: the army joins a garrison
  with_army --> traveling: leaves the army in the field, or sent to another army
  with_army --> [*]: falls in battle, or the army is lost (deleted)
```

A general's skills, skill points and gear (`generals.skills`,
`skill_points`, `gear`) are fields, not states; its gear goes back to the
hero's pack when it falls or is dismissed.

## Caravan

```mermaid
stateDiagram-v2
  [*] --> outbound: send (trade, with another player's settlement or the Holy City, supply route, vault; goods or hero gear)
  outbound --> outbound: turned on the road, caravan_ambush (goods lost, keeps on)
  outbound --> returning: caravan_arrive (unloads what fits), turned back home
  returning --> returning: caravan_ambush
  returning --> done: caravan_return
  done --> [*]
```

## Expedition (settlers)

```mermaid
stateDiagram-v2
  [*] --> outbound: found a village (3 settlers set out)
  outbound --> founded: settlers_arrive (the village is founded)
  outbound --> returning: settlers_arrive, the site is taken
  returning --> done: settlers_return
  founded --> [*]
  done --> [*]
```

## Scout mission

```mermaid
stateDiagram-v2
  [*] --> outbound: send scouts at a horde
  outbound --> returning: scout_arrive (survivors and the report)
  returning --> done: scout_return
  done --> [*]
```

## Ruin search

```mermaid
stateDiagram-v2
  [*] --> out: send 2 to 6 scouts searching
  out --> done: ruin_search (a new site, or nothing)
  done --> [*]
```

Where (or whether) the scouts find a ruin is settled when they set out
(`plan`), and sets when `ruin_search` falls due.

## Road

```mermaid
stateDiagram-v2
  [*] --> building: build a road
  building --> standing: road_built (level 1)
  standing --> upgrading: improve (needs undamaged)
  upgrading --> standing: road_built (level + 1)
  standing --> repairing: repair (damaged)
  repairing --> standing: road_built (damage gone)
  repairing --> standing: fire reaches it (still damaged, work lost)
```

`damaged` is a flag beside the status. A fire sets it on every road into the
burning hex that is not `building`. A damaged road can't be improved until
it is repaired.

## Edge wall

```mermaid
stateDiagram-v2
  [*] --> building: build a wall or gatehouse (tier 0)
  building --> standing: edge_wall_built (tier 1)
  standing --> upgrading: raise a tier (below 3)
  upgrading --> standing: edge_wall_built (tier + 1)
  upgrading --> standing: a siege batters it (tier - 1, work lost)
  standing --> standing: a siege batters it (tier - 1): a horde's at the wall or a fort's at its gatehouse, a raid's at the enemy's
  standing --> [*]: wall_breach (a horde through it), raid_wall or army_wall (a raid or an army through the enemy's, nobody behind), torn down, battered at tier 1
  upgrading --> [*]: wall_breach, torn down, battered at tier 1
  building --> [*]: torn down
```

The enemy's walls (`front` set) are built `standing` by `enemy_works` and
raised a tier at a time the same way.
`kind` (`wall` or `gate`) is fixed when it is first built. A wall still
`building` stands in nobody's way. A river edge holds one on each bank
(`side`), each with its own state; a horde crossing tears down both.

## Enemy war band

```mermaid
stateDiagram-v2
  [*] --> hunting: enemy_watch spots an army (a sally sets out)
  [*] --> patrolling: enemy_patrol (a patrol sets out)
  patrolling --> hunting: enemy_watch spots an army near it
  hunting --> hunting: band_arrive (the army moved: it gives chase)
  hunting --> returning: band_arrive (battle won or lost, or the army got away)
  hunting --> [*]: band_arrive (battle: none of it left)
  patrolling --> [*]: raid_wall or army_wall (beaten behind a wall a raid or an army stormed)
  hunting --> [*]: raid_wall or army_wall (beaten behind a wall a raid or an army stormed)
  returning --> patrolling: band_arrive home (a patrol: its next leg)
  patrolling --> patrolling: band_arrive (its next leg)
  returning --> [*]: band_arrive home (a sally)
```

A patrol rests at each settlement before its next leg (`departs_at` ahead
of now, still `patrolling`). The settlements themselves (`enemy_settlements`)
stand: they are founded (`enemy_found`), grow a level a game day and build
their works (`enemy_works`). A raid or an army that storms one's walls (`raid_wall`, `army_wall`)
**sacks** it until `sacked_until` (no garrison, no sallies) and slays its
hero or general for good (`champion_slain_at`). These are timestamps, not a
status.

## River crossing

```mermaid
stateDiagram-v2
  [*] --> none: a river edge on the map, or a river dug (terraform river)
  [*] --> standing: a river dug across a road (terraform river, bridge paid with it)
  none --> building: build a bridge
  building --> standing: crossing_built
```

## Fort

```mermaid
stateDiagram-v2
  [*] --> building: build
  building --> standing: fort_complete (a Camp)
  standing --> [*]: fire, fort_check (no grain and no army 12 h, becomes a bandit camp), torn down
  building --> [*]: fire, torn down
```

A standing fort also raises its buildings from a queue of 3 (`forts.queue`,
each level paid when queued and done at `fort_work_done`, the next starting
when the one before it ends); its Keep's level is its tier (Camp, Fort,
Fortress, Castle). Neither is a status. Supply points are no more.

## Camp

```mermaid
stateDiagram-v2
  [*] --> active: wave settles, after a wave, hatred, map event, abandoned fort, a hero's army quest or a starter camp (private to its player)
  active --> active: camp_grow, joins a horde of its front
  active --> cleared: stormed and beaten
  active --> [*]: burnt (survivors flee as a small horde)
  cleared --> [*]: pruned
```

## Ancient site

```mermaid
stateDiagram-v2
  [*] --> unexplored: placed at the start, found by a ruin search, a hard ruin event
  unexplored --> explored: site_explored (after any guardians)
```

## Shipyard and trading places

```mermaid
stateDiagram-v2
  [*] --> open: map_event (shipyard, or a trading place: mountain city, forest fortress, great mountain mine)
  open --> building: fully paid
  open --> [*]: map_event_end with nothing paid
  building --> building: shipyard_raid (defended, or work lost)
  building --> done: shipyard_done (boat lanes, or the place stands and trades)
  building --> [*]: burned 3 times
  done --> [*]
```

A trading place (`kind`) rises at most once a run: `worlds.risen_events`
records each as `map_event` raises it. A lost mountain city's or mine's hex
turns back into mountain.

## Research

```mermaid
stateDiagram-v2
  [*] --> funding: the scholars free, the tech the members' goals call for (research_queue retries while the pool is short)
  funding --> funding: research_tithe (the members' share of production), donations, Embers given
  funding --> researching: fully paid and its Embers given (timer starts)
  [*] --> researching: an old queued tech's turn (paid when queued)
  researching --> done: research_complete
```

Each member's goal (`world_members.research_goal`) and share of production
(`research_share`) have no status; Embers given ahead sit in
`worlds.research_embers` until their tech begins. Techs queued before the
goals (`research_queue`) still wait in order until the scholars are free;
the Blacksmith's queue (`world_members.smith_queue`) likewise holds paid
improvements until `smith_done` starts the next.

A branch's capstone can be picked only once four bridge stages stand, and
costs a Svarog's Ember besides. The Holy City's works (`worlds.city_works`)
are paid from the vault and raised from a queue of 3 (`city_works.queue`,
each level paid when queued), with no status.

## Kalinov Bridge

```mermaid
stateDiagram-v2
  [*] --> open: the run starts (stage 0)
  open --> raising: the stage's quests and cost done
  raising --> open: bridge_raised, next stage
  raising --> complete: bridge_raised, last stage (Ritual Night called)
```

## Enemy leader

```mermaid
stateDiagram-v2
  [*] --> alive: a front's horde gets a leader
  alive --> dead: slain in battle, or by an assassin
  dead --> [*]
```

A slain leader's rival rises at a third of its level, as a new `alive`
leader.

## Bounty

```mermaid
stateDiagram-v2
  [*] --> open: post a bounty
  open --> taken: another player takes it
  open --> cancelled: its poster cancels it
```

## Village

A village has no `status` column. Its state follows from `ruin` and
`refuge`:

```mermaid
stateDiagram-v2
  [*] --> standing: start of the run, settlers found it
  [*] --> refuge: last village razed (refugee camp)
  standing --> ruin: wave_raze, or razed by a player (PvP)
  ruin --> rebuilding: rebuild (paid, or free with no village of the owner standing)
  rebuilding --> standing: village_rebuilt
```

A refugee camp is raided but never razed by a horde. While a village is a
`ruin`, its stores hold at least what rebuilding it costs.
