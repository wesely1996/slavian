class_name ResearchText
extends RefCounted
## Words and pictures for the tech tree (data/research.json): each tech's
## icon, and what the tree shows of the group's research for this player.

## Each kind of effect's picture, first match wins.
const EFFECT_ART := [
	["production.wood", "resource/wood"], ["production.stone", "resource/stone"], ["production.iron", "resource/iron"],
	["production.grain", "resource/grain"], ["production.all", "icon/coin"], ["outpostYield", "map/outpost"],
	["storage", "building/storehouse_1"], ["buildTime", "icon/build"], ["buildLevelCap", "building/masons_guild_1"],
	["trainTime", "building/barracks_1"], ["unlock", "building/stables_1"], ["upkeep", "resource/grain"],
	["attack.ranged", "unit/archer"], ["attack.cavalry", "unit/horseman"], ["attack", "unit/spearman"],
	["homeDefense", "building/archer_tower_1"], ["defense", "building/wall_stone"], ["lootTaken", "building/storehouse_1"],
	["scout", "unit/scout"], ["caravan", "icon/caravan"], ["heroSpeed", "icon/troops"], ["woundTime", "building/hospital_1"],
]
const BRANCH_ART := {"economy": "resource/grain", "military": "unit/spearman", "fortification": "building/wall_stone",
	"scouting": "unit/scout", "faith": "building/granary_temple_1"}


## The picture for a tech: its first effect's, else its branch's.
static func icon(def: Dictionary, branch: String) -> String:
	for key in def.get("effects", {}):
		for pair in EFFECT_ART:
			if String(key).begins_with(pair[0]) and Art.has(pair[1]):
				return pair[1]
	return String(BRANCH_ART.get(branch, "icon/research"))


## What the tree shows for `me`: what the group knows and is on, my path to
## my goal, the teammates' goals ({tech: [names]}), the Embers given, and
## what can't be begun yet (an Academy too low among the members, a scroll
## not found, bridge stages not standing).
static func tree_state(data: Dictionary, research: Array, goals: Array, me: int, embers: Dictionary, academy: int, scrolls: Dictionary, stages: int) -> Dictionary:
	var group := ResearchRules.group(research)
	var done: Dictionary = group.done
	var mine := ""
	var team := {}
	for goal in goals:
		if int(goal.accountId) == me:
			mine = String(goal.tech)
		else:
			if not team.has(goal.tech):
				team[goal.tech] = []
			team[goal.tech].append(goal.name)
	var locked := {}
	for tech in data.research.techs:
		var def: Dictionary = data.research.techs[tech]
		var scroll: Variant = def.get("requiresScroll")
		if academy < int(def.academyLevel) or (scroll != null and not scrolls.has(scroll)) or (def.get("bridgeStages") != null and stages < int(def.bridgeStages)):
			locked[tech] = true
	return {"done": done, "current": group.current, "path": ResearchRules.path(data, mine, done) if mine != "" else [], "goal": mine,
		"team": team, "embers": embers, "locked": locked}
