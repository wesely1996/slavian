class_name MercenaryText
extends RefCounted
## The Mercenary Camp's side of the map (server/src/sim/mercenaries.ts,
## data/units.json mercenaries): which of your villages can hire a bandit
## camp whole, and what it brings.


## Your nearest village with a Mercenary Camp within `reach` hexes of the
## camp at `cell` ({} if none), the lower id first on a tie.
static func hiring_village(villages: Array, cell: Vector2i, reach: int) -> Dictionary:
	var best := {}
	var best_distance := reach + 1
	for village in villages:
		if village.get("ruin") != null or int(village.get("levels", {}).get("mercenary_camp", 0)) < 1:
			continue
		var d := HexMath.distance(Vector2i(int(village.q), int(village.r)), cell)
		if d < best_distance or (d == best_distance and not best.is_empty() and int(village.id) < int(best.id)):
			best = village
			best_distance = d
	return best


## "They would serve as: Sellsword ×30, Hired Bowman ×10".
static func offer_line(data: Dictionary, offer: Dictionary) -> String:
	return UI.t("They would serve as: %s") % ArmyText.units_text(offer.get("units", {}), data.units.units)
