class_name LandRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## land.gd (the server decides). Kept from the local engine.

const SQRT3 := 1.7320508075688772


static func key(h: Vector2i) -> String:
	return "%d,%d" % [h.x, h.y]


## One key for the edge between two neighbours, whichever way round.
static func edge_key(a: Vector2i, b: Vector2i) -> String:
	var ka := key(a)
	var kb := key(b)
	return "%s|%s" % [ka, kb] if ka < kb else "%s|%s" % [kb, ka]


## hexToPixel(h, 1) in doubles (Vector2 is single precision).
static func pixel_x(h: Vector2i) -> float:
	return SQRT3 * h.x + (SQRT3 / 2.0) * h.y


static func pixel_y(h: Vector2i) -> float:
	return 1.5 * h.y


## sim/land.ts roadRepairCost: what repairing a damaged road of `level`
## costs and how long it takes (game seconds): damage.repairShare of
## building that level.
static func road_repair_cost(data: Dictionary, level: int, mountain_pass: bool) -> Dictionary:
	var build := road_level_cost(data, level, mountain_pass)
	var share := float(data.field.road.damage.repairShare)
	var cost := {}
	for kind in build.cost:
		cost[kind] = float(roundi(float(build.cost[kind]) * share))
	return {"cost": cost, "buildSeconds": float(build.buildSeconds) * share}


## sim/land.ts roadConnected: how many of `villages` (cells) the roads
## (edge keys) join to `from`.
static func road_connected(roads: Array, from: Vector2i, villages: Array) -> int:
	var next := {}
	for edge in roads:
		var ends: PackedStringArray = String(edge).split("|")
		for i in 2:
			if not next.has(ends[i]):
				next[ends[i]] = []
			next[ends[i]].append(ends[1 - i])
	var reached := {key(from): true}
	var queue: Array = [key(from)]
	while not queue.is_empty():
		for n in next.get(queue.pop_front(), []):
			if not reached.has(n):
				reached[n] = true
				queue.append(n)
	return villages.filter(func(v: Vector2i) -> bool: return v != from and reached.has(key(v))).size()


## sim/land.ts riverLanes: the steps (edge keys, sorted) a boat built on the
## river edge a-b sails: between neighbouring hexes on the banks of every
## river edge joined to it through a shared bank hex and, with `terrain`
## ({"q,r": id}), across every lake it reaches (its hexes and shores, and
## the rivers flowing into it). `rivers`: [{a, b}].
static func river_lanes(rivers: Array, a: Vector2i, b: Vector2i, terrain := {}) -> Array:
	var water := river_water(rivers, a, b, terrain)
	var lanes := {}
	for k in water:
		for n in HexMath.neighbors(water[k]):
			if water.has(key(n)):
				lanes[edge_key(water[k], n)] = true
	var out: Array = lanes.keys()
	out.sort()
	return out


## The hexes on the water of a-b's river (riverWater): its banks, and the
## lakes it reaches with their shores and rivers. {"q,r": Vector2i}.
static func river_water(rivers: Array, a: Vector2i, b: Vector2i, terrain := {}) -> Dictionary:
	var by_hex := {}
	for i in rivers.size():
		for end in [rivers[i].a, rivers[i].b]:
			if not by_hex.has(key(end)):
				by_hex[key(end)] = []
			by_hex[key(end)].append(i)
	var start := -1
	for i in rivers.size():
		if edge_key(rivers[i].a, rivers[i].b) == edge_key(a, b):
			start = i
			break
	if start < 0:
		return {}
	var state := {"seen": {start: true}, "queue": [start], "water": {}}
	while not state.queue.is_empty():
		var e: Dictionary = rivers[state.queue.pop_front()]
		for end in [e.a, e.b]:
			_reach(end, by_hex, terrain, state)
	return state.water


## A hex on the water (riverLanes): the rivers along it join, and a lake
## beside it is sailed whole, its shores with it.
static func _reach(cell: Vector2i, by_hex: Dictionary, terrain: Dictionary, state: Dictionary) -> void:
	var k := key(cell)
	if state.water.has(k):
		return
	state.water[k] = cell
	for next in by_hex.get(k, []):
		if not state.seen.has(next):
			state.seen[next] = true
			state.queue.append(next)
	var lake: bool = terrain.get(k) == "lake"
	for n in HexMath.neighbors(cell):
		if (terrain.has(key(n)) if lake else terrain.get(key(n)) == "lake"):
			_reach(n, by_hex, terrain, state)


## sim/land.ts edgesMeet: whether edges a|b and c|d meet at a corner.
static func edges_meet(a: Vector2i, b: Vector2i, c: Vector2i, d: Vector2i) -> bool:
	var shared: Array = [a, b].filter(func(h: Vector2i) -> bool: return h == c or h == d)
	if shared.size() != 1:
		return false
	var p: Vector2i = b if a == shared[0] else a
	var q: Vector2i = d if c == shared[0] else c
	return HexMath.neighbors(p).has(q)


## sim/land.ts roadLevelCost: what building a road to `level` costs and how
## long it takes (game seconds), a mountain pass mountainFactor times both.
static func road_level_cost(data: Dictionary, level: int, mountain_pass: bool) -> Dictionary:
	var rules: Dictionary = data.field.road
	var def: Dictionary = rules.levels[level - 1]
	var k := float(rules.mountainFactor) if mountain_pass else 1.0
	var cost := {}
	for kind in def.cost:
		cost[kind] = float(def.cost[kind]) * k
	return {"cost": cost, "buildSeconds": float(def.buildSeconds) * k}
