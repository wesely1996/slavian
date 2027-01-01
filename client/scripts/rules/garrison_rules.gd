class_name GarrisonRules
extends RefCounted
## The Garrison, as the server's sim/garrison.ts has it (the server
## decides): its militia by level, its modules' defenders by their own
## levels, and how many muster back each hour (buildings.json garrison).

const GARRISON := "garrison"


## Every module (buildings of kind "module"), in the data's order.
static func modules(data: Dictionary) -> Array:
	var out := []
	for id in data.buildings.buildings:
		if String(data.buildings.buildings[id].get("kind", "")) == "module":
			out.append(String(id))
	return out


## A module's plot.
static func module_plot(module: String) -> String:
	return "m:" + module


## The militia a Garrison of this level keeps: slingerShare of them
## (rounded down) slingers, the rest militia.
static func militia_at(data: Dictionary, level: int) -> Dictionary:
	var rules: Dictionary = data.buildings.garrison
	var counts: Array = rules.militia
	var count := int(counts[mini(level, counts.size()) - 1]) if level > 0 else 0
	var slingers := floori(count * float(rules.slingerShare))
	var out := {}
	if count - slingers > 0:
		out["militia"] = count - slingers
	if slingers > 0:
		out["militia_slinger"] = slingers
	return out


## The full complement for these building levels: militia and the
## modules' defenders (defenders x level x defenderGrowth^(level-1),
## rounded). None without a Garrison.
static func defenders_wanted(data: Dictionary, levels: Dictionary) -> Dictionary:
	var level := int(levels.get(GARRISON, 0))
	if level <= 0:
		return {}
	var out := militia_at(data, level)
	for module in modules(data):
		var at := int(levels.get(module, 0))
		var per: Variant = data.buildings.buildings[module].get("defenders")
		if at <= 0 or not (per is Dictionary):
			continue
		for unit in per:
			var n := roundi(float(per[unit]) * at * pow(float(data.buildings.garrison.defenderGrowth), at - 1))
			if n > 0:
				out[unit] = int(out.get(unit, 0)) + n
	return out


## What the village's buildings give of an effect (effects x level), such
## as the Drill Yard's garrison.attack.
static func building_bonus(data: Dictionary, levels: Dictionary, key: String) -> float:
	var out := 0.0
	for id in levels:
		var def: Dictionary = data.buildings.buildings.get(id, {})
		var effects: Variant = def.get("effects")
		if effects is Dictionary and effects.has(key):
			out += float(effects[key]) * int(levels[id])
	return out


## How many come back each muster: musterShare (plus the Muster Hall's
## garrison.muster) of the complement, at least one.
static func muster_count(data: Dictionary, wanted: Dictionary, levels: Dictionary) -> int:
	var total := 0
	for unit in wanted:
		total += int(wanted[unit])
	if total == 0:
		return 0
	var share := float(data.buildings.garrison.musterShare) + building_bonus(data, levels, "garrison.muster")
	return maxi(1, roundi(total * share))
