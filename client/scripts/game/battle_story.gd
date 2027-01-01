class_name BattleStory
extends RefCounted
## A battle round by round, for the battle screen: what each side had after
## any round, its squads as map blocks, and what happened, in words. The
## enemy is always the attacker (a horde, or a camp's or site's guardians);
## our side, garrison and armies, the defender (server/src/sim/battle.ts).

## Front to back: the order squads are drawn in, from the line of battle.
const FAMILY_ROWS := ["infantry", "cavalry", "archers", "scout"]
## At most this many blocks for a side's biggest squad.
const MAX_BLOCKS := 8


## Each side's units after `round` rounds (0: as the battle began). Armies
## join the defenders in their round; harassers ride off after it.
static func units_at(battle: Dictionary, round: int) -> Dictionary:
	var attacker := _copy(battle.get("attackerInitial", {}))
	var defender := _copy(battle.get("defenderInitial", {}))
	for entry in battle.get("rounds", []):
		if int(entry.round) > round:
			break
		var joined: Array = entry.get("joined", [])
		for army in joined:
			_add(defender, army.units)
		_subtract(attacker, entry.attackerLosses)
		_subtract(defender, entry.defenderLosses)
		for army in joined:
			if army.orders == "harass":
				_subtract(defender, army.units)
		# Armies that broke fall back with what they have left.
		for army in entry.get("broke", []):
			_subtract(defender, army.get("units", {}))
	return {"attacker": attacker, "defender": defender}


## How many men one block stands for, so the side's biggest squad (at the
## start) fits in MAX_BLOCKS.
static func per_block(units: Dictionary) -> int:
	var most := 0
	for unit in units:
		most = maxi(most, int(units[unit]))
	return maxi(1, ceili(most / float(MAX_BLOCKS)))


## A side's squads: one per unit type, in rows by family (front first):
## [{unit, family, start, now, blocks, alive}], `blocks` drawn in all and
## `alive` of them still standing.
static func squads(data: Dictionary, start: Dictionary, now: Dictionary) -> Array:
	var per := per_block(start)
	var out := []
	for unit in start:
		var count := int(start[unit])
		if count <= 0:
			continue
		var left := int(now.get(unit, 0))
		out.append({
			"unit": unit,
			"family": unit_family(data, unit),
			"start": count,
			"now": left,
			"blocks": ceili(count / float(per)),
			"alive": ceili(left / float(per)),
		})
	out.sort_custom(func(a: Dictionary, b: Dictionary) -> bool:
		var ra := FAMILY_ROWS.find(a.family)
		var rb := FAMILY_ROWS.find(b.family)
		return ra < rb if ra != rb else int(a.start) > int(b.start))
	return out


## A unit's name, ours or any front's.
static func unit_name(data: Dictionary, unit: String) -> String:
	var def := _unit_def(data, unit)
	return UI.t(String(def.get("name", unit.replace("_", " ").capitalize())))


## A siege engine (rams, catapults, ladders, siege towers), as
## server/src/sim/walls.ts isEngine sees it.
static func is_engine(data: Dictionary, unit: String) -> bool:
	var def := _unit_def(data, unit)
	return float(def.get("siege", 0.0)) >= 6.0 or float(def.get("escalade", 0.0)) > 0.0


## How many men a climbing engine (ladders, siege towers) carries over
## walls a round; 0 for anything else.
static func escalade(data: Dictionary, unit: String) -> float:
	return float(_unit_def(data, unit).get("escalade", 0.0))


static func unit_family(data: Dictionary, unit: String) -> String:
	return String(_unit_def(data, unit).get("family", "infantry"))


## "32 Grey Wolves and 12 Leshy's Thralls" (counts above zero, biggest first).
static func units_text(data: Dictionary, units: Dictionary) -> String:
	var keys := units.keys().filter(func(u: String) -> bool: return int(units[u]) > 0)
	keys.sort_custom(func(a: String, b: String) -> bool: return int(units[a]) > int(units[b]))
	var parts := PackedStringArray()
	for unit in keys:
		parts.append(UI.t("%d %s") % [int(units[unit]), plural(unit_name(data, unit), int(units[unit]))])
	if parts.is_empty():
		return UI.t("no one")
	if parts.size() == 1:
		return parts[0]
	return ", ".join(parts.slice(0, parts.size() - 1)) + UI.t(" and ") + parts[-1]


static func plural(name: String, count: int) -> String:
	if count == 1 or TranslationServer.get_locale().begins_with("sr"):
		return name
	if name.ends_with("man"):
		return name.trim_suffix("man") + "men"
	if name.ends_with("f"):
		return name.trim_suffix("f") + "ves"
	if name.ends_with("s") or name.ends_with("x"):
		return name + "es"
	return name + "s"


## What the battle looked like before the first blow. `ctx` names things:
## {enemy: "the Monsters of the North", place: "Vesna's village",
## led_by: "Khan Konchak", leader_after: how the battle left them,
## village_name: Callable}.
static func opening(data: Dictionary, battle: Dictionary, ctx: Dictionary) -> String:
	var stance := String(battle.get("attackerStance", "balanced")).replace("_", " ")
	var text := UI.t("%s came on, %s, with %s. %s held with %s.") % [
		_sentence(ctx.get("enemy", UI.t("the horde"))), stance, units_text(data, battle.get("attackerInitial", {})),
		_sentence(ctx.get("place", UI.t("the village"))), units_text(data, battle.get("defenderInitial", {}))]
	if ctx.get("led_by", "") != "":
		text += UI.t(" %s led them.") % ctx.led_by
	var setup: Dictionary = battle.get("setup", {}) if battle.get("setup") is Dictionary else {}
	if setup.has("wall"):
		text += UI.t(" Our %s stood between them (%d to batter down).") % [WallText.tier(data, int(setup.wall.level)).to_lower(), int(setup.wall.max)]
	if setup.has("siege"):
		var engine: String = setup.siege.engine
		text += UI.t(" They built %s before the assault.") % units_text(data, {engine: int(setup.siege.count)})
	var ground := BattleText.setup_text(battle)
	if ground != "":
		text += UI.t(" The ground favoured us: %s.") % ground.to_lower()
	return text


## The maneuvers of a round (battle.json lines): who flanked, closed a
## pincer or encircled whom, and who broke through.
static func maneuver_lines(battle: Dictionary, entry: Dictionary) -> PackedStringArray:
	var out := PackedStringArray()
	# Storming a camp, a site or a raid's stage, we are the side that attacks.
	var setup: Dictionary = battle.get("setup", {}) if battle.get("setup") is Dictionary else {}
	var ours := "attacker" if battle.get("campId") != null or battle.get("siteId") != null or setup.get("raid") != null else "defender"
	var m: Variant = entry.get("maneuver")
	if m is Dictionary:
		var we: bool = m.by == ours
		match String(m.kind):
			"flank":
				out.append(UI.t("Our men outflanked them: the troops beyond the line fall on their flank.") if we else UI.t("They outflanked us: their troops beyond the line fall on our flank."))
			"pincer":
				out.append(UI.t("Our men closed a pincer on both their flanks.") if we else UI.t("They closed a pincer on both our flanks."))
			"encircle":
				out.append(UI.t("Our men surrounded them.") if we else UI.t("They surrounded us."))
	var b: Variant = entry.get("breakthrough")
	if b is Dictionary:
		out.append(UI.t("Our men cut down their surplus and broke through!") if b.by == ours else UI.t("They cut down our surplus and broke through!"))
	return out


## Round `round` (from 1) in a few sentences.
static func narrate(data: Dictionary, battle: Dictionary, round: int, ctx: Dictionary) -> String:
	var rounds: Array = battle.get("rounds", [])
	if round < 1 or round > rounds.size():
		return ""
	var entry: Dictionary = rounds[round - 1]
	var lines := PackedStringArray()
	var village_name: Callable = ctx.get("village_name", func(_id: Variant) -> String: return UI.t("a neighbour"))
	if entry.get("volley", false):
		lines.append(UI.t("They are still building their engines: only the archers of both sides shoot."))
	if entry.get("sally", false):
		lines.append(UI.t("The gates opened and our men charged out: the walls play no part any more."))
	if round == 1 and not entry.get("volley", false):
		lines.append(UI.t("It opened with an exchange of arrows at the front line."))
		# An offensive stance charges at once (battle.json stances charge).
		if data.get("battle", {}).get("stances", {}).get(String(battle.get("attackerStance", "")), {}).get("charge", false):
			lines.append(UI.t("They didn't wait for the arrows: they charged at once."))
	lines.append_array(maneuver_lines(battle, entry))
	for army in entry.get("joined", []):
		var how: String = {"harass": UI.t("harried the flank"), "pincer": UI.t("struck from behind"), "support": UI.t("joined the line")}.get(String(army.orders), UI.t("joined the fight"))
		# The hammer to the walls' anvil.
		if army.get("hammer", false):
			how = UI.t("fell on them pinned against the walls (hammer and anvil)")
		lines.append(UI.t("Help from %s %s with %s%s.") % [village_name.call(army.villageId), how, units_text(data, army.units), (UI.t(" (+%d%%)") % roundi(float(army.bonus) * 100.0)) if float(army.bonus) > 0.0 else ""])
	var theirs := BattleText.total(entry.attackerLosses)
	var ours := BattleText.total(entry.defenderLosses)
	lines.append(UI.t("%s fell on their side.") % _sentence(units_text(data, entry.attackerLosses)) if theirs > 0 else UI.t("None of them fell."))
	lines.append(UI.t("We lost %s.") % units_text(data, entry.defenderLosses) if ours > 0 else UI.t("We lost no one."))
	var before := units_at(battle, round - 1)
	var share_theirs := theirs / maxf(1.0, BattleText.total(before.attacker))
	var share_ours := ours / maxf(1.0, BattleText.total(before.defender))
	if entry.has("smashed"):
		lines.append(UI.t("Our ballistae smashed %s.") % units_text(data, entry.smashed))
	lines.append_array(engine_lines(entry))
	for army in entry.get("broke", []):
		lines.append(UI.t("The army from %s broke and fell back home.") % village_name.call(army.villageId))
	if entry.get("homeBroke", false):
		lines.append(UI.t("The Holy City's guard broke and fights no more.") if battle.get("setup", {}).get("holyCity", false) else UI.t("The garrison broke and fights no more."))
	var walls := WallText.round_text(battle, entry)
	if walls != "":
		lines.append(walls)
	# A side that broke in the open was run down as it fled.
	var rout: Variant = entry.get("rout")
	if rout is Dictionary and BattleText.total(rout.get("lost", {})) > 0:
		if String(rout.get("side", "")) == "attacker":
			lines.append(UI.t("They broke and fled, and we cut down %s as they ran.") % units_text(data, rout.lost))
		else:
			lines.append(UI.t("Our line broke, and %s were cut down as we fled.") % units_text(data, rout.lost))
	# A siege run out of rounds: the enemy's walls fall and the fight goes
	# on in the open.
	if entry.get("wallsFell", false):
		lines.append(UI.t("Their stores spent, they threw their gates open to fight or die: the siege is over, the battle goes on in the open."))
	lines.append(_mood(share_theirs, share_ours))
	if round == rounds.size() and battle.get("status", "ongoing") != "ongoing":
		lines.append(ending(battle, ctx))
		if entry.has("healed"):
			lines.append(UI.t("In the hospital, %s got up again.") % units_text(data, entry.healed))
		if ctx.get("leader_after", "") != "":
			lines.append(ctx.leader_after)
	return " ".join(lines)


## The last word: who held the field.
static func ending(battle: Dictionary, ctx: Dictionary) -> String:
	var assault := battle.get("campId") != null or battle.get("siteId") != null
	match String(battle.get("status", "")):
		"defended":
			return UI.t("The enemy broke and fled. The field is ours.") if not assault else UI.t("We fell back; they still hold their ground.")
		"cleared":
			return UI.t("The last of them fell. The camp is ours to burn.")
		"raided":
			if battle.get("villageId") == null and not assault:
				return UI.t("Our line broke and fell back; the horde marched on.")
			var decision: Variant = battle.get("decision")
			if decision is Dictionary and decision.get("choice") == "raze":
				return UI.t("Our line broke. The horde stayed to burn %s.") % ctx.get("place", UI.t("the village"))
			return UI.t("Our line broke. The horde carried off %s.") % BattleText.loot_text(battle.get("loot"))
	return UI.t("The fight goes on.")


static func _mood(theirs: float, ours: float) -> String:
	if theirs <= 0.0 and ours <= 0.0:
		return UI.t("Both lines stood and glared.")
	if theirs > ours * 2.0:
		return UI.t("Their ranks are thinning fast.")
	if ours > theirs * 2.0:
		return UI.t("Our line bends under the weight.")
	return UI.t("Neither side gives ground.")


## "vesna's village" → "Vesna's village": only the first letter.
static func _sentence(text: String) -> String:
	return text.left(1).to_upper() + text.substr(1)


static func _unit_def(data: Dictionary, unit: String) -> Dictionary:
	var ours: Dictionary = data.get("units", {}).get("units", {})
	if ours.has(unit):
		return ours[unit]
	for front in data.get("enemies", {}).get("fronts", {}).values():
		if front.get("units", {}).has(unit):
			return front.units[unit]
	return {}


static func _copy(units: Variant) -> Dictionary:
	var out := {}
	if units is Dictionary:
		for unit in units:
			out[unit] = int(units[unit])
	return out


static func _add(into: Dictionary, units: Dictionary) -> void:
	for unit in units:
		into[unit] = int(into.get(unit, 0)) + int(units[unit])


static func _subtract(from: Dictionary, units: Dictionary) -> void:
	for unit in units:
		from[unit] = maxi(0, int(from.get(unit, 0)) - int(units[unit]))


## Rough siege engines built at the walls, or worked (walls.json
## fieldEngines): neutral, whoever besieged.
static func engine_lines(entry: Dictionary) -> PackedStringArray:
	var lines := PackedStringArray()
	var engines: Variant = entry.get("engines")
	if not (engines is Dictionary):
		return lines
	if int(engines.get("built", 0)) > 0:
		lines.append(UI.t("The besiegers built %d rough siege engines at the walls; %d men put down their weapons to build them.") % [int(engines.built), int(engines.aside)])
	elif int(engines.get("aside", 0)) > 0:
		lines.append(UI.t("%d of the besiegers worked their siege engines instead of fighting.") % int(engines.aside))
	return lines
