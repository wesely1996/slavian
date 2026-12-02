class_name UnlockRules
extends RefCounted
## What research and the enemy's strongholds unlock, as the server's
## sim/unlocks.ts has it (the server decides): building levels past 6
## (`buildLevelCap`), each training building's third-tier troops
## (`unlock.<building>`), and the elite troops (`unlock.elite`).

const BASE_LEVEL_CAP := 6
const TIER_THREE_LEVEL := 7
const ELITE_KEY := "unlock.elite"


## How high any building may rise with these bonuses.
static func level_cap(bonuses: Dictionary) -> int:
	return BASE_LEVEL_CAP + int(bonuses.get("buildLevelCap", 0))


## The name of the tech that lets buildings reach `level` ("" if none).
static func level_tech(data: Dictionary, level: int) -> String:
	var techs: Array = data.research.techs.values().filter(func(t: Dictionary) -> bool: return t.effects.has("buildLevelCap"))
	techs.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a.academyLevel) < int(b.academyLevel))
	var cap := BASE_LEVEL_CAP
	for tech in techs:
		cap += int(tech.effects.buildLevelCap)
		if cap >= level:
			return String(tech.name)
	return ""


## What a unit still waits for: {} (nothing), {"tech": name} or {"elite": true}.
static func unit_problem(data: Dictionary, unit: String, bonuses: Dictionary) -> Dictionary:
	var def: Dictionary = data.units.units.get(unit, {})
	if def.is_empty() or def.get("clan") != null or int(def.requiresLevel) < TIER_THREE_LEVEL:
		return {}
	var key := "unlock.%s" % def.building
	for tech in data.research.techs.values():
		if tech.effects.has(key) and float(bonuses.get(key, 0)) <= 0.0:
			return {"tech": String(tech.name)}
	if def.get("elite", false) and float(bonuses.get(ELITE_KEY, 0)) <= 0.0:
		return {"elite": true}
	return {}
