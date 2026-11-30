class_name LocalHordes
extends RefCounted
## Hordes for the local engine: marching (server/src/sim/waves.ts planMarch,
## routeFrom), the fronts' leaders (sim/leaders.ts, scheduler/leaders.ts) and
## wave_spawn (scheduler/waves.ts), with the raids and warnings a march plans.

const MASK := 0xffffffff
const MAX_SPAWN_CANDIDATES := 12


# --- Marching (sim/waves.ts) --------------------------------------------------

## The slowest unit sets the pace, in hexes per hour on plains.
static func march_speed(data: Dictionary, front: String, composition: Dictionary) -> float:
	var slowest := INF
	for id in composition:
		slowest = minf(slowest, float(LocalBattle.enemy_unit_def(data, front, id).speed))
	return slowest


## The land: {"terrain": {"q,r": id}, "blocked": {edge key}, "roads": {edge key: level},
## "lanes": {edge key} (along the rivers finished boats sail)}.
static func land_of(world: Dictionary) -> Dictionary:
	var blocked := {}
	for e in world.rivers:
		if e.crossing != "standing":
			blocked[LocalLand.edge_key(e.a, e.b)] = true
	var roads := {}
	var damaged := {}
	for e in world.roads:
		if e.status != "building":
			roads[LocalLand.edge_key(e.a, e.b)] = int(e.get("level", 1))
			if e.get("damaged", false):
				damaged[LocalLand.edge_key(e.a, e.b)] = true
	var lanes := {}
	# Frozen lakes: each boat on its own river alone.
	var ice_lanes := {}
	for s in world.get("shipyards", []):
		if s.get("kind", "boat") == "boat" and s.status == "done":
			for k in LocalLand.river_lanes(world.rivers, s.edge.a, s.edge.b, world.hexes):
				lanes[k] = true
			for k in LocalLand.river_lanes(world.rivers, s.edge.a, s.edge.b):
				ice_lanes[k] = true
	# Burning forests: nothing enters them until the fire is out.
	var burning := {}
	for w in world.get("terraforms", []):
		if w.action == "burn":
			burning[LocalLand.key(w.cell)] = true
	# Forts an army holds: hordes keep out of their zone of control.
	var held := {}
	for a in world.armies:
		if a.status == "stationed" and a.targetVillageId == null:
			held[LocalLand.key(Vector2i(int(a.targetQ), int(a.targetR)))] = true
	var forts: Array = []
	for f in world.forts:
		var key := LocalLand.key(Vector2i(int(f.q), int(f.r)))
		if f.get("kind", "fort") == "fort" and f.status == "standing" and (held.has(key) or LocalForts.is_manned(f)) and not key in forts:
			forts.append(key)
	var land := {"terrain": world.hexes, "blocked": blocked, "roads": roads, "lanes": lanes, "iceLanes": ice_lanes, "burning": burning, "damaged": damaged, "forts": forts}
	# Walls along edges: nobody crosses one but the players' own through a
	# gatehouse; hordes tear them down.
	var walls := LocalEdgeWalls.land_walls(world)
	if not walls.is_empty():
		land.walls = walls
	# Blessed by the water god: every river's banks are travelled the faster.
	if LocalBlessings.has(world, "water"):
		land.blessed = true
		land.banks = LocalLand.river_banks(world.rivers)
	return land


## The cheapest target from `from`: road cost plus fear, plus extra for the
## Holy City; erratic fronts jitter villages against each other. Null when
## nothing can be reached. `targets`: [{id (or null), cell}].
## With the lakes frozen and `base_at` (ms; when the path's times count
## from), over the ice where that is cheaper, risk and all, and the last
## party is across before the thaw; otherwise round (sim/waves.ts routeFrom).
static func route_from(data: Dictionary, land: Dictionary, from: Vector2i, targets: Array, front: String, composition: Dictionary,
		fear: Dictionary, rng: LocalRng, start_ms: float, world_speed: float, outposts: Array = [], base_at := -1) -> Variant:
	if land.get("iceUntil") != null and base_at >= 0:
		var over: Variant = _route_once(data, land, from, targets, front, composition, fear, rng, start_ms, world_speed, outposts, base_at, true)
		if over != null:
			return over
	return _route_once(data, land, from, targets, front, composition, fear, rng, start_ms, world_speed, outposts, base_at, false)


static func _route_once(data: Dictionary, land: Dictionary, from: Vector2i, targets: Array, front: String, composition: Dictionary,
		fear: Dictionary, rng: LocalRng, start_ms: float, world_speed: float, outposts: Array, base_at: int, ice: bool) -> Variant:
	var rules: Dictionary = data.horde
	# Over a frozen lake (seasons.json ice): in parties, at a risk.
	var units := LocalBattle.total(composition)
	var ice_risk := LocalIce.horde_ice_risk(data, units) if ice else 0.0
	var roads := front != "north"
	# A wall in the way is torn down: the hours that takes, in road cost at
	# the horde's pace.
	var pace := march_speed(data, front, composition)
	var walls: Dictionary = land.get("walls", {})
	var step_cost := func(a: Vector2i, b: Vector2i) -> float:
		var type: Variant = land.terrain.get(LocalLand.key(b))
		if type == null or land.blocked.has(LocalLand.edge_key(a, b)) or land.get("burning", {}).has(LocalLand.key(b)):
			return -1.0
		var cost: Variant = data.terrain.terrain[type].moveCost
		if ice and type == "lake":
			cost = data.seasons.ice.moveCost
		# (Never into a mountain city: hordes keep out of the mountains.)
		elif cost == null or data.terrain.terrain[type].get("hordesPass", true) == false:
			return -1.0
		var walked: float = float(cost) * LocalLand.road_factor(data, int(land.roads.get(LocalLand.edge_key(a, b), 0)), land.get("damaged", {}).has(LocalLand.edge_key(a, b))) if roads else float(cost)
		# (A wall on each bank: both torn down.)
		var hours := 0.0
		for wall in walls.get(LocalLand.edge_key(a, b), []):
			hours += LocalEdgeWalls.break_hours(data, wall)
		return walked + hours * pace
	var search_cost := func(a: Vector2i, b: Vector2i) -> float:
		var cost: float = step_cost.call(a, b)
		if cost < 0.0:
			return -1.0
		return cost + float(rules.fear.pathWeight) * float(fear.get(LocalLand.key(b), 0.0)) + (ice_risk if ice and land.terrain.get(LocalLand.key(b)) == "lake" else 0.0)
	var erratic := float(data.enemies.fronts[front].personality.erratic)
	var best: Variant = null
	var holy: Variant = null
	var cheapest_village := INF
	var min_step := LocalLand.fastest_road(data) if roads else 1.0
	var cost_of := func(path: Array) -> float:
		var sum := 0.0
		for i in range(1, path.size()):
			sum += float(search_cost.call(path[i - 1], path[i]))
		return sum
	# Forts an army holds keep hordes out of the hexes beside them (field.json
	# fort.zoneDetour); one the horde already stands beside or on is no bar.
	var zone := {}
	for key in land.get("forts", []):
		var parts: PackedStringArray = String(key).split(",")
		var fort := Vector2i(int(parts[0]), int(parts[1]))
		if HexMath.distance(fort, from) <= 1:
			continue
		for n in HexMath.neighbors(fort):
			if not zone.has(LocalLand.key(n)):
				zone[LocalLand.key(n)] = fort
	var way_to := func(goal: Vector2i) -> Variant:
		var straight: Variant = LocalLand.find_path(from, goal, search_cost, min_step)
		if straight == null or zone.is_empty():
			return straight
		var goal_key := LocalLand.key(goal)
		var barred: Variant = null
		for i in range(1, straight.size()):
			var k := LocalLand.key(straight[i])
			if k != goal_key and zone.has(k):
				barred = straight[i]
				break
		if barred == null:
			return straight
		var around: Variant = LocalLand.find_path(from, goal, func(a: Vector2i, b: Vector2i) -> float:
			var kb := LocalLand.key(b)
			return -1.0 if kb != goal_key and zone.has(kb) else float(search_cost.call(a, b)), min_step)
		if around != null and float(cost_of.call(around)) <= float(cost_of.call(straight)) * (1.0 + float(data.field.fort.zoneDetour)):
			return around
		var fort: Vector2i = zone[LocalLand.key(barred)]
		var to_fort: Variant = LocalLand.find_path(from, fort, search_cost, min_step)
		var onward: Variant = LocalLand.find_path(fort, goal, search_cost, min_step) if to_fort != null else null
		if to_fort != null and onward != null:
			return to_fort + onward.slice(1)
		return around if around != null else straight
	for target in targets:
		var path: Variant = way_to.call(target.cell)
		if path == null:
			continue
		var road: float = cost_of.call(path)
		var cost := road + float(rules.fear.targetWeight) * float(fear.get(LocalLand.key(target.cell), 0.0))
		if target.id == null:
			holy = {"path": path, "cost": cost + float(rules.holyCityExtraCost)}
			continue
		cheapest_village = minf(cheapest_village, cost)
		var score := cost * (1.0 + erratic * rng.next())
		if best == null or score < best.score or (score == best.score and int(target.id) < int(best.id if best.id != null else 0)):
			best = {"id": target.id, "path": path, "score": score}
	if holy != null and holy.cost < cheapest_village:
		best = {"id": null, "path": holy.path, "score": holy.cost}
	if best == null:
		return null
	# sim/waves.ts routeFrom: out of its way through outposts worth the detour
	# (horde.json outposts), the best first, at most maxDetours.
	if not outposts.is_empty():
		var orules: Dictionary = data.horde.outposts
		var worth := float(orules.valuePerLevel) * float(data.enemies.fronts[front].personality.lootFactor)
		var goal: Vector2i = best.path[-1]
		var goal_key := LocalLand.key(goal)
		var leg_cost := func(a: Vector2i, b: Vector2i) -> float:
			var kb := LocalLand.key(b)
			return -1.0 if zone.has(kb) and kb != goal_key else float(search_cost.call(a, b))
		var taken := {}
		var head: Array = [best.path[0]]
		var rest: Array = best.path
		for n in int(orules.maxDetours):
			var on_road := {}
			for cell in rest:
				on_road[LocalLand.key(cell)] = true
			var rest_cost: float = cost_of.call(rest)
			var pick: Variant = null
			for site in outposts:
				var key := LocalLand.key(site.cell)
				if int(site.level) <= 0 or taken.has(key) or on_road.has(key):
					continue
				if not rest.any(func(cell: Vector2i) -> bool: return HexMath.distance(cell, site.cell) <= int(orules.searchReach)):
					continue
				var to_it: Variant = LocalLand.find_path(rest[0], site.cell, leg_cost, min_step)
				var onward: Variant = LocalLand.find_path(site.cell, goal, leg_cost, min_step) if to_it != null else null
				if to_it == null or onward == null:
					continue
				var gain := int(site.level) * worth - (float(cost_of.call(to_it)) + float(cost_of.call(onward)) - rest_cost)
				if gain > 0 and (pick == null or gain > pick.gain or (gain == pick.gain and key < pick.key)):
					pick = {"gain": gain, "key": key, "toIt": to_it, "onward": onward}
			if pick == null:
				break
			taken[pick.key] = true
			head = head + pick.toIt.slice(1)
			rest = pick.onward
		best = {"id": best.id, "path": head + rest.slice(1), "score": best.score}
	var hours_per_cost := 1.0 / pace
	var at_ms := start_ms
	var steps: Array = []
	for i in best.path.size():
		var cell: Vector2i = best.path[i]
		if i > 0:
			at_ms += (float(step_cost.call(best.path[i - 1], cell)) * hours_per_cost * LocalTime.MS_PER_HOUR) / world_speed
		steps.append({"q": cell.x, "r": cell.y, "atMs": LocalWaves.js_round(at_ms)})
	# Over the ice the parties go one after another: the horde goes on once
	# the last is across.
	var on_ice: Array = LocalIce.ice_steps(land, steps) if ice else []
	if not on_ice.is_empty():
		var lag := LocalIce.ice_lag(data, steps, on_ice, units)
		for i in range(int(on_ice[-1]) + 1, steps.size()):
			steps[i].atMs = int(steps[i].atMs) + lag
		if not LocalIce.crossed_in_time(land, steps, on_ice, base_at, lag):
			return null
	return {"targetVillageId": best.id, "path": steps, "arrivesMs": steps[-1].atMs}


## Every village it may strike, and the Holy City.
static func targets_of(villages: Array) -> Array:
	var out: Array = []
	for v in villages:
		out.append({"id": v.id, "cell": Vector2i(v.q, v.r)})
	out.append({"id": null, "cell": Vector2i.ZERO})
	return out


static func plan_march(data: Dictionary, land: Dictionary, wave: Dictionary, villages: Array, seed_value: int, depart_at: int, world_speed: float, fear: Dictionary, targets_override: Variant = null, outposts: Array = []) -> Dictionary:
	var spawn_terrain: Array = data.enemies.fronts[wave.front].spawnTerrain
	var candidates: Array = []
	for key in land.terrain:
		if land.terrain[key] in spawn_terrain:
			var parts: PackedStringArray = key.split(",")
			var cell := Vector2i(int(parts[0]), int(parts[1]))
			if LocalMapgen.front_of(cell) == wave.front:
				candidates.append(cell)
	candidates.sort_custom(func(a: Vector2i, b: Vector2i) -> bool: return a.x < b.x or (a.x == b.x and a.y < b.y))
	var rng := LocalWaves.rng_for(seed_value, int(wave.index), 0x5a)
	for i in range(candidates.size() - 1, 0, -1):
		var j := floori(rng.next() * (i + 1))
		var swap: Vector2i = candidates[i]
		candidates[i] = candidates[j]
		candidates[j] = swap
	var targets: Array = targets_override if targets_override != null else targets_of(villages)
	for spawn in candidates.slice(0, MAX_SPAWN_CANDIDATES):
		var route: Variant = route_from(data, land, spawn, targets, wave.front, wave.composition, fear,
			LocalWaves.rng_for(seed_value, int(wave.index), 0x7a), 0.0, world_speed, outposts, depart_at)
		if route == null:
			continue
		return {"spawn": spawn, "targetVillageId": route.targetVillageId, "path": route.path, "arrivesAt": depart_at + int(route.arrivesMs)}
	push_error("Wave %d found no path from the %s front" % [wave.index, wave.front])
	return {}


## Outposts (or supply points) within `reach` of a route, with when the
## horde first comes that close (ms after departure). `outposts`:
## [{villageId, plot, cell}] (or [{fortId, cell}]).
static func raids_along(path: Array, outposts: Array, reach: int, from_ms := 0) -> Array:
	var raids: Array = []
	for outpost in outposts:
		for s in path:
			if int(s.atMs) >= from_ms and HexMath.distance(Vector2i(s.q, s.r), outpost.cell) <= reach:
				var raid: Dictionary = outpost.duplicate()
				raid.atMs = int(s.atMs)
				raids.append(raid)
				break
	return raids


# --- Leaders (sim/leaders.ts) -------------------------------------------------

static func new_leader(data: Dictionary, front: String, seed_value: int, used: Array, level := 1) -> Dictionary:
	var names: Array = data.leaders.fronts[front].names
	var free := names.filter(func(n: String) -> bool: return not n in used)
	var pool := free if not free.is_empty() else names
	var rng := LocalRng.new((seed_value ^ LocalRng.imul(used.size() + 1, 0x85ebca6b) ^ ((front.length() * 0x27d4eb2f) & MASK)) & MASK)
	var leader := {"name": pool[floori(rng.next() * pool.size())], "level": 1, "xp": 0, "skills": {}}
	while int(leader.level) < mini(level, int(data.leaders.maxLevel)):
		leader = level_up(data, front, leader)
	return leader


static func rise_level(data: Dictionary, fallen_level: int) -> int:
	return 1 + floori(fallen_level * float(data.leaders.riseShare))


static func leader_title(data: Dictionary, front: String, leader: Dictionary) -> String:
	var ranks: Array = data.leaders.fronts.get(front, {}).get("ranks", [{"minLevel": 1, "title": "{name}"}])
	var rank: Dictionary = ranks[0]
	for r in ranks:
		if int(leader.level) >= int(r.minLevel):
			rank = r
	return String(rank.title).replace("{name}", leader.name)


static func leader_xp_to_next(data: Dictionary, level: int) -> int:
	return LocalWaves.js_round(float(data.leaders.levelXp.base) * pow(float(data.leaders.levelXp.growth), level - 1))


static func level_up(data: Dictionary, front: String, leader: Dictionary) -> Dictionary:
	var level := int(leader.level) + 1
	var order: Array = data.leaders.fronts[front].skills
	var skills: Dictionary = leader.skills.duplicate()
	for i in order.size():
		var skill: String = order[(level - 2 + i) % order.size()]
		var rank := int(skills.get(skill, 0))
		if rank < int(data.leaders.skills[skill].maxRank):
			skills[skill] = rank + 1
			break
	var next := leader.duplicate()
	next.level = level
	next.skills = skills
	return next


static func gain_leader_xp(data: Dictionary, front: String, leader: Dictionary, xp: float) -> Dictionary:
	var next := leader.duplicate()
	next.xp = int(leader.xp) + maxi(0, floori(xp))
	while int(next.level) < int(data.leaders.maxLevel) and int(next.xp) >= leader_xp_to_next(data, int(next.level)):
		next.xp = int(next.xp) - leader_xp_to_next(data, int(next.level))
		next = level_up(data, front, next)
	if int(next.level) >= int(data.leaders.maxLevel):
		next.xp = 0
	return next


## What a battle does to its horde's leader (leaderAfterBattle): {state,
## dead, woundMs, grudge} where grudge is a village id, null, or "keep".
static func leader_after_battle(data: Dictionary, front: String, leader: Dictionary, outcome: Dictionary, world_speed: float) -> Dictionary:
	var xp: Dictionary = data.leaders.xp
	if not outcome.hordeWon and outcome.wiped:
		return {"state": leader, "dead": true, "woundMs": 0, "grudge": "keep"}
	var gained := float(xp.battle) + float(xp.perKill) * int(outcome.kills)
	gained += (float(xp.win) + (float(xp.raze) if outcome.get("razed", false) else 0.0)) if outcome.hordeWon else float(xp.escape)
	return {
		"state": gain_leader_xp(data, front, leader, gained), "dead": false,
		"woundMs": 0 if outcome.hordeWon else LocalWaves.js_round((float(data.leaders.woundHours) * LocalTime.MS_PER_HOUR) / world_speed),
		"grudge": "keep" if outcome.hordeWon else outcome.villageId,
	}


static func leader_effects(data: Dictionary, leader: Dictionary) -> Dictionary:
	var sum := {}
	for skill in leader.skills:
		var per: Dictionary = data.leaders.skills.get(skill, {}).get("effectsPerRank", {})
		for key in per:
			sum[key] = float(sum.get(key, 0.0)) + float(per[key]) * int(leader.skills[skill])
	return {"attack": float(sum.get("attack", 0.0)), "defense": float(sum.get("defense", 0.0)), "nerve": float(sum.get("nerve", 0.0)), "loot": float(sum.get("loot", 0.0))}


# --- The scheduler (scheduler/waves.ts, leaders.ts, outposts.ts, notices.ts) ---

## The front's leader takes the head of a horde setting out, unless wounded or
## already out; a front without one raises a new one.
static func assign_leader(server: LocalServer, world: Dictionary, wave: Dictionary, at: int) -> void:
	var data := server.data
	if not data.leaders.fronts.has(wave.front):
		return
	var leader: Variant = null
	for l in world.leaders:
		if l.front == wave.front and l.status == "alive":
			leader = l
	if leader == null:
		var used: Array = []
		var fallen: Variant = null
		for l in _leaders_in_order(world):
			used.append(l.name)
			if l.front == wave.front and l.status == "dead":
				fallen = l
		var state := new_leader(data, wave.front, int(world.seed) + int(wave.index), used, rise_level(data, int(fallen.level)) if fallen != null else 1)
		leader = {"id": world.next.leader, "front": wave.front, "name": state.name, "level": state.level, "xp": state.xp, "skills": state.skills,
			"status": "alive", "woundedUntil": null, "battles": 0, "wins": 0, "losses": 0, "razed": 0, "kills": 0, "grudgeVillageId": null,
			"diedAt": null, "createdAt": at}
		world.next.leader += 1
		world.leaders.append(leader)
	if leader.woundedUntil != null and int(leader.woundedUntil) > at:
		return
	for w in world.waves:
		if w.get("leaderId") == leader.id and not w.status in ["scheduled", "dispersed", "defeated", "settled"]:
			return
	wave.leaderId = leader.id


## The living first, then by front and id (db/leaders.ts listLeaders).
static func _leaders_in_order(world: Dictionary) -> Array:
	var out: Array = world.leaders.duplicate()
	out.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		var da: bool = a.status == "dead"
		var db: bool = b.status == "dead"
		if da != db:
			return not da
		if a.front != b.front:
			return a.front < b.front
		return a.id < b.id)
	return out


static func leaders_view(data: Dictionary, world: Dictionary) -> Array:
	var out: Array = []
	for l in _leaders_in_order(world):
		out.append({
			"id": l.id, "front": l.front, "name": l.name, "title": leader_title(data, l.front, l),
			"level": l.level, "xp": l.xp, "xpToNext": null if int(l.level) >= int(data.leaders.maxLevel) else leader_xp_to_next(data, int(l.level)),
			"skills": l.skills, "effects": leader_effects(data, l), "status": l.status,
			"woundedUntil": LocalTime.iso(l.woundedUntil) if l.woundedUntil != null else null,
			"battles": l.battles, "wins": l.wins, "losses": l.losses, "razed": l.razed, "kills": l.kills,
			"grudgeVillageId": l.grudgeVillageId, "diedAt": LocalTime.iso(l.diedAt) if l.diedAt != null else null,
		})
	return out


## A horde sets out: its leader, camps joining, fear fading, its march, the
## raids and warnings along it, and the next wave announced.
static func on_wave_spawn(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var data := server.data
	var wave := server.find_wave(world, int(event.payload.waveId))
	if wave.is_empty() or wave.status != "scheduled":
		return
	var at := int(event.dueAt)
	if wave.get("errand") != null:
		send_errand(server, world, wave, at)
		changed.append(["world"])
		return
	if wave.get("bandOf") != null:
		send_band(server, world, wave, at)
		changed.append(["world"])
		return
	# It takes all of its front's hatred, and what the blessings set for good.
	wave.hatred = drain_front_hatred(world, String(wave.front)) + LocalBlessings.lasting_hatred(server.data, world, String(wave.front))
	assign_leader(server, world, wave, at)
	LocalCamps.camps_join(server, world, wave)
	wave.composition = LocalStore.stored(wave.composition)
	wave.initial = LocalStore.stored(wave.initial)
	# Old memories fade as a new horde sets out.
	var fear: Dictionary = world.fear
	for key in fear.keys():
		fear[key] = float(fear[key]) * float(data.horde.fear.decayPerWave)
		if fear[key] < float(data.horde.fear.minimum):
			fear.erase(key)
	var villages: Array = []
	for v in world.villages:
		if v.ruin == null:
			villages.append({"id": v.id, "q": v.q, "r": v.r})
	var weighted := fear_of(server, world)
	var march := hold_for_quiet(world, int(wave.spawnAt), plan_march(data, LocalIce.land_at(data, world, at), wave, villages, int(world.seed), at, world.speed, weighted, null, outpost_sites(world)))
	wave.status = "marching"
	wave.spawn = {"q": march.spawn.x, "r": march.spawn.y}
	wave.targetVillageId = march.targetVillageId
	wave.path = march.path
	wave.arrivesAt = march.arrivesAt
	server.schedule(world, int(wave.arrivesAt), "wave_arrive", {"waveId": wave.id})
	plan_raids(server, world, wave, 0)
	LocalArmies.plan_intercepts(server, world, wave)
	LocalIce.plan_wave_ice(server, world, wave, at)
	plan_warning(server, world, wave, at)
	if not wave.ritual and world.ritualAt == null:
		var last: Dictionary = {}
		for w in world.waves:
			if last.is_empty() or int(w.index) > int(last.index):
				last = w
		server.announce_wave(world, int(last.index) + 1, int(last.spawnAt))
	changed.append(["world"])


## A front's hatred so far (0 if none).
static func front_hatred(world: Dictionary, front: String) -> float:
	return float(world.get("hatred", {}).get(front, 0.0))


## A front's horde sets out: it takes all of the front's hatred, which is
## drained (db/worlds.ts drainFrontHatred).
static func drain_front_hatred(world: Dictionary, front: String) -> float:
	var taken := front_hatred(world, front)
	if world.has("hatred"):
		world.hatred.erase(front)
	return taken


## A front grows to hate (scheduler/waves.ts angerFront): its next horde to
## set out takes all of it. Each time the front's hatred passes another
## whole 100%, its next horde yet to set out sends out a band of its troops.
static func anger_front(server: LocalServer, world: Dictionary, front: String, amount: float, at: int) -> void:
	if amount <= 0:
		return
	var before := front_hatred(world, front)
	if not world.has("hatred"):
		world.hatred = {}
	world.hatred[front] = before + amount
	var wave := LocalHeroCommands._next_wave(world, front)
	if wave.is_empty():
		return
	for i in LocalWaves.hatred_crossings(before, before + amount):
		var split := LocalWaves.split_band(wave.composition, float(server.data.horde.hatred.bandShare))
		if split.band.is_empty():
			return
		wave.composition = split.rest
		var band := {"id": world.next.wave, "index": wave.index, "front": wave.front, "status": "scheduled", "threat": LocalWaves.threat_of(server.data, split.band),
			"stance": wave.stance, "composition": split.band, "initial": split.band.duplicate(), "spawnAt": at,
			"spawn": null, "targetVillageId": null, "path": null, "arrivesAt": null, "endsAt": null, "rampageEndsAt": null, "struck": [],
			"ritual": false, "leaderId": null, "hatred": 0.0, "bandOf": wave.id}
		world.next.wave += 1
		world.waves.append(band)
		server.schedule(world, at, "wave_spawn", {"waveId": band.id})


## A band sets out (scheduler/waves.ts sendBand): from where its horde is
## (or the horde's wilds, if it hasn't set out) to the nearest player
## village, not the one the horde is after; with none, it scatters.
static func send_band(server: LocalServer, world: Dictionary, band: Dictionary, at: int) -> void:
	var data := server.data
	var horde := server.find_wave(world, int(band.bandOf))
	var land := LocalIce.land_at(data, world, at)
	var targets: Array = []
	for v in world.villages:
		if v.ruin == null and v.ownerAccountId != null and (horde.targetVillageId == null or int(v.id) != int(horde.targetVillageId)):
			targets.append({"id": v.id, "cell": Vector2i(v.q, v.r)})
	var from: Variant = null if horde.status == "scheduled" else LocalWaves.wave_hex_at(horde, at)
	var march: Dictionary = {}
	if not targets.is_empty() and from != null:
		var route: Variant = route_from(data, land, from, targets, band.front, band.composition, {}, LocalWaves.rng_for(int(world.seed), int(band.index), 0x7b), 0.0, world.speed, [], int(band.spawnAt))
		if route != null:
			march = {"spawn": from, "targetVillageId": route.targetVillageId, "path": route.path, "arrivesAt": at + int(route.arrivesMs)}
	elif not targets.is_empty():
		march = plan_march(data, land, band, [], int(world.seed), at, world.speed, {}, targets)
	if march.is_empty():
		band.status = "dispersed"
		band.endsAt = at
		return
	march = hold_for_quiet(world, int(band.spawnAt), march)
	band.status = "marching"
	band.spawn = {"q": march.spawn.x, "r": march.spawn.y}
	band.targetVillageId = march.targetVillageId
	band.path = march.path
	band.arrivesAt = march.arrivesAt
	server.schedule(world, int(band.arrivesAt), "wave_arrive", {"waveId": band.id})
	plan_raids(server, world, band, 0)
	LocalArmies.plan_intercepts(server, world, band)
	LocalIce.plan_wave_ice(server, world, band, at)
	plan_warning(server, world, band, at)


## A horde on an errand (scheduler/waves.ts sendErrand) sets out from its
## front's wilds for its own target: a village, or the Holy City (a village
## gone, the Holy City). With no way there, it scatters.
static func send_errand(server: LocalServer, world: Dictionary, wave: Dictionary, at: int) -> void:
	var data := server.data
	var errand: Dictionary = wave.errand
	if errand.kind in ["avatar", "leshen", "fled"]:
		LocalCultists.send(server, world, wave, at)
		return
	var village: Dictionary = server.find_village(world, int(errand.target)) if errand.target != null else {}
	var target := {"id": village.id, "cell": Vector2i(village.q, village.r)} if not village.is_empty() and village.get("ruin") == null else {"id": null, "cell": Vector2i.ZERO}
	var march := plan_march(data, LocalIce.land_at(data, world, at), wave, [], int(world.seed), at, world.speed, {}, [target])
	if march.is_empty():
		wave.status = "dispersed"
		wave.endsAt = at
		LocalBridgeCommands.after_errand(server, world, wave, "dispersed", at)
		return
	march = hold_for_quiet(world, int(wave.spawnAt), march)
	wave.status = "marching"
	wave.spawn = {"q": march.spawn.x, "r": march.spawn.y}
	wave.targetVillageId = march.targetVillageId
	wave.path = march.path
	wave.arrivesAt = march.arrivesAt
	server.schedule(world, int(wave.arrivesAt), "wave_arrive", {"waveId": wave.id})
	plan_raids(server, world, wave, 0)
	LocalArmies.plan_intercepts(server, world, wave)
	LocalIce.plan_wave_ice(server, world, wave, at)
	plan_warning(server, world, wave, at)


## A march arriving in the group's quiet hours waits outside until they end.
static func hold_for_quiet(world: Dictionary, spawn_at: int, march: Dictionary) -> Dictionary:
	var at := after_quiet(world, int(march.arrivesAt))
	if at <= int(march.arrivesAt):
		return march
	var held := march.duplicate()
	held.path = march.path.duplicate()
	held.path[-1] = march.path[-1].duplicate()
	held.path[-1].atMs = at - spawn_at
	held.arrivesAt = at
	return held


## sim/difficulty.ts afterQuiet, with the world's quiet window.
static func after_quiet(world: Dictionary, at: int) -> int:
	var start: Variant = world.get("quietStart")
	var end: Variant = world.get("quietEnd")
	if start == null or end == null or int(start) == int(end):
		return at
	var day := 1440
	var minute := floori(at / 60000.0)
	var local := posmod(minute + int(world.get("quietUtcOffset", 0)), day)
	var quiet := (local >= int(start) and local < int(end)) if int(start) < int(end) else (local >= int(start) or local < int(end))
	if not quiet:
		return at
	var wait := int(end) - local
	if wait <= 0:
		wait += day
	return (minute + wait) * 60000


## Fear as this world's hordes heed it (Story hordes don't learn).
static func fear_of(server: LocalServer, world: Dictionary) -> Dictionary:
	var weight := float(server.data.difficulty.presets[world.difficulty].fearWeight)
	var weighted := {}
	for key in world.fear:
		weighted[key] = float(world.fear[key]) * weight
	return weighted


## Raids on every standing outpost and every supply point near the rest
## of a march.
## scheduler/outposts.ts outpostSites: every standing outpost, at its level.
static func outpost_sites(world: Dictionary) -> Array:
	var out: Array = []
	for v in world.villages:
		for plot in LocalVillage.outpost_plots(v.state.plots):
			if int(v.state.plots[plot].level) > 0:
				out.append({"cell": LocalVillage.outpost_hex(plot), "level": int(v.state.plots[plot].level)})
	return out


## The events a horde's timetable plans (scheduler/field.ts cancelPlans).
const PLANS := ["outpost_raid", "supply_raid", "field_intercept", "wall_breach"]


## Drops a wave's pending raids, intercepts and breaches: its timetable has changed.
static func cancel_plans(world: Dictionary, wave: Dictionary) -> void:
	world.events = world.events.filter(func(e: Dictionary) -> bool:
		return not (e.status == "pending" and e.type in PLANS and int(e.payload.get("waveId", -1)) == int(wave.id)))


static func plan_raids(server: LocalServer, world: Dictionary, wave: Dictionary, from_ms: int) -> void:
	var outposts: Array = []
	for v in world.villages:
		for plot in LocalVillage.outpost_plots(v.state.plots):
			if int(v.state.plots[plot].level) > 0:
				outposts.append({"villageId": v.id, "plot": plot, "cell": LocalVillage.outpost_hex(plot)})
	schedule_raids(server, world, wave, outposts, from_ms)
	schedule_supply_raids(server, world, wave, world.forts, from_ms)
	LocalEdgeWalls.plan_breaches(server, world, wave, from_ms)


## A supply point has just been placed: hordes still on the march may pass it.
static func supply_point_placed(server: LocalServer, world: Dictionary, point: Dictionary, at: int) -> void:
	var marching: Array = world.waves.filter(func(w: Dictionary) -> bool: return w.status == "marching")
	marching.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.index) < int(b.index))
	for wave in marching:
		schedule_supply_raids(server, world, wave, [point], at - int(wave.spawnAt))


static func schedule_supply_raids(server: LocalServer, world: Dictionary, wave: Dictionary, points: Array, from_ms: int) -> void:
	if wave.path == null:
		return
	var targets: Array = []
	for f in points:
		if f.get("kind", "fort") == "supply" and not f.get("neutral", false):
			targets.append({"fortId": f.id, "cell": Vector2i(f.q, f.r)})
	for raid in raids_along(wave.path, targets, 0, from_ms):
		var payload := {"waveId": wave.id, "fortId": raid.fortId}
		if not server.pending(world, "supply_raid", payload):
			server.schedule(world, int(wave.spawnAt) + int(raid.atMs), "supply_raid", payload)


## An outpost has just been (re)built: hordes still on the march may pass it.
static func outpost_standing(server: LocalServer, world: Dictionary, target: Dictionary, at: int) -> void:
	var marching: Array = world.waves.filter(func(w: Dictionary) -> bool: return w.status == "marching")
	marching.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.index) < int(b.index))
	for wave in marching:
		schedule_raids(server, world, wave, [target], at - int(wave.spawnAt))


static func schedule_raids(server: LocalServer, world: Dictionary, wave: Dictionary, outposts: Array, from_ms: int) -> void:
	if wave.path == null:
		return
	for raid in raids_along(wave.path, outposts, 0, from_ms):
		var payload := {"waveId": wave.id, "villageId": raid.villageId, "plot": raid.plot}
		if not server.pending(world, "outpost_raid", payload):
			server.schedule(world, int(wave.spawnAt) + int(raid.atMs), "outpost_raid", payload)


## The target's owner hears of a horde a few hours before it arrives.
static func plan_warning(server: LocalServer, world: Dictionary, wave: Dictionary, at: int) -> void:
	if wave.targetVillageId == null or wave.arrivesAt == null:
		return
	var target := server.find_village(world, int(wave.targetVillageId))
	var hours := float(server.data.notifications.waveWarningHours) + LocalWalls.warning_hours(server.data, target.state.plots)
	var warn_at := LocalTime.ms(int(wave.arrivesAt) - (hours * LocalTime.MS_PER_HOUR) / world.speed)
	server.schedule(world, warn_at if warn_at > at else at, "wave_warning", {"waveId": wave.id})
