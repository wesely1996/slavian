class_name GroundRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sim_ground.gd (the server decides). Kept from the local engine.


## A player's terrain shares from their bonuses (terrain.<feature>.<stat>,
## their clan's) on top of the unit's own.
static func player_shares(own: Variant, bonuses: Dictionary) -> Variant:
	var out: Variant = null
	for key in bonuses:
		var parts := String(key).split(".")
		if parts.size() != 3 or parts[0] != "terrain" or not (parts[2] in ["attack", "defense"]):
			continue
		if out == null:
			out = own.duplicate(true) if own is Dictionary else {}
		var now: Dictionary = out.get(parts[1], {}).duplicate()
		now[parts[2]] = float(now.get(parts[2], 0.0)) + float(bonuses[key])
		out[parts[1]] = now
	return out if out != null else own


## What `ground` makes of a unit of `family` with its own `shares`: its
## attack and defense factors.
static func factors(data: Dictionary, ground: Variant, family: String, shares: Variant) -> Dictionary:
	if not (ground is Dictionary):
		return {"attack": 1.0, "defense": 1.0}
	var rules: Dictionary = data.battle.terrain
	var family_shares: Dictionary = rules.families.get(family, {})
	var own: Dictionary = shares if shares is Dictionary else {}
	var attack := 0.0
	var defense := 0.0
	for feature in ground:
		var count := int(ground[feature])
		if count == 0:
			continue
		var times := float(mini(count, int(rules.maxStack)))
		for s in [family_shares.get(feature), own.get(feature)]:
			if s is Dictionary:
				attack += float(s.get("attack", 0.0)) * times
				defense += float(s.get("defense", 0.0)) * times
	return {"attack": maxf(0.0, 1.0 + attack), "defense": maxf(0.0, 1.0 + defense)}
