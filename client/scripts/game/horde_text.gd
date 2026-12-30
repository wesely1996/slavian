class_name HordeText
extends RefCounted
## Words and numbers for the horde AI (see server/src/sim/horde.ts and
## data/horde.json): raid or raze, ruins, camps and the Holy City.


## What rebuilding a ruin costs: a share of everything that stood.
static func rebuild_cost(data: Dictionary, plots: Dictionary) -> Dictionary:
	var sum := {"wood": 0.0, "stone": 0.0, "grain": 0.0, "iron": 0.0}
	for id in plots:
		var plot: Dictionary = plots[id]
		var building: Variant = plot.get("building")
		if building == null or not data.buildings.buildings.has(building):
			continue
		var def: Dictionary = data.buildings.buildings[building]
		for level in range(1, int(plot.level) + 1):
			var cost := Rules.level_cost(def, level)
			for kind in sum:
				sum[kind] += float(cost.get(kind, 0))
	var share := float(data.horde.ruins.rebuildCostShare)
	var result := {}
	for kind in sum:
		result[kind] = roundi(sum[kind] * share)
	return result


## "Razed: its faction burns what it takes, nothing nearby can stop it."
static func decision(battle: Dictionary) -> String:
	var choice: Variant = battle.get("decision")
	if not choice is Dictionary:
		return ""
	var reasons: Array = choice.get("reasons", [])
	var verb := UI.t("Razed") if choice.choice == "raze" else UI.t("Raided")
	return verb + (": " + ", ".join(PackedStringArray(reasons)) + "." if not reasons.is_empty() else ".")


## "Bandit camp of the Nomad Horde · 24 strong"
static func camp(camp_: Dictionary, faction: String) -> String:
	var kind := UI.t("Monster lair") if camp_.kind == "lair" else (UI.t("Captives' camp") if camp_.kind == "captives" else (UI.t("Cultists of Černobog") if camp_.kind == "cultists" else UI.t("Bandit camp")))
	return UI.t("%s of the %s · %d strong") % [kind, UI.t(faction), int(camp_.size)]


## What freeing a camp's captives brings: "Free them: 9 Axe Levies join
## the army" / "Free them: their goods, 600 resources, come home".
static func captives(data: Dictionary, reward: Variant, quest: Variant = null) -> String:
	if not reward is Dictionary:
		return ""
	# A hero's army quest camp: the spoils it holds.
	if quest is String and String(quest).begins_with("hero:"):
		var spoils := 0
		for kind in reward.get("resources", {}):
			spoils += int(reward.resources[kind])
		return UI.t("Clear it: %d resources of spoils come home with the army") % spoils
	if reward.has("units"):
		var parts := PackedStringArray()
		for unit in reward.units:
			parts.append("%d %s" % [int(reward.units[unit]), UI.t(data.units.units.get(unit, {}).get("name", unit))])
		return UI.t("Free them: %s join the army that does") % ", ".join(parts)
	var amount := 0
	for kind in reward.resources:
		amount += int(reward.resources[kind])
	return UI.t("Free them: their goods, %d resources, come home with the army") % amount


## "Sanctity 87 / 100"
static func sanctity(world: Dictionary, data: Dictionary) -> String:
	return UI.t("Sanctity %d / %d") % [int(world.get("sanctity", 0)), int(data.horde.holyCity.sanctity)]


## "Ambushed near (2, -1): lost Wood 200" / "Beat off an ambush near (2, -1)".
static func ambush(report: Variant) -> String:
	if not report is Dictionary:
		return ""
	var where := "(%d, %d)" % [int(report.q), int(report.r)]
	if report.beatenOff:
		return UI.t("Its escort beat off an ambush near %s") % where
	var parts := PackedStringArray()
	for kind in ["wood", "stone", "grain", "iron"]:
		if int(report.lost.get(kind, 0)) > 0:
			parts.append(UI.t("%s %d") % [UI.resource_name(kind), int(report.lost[kind])])
	return UI.t("Ambushed near %s: lost %s") % [where, ", ".join(parts) if not parts.is_empty() else UI.t("nothing")]


## "Cleared the lair at (3, 1): 9 fell, we lost 2." for an army storming a camp.
static func assault(battle: Dictionary, lost: Dictionary) -> String:
	var where := UI.t("the camp at (%d, %d)") % [int(battle.q), int(battle.r)]
	if battle.status == "cleared":
		return UI.t("Cleared %s: %d fell, we lost %d.") % [where, int(lost.attacker), int(lost.defender)]
	return UI.t("Driven off from %s: %d of them fell, we lost %d.") % [where, int(lost.attacker), int(lost.defender)]


## Whether the player rebuilds a ruin for free (sim/horde.ts rebuildsFree):
## none of their villages stands, and none of their ruins is being rebuilt.
static func rebuilds_free(villages: Array, account_id: int) -> bool:
	return HordeRules.rebuilds_free(villages, account_id)


## Whom a front's hordes are after, strongest aggro first: "Their grudge:
## Ola 45% (4.5 hexes nearer), Tester 10% (1 hex nearer)" ("": nobody).
static func aggro_line(members: Array, front: String, per_hatred: float, max_lure: float) -> String:
	var rows: Array = []
	for member in members:
		var n := float(member.get("aggro", {}).get(front, 0.0)) if member.get("aggro") is Dictionary else 0.0
		if n >= 0.01:
			rows.append([n, String(member.get("displayName", ""))])
	if rows.is_empty():
		return ""
	rows.sort_custom(func(a: Array, b: Array) -> bool: return a[0] > b[0] or (a[0] == b[0] and a[1] < b[1]))
	var parts := PackedStringArray()
	for row in rows:
		var hexes := minf(max_lure, float(row[0]) * per_hatred)
		parts.append(UI.t("%s %d%% (%s hexes nearer)") % [row[1], roundi(float(row[0]) * 100.0), String.num(hexes, 1)])
	return UI.t("Their grudge: %s") % ", ".join(parts)
