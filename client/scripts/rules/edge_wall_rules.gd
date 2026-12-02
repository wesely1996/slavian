class_name EdgeWallRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_walls.gd (the server decides). Kept from the local engine.


## What raising a wall (or a gatehouse) to `tier` costs.
static func tier_cost(data: Dictionary, kind: String, tier: int) -> Dictionary:
	var rules: Dictionary = data.field.edgeWalls
	var base: Dictionary = rules.tiers[tier - 1].cost
	if kind == "wall":
		return base.duplicate()
	var gate: Dictionary = rules.gatehouse
	var iron: Array = gate.iron
	var out := {}
	for r in ["wood", "stone", "grain", "iron"]:
		out[r] = WaveRules.js_round(float(base[r]) * float(gate.costFactor)) + (int(iron[tier - 1] if tier - 1 < iron.size() else iron[-1]) if r == "iron" else 0)
	return out


## How long raising it to `tier` takes, in game seconds.
static func tier_seconds(data: Dictionary, kind: String, tier: int) -> float:
	var seconds := float(data.field.edgeWalls.tiers[tier - 1].buildSeconds)
	return seconds * float(data.field.edgeWalls.gatehouse.timeFactor) if kind == "gate" else seconds


## Making a standing wall of `tier` a gatehouse: what the gatehouse of that
## tier costs and takes beyond the wall ({cost, seconds}).
static func gate_conversion(data: Dictionary, tier: int) -> Dictionary:
	var gate := tier_cost(data, "gate", tier)
	var wall := tier_cost(data, "wall", tier)
	var cost := {}
	for r in ["wood", "stone", "grain", "iron"]:
		cost[r] = maxi(0, int(gate[r]) - int(wall[r]))
	return {"cost": cost, "seconds": maxf(0.0, tier_seconds(data, "gate", tier) - tier_seconds(data, "wall", tier))}


## How many game hours a horde takes to tear it down ({gate, tier}).
static func break_hours(data: Dictionary, wall: Dictionary) -> float:
	var hours := float(data.field.edgeWalls.tiers[maxi(1, int(wall.tier)) - 1].breakHours)
	return hours * float(data.field.edgeWalls.gatehouse.breakFactor) if wall.gate else hours


## The fort wall ring level a gatehouse of `tier` counts as.
static func gate_ring_level(data: Dictionary, tier: int) -> int:
	var levels: Array = data.field.edgeWalls.gatehouse.fortRingLevels
	return int(levels[mini(levels.size(), maxi(1, tier)) - 1])


## The world's walls in the server's order (by their ends).
static func listed(world: Dictionary) -> Array:
	var out: Array = world.get("walls", []).duplicate()
	out.sort_custom(func(x: Dictionary, y: Dictionary) -> bool:
		var p := [x.a.x, x.a.y, x.b.x, x.b.y, int(x.get("side", 0))]
		var q := [y.a.x, y.a.y, y.b.x, y.b.y, int(y.get("side", 0))]
		for i in 5:
			if p[i] != q[i]:
				return p[i] < q[i]
		return false)
	return out


## The gatehouse of the fort's owner on an edge of its hex (the strongest),
## merged with it as its outermost ring; {} for none.
static func fort_gatehouse(world: Dictionary, cell: Vector2i, owner: Variant) -> Dictionary:
	var around := {}
	for n in HexMath.neighbors(cell):
		around[LandRules.edge_key(cell, n)] = true
	var best := {}
	for w in listed(world):
		if w.kind == "gate" and w.status != "building" and w.ownerAccountId == owner and around.has(LandRules.edge_key(w.a, w.b)):
			if best.is_empty() or int(w.tier) > int(best.tier):
				best = w
	return best
