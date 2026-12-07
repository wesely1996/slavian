# Slavian — Game Design & Implementation Plan

> Working title: **Slavian**. A cooperative, PvE, hex-map strategy game for busy adults.
> Mobile-first (Android), cross-platform later. Players give orders in short check-ins; everything executes over real time on the server.

This plan is the outcome of a design interview. Each decision below is settled unless marked **(to verify)** or **(tunable)**. Numbers marked *(tunable)* are starting values that live in data files and get rebalanced.

---

## 1. Vision

The last bastion of Slavic faith and culture is the **Holy City**. A small group of friends (2–6, or solo) found villages around it, grow them, claim the land and prepare for the hordes coming from every direction. They win by extending the **Kalinov Bridge**, which already joins Nav to Yav, on from Yav to Prav before the city falls.

- **Inspirations:** Travian (village interior, real-time timers, troop marches) and Ikariam (calm economy, few-minutes-a-day loop).
- **Twist:** fully cooperative PvE. No PvP. The enemy is nature, monsters and three invading forces.
- **Core feeling:** *"We know where they will come from. Do we have enough time?"* Preparation, scouting and layered defense.
- **Respect for time:** a few minutes, several times a day. Orders queue up; the server executes them. Waves never hit during the group's quiet hours.

### Pillars
1. **Co-op over competition.** Everything shared: resources, troops, the vault, the bridge.
2. **Plan, then wait.** Decisions matter more than reflexes or online time.
3. **Readable threat.** Wave schedules are public. Compositions are earned through scouting.
4. **Setbacks, not eliminations.** Villages can burn, but a player is never out of the game.

---

## 2. Settled Decisions (summary)

| # | Topic | Decision |
|---|---|---|
| Q1 | Group | 2–6 players per world, solo allowed. Invite-code only, no public lobbies. |
| Q2 | World | Fixed-length **run** (~6 weeks target), ends in win or loss. A new world with a new seed afterwards. |
| Q3 | Time | Real wall-clock timers, server-authoritative simulation. |
| Q4 | Connectivity | Every world is online: solo worlds play on the server too (one player, started at once). A player keeps at most 3 solo and 3 group worlds under way. |
| Q5 | Stack | **Godot 4** client, **Node + TypeScript + PostgreSQL** server, game rules as shared JSON data. |
| Q6 | Money | **No monetization.** A "Buy me a coffee" button and a monthly server-cost slider (surplus carries over to the next month). |
| Q7 | Team | Solo developer. First milestone is a vertical slice for 2 players. |
| Q8 | Map | Procedural hex map. Holy City at the center, player starts on the ring at distance 2. Radius scales with player count. Fog of war. Special edge tiles. |
| Q9 | Villages | **No village cap.** Travian-style **village interior view**. |
| Q10 | Resources | Wood, Stone, Grain, Iron + rare **Svarog's Ember**. Outposts claim resource tiles and can be raided. |
| Q11 | Combat | Automated, deterministic. Player levers: **tactics/stance**, field setups (ambush, fort, choke point), garrisons, reinforcements. Battles take real time. |
| Q12 | Enemy targeting | Dynamic: nearest settlement first, avoids fortifications that beat it. Ungarrisoned forts can turn into bandit camps. Garrisons reinforce unless told not to. |
| Q13 | Scouting | Public wave schedule + threat level. Composition hidden until scouted. Scouts are consumable; more scouts = more precision. |
| Q14 | Destruction | Any village can be destroyed and rebuilt at a percentage of its cost. Stored resources lost. Resources shareable, storable in the Holy City, transported with travel time. Donation to the bridge consumes resources. |
| Q15 | Co-op | Individual storage, free gifting/reinforcing, shared bridge project, soft specialization. |
| Q16 | Expansion limits | Rising settler cost, per-village upkeep, map scarcity. No hard cap. |
| Q17 | Horde AI | Nearest settlement weighted by fear. Attacks outposts within 1 hex of its route. Ends when wiped, at the Holy City, or when the rampage clock runs out (survivors become a camp). |
| Q18 | Battles | 15 min–3 h, round-based. Reinforcements join between rounds and can produce **pincer** / **hit-and-run** bonuses scaled by their size relative to the enemy. |
| Q19 | Raid vs raze | Decided by AI reasoning, not a coin flip. Different durations. Raids reinforce the horde but do less damage. Ruins rebuild at 40%. Refugee camp safety net. |
| Q20 | Logistics | Caravans (capacity + travel time, can be intercepted). Holy City vault: shared, safe until the city falls. Withdrawals take travel time. |
| Q21 | Edge belt | Unsettleable frontier: ocean, dark forest, ice, steppe, hallowed lands. Enemy spawn zones. Scouts explore **ancient sites** and borderlands for hero gear, resources and research. |
| Q22 | Tactics | Stance + field setup. Enemy stances hidden until scouted. Visible matchup table. |
| Q23 | Check-ins | Order queues limited by **order count per village** (grows with village size), standing orders, smart notifications + daily digest, teammate delegation. |
| Q24 | Clans | 6 animal-named clans in Interslavic. Duplicates allowed. Each has some (not all) of: best resource, unique unit, unique building, bonus, weakness. |
| Q25 | Heroes | One per player, picked from a roster of heroes with their own strengths, weaknesses, traits and portraits (step 21); leads one army, goes on quests (step 22), skill tree, gear from sites, wounded instead of killed. |
| Q26 | Research | **Shared** group tree (51 techs, some unlocking building levels and troop tiers) the members fund together + **lore scrolls** from sites for rare techs and group boosts. |
| Q27 | Endgame | **Kalinov Bridge** in 5 stages (resources + quests). The final stage triggers **Ritual Night**: all active fronts attack at once. Survive it to win. |
| Q28 | Difficulty | Waves scale with **group power** (villages, armies, bridge progress) + player count, never under a floor of the group's military power. Presets: five hereditary titles, Baron, Viscount, Count, Marquess, Duke (easiest first), the same horde numbers, a stronger enemy each. |
| Q29 | Camps & lairs | **Spawn at the end of each wave**, giving a clearing window before the next. Uncleared camps reinforce the next wave on their nearest front and grow over time. Capped count. Loot on clear. |
| Q30 | The Church | A **fictional zealot order** ("the Order of the One Throne"). No real denomination, scripture or symbols. |
| Q31 | Art | Godot 2D, stylized flat illustration, Slavic ornament UI frames, muted earth palette with bright threat accents. Placeholder art early. |
| Q32 | Pacing | 5-day grace period (camps/monsters only). Then a wave every day. Soft deadline through escalation. World speed 1× / 2×. |
| Q33 | Quiet hours | Group-set quiet window. Waves and battle starts never land inside it. |
| Q34 | Simulation | Event scheduler, one writer per world, resources computed when read, all formulas server-side, shared JSON data. |
| Q35 | Protocol | HTTPS commands, WebSocket state updates, FCM push. Server validation + rate limits as the only anti-cheat. |
| Q36 | Accounts | Google (Play Games) + email sign-in, upgradable guest accounts, minimal personal data, GDPR basics. |
| Q37 | Hosting | One small VPS, Docker Compose + Postgres, off-site daily backups. Donation link + hand-updated cost/surplus JSON. |
| Q38 | Onboarding | Guided quest chain in the first 48 h of the run (inside the grace week) + in-game almanac. |
| Q39 | Languages | Translation support from day one. Launch in **English and Serbian (Latin script only)**. Colorblind-safe threat indicators, adjustable text size. |
| Q40 | Testing | Simulation unit tests, headless full-run bot simulator, data-driven balance, light telemetry. |
| Q41 | Roadmap | M0–M6 (see §12). |
| Q42 | Fronts per group size | 1 player: North + South. 2 players: + East. 3–6 players: all four. |

---

## 3. Glossary

| Term | Meaning |
|---|---|
| **World / Run** | One campaign instance: a map, a group, a seed, a difficulty. Ends in win or loss. |
| **Holy City** | The central city. Holds the vault and the Kalinov Bridge. If its **Sanctity** reaches 0, the run is lost. It cannot be rebuilt. |
| **Sanctity** | The Holy City's HP. Damaged by hordes that reach it. |
| **Village** | A player settlement occupying one hex, with an interior view of building slots. ("City" in casual speech means any settlement.) |
| **Outpost** | A gathering structure on a resource hex, owned by a village. Can be raided. |
| **Ruin** | What a razed village leaves behind. Can be rebuilt. |
| **Refugee camp** | A free minimal village next to the Holy City given to a player who has lost all villages. |
| **Front** | An enemy direction: North (monsters), South and West (the Order), East (nomads). |
| **Spawn zone** | The edge-belt area a front's hordes come from. |
| **Horde / Wave** | A scheduled enemy army from a front. |
| **Fear** | A per-location score the horde AI uses to avoid fortifications that beat it. Decays over waves. |
| **Rampage clock** | How long a horde can roam before it settles into a bandit camp. |
| **Bandit camp / Lair** | Hostile map structures (human / monster) that reinforce the next wave if uncleared. |
| **Ancient site** | Explorable map location yielding gear, resources, lore scrolls. |
| **Stance** | An army's combat posture: Defensive, Balanced, Offensive; beside it, whether it fights to the last man. |
| **Field setup** | A prepared position on a tile: Ambush, Fort, Choke Point. |
| **Caravan** | A resource transport with capacity and travel time. |
| **Vault** | Shared storage in the Holy City. |
| **Kalinov Bridge** | The win objective: a 5-stage project in the Holy City. The mythic bridge over the Smorodina river already joins Nav (the other realm) to Yav (the living world); the group extends it from Yav to Prav (the realm of the gods), and once it reaches Prav nothing from Nav can cross it. |
| **Ritual Night** | The final event: all active fronts attack at once. |
| **Quiet hours** | The group's daily window in which no waves or battle starts happen. |
| **Standing order** | A rule that repeats or triggers automatically (repeat training, auto-rebuild, reinforcement rules). |
| **Delegation** | Temporary permission for a teammate to issue orders on your behalf. |
| **Clan (Rod)** | The player's chosen Slavic clan, giving perks. |

---

## 4. World & Map

### 4.1 Layout
- **Hex grid** with axial coordinates (pointy-top). The Holy City sits at `(0,0)`.
- **Starting ring:** distance 2 from the center (12 hexes). A seat for each player the world is made for (its max players), spread evenly around it; latecomers take the free seats.
- **Radius** *(tunable)*: ~10 for 1–2 players, scaling up to ~16 for 6, by the players the world is made for, not those in the lobby at the start.
- **Terrain:** woods are about a fifth of the map and hills (with **wooded hills**, high ground thick with trees: move cost 3, an ambush ground, outposts yield wood, stone and iron) about an eighth.
- **Fog of war:** hexes are revealed by village/outpost vision, armies and scouts. Revealed terrain stays known, but enemy positions are only live while in vision.

### 4.2 Terrain
| Terrain | Main yield | Combat effect | Movement |
|---|---|---|---|
| Plains | Grain | Favors cavalry | Normal |
| Forest | Wood | Ambush bonus, cavalry penalty | Slow |
| Hills | Stone, Iron | Defender bonus, fort bonus | Slow |
| Mountain | Iron, Stone (rich) | Impassable except passes | — |
| Swamp | (rare herbs / scrolls) | Attacker penalty | Very slow |
| River | — (bridges and fords are choke points) | Choke point bonus | Crossing only at fords/bridges |
| Lake | Grain (fish) | — | Impassable |

### 4.3 Edge belt (unsettleable frontier)
| Edge type | Where | Role |
|---|---|---|
| **Ocean** | Any inactive edge | Impassable. Harbor outposts give fish and trade events. |
| **Dark forest** | North | Monster spawn zone. Rare materials, monster lairs. |
| **Ice** | North | Slows movement. High-risk Svarog's Ember. |
| **Steppe** | East | Nomad spawn zone. |
| **Hallowed lands** | South / West | Order of the One Throne spawn zone. |

The borderlands next to the belt hold **ancient sites** that scouts can explore.

### 4.4 Active fronts by group size (Q42)
| Players | Active fronts |
|---|---|
| 1 | North (monsters), South (Order) |
| 2 | + East (nomads) |
| 3–6 | + West (Order) — all four |

Edges of inactive fronts are generated as ordinary terrain/ocean without spawn zones.

### 4.5 Procedural generation (outline)
1. Place the Holy City and the starting ring. Make sure each start has a fair mix of resource hexes within radius 2.
2. Generate an elevation + moisture noise field, then map it to terrain.
3. Carve 1–3 rivers from the edges toward the center, with fords/bridges as natural choke points.
4. Paint the edge belt per active/inactive front.
5. Place ancient sites in the borderlands and a few mid-map ruins.
6. Validate: every start can reach the Holy City; every active front has at least one viable path to every start; resource fairness within tolerance. Otherwise reseed.

---

## 5. Economy

### 5.1 Resources
- **Wood, Stone, Grain, Iron:** basic resources from village fields and outposts.
- **Svarog's Ember:** rare. Only from ancient sites, lairs, ice/dark-forest outposts. Needed for bridge stages and top-tier defenses.
- **Grain upkeep:** troops and population eat grain. Negative grain starves troops over time (they desert, they don't die instantly).
- **Lore scrolls:** non-tradeable research items from sites (see §8).

### 5.2 Villages
- **Interior view (Travian-style):** a village screen with a center (buildings) and surrounding fields. Tap a slot to build/upgrade.
- Starting buildings *(tunable)*: Elder's Hall (main building), Granary, Storehouse, Barracks (infantry), Stables (cavalry), Shooting Range (ranged), Wall (Palisade), Marketplace/Caravan Yard, Scout Lodge, Academy, Shrine, Hero's Hall, Settlers' Lodge, Workshop. Plus clan-unique buildings.
- **The Shaman** (trained in the Hospital from level 2): a weak fighter who marches with armies or stands in the garrison. In battle each Shaman gives every soldier of their side who falls a 5% chance to get up again (at most 50%, `heals` in `data/units.json`): in an army each round it fights (not when it starves), in a garrison together with the Hospital's own healing when the village holds.
- **Buildings the land allows** (`site` in `data/buildings.json`): a village beside a lake or on a river (a river along one of its edges) can build a **Fisherman's Hut** (grain every hour, like a small farm) and a **Water Wheel** (+3% of every resource and 3% faster building per level, up to 5); a village on hills a **Windmill** (+6% grain per level, up to 5); a village on the plains a **Ranch** (grain every hour, and its riders +2% attack and defense per level, 10% at level 5, wherever they fight: armies fight with their home village's building effects); a village next to a mountain a **Mountain Lodge** (+5% wood, stone and iron per level, up to 5). The build menu offers them only where they can stand.
- **Building levels:** the regular buildings, fields and towers go up to level 10 (the land's and the specialists' own buildings to 5); costs and times keep growing by each building's `costGrowth` and `timeGrowth`, so the last levels are long projects. They went to 20 for a while; in 0.23 each of ten levels stood for two of the old ones, and saved villages were halved, rounded up (migration 086, `upgradeLevelScale`). Since 0.24 the ten levels give and take what the first ten did before the twenty (production, storage, times, unlock levels and per-level effects), at the 0.23.1 prices (+20%); saved villages keep their levels and have their rates counted again (migration 089, level scale 3). Training buildings train faster each level from the first level they train anything at (`trainingSpeedup`). A building's card opens its level table rolled on to the level it stands at.
- **Masons' Guild** (4% faster building per level) and **Workers' Huts** (4% more of every resource per level), up to level 10, in any village.
- **Rally point** (PUT `/v1/worlds/:id/rally`, migration 061): a player may name one of their own settlements their rally point. Every batch of troops trained in their other settlements marches there the moment it is done (as many of its unit as stand at home, up to the batch's size), as an army joining its garrison; settlers stay home, and so do the troops of a village under siege. Set or cleared from any village's Train tab.
- **Village size** (driven by Elder's Hall + population) unlocks building slots and raises the **order queue limit** (Q23).
- **Population** grows with grain surplus and housing. It is a resource the enemy can kill when a village is besieged.

### 5.3 Outposts
- Built on a resource hex within a range of the owning village *(tunable: 2–3 hexes)*.
- Production goes to the owning village.
- Hordes attack outposts within 1 hex of their route (Q17).
- While their village is under siege, connected outposts stop producing (Q18).

### 5.4 Expansion (no cap)
- **Settlers** are trained in the Settlers' Lodge. Their cost rises ×1.5 for every three you have recruited (`costStep`), not with the villages you own.
- **Upkeep:** each village adds grain upkeep and a minimum-garrison recommendation (an ungarrisoned village is an attractive target).
- **Scarcity:** good hexes near the center run out. Expansion outward is closer to the fronts.

### 5.5 Logistics
- **Caravans** carry resources with a capacity and travel time *(tunable speed per terrain)*.
- Caravans can be **intercepted** by hordes and bandits on their path. Escorts are possible.
- **Vault** in the Holy City: shared storage, safe until the city falls. Capacity upgraded collectively. Deposits and withdrawals travel by caravan.
- **Donation** to the bridge is an explicit action that consumes resources from the vault or an arriving caravan.

---

## 6. Military

### 6.1 Unit families
| Family | Strong vs | Weak vs |
|---|---|---|
| Infantry (spears, shields) | Cavalry | Archers |
| Archers | Infantry | Cavalry |
| Cavalry | Archers, raiders | Infantry |
| Ritual / Support (volkhvs, healers, drummers) | Buffs, monsters | Direct assault |
| Scouts | (intel only) | Everything |
| Siege-defense (crews on forts/walls) | Attackers at walls | Field battles |

Each clan modifies or adds to these (§9).

Infantry trains in the **Barracks**, archers and throwers in the **Shooting Range**, riders in the **Stables** (`data/units.json`). Each has three tiers, opened at building levels 1–3, 4–6 and 7–9; a unit may carry its own counters in place of its family's (Horse Cutters and Horse Butchers cut riders down, poisoners hit infantry and riders alike).

| | Tier 1 | Tier 2 | Tier 3 |
|---|---|---|---|
| **Infantry** (Barracks) | Axe Levy, Warrior, Spearman, Axeman, Ambusher, Horse Cutter | Warrior of Perun, Axe Warrior, Follower of Veles, Horse Butcher, Large Shield, Noble Spearman | Champion of Perun, Perun's Axe, Veles' Chosen, Chosen Shield, Warlord's Guard |
| **Ranged** (Shooting Range) | Archer, Skirmisher, Poison Archer | Hunter, Noble Skirmisher, Poison Hunter, Onager | Devana's Hunter, Perun's Thunder Thrower |
| **Cavalry** (Stables) | Horse Raider, Raider | Horse Archer, Bear Rider | Svarog's Raider |

### 6.2 Stances (Q22)
| Stance | Effect *(tunable)* |
|---|---|
| **Offensive** | ×1.2 attack, ×0.85 defense; breaks at 45% losses; charges in the opening round |
| **Defensive** | ×0.75 attack, ×1.3 defense; breaks at 55% losses; draws the fight out |
| **Balanced** | No modifiers; breaks at 60% losses |
| **To the last man** | A choice beside the stance: never breaks (the North's hordes always, others above 100% hatred) |

**Risk against reward:** the earlier a stance breaks, the more it gives. Hordes use the same table. **Every army has its own stance**: picked when it is sent (the village's stance to begin with) and changed while it is out, but not in the middle of a battle or on its way home. In a battle each army fights in its own stance and breaks on its own losses (since it joined): one that breaks falls back home beaten (its hero carried home wounded, its general killed) while the others fight on. A village's garrison fights in the village's stance (the Holy City's guard in its own); one that breaks fights no more. The defenders lose once every army and the garrison have broken or fallen.

Enemy hordes also have stances. They are hidden until scouted. A **visible matchup table** in the almanac shows the stance-vs-stance modifiers.

### 6.3 Field setups
| Setup | Requirement | Effect |
|---|---|---|
| **Ambush** | Forest/hills/swamp tile, army in place **before** the horde arrives, preparation time | First-round surprise damage, horde can't choose stance for round 1 |
| **Fort** | Construction (resources + time) | Persistent structure, defense bonus. **Ungarrisoned forts can become bandit camps** (probability per wave). |
| **Choke Point** | River ford/bridge, mountain pass, narrow terrain | Limits how many attackers engage per round |

### 6.4 Defending inside a village
- Better odds (walls, militia from population).
- **Costs:** the population takes losses, buildings can be damaged, connected outposts stop producing until the battle ends.

- **While the horde builds its engines** before standing walls (`setup.siege`), the archers of both sides shoot each round (a *volley round*: nobody else strikes, the walls are not battered, and these rounds don't count against the battle's length). Arrows alone don't take a village: it can't fall in a volley round, though the horde can be beaten in one.
- **Charge out** (`POST /v1/villages/:id/sally`): while a horde fights at your standing walls you may order the garrison and the armies with it out. From the next round the fight is in the open: no wall defense, no shooting from the walls, the horde's fighters no longer held back, the walls neither battered nor breached, and a horde still building engines is fought at once. There is no going back in for that battle.

### 6.5 Battle resolution (Q11, Q18)
- **Deterministic** given the inputs and a battle seed (so reports can be replayed and tested).
- A battle is a series of **rounds**. Each round is a scheduled event. Total duration is **15 min–3 h** *(tunable)*, depending on army sizes and fortification.
- Each round computes: effective attack/defense per family × counters × stance × terrain × setup × hero × research × clan, then applies casualties.
- **Retreat thresholds** depend on stance.
- **Rounds take 10 real minutes** (`roundMinutes` in `data/battle.json`), whatever the world's speed, so reinforcements have time to come.
- **Health and armor** (as in RPGs and MOBAs): every unit has `health` (units.json, enemies.json). A unit's defense is its armor: only `armorConstant / (armorConstant + defense)` (100) of the damage aimed at it lands, so each point of armor counts for less the more of it there is (research, walls, hatred and leaders that raise defense get diminishing returns). What lands, over the target's health (hardened by its stance's defense and by fighting at home), is how many fall. Health was set to about 10 × defense × 100 / (100 + defense), so plain battles go as they did before; a bot run's outcomes stayed about the same.
- **On the map**, a battle under way shows two swords clashing over its hex, a spark as they meet and a red glow pulsing on the ground.
- **Heroes and generals fight** (`champion` in `data/heroes.json`): besides leading, each fights in the ranks as a champion, one mighty warrior who strikes with its own attack and can be struck down (hero 150 attack, 80 defense, 1600 health, +10% a level; generals 90 / 55 / 1000, +8% a level). One commands a force: its hero, else its general; when the hero falls (carried home wounded) the general with it takes command for the rest of the battle. A general struck down dies. The hero's and generals' panels show these stats.
- **Large Military Caravan** (Stables 4): carries 300 grain and, per wagon, either 1 siege engine (Onager, Thunder Thrower; loaded first) or 10 foot soldiers, the slowest first; those riding move at its pace (7) instead of marching.
- **Battering rams** (Barracks level 5, siege engines): each takes a quarter of a stronghold's walls off its defenders, in raids and strikes on horde encampments (`breach`). **Scorpions** (Shooting Range level 4, siege engines) drive bolts through riders (×2 against cavalry).
- **Pathfinders** marching with an army take 5% each of harsh terrain's slowness (move cost above 1) off its march, at most 50% (`pathfinding` in units.json). A unit's card and the Train tab show its speed and health.
- **Battle reports:** readable after the fact, with a per-round summary, losses and the key modifiers ("Ambush +30%", "Pincer +18%").

### 6.6 Reinforcements
- **Garrisons stay home:** troops in a settlement leave it only by joining an army. Every standing army has an **answer toggle** (default on, `POST /v1/armies/:id/respond`): when a battle starts within 3 hexes of it (`respond.range` in `data/armies.json`; a village's, a field battle or the Holy City's), it marches there as a reinforcement, remembering where it stood, and goes back there once the battle is over (beaten, it goes home).
- **Hordes fight together too** (`joinHordeBattle`): a horde reaching a hex where another horde is already fighting (a village, the Holy City or a field battle) joins that battle instead of starting its own; its troops are added to the attackers (and to their starting strength), and those fighting it are told. A bridge quest's host keeps to its own errand.
- Once a battle ends, the surviving army follows its priority list to the next battle.
- Reinforcements arrive after travel time and **join at the next round**.
- **Arrival direction bonus:**
  - **Pincer:** arriving from a different side than the defenders. Bonus scaled by reinforcement size relative to the enemy.
  - **Hammer and anvil:** a reinforcement reaching a village whose walls still stand (and are still held) falls on the horde pinned against them, whatever side it comes from: on its first round +`hammer.scale` × its size / the horde's, at most `hammer.maxBonus` (0.8, 40%; `data/armies.json`), in place of the pincer. Arriving during a volley round, it alone strikes hand to hand.
  - **Hit-and-run harassment:** small, fast reinforcements (cavalry-heavy) that deal damage and withdraw. Bonus scaled the same way, with low losses.
- Armies standing in a village or on a fort fight its battles from the start.

### 6.7 Heroes (Q25)
- One per player. Leads one army or garrison.
- **Skill tree** with three branches (e.g. Warlord, Warden, Wayfinder) *(tunable)*.
- **Gear slots** (weapon, armor, amulet, banner, mount) from ancient sites, lairs and camps. Some items form sets.
- **Defeated = wounded** for several hours, then back. Never permanently dead.
- A **Hero's Hall** in a village heals the hero faster there (8% a level).

### 6.8 Generals
- Lesser heroes recruited at a **Hero's Hall** (`data/heroes.json`, `generals`). A player keeps one general per Hall, plus one more every two of its levels.
- They have levels (from kills), a **combat-only skill tree** (Vanguard and Bulwark, `generals.skills`: one point a level after the first) and **gear** worn in the hero's slots, put on from the hero's pack and given back to it (also when the general falls or is dismissed); no quests. Each level adds +2% attack and defense to the troops they lead.
- **Skill scopes (heroes):** a hero's `battle` skills (with its gear and legend) count only for the army or garrison it leads, and are strong; its `realm` skills (Iron Will, Pathfinder, Keen Eyes, Quartermaster) count for all of its player's villages, armies, scouts and caravans.
- A general **leads an army** it marches with (beside the hero or alone), or **commands the garrison** of the village it stands in (the best one there). Generals travel between your villages.
- **Only the hero is wounded:** a general whose side loses a battle is killed.

### 6.9 Field armies and supply
- **Armies live on the map.** One that holds a hex, clears a camp, explores a site or supports a village stays there until it is moved to another hex, marched into a settlement (joining the garrison of your own village) or called home. Reinforcements and harassers still ride home by themselves, and a beaten army retreats home. **Come home when done:** a checkbox when sending an army (support, hold, clear, explore) and on its sheet: ticked, it comes home by itself once its errand is done: a village reached (after its battle, if one is on), a hex reached, a camp cleared, a site searched, or, for one guarding a shipyard, the boat finished. Ticked on an army already standing with its errand done, it turns home at once (`returnHome`, POST /v1/armies/:id/return-home).
- **Garrisons** (troops at home and in training) eat a quarter of their grain upkeep (`supply.garrisonUpkeep`). Units away on errands (scouts, settlers, caravan escorts) eat in full.
- **Armies apart from settlements:** an army is drawn on the map as its banner, with the army's symbol and its number of troops on the flag. Marched into one of your own settlements it either **joins the garrison** or **stands there as an army** (`join: false` on POST /v1/armies/:id/move).
- **Quarters** (`quarters` in `data/armies.json`, `sim/quarters.ts`): an army standing in a settlement or fort is quartered: it eats half its upkeep from that place's granary (charged every game hour) and its own grain keeps. Setting off, it first fills up to its full supply there. Neither takes the place's grain below its **floor**: by default to the last grain everywhere (`quarters.settlementFloor` 0), unless the owner sets another (`PUT /v1/villages/:id/army-floor`, `PUT /v1/forts/:id/army-floor`, `{grain}` or `null` for the default). At the floor the army eats its own grain again, and it is quartered anew once there is grain to spare. An army leaving a settlement takes its grain from the granary the same way.
- **Home:** an army's home is the settlement it was raised in; it can be moved to another of your settlements (`POST /v1/armies/:id/home`).
- **Merging and splitting:** two of your armies standing on the same hex merge into one (`POST /v1/armies/:id/merge {armyId}`), never with two generals; a standing army splits off the troops picked as an army of its own there, with their share of its grain (`POST /v1/armies/:id/split {units, withHero?, withGeneral?}`).
- **Leaders:** an army has at most one hero and one general. The hero joins a standing army in the settlement where the hero is and can leave it at any time but in a battle (into the settlement it stands in, or on the road to its home); a general can be switched for one standing in that settlement, or leave, the same way (`POST /v1/armies/:id/hero {join}`, `POST /v1/armies/:id/general {generalId | null}`). From elsewhere (its village, or another army it leaves) a hero or general can be sent to any standing army on **friendly ground** (inside the heartland, within `assignRange` 5 hexes of a village or fort of the group's): it travels there and takes command on arrival, or goes on to the army's home if the army has moved.
- **An army carries its own grain:** each unit marches out with its own game hours of its upkeep (`supplyHours` in `data/units.json`): heavy infantry and siege engines 16–20, line infantry and archers 22–26, light infantry and skirmishers 28–32, riders 30–44, scouts 48. It takes them from the settlement it leaves (as much as there is), eats full upkeep from it, and its home village no longer feeds it. Any village it reaches or stands in fills it up again; what is left goes into the stores of the village it joins. Men who fall leave their grain with the survivors while the army stands, shown apart on the army sheet (*Grain 72 (+75) of 72*); when it sets off again it carries only its full supply and the rest is left behind, while an army that joins a garrison puts all it carries into the stores.
- **Attrition** (`data/armies.json`): out of food, it marches 25% slower; 8 game hours later it loses 5% of each unit (rounded up) every hour; after a day without food it is lost. Its general dies, and the hero is carried home wounded.
- Soldiers can be **dismissed** from a garrison, and a standing army can be **disbanded**.
- **One granary:** armies, garrisons and military caravans all eat from the settlement's granary. A **Grain Silo** (multiple per village, to level 10) adds grain storage alone, as a storehouse does for everything (×1.3 a level).
- **Military caravans:** a wagon trained in the Stables (level 2) that carries 200 grain for its army on top of its own food. It is no soldier: an army holding open ground (no fort or village) can **circle its wagons** into a wagon fort, ready after 30 game minutes, giving +10% defense for each wagon per 10 soldiers (wagons × 10% ÷ ⌈soldiers ÷ 10⌉), at most +30% (`wagonFort` in `data/field.json`). The ring breaks up when the army moves.
- **Caravans that bring back:** a caravan to one of your own settlements, or forts can also bring resources back from there (`retrieve` on POST /v1/villages/:id/caravans; a store only grain): what it carries is unloaded on arrival, then it takes what it was told to, as far as there is, and brings it home. It takes as many caravans as the bigger of the two loads; either may be empty. Turned on the road, it brings nothing back.
- **The bounty board** (the Market, `market.bounties` in `data/buildings.json`, `sim/bounties.ts`): a village with a Market posts a bounty: several resources offered for several others (never the same on both sides). What it offers and a 10% fee on it leave its stores at once (it can't be posted without them); another player takes it from one of their villages at once, paying what is asked and getting what is offered, and the poster's village gets what was asked less 10%: all the fee falls on the poster (1000 wood for 500 iron: the poster pays 1100 wood and gets 450 iron, the taker pays 500 iron and gets 1000 wood). A Market keeps one open bounty, plus one every 3 levels above 1, each at most 500 × its level a side. A bounty can be called off at any time: the offer comes back, the fee does not. Posting is two steps (what you give, then what you want), with the total payment shown. Routes: POST /v1/villages/:id/bounties `{offer, want}`, POST /v1/bounties/:id/cancel, POST /v1/bounties/:id/take `{villageId}`; open bounties come with the world (`bounties`) and the live `caravans` message. Single player has no bounty board (the Market shows none in a solo world).
- **Caravans turned on the road:** a caravan on its way out can be turned back: it finishes the hex it is crossing and comes home along its road with what it carries. One carrying goods (not on a supply route) can instead be sent to another village or the Holy City vault. A caravan coming home can't be turned. Ambushes on its road are planned anew.
- **Builds called off:** a build in the queue (under way or waiting) can be cancelled for 80% of what it cost, 2% more per Elder's Hall level above 1 (`cancelRefund` in `data/buildings.json`); later levels of the same plot go with it, and the builds after it move up.
- **Svarog's Embers spent beyond the bridge:** the group's Embers have two more uses, so finding more than the bridge needs is never wasted. **Ember techs**: five of the mightiest techs (Academy level 5: Sun-Forged Steel, Kolovrat Wards, Rod's Abundance, Firebird Couriers, Svarog's Living Flame) take 1–3 Embers (`embers` in `data/research.json`), spent when the tech is started. **The Shrine** (`data/buildings.json` `shrine`, Elder's Hall 3, up to level 5): every level takes one Ember (`embers`, given back in full if the build is cancelled) and costs mostly grain, the offering. Once it stands, its village picks one god for it (POST /v1/villages/:id/deity `{deity}`; turning to another god later takes one Ember, `switchEmbers`; Perun, Svetovid, Veles, Mokosh, Svarog, Dazhbog, Stribog), and the god's effects times the Shrine's level add to the **player's** bonuses in all their villages (like research). Tearing the Shrine down ends the blessing.
- **Attack and defense as ranges** (`statSpread` in `data/battle.json`, 0.25): a unit's attack and defense are ranges around their listed value (13 reads 10–16). Each round of a battle every unit type of a side strikes with its attack times a roll within 1 ± statSpread, and every target type takes it on its defense times such a roll (this replaces the old ±10% variance per target). Cards, the train list and the almanac show the ranges; champions (heroes, generals) keep fixed numbers.
- **Danger before an assault** (client, `client/scripts/game/danger.gd`): where troops are picked for a camp or a guarded site (the send form, the hex panel, and each standing army offered to move there), a line tells how the fight would likely go: the assault is played 30 times with the server's battle rules (their copy in `client/scripts/rules/`) from what the player knows (the enemy's numbers; its make-up guessed from its front), and the share of wins and of each side's losses is put in a word and a colour: Crushing / Clear / Close / Pyrrhic victory, Close defeat, Defeat (a heroic victory at best), Crushing defeat. A site whose guardians nobody has seen says so instead. Heroes and generals are not counted.
- **Almanac: Enemies**: every enemy unit by front and tier, with its attack and defense ranges, health, speed and what it is strong against.
- **Ruin searches, limited** (`ruinSearch` in `data/scouting.json`): a search takes 2 to 6 scouts (`maxScouts`), and a player sends one at most every 12 game hours (`cooldownHours`, from when the last set out, over all their villages). Each member's view carries `ruinSearchReadyAt`; the search tab counts the rest down.
- **Tutorial skipped** (`skip` in `data/onboarding.json`; POST /v1/worlds/:id/onboarding/skip): every step and the finale count as done and claimed, and what was not yet claimed comes at once, 55% of it (`share`), with a Storehouse raised at level 3 on a free slot of the player's first village so it fits (with no slot free, a Storehouse standing lower is raised to level 3). The welcome card's *Skip the tutorial* does it and says what it gives.
- **Svarog's Embers are each player's own** (migration 068, `world_members.embers`): whoever's army finds one (a site, a lair, a raid) keeps it, and spends their own on the bridge (donating, the ritual torc), a Shrine's levels and god, and Ember techs (the member who starts the tech pays). The world's `embers` in views is everyone's together (what the bridge and lair rules look at); each member's view carries `embers`. The top bar shows the player's own count. Worlds from before had theirs shared out among the members.
- **Grain chosen for an army:** sending an army, the order may carry `grain`: how much it takes from the granary, at most what its troops can carry and what the granary holds (absent: all it can carry, down to the village's floor for armies, as standing orders and rallying troops still do). The send forms have a grain field with Max, how long that grain lasts and the most the troops can carry; the village's floor setting is gone from the Armies tab.
- **Nothing waits on a live message:** every command the server accepts is followed by a fresh read of the world (debounced), and the live connection sends a ping every 20 s, opening afresh after 50 s of silence.
- **Training called off:** a training batch in the queue (under way or waiting) can be cancelled (POST /v1/villages/:id/train/cancel `{index}`, its place among the batches not yet finished): those already trained stay, the rest are paid back in full (units that grow dearer at the price of the dearest bought, and the count drops), and the batches after it move up.
- **Ancient sites underfoot:** an army sent to hold a hex where an unsearched site lies searches it on arrival; one already standing on such a site (found there later) is told to search it with Explore (a move onto its own hex).
- **Quests called off:** a hero on a quest can call it off: it turns for home where it is (on the way there, back as far as it went; at the place, from there) and brings nothing back, with no XP and no wound. Once on the way home it can't. It can't be sent anywhere else.
- **Turning on the road:** an army marching or coming home can be given a new hex or village (Move, March into…) or, marching, be called home; it finishes the hex it is crossing, then takes the new road, at no cost. The road it came by stays, so a road home still runs back along it. Everything in it turns with it: scouts, settlers, its hero and general. One in a battle can't be turned.
- **The army sheet:** tapping an army on the map (or *View* in a list) opens its own sheet: where it is, each kind of troop with what it eats and how long it carries food, its grain (a gauge, what it eats a game hour, how long it lasts), its **fatigue** (from hunger alone: fed, hungry and slower, starving and losing men, a gauge to the day it is lost), the store where it stands, and its orders. *Move* then a tapped hex (or village) sends it there; while the map waits for that tap (or for where a caravan goes), the sheet shrinks to one line with *Cancel*, leaving the map room. Forts show their grain as a gauge on the map.

- **Fort tiers** (`data/forts.json`, `sim/forts.ts`): a fort's Keep has four levels, its tiers: **Camp, Fort, Fortress, Castle**. A new fort is a Camp: no walls, but all its inner buildings: the Militia Garrison (its defenders), the Shooting Range (+4% archer attack a level), the Granary (its grain, 3000 at level 1), the Blacksmith (+2% attack and defense a level) and the Caravan Yard (+10% load for caravans bringing it grain a level), the Range and Blacksmith counting only in the fort's battles. Each tier after the Camp opens one more wall ring and raises the level cap of every other building (3/5/8/10) and the Keep's zone (1–4 hexes). Supply points (bare grain stores) are gone: a Camp does their work, and the old ones are gone (`migrations/113_fort_tiers.sql`).
- An army that arrives at or stands on a fort **fills up from its grain** as it would in a village: on arrival, when its own grain runs out, or when told to take on grain. A standing army there can also **leave grain** from its own supply.
- **Shipyards** (a daily event) are struck by raiders every 2 game hours while their boat is built; burned 3 times, the boatwrights give up and the event fails (`maxBurns`).
- **Forts keep their grain** behind their walls (until bandits take an abandoned one).
- **Supply routes** are a standing order: "keep this fort stocked to N grain from this village". Every check, it sends the grain missing (counting what is already on the way, at least `orders.supplyMinLoad`) with the caravans at home; what doesn't fit when they arrive comes back.

---

## 7. Threats

### 7.1 Enemy factions
| Front | Faction | Flavor | Signature behaviour |
|---|---|---|---|
| South (+ West at 3+ players) | **Order of the One Throne** (fictional zealots) | Disciplined heavy infantry, crossbows, inquisitors, siege | Prefers razing shrines/villages. Inquisitors damage Sanctity. |
| East (2+ players) | **Nomad horde** | Fast horse archers, raiders | Prefers raiding. Targets caravans and outposts. High mobility. |
| North (always) | **Monster rampages** | Beasts and creatures from Slavic folklore (wolves, likho, leshy-touched beasts, upyri) | Erratic targeting. Spawn lairs. Strong at night. |

The Order is a fictional faction with its own symbols. No real denomination, scripture or real-world religious iconography is used.

### 7.2 Wave schedule (Q13, Q32, Q33)
- **First 5 days: grace period.** Only camps, lairs and wandering monsters. Guided quest chain runs during the first 48 h.
- **From day 6:** one wave **every day** *(tunable)*, fronts drawn by season, escalating by how long they have been coming (1.068× a day, enemy tiers from day 8, 15 and 25 of the hordes, the first 5 waves only raid on Baron).
- **Rising pressure** (`waves.json` pressure): the gap between hordes shrinks day by day; two set out together from the run's day 14, three from day 22, four (the most) from day 28, each from another front while one is left. Every bridge stage standing turns that clock back 4 days, so building the bridge buys time.
- **Public schedule:** front, ETA and a rough threat level. Shown on the map and in the timeline.
- **Quiet hours:** no wave arrivals or battle starts inside the group's quiet window. Anything due inside it shifts to its end.
- **Soft deadline:** waves keep escalating and coming faster, so a slow group faces rising pressure but is never cut off by a timer.
- **World speed** 1× / 2× scales all timers.

### 7.3 Horde AI (Q12, Q17, Q19)
1. **Spawn** in the front's spawn zone with its composition, stance and commander.
2. **Target selection:** the nearest settlement, weighted by **fear** (fortified positions that beat previous hordes are avoided; fear decays over several waves). Holy City is always a valid target.
3. **Pathing:** A* on the hex graph with terrain cost + fear cost. **Attacks outposts within 1 hex** of the route.
4. **At a target:** decide **raid or raze** by reasoning, not by a fixed chance:
   - Inputs: own remaining strength, defenders and garrisons nearby (and their reinforce range), loot available, time left on the rampage clock, faction personality.
   - **Raid:** quicker, less damage, steals resources, **reinforces the horde** (recruits/loot → strength).
   - **Raze:** slower, destroys the village into a ruin, leaves the horde exposed for longer.
5. **End conditions:** wiped out; reaches the Holy City and fights there (Sanctity damage if it wins); **rampage clock** (12–24 h *(tunable)*) runs out → survivors become a **bandit camp** at their last position.
6. **Difficulty presets** change how smart these decisions are (Baron ≈ greedy and simple, Duke ≈ looks ahead at reinforcements and fear).

### 7.4 Scouting (Q13)
- Scouts are a **consumable** unit sent toward a front, a horde, a camp or an ancient site.
- Report precision scales with the number of scouts that survive:
  - Few: "~200, mostly cavalry, aggressive".
  - Many: the exact roster, stance, commander and planned target.
- Dangerous fronts kill some scouts. Severian-style clans (Rod Sokola) lose fewer.
- Scouts also **explore ancient sites and borderlands** (see §8).

### 7.5 Bandit camps & monster lairs (Q29)
- **Spawn at the end of each wave**, on unclaimed hexes, weighted toward lanes and fronts. This gives the group a window to clear them before the next wave.
- Also created by: horde survivors (rampage clock) and abandoned forts.
- An **uncleared** camp/lair **adds units to the next wave on its nearest front** and grows slowly over time.
- Capped number of active camps/lairs per world *(tunable)*.
- **Clearing** gives loot: resources, sometimes gear, sometimes Svarog's Ember (lairs).

### 7.5b Raids beyond the map's edge
- **Enemy lands** beyond the edge are real hexes with each front's settlements, war bands and scouts ([docs/mechanics/18-enemy-lands.md](docs/mechanics/18-enemy-lands.md)); a raid marches a road through them. Still planned: sieging and sacking their places, muster grounds and the enemy's gods ([docs/enemy-lands.md](docs/enemy-lands.md)).
- A village's **Raid** tab sends an army against one of the world's fronts: it marches to the edge of the map on that side (the nearest hex of the last ring there) and goes into the enemy's lands (`data/raids.json`).
- It fights a battle on each of 1 to 3 **fields** (picked when sending), one every 3 game hours, then **besieges the front's stronghold**: the North's Monster Lair, the East's Nomad Encampment, the South's Fortress of the Order, the West's Templar Keep. Each front has three fields whose ground favours one side or the other (e.g. the Open Steppe the nomads' attack, the Kurgan Ridge ours); the stronghold's defenders are 1.8× as many and fight behind walls (+40% defense, defensive stance). Enemies grow with each stage and with the waves so far.
- A battle won brings resources per enemy killed (the front's loot factor), and the stronghold's stores when it falls, as much as the army can carry (30 per soldier, 400 per military caravan). The **North** gives only 30% of that, but every battle won there has a chance at hero gear, a lore scroll (rare research) or a Svarog's Ember, three times as likely at the Monster Lair.
- Every battle won makes that front hate the more (+5%, +15% more for sacking the stronghold; see **Front hatred** below). A battle lost turns the raid home with what it carries; it can be called home any time.
- The army eats its own grain all the way, from the granary and its wagons, and each battle it wins refills a quarter of its full supply from the enemy's stores (half for the stronghold); the tab shows what it can carry and how long its grain lasts against the hours beyond the edge. The army sheet tells each battle, finds and loot; battle reports show raid battles.
- **Strike a gathering horde** (the Raid tab's other mode, `strike` in `data/raids.json`, POST `/v1/villages/:id/strike`): an army marches to the edge on a scheduled horde's side and at once attacks its **Horde Encampment**, whose defenders fight behind walls like a stronghold. Only the share gathered by then fights: all of it at the hour it sets out, down to 35% when struck 24 game hours or more before. The troops killed are gone from the horde for good (a horde wiped out is replaced by the next one announced). Win or lose, the front's hatred rises by +60%; the army comes home after the one battle.
- **The Raid tab** lays its choices out one under another, each with a line above it: what a raid or a strike means, each front's faction, stronghold, loot and hatred now, how many battles and hours each depth takes and how much hatred it can stir up, and each gathering horde's threat, time left, share gathered and its front's hatred.
- **Harass** only goes where a horde is: at a village where a battle is under way or a horde marches on it; a quiet friendly village is refused, and the send-troops sheet doesn't offer it there.
- **Front hatred** (`hatred` in `data/horde.json`, the world's `hatred` by front, migration 058): hatred belongs to a side, not to one horde. Hero ambushes, harassing strikes, raid battles, strikes on gathering hordes and map events left undone all add to their front's hatred. Each time a horde of that front sets out it takes all of it (+X% attack and defense, and that many more camps when it is over), and the front's hatred is drained back to 0. Each time a front's hatred passes another whole 100%, its next horde yet to set out sends a band of 10% of its troops at the nearest village. The horde panel shows a gathering horde's front hatred, and a marching horde the hatred it took.

### 7.6 Difficulty (Q28)
- Wave strength = f(**group power**, player count, bridge stage, wave index, preset), with a **floor** per preset so waves never become trivial.
- Group power counts villages, total army strength and bridge progress. This stops unlimited expansion from out-growing the threat.
- **The horde floor:** no horde comes weaker than (players ÷ 2, at least 1) × the average player's military power, nor than the strongest horde lifted so before; a hatred band at least one player's. This makes the group fight together.
- Presets: **Baron, Viscount, Count, Marquess, Duke** (hereditary titles, easiest first). Every title faces the same horde numbers (the Baron's); a higher one makes the enemy stronger instead: horde troops' attack and defense, dark blessings on each horde, less time between hordes, stronger enemy lands' garrisons, sallies and patrols. Each also changes the camp spawn rate and the AI's smartness.

---

## 8. Exploration, Research & Lore

### 8.1 Ancient sites (Q21)
- Kurgans, sunken shrines, old hillforts, stone idols, frozen ruins.
- Scouts (and later armies with a hero) explore them over real time.
- Outcomes: **hero gear**, resources, **Svarog's Ember**, **lore scrolls**, bridge quest items, or a guardian fight.
- **Scout kinds:** the Scout Lodge trains **pathfinders** from level 3 (faster, caught half as often, worth two scouts) and **assassins** from level 6 (caught 35% as often, worth three, and each that reaches a horde has a 10% chance to kill its leader, who dies as if beaten: the horde fights on without them and a new leader rises later). Scouts of every kind go out together at the pace of the slowest; a report's tier follows the survivors' worth (`scouting` in `data/units.json`). **Scouts never fight:** they march with any army (alone only to explore a site, where they count its guardians and turn back), stand aside in every battle and give the army +2% attack and defense per point of their worth, at most +10% (`intel` in `data/scouting.json`); left without fighters they ride home.
- **Searching a site** takes its kind's hours, faster the more units search: divided by 1 + 5% for every unit beyond the first, never under a quarter; an army with no scouts takes 3× as long. Scouts along also find extra resources besides the site's find: 10% of its loot per scout, at most 50% (`search` in `data/sites.json`). The army panel shows how far along it is. An army moved onto an ancient site nobody has searched explores it (fighting its guardians first), and one moved onto a camp storms it.
- **Searching for ruins:** a village with a Scout Lodge sends 2–20 scouts to search the land up to 5 hexes around it for 3 game hours (`ruinSearch` in `data/scouting.json`). When they are back they have found a forgotten ruin with a 15% chance per scout (at most 90%): a new site on free ground that suits a kind of site, at least 3 hexes from other sites, guarded like any other. The owner hears either way.

### 8.2 Research (Q26)
- **The group's tech tree** of 51 techs researched in the Academy, in branches: Economy, Military, Fortification, Scouting, Faith. Research is shared: every finished tech helps every village of every member. One tech at a time for the group: a member whose village has a high enough Academy begins it, paying its research from the group's pool (every member's Academies), and then any member sends its resources from any village ("Send what it needs"), as for the shipyard and the bridge; once it is all paid the scholars set to work. Techs cost three times what a player's own did, and twice the research.
- **Lore scrolls** from sites unlock rare techs or grant **group-wide** boosts.
- A shared tree makes the group pool its scholars and stores rather than research the same techs four times.

---

## 9. Clans (Q24)

Each player picks a clan (**Rod**) when joining a world. Duplicates are allowed. Each clan has **some** of: best resource, unique unit, unique building, bonus, weakness. Perks live in data files.

Names are animals in Interslavic. **(to verify: spelling/declension with an Interslavic reference)**

| Clan | Animal | Best at | Weakness | Unique |
|---|---|---|---|---|
| **Rod Jelena** | Stag | Grain, fast village growth | Weak cavalry | **Granary-Temple** (building) |
| **Rod Rysa** | Lynx | Wood, ambush bonus | Slower research | **Forest Archer** (unit) |
| **Rod Medvěda** | Bear | Iron, fortifications | Slower expansion | **Stone Redoubt** (building) |
| **Rod Bobra** | Beaver | Caravan speed and capacity | Weaker fortifications | **River Barge** (unit) |
| **Rod Sokola** | Falcon | Cavalry, scouts (fewer scout losses) | Costlier walls | **Border Rider** (unit) |
| **Rod Volka** | Wolf | Stone, cold resistance (north/ice) | Weaker grain | **Longhouse Hall** (building) |

---

## 10. The Kalinov Bridge — Win Condition (Q27)

- The Kalinov Bridge already crosses the Smorodina from Nav to Yav, and the hordes come over it. The group extends it from Yav to **Prav**: joined to the realm of the gods, the bridge is closed to Nav for good.
- Built in the Holy City in **5 stages**.
- Each stage needs a **large shared resource cost** (donations) plus its **story quest**, which raises its own place or host when the stage opens (`questPlaces` in `data/bridge.json`):
  - **The Builders' Rune** (Foundation Stones): explore the Builders' Barrow, a quest ruin 5–8 hexes from the Holy City, deep in guardians.
  - **The Den under the Sacred Oaks** (Oak Piers): clear a quest lair of the North, 5–8 hexes out, much bigger than a common lair.
  - **Beat the Smith-Breakers** (Iron Span): a quest army of its own, apart from the hordes, sets out 3 game hours after the stage opens and marches on the Holy City; scattered or victorious instead of beaten, another comes 12 game hours later.
  - **The Eye of Veles** (Guardian Rails): an army raids the North to its full depth and sacks its stronghold.
  - **The ritual torc** (Ritual Arch): forged from a Svarog's Ember.
- **Raids on the builders:** while a stage is raised, a small horde (5 + 2 a stage) sets out 1 hour later against each of the group's villages, the fronts taking them in turn; each goes for its own village, and only after striking it for the nearest one it hasn't struck (`constructionRaids`).
- Bridge progress increases wave difficulty (it is part of group power).
- **Every stage that stands rewards the group** (`reward` in `data/bridge.json`): each member gets resources in their first village (400/400/400/200 for the first stage, rising to 1000/1000/1000/500 for the fourth) and a **blessing** on all their villages for the rest of the run: +10% production (Foundation Stones), −20% build time, +10% defense, +10% attack. The bridge sheet shows what the open stage brings, so building it early pays.
- **Stage 5 → Ritual Night:** all active fronts attack at once (respecting quiet hours). Surviving it with Sanctity above 0 **wins the run**.
- **Loss:** Sanctity reaches 0.

---

## 11. Player Experience

### 11.1 The check-in loop (2–5 minutes)
1. Open the app → **home dashboard**: next wave ETA and front, battles in progress, finished builds, teammate requests.
2. Refill queues, adjust standing orders, send scouts or caravans, answer a teammate.
3. Close the app. The server does the rest.

### 11.2 Queues & standing orders (Q23)
- **Order queue limit per village** = a number of orders (not a time span) that grows with village size *(tunable: e.g. 3 → 8)*.
  - **Training queue:** 1 batch, plus 1 for every 5 levels of the Barracks, the Shooting Range and the Stables (`trainingSlotBuildings` and `buildingLevelsPerTrainingSlot` in `data/units.json`).
  - **Standing orders** (repeat training, rebuilding outposts, surplus to the vault, supply routes): 3 per village, plus 1 for every 3 Elder's Hall levels (`maxPerVillage` and `hallLevelsPerOrder` in `data/orders.json`).
- **Standing orders:** repeat training, auto-rebuild after raid/raze, reinforcement rules, auto-caravan surplus to the vault above a threshold, supply routes that keep a fort stocked with grain.

### 11.3 Notifications (Q23)
- **Push only for:** wave arriving within 6 h, a village/outpost under attack, big build finished, teammate request/delegation.
- Everything else goes into **one daily digest**.
- Respect the device's and the group's quiet hours.
- **Topics:** players switch pushes off by topic in Settings (hordes, battles, outposts, buildings, the bridge and the wilds, the digest; `topics` in data/notifications.json). The phone asks for permission once; the first answer turns every topic on (allowed) or off (denied).

### 11.4 Delegation
- A player can grant a teammate temporary control (e.g. 1–7 days). The delegate's actions are logged and visible.

### 11.5 Onboarding (Q38)
- **Guided quest chain** in the first 48 h: build → queue → claim an outpost → scout → clear the first camp → gift a teammate.
- **Later chains**, each opening when the one before is over: *Hold the line* (walls → scout a horde → beat it at home → hold a road → a fortification tech) and *Grow the realm* (a second village → Timber Framing → a raid → the bridge → a forge).
- **Almanac:** in-game reference for every system, unit, stance matchup and clan.

### 11.6 Accessibility & languages (Q39)
- Translation support from day one (Godot translation files, string keys only, no hard-coded text).
- **Launch languages: English, Serbian (Latin script only).** Community translations later.
- Colorblind-safe threat colors **plus icons**. Adjustable text size. Large tap targets.

### 11.7 Art & UI (Q31)
- Godot 2D in the look of **modern grand strategy games** (Civilization VI, Old World, Crusader Kings III): a painterly, naturally coloured map with light and texture, and a quiet interface of dark slate panels, gold accents, Cinzel and Inter (`docs/art-style.md`). Hex tiles and buildings as sprites. (The first pass was flat Kingdom Rush-style art; replaced in M5 step 7.)
- Slavic ornament (embroidery patterns, carved-wood motifs) in UI frames.
- Muted earth palette, bright accents only for threats and actions.
- Placeholder (stock / AI-assisted) art until M5. Until then the UI stays minimal (code-built panels, flat hexes) so the rules can be built and tested first; the **UI design and art pass** (M5) replaces it before launch.
- Portrait-first phone layout. Map pan/zoom with one-finger drag and pinch.
- **Map art:** neighbouring tiles of the same kind merge into one shape (a big forest, a mountain range, a lake) instead of separate hexes; rivers wind along hex edges, with bridges where they can be crossed.
- **Settlements** look different at each level; **banners** show the owner. **Outlines** tell sides apart at a glance: green for yours, blue for allies' units and settlements, red for enemies.
- **Village interior and its resource fields** look and work like Travian's.
- **Battle screen:** a play-by-play of each round with narrative explanations, over a 2D top-down view of the battlefield: units as squares with unit icons, neighbouring squares of the same kind grouped into a squad with one big icon over the whole group.
  - Look: a parchment campaign map like [`docs/reference/battle-map.jpg`](docs/reference/battle-map.jpg) (the Battle of Hastings): shaded hills and ground, roads, rivers and marsh, place names; each side's units as rectangles in its colour with a military-map style symbol for the unit kind, drawn in lines; a label over each group ("Archers", "Bretons"); the leader (a hero, or the horde's chief) as a marker of their own behind the lines.

### 11.8 Support & server costs (Q6, Q37)
- **No ads, no in-app purchases, no speed-ups.**
- "Buy me a coffee" button → external donation page (Ko-fi / Buy Me a Coffee).
- **Server cost slider:** shows this month's server costs vs donations received. Any surplus carries over to the next month. The data comes from a small JSON file the developer updates by hand each month.

---

## 12. Technical Architecture

### 12.1 Overview
```
┌───────────────────────┐   HTTPS (commands)    ┌──────────────────────────┐
│ Godot 4 client        │ ────────────────────▶ │ API (Node + TypeScript)  │
│ (Android first)       │ ◀──────────────────── │  - auth, validation      │
│  - hex map, UI        │   WebSocket (state)   │  - command handlers      │
│  - timers countdown   │                       ├──────────────────────────┤
│  - translations       │ ◀── FCM push ──────── │ Scheduler workers        │
└───────────────────────┘                       │  - one writer per world  │
                                                │  - due-event processing  │
          shared /data/*.json  ◀──────────────▶ ├──────────────────────────┤
          (units, buildings, clans, costs)      │ PostgreSQL               │
                                                └──────────────────────────┘
```

### 12.2 Simulation model (Q34)
- **Server-authoritative.** The client never computes outcomes; it only shows state and counts down timers.
- **Event scheduler:** every timed thing (build done, march arrives, battle round, wave spawn, camp spawn) is a row in `scheduled_events` with `world_id`, `due_at`, `type`, `payload`.
- **One writer per world:** a worker claims a world (Postgres advisory lock / `SELECT … FOR UPDATE SKIP LOCKED`) and processes its due events in order. No race conditions inside a world.
- **Lazy resources:** each village stores `amount`, `rate`, `last_updated_at`. The current amount is computed when read; it is written back only when the rate changes or resources are spent.
- **Determinism:** randomness comes from a seeded RNG per world/battle, so runs are reproducible for tests and bug reports.
- **Quiet-hours shifter:** a single function that maps a due time to the next allowed time. All wave/battle-start scheduling goes through it.
- **Commands** are validated against current state (costs, ownership, queue limits, delegation) inside the world's transaction.

### 12.3 Data model (initial outline)
- `accounts`, `auth_identities`
- `worlds` (seed, difficulty, speed, quiet hours, status, active fronts)
- `world_members` (account, clan, hero, delegation)
- `hexes` (world, q, r, terrain, owner, feature)
- `villages`, `village_buildings`, `village_queues`, `standing_orders`
- `outposts`, `forts`, `camps`, `ancient_sites`
- `armies` (owner, location, stance, setup, answer toggle, post, quarters), `army_units`
- `heroes`, `hero_items`, `research`
- `caravans`, `vault`
- `hordes` (front, composition, stance, target, rampage clock), `fear_map`
- `battles`, `battle_rounds`, `battle_reports`
- `scout_reports`
- `bridge_progress`, `quests`
- `scheduled_events`
- `notifications`, `digests`
- `telemetry_events`

### 12.4 Shared game data
- `/data/*.json`: units, buildings, clans, techs, terrain, stances, setups, factions, difficulty presets, bridge stages, quests, loot tables.
- Edited through a spreadsheet → exported to JSON → validated by a JSON schema in CI.
- The server loads it at startup. The client bundles it for display (names, icons, costs), and the server is always the source of truth.
- Balance changes need no client update when only numbers change (the server sends the current data version).

### 12.5 Protocol & trust (Q35)
- **Commands:** HTTPS + JSON, idempotency keys so retries on flaky mobile networks are safe.
- **State:** WebSocket push of world diffs. Full resync on reconnect.
- **Push notifications:** Firebase Cloud Messaging.
- **Anti-cheat:** server validation of every command + rate limits. Nothing heavier (no PvP, no money).

### 12.6 Accounts (Q36)
- Google (Play Games) sign-in, email sign-in, guest accounts upgradable later.
- Minimal personal data. Account deletion. Privacy policy. GDPR basics.

### 12.7 Hosting & ops (Q37)
- One small VPS (Hetzner, ~€5–10/month), Docker Compose: API, worker(s), Postgres, reverse proxy with TLS ([docs/production.md](docs/production.md)).
- Off-site daily database backups.
- Basic monitoring: uptime check, error logging, disk/CPU alerts.

### 12.8 Repository layout (proposed)
```
/PLAN.md
/data/                 shared game data (JSON) + JSON schemas
/server/               Node + TypeScript
  /src/api/            HTTP + WebSocket
  /src/sim/            pure simulation: formulas, battle, horde AI, mapgen
  /src/scheduler/      event processing, world locks
  /src/db/             migrations, queries
  /test/
/tools/
  /runsim/             headless full-run bot simulator
  /balance/            spreadsheet → JSON export
/client/               Godot 4 project
  /scenes/  /scripts/  /assets/  /i18n/
/ops/                  docker-compose, backup scripts
/site/costs.json       server cost / donations / surplus data
```

The `server/src/sim` module is pure (no I/O, no clock): it takes state + data + seed and returns new state + events. That keeps it unit-testable and lets the headless simulator reuse it directly.

---

## 13. Testing & Balance (Q40)

- **Unit tests** on `sim/`: formulas, battle rounds, stance matchups, raid/raze decisions, quiet-hours shifting, lazy resources, mapgen validation.
- **Headless full-run simulator** (`tools/runsim`): runs a complete world at accelerated time with scripted bots:
  - *Turtle* (few villages, heavy defense)
  - *Expander* (many villages, thin defense)
  - *Balanced*
  - Run across player counts (1–6) and presets. **Target:** waves beatable but tense; Normal win rate ~60–75% for the balanced bot group *(tunable target)*.
- **Data validation** in CI: JSON schemas, cross-references (a unit's building exists, etc.).
- **Light telemetry:** run start/end, outcome, cause of loss, stage reached, wave results. No personal data.

---

## 14. Roadmap (Q41)

| Milestone | Goal | Contents |
|---|---|---|
| **M0 — Tech spike** (~2 weeks) | Prove the stack | Godot hex map with pan/zoom on an Android device. Server scheduler prototype (events, one writer per world, lazy resources). |
| **M1 — Vertical slice** | One playable loop for 2 players | One village each, small map, 4 basic resources, build/train queue, one front (North), public schedule, scouting, basic battle with stances, battle report, WebSocket updates. |
| **M2 — Full economy** | The "builder" game | Village interior view, outposts, caravans, vault, expansion with settlers/upkeep, research tree, heroes, standing orders, queue limits, push notifications + digest. |
| **M3 — Full threat** | The "defender" game | All four fronts + per-group-size rules, the three factions, horde AI (fear, raid/raze reasoning, rampage clock), camps & lairs, field setups, reinforcements with pincer/hit-and-run, ruins & refugee camps, quiet hours. |
| **M4 — Endgame & identity** | A complete run | Kalinov Bridge stages + quests, Ritual Night, clans, ancient sites, gear, lore scrolls, difficulty presets, world speed, delegation, onboarding quest chain, almanac. Headless simulator + first balance pass. |
| **M5 — Beta** | Ready for friends | **2-player playtest** (moved from M1), closed test, balance passes, English + Serbian (Latin) localization, accessibility pass, final-ish art, donation button + cost slider, privacy policy, backups/monitoring. |
| **M6 — Launch** | Play Store | Android release. iOS and desktop afterwards. |

### Status

M0 to M4 are done, and M5 up to its closed test: every step each milestone
was broken into, and what it built, is listed in
[docs/history.md](docs/history.md) (code comments cite them as "M5 step 17"
and the like). How the game plays now is in [docs/mechanics](docs/mechanics/README.md).
Still to do: the closed test (friends play a full run and we fix what they
find), then M6.

---

## 15. Open Items / To Verify

- **All numbers marked *(tunable)*** are first guesses to be set by the headless simulator.
- **Order of the One Throne** visual identity and art for the folklore roster: to design with the art pass (the rosters themselves are in `data/enemies.json`).
- **Game title:** "Slavian" is the working title.
