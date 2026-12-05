class_name ArmyRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_armies.gd (the server decides). Kept from the local engine.


## An army storms a camp (or a site's guardians): {cleared, rounds, armyNow,
## campNow, fallen}. `champions`: its hero and general fighting in its ranks;
## `stats_without_hero`: its stats once the hero has fallen; `army_last_stand`:
## it fights to the last man.
static func assault(data: Dictionary, army: Dictionary, army_stats: Callable, army_stance: String, camp: Dictionary, front: String, seed_value: int, id: int,
		champions: Array = [], stats_without_hero: Callable = Callable(), ground: Variant = null, lines: Variant = null, season := 1.0, army_last_stand := false) -> Dictionary:
	var camp_stats := BattleRules.enemy_stats(data, front)
	var stance: String = data.camps.assault.stance
	var fallen: Array = []
	var fighting: Array = champions.duplicate()
	var stats_now := func(unit: String) -> Dictionary:
		return (stats_without_hero if "hero" in fallen and stats_without_hero.is_valid() else army_stats).call(unit)
	var army_now := army.duplicate()
	var camp_now := camp.duplicate()
	var rounds: Array = []
	# Burning and poison carry from round to round.
	var afflictions := BattleRules.no_afflictions()
	var line_state: Variant = null
	for round in range(1, int(data.battle.maxRounds) + 1):
		var result := BattleRules.resolve_round(data, {"units": army_now, "stance": army_stance, "stats": stats_now, "home": false, "champions": fighting},
			{"units": camp_now, "stance": stance, "stats": camp_stats, "home": true}, BattleRules.battle_rng(seed_value, id + 0x10000, round), afflictions, ground,
			LineRules.lines_for(lines, round, line_state) if lines is Dictionary else null, season)
		afflictions = result.afflictions
		line_state = result.lines.state if result.has("lines") else null
		for c in result.attackerFallen[0]:
			fallen.append(c)
		fighting = fighting.filter(func(c: Dictionary) -> bool: return not c.id in fallen)
		army_now = CampRules.subtract_units(army_now, result.attackerLosses)
		camp_now = CampRules.subtract_units(camp_now, result.defenderLosses)
		var entry := LineRules.lines_log(result.get("lines"))
		entry.merge({"round": round, "attackerLosses": result.attackerLosses, "defenderLosses": result.defenderLosses,
			"attackerLeft": BattleRules.total(army_now), "defenderLeft": BattleRules.total(camp_now)})
		rounds.append(entry)
		var outcome := BattleRules.battle_outcome(data, {"round": round, "attackerStance": army_stance, "attackerInitial": army, "attackerNow": army_now,
			"defenderStance": stance, "defenderInitial": camp, "defenderNow": camp_now, "attackerLastStand": army_last_stand})
		# "raided": the defenders (the camp) broke; "defended": the army did.
		if outcome != "ongoing":
			return {"cleared": outcome == "raided", "rounds": rounds, "armyNow": army_now, "campNow": camp_now, "fallen": fallen}
	return {"cleared": false, "rounds": rounds, "armyNow": army_now, "campNow": camp_now, "fallen": fallen}
