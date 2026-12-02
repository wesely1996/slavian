class_name SmithingRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_smithing.gd (the server decides). Kept from the local engine.

const LINES := ["attack", "defense", "health", "speed", "burn", "poison"]


## A line that forges an affliction (burn, poison) rather than a stat.
static func is_affliction(line: String) -> bool:
	return line in BattleRules.AFFLICTIONS


## The lines a unit can be improved along: a stat it has, and an affliction
## for the families (or engines) it serves, for a unit that strikes and
## doesn't already carry it.
static func smith_lines(data: Dictionary, unit: String) -> Array:
	var def: Dictionary = data.units.units.get(unit, {})
	if def.is_empty():
		return []
	return LINES.filter(func(line: String) -> bool:
		if not is_affliction(line):
			return float(def.get(line, 0)) > 0
		var rules: Dictionary = data.smithing.lines[line]
		var serves: bool = def.family in rules.get("families", []) or (rules.get("engines", false) == true and def.get("engine", false) == true)
		return serves and float(def.attack) > 0 and not line in def.get("inflicts", []))


static func line_levels(data: Dictionary, line: String) -> int:
	return int(data.smithing.lines[line].get("levels", data.smithing.levels))


static func smithy_level_for(data: Dictionary, line: String, level: int) -> int:
	var levels: Array = data.smithing.lines[line].get("smithyLevels", data.smithing.smithyLevels)
	return int(levels[level - 1]) if level - 1 < levels.size() else 1


## The level a line's `level` is priced and timed as.
static func priced_level(data: Dictionary, line: String, level: int) -> int:
	return int(data.smithing.lines[line].get("costLevel", 1)) + level - 1


## sim/smithing.ts smithCost; blessed by the forge god, cheaper.
static func smith_cost(data: Dictionary, unit: String, line: String, level: int, blessed := false) -> Dictionary:
	var def: Dictionary = data.units.units[unit]
	var priced := priced_level(data, line, level)
	var factor := float(data.events.blessings.forge.costFactor) if blessed else 1.0
	var out := {}
	for kind in LedgerRules.KINDS:
		out[kind] = WaveRules.js_round(float(def.cost[kind]) * float(data.smithing.costFactor) * priced * factor)
	return out


## Game hours forging takes (before the Blacksmith's bonus and world speed).
static func smith_hours(data: Dictionary, unit: String, line: String, level: int, blessed := false) -> float:
	var def: Dictionary = data.units.units[unit]
	return (float(data.smithing.hours.base) + float(data.smithing.hours.perTier) * float(def.requiresLevel)) * priced_level(data, line, level) \
		* (float(data.events.blessings.forge.timeFactor) if blessed else 1.0)
