class_name OnboardingText
extends RefCounted
## The getting-started chains (data/onboarding.json, server sim/onboarding.ts):
## the first, then the later ones, each open once the one before is over.
## A member's "onboarding" holds the steps done, "onboardingClaimed" the
## rewards claimed (and each chain's finale key once its own reward is in).


## Every chain in order (data/onboarding.json: the first, then `chains`),
## each with its `finaleKey` ("finale" for the first) and `title`.
static func chains(data: Dictionary) -> Array:
	var out: Array = [{"id": "start", "title": "Getting started", "steps": data.onboarding.steps, "finale": data.onboarding.get("finale", {}), "finaleKey": "finale"}]
	for c in data.onboarding.get("chains", []):
		var chain: Dictionary = c.duplicate()
		chain.finaleKey = "finale:%s" % c.id
		out.append(chain)
	return out


## The chain the member is on: the first whose finale they haven't claimed
## ({} when every chain is over).
static func open_chain(data: Dictionary, member: Dictionary) -> Dictionary:
	var claimed: Dictionary = member.get("onboardingClaimed", {})
	for chain in chains(data):
		if not claimed.has(chain.finaleKey):
			return chain
	return {}


## The chain a step belongs to ({} for none).
static func chain_of(data: Dictionary, step_id: String) -> Dictionary:
	for chain in chains(data):
		for step in chain.steps:
			if step.id == step_id:
				return chain
	return {}


## The step the quest card shows, in the open chain: the first done one
## whose reward waits, else the first one not done yet, else {} when every
## chain is over. In a `solo` world, in its solo words (worded).
static func current(data: Dictionary, member: Dictionary, solo := false) -> Dictionary:
	var chain := open_chain(data, member)
	if chain.is_empty():
		return {}
	var done: Dictionary = member.get("onboarding", {})
	var claimed: Dictionary = member.get("onboardingClaimed", {})
	for step in chain.steps:
		if done.has(step.id) and not claimed.has(step.id):
			return worded(step, solo)
	return next_step(data, member, solo)


## The first step of the open chain this member has not done yet, or {}.
static func next_step(data: Dictionary, member: Dictionary, solo := false) -> Dictionary:
	var chain := open_chain(data, member)
	var done: Dictionary = member.get("onboarding", {})
	for step in chain.get("steps", []):
		if not done.has(step.id):
			return worded(step, solo)
	return {}


## The step with its solo words in a solo world, where there are no
## teammates (its `solo` in data/onboarding.json).
static func worded(step: Dictionary, solo: bool) -> Dictionary:
	if not solo or not step.get("solo") is Dictionary:
		return step
	var out := step.duplicate()
	out.merge(step.solo, true)
	return out


## Whether the step is done and its reward waits to be claimed.
static func claimable(member: Dictionary, step: Dictionary) -> bool:
	return not step.is_empty() and member.get("onboarding", {}).has(step.id) and not member.get("onboardingClaimed", {}).has(step.id)


## "Getting started 2 of 6": the open chain's rewards claimed of all.
static func progress(data: Dictionary, member: Dictionary) -> String:
	var chain := open_chain(data, member)
	var claimed := 0
	for step in chain.get("steps", []):
		if member.get("onboardingClaimed", {}).has(step.id):
			claimed += 1
	if chain.get("id", "start") == "start":
		return UI.t("Getting started %d of %d") % [claimed, chain.get("steps", []).size()]
	return UI.t("%s %d of %d") % [UI.t(String(chain.title)), claimed, chain.steps.size()]


## "Reward: Wood 150, Stone 150, …".
static func reward(step: Dictionary) -> String:
	var parts := PackedStringArray()
	for kind in ["wood", "stone", "grain", "iron"]:
		if int(step.reward.get(kind, 0)) > 0:
			parts.append(UI.t("%s %d") % [UI.resource_name(kind), int(step.reward[kind])])
	return UI.t("Reward: ") + ", ".join(parts)


## "1. Tap Village in the top bar." lines.
static func how(step: Dictionary) -> PackedStringArray:
	var out := PackedStringArray()
	var lines: Array = step.get("how", [])
	for i in lines.size():
		out.append("%d. %s" % [i + 1, UI.t(lines[i])])
	return out
