class_name FortText
extends RefCounted
## Words for a fort's buildings (data/forts.json): what each does at its
## level, and what its next level adds.


## The defenders a Militia Garrison of `level` keeps, in all.
static func defenders_at(data: Dictionary, level: int) -> int:
	var wanted := FortRules.defenders_wanted(data, {"garrison": {"kind": "garrison", "level": level}})
	var total := 0
	for unit in wanted:
		total += int(wanted[unit])
	return total


## "Spearman 4 · Archer 4 · Horse Raider 2" for the defenders a Militia
## Garrison of `level` keeps.
static func defenders_line(data: Dictionary, level: int) -> String:
	var wanted := FortRules.defenders_wanted(data, {"garrison": {"kind": "garrison", "level": level}})
	var parts := PackedStringArray()
	for unit in wanted:
		parts.append("%s %d" % [UI.t(String(data.units.units.get(unit, {}).get("name", unit))), int(wanted[unit])])
	return " · ".join(parts)


## What the fort's building on `plot` (of `kind`) does at `level`, and what
## its next level adds; `plots` are the fort's (for the Keep's next tier).
static func effect(data: Dictionary, plot: String, kind: String, level: int, speed := 1.0) -> String:
	if plot.begins_with("w"):
		return WallText.wall_effect(data, level)
	if FortRules.ring_of(plot) >= 0:
		return WallText.tower_effect(data, kind, level, speed)
	var def: Dictionary = data.forts.buildings.get(plot, {})
	var top := int(def.get("maxLevel", 10))
	var now := _at(data, plot, level) if level > 0 else UI.t("Not built yet")
	now = now.left(1).to_upper() + now.substr(1)
	if level >= top:
		return now + "."
	return UI.t("%s. Level %d: %s.") % [now, level + 1, _at(data, plot, level + 1)]


## What an inner building or the Keep does at `level`, in a few words.
static func _at(data: Dictionary, plot: String, level: int) -> String:
	var effects: Dictionary = data.forts.buildings.get(plot, {}).get("effectsPerLevel", {})
	match plot:
		"keep":
			var tiers: Array = data.forts.tiers
			var tier: Dictionary = tiers[clampi(level, 1, tiers.size()) - 1]
			var rings := 0
			for ring in data.forts.rings:
				if level >= int(ring.keepLevel):
					rings += 1
			var zone := int(data.forts.zone.base) + floori(float(level - 1) / float(data.forts.zone.every))
			return UI.t("a %s: its buildings rise to level %d, %d wall rings, a zone of %d hexes") % [UI.t(String(tier.name)), int(tier.buildingCap), rings, zone]
		"garrison":
			return UI.t("%d defenders (%s)") % [defenders_at(data, level), defenders_line(data, level)]
		"range":
			return UI.t("archers fighting at the fort strike %d%% harder") % roundi(float(effects.get("attack.archers", 0.0)) * level * 100.0)
		"granary":
			return UI.t("keeps %d grain") % int(FortRules.grain_capacity(data, {"plots": {"granary": {"kind": "granary", "level": level}}}))
		"smithy":
			return UI.t("troops fighting at the fort strike %d%% harder and hold %d%% better") % [roundi(float(effects.get("attack.all", 0.0)) * level * 100.0), roundi(float(effects.get("defense.all", 0.0)) * level * 100.0)]
		"yard":
			return UI.t("caravans bringing it grain carry %d%% more") % roundi(float(effects.get("caravanCapacity", 0.0)) * level * 100.0)
	return ""
