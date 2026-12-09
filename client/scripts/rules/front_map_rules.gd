class_name FrontMapRules
extends RefCounted
## A front map's roads as the server reckons them (server/src/sim/frontMap.ts):
## which places a path joins, how a route is planned by tapping, and the game
## hours of its legs. The map is the server's fogged view: a path into fog
## has no hours (null) until it is seen.


## The path between two cells (either way round), or -1.
static func path_index(map: Dictionary, a: int, b: int) -> int:
	var paths: Array = map.get("paths", [])
	for i in paths.size():
		var p: Dictionary = paths[i]
		if (int(p.a) == a and int(p.b) == b) or (int(p.a) == b and int(p.b) == a):
			return i
	return -1


## The route after tapping `cell`: a place on it cuts the route back to
## there (the last one is dropped), a place a road leads on to from its end
## is added, a place in the first row starts it afresh; anything else leaves
## it be. The first `fixed` places stay whatever is tapped (an expedition
## under way keeps where it has been and where it is heading).
static func tap(map: Dictionary, steps: Array, cell: int, fixed := 0) -> Array:
	var route := steps.map(func(v: Variant) -> int: return int(v))
	var at := route.find(cell)
	if at >= 0:
		if at < fixed:
			return route.slice(0, fixed)
		return route.slice(0, at if at == route.size() - 1 and at >= fixed else at + 1)
	var cells: Array = map.get("cells", [])
	if cell < 0 or cell >= cells.size():
		return route
	if cell in next_cells(map, route):
		return route + [cell]
	if int(cells[cell].row) == 0 and fixed == 0:
		return [cell]
	return route


## Where a route can go next: from its end, each road on to the next row;
## with no route yet, each place of the first row on a road.
static func next_cells(map: Dictionary, steps: Array) -> Array:
	var cells: Array = map.get("cells", [])
	var out: Array = []
	if steps.is_empty():
		for cell in cells:
			if int(cell.row) == 0 and not cell.get("off", false):
				out.append(int(cell.id))
		return out
	var last := int(steps[-1])
	for p in map.get("paths", []):
		if int(p.a) == last and int(cells[int(p.b)].row) > int(cells[last].row):
			out.append(int(p.b))
	return out


## A wall's tier as game hours to break its gate (field.json edgeWalls,
## as a gatehouse).
static func gate_hours(data: Dictionary, tier: int) -> float:
	if tier <= 0:
		return 0.0
	var walls: Dictionary = data.field.edgeWalls
	var tiers: Array = walls.tiers
	return float(tiers[mini(tiers.size(), tier) - 1].breakHours) * float(walls.gatehouse.breakFactor)


## One leg, in game hours, at `pace` hexes an hour: from the edge into the
## first row (from -1) or along a path, its ford, and the gate of a walled
## place at its end. -1: the path runs into fog.
static func leg_hours(data: Dictionary, map: Dictionary, from: int, to: int, pace: float, gates := true) -> float:
	var rules: Dictionary = data.enemyLands.frontMap.paths
	var cell: Dictionary = map.cells[to]
	var gate := 0.0
	if gates and cell.get("known", false) and cell.get("kind") != null and not cell.get("ruin", false):
		gate = gate_hours(data, int(cell.get("wallTier", 0)))
	var slow := float(rules.pace) / maxf(pace, 0.01)
	if from < 0:
		return float(rules.entryHours) * slow + gate
	var i := path_index(map, from, to)
	if i < 0 or map.paths[i].get("hours") == null:
		return -1.0
	var path: Dictionary = map.paths[i]
	return float(path.hours) * slow + (float(rules.fordHours) if path.get("ford", false) else 0.0) + gate


## A route's game hours in (gates and all) and back out the way it came;
## `fogged` counts the legs into fog, left out of both.
static func route_hours(data: Dictionary, map: Dictionary, route: Array, pace: float) -> Dictionary:
	var hours_in := 0.0
	var hours_out := 0.0
	var fogged := 0
	for i in route.size():
		var from := -1 if i == 0 else int(route[i - 1])
		var leg := leg_hours(data, map, from, int(route[i]), pace)
		if leg < 0.0:
			fogged += 1
			continue
		hours_in += leg
		hours_out += leg_hours(data, map, from, int(route[i]), pace, false)
	return {"in": hours_in, "out": hours_out, "fogged": fogged}


## About how fast an army of `units` marches (its slowest kind; wagons that
## carry the foot are left out of the reckoning, so it can be faster).
static func pace(data: Dictionary, units: Dictionary) -> float:
	var slowest := INF
	for unit in units:
		if int(units[unit]) <= 0:
			continue
		var def: Dictionary = data.units.units.get(unit, {})
		slowest = minf(slowest, float(def.get("speed", 1.0)))
	return 1.0 if slowest == INF else slowest


## The patrol on a path, or {}.
static func patrol_on(map: Dictionary, path: int) -> Dictionary:
	for patrol in map.get("patrols", []):
		if int(patrol.path) == path:
			return patrol
	return {}


## The scouts among `units` (family scout): each fog.scoutsPerRow of them
## sees a row deeper.
static func scouts(data: Dictionary, units: Dictionary) -> int:
	var n := 0
	for unit in units:
		if data.units.units.get(unit, {}).get("family", "") == "scout":
			n += int(units[unit])
	return n


## Rows seen before the army goes in, for a plan's cache.
static func rows_seen(data: Dictionary, scouts_count: int) -> int:
	return floori(scouts_count / maxf(float(data.enemyLands.frontMap.fog.scoutsPerRow), 1.0))


## Troops in a garrison or patrol.
static func troops(units: Dictionary) -> int:
	var n := 0
	for unit in units:
		n += int(units[unit])
	return n
