# Slavian

A cooperative PvE hex-map strategy game for small groups of busy adults: defend the Holy City and build the Kalinov Bridge. Android first. The full design is in [PLAN.md](PLAN.md); how every game mechanic works, with its numbers, is in [docs/mechanics](docs/mechanics/README.md).

## Layout

| Path | What |
|---|---|
| `client/` | Godot 4.5 project (Android first) |
| `server/` | Node + TypeScript game server: API, live updates, simulation, scheduler |
| `data/` | Shared game data (JSON) and cross-language test fixtures |
| `ops/` | Local dev / deployment config |

## Play it

**Production:** the published server image on a VPS behind Caddy (HTTPS on your domain), nightly backups, error alerts, an uptime check and light telemetry — see [docs/production.md](docs/production.md).

**Same Wi-Fi only:**

1. Run the server and its database on a computer your phone can reach (same Wi-Fi):
   ```sh
   docker compose -f ops/docker-compose.yml up -d --build
   ```
2. Install the latest dev build APK (see Releases) on your phone.
3. Phone builds always talk to the production server (`REMOTE_SERVER_URL` in `client/scripts/net/session.gd`). To use this one instead, run the game from the editor on the same computer, or set `SLAVIAN_SERVER_URL=http://<that computer's LAN IP>:8080` before starting it. Enter a name and tap **Play as guest**.
4. Create a world and share its invite code; teammates tap **Join**. The host taps **Start the world**.

Pick **Test (10×)** speed to see builds finish quickly.

## Server

Requires Node 22+ and PostgreSQL 16 (`docker compose -f ops/docker-compose.yml up -d postgres` gives you one).

```sh
cd server
npm install
npm run typecheck
npm test                                    # unit tests; DB tests skip without TEST_DATABASE_URL
TEST_DATABASE_URL=postgres://slavian:slavian@localhost:5432/slavian npm test

export DATABASE_URL=postgres://slavian:slavian@localhost:5432/slavian
npm run migrate
npm start        # API + live updates + scheduler worker on :8080 (runs migrations on start)
npm run demo     # creates a 100x-speed world, queues builds, lets the scheduler finish them
npm run worker   # standalone scheduler worker (with INLINE_WORKER=0 on the API)
```

### Headless simulator

`npm run sim` plays whole worlds with scripted bots against the real rules, scheduler and database on a simulated clock (use a database of its own: it leaves its worlds behind), and reports how each run went: won, lost or unfinished, the bridge stage and the quests it waited on, Sanctity, villages, hordes beaten.

```sh
DATABASE_URL=postgres://slavian:slavian@localhost:5432/slavian_sim npm run sim -- --players 2 --bots balanced,turtle --difficulty baron --runs 3
```

Options: `--players 1-6`, `--bots` (`turtle`, `expander`, `balanced`, cycled over the players), `--difficulty` (`baron`, `viscount`, `count`, `marquess`, `duke`), `--runs`, `--speed` (world speed, default 20), `--days` (game days before giving up, default 45), `--json` (one JSON line per run), `--seed N` (the map seed of the first run, counting up; random maps without it), `--verbose` (a line per game day and the most common refused orders). Bots build (walls and towers too), keep a garrison and go defensive while a horde is coming, explore sites, clear camps, found villages, tithe to the bridge and chase its quests; refused orders are normal and only counted.

`npm run sim:matrix` plays many runs at once for win rates: every player count and preset asked for, `--runs` each on map seeds 1, 2, … (so two tunings play the same maps), over `--jobs` processes, then a table of wins, losses (and the front that struck last), unfinished runs, the days to win and villages lost. A run takes a few minutes, so a large matrix takes an hour or more.

```sh
DATABASE_URL=postgres://slavian:slavian@localhost:5432/slavian_sim npm run sim:matrix -- --players 1,2,3,4 --difficulty baron --runs 6 --jobs 6
```

### API (v1)

The main routes; every route, with its body, is in `server/src/api/app.ts`.

| Method | Path | |
|---|---|---|
| `POST` | `/v1/auth/guest` | Create a guest account → `{ token, account }`. Send `Authorization: Bearer <token>` afterwards. |
| `POST` | `/v1/me/sign-in-code` | A one-time code (`ABCDE-FGHJK`, 10 minutes) to sign in to this account on another device → `{ code, expiresAt }`. |
| `POST` | `/v1/auth/code` | `{ code }` → `{ token, account }`: a new session on the account that made the code. Wrong or expired: 400; after 60 wrong codes in a minute server-wide: 429. |
| `GET` / `PATCH` | `/v1/me` | Your account and worlds / rename, report your language. |
| `GET` | `/v1/me/export` | Everything kept about you, as JSON. |
| `DELETE` | `/v1/me` | Delete your account and its data (sessions, memberships, devices). |
| `GET` | `/v1/costs` | This month's server costs, donations and the donation link (`site/costs.json`). |
| `POST` | `/v1/reports` | Send a bug report `{ message, worldId, state }`; the app also saves it as a file. |
| `GET` | `/v1/data` | Game data (buildings, terrain, units, enemies, wave, scouting, battle, logistics, expansion, research, hero and standing-order settings). |
| `POST` | `/v1/worlds` | Create a world (lobby) with an invite code: `{ name, maxPlayers, speed, difficulty }` (`baron`, `viscount`, `count`, `marquess` or `duke`, easiest first), optional `quiet: { start, end }` (minutes after the host's local midnight, in `utcOffsetMinutes`; `null`, the default: no quiet hours). |
| `PUT` | `/v1/worlds/:id/quiet` | Host only: the group's quiet hours `{ start, end, utcOffsetMinutes }` (minutes after local midnight; `null` start/end: none). Hordes arriving inside them wait until they end. |
| `POST` | `/v1/worlds/join` | Join by `{ inviteCode, clan?, hero? }`, in the lobby or while the run is under way (a village is founded for the newcomer). |
| `GET` | `/v1/worlds/:id` | Full world: members, villages, announced waves, scout missions and reports, ruin searches, recent battles, map, the Kalinov Bridge, `ritualAt` (when Ritual Night's hordes set out) and, once a run is won or lost, `endedAt` and a `run` summary. A finished run stays readable; every command in it answers "This run is over". |
| `POST` | `/v1/worlds/:id/start` | Host only: generate the map and found everyone's village. |
| `POST` | `/v1/villages/:id/build` | Build on a plot: `{ plot }` upgrades what stands there (fields `f0`…`f11`, center slots `c0`…`c11`, outposts `o<q>,<r>`), `{ plot, building }` constructs in an empty slot. `{ building }` alone picks the plot. |
| `POST` | `/v1/villages/:id/build/cancel` | Call off a build in the queue `{ plot, targetLevel }` (under way or waiting): later levels of that plot go with it, the builds after it move up, and 80% of what each cost comes back, 2% more per Elder's Hall level above 1. Answers with the village and the `refund`. |
| `POST` | `/v1/villages/:id/outposts` | Claim the resource hex `{ q, r }` (within 2 hexes) and start building an outpost there. |
| `POST` | `/v1/villages/:id/outposts/abandon` | Give up the outpost on `{ q, r }`. |
| `POST` | `/v1/villages/:id/orders` | Place a standing order: `{ kind: "train", unit, batch, target }`, `{ kind: "rebuild" }`, `{ kind: "surplus", share }` or a supply route `{ kind: "supply", fortId, target }` (keep one of your forts stocked to `target` grain by caravan). It runs at once, then every 20 game minutes. `POST /v1/villages/:id/orders/:orderId/cancel` stops it. |
| `POST` | `/v1/villages/:id/armies` | Send `{ targetVillageId, units, orders }` (`support`, `reinforce` or `harass`) as an army, or `{ target: { q, r }, units, orders: "hold", withHero? }` to hold a hex (field battles), or `orders: "clear"` with a camp's hex to storm it, or `orders: "explore"` with an ancient site's hex (scouts may go) to search it. `POST /v1/armies/:id/recall` calls a supporting or holding army home. |
| `POST` | `/v1/villages/:id/rebuild` | Rebuild a razed village (pays a share of what stood; done after the rebuild time). |
| `POST` | `/v1/villages/:id/forts` | Build a fort `{ q, r }` within range of the village, paid from its stores. |
| `POST` | `/v1/armies/:id/move` · `/disband` · `/resupply` · `/store` · `/wagon-fort` | A standing army (move and recall: one on the road too, turned after the hex it is crossing): move to `{ target: { q, r } }` or `{ villageId }`, disband, take on grain in a village or fort (`{ grain }`, or all it can carry), leave `{ grain }` of its own in a village or fort (nothing is taken when it leaves), or circle its wagons into a wagon fort on open ground. `POST /v1/villages/:id/dismiss` `{ units }` sends soldiers home to their farms. |
| `POST` | `/v1/worlds/:id/army-groups` | Raise an army group `{ name?, homeVillageId, composition }`: its missing troops are trained in the owner's closest settlement and march to its army (to its home until it has one) → `{ armyGroup }`. `POST /v1/army-groups/:id` `{ name?, homeVillageId?, composition? }` changes it, `/disband` gives it up (its army stays). |
| `POST` | `/v1/villages/:id/research` | Start researching `{ tech }` in the village's Academy (one tech at a time per player; effects reach all your villages). |
| `POST` | `/v1/villages/:id/research/queue` | (Kept for old apps.) Queue `{ tech }` behind the group's research under way (up to 5), paid in full from the village now; it begins on its own when the scholars are free and the pool has its research. Answers the village and `queued`. |
| `PUT` | `/v1/worlds/:id/research/goal` | Your research goal `{ tech }` (`null`: none); the scholars take up what the members' goals call for. Answers the world. |
| `PUT` | `/v1/worlds/:id/research/share` | The share `{ share }` (percent, 0–50 in steps of 5) of your villages' production given to the research under way, every game hour. Answers the world. |
| `POST` | `/v1/worlds/:id/research/embers` | Give one of your Svarog's Embers to `{ tech }`, ahead of its turn; spent when it begins. Answers the world. |
| `POST` | `/v1/worlds/:id/research-queue/cancel` | Take your queued tech `{ entry }` (its id) off the queue, refunded; not one a later queued tech needs. Answers `researchQueue`. |
| `POST` | `/v1/villages/:id/smith` | Set the village's Blacksmith to forge `{ unit, line }` (line: attack, defense, health, speed, or burn or poison where the unit can take them) to its next level, paid from the village; one improvement at a time per player (up to 5 more wait in a queue, paid when queued), and it serves all their villages and armies. Answers the village, `smithWork` (null when queued) and `smithQueued`. |
| `POST` | `/v1/worlds/:id/smith-queue/cancel` | Take the improvement at `{ index }` off your Blacksmith's queue, refunded to the village that paid; not one a later queued level of the same line builds on. Answers `refund` and `smithQueue`. |
| `POST` | `/v1/villages/:id/found` | Send 3 settlers to found a village on `{ q, r, name? }`: settleable (anywhere on the map), at least 3 from every village and 2 from the Holy City. |
| `POST` | `/v1/villages/:id/caravans` | Send `{ destinationVillageId, load: { wood, stone, grain, iron } }` by caravan; `destinationVillageId: null` is the Holy City vault, unless `destinationFortId` (a fort: grain only, into its store; its Caravan Yard adds to each caravan's load) or `destinationShipyardId` (a shipyard: no more than its boat still needs; it pays on arrival, and what it can't take comes back) is given. Needs a Caravan Yard (1 caravan per level, 500 each). An optional `escort: { unit: count }` guards it against camps on the road. |
| `POST` | `/v1/villages/:id/caravans/fetch` | Send empty caravans to bring `{ load }` back from the vault. |
| `POST` | `/v1/caravans/:id/reroute` | A caravan of yours on its way out: `{ home: true }` turns it back (it comes home with its goods), `{ villageId }` (`null`: the vault) sends one carrying goods, not on a supply route, somewhere else. It finishes the hex it is crossing first. |
| `POST` | `/v1/worlds/:id/hero/move` · `/skills` · `/equip` · `/unequip` · `/rename` · `/quest/cancel` | Your hero: travel to `{ villageId }` (one of yours), learn `{ skill }`, wear `{ item }`, take off `{ slot }`, rename `{ name }`, call off its quest (it turns for home and brings nothing back). |
| `GET` · `POST` | `/v1/worlds/:id/notifications` · `/notifications/read` | Your inbox in a world (newest first, unread count) / mark it read. |
| `GET` · `POST` | `/v1/worlds/:id/chat` (`?before=id`) · `/chat` `{ body }` · `/chat/read` `{ id }` | The group chat of a group's world: the latest 50 messages (older ones before an id), how far you read and your unread count / send one line (1–126 characters, at most 5 every 10 seconds) / mark it read up to an id. New messages come live as `{ type: "chat", message }`. |
| `GET` · `PATCH` | `/v1/me/notifications` | Quiet hours `{ quietStart, quietEnd }` (minutes after local midnight, or null), `utcOffsetMinutes`, `digestHour`. |
| `POST` | `/v1/me/devices` | Register a phone's push token `{ token, platform }` (see [docs/push.md](docs/push.md)). |
| `POST` | `/v1/worlds/:id/vault/upgrade` | Enlarge the vault, paid from the vault. |
| `POST` | `/v1/villages/:id/crossings` | Build a bridge `{ a: { q, r }, b: { q, r } }` over the river between two neighbouring hexes, within `field.bridge.range` of the village; paid from its stores, standing after `buildSeconds`. The world view's `map.rivers` lists `[aq, ar, bq, br, crossing]` (`none`, `building` or `standing`). |
| `POST` | `/v1/villages/:id/roads` | Build a road `{ a: { q, r }, b: { q, r } }` between two neighbouring hexes within `field.road.range` of the village, or improve the standing road there to its next level (`field.road.levels`, three); moving along it costs its level's `factor` of the terrain (not for the Monsters of the North). `map.roads` lists `[aq, ar, bq, br, status, level]` (`building`, `standing`, or `upgrading`: standing at `level` while it is improved). |
| `PUT` | `/v1/worlds/:id/clan` | Pick your clan `{ clan }` (`data/clans.json`): freely in the lobby; once the run has started, only if you have none yet. |
| `PUT` | `/v1/worlds/:id/delegation` | Hand your villages to a teammate `{ to: accountId, days: 1–7 }`; they command them as their own, and what they do is logged (`delegations` and `delegationLog` in the world view). |
| `DELETE` | `/v1/worlds/:id/delegation` | End a hand-over: your own, or `{ owner }` to hand a teammate's villages back. |
| `POST` | `/v1/worlds/:id/bridge/donate` | Give `{ resources: { wood, stone, grain, iron }, embers }` from the vault and the group's Embers to the Kalinov Bridge stage being built; capped at what it still needs. |
| `POST` | `/v1/worlds/:id/bridge/ritual` | Forge the ritual torc (spends Embers) for a stage whose quest asks for it. |
| `POST` | `/v1/villages/:id/train` | Train `{ unit, count }` units (needs the unit's building). |
| `POST` | `/v1/villages/:id/scout` | Send `{ waveId, count }` scouts at a wave; the report is shared with the group. |
| `POST` | `/v1/villages/:id/scout/ruins` | Send `{ count }` scouts (at least 2) to search around the village for a forgotten ruin; they come back with a new site or nothing. Searches are in the world's `ruinSearches`. |
| `POST` | `/v1/villages/:id/stance` | Set the garrison's battle stance: `defensive`, `balanced` or `offensive`. |
| `POST` | `/v1/villages/:id/last-stand` | `{ lastStand }`: whether the garrison fights to the last man (never breaks). |
| `PUT` | `/v1/villages/:id/answer` | `{ answer }`: whether the garrison's fighters march out to battles with a horde within `armies.json` `respond.range` hexes, and back after (owner or delegate). |
| `GET` | `/v1/live` | WebSocket. Send `{"type":"subscribe","worldId":1}`; receive `village` / `world` / `waves` (with the enemy leaders) / `scouting` / `battles` / `raids` / `caravans` (caravans and the vault) / `expeditions` (settlers) / `research` (the research and its queue) / `heroes` / `orders` / `armies` (armies and forts) updates, and your own `notifications`. |

## Client

Open `client/` in Godot 4.5 and run it with a server running (see above). On the map: drag to pan, pinch or mouse wheel to zoom, tap a hex to inspect it. **Village** (the bottom bar) opens your village: tap a field or slot to build or upgrade it. Tap a forest, plains, hills, mountain or lake hex near your village to claim an outpost.

Headless tests:

```sh
godot --headless --path client --import
godot --headless --path client --script res://tests/test_runner.gd
```

### Android

Install the Android export templates and SDK as described in the [Godot docs](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_android.html), then use the **Android** preset (`export_presets.cfg`, arm64, package `com.slavian.game`), or enable one-click deploy to run it on a connected phone.

From the command line: `ops/export-android.sh build/slavian-debug.apk` (see the script header for the environment it needs).

## Workflow and CI/CD

All changes go on a feature branch and are merged into `main` through a pull request, which is squash-merged; the branch is deleted after merging.

| Workflow | When | What |
|---|---|---|
| `ci.yml` | Every pull request | Server typecheck + tests (with Postgres), server Docker image smoke test, client tests + smoke run. The debug APK is built only when it runs for a merge to `main` or a release (uploaded as a run artifact, kept 7 days), not for pull requests. |
| `dev-build.yml` | Every push to `main` (i.e. merged PRs), or manually | Runs CI, then publishes the APK as a **dev pre-release** tagged `dev-<date>-<sha>`. |
| `release.yml` | **Actions → Release → Run workflow** on main (version defaults to `config/version`; the workflow makes the tag `v<version>`), or pushing a tag `v<version>`; the version sets what is built, so bump `config/version` on main too. Don't make the release in GitHub's UI: published releases are immutable, so the APK couldn't be attached | Runs CI on the tagged commit, then publishes a full release (the newest 3 are kept) with the APK, a Windows build (`slavian-<version>-windows.zip`, one `Slavian.exe`) and a Linux build (`slavian-<version>-linux.tar.gz`, one `Slavian.x86_64`) attached, the server image as `slavian-server:v<version>`, and deploys it to production. |
| `cleanup-dev-builds.yml` | Daily at 03:17 UTC, or manually | Deletes dev pre-releases (and their tags) and CI run artifacts older than 7 days, and every full release but the newest 3 by version (their files go; their `v<version>` tags stay). A manual run can change the age or the number of releases kept, do a dry run, or delete every dev build and artifact at once (`everything`). |

To test a build on a phone, open the latest **Dev build** under Releases and install the APK (allow installs from unknown sources). On Windows, download a release's `slavian-<version>-windows.zip`, unzip it and run `Slavian.exe` (it isn't signed, so Windows asks once: **More info → Run anyway**). To make one locally: `ops/ci/install-godot.sh --windows`, then `ops/export-windows.sh build/slavian-windows.zip`. On Linux (x86_64), download `slavian-<version>-linux.tar.gz`, unpack it (`tar -xzf`) and run `./Slavian.x86_64`; to make one locally: `ops/ci/install-godot.sh --linux`, then `ops/export-linux.sh build/slavian-linux.tar.gz`. The Linux build doesn't update itself: its update notice opens the download page. From 0.24.0 an installed game updates itself when a release is out (**Update now**; [docs/production.md](docs/production.md#updates)).

### One-time repository setup

1. **Default branch:** `main` (scheduled workflows only run from the default branch).
2. **Merging** (*Settings → General → Pull Requests*): allow only **squash merging** and turn on **Automatically delete head branches**.
3. **Branch protection on `main`:** require a pull request and the `Server tests`, `Server image`, `Client tests` and `Android debug APK` checks.
4. **Signing key secret** (so each dev build installs over the previous one). Create a keystore once and keep a copy safe:
   ```sh
   keytool -genkeypair -keystore slavian-debug.keystore -storepass android -keypass android \
     -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Slavian Debug"
   base64 -w0 slavian-debug.keystore   # paste into the secret below
   ```
   Add it under *Settings → Secrets and variables → Actions* as `ANDROID_DEBUG_KEYSTORE_BASE64`. `ANDROID_DEBUG_KEYSTORE_USER` / `ANDROID_DEBUG_KEYSTORE_PASSWORD` are optional (defaults `androiddebugkey` / `android`). Without the secret, builds still work but use a throwaway key, so you must uninstall before installing a newer build.
