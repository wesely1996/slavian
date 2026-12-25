class_name BattleText
extends RefCounted
## Words for battles from the server (see server/src/sim/battle.ts).


## A stat as the range it is rolled in each round of a battle ("10–16" for
## 13: data/battle.json statSpread); a single number where both ends meet.
static func stat_range(data: Dictionary, value: float) -> String:
	var spread := float(data.battle.get("statSpread", 0.0))
	var low := roundi(value * (1.0 - spread))
	var high := roundi(value * (1.0 + spread))
	return str(low) if low == high else "%d–%d" % [low, high]


## When a battle still being fought has its next round (unix seconds): the
## server fights round k at startedAt + k × roundMinutes (server
## scheduler/battles.ts).
static func next_round_at(data: Dictionary, battle: Dictionary) -> float:
	return TimeUtil.parse_iso(String(battle.startedAt)) + float(int(battle.get("round", 0)) + 1) * float(data.battle.roundMinutes) * 60.0


static func total(units: Dictionary) -> int:
	var sum := 0
	for unit in units:
		sum += int(units[unit])
	return sum


## Total losses per side over all rounds so far.
static func losses(battle: Dictionary) -> Dictionary:
	var attacker := 0
	var defender := 0
	for round in battle.rounds:
		attacker += total(round.attackerLosses)
		defender += total(round.defenderLosses)
	return {"attacker": attacker, "defender": defender}


## "Defended Vesna's village: 8 of the horde fell, we lost 3."
static func outcome(battle: Dictionary, village_name: String) -> String:
	var lost := losses(battle)
	var tally := UI.t("%d of the horde fell, we lost %d") % [lost.attacker, lost.defender]
	match battle.status:
		"defended":
			return UI.t("Defended %s: %s.") % [village_name, tally]
		"raided":
			if battle.has("q") and battle.get("villageId") == null:
				return UI.t("Our army fell back from %s: %s. The horde marched on.") % [village_name, tally]
			return UI.t("%s was raided: %s. Taken: %s.") % [village_name, tally, loot_text(battle.loot)]
	return UI.t("Battle at %s, round %d: %s.") % [village_name, battle.round, tally]


## "Ambush, fort" — what the ground gave the holders: a river the horde
## had to cross counts too.
static func setup_text(battle: Dictionary) -> String:
	var setup: Dictionary = battle.get("setup", {}) if battle.get("setup") is Dictionary else {}
	var parts := PackedStringArray()
	for key in ["ambush", "choke", "fort", "river"]:
		if setup.get(key, false):
			parts.append({"ambush": UI.t("ambush"), "choke": UI.t("choke point"), "fort": UI.t("fort"), "river": UI.t("river crossing")}[key])
	# The horde's scouts found the ambush: no surprise.
	if setup.get("ambushFound", false):
		parts.append(UI.t("ambush found by the horde's scouts"))
	# Off a temporary bridge or out of a lake it swam: weaker for an hour.
	var crossing: Variant = setup.get("crossing")
	if crossing is Dictionary and float(crossing.get("weakness", 0)) > 0:
		parts.append(UI.t("horde just across the water (−%d%%)") % roundi(float(crossing.weakness) * 100))
	return ", ".join(parts).capitalize() if not parts.is_empty() else ""


static func loot_text(loot: Variant) -> String:
	if not loot is Dictionary:
		return UI.t("nothing")
	var parts := PackedStringArray()
	for kind in Ledger.KINDS:
		if int(loot.get(kind, 0)) > 0:
			parts.append(UI.t("%s %d") % [UI.resource_name(kind), loot[kind]])
	return ", ".join(parts) if not parts.is_empty() else UI.t("nothing")


## "A horde burned Vesna's village's outpost at (3, -2) to ruins."
static func raid(raid: Dictionary, village_name: String) -> String:
	var after := int(raid.levelAfter)
	var result := UI.t("to ruins") if after <= 0 else UI.t("down to level %d") % after
	return UI.t("A horde burned the outpost of %s at (%d, %d) %s.") % [village_name, int(raid.q), int(raid.r), result]
