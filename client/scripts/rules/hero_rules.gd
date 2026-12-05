class_name HeroRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sim_heroes.gd (the server decides). Kept from the local engine.


static func combine(a: Dictionary, b: Dictionary) -> Dictionary:
	var sum := a.duplicate()
	for key in b:
		sum[key] = float(sum.get(key, 0.0)) + float(b[key])
	return sum


static func roster_bonuses(data: Dictionary, kind: Variant) -> Dictionary:
	if kind == null or not data.heroes.roster.has(kind):
		return {}
	var def: Dictionary = data.heroes.roster[kind]
	var out := combine({}, def.effects)
	for t in def.traits:
		out = combine(out, t.effects)
	return out


static func hero_factor(data: Dictionary, kind: Variant, key: String) -> float:
	return maxf(0.1, 1.0 + float(roster_bonuses(data, kind).get(key, 0.0)))


## How long a wound keeps the hero down; a Hero's Hall (of `hall_level`) in
## the village it lies in shortens it.
static func wound_ms(data: Dictionary, world_speed: float, kind: Variant = null, hall_level := 0) -> int:
	return WaveRules.js_round((float(data.heroes.woundHours) * 3600000.0 * hero_factor(data, kind, "woundTime") * GeneralRules.hall_recovery(data, hall_level)) / world_speed)


# --- Quests (sim/quests.ts) -------------------------------------------------------


## Friendly ground (server sim/heroes.ts friendlyGround): inside the
## heartland (`radius`, -1: unbounded) and within heroes.json `assignRange`
## hexes of a village or fort of the group's (`holds`).
static func friendly_ground(data: Dictionary, cell: Vector2i, radius: int, holds: Array) -> bool:
	if radius >= 0 and HexMath.distance(cell, Vector2i.ZERO) > radius:
		return false
	var reach := int(data.heroes.get("assignRange", 0))
	for h in holds:
		if HexMath.distance(cell, h) <= reach:
			return true
	return false
