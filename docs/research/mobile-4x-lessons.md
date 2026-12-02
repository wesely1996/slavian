# Lessons from mobile 4X, and what they mean for Slavian

Research notes, December 2026. They start from David Chung's
[*10+ Lessons from the History of Mobile 4X Strategy*](https://www.gamedeveloper.com/business/10-lessons-from-the-history-of-mobile-4x-strategy)
(Game Developer, May 2020). Other analyses of the genre are compared with it,
and the points they agree on are kept. Each point ends with what it means
for Slavian, checked against the current design (`PLAN.md`,
`docs/mechanics/`, the server code) and the backlog in
[`docs/improvements.md`](../improvements.md).

This page is a backlog of ideas, not settled design.

## How to read this

Mobile 4X is a free-to-play, PvP-first, whale-funded genre. Slavian is
almost the opposite:

- it is cooperative PvE, with PvP only in opt-in worlds;
- groups are small and invite-only, 1–6 friends;
- each run is about six weeks long and ends in a win or a loss;
- it has **no monetization**.

So every lesson was put through one filter: *does it hold because of how
people play, or only because of how the genre makes money?* Only the first
kind carries over. The second kind is listed at the end
([What does not carry over](#what-does-not-carry-over)) so it isn't
re-imported by accident.

Each finding has:

- **Evidence**: which sources say it, and how strong they are.
- **Slavian today**: what already covers it, with links.
- **Do**: concrete changes, sized S (hours), M (a day or two) or L (a week or
  more), cross-referenced to `improvements.md` where an item already exists.

---

## The source article

Despite its title, Chung's article has no numbered list. It is a history of
seven games, with lessons drawn along the way:

| Game (year) | What it taught |
|---|---|
| Kingdom Conquest (2010) | Its seasons reset progress after a few months, and players spent less once they knew everything would be wiped. |
| Kingdoms of Camelot (2012) | Shallow heroes and research. Several cities to run were "frankly tedious". Selling troops directly bypassed the game's own balance, and a pay-to-win "death spiral" emptied its servers. |
| Game of War (2013) | Real heroes with skill trees, marches you can see on the map, useful PvE, and end-game goals (Wonders, server-against-server wars). Live ops then inflated the economy and made old content worthless. |
| Clash of Kings / March of Empires (2014–15) | Both tried clan territory. Clash of Kings got it right and March of Empires didn't: "it isn't sufficient to just try something new". |
| Lords Mobile (2016) | A gentler start, better UX and a friendlier art style brought "hundreds of millions" of downloads. The core game barely moved. |
| Rise of Kingdoms (2018) | Battles that last over time with reinforcements, armies that can be redirected or intercepted mid-march, and terrain chokepoints. |

The deeper look at Rise of Kingdoms adds four points:

- **Forgiving losses keep players.** Wounded troops recover, and interception
  protects small players from big ones. Being wiped out is rare, and early
  harassment, the main cause of early quitting, mostly goes away.
- **A generous free path.** Members of a good clan reach almost everything
  without paying, at some cost in revenue.
- **Long peace kills interest.** When server wars end in agreed splits, the
  "months worth of peace" that follow are "anti-climactic" and give players a
  reason to leave.
- **Cost is rising.** Development costs keep climbing, which squeezes out
  small studios.

## Other sources

| Source | Kind | Date |
|---|---|---|
| [Google Play podcast: *Succeeding in 4X strategy games*](https://developer.android.com/static/podcasts/apps-games-insights/transcripts/succeeding-in-4x-strategy-games.pdf) (David Eckelberry, GM of Star Trek Fleet Command; Howard Chen, Google Play) | Practitioner interview | 2020 |
| [PocketGamer.biz: *Finding success in 4X strategy games*](https://www.pocketgamer.biz/finding-success-in-4x-strategy-games/) | Google Play whitepaper preview (sponsored) | Jan 2021 |
| [GameRefinery: *What drives success in 4X/SLG games*, part 1](https://www.gamerefinery.com/what-drives-success-in-4x-strategy-slg-games-part-1/) and [part 2](https://www.gamerefinery.com/what-drives-success-in-4x-strategy-slg-games-part-2) | Market analysis, US iOS | Aug 2021 |
| [Naavik: *The 4X evolution of Century Games*](https://naavik.co/deep-dives/four-x-evolution-2/) (Whiteout Survival) | Deep dive | Mar 2024 |
| [Naavik: *Why Last War is winning the 4X game*](https://naavik.co/digest/how-last-war-is-winning-the-4x-game/) | Analysis, Sensor Tower data | Jan 2025 |
| [GamesBeat: *Two paths to success in 4X strategy games*](https://gamesbeat.com/two-paths-to-success-in-4x-strategy-games-as-monetization-models-divide-the-genre/) (AppMagic research) | News on market research | Nov 2025 |
| [Deconstructing Machine Zone's success, part 2: design](https://www.pocketgamer.biz/the-secrets-of-machine-zones-success-part-two-design) (Anil Das-Gupta) | Designer's teardown of Game of War | Aug 2017 |
| [Raph Koster: *What drives retention*](https://www.gamedeveloper.com/business/what-drives-retention) | Designer essay | Jan 2019 |
| [Bart Stewart: *Five suggestions for 4X fun*](https://www.gamedeveloper.com/design/five-suggestions-for-4x-fun) | Designer essay (PC 4X) | May 2017 |
| [Soren Johnson: *Asynchronicity in game design*](https://www.gamedeveloper.com/game-platforms/analysis-asynchronicity-in-game-design) | Designer essay | 2009 |
| [Ron Carmel: *Quality of life in Subterfuge*](https://www.gamedeveloper.com/design/quality-of-life-in-subterfuge) | Developer blog (async strategy) | Nov 2014 |
| Seasonal wipes in [Once Human](https://www.pcgamer.com/games/survival-crafting/once-human-season-reset), [Marathon](https://www.destructoid.com/marathon-seasonal-resets-wipes-explained/) and [Path of Exile 2](https://game-wisdom.com/?p=33489) | Press and commentary | 2024–26 |

Caveats: the numbers come from the sources' own data providers (Sensor Tower,
data.ai, AppMagic, Google Play) and could not be checked. The Google and
PocketGamer pieces are sponsored. The 2021 data comes from before the
current wave of hybrid-casual games.

---

## Part 1 — What the sources agree on

### 1. Social ties are what keep players

**Evidence (strong: 7 sources).**

- Eckelberry: alliances are "the glue and the retention fabric". Players
  stay for the network of friends they build, because "you cannot create
  content faster than your players will consume" it.
- Koster calls social groups "the primary glue in games".
- GameRefinery and Das-Gupta describe the mechanics of alliances: helping
  each other's timers, gifts, shared tech, and roles that emerge (bankers,
  scouts, decoys).
- Naavik calls Whiteout Survival's **Help** button (a teammate taps to speed
  up your timer) the strongest driver of a sense of playing together.
- Google's data: 80–90% of strategy players play only one strategy game a
  month, because "all of your friends … are all in this group".

**Slavian today.** The game is built on this:

- groups of friends, invite only;
- a shared vault, shared research and a shared Kalinov Bridge;
- chat, gifting, the bounty board and delegation;
- a "gift a teammate" quest in the getting-started chain.

What's missing is the *small, frequent, two-way* gesture. Most co-op actions
are big (send a caravan, send an army), so in a 2–5 minute check-in friends
may not touch each other's game at all.

**Do.**

- **Help (S–M).** On a teammate's village card or in the group feed, one tap
  takes a little off a build or training timer they started: a few percent,
  limited per day, with the helper's name on it. The two-way rhythm of
  *asking* and *helping* is the core social loop all of these games share,
  and it costs one tap.
- **Group feed (S).** One line per notable thing a teammate did ("Ana raised
  Walls 5 in Podgora", "Marko cleared a lair"), so friends see each other
  playing even when they're never online together. It could feed the
  digest.
- Already in the backlog, and worth moving up: **pings on the map** and a
  **shared plan board** (§3.6), and **joint attacks** (§3.3).
- **Solo** has none of this. **AI allies in solo** (§3.7) are the only way
  to teach the social game there.

### 2. Early losses are the biggest cause of early quitting

**Evidence (strong: 6 sources).**

- Chung: Rise of Kingdoms' forgiveness "practically eliminates" the
  harassment that drives early quitting.
- Chen (Google): in older games "you'll wake up in the morning and see your
  bases completely gone. That's very punitive". Stability matters "at least
  in the early game".
- The Google whitepaper preview says losing progress "can feel punitive" to
  newcomers.
- ThinkingData: players who fall far behind between day 7 and day 30 "feel
  helpless and churn".
- Das-Gupta: new players far behind the rest is a known cause of churn.
- Eckelberry adds the limit: make the early game too soft and you hide the
  genre's real complexity.

**Slavian today.** A good fit already:

- the pillar *setbacks, not eliminations*, with refugee camps;
- a 5-day grace period;
- raid-only waves at the easy titles (Baron 5, Viscount 3);
- ruins rebuild at 40%;
- quiet hours stop night attacks.

There are two gaps:

- **At Count and above there are no raid-only waves.** The first horde can
  burn a player's *only* village in the first week.
- **A late joiner starts from scratch.** `joinWorldCommand` founds one fresh
  village into a run whose hordes are already sized to the group's growth.
  That is exactly the helpless, far-behind player that ThinkingData and
  Das-Gupta describe.

**Do.**

- **First-village protection at every title (S).** A player's first village
  can't be razed by any of their first N hordes (N = 1–2), only plundered.
  The raid-only setting stays as the extra grace on top.
- **Catch-up for late joiners (M,** already §3.1**).** Start them with
  stores, Hall level and a garrison scaled to the group's average, and keep
  the first hordes off them for a few days. It matters more now that pressure
  rises to 4 hordes at a time from day 28: someone joining in week 3 meets
  the steepest part of the curve with nothing.
- **Make losses feel recoverable (S).** The battle report or push for a
  razed village should say what is left (the ruin, the rebuild price, the
  refugee camp) and offer **Rebuild** in one tap. The **offline summary**
  (§3.1) is the place to show it.

### 3. The learning curve is the genre's churn problem; teach in layers

**Evidence (strong: 6 sources).**

- Google: 4X has "one of the highest churn rates of any genre" because of
  its learning curve. Day-30 retention is "significantly worse" than in
  casual games, but players still there at two weeks stay for months.
- Eckelberry: teach through the world's own characters ("Kirk and Spock …
  telling you what you need to know"), but don't hide the complexity.
- Naavik: Whiteout Survival keeps the world map *locked* for its first ~90
  minutes and introduces its systems one at a time.
- An older Travian critique: good games ease players in over about 30 hours.
- Lords Mobile's gentler onboarding and friendlier art beat its
  predecessors' audience.
- GameRefinery: newer games invest in "colorful", friendly visuals to reach
  people who don't already play the genre.

**Slavian today.**

- A 6-step getting-started chain over the first 48 hours, the almanac, and
  the 5-day grace period.
- But the game is now very deep: 18 mechanics pages, including battle lines,
  forts, field setups, enemy lands, raids beyond the edge, frozen lakes,
  terraforming and seasons.
- Nearly all of it is available from day one, and the UI backlog already
  says sheets show "too much unneeded text" (§1.1).

**Do.**

- **A second chain for days 3–10 (M)**, about defence:
  1. scout a horde;
  2. read its forecast;
  3. raise walls;
  4. hold a road with an army (field battle);
  5. use a stance against what the scouts found.

  The current chain teaches the builder game. Nothing teaches the defender
  game before the first horde.
- **Reveal systems as they matter (M).** Keep advanced orders out of the
  menus until something calls for them:
  - forts, field setups and battle lines after the first field battle;
  - raids beyond the edge after the first bridge stage;
  - terraforming after Hall 5;
  - the ice-crossing checkbox in winter only.

  The almanac still lists everything. This also shortens the sheets.
- **Give the quests a narrator (S).** An elder or priest of the Holy City who
  speaks in-world, as Eckelberry suggests, instead of plain instructions.
- **Measure where people drop out (S)**: see [finding 9](#9-a-founding-group-of-players-and-good-telemetry-before-launch).

### 4. A run needs a goal and a climax, not a mop-up

**Evidence (strong: 5 sources).**

- Stewart: in 4X the strategy is settled by the "2/3 or 3/4 mark" and the
  rest is "button-mashing mop-up". The engine should "know when the game is
  over".
- Chung: long agreed peace after server wars is "anti-climactic" and gives
  players a reason to leave.
- Das-Gupta: Game of War's end game is a monthly, time-boxed fight for
  territory.
- Strategy-forum discussions of the late-game problem ask for bottlenecks or
  shake-ups that change the rules late, and for macro decisions with the
  micro automated.
- Eckelberry: find "meaningful progression for everyone" from early game to
  mid-game.

**Slavian today.** This is one of its strongest matches:

- a fixed goal (the Kalinov Bridge);
- five stages that act as milestones, plus quests;
- a climax (Ritual Night, every front at once);
- pressure that rises from one horde a day to four at once;
- hordes that scale with the group's strength, so a snowballing group still
  meets resistance.

The risk is the middle of the run, weeks 2–5. Once the economy runs and the
walls are up, every day can look the same.

**Do.**

- **Make each bridge stage change the game (M).** Each stage should bring
  something new: a new threat, a new tool, or a new choice, not only "the
  timer moves back 4 days". Examples are a stage that wakes a lair or opens
  a new front's war band, or a blessing the group chooses together (the
  **vote** in §3.6). **Mid-run crisis events** (§3.4) belong here too.
- **Say when the run is lost (S).** When the Sanctity can no longer
  realistically last, for example less than the next horde could take, tell
  the group and offer to end the run or play it out. Stewart's "know when
  the game is over".
- **Check the middle with data (S).** Record each day's bridge stage,
  Sanctity, horde results and active players per run (finding 9). A flat
  stretch shows up as days with no losses and no bridge progress.

### 5. Respect players' time: async play should fit a life

**Evidence (strong: 5 sources).**

- Johnson: an async game lets friends play together "as long as each player
  can find 15 minutes per day". Don't copy real-time mechanics into an async
  game.
- Carmel (Subterfuge): "Respect the player's time". Nothing important should
  resolve faster than a sleep cycle (8 hours). Orders can be scheduled ahead
  so players don't set alarms, and push notifications keep obsessive
  checkers from winning.
- Chen (Google): shields for sleep and travel; "we want players to not feel
  … desperate anxiety", and to look forward to the next login "not being
  afraid".
- Das-Gupta: speed-ups let each player choose short or long sessions.
- Johnson and Koster warn that co-op waits on its slowest member.

**Slavian today.** This is the core design (*respect for time*, *plan, then
wait*):

- quiet hours;
- standing orders and army groups;
- a daily digest and push topics;
- a 6-hour (+ Watchtower) warning;
- delegation;
- battle rounds of 10 real minutes so help can arrive.

**Do.**

- **Scheduled orders (M).** "At 07:00, send this army to that ford." This is
  Subterfuge's "time machine": a player who knows the horde arrives at
  5 a.m. on their workday can answer it before bed.
- **A caretaker for absent players (M).** When a member hasn't opened the
  game for 2 days, their villages keep running on simple rules: keep the
  build and training queues full, man the walls, send surplus to the vault.
  The group is told. Delegation needs a teammate to act; this doesn't, so
  one absent friend can't sink the group.
- **The "no twitch" rule (S, review).** Check that no unannounced thing a
  player must answer lands with less warning than the quiet-hours window:
  surprise events, war-band raids, bandit takeovers of forts. Anything that
  can should get its own push or wait for the window.
- **Offline summary (S,** §3.1**)**, as above.

### 6. Content can't outrun players: replay comes from systems

**Evidence (medium: 4 sources).**

- Eckelberry: content can't be made faster than players consume it, so
  social ties and choices must carry the game.
- Koster: depth, emergence and the economy give challenge that renews
  itself ("a good sign if your game merits a player-written strategy wiki").
- Das-Gupta: "Emergent gameplay is a dream for any developer".
- Chung, on the other side: Kingdom Conquest's resets made players hold
  back. The way to soften a reset, seen across seasonal games (Once Human,
  Marathon, PoE 2), is to **keep identity across resets**: cosmetics, titles
  and history, never power.

**Slavian today.**

- A solo developer can't run a live-ops treadmill, and Slavian doesn't try.
- Runs end, and the next one is a new seed, front set, clan mix and title:
  roguelite-style replay.
- Achievements already collect account-wide.

Chung's reset lesson is about income, so it doesn't apply as such. The
remaining question is *why start another run?*

**Do.**

- **Run history and identity across runs (M,** §3.5 *account progression* and
  *leaderboard and run history***).** A record of every run:
  - group, title, days lasted, bridge stages and outcome;
  - cosmetic banners and village looks unlocked by achievements;
  - never power, so every run stays fair to newcomers.
- **Run modifiers (M,** §3.5 *oaths***).** Opt-in rules at world creation give
  experienced groups a new puzzle without new content.
- **Scenarios (M,** §3.7**)** for short, hand-made variety.
- **Seeded events.** Keep the daily map events and the seasons varied per
  seed; they are the cheap form of "live ops" for a solo developer.

### 7. Fairness and trust are the long-term asset

**Evidence (strong: 5 sources).**

- Chung: when Kingdoms of Camelot sold troops, it bypassed the game's own
  balance and caused a "death spiral". Game of War's inflation pushed out
  long-time players.
- GamesBeat (AppMagic): a deep, slow game with aggressive monetization "can
  quickly erode trust and retention".
- Eckelberry and Chen: trust built with players is "critical" for when
  something goes wrong, and they found pushing purchases on new players
  never paid off.
- Koster: retention first, revenue after; a service game doesn't need to be
  free-to-play.

**Slavian today.**

- No monetization at all, and the numbers are public in `docs/mechanics`.
  That is the strongest form of this lesson.
- The remaining risk is the developer's own: changing balance under a group
  in the middle of a six-week run.

**Do.**

- **"What changed" on update (S).** After an update, the first open shows the
  changes in plain words, linked to the almanac. Players who planned around
  a number deserve to know it moved.
- **Decide how mid-run balance changes are handled (S, decision).** Either
  apply them only to new worlds, or keep them small and always announce
  them in game.
- **Account progression stays cosmetic** (finding 6). Power carried from
  run to run is the co-op version of pay-to-win: veterans outgrow the
  hordes, and newcomers in their group become passengers.

### 8. PvE and shared goals widen the audience

**Evidence (medium: 4 sources).**

- Eckelberry: "better retention results both in the short term and in the
  long term" with "a healthy amount of PvE", and progression goals "that
  aren't just about crushing your enemies" brought a more diverse audience.
- Chen: pure "exterminate" design limits the player pool.
- GameRefinery and Naavik: the newer hits are hybrids, mixing in PvE, RPG
  heroes and puzzles.
- Koster: PvP-only services historically reached about a tenth of the
  population of RPG-style ones.

**Slavian today.** Fully PvE and co-op, with heroes, quests, sites and
events. Its niche, "a strategy game for busy adults and friends", is exactly
the audience these sources say the classic genre drives away.

**Do.**

- **Store page (S, for M6).** Lead with *co-op, no PvP, no
  pay-to-win, a few minutes a day*. Show only real game screens: Naavik
  traces Last War's weak retention to ads that didn't match the game.
- **PvP worlds (finding from Chung's Rise of Kingdoms analysis).** Where
  PvP is on ([page 15](../mechanics/15-player-vs-player.md)), the anti-bullying
  tools matter:
  - the 72-hour protection;
  - possibly a rule against attacking villages far weaker than the
    attacker's (e.g. under half the Hall level).

  Without them, PvP worlds bring back the early churn that the co-op design
  avoids.

### 9. A founding group of players, and good telemetry, before launch

**Evidence (medium: 3 sources).**

- Eckelberry's advice for a new 4X game: get "a stable cohort of a few
  hundred users" into a true alpha early, make them "your golden cohort of
  evangelists", and listen, because even when their prescription is wrong
  "the diagnosis … is probably pretty accurate".
- The FTUE sources (Roblox, Unity, Nitro Games via PlaytestCloud) measure
  the first session as a funnel and iterate on it. Nitro Games reached a 90%
  tutorial pass rate this way.
- The Google whitepaper preview: retention is the first number to watch.

**Slavian today.**

- The closed test (friends playing a full run) is the next milestone.
- Telemetry records only run start, run end and each wave's battle
  (`server/src/db/telemetry.ts`). It can't show *who stopped playing, or
  when*.

**Do (before the closed test).**

- **Per-player telemetry (S).** Per day: whether each member opened the game
  and how many orders they sent; when each getting-started step was claimed;
  each player's first village lost; the day of each player's last session.
  Still no personal data, only world ids and counts. That is enough to
  answer the questions in findings 2–5.
- **In-game feedback (S).** A "Tell the developer" button that attaches the
  world id, version and screen, so testers' diagnoses arrive with context.
- **Treat the closed-test group as the founding community.** Credit them in
  the game (an achievement or banner) and give them a place to talk with
  the developer.

---

## Part 2 — Points with less support that still make sense

These come from one or two sources but fit Slavian well.

### 10. Readable enemy intent

**Source:** Stewart: opponents' strategies should be "perceptible and
plausible", so reading them becomes "a new puzzle to solve".

**Slavian today.** It is a pillar (*readable threat*): a public schedule,
scouting, and a horde AI that weighs fear. The forecasts already compute
each horde's likely target and road.

**Do (M).**

- Show *why*: "likely heading for Podgora (nearest, its walls are weakest)".
- After a battle, show what the horde avoided and why.
- Players who can read the AI start to manipulate it with forts and fear.
  That is the emergent play Koster and Das-Gupta value.

### 11. Combat you can follow

**Sources:** Das-Gupta: battles shown only as reports add depth but make the
game harder to learn. Johnson: async combat becomes a "black box" with no
decisions in it. Chung praises Rise of Kingdoms' battles that unfold over
time with reinforcements.

**Slavian today.** Battles run in rounds of 10 real minutes, reinforcements
can join (pincer, hammer), and the reports give a play-by-play. That is
already the Rise of Kingdoms model.

**Do.**

- **A battle preview before committing (M,** §3.3**)**, based on what scouts
  know.
- **A live battle view (M).** Push "Battle at Podgora — round 2 of 6" with a
  link to watch it. A fight that unfolds over time only adds tension if it
  can be watched.

### 12. Many villages become a chore without tools to run them together

**Sources:** Chung: several cities in Kingdoms of Camelot were "frankly
tedious". Stewart: give armies and officers goals and let them carry them
out, instead of handling every unit.

**Slavian today.** There is no village cap, only rising settler costs and
upkeep. Standing orders and army groups already help.

**Do.**

- **One screen for every village's queues and stores (M)**, with
  "fill all queues the same way" and similar batch actions.
- **Village specialisation (M,** §3.2**)**, so each village has a role
  rather than being one more to tend.

### 13. Cooperation should pay off on the map

**Sources:** Chung: Rise of Kingdoms' interception and chokepoints made
positioning and teamwork matter. Das-Gupta: in Game of War, nearness to
allies and resources decides everything.

**Slavian today.** Roads, rivers, fords, edge walls, gatehouses, forts and
battle lines already reward where armies stand.

**Do.** Joint attacks (§3.3) and a bonus for **holding a choke point
together** (armies of two players on the same road hex) would make
"co-op on the map" literal.

### 14. Daily small goals for the check-in

**Sources:** GameRefinery: every top-200 4X game runs recurring events with
visible progress. Das-Gupta's timers grow from minutes to days, and
speed-ups let players choose their session length.

**Slavian today.** A check-in can have nothing to do while builds run.

**Do (M).** **Daily goals** (§3.1), shared by the group rather than per
player, keep the purpose co-op. Earn speed-ups from play, not pay (§3.1
*boons*).

---

## What does not carry over

Most of what these sources describe exists to make money, or depends on PvP
for its value. None of it should come into Slavian:

- **Spending systems:** the whale economy ("80% of revenue from $1000+
  spenders"), VIP levels, gacha, battle passes, recharge rewards, revenge
  packs, limited-time offers, alliance "kick-backs" when a member buys
  something, and early conversion within 24 hours for ad attribution.
- **A deceptive first session:** a casual front that hides the real game
  (Whiteout Survival locks the 4X map for 90 minutes), and ads that don't
  match the game. Naavik links both to weaker retention, and they would
  contradict "respect for time".
- **PvP-driven elder games:** server against server, "king of the server",
  zeroing, and permanent losses as stakes.
- **The content treadmill** of a live-ops team. Slavian's runs and systems
  replace it (finding 6).
- **Rewarded ads:** even F2P 4X avoids them, because they drive off the most
  committed players.

---

## Priorities

Ordered by value for the cost, for the closed test and M6:

| # | Change | Size | Finding | Backlog |
|---|---|---|---|---|
| 1 | Per-player telemetry (sessions, quest steps, first loss, last day) + feedback button | S | 9 | new |
| 2 | First-village protection at every title | S | 2 | new |
| 3 | Catch-up for late joiners | M | 2 | §3.1 |
| 4 | Help: a teammate's tap shortens your timer; group feed | S–M | 1 | new |
| 5 | Offline summary card, with one-tap rebuild after a loss | S | 2, 5 | §3.1 |
| 6 | Defence getting-started chain (days 3–10) | M | 3 | new |
| 7 | Reveal advanced systems as they matter | M | 3 | §1 (UI) |
| 8 | Caretaker for absent players; scheduled orders | M | 5 | new |
| 9 | Bridge stages that change the game; say when a run is lost | M | 4 | §3.4 |
| 10 | Run history and cosmetic identity across runs; run modifiers | M | 6 | §3.5 |
| 11 | "What changed" after updates; a rule for mid-run balance changes | S | 7 | new |
| 12 | Horde intent shown with reasons; battle preview; live battle view | M | 10, 11 | §3.3 |

Items 1 and 2 are small and should land before the closed test: 1 turns the
test into answers, and 2 removes the most likely way to lose a tester in
week one.
