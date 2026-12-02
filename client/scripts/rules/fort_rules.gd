class_name FortRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sim_forts.gd (the server decides). Kept from the local engine.


static func level_of(plots: Dictionary, plot: String) -> int:
	return int(plots.get(plot, {}).get("level", 0))


static func _is_wall(plot: String) -> bool:
	return plot.length() == 2 and plot[0] == "w" and plot[1] in ["0", "1", "2"]


static func _is_tower(plot: String) -> bool:
	if plot.length() < 4 or plot[0] != "t" or not (plot[1] in ["0", "1", "2"]) or plot[2] != "-":
		return false
	return plot.substr(3).is_valid_int() and not plot.substr(3).begins_with("+") and not plot.substr(3).begins_with("-")


## The ring a wall or tower plot belongs to (0 inner, 2 outer), or -1.
static func ring_of(plot: String) -> int:
	return int(plot[1]) if _is_wall(plot) or _is_tower(plot) else -1


## The building a plot holds or would hold (fortBuildingDef), or {}.
static func building_def(data: Dictionary, plot: String, kind: String) -> Dictionary:
	if plot == "keep" or plot == "storage" or plot == "garrison":
		return data.forts.buildings[plot] if kind == plot else {}
	var ring := ring_of(plot)
	if ring < 0:
		return {}
	var wall := _is_wall(plot)
	var def: Dictionary = data.buildings.buildings.get(kind, {})
	if def.is_empty() or def.kind != ("wall" if wall else "tower"):
		return {}
	if not wall and not data.walls.towers.has(kind):
		return {}
	var factor := float(data.forts.rings[ring].costFactor)
	return {"name": def.name, "cost": VillageRules.resources(func(k: String) -> int: return WaveRules.js_round(float(def.cost[k]) * factor)),
		"costGrowth": def.costGrowth, "buildSeconds": def.buildSeconds, "timeGrowth": def.timeGrowth,
		"maxLevel": data.forts.wallMaxLevel if wall else data.forts.towerMaxLevel}


static func level_cost(def: Dictionary, level: int) -> Dictionary:
	var factor := pow(float(def.costGrowth), level - 1)
	return VillageRules.resources(func(kind: String) -> int: return WaveRules.js_round(float(def.cost[kind]) * factor))


## Real-time milliseconds.
static func build_ms(def: Dictionary, level: int, world_speed: float) -> int:
	return WaveRules.js_round((float(def.buildSeconds) * pow(float(def.timeGrowth), level - 1) * 1000.0) / world_speed)


## Why `kind` can't rise a level on `plot` ("" when it can).
static func build_problem(data: Dictionary, plots: Dictionary, work: Variant, plot: String, kind: String) -> String:
	if work != null:
		return "Something is already being built in this fort"
	var def := building_def(data, plot, kind)
	if def.is_empty():
		return "That cannot be built there"
	var now: Variant = plots.get(plot)
	if now != null and now.kind != kind:
		return "Something else stands there"
	var level := (int(now.level) if now != null else 0) + 1
	if level > int(def.maxLevel):
		return "It is at its highest level"
	var ring := ring_of(plot)
	if ring >= 0:
		var rule: Dictionary = data.forts.rings[ring]
		if level_of(plots, "keep") < int(rule.keepLevel):
			return "The %s needs the Keep at level %d" % [String(rule.name).to_lower(), int(rule.keepLevel)]
		if not _is_wall(plot):
			var wall := level_of(plots, "w%d" % ring)
			if wall == 0:
				return "Build the wall first"
			if level > wall:
				return "A tower cannot rise above its wall"
			if int(plot.substr(3)) >= int(rule.slots):
				return "That cannot be built there"
	return ""


## How far the Keep's zone of influence reaches.
static func zone_radius(data: Dictionary, plots: Dictionary) -> int:
	var keep := level_of(plots, "keep")
	if keep == 0:
		return 0
	return int(data.forts.zone.base) + floori(float(keep - 1) / float(data.forts.zone.every))


## Whether `cell` lies in the zone of a standing fort built by `village_id`.
static func in_zone(data: Dictionary, forts: Array, village_id: int, cell: Vector2i) -> bool:
	for f in forts:
		if f.get("kind", "fort") == "fort" and f.status == "standing" and f.villageId != null and int(f.villageId) == village_id \
				and HexMath.distance(cell, Vector2i(int(f.q), int(f.r))) <= zone_radius(data, f.get("plots", {})):
			return true
	return false


## The grain a fort or supply point keeps at most.
static func grain_capacity(data: Dictionary, fort: Dictionary) -> float:
	if fort.get("kind", "fort") == "supply":
		return float(data.field.supplyPoint.grainCapacity)
	return float(data.forts.storage.grainBase) + float(data.forts.storage.grainPerLevel) * level_of(fort.get("plots", {}), "storage")


## The grain a standing fort eats a game hour (its defenders' too).
static func upkeep(data: Dictionary, plots: Dictionary, defenders := {}) -> float:
	var men := 0
	for unit in defenders:
		men += int(defenders[unit])
	return float(data.forts.upkeep.grainPerHour) + float(data.forts.upkeep.perKeepLevel) * level_of(plots, "keep") + float(data.forts.upkeep.perDefender) * men


## The defenders the Fort Garrison keeps at its level.
static func defenders_wanted(data: Dictionary, plots: Dictionary) -> Dictionary:
	var level := level_of(plots, "garrison")
	var out := {}
	for unit in data.forts.garrison.perLevel:
		var n := int(data.forts.garrison.perLevel[unit]) * level
		if n > 0:
			out[unit] = n
	return out
