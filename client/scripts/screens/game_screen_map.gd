extends "res://scripts/screens/game_screen_base.gd"
## The in-world screen, the map's part: what a tapped hex shows (terrain,
## outposts, forts, roads and rivers, the Holy City's bridge and vault), and
## what a tap on the map does.

## The sheet while a hex is picked: what to tap, and Cancel.
func _picking_panel() -> void:
	var row := UI.hbox()
	var army := _army_moving != 0 or _army_sending != 0
	var text := UI.label(tr("Tap the hex for the army to march to.") if army else
		tr("Tap the settlement the merchants trade with: another player's village or outpost, or the Holy City.") if _merchant_picking else
		tr("Tap where the caravan goes: a village or outpost, the Holy City, a shipyard, or a fort."), UI.SMALL_SIZE)
	text.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(text)
	var cancel := UI.button(tr("Cancel"), func() -> void:
		var sending := _army_sending
		_army_moving = 0
		_army_sending = 0
		_caravan_picking = 0
		if sending != 0:
			_back_to_send(sending)
		_status.text = ""
		_rebuild_panel())
	cancel.custom_minimum_size.x = 140
	row.add_child(cancel)
	_panel_body.add_child(row)
	# Moving an army onto one of your settlements: does it join the garrison?
	# (On a line of its own, so the prompt keeps its width.)
	if _army_moving != 0:
		_panel_body.add_child(_join_check())


## "You command this for Mila until …" on a village handed to you.
func _handed_line(village: Dictionary) -> void:
	if Game.is_mine(village):
		return
	var d := DelegationText.of_owner(Game.delegations, int(village.ownerAccountId), Game.server_now())
	if d.is_empty():
		return
	_panel_body.add_child(UI.label(tr("You command it for %s for %s more; they see what you do.") % [Game.member_name(int(d.ownerAccountId)), TimeUtil.format_duration(TimeUtil.parse_iso(d.until) - Game.server_now())], UI.SMALL_SIZE, UI.ACCENT))


## The selected hex: a few lines on what it is, then a side tab for each
## thing to do there (or just the one, without tabs).
func _hex_panel() -> void:
	var cell := _selected
	var parts := []
	var here := WaveMath.visible_waves(Game.waves).filter(func(wave: Dictionary) -> bool:
		return WaveMath.current_hex(wave, Game.server_now(), Game.battles) == cell)
	if not here.is_empty():
		parts.append(["horde", "icon/threat", tr("Hordes here"), func() -> void:
			for wave in here:
				_wave_entry(wave)])
	var settlement := Game.settlement_at(cell)
	if not settlement.is_empty():
		parts.append(["enemy", WaveMath.front_icon(String(settlement.front)), tr(String(settlement.name)), _settlement_panel.bind(settlement)])
	var village := Game.village_at(cell)
	if village.is_empty():
		parts.append_array(_terrain_panel())
	else:
		var look := Art.settlement_id(Rules.hall_level(village))
		if Game.commands(village):
			parts.append(["village", look, village.name, _own_village_panel.bind(village)])
		else:
			parts.append(["village", look, village.name, _ally_village_panel.bind(village)])
		# A river may be dug along a village's hex.
		var ground: Variant = Game.terrain.get(cell)
		if ground != null:
			parts.append(["terraform", "icon/terraform", tr("Reshape the land"), _terraform_panel.bind(String(ground))])
	if Game.enemy_band(cell) == 0:
		parts.append(["river", "feature/reeds", tr("Rivers"), _river_section.bind(cell)])
		parts.append(["road", "icon/map", tr("Roads"), _road_section.bind(cell)])
		parts.append(["walls", "icon/defense", tr("Walls"), _wall_section.bind(cell)])
	parts = parts.filter(func(part: Array) -> bool: return _has_content(part[3]))
	if parts.size() == 1:
		parts[0][3].call()
	elif parts.size() > 1:
		_side_tabs("hex", parts, 120.0 if village.is_empty() else 0.0)


## Cultists at their ritual: what scattering them brings, and how long
## until the ritual ends (sooner with every soldier of yours who falls).
func _ritual_lines(camp: Dictionary) -> void:
	var rules: Dictionary = Game.data.events.kinds.ritual
	_panel_body.add_child(UI.with_info(UI.label(tr("Scatter them before the ritual ends"), UI.SMALL_SIZE, UI.GOOD),
		tr("Clearing the camp breaks the ritual, for the event's bounty. Every soldier of yours who falls fighting them brings its end %d game minutes nearer. If it ends, something terrible walks.") % int(rules.minutesPerFallen)))
	if camp.get("endsAt") == null:
		return
	var ends_at := TimeUtil.parse_iso(String(camp.endsAt))
	var line := UI.label("", UI.SMALL_SIZE, UI.ERROR)
	_panel_body.add_child(line)
	_tick(line, func() -> String:
		return tr("The ritual ends in %s") % TimeUtil.format_duration(maxf(0.0, ends_at - Game.server_now())))


## A daily event's lines: what it brings, and how long it waits (it goes
## then, unless an army is already on its way).
func _event_lines(event: Dictionary, brings: String, unless := false) -> void:
	if brings != "":
		_panel_body.add_child(UI.label(brings, UI.SMALL_SIZE, UI.GOOD))
	if event.get("endsAt") == null:
		return
	var ends_at := TimeUtil.parse_iso(String(event.endsAt))
	var line := UI.label("", UI.SMALL_SIZE, UI.MUTED)
	_panel_body.add_child(line)
	_tick(line, func() -> String:
		var left := ends_at - Game.server_now()
		if left <= 0:
			return tr("Going…")
		return (tr("Gone in %s, unless someone sends resources") if unless else tr("Gone in %s, unless an army is on its way")) % TimeUtil.format_duration(left))


## How fast the march goes into the selected hex: its terrain, and the best
## road or boat's river from it.
func _movement_line(id: String) -> void:
	if id == "":
		return
	var roads := RiverText.roads_at(Game.roads, _selected)
	var levels := RiverText.road_levels_at(Game.roads, _selected)
	var standing: Array = []
	var lane := false
	for i in 6:
		var other: Vector2i = _selected + HexMath.DIRECTIONS[i]
		if roads.get(other, "") != "" and roads[other] != "building":
			standing.append(int(levels.get(other, 1)))
		if Game.lanes.has(LandRules.edge_key(_selected, other)):
			lane = true
	var text := RiverText.movement_line(Game.data, id, standing, lane)
	var work: Dictionary = Game.terraforms.get(_selected, {})
	if not work.is_empty() and Game.data.field.terraform.actions.get(work.action, {}).has("fire"):
		text = tr("Movement: blocked by fire")
	var cost: Variant = Game.data.terrain.terrain.get(id, {}).get("moveCost")
	var color := UI.ERROR if cost == null and not lane else (UI.GOOD if cost != null and float(cost) <= 1.0 else UI.MUTED)
	_panel_body.add_child(UI.with_info(UI.label(text, UI.SMALL_SIZE, color),
		tr("Armies, caravans and scouts move at this share of their plains speed when stepping into this hex. Roads and a finished boat's river make it faster; pathfinders in the army take off part of harsh terrain's slowness.")))


## What the selected empty hex is (laid out at the top of its sheet), and
## the parts of its sheet: [[key, art id, name, fill], …] for _hex_panel.
func _terrain_panel() -> Array:
	var id: String = Game.terrain.get(_selected, "")
	_panel_body.add_child(UI.label(tr("%s (%d, %d)") % [Terrain.display_name(id, Game.data), _selected.x, _selected.y], UI.HEADING_SIZE))
	var distance := HexMath.distance(_selected, Vector2i.ZERO)
	if distance > 0:
		_panel_body.add_child(UI.label(tr_n("%d hex from the Holy City.", "%d hexes from the Holy City.", distance) % distance, UI.SMALL_SIZE, UI.MUTED))
	_movement_line(id)
	var camp := Game.camp_at(_selected)
	if not camp.is_empty():
		_quest_place_line(camp.get("quest"))
		_panel_body.add_child(UI.label(HordeText.camp(camp, Game.front_faction(camp.front)), UI.SMALL_SIZE, UI.ERROR))
		if camp.kind == "cultists":
			_ritual_lines(camp)
		else:
			_event_lines(camp, HordeText.captives(Game.data, camp.get("reward"), camp.get("quest")))
	var quest_site := Game.site_at(_selected)
	if not quest_site.is_empty() and quest_site.status == "unexplored":
		_quest_place_line(quest_site.get("quest"))
	if Game.fear.has(_selected):
		_panel_body.add_child(UI.label(tr("Hordes fear this place: they were beaten here (%.0f).") % Game.fear[_selected], UI.SMALL_SIZE, UI.MUTED))
	if id == "holy_city":
		_panel_body.add_child(UI.label(HordeText.sanctity(Game.world, Game.data), UI.SMALL_SIZE, UI.MUTED))
		return [["bridge", "ui/hero", tr("Kalinov Bridge"), _bridge_panel], ["works", "icon/village", tr("The city's works"), _works_panel], ["vault", "icon/coin", tr("Vault"), _vault_panel], ["forge", "resource/iron", tr("God Forge"), _god_forge_section]]
	# The enemy lands beyond the edge: only armies go there.
	var band := Game.enemy_band(_selected)
	if band > 0:
		var bands: Array = Game.data.get("enemyLands", {}).get("bands", [])
		var band_name: String = tr(String(bands[band - 1].name)) if band <= bands.size() else ""
		_panel_body.add_child(UI.with_info(UI.label(tr("Enemy lands: %s (band %d of %d).") % [band_name, band, bands.size()], UI.SMALL_SIZE, UI.ERROR),
			tr("Beyond the edge lie the enemy's own lands, four bands deep. Nothing can be built or settled there; armies may march in. An army that reaches a band sees the next one, which lies in fog until then.")))
		return [["hold", "icon/troops", tr("Send an army"), _hold_panel.bind(id)]]
	var parts := []
	var yard := Game.shipyard_at(_selected)
	if not yard.is_empty():
		if EventText.is_city(yard):
			parts.append(["shipyard", EventText.place_art(yard), EventText.place_name(yard), _shipyard_panel.bind(yard)])
		else:
			parts.append(["shipyard", "icon/coin", tr("Shipyard"), _shipyard_panel.bind(yard)])
	# A mountain city's hex: armies stand there; nothing else is built.
	if EventText.is_city(yard):
		parts.append(["hold", "icon/troops", tr("Send an army"), _hold_panel.bind(id)])
		return parts
	var holder := Game.outpost_owner(_selected)
	var site := Game.site_at(_selected)
	var kind := Rules.outpost_kind(Game.data, id)
	if not holder.is_empty():
		parts.append(["outpost", kind.art, tr(kind.name), _outpost_panel.bind(holder, Rules.outpost_plot(_selected))])
	elif camp.is_empty() and site.is_empty():
		parts.append(["claim", kind.art, tr("Build a %s") % tr(kind.name).to_lower() if kind.art != "map/outpost" else tr("Build an outpost"), _claim_panel.bind(id)])
		parts.append(["found", "unit/settler", tr("Found a village"), _found_panel.bind(id)])
	parts.append(["terraform", "icon/terraform", tr("Reshape the land"), _terraform_panel.bind(id)])
	var hold_art := "icon/troops"
	if not camp.is_empty():
		hold_art = "map/camp_lair"
	elif not site.is_empty() and Art.has("site/%s" % site.kind):
		hold_art = "site/%s" % site.kind
	parts.append(["hold", hold_art, tr("Send an army"), _hold_panel.bind(id)])
	# A bandit camp anyone may buy out as mercenaries.
	if not camp.is_empty() and camp.get("hire") != null:
		parts.append(["hire", "unit/sellsword", tr("Hire them"), _hire_panel.bind(camp)])
	# A fort here (yours, or a teammate's to look inside).
	for fort in Game.forts:
		if Vector2i(int(fort.q), int(fort.r)) == _selected and fort.get("ownerAccountId") != null:
			parts.append(["stronghold", "map/fort", tr(String(FortRules.tier_of(Game.data, fort.get("plots", {})).name)), _stronghold_panel.bind(int(fort.id))])
	if Game.fort_at(_selected).is_empty():
		parts.append(["fort", "map/fort", tr("Build a fort"), _fort_panel.bind(id)])
	return parts


## A shipyard (a daily event): what the boat still needs and who can send
## it; while it is built, when it is done and when raiders come; once done,
## the river it sails.
func _shipyard_panel(yard: Dictionary) -> void:
	var rules := EventText.project_rules(Game.data, yard)
	var city := EventText.is_city(yard)
	if city:
		_panel_body.add_child(UI.with_info(UI.label(EventText.place_name(yard), UI.HEADING_SIZE), EventText.place_about(Game.data, yard)))
		if yard.status == "done":
			_panel_body.add_child(UI.label(EventText.stands_text(Game.data, yard), UI.SMALL_SIZE, UI.GOOD))
			_city_trade(yard)
			return
	else:
		var speed := int(rules.laneSpeed)
		_panel_body.add_child(UI.with_info(UI.label(tr("Shipyard"), UI.HEADING_SIZE),
			tr("A group project: once the boat is built, armies, caravans and scouts move %d× as fast between hexes along this river.") % speed))
		if yard.status == "done":
			_panel_body.add_child(UI.label(tr("The boat sails this river: marches along it go %d× as fast.") % speed, UI.SMALL_SIZE, UI.GOOD))
			return
	var speed_f := float(Game.world.speed)
	if yard.status == "building":
		var done_at := TimeUtil.parse_iso(String(yard.completesAt))
		var line := UI.label("", UI.SMALL_SIZE)
		_panel_body.add_child(line)
		var built := _gauge(UI.ACCENT)
		_panel_body.add_child(built)
		_tick(line, func() -> String:
			var now := Game.server_now()
			if is_instance_valid(built):
				built.value = EventText.build_share(Game.data, yard, now, speed_f)
			return (tr("%d%% built · ready in %s") if city else tr("The boat is %d%% built · ready in %s")) % [roundi(EventText.build_share(Game.data, yard, now, speed_f) * 100.0), TimeUtil.format_duration(done_at - now)])
		if yard.get("nextRaidAt") != null:
			# The raiders coming: drawn in black on the map, closing in on the yard.
			var raid_at := TimeUtil.parse_iso(String(yard.nextRaidAt))
			var raiders := int(yard.raiders)
			var warn := UI.label("", UI.SMALL_SIZE, UI.ERROR)
			_panel_body.add_child(warn)
			var closing := _gauge(Color(0.08, 0.08, 0.08))
			_panel_body.add_child(closing)
			_tick(warn, func() -> String:
				var now := Game.server_now()
				if is_instance_valid(closing):
					closing.value = maxf(0.0, EventText.raid_share(Game.data, yard, now, speed_f))
				return EventText.strike_line(yard, raiders, TimeUtil.format_duration(raid_at - now), true) if city else tr("%d raiders strike here in %s") % [raiders, TimeUtil.format_duration(raid_at - now)])
		if city:
			_panel_body.add_child(UI.with_info(UI.label(tr("They wreck work unless an army stands here"), UI.SMALL_SIZE, UI.MUTED), tr("Armies standing here fight them; if none drives them off, %d hours of work are lost, and struck down %d times it is lost.") % [int(rules.setbackHours), int(rules.maxBurns)]))
		else:
			_panel_body.add_child(UI.with_info(UI.label(tr("Raiders burn work unless an army stands here"), UI.SMALL_SIZE, UI.MUTED), tr("Armies standing here fight the raiders; if none drives them off, %d hours of work are lost.") % int(rules.setbackHours)))
		return
	var parts := PackedStringArray()
	var any_paid := false
	for kind in ["wood", "stone", "grain", "iron"]:
		if int(yard.cost[kind]) > 0:
			parts.append(tr("%s %d/%d") % [UI.resource_name(kind), int(yard.paid[kind]), int(yard.cost[kind])])
		any_paid = any_paid or int(yard.paid[kind]) > 0
	_panel_body.add_child(UI.label(tr("Paid: %s") % " · ".join(parts), UI.SMALL_SIZE))
	var paid_bar := _gauge(UI.GOOD)
	paid_bar.value = EventText.paid_share(yard)
	_panel_body.add_child(paid_bar)
	if city:
		_panel_body.add_child(UI.with_info(UI.label(tr("Build time and raids"), UI.SMALL_SIZE, UI.MUTED), EventText.build_time_text(yard, rules)))
	else:
		_panel_body.add_child(UI.with_info(UI.label(tr("Build time and raids"), UI.SMALL_SIZE, UI.MUTED), tr("When it is paid for, the boat takes %d hours to build, and raiders come every %d hours.") % [int(rules.buildHours), int(rules.raidEveryHours)]))
	if not any_paid:
		_event_lines(yard, "", true)
	# A caravan from any village with a Caravan Yard; a village close by can
	# also send what it needs at once.
	var cell := Vector2i(int(yard.q), int(yard.r))
	var yard_id := int(yard.id)
	_donors_section(yard.get("donors", {}), func(c: Dictionary) -> bool:
		return c.get("destinationShipyardId") != null and int(c.destinationShipyardId) == yard_id)
	var any := false
	for village in Game.my_villages():
		if village.get("ruin") != null:
			continue
		var village_id := int(village.id)
		if int(village.get("levels", {}).get("caravan_yard", 0)) >= 1:
			_panel_body.add_child(UI.button(tr("Send a caravan from %s") % village.name, func() -> void: _open_caravans({"kind": "shipyard", "id": yard_id}, village_id), "icon/caravan"))
			any = true
		if HexMath.distance(Vector2i(int(village.q), int(village.r)), cell) <= int(rules.range):
			_panel_body.add_child(UI.button(tr("Send what it needs from %s at once") % village.name, func() -> void: _pay_shipyard(village_id, yard_id)))
			any = true
	if not any:
		_panel_body.add_child(UI.with_info(UI.label(tr("Needs a Caravan Yard"), UI.SMALL_SIZE, UI.MUTED), tr("Build a Caravan Yard to send it resources by caravan (villages within %d hexes can send at once).") % int(rules.range)))


## A built trading place: its trade (its goods for grain, by caravan).
func _city_trade(yard: Dictionary) -> void:
	_panel_body.add_child(UI.with_info(UI.label(tr("Trade"), UI.HEADING_SIZE), EventText.trade_text(Game.data, yard)))
	var any := false
	for village in Game.my_villages():
		if village.get("ruin") != null or int(village.get("levels", {}).get("caravan_yard", 0)) < 1:
			continue
		var village_id := int(village.id)
		var yard_id := int(yard.id)
		_panel_body.add_child(UI.button(EventText.trade_button(Game.data, yard, village.name), func() -> void: _open_caravans({"kind": "shipyard", "id": yard_id}, village_id), "icon/caravan"))
		any = true
	if not any:
		_panel_body.add_child(UI.label(tr("Needs a Caravan Yard"), UI.SMALL_SIZE, UI.MUTED))


func _pay_shipyard(village_id: int, yard_id: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/shipyards/%d" % [village_id, yard_id], {})
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)


## An outpost on the selected hex: what it gathers; yours can be upgraded,
## rebuilt from ruins or abandoned.
func _outpost_panel(holder: Dictionary, plot: String) -> void:
	var holds: Dictionary = holder.plots[plot]
	var level := int(holds.level)
	var mine := Game.commands(holder)
	var who := tr("Yours") if Game.is_mine(holder) else Game.member_name(int(holder.ownerAccountId))
	var planned := Rules.planned_plot(holder, plot)
	var state := tr("Lv %d") % level
	if level == 0:
		state = tr("being built") if int(planned.level) > 0 else tr("in ruins")
	_panel_body.add_child(UI.with_card(UI.label(tr("%s  %s") % [tr(Rules.outpost_kind(Game.data, String(holds.get("terrain", ""))).name), state], UI.HEADING_SIZE), _building_card(holder, Rules.OUTPOST, level)))
	_panel_body.add_child(UI.label(tr("%s · supplies %s") % [who, holder.name], UI.SMALL_SIZE, UI.MUTED))
	var speed := float(Game.world.speed)
	var terrain: String = holds.get("terrain", "")
	var gathering := _yield_text(Rules.outpost_yield(Game.data, terrain, level, speed))
	_panel_body.add_child(UI.label(tr(Rules.outpost_kind(Game.data, terrain).description), UI.SMALL_SIZE, UI.MUTED))
	var line := tr("Gathers %s") % gathering if level > 0 else tr("Gathers nothing until built")
	if holder.get("besieged", false) and level > 0:
		line += tr(" (not while %s is under siege)") % holder.name
	_panel_body.add_child(UI.label(line, UI.SMALL_SIZE, UI.MUTED))
	# A road link to the village: more gathered (data/field.json road levels).
	var road := float(holds.get("road", 0.0))
	if road > 0.0:
		_panel_body.add_child(UI.label(tr("Joined to %s by road: +%d%% gathered") % [holder.name, roundi(road * 100.0)], UI.SMALL_SIZE, UI.MUTED))
	elif mine:
		var best := float(Game.data.field.road.levels[-1].outpostBonus)
		# Reached through a mountain pass, the road counts twice.
		var land: Dictionary = Game.data.terrain.terrain.get(terrain, {})
		if land.get("moveCost") == null and land.get("roadMoveCost") != null:
			best *= float(Game.data.field.road.passOutpostFactor)
		_panel_body.add_child(UI.with_info(UI.label(tr("A road to its village raises the yield"), UI.SMALL_SIZE, UI.MUTED), tr("Join it to %s by road to gather up to +%d%%: the better the roads, the more.") % [holder.name, roundi(best * 100.0)]))
	if not mine:
		return
	var def := _building_def(Rules.OUTPOST)
	var target := int(planned.level) + 1
	if target <= int(def.maxLevel):
		_panel_body.add_child(UI.label(tr("At level %d: %s") % [target, _yield_text(Rules.outpost_yield(Game.data, terrain, target, speed))], UI.SMALL_SIZE, UI.MUTED))
		_build_row(holder, plot, Rules.OUTPOST, target, tr("Rebuild") if level == 0 and int(planned.level) == 0 else tr("Upgrade"))
	else:
		_panel_body.add_child(UI.label(tr("Max level"), UI.SMALL_SIZE, UI.MUTED))
	if int(planned.level) == level:
		var cell := _selected
		var village_id := int(holder.id)
		_panel_body.add_child(UI.button(tr("Abandon outpost"), func() -> void: _abandon_outpost(village_id, cell)))


## The Kalinov Bridge: the stage being built, its story, what it still
## needs and its quests; donations come from the vault.
func _bridge_panel() -> void:
	var bridge := Game.bridge
	if bridge.is_empty():
		return
	_panel_body.add_child(UI.with_info(UI.label(tr("Kalinov Bridge"), UI.HEADING_SIZE), tr(Game.data.bridge.story)))
	var stage := BridgeText.stage_def(Game.data, bridge)
	if stage.is_empty():
		_panel_body.add_child(UI.label(BridgeText.title(Game.data, bridge)))
		return
	_panel_body.add_child(UI.with_info(UI.label(BridgeText.title(Game.data, bridge)), tr(stage.story)))
	_panel_body.add_child(UI.label(BridgeText.progress(Game.data, bridge), UI.SMALL_SIZE))
	# What raising it brings: building early pays.
	var prize := BridgeText.reward(stage)
	if prize != "":
		var prize_label := UI.label(prize, UI.SMALL_SIZE, UI.GOOD)
		prize_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		_panel_body.add_child(prize_label)
	for quest in BridgeText.quests(Game.data, bridge):
		_panel_body.add_child(UI.with_info(UI.label(("✓ " if quest[0] else "○ ") + String(quest[1]), UI.SMALL_SIZE, UI.MUTED if quest[0] else UI.ACCENT), quest[2]))
	if bridge.status == "raising":
		var line := UI.label("", UI.SMALL_SIZE)
		_panel_body.add_child(line)
		var done_at := TimeUtil.parse_iso(bridge.raisedAt)
		_tick(line, func() -> String: return tr("Being raised · stands in %s") % TimeUtil.format_duration(done_at - Game.server_now()))
		return
	var row := UI.hbox(8)
	var give := UI.button(tr("Give from the vault"), func() -> void: _donate_bridge(Game.vault.get("amounts", {}), 0))
	give.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(give)
	if BridgeText.embers_missing(Game.data, bridge) > 0 and Game.my_embers() > 0:
		var ember := UI.button(tr("Give an Ember"), func() -> void: _donate_bridge({}, 1))
		ember.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(ember)
	var ritual_open := false
	for quest in stage.quests:
		ritual_open = ritual_open or (quest.kind == "ritual" and not bridge.quests.has("ritual"))
	if ritual_open:
		var forge := UI.button(tr("Forge the torc"), func() -> void: _forge_torc())
		forge.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		forge.disabled = Game.my_embers() < int(Game.data.bridge.ritualEmbers)
		row.add_child(forge)
	_panel_body.add_child(row)


func _donate_bridge(amounts: Dictionary, embers: int) -> void:
	_status.text = ""
	var resources := {}
	for kind in BridgeText.KINDS:
		resources[kind] = int(amounts.get(kind, 0))
	var response := await Api.post_json("/v1/worlds/%d/bridge/donate" % Game.world_id(), {"resources": resources, "embers": embers})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("coins")
	Game.set_world(response.data)


func _forge_torc() -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/worlds/%d/bridge/ritual" % Game.world_id(), {})
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)


## The Holy City's works (data/horde.json holyCity.works): each one's
## level, what its next costs from the vault, and raising it.
func _works_panel() -> void:
	var rules: Dictionary = Game.data.horde.holyCity.works
	var slots := int(rules.get("queueSlots", 1))
	_panel_body.add_child(UI.with_info(UI.label(tr("The city's works"), UI.HEADING_SIZE), tr("Paid from the vault once the bridge's first stage stands, up to %d queued: each is paid when queued and starts when the one before it is done. They fight for the Holy City on Ritual Night and every night before it.") % slots))
	var works: Dictionary = Game.world.get("cityWorks", {})
	var queue: Array = WorksText.queue(works)
	var open := WorksText.open(Game.data, Game.bridge)
	if not open:
		_panel_body.add_child(UI.label(tr("They begin once the bridge's first stage stands."), UI.SMALL_SIZE, UI.MUTED))
	for i in queue.size():
		var building: Dictionary = queue[i]
		var line := UI.label("", UI.SMALL_SIZE, UI.ACCENT if i == 0 else UI.MUTED)
		_panel_body.add_child(line)
		var done_at := TimeUtil.parse_iso(building.until)
		var name := tr(rules[building.work].name)
		var level := int(building.level)
		_tick(line, func() -> String: return tr("%s level %d · done in %s") % [name, level, TimeUtil.format_duration(done_at - Game.server_now())])
	for work in WorksText.WORKS:
		var def: Dictionary = rules[work]
		var level := WorksText.planned_level(works, work)
		var head := UI.label(tr("%s  Lv %d/%d") % [tr(def.name), WorksText.level(works, work), int(def.maxLevel)])
		_panel_body.add_child(UI.with_info(head, tr(def.description)))
		if level >= int(def.maxLevel):
			continue
		var next := WorksText.cost(Game.data, work, level + 1, float(Game.world.get("speed", 1.0)))
		var row := UI.hbox(8)
		var cost_label := UI.label(tr("%s · %s") % [WorksText.cost_line(next.cost), TimeUtil.format_duration(next.seconds)], UI.SMALL_SIZE, UI.MUTED)
		cost_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		cost_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		row.add_child(cost_label)
		var raise := UI.button(tr("Build") if level == 0 else tr("Upgrade"), func() -> void: _build_work(work))
		raise.disabled = not open or queue.size() >= slots or not WorksText.affordable(Game.vault.get("amounts", {}), next.cost)
		row.add_child(raise)
		_panel_body.add_child(row)


func _build_work(work: String) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/worlds/%d/holy-city/works" % Game.world_id(), {"work": work})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("coins")
	Game.set_world(response.data)
	_rebuild_panel()


## The group's vault in the Holy City: what it holds, and enlarging it.
func _vault_panel() -> void:
	if Game.vault.is_empty():
		return
	var vault := Game.vault
	var level := int(vault.level)
	var capacity := roundi(float(vault.capacity))
	_panel_body.add_child(UI.with_info(UI.label(tr("Vault  Lv %d") % level, UI.HEADING_SIZE), tr("Shared by the group. Caravans bring resources in and out.")))
	var parts := PackedStringArray()
	for kind in Ledger.KINDS:
		parts.append(tr("%s %d") % [UI.resource_name(kind), int(vault.amounts[kind])])
	_panel_body.add_child(UI.label("  ".join(parts) + tr("   (of %d each)") % capacity, UI.SMALL_SIZE))
	# Brought in by each player, and on its way here.
	_donors_section(vault.get("donors", {}), func(c: Dictionary) -> bool:
		return c.kind == "deliver" and c.get("destinationVillageId") == null and c.get("destinationFortId") == null and c.get("destinationShipyardId") == null)
	_panel_body.add_child(UI.label(tr("Your Svarog's Embers: %d · the group's: %d") % [Game.my_embers(), int(Game.world.get("embers", 0))], UI.SMALL_SIZE, UI.MUTED))
	# The armory: hero gear sent here, for any player to fetch by caravan.
	var armory: Array = vault.get("armory", [])
	_panel_body.add_child(UI.with_info(UI.label(tr("Armory: %s") % (_gear_names(armory) if not armory.is_empty() else tr("empty")), UI.SMALL_SIZE),
		tr("Hero gear players sent here by caravan. Any player can fetch it for their hero by caravan.")))
	if vault.upgradingTo != null:
		var done_at := TimeUtil.parse_iso(vault.upgradeCompletesAt)
		var line := UI.label("", UI.SMALL_SIZE, UI.MUTED)
		_panel_body.add_child(line)
		_tick(line, func() -> String:
			return tr("Growing to level %d · %s") % [int(vault.upgradingTo), TimeUtil.format_duration(done_at - Game.server_now())])
	elif level < int(Game.data.logistics.vault.maxLevel):
		var cost := CaravanMath.vault_upgrade_cost(Game.data, level + 1)
		var row := UI.hbox()
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		info.add_child(UI.label(tr("Vault → Lv %d (paid from the vault)") % (level + 1)))
		var seconds := CaravanMath.vault_upgrade_seconds(Game.data, level + 1, float(Game.world.speed))
		info.add_child(UI.rich(tr("%s · %s") % [UI.costs(cost, 30, vault.amounts), TimeUtil.format_duration(seconds)]))
		row.add_child(info)
		var button := UI.button(tr("Enlarge"), _upgrade_vault)
		button.custom_minimum_size.x = 160
		button.disabled = not Ledger.can_afford(vault.amounts, cost)
		row.add_child(button)
		_panel_body.add_child(row)
	if not _my_village().is_empty():
		_panel_body.add_child(UI.button(tr("Send or fetch by caravan"), func() -> void: _open_caravans({"kind": "vault"})))


func _upgrade_vault() -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/worlds/%d/vault/upgrade" % Game.world_id(), {})
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	_sync_after_command()


## Holding the selected hex: what the ground gives, armies already there,
## sending one (your hero may lead it) and building a fort.
func _hold_panel(terrain_id: String) -> void:
	var home := _my_village()
	if home.is_empty() or terrain_id == "holy_city" or not FieldRules.passable(Game.data, Game.terrain, _selected):
		return
	var cell := _selected
	var fort := Game.fort_at(cell)
	var camp := Game.camp_at(cell)
	var site := Game.site_at(cell)
	var exploring: bool = not site.is_empty() and site.status == "unexplored"
	var orders := "explore" if exploring else ("hold" if camp.is_empty() else "clear")
	if not site.is_empty():
		var kind: Dictionary = Game.data.sites.kinds.get(site.kind, {})
		_panel_body.add_child(UI.with_info(UI.label(tr(kind.get("name", tr("Ancient site"))), UI.HEADING_SIZE), tr(kind.get("description", ""))))
		var explorer := Game.member_name(int(site.exploredBy)) if site.get("exploredBy") != null else "?"
		_panel_body.add_child(UI.label(SiteText.status(Game.data, site, explorer), UI.SMALL_SIZE, UI.ACCENT))
		if site.status == "unexplored":
			_event_lines(site, "")
	var title := tr("Explore it") if exploring else (tr("Hold this hex") if camp.is_empty() else tr("Clear this camp"))
	_panel_body.add_child(UI.with_info(UI.label(title, UI.HEADING_SIZE), ArmyText.order_text(orders)))
	for line in FieldRules.ground(Game.data, Game.terrain, cell, fort, float(Game.world.speed)) if camp.is_empty() and not exploring else PackedStringArray():
		_panel_body.add_child(UI.label(line, UI.SMALL_SIZE, UI.MUTED))
	var defs: Dictionary = Game.data.units.units
	var held := Game.armies.filter(func(army: Dictionary) -> bool: return ArmyText.held_hex(army) == cell and army.status != "done")
	_paged("held " + str(cell), held, 4 if _roomy() else 2, func(army: Dictionary) -> void:
		var row := UI.hbox()
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var owner_name := Game.member_name(int(army.ownerAccountId)) if army.ownerAccountId != null else "?"
		info.add_child(UI.label(tr("%s: %s") % [owner_name, ArmyText.units_text(army.units, defs)], UI.SMALL_SIZE))
		var line := UI.label("", UI.SMALL_SIZE, UI.MUTED)
		info.add_child(line)
		var where := ArmyText.target_name(army, Game.village_name)
		_tick(line, func() -> String: return ArmyText.status(army, where, Game.server_now(), _search_ends(army)))
		row.add_child(info)
		var view_id := int(army.id)
		row.add_child(UI.button(tr("View"), func() -> void: _open_army(view_id)))
		if Game.commands_owner(army.ownerAccountId) and army.status in ["stationed", "marching"]:
			var army_id := int(army.id)
			# Standing on a site nobody has searched: search it now.
			if exploring and army.status == "stationed" and army.orders != "explore":
				var search := UI.button(tr("Explore"), func() -> void: _army_command(army_id, "move", _with_ice(army_id, {"target": {"q": cell.x, "r": cell.y}})))
				search.custom_minimum_size.x = 150
				row.add_child(search)
			var recall := UI.button(tr("Call home"), func() -> void: _recall_army(army_id))
			recall.custom_minimum_size.x = 150
			row.add_child(recall)
		_panel_body.add_child(row)
		_store_row(army))

	var village_id := int(home.id)
	_panel_body.add_child(UI.label(tr("Send from %s") % home.name, UI.SMALL_SIZE, UI.MUTED))
	var at_home := Rules.garrison_at(home, Game.server_now())
	_unit_pickers(at_home, true)
	var hero := Game.my_hero()
	var hero_ready: bool = not hero.is_empty() and hero.status == "home" and hero.villageId != null and int(hero.villageId) == village_id
	if hero_ready:
		var lead := UI.button(tr("%s leads it: %s") % [hero.name, tr("yes") if _army_hero else tr("no")], func() -> void:
			_army_hero = not _army_hero
			_rebuild_panel())
		_panel_body.add_child(lead)
	_general_picker(village_id)
	_army_stance_picker(home)
	_danger_line(cell, func() -> Dictionary: return _picked_units(at_home), home, func() -> String: return _army_stance if _army_stance != "" else String(home.get("stance", "balanced")))
	_grain_row(func() -> Dictionary: return _picked_units(at_home), home)
	_panel_body.add_child(_return_check(_army_return, ArmyText.return_text(orders, Game.shipyard_at(cell)), func(on: bool) -> void: _army_return = on))
	_panel_body.add_child(_ice_check(_army_ice, func(on: bool) -> void: _army_ice = on))
	_panel_body.add_child(_later_row())
	var go := UI.button({"explore": tr("Explore"), "hold": tr("Hold this hex"), "clear": tr("Storm it")}[orders], func() -> void:
		var order := {"target": {"q": cell.x, "r": cell.y}, "units": _picked_units(at_home), "orders": orders, "withHero": _army_hero and hero_ready, "stance": _army_stance, "returnHome": _army_return,
			"crossIce": _army_ice, "grain": _grain_to_take(_picked_units(at_home), home)}
		if _ready_general(village_id) > 0:
			order.generalId = _ready_general(village_id)
		_send_army(village_id, order))
	_panel_body.add_child(go)
	_picked_hint(go, at_home)
	_move_here_rows(cell)


## A fort on the selected open hex, built from your village: it starts as
## a Camp.
func _fort_panel(terrain_id: String) -> void:
	var home := _my_village()
	var cell := _selected
	if home.is_empty() or terrain_id == "holy_city" or not FieldRules.passable(Game.data, Game.terrain, cell):
		return
	if not Game.fort_at(cell).is_empty() or not Game.camp_at(cell).is_empty() or not Game.site_at(cell).is_empty():
		return
	var village_id := int(home.id)
	_panel_body.add_child(UI.label(tr("Build a fort"), UI.HEADING_SIZE))
	# A fort and an outpost may share a hex.
	var taken := not Game.village_at(cell).is_empty()
	var problem := FieldRules.fort_problem(Game.data, home, cell, terrain_id, taken)
	if problem != "":
		_panel_body.add_child(UI.label(problem, UI.SMALL_SIZE, UI.MUTED))
		return
	var rules: Dictionary = Game.data.field.fort
	var cost: Dictionary = FieldRules.fort_cost(Game.data, home.get("bonuses", {}))
	var seconds := float(rules.buildSeconds) / float(Game.world.speed)
	var row := UI.hbox()
	var info := UI.vbox(2)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	info.add_child(UI.with_info(UI.label(tr("Build a fort (+%d%% defense here)") % roundi(float(Game.data.field.fort.defenseBonus) * 100.0)),
		tr("A fort starts as a Camp, with its Keep and Granary at level 1: no walls yet, but room for its Militia Garrison, Shooting Range, Blacksmith and Caravan Yard. Raising the Keep makes it a Fort, a Fortress and a Castle, each with one more wall ring and higher buildings. Armies standing here fill up from its grain, and a supply route keeps it stocked. It eats grain; with no grain and no army holding it for %d hours, bandits take it.") % int(Game.data.forts.takeoverHours)))
	var cost_line := UI.rich()
	info.add_child(cost_line)
	row.add_child(info)
	var button := UI.button(tr("Build fort"), func() -> void: _build_fort(village_id, cell))
	button.custom_minimum_size.x = 160
	row.add_child(button)
	_panel_body.add_child(row)
	_tick(cost_line, func() -> String:
		var current: Dictionary = Game.villages.get(village_id, home)
		var have := Ledger.amounts_at(current.resources, Game.server_now())
		button.disabled = not Ledger.can_afford(have, cost)
		return tr("%s · %s") % [UI.costs(cost, 30, have), TimeUtil.format_duration(seconds)])


## A tear-down asked for once: the next tap does it.
var _tearing := 0


## Whether you command a fort (yours, or a teammate's handed to you).
func _fort_mine(fort: Dictionary) -> bool:
	return Game.commands_owner(fort.get("ownerAccountId"))


## "Fort at (3, -2)" for yours, "Ola's Fort" for a teammate's.
func _fort_title(fort: Dictionary) -> String:
	var tier := tr(String(FortRules.tier_of(Game.data, fort.get("plots", {})).name))
	if _fort_mine(fort) or fort.get("ownerAccountId") == null:
		return tr("%s at (%d, %d)") % [tier, int(fort.q), int(fort.r)]
	return tr("%s's %s") % [Game.member_name(int(fort.ownerAccountId)), tier]


## A fort on the picked hex, in the hex sheet: a few words and the way in
## (yours to build in, a teammate's to look at).
func _stronghold_panel(fort_id: int) -> void:
	var fort := Game.fort_at_id(fort_id)
	if fort.is_empty():
		return
	_panel_body.add_child(UI.label(_fort_title(fort), UI.HEADING_SIZE))
	if fort.status != "standing":
		var built := UI.label("", UI.SMALL_SIZE, UI.MUTED)
		_panel_body.add_child(built)
		var done_at := TimeUtil.parse_iso(String(fort.completesAt))
		_tick(built, func() -> String: return tr("Being built: ready in %s") % TimeUtil.format_duration(maxf(0.0, done_at - Game.server_now())))
	else:
		var queue: Array = fort.get("queue", []) if fort.get("queue") is Array else []
		_panel_body.add_child(UI.label(tr("Grain: %d of %d · %d defenders · %d of %d levels queued") % [floori(float(fort.get("grain", 0))), int(FortRules.grain_capacity(Game.data, fort)),
			_count(fort.get("defenders", {})), queue.size(), int(Game.data.forts.queueSlots)], UI.SMALL_SIZE, UI.MUTED))
	_panel_body.add_child(UI.wide_button(tr("Enter the fort") if _fort_mine(fort) else tr("Look inside"), func() -> void: _enter_fort(fort_id), "map/fort"))


func _count(units: Dictionary) -> int:
	var n := 0
	for unit in units:
		n += int(units[unit])
	return n


## Opens a fort full screen, its Keep picked.
func _enter_fort(fort_id: int) -> void:
	_fort_id = fort_id
	_fort_plot = "keep"
	_tearing = 0
	_set_view("fort")


## A fort full screen (its picture above, data/forts.json): the picked
## building, what it does and raising it, and what is queued; or the fort's
## grain, defenders, zone, rally point and tearing it down. A teammate's is
## only looked at.
func _fort_screen_panel() -> void:
	var fort := Game.fort_at_id(_fort_id)
	var top := UI.hbox(8)
	var back := UI.button(tr("Map"), func() -> void: _set_view("map"), "icon/map")
	top.add_child(back)
	var title := UI.label(_fort_title(fort) if not fort.is_empty() else tr("The fort"), UI.HEADING_SIZE)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	top.add_child(title)
	_panel_body.add_child(top)
	if fort.is_empty():
		_panel_body.add_child(UI.label(tr("This fort is gone."), UI.SMALL_SIZE, UI.MUTED))
		return
	_fort_view.selected = _fort_plot
	_fort_view.show_fort(Game.data, fort)
	if fort.status != "standing":
		var built := UI.label("", UI.SMALL_SIZE, UI.MUTED)
		_panel_body.add_child(built)
		var done_at := TimeUtil.parse_iso(String(fort.completesAt))
		_tick(built, func() -> String: return tr("Being built: ready in %s") % TimeUtil.format_duration(maxf(0.0, done_at - Game.server_now())))
		return
	var mine := _fort_mine(fort)
	if not mine and fort.get("ownerAccountId") != null:
		_panel_body.add_child(UI.label(tr("Looking around: only %s builds here.") % Game.member_name(int(fort.ownerAccountId)), UI.SMALL_SIZE, UI.MUTED))
	_panel_body.add_child(UI.tabs([["plot", tr("Buildings")], ["fort", tr("The fort")]], _fort_tab, func(key: String) -> void:
		_fort_tab = key
		_scroll.scroll_vertical = 0
		_rebuild_panel()))
	if _fort_tab == "fort":
		_fort_state(fort, mine)
	else:
		_fort_plot_section(fort, mine)


## The fort's grain and what it eats, its defenders, its zone; yours, its
## rally point and tearing it down.
func _fort_state(fort: Dictionary, mine: bool) -> void:
	var speed := float(Game.world.speed)
	var fort_id := int(fort.id)
	var grain := floori(float(fort.get("grain", 0)))
	var line := tr("Grain: %d of %d") % [grain, int(FortRules.grain_capacity(Game.data, fort))]
	var eats := FortRules.upkeep(Game.data, fort.get("plots", {}), fort.get("defenders", {}))
	_panel_body.add_child(UI.with_info(UI.label(tr("%s · eats %s a game hour") % [line, String.num(eats, 1)], UI.SMALL_SIZE),
		tr("A fort eats grain every hour, more at each tier and for each defender. Armies and caravans fill its Granary. With no grain and no army holding it for %d game hours, bandits take it.") % int(Game.data.forts.takeoverHours)))
	var held := Game.armies.any(func(a: Dictionary) -> bool: return ArmyText.held_hex(a) == Vector2i(int(fort.q), int(fort.r)) and a.status in ["stationed", "engaged"])
	if grain <= 0 and not held and fort.get("mannedAt") != null:
		var falls := TimeUtil.parse_iso(String(fort.mannedAt)) + float(Game.data.forts.takeoverHours) * 3600.0 / speed
		var warn := UI.label("", UI.SMALL_SIZE, UI.ERROR)
		_panel_body.add_child(warn)
		_tick(warn, func() -> String: return tr("No grain and nobody holds it: bandits take it in %s") % TimeUtil.format_duration(maxf(0.0, falls - Game.server_now())))
	var wanted := FortRules.defenders_wanted(Game.data, fort.get("plots", {}))
	if not wanted.is_empty():
		var have: Dictionary = fort.get("defenders", {})
		var parts := PackedStringArray()
		for unit in wanted:
			parts.append("%s %d/%d" % [tr(String(Game.data.units.units.get(unit, {}).get("name", unit))), int(have.get(unit, 0)), int(wanted[unit])])
		_panel_body.add_child(UI.with_info(UI.label(tr("Defenders: %s") % " · ".join(parts), UI.SMALL_SIZE),
			tr("The Militia Garrison's own defenders never leave the fort and fight in its battles, even with no army there. While the fort has grain, one fallen defender comes back every %s game hours; with no grain they desert.") % String.num(float(Game.data.forts.garrison.musterHours), 1)))
	var zone := FortRules.zone_radius(Game.data, fort.get("plots", {}))
	_panel_body.add_child(UI.with_info(UI.label(tr("Zone of influence: %d hexes") % zone, UI.SMALL_SIZE, UI.MUTED),
		tr("Its village can reshape the land and build roads anywhere within this many hexes of the fort, as near its own walls. Each tier widens it.")))
	# Merged with a gatehouse on its hex's edge: the outermost ring.
	var gate := EdgeWallText.fort_gatehouse(Game.walls, fort)
	if not gate.is_empty():
		var level := EdgeWallRules.gate_ring_level(Game.data, int(gate.tier))
		_panel_body.add_child(UI.with_info(UI.label(tr("Gatehouse: the outermost ring, a level %d wall (%s)") % [level, EdgeWallText.tier_name(Game.data, int(gate.tier)).to_lower()], UI.SMALL_SIZE, UI.GOOD),
			tr("A horde attacking the fort batters the gatehouse first, as a wall of level %d, %d to batter down. Battered down, it loses a tier, and the last tier is gone. Raise it at the edge's Walls tab.") % [level, WallText.integrity(Game.data, level)]))
	if not mine:
		return
	var rallied := Game.rally_fort() == fort_id
	var row := UI.hbox(8)
	var label := UI.label(tr("Rally point: troops trained in your settlements march here to hold it once done.") if rallied else tr("Not your rally point"), UI.SMALL_SIZE, UI.ACCENT if rallied else UI.MUTED)
	label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	row.add_child(label)
	row.add_child(UI.button(tr("Stop rallying") if rallied else tr("Rally here"), func() -> void: _rally_fort(0 if rallied else fort_id)))
	_panel_body.add_child(row)
	var tear := UI.button(tr("Tap again to tear it down: its grain is lost") if _tearing == fort_id else tr("Tear down the fort"), func() -> void:
		if _tearing != fort_id:
			_tearing = fort_id
			_rebuild_panel()
			return
		_tearing = 0
		_tear_down(fort_id))
	_panel_body.add_child(tear)


## The picked plot: what stands there, what it does and what its next level
## adds; yours, what raising it costs (or, on an empty tower slot, each
## tower). Then what is queued.
func _fort_plot_section(fort: Dictionary, mine: bool) -> void:
	var fort_id := int(fort.id)
	var standing: Dictionary = fort.get("plots", {})
	var queue: Array = fort.get("queue", []) if fort.get("queue") is Array else []
	# The levels as they will stand once the queue is done.
	var plots := FortRules.planned_plots(standing, queue)
	var plot := _fort_plot
	var ring := FortRules.ring_of(plot)
	var kinds: Array = []
	if plot == "keep" or plot in FortRules.INNER:
		kinds = [plot]
	elif plot.begins_with("w"):
		kinds = ["wall"]
	elif plots.has(plot):
		kinds = [plots[plot].kind]
	else:
		kinds = Game.data.walls.towers.keys()
	if ring >= 0:
		_panel_body.add_child(UI.label(tr(String(Game.data.forts.rings[ring].name)), UI.SMALL_SIZE, UI.MUTED))
	var village: Dictionary = Game.villages.get(int(fort.villageId), {}) if fort.get("villageId") != null else {}
	for kind in kinds:
		var def := FortRules.building_def(Game.data, plot, kind)
		if def.is_empty():
			continue
		var now := FortRules.level_of(standing, plot)
		var level := FortRules.level_of(plots, plot)
		var title := tr(String(def.name)) if now == 0 else tr("%s, level %d") % [tr(String(def.name)), now]
		if level > now:
			title += " " + tr("(level %d queued)") % level
		var about: String = Game.data.forts.buildings[kind].description if Game.data.forts.buildings.has(kind) else String(Game.data.buildings.buildings.get(kind, {}).get("description", ""))
		_panel_body.add_child(UI.with_info(UI.label(title), tr(about)))
		var effect := FortText.effect(Game.data, plot, kind, now, float(Game.world.speed))
		if effect != "":
			var effect_label := UI.label(effect, UI.SMALL_SIZE, UI.MUTED)
			effect_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
			_panel_body.add_child(effect_label)
		if not mine:
			continue
		var problem := FortRules.build_problem(Game.data, standing, queue, plot, kind)
		if problem != "":
			_panel_body.add_child(UI.label(tr(problem), UI.SMALL_SIZE, UI.MUTED))
			continue
		var row := UI.hbox()
		var cost := FortRules.level_cost(def, level + 1)
		var cost_line := UI.rich()
		cost_line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(cost_line)
		var picked: String = kind
		var button := UI.button(tr("Build") if level == 0 else tr("Raise to %d") % (level + 1), func() -> void: _build_in_fort(fort_id, plot, picked))
		button.custom_minimum_size.x = 140
		row.add_child(button)
		_panel_body.add_child(row)
		var seconds := float(FortRules.build_ms(def, level + 1, float(Game.world.speed))) / 1000.0
		_tick(cost_line, func() -> String:
			var have: Dictionary = Ledger.amounts_at(Game.villages.get(int(village.get("id", 0)), village).get("resources", {}), Game.server_now()) if not village.is_empty() else {}
			button.disabled = village.is_empty() or not Ledger.can_afford(have, cost)
			return tr("%s · %s") % [UI.costs(cost, 30, have), TimeUtil.format_duration(seconds)])
	# What is queued, the first rising: each done when the one before is.
	_panel_body.add_child(UI.with_info(UI.label(tr("Builders: %d of %d queued") % [queue.size(), int(Game.data.forts.queueSlots)], UI.SMALL_SIZE, UI.MUTED),
		tr("Up to %d levels can be queued in a fort, each paid when you queue it and started when the one before it is done.") % int(Game.data.forts.queueSlots)))
	for i in queue.size():
		var work: Dictionary = queue[i]
		var rising := UI.label("", UI.SMALL_SIZE, UI.ACCENT if i == 0 else UI.MUTED)
		_panel_body.add_child(rising)
		var work_def := FortRules.building_def(Game.data, String(work.plot), String(work.kind))
		var done_at := TimeUtil.parse_iso(String(work.completesAt))
		var first := i == 0
		_tick(rising, func() -> String:
			var left := TimeUtil.format_duration(maxf(0.0, done_at - Game.server_now()))
			return (tr("Rising: %s %d, done in %s") if first else tr("Queued: %s %d, done in %s")) % [tr(String(work_def.get("name", work.kind))), int(work.level), left])


func _build_in_fort(fort_id: int, plot: String, kind: String) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/forts/%d/build" % fort_id, {"plot": plot, "kind": kind})
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	_sync_after_command()


func _tear_down(fort_id: int) -> void:
	_status.text = ""
	var response := await Api.request(HTTPClient.METHOD_DELETE, "/v1/forts/%d" % fort_id)
	if not response.ok:
		_status.text = response.error
		return
	_sync_after_command()


func _rally_fort(fort_id: int) -> void:
	_status.text = ""
	var response := await Api.request(HTTPClient.METHOD_PUT, "/v1/worlds/%d/rally" % Game.world_id(), {"villageId": null, "fortId": fort_id if fort_id != 0 else null})
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)
	_rebuild_panel()


func _build_fort(village_id: int, cell: Vector2i) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/forts" % village_id, {"q": cell.x, "r": cell.y})
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	_sync_after_command()


## Rivers along the selected hex: where bridges stand, and building more.
func _river_section(cell: Vector2i) -> void:
	var edges := RiverText.edges_at(Game.rivers, cell)
	if edges.is_empty():
		return
	_panel_body.add_child(UI.label(tr("Rivers"), UI.HEADING_SIZE))
	var home := _my_village()
	for e in edges:
		var other: Vector2i = e.other
		var text := tr("Towards (%d, %d): ") % [other.x, other.y]
		match String(e.crossing):
			"standing":
				_panel_body.add_child(UI.label(text + tr("a bridge crosses here."), UI.SMALL_SIZE, UI.MUTED))
				continue
			"building":
				_panel_body.add_child(UI.label(text + tr("a bridge is being built."), UI.SMALL_SIZE, UI.MUTED))
				continue
		_panel_body.add_child(UI.label(text + tr("no way across. Hordes can't cross either."), UI.SMALL_SIZE, UI.MUTED))
		if home.is_empty():
			continue
		var problem := RiverText.bridge_problem(Game.data, Vector2i(int(home.q), int(home.r)), cell, other, Game.terrain)
		if problem != "":
			_panel_body.add_child(UI.label(problem, UI.SMALL_SIZE, UI.MUTED))
			continue
		var cost: Dictionary = Game.data.field.bridge.cost
		var row := UI.hbox()
		var info := UI.rich("", UI.SMALL_SIZE, UiTheme.TEXT)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(info)
		var village_id := int(home.id)
		var target := other
		var button := UI.button(tr("Build bridge"), func() -> void: _build_crossing(village_id, cell, target))
		button.custom_minimum_size.x = 160
		row.add_child(button)
		_panel_body.add_child(row)
		var bridge_time := TimeUtil.format_duration(float(Game.data.field.bridge.buildSeconds) / float(Game.world.speed))
		_tick(info, func() -> String:
			var current: Dictionary = Game.villages.get(village_id, home)
			var have := Ledger.amounts_at(current.resources, Game.server_now())
			button.disabled = not Ledger.can_afford(have, cost)
			return tr("Build a bridge: %s · %s") % [UI.costs(cost, 30, have), bridge_time])


## Roads from the selected hex: where they run, and building more.
func _road_section(cell: Vector2i) -> void:
	if not Game.terrain.has(cell):
		return
	var home := _my_village()
	var roads := RiverText.roads_at(Game.roads, cell)
	var levels := RiverText.road_levels_at(Game.roads, cell)
	var damaged := RiverText.damaged_roads_at(Game.roads, cell)
	var road_levels: Array = Game.data.field.road.levels
	var names := ["E", "NE", "NW", "W", "SW", "SE"]  # tr
	var open: Array[int] = []
	# Standing roads from here your village may improve.
	var better: Array[int] = []
	var built := PackedStringArray()
	for i in 6:
		var other: Vector2i = cell + HexMath.DIRECTIONS[i]
		var buildable: bool = not home.is_empty() and RiverText.road_problem(Game.data, Game.terrain, Game.rivers, Vector2i(int(home.q), int(home.r)), cell, other,
			FortRules.in_zone(Game.data, Game.forts, int(home.id), cell) or FortRules.in_zone(Game.data, Game.forts, int(home.id), other)) == ""
		if roads.has(other):
			var state: String = {"building": tr(" (being built)"), "upgrading": tr(" (being improved)"), "repairing": tr(" (being repaired)")}.get(roads[other], "")
			if damaged.has(other) and roads[other] != "repairing":
				state += tr(" (damaged)")
			built.append("%s%s%s" % [tr(names[i]), " (%s)" % RiverText.road_tier_name(int(levels[other])) if roads[other] != "building" else "", state])
			if buildable and roads[other] == "standing" and (damaged.has(other) or int(levels[other]) < road_levels.size()):
				better.append(i)
		elif buildable:
			open.append(i)
	if built.is_empty() and open.is_empty():
		return
	_panel_body.add_child(UI.with_info(UI.label(tr("Roads"), UI.HEADING_SIZE),
		tr("Roads speed the march for everyone on them, the human hordes too, but the beasts of the North keep off them. A dirt track, a stone road and a paved road are each faster; the march takes %s of the time.") % RiverText.road_speeds(Game.data)))
	if not built.is_empty():
		_panel_body.add_child(UI.label(tr("Roads run %s.") % ", ".join(built), UI.SMALL_SIZE))
	if not damaged.is_empty():
		_panel_body.add_child(UI.with_info(UI.label(tr("Fire damaged a road here"), UI.SMALL_SIZE, UI.MUTED),
			tr("A damaged road saves only %d%% of the time it would, and adds only %d%% of its bonus to outposts, until it is repaired. Repairing costs %d%% of its level's price and time; it can't be improved before.") % [
				roundi(float(Game.data.field.road.damage.effect) * 100.0), roundi(float(Game.data.field.road.damage.effect) * 100.0), roundi(float(Game.data.field.road.damage.repairShare) * 100.0)]))
	var village_id := int(home.id) if not home.is_empty() else 0
	for i in better:
		var other: Vector2i = cell + HexMath.DIRECTIONS[i]
		var next := int(levels[other]) + 1
		var repair: bool = damaged.has(other)
		var mountain_pass := RiverText.is_pass(Game.data, Game.terrain, cell, other)
		var step := LandRules.road_repair_cost(Game.data, int(levels[other]), mountain_pass) if repair else LandRules.road_level_cost(Game.data, next, mountain_pass)
		var row := UI.hbox()
		var line := UI.rich("", UI.SMALL_SIZE, UiTheme.TEXT)
		line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(line)
		var improve := UI.button(tr("Repair") if repair else tr("Improve"), func() -> void: _build_road(village_id, cell, other))
		improve.custom_minimum_size.x = 130
		row.add_child(improve)
		_panel_body.add_child(row)
		var direction := tr(names[i])
		var tier := RiverText.road_tier_name(int(levels[other]) if repair else next).to_lower()
		var step_time := TimeUtil.format_duration(float(step.buildSeconds) / float(Game.world.speed))
		_tick(line, func() -> String:
			var current: Dictionary = Game.villages.get(village_id, home)
			var have := Ledger.amounts_at(current.resources, Game.server_now())
			improve.disabled = not Ledger.can_afford(have, step.cost)
			if repair:
				return tr("Repair the %s %s: %s · %s") % [tier, direction, UI.costs(step.cost, 30, have), step_time]
			return tr("%s to a %s: %s · %s") % [direction, tier, UI.costs(step.cost, 30, have), step_time])
	if open.is_empty():
		return
	# One button; then the hex the road goes to is tapped on the map.
	var targets: Array = open.map(func(i: int) -> Vector2i: return cell + HexMath.DIRECTIONS[i])
	var plain := targets.filter(func(t: Vector2i) -> bool: return not RiverText.is_pass(Game.data, Game.terrain, cell, t))
	var first := LandRules.road_level_cost(Game.data, 1, plain.is_empty())
	var cost: Dictionary = first.cost
	var info := UI.rich("", UI.SMALL_SIZE, UiTheme.TEXT)
	_panel_body.add_child(info)
	if plain.size() < targets.size():
		var pass_cost := LandRules.road_level_cost(Game.data, 1, true)
		# (Rich text: the costs are icons.)
		var pass_line := UI.rich(tr("A mountain pass: %s · %s") % [UI.costs(pass_cost.cost, 30, Ledger.amounts_at(home.resources, Game.server_now())), TimeUtil.format_duration(float(pass_cost.buildSeconds) / float(Game.world.speed))], UI.SMALL_SIZE, UI.MUTED)
		_panel_body.add_child(UI.with_info(pass_line,
			tr("A road into the mountains costs and takes %d times as much. Armies, caravans and scouts then cross the mountain along it, slowly; none can stop there, and the hordes keep off the passes.") % int(Game.data.field.road.mountainFactor)))
	var build := UI.button(tr("Build a road"), func() -> void:
		_road_from = cell
		_road_village = village_id
		hex_map.show_road_targets(targets)
		_status.text = tr("Tap the hex next to this one to build the road to."), "icon/map")
	_panel_body.add_child(build)
	var road_time := TimeUtil.format_duration(float(first.buildSeconds) / float(Game.world.speed))
	_tick(info, func() -> String:
		var current: Dictionary = Game.villages.get(village_id, home)
		var have := Ledger.amounts_at(current.resources, Game.server_now())
		build.disabled = not Ledger.can_afford(have, cost)
		return tr("A road: %s · %s") % [UI.costs(cost, 30, have), road_time])


## An enemy settlement: what it is, how grown, and what it builds.
func _settlement_panel(s: Dictionary) -> void:
	var rules: Dictionary = Game.data.enemyLands.settlements
	var level := int(s.get("level", 1))
	var band: Dictionary = Game.data.enemyLands.bands[clampi(int(s.band) - 1, 0, Game.data.enemyLands.bands.size() - 1)]
	_panel_body.add_child(UI.label(tr("%s, level %d") % [tr(String(s.name)), level], UI.HEADING_SIZE))
	_panel_body.add_child(UI.label(tr("In %s, band %d of the enemy lands.") % [tr(String(band.name)), int(s.band)], UI.SMALL_SIZE, UI.MUTED))
	var kind: Dictionary = rules.kinds.get(String(s.kind), {})
	if not kind.get("builds", false):
		_panel_body.add_child(UI.label(tr("Monsters build nothing: the lair only grows."), UI.SMALL_SIZE))
	else:
		var cap := SettlementRules.wall_tier_cap(Game.data, String(s.kind), level)
		_panel_body.add_child(UI.label(tr("It walls its hex, runs a road to the nearest older settlement of its front, bridging rivers on the way%s, and raises its walls to a %s (a %s at most).") % [
			tr(", and digs a moat round it") if kind.get("moat", false) else "", EdgeWallText.tier_name(Game.data, cap).to_lower(), EdgeWallText.tier_name(Game.data, int(kind.wallTier)).to_lower()], UI.SMALL_SIZE))
	if level < int(rules.maxLevel):
		_panel_body.add_child(UI.label(tr("It grows a level every %s (up to level %d).") % [TimeUtil.format_duration(float(rules.growHours) * 3600.0 / float(Game.world.speed)), int(rules.maxLevel)], UI.SMALL_SIZE, UI.MUTED))
	# Who is stationed there, and a raid's sack.
	var champion: Variant = s.get("champion")
	if champion is Dictionary:
		var hero: bool = champion.kind == "hero"
		var info: Dictionary = Game.data.enemyLands.champions[champion.kind]
		_panel_body.add_child(UI.with_info(UI.label((tr("Hero %s is stationed here") if hero else tr("%s commands here")) % String(champion.name), UI.SMALL_SIZE, UI.ERROR),
			tr("Behind its walls the garrison fights %d%% harder with them. Beaten in a siege, they fall for good%s.") % [roundi(float(info.attack) * 100.0), tr(", and a hero may leave a Svarog's Ember") if hero else ""]))
		_blessed_line(champion)
	if s.get("sackedUntil") != null:
		_panel_body.add_child(UI.label(tr("Sacked by a raid: no garrison for %s.") % TimeUtil.format_duration(TimeUtil.parse_iso(s.sackedUntil) - Game.server_now()), UI.SMALL_SIZE, UI.GOOD))


## Walls along the selected hex's edges (field.json edgeWalls): those
## standing, raising one a tier, tearing one down, and building more.
func _wall_section(cell: Vector2i) -> void:
	if not Game.terrain.has(cell):
		return
	var home := _my_village()
	var walls := EdgeWallText.walls_at(Game.walls, cell)
	var rules: Dictionary = Game.data.field.edgeWalls
	var names := ["E", "NE", "NW", "W", "SW", "SE"]  # tr
	var open: Array = []
	# [direction, the wall] of yours on these edges.
	var mine: Array = []
	var built := PackedStringArray()
	for i in 6:
		var other: Vector2i = cell + HexMath.DIRECTIONS[i]
		var buildable: bool = not home.is_empty() and EdgeWallText.problem(Game.data, Game.terrain, Game.rivers, Vector2i(int(home.q), int(home.r)), cell, other,
			FortRules.in_zone(Game.data, Game.forts, int(home.id), cell) or FortRules.in_zone(Game.data, Game.forts, int(home.id), other)) == ""
		var river := EdgeWallText.river_edge(Game.rivers, cell, other)
		var here: Array = walls.get(other, [])
		for w in here:
			var state: String = {"building": tr(" (being built)"), "upgrading": tr(" (being raised)")}.get(w.status, "")
			var bank := ""
			if w.bank != null:
				bank = tr(" on this bank") if w.bank == cell else tr(" on the far bank")
			built.append("%s: %s%s%s" % [tr(names[i]), EdgeWallText.kind_name(Game.data, w.kind, int(w.tier)) if w.status != "building" else (tr("Gatehouse") if w.kind == "gate" else tr("Wall")), bank, state])
			if w.ownerAccountId == Game.my_account_id():
				mine.append([i, w])
		# A dry edge holds one wall; a river edge one on each bank (here: this one).
		var taken: bool = here.any(func(w: Dictionary) -> bool: return not river or w.bank == cell)
		if buildable and not taken:
			open.append(other)
	if built.is_empty() and open.is_empty():
		return
	var hours: Array = rules.tiers.map(func(t: Dictionary) -> String: return "%s h" % str(t.breakHours))
	_panel_body.add_child(UI.with_info(UI.label(tr("Walls"), UI.HEADING_SIZE),
		tr("A wall along an edge stops every army, caravan and scout. A gatehouse lets the players' own through. A horde tears a wall down if going round would take longer: %s for a palisade, timber-and-stone or stone wall, %d%% longer for a gatehouse. A gatehouse on the edge of your fort's hex becomes the fort's outermost wall ring.") % [
			", ".join(hours), roundi((float(rules.gatehouse.breakFactor) - 1.0) * 100.0)]
		+ " " + tr("Along a river, a wall stands on one bank: each bank can have its own, built from its side.")))
	if not built.is_empty():
		_panel_body.add_child(UI.label(tr("Walls stand %s.") % "; ".join(built), UI.SMALL_SIZE))
	var village_id := int(home.id) if not home.is_empty() else 0
	for pair in mine:
		var other: Vector2i = cell + HexMath.DIRECTIONS[int(pair[0])]
		var w: Dictionary = pair[1]
		var bank: Variant = w.bank
		var row := UI.hbox()
		var line := UI.rich("", UI.SMALL_SIZE, UiTheme.TEXT)
		line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(line)
		var direction := tr(names[int(pair[0])])
		if bank != null:
			direction += tr(" on this bank") if bank == cell else tr(" on the far bank")
		if w.status == "standing" and int(w.tier) < rules.tiers.size() and village_id != 0:
			var step := EdgeWallText.tier_cost(Game.data, w.kind, int(w.tier) + 1)
			var raise := UI.button(tr("Raise"), func() -> void: _build_wall(village_id, cell, other, String(w.kind), bank))
			raise.custom_minimum_size.x = 110
			row.add_child(raise)
			var next := EdgeWallText.tier_name(Game.data, int(w.tier) + 1).to_lower()
			var step_time := TimeUtil.format_duration(float(step.seconds) / float(Game.world.speed))
			_tick(line, func() -> String:
				var current: Dictionary = Game.villages.get(village_id, home)
				var have := Ledger.amounts_at(current.resources, Game.server_now())
				raise.disabled = not Ledger.can_afford(have, step.cost)
				return tr("%s to a %s: %s · %s") % [direction, next, UI.costs(step.cost, 30, have), step_time])
		else:
			line.text = direction
		var tear := UI.button(tr("Tear down"), func() -> void: _tear_wall(village_id, cell, other, bank))
		tear.custom_minimum_size.x = 110
		tear.disabled = village_id == 0
		row.add_child(tear)
		_panel_body.add_child(row)
		# A wall may be made a gatehouse, at its tier, so your own walls never
		# shut you in.
		if w.kind == "wall" and w.status == "standing" and village_id != 0:
			var change := EdgeWallRules.gate_conversion(Game.data, int(w.tier))
			var gate_row := UI.hbox()
			var gate_line := UI.rich("", UI.SMALL_SIZE, UiTheme.TEXT)
			gate_line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			gate_row.add_child(gate_line)
			var make := UI.button(tr("Make a gatehouse"), func() -> void: _build_wall(village_id, cell, other, "gate", bank))
			make.custom_minimum_size.x = 160
			gate_row.add_child(make)
			_panel_body.add_child(gate_row)
			var gate_time := TimeUtil.format_duration(float(change.seconds) / float(Game.world.speed))
			var where := direction
			_tick(gate_line, func() -> String:
				var current: Dictionary = Game.villages.get(village_id, home)
				var have := Ledger.amounts_at(current.resources, Game.server_now())
				make.disabled = not Ledger.can_afford(have, change.cost)
				return tr("%s to a gatehouse: %s · %s") % [where, UI.costs(change.cost, 30, have), gate_time])
	if open.is_empty() or village_id == 0:
		return
	# One button for each kind; then the hex across the edge is tapped on the map.
	for kind: String in ["wall", "gate"]:
		var first := EdgeWallText.tier_cost(Game.data, kind, 1)
		var info := UI.rich("", UI.SMALL_SIZE, UiTheme.TEXT)
		_panel_body.add_child(info)
		var what: String = kind
		var build := UI.button(tr("Build a wall") if kind == "wall" else tr("Build a gatehouse"), func() -> void:
			_road_from = cell
			_road_village = village_id
			_wall_kind = what
			hex_map.show_road_targets(open)
			_status.text = tr("Tap the hex across the edge the wall goes along."), "icon/defense")
		_panel_body.add_child(build)
		var time := TimeUtil.format_duration(float(first.seconds) / float(Game.world.speed))
		var label := tr("A palisade") if kind == "wall" else tr("A gatehouse")
		_tick(info, func() -> String:
			var current: Dictionary = Game.villages.get(village_id, home)
			var have := Ledger.amounts_at(current.resources, Game.server_now())
			build.disabled = not Ledger.can_afford(have, first.cost)
			return tr("%s: %s · %s") % [label, UI.costs(first.cost, 30, have), time])


## `bank`: along a river, the hex whose bank it stands on (null: a's).
func _build_wall(village_id: int, a: Vector2i, b: Vector2i, kind: String, bank: Variant = null) -> void:
	_status.text = ""
	var body := {"a": {"q": a.x, "r": a.y}, "b": {"q": b.x, "r": b.y}, "kind": kind}
	if bank is Vector2i:
		body.bank = {"q": bank.x, "r": bank.y}
	var response := await Api.post_json("/v1/villages/%d/walls" % village_id, body)
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)


func _tear_wall(village_id: int, a: Vector2i, b: Vector2i, bank: Variant = null) -> void:
	_status.text = ""
	var body := {"a": {"q": a.x, "r": a.y}, "b": {"q": b.x, "r": b.y}}
	if bank is Vector2i:
		body.bank = {"q": bank.x, "r": bank.y}
	var response := await Api.post_json("/v1/villages/%d/walls/tear" % village_id, body)
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)


func _build_road(village_id: int, a: Vector2i, b: Vector2i) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/roads" % village_id, {"a": {"q": a.x, "r": a.y}, "b": {"q": b.x, "r": b.y}})
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)


func _build_crossing(village_id: int, a: Vector2i, b: Vector2i) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/crossings" % village_id, {"a": {"q": a.x, "r": a.y}, "b": {"q": b.x, "r": b.y}})
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)


## The most grain the troops `units` can take from `village` now: what they
## carry, as far as the granary holds it; with `keep_floor`, never below
## the village's floor for armies (its own, or quarters.settlementFloor of
## its grain storage), as the server takes it when no amount is given.
func _grain_most(units: Dictionary, village: Dictionary, keep_floor := true) -> int:
	var home: Dictionary = Game.villages.get(int(village.id), village)
	var held := floori(float(Ledger.amounts_at(home.resources, Game.server_now()).get("grain", 0.0)))
	if keep_floor:
		var set_floor: Variant = home.get("armyFloor")
		held -= int(set_floor) if set_floor != null else floori(float(home.resources.get("capacity", {}).get("grain", 0.0)) * float(Game.data.armies.quarters.settlementFloor))
	return maxi(0, mini(floori(SupplyRules.full_supply(Game.data, units)), held))


## The grain an army of `units` leaving `village` takes: the amount typed,
## as far as the granary holds it; while none was typed, all it can carry
## down to the village's floor for armies.
func _grain_to_take(units: Dictionary, village: Dictionary) -> int:
	if _army_grain < 0:
		return _grain_most(units, village)
	return mini(_army_grain, _grain_most(units, village, false))


## How much grain the army takes along: typed in, with how long it lasts
## and the most the troops picked can carry.
func _grain_row(units_now: Callable, village: Dictionary) -> void:
	var row := UI.hbox(8)
	if Art.has("resource/grain"):
		row.add_child(UI.icon("resource/grain", 40))
	var start: int = _grain_to_take(units_now.call(), village)
	var stepper := _number_field("army grain", start, 0, 999999, func(n: int) -> void: _army_grain = n)
	row.add_child(stepper)
	var fields := stepper.find_children("*", "LineEdit", true, false)
	var field: LineEdit = fields[0] if not fields.is_empty() else null
	var all := UI.button(tr("Max"), func() -> void:
		_army_grain = -1
		_drafts.erase("army grain")
		_rebuild_panel())
	all.custom_minimum_size.x = 100
	row.add_child(all)
	_panel_body.add_child(row)
	var line := UI.label("", UI.SMALL_SIZE, UI.MUTED)
	_panel_body.add_child(UI.with_info(line,
		tr("Grain the army takes from the granary to eat on the way. When it runs out the army goes hungry: it marches slower and then loses soldiers. It can fill up again in your villages and forts.")))
	_tick(line, func() -> String:
		var units: Dictionary = units_now.call()
		var most := _grain_most(units, village)
		var taken := _grain_to_take(units, village)
		# Until an amount is typed the field follows the troops picked.
		if field != null and _army_grain < 0 and not field.has_focus() and not _drafts.has("army grain"):
			field.text = str(most)
		var eats := SupplyRules.army_upkeep(Game.data, units, float(Game.world.speed))
		if units.is_empty() or eats <= 0.0:
			return tr("Grain for the march: pick the troops first.")
		return tr("Takes %d grain · lasts %s · they can carry %d") % [taken, TimeUtil.format_duration(float(taken) / eats * 3600.0), most])


## What is known of who an army sent to `cell` would fight: {size, front,
## wave} for a camp or a site whose guardians were seen; {size: -1} for a
## site nobody has looked at; {} where there is no fight.
func _foe_at(cell: Vector2i) -> Dictionary:
	var camp := Game.camp_at(cell)
	if not camp.is_empty():
		# Made up as its front's hordes are by now.
		var wave := 0
		for w in Game.waves:
			if String(w.get("front", "")) == String(camp.front) and w.get("status") != "scheduled":
				wave = maxi(wave, int(w.get("index", 0)))
		return {"size": int(camp.size), "front": String(camp.front), "wave": wave}
	var site := Game.site_at(cell)
	if site.is_empty() or site.status != "unexplored":
		return {}
	if site.get("guardians") == null:
		return {"size": -1}
	return {"size": int(site.guardians), "front": "north", "wave": int(Game.data.sites.guardians.waveIndex)}


## How a fight at `cell` would likely go for the troops `units_now` gives
## (asked again as they are picked), from `village`'s bonuses, in `stance`:
## a line in the verdict's colour, or nothing where there is no fight.
func _danger_line(cell: Vector2i, units_now: Callable, village: Dictionary, stance_now: Callable) -> void:
	var foe := _foe_at(cell)
	if foe.is_empty():
		return
	if int(foe.size) == 0:
		_panel_body.add_child(UI.label(tr("Nothing guards it: no fight."), UI.SMALL_SIZE, UI.GOOD))
		return
	if int(foe.size) < 0:
		_panel_body.add_child(UI.with_info(UI.label(tr("Danger unknown: nobody has seen what guards it."), UI.SMALL_SIZE, UI.MUTED),
			tr("Scouts sent alone count the guardians and turn back; then the odds show here.")))
		return
	var line := UI.label("", UI.SMALL_SIZE)
	_panel_body.add_child(UI.with_info(line,
		tr("A guess from %d fights played out with what you know: the enemy's numbers (who exactly is among them is guessed from their front), your troops, their stance and your bonuses. Heroes and generals are not counted.") % Danger.TRIALS))
	_tick(line, func() -> String:
		var units: Dictionary = units_now.call()
		if BattleRules.total(ScoutingRules.combatants(Game.data, units)) == 0:
			line.add_theme_color_override("font_color", UI.MUTED)
			return tr("%d enemies there.") % int(foe.size)
		var guess := Danger.estimate(Game.data, units, village.get("bonuses", {}), String(stance_now.call()), int(foe.size), String(foe.front), int(foe.wave))
		line.add_theme_color_override("font_color", Danger.verdict(guess)[1])
		return Danger.line(guess))


## Your armies standing elsewhere, each with a button to march here and
## hold this hex.
func _move_here_rows(cell: Vector2i) -> void:
	var standing := Game.armies.filter(func(a: Dictionary) -> bool:
		return a.status == "stationed" and a.get("supply") != null and Game.commands_owner(a.ownerAccountId) and ArmyText.held_hex(a) != cell)
	if standing.is_empty():
		return
	_panel_body.add_child(UI.label(tr("Your armies standing elsewhere"), UI.SMALL_SIZE, UI.MUTED))
	var defs: Dictionary = Game.data.units.units
	for army in standing:
		var army_id := int(army.id)
		var row := UI.hbox()
		var text := UI.label(tr("%s · %s") % [ArmyText.units_text(army.units, defs), ArmyText.target_name(army, Game.village_name)], UI.SMALL_SIZE)
		text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(text)
		var go := UI.button(tr("Move here"), func() -> void: _army_command(army_id, "move", _with_ice(army_id, {"target": {"q": cell.x, "r": cell.y}})))
		go.custom_minimum_size.x = 150
		row.add_child(go)
		_panel_body.add_child(row)
		# What it would meet here.
		var units: Dictionary = army.units
		var stance := String(army.get("stance", "balanced"))
		_danger_line(cell, func() -> Dictionary: return units, Game.villages.get(int(army.homeVillageId), {}), func() -> String: return stance)


## The name of an ancient site by its id ("" if unknown).
func _site_name(site_id: Variant) -> String:
	if site_id == null:
		return ""
	for site in Game.sites:
		if int(site.id) == int(site_id):
			return tr(Game.data.get("sites", {}).get("kinds", {}).get(String(site.kind), {}).get("name", ""))
	return ""


## Settlers from `village_id` on the road, and how recent ones ended.
func _expeditions_list(village_id: int) -> void:
	var mine := Game.expeditions.filter(func(e: Dictionary) -> bool: return int(e.villageId) == village_id)
	for expedition in mine:
		var line := UI.label("", UI.SMALL_SIZE)
		_panel_body.add_child(line)
		_tick(line, func() -> String:
			var now := Game.server_now()
			match expedition.status:
				"outbound":
					return tr("Settlers on their way to found %s · %s") % [expedition.name, TimeUtil.format_duration(TimeUtil.parse_iso(expedition.arrivesAt) - now)]
				"returning":
					return tr("Settlers coming home (%s) · %s") % [String(expedition.failure).trim_suffix("."), TimeUtil.format_duration(TimeUtil.parse_iso(expedition.returnsAt) - now)]
				"founded":
					return tr("Founded %s") % expedition.name
			return tr("Settlers came home from (%d, %d)") % [int(expedition.q), int(expedition.r)])


## Reshaping the selected hex (field.json terraform): the work under way,
## or what one of your villages near it could do there.
func _terraform_panel(terrain: String) -> void:
	var rules: Dictionary = Game.data.field.get("terraform", {})
	if rules.is_empty():
		return
	var cell := _selected
	var work: Dictionary = Game.terraforms.get(cell, {})
	if not work.is_empty():
		var def: Dictionary = rules.actions.get(work.action, {})
		var ends := TimeUtil.parse_iso(work.completesAt)
		_panel_body.add_child(UI.with_info(UI.label(tr(def.get("name", work.action)), UI.HEADING_SIZE), tr(def.get("description", ""))))
		var line := UI.label("", UI.SMALL_SIZE, UI.ERROR if def.has("fire") else UI.MUTED)
		_panel_body.add_child(line)
		_tick(line, func() -> String:
			var left := ends - Game.server_now()
			if def.has("fire"):
				return tr("On fire: nothing gets through · out in %s") % TimeUtil.format_duration(maxf(0.0, left))
			return tr("Under way · done in %s") % TimeUtil.format_duration(maxf(0.0, left)))
		return
	var options: Array = rules.actions.keys().filter(func(a: String) -> bool: return rules.actions[a].from.has(terrain) or terrain in rules.actions[a].get("alongside", []))
	# On a village's hex, only a river along its edge.
	if not Game.village_at(cell).is_empty():
		options = options.filter(func(a: String) -> bool: return rules.actions[a].get("river", false))
	if options.is_empty():
		return
	# The nearest of your villages within reach does the work.
	var home := {}
	for v in Game.my_villages():
		var d := HexMath.distance(cell, Vector2i(int(v.q), int(v.r)))
		if d <= int(rules.range) and (home.is_empty() or d < HexMath.distance(cell, Vector2i(int(home.q), int(home.r)))):
			home = v
	# Or a village whose fort's zone of influence reaches here.
	if home.is_empty():
		for v in Game.my_villages():
			if FortRules.in_zone(Game.data, Game.forts, int(v.id), cell):
				home = v
				break
	_panel_body.add_child(UI.with_info(UI.label(tr("Reshape the land"), UI.HEADING_SIZE),
		tr("A village reshapes the land within %d hexes of it, or in the zone of influence of a fort it built, where nothing stands: paid at once, mostly in grain to feed the workers, and done after a while.") % int(rules.range)))
	if home.is_empty():
		_panel_body.add_child(UI.label(tr("None of your villages is within %d hexes, nor any of your forts' zones.") % int(rules.range), UI.SMALL_SIZE, UI.MUTED))
		return
	var camp := Game.camp_at(cell)
	var taken := not Game.village_at(cell).is_empty() or not Game.outpost_owner(cell).is_empty() or not camp.is_empty() \
		or not Game.site_at(cell).is_empty() or Game.forts.any(func(f: Dictionary) -> bool: return int(f.q) == cell.x and int(f.r) == cell.y)
	# A fire may be set on a bandit camp or a lair, to burn it out.
	var burnable_camp: bool = not camp.is_empty() and String(camp.get("kind", "")) in ["bandit", "lair"]
	# An army standing there: no fire can be set on it.
	var held := Game.armies.any(func(a: Dictionary) -> bool: return a.status in ["stationed", "engaged"] and ArmyText.held_hex(a) == cell)
	var village_id := int(home.id)
	var speed := float(Game.world.speed)
	for action in options:
		var def: Dictionary = rules.actions[action]
		var burns_camp: bool = def.has("fire") and burnable_camp
		var problem := TerraformRules.problem(Game.data, action, terrain, HexMath.distance(cell, Vector2i(int(home.q), int(home.r))), taken and not burns_camp, false, held,
			FortRules.in_zone(Game.data, Game.forts, village_id, cell), TerraformRules.lake_fits(Game.rivers, Game.terrain, cell))
		var into := Terrain.display_name(String(def.from.get(terrain, terrain)), Game.data)
		var row := UI.hbox()
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		info.add_child(UI.with_info(UI.label(tr(def.name)), tr(def.description)))
		var gain: Dictionary = def.get("gain", {})
		var brings := " · " + tr("brings %s") % UI.costs(gain) if gain.values().any(func(n: Variant) -> bool: return float(n) > 0.0) else ""
		var text := tr("%s → %s · %s · %s") % [Terrain.display_name(terrain, Game.data), into, UI.costs(def.cost, 30, Ledger.amounts_at(home.resources, Game.server_now())), TimeUtil.format_duration(float(def.hours) * 3600.0 / speed)] + brings
		var cost_line := UI.rich(text, UI.SMALL_SIZE, UiTheme.TEXT)
		info.add_child(cost_line)
		if burns_camp:
			var burnt: Dictionary = Game.data.camps.burnt
			info.add_child(UI.label(tr("The camp burns: %d–%d%% of its troops flee at once and march on the nearest village, and its front's hatred rises by %d%%.") % [
				roundi(float(burnt.fleeShare.min) * 100.0), roundi(float(burnt.fleeShare.max) * 100.0), roundi(float(burnt.hatred) * 100.0)], UI.SMALL_SIZE, UI.ERROR))
		row.add_child(info)
		# A river: one button for each neighbour it can run toward.
		if def.get("river", false):
			_panel_body.add_child(row)
			_water_blessing_line(info)
			var ways := _river_ways(cell, def)
			if ways.is_empty():
				info.add_child(UI.label(tr("No river here to dig on from"), UI.SMALL_SIZE, UI.MUTED))
			var roads := RiverText.roads_at(Game.roads, cell)
			for toward in ways:
				# Across a road: a bridge comes with it, and is paid for too.
				var bridged: bool = roads.has(toward)
				var label := tr("Toward (%d, %d) with a bridge") % [toward.x, toward.y] if bridged else tr("Toward (%d, %d)") % [toward.x, toward.y]
				var dig := UI.wide_button(label, func() -> void: _terraform(village_id, cell, action, toward))
				if bridged:
					_panel_body.add_child(UI.rich(tr("A road crosses there: a bridge is built with the river. All in: %s") % UI.costs(TerraformRules.cost(Game.data, action, true), 26,
						Ledger.amounts_at(home.resources, Game.server_now())), UI.SMALL_SIZE, UI.MUTED))
				dig.disabled = problem != ""
				_panel_body.add_child(dig)
			continue
		var start := UI.button(tr("Start"), func() -> void: _terraform(village_id, cell, action))
		start.custom_minimum_size.x = 130
		row.add_child(start)
		_panel_body.add_child(row)
		if problem != "":
			start.disabled = true
			continue
		_tick(cost_line, func() -> String:
			var current: Dictionary = Game.villages.get(village_id, home)
			start.disabled = not Ledger.can_afford(Ledger.amounts_at(current.resources, Game.server_now()), def.cost)
			return text)
	# A river may run past whatever stands there; the other works may not.
	if taken and options.any(func(a: String) -> bool: return not rules.actions[a].get("river", false)):
		_panel_body.add_child(UI.label(tr("Something stands there"), UI.SMALL_SIZE, UI.MUTED))
	elif held:
		_panel_body.add_child(UI.label(tr("An army stands there: no fire can be set"), UI.SMALL_SIZE, UI.MUTED))


## How far the group's dug rivers run, and the water god's blessing.
func _water_blessing_line(into: Control) -> void:
	var blessings: Dictionary = Game.world.get("blessings", {})
	var rules: Dictionary = Game.data.events.blessings
	if blessings.get("water") != null:
		into.add_child(UI.label(tr("Blessed by the water god: along every river, travel is %d× as fast.") % int(rules.water.speed), UI.SMALL_SIZE, UI.GOOD))
		return
	into.add_child(UI.with_info(UI.label(tr("Longest river line your group dug: %d of %d edges") % [int(blessings.get("riverLine", 0)), int(rules.water.riverLine)], UI.SMALL_SIZE, UI.MUTED),
		tr("Dig a river line of %d edges (only rivers the players dug count; a lake between two dug rivers counts its fewest edges) and the water god blesses the world: along every river, armies, caravans and scouts travel %d× as fast, for everyone. The North hates you +%d%% the more for good.") % [
			int(rules.water.riverLine), int(rules.water.speed), roundi(float(rules.northHatred) * 100.0)]))


## The neighbours a river can be dug toward from `cell`: land, no river
## there yet, corner to corner with one already there or with a lake at a
## corner of the edge.
func _river_ways(cell: Vector2i, def: Dictionary) -> Array:
	var out: Array = []
	for n in HexMath.neighbors(cell):
		var there: Variant = Game.terrain.get(n)
		if there == null or not def.from.has(there):
			continue
		var here := false
		var meets := false
		for e in Game.rivers:
			var a := Vector2i(int(e[0]), int(e[1]))
			var b := Vector2i(int(e[2]), int(e[3]))
			if LandRules.edge_key(a, b) == LandRules.edge_key(cell, n):
				here = true
			elif LandRules.edges_meet(a, b, cell, n):
				meets = true
		for m in HexMath.neighbors(cell):
			if HexMath.distance(m, n) == 1 and Game.terrain.get(m) == "lake":
				meets = true
		if meets and not here:
			out.append(n)
	return out


func _terraform(village_id: int, cell: Vector2i, action: String, toward: Variant = null) -> void:
	_status.text = ""
	var body := {"q": cell.x, "r": cell.y, "action": action}
	if toward is Vector2i:
		body.toward = {"q": toward.x, "r": toward.y}
	var response := await Api.post_json("/v1/villages/%d/terraform" % village_id, body)
	if not response.ok:
		_status.text = response.error
		return
	Game.set_world(response.data)


## An empty settleable hex: can your village send settlers here?
func _found_panel(terrain: String) -> void:
	var home := _my_village()
	var def: Dictionary = Game.data.terrain.terrain.get(terrain, {})
	if home.is_empty() or not def.get("settleable", false):
		return
	var home_cell := Vector2i(int(home.q), int(home.r))
	var others := Game.villages.values().map(func(v: Dictionary) -> Vector2i: return Vector2i(int(v.q), int(v.r)))
	var problem := Rules.settle_problem(Game.data, _selected, terrain, home_cell, others, not Game.outpost_owner(_selected).is_empty())
	_panel_body.add_child(UI.label(tr("Found a village"), UI.HEADING_SIZE))
	if problem != "":
		_panel_body.add_child(UI.label(problem, UI.SMALL_SIZE, UI.MUTED))
		return
	var needed := int(Game.data.expansion.settlersNeeded)
	var at_home := int(Rules.garrison_at(home, Game.server_now()).get("settler", 0))
	_panel_body.add_child(UI.label(tr("%d settlers from %s walk here and found it (%d at home). Train them in a Settlers' Lodge.") % [needed, home.name, at_home], UI.SMALL_SIZE, UI.MUTED))
	var name_edit := UI.line_edit(tr("Name (optional)"))
	_panel_body.add_child(name_edit)
	var village_id := int(home.id)
	var cell := _selected
	var send := UI.button(tr("Send settlers"), func() -> void: _send_settlers(village_id, cell, name_edit.text))
	send.disabled = at_home < needed
	_panel_body.add_child(send)


func _send_settlers(village_id: int, cell: Vector2i, village_name: String) -> void:
	_status.text = ""
	var body := {"q": cell.x, "r": cell.y}
	if village_name.strip_edges() != "":
		body.name = village_name.strip_edges()
	var response := await Api.post_json("/v1/villages/%d/found" % village_id, body)
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


## An empty hex: can your village put an outpost here?
func _claim_panel(terrain: String) -> void:
	var home := _my_village()
	if home.is_empty() or not Game.data.buildings.buildings[Rules.OUTPOST].yields.has(terrain):
		return
	var taken := not Game.village_at(_selected).is_empty()
	var problem := Rules.claim_problem(Game.data, home, _selected, terrain, taken)
	var speed := float(Game.world.speed)
	_panel_body.add_child(UI.label(tr("A %s here would gather %s.") % [tr(Rules.outpost_kind(Game.data, terrain).name).to_lower(), _yield_text(Rules.outpost_yield(Game.data, terrain, 1, speed))], UI.SMALL_SIZE, UI.MUTED))
	if problem != "":
		_panel_body.add_child(UI.label(problem, UI.SMALL_SIZE, UI.MUTED))
		return
	var def := _building_def(Rules.OUTPOST)
	var hall := Rules.hall_level(home)
	var queue_full: bool = home.queue.size() >= Rules.queue_limit(Game.data, hall)
	var cost := Rules.level_cost(def, 1)
	var seconds := Rules.build_seconds(def, 1, speed, Rules.hall_speedup(Game.data, hall) * ResearchRules.time_factor(home.get("bonuses", {}), "buildTime"))
	var village_id := int(home.id)
	var cell := _selected
	var row := UI.hbox()
	var info := UI.vbox(2)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	info.add_child(UI.with_card(UI.label(tr("Build a %s") % tr(Rules.outpost_kind(Game.data, terrain).name).to_lower()), _building_card(home, Rules.OUTPOST, 0)))
	var cost_line := UI.rich()
	info.add_child(cost_line)
	row.add_child(info)
	var button := UI.button(tr("Claim"), func() -> void: _claim_outpost(village_id, cell))
	button.custom_minimum_size.x = 160
	row.add_child(button)
	_panel_body.add_child(row)
	_tick(cost_line, func() -> String:
		var current: Dictionary = Game.villages.get(village_id, home)
		var have := Ledger.amounts_at(current.resources, Game.server_now())
		button.disabled = queue_full or not Ledger.can_afford(have, cost)
		return tr("%s · %s") % [UI.costs(cost, 30, have), TimeUtil.format_duration(seconds)] + (tr("  (queue full)") if queue_full else ""))


func _yield_text(amounts: Dictionary) -> String:
	var parts := PackedStringArray()
	for kind in Ledger.KINDS:
		if float(amounts[kind]) > 0.0:
			parts.append(tr("%s +%d/h") % [UI.resource_name(kind), roundi(TimeUtil.per_real_hour(float(amounts[kind])))])
	return ", ".join(parts) if not parts.is_empty() else tr("nothing")


func _claim_outpost(village_id: int, cell: Vector2i) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/outposts" % village_id, {"q": cell.x, "r": cell.y})
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


func _abandon_outpost(village_id: int, cell: Vector2i) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/outposts/abandon" % village_id, {"q": cell.x, "r": cell.y})
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


func _ally_village_panel(village: Dictionary) -> void:
	_panel_body.add_child(UI.label(village.name, UI.HEADING_SIZE))
	_panel_body.add_child(UI.label(tr("Ally: %s") % Game.member_name(int(village.ownerAccountId)), UI.SMALL_SIZE, UI.MUTED))
	var buildings := PackedStringArray()
	for building in village.levels:
		buildings.append(tr("%s %d") % [tr(_building_def(building).name), int(village.levels[building])])
	_panel_body.add_child(UI.label(" · ".join(buildings), UI.SMALL_SIZE))
	_panel_body.add_child(_live_unit_chips(func() -> Dictionary: return Rules.garrison_at(village, Game.server_now())))
	var their_hero := Game.hero_at(int(village.id))
	if not their_hero.is_empty():
		_panel_body.add_child(UI.label(tr("Hero %s (Lv %d) leads the garrison") % [their_hero.name, int(their_hero.level)], UI.SMALL_SIZE, UI.MUTED))
	var ally_id := int(village.id)
	var row := UI.hbox(8)
	row.add_child(UI.button(tr("Look around"), func() -> void: _visit_village(ally_id), "icon/village"))
	if not _my_village().is_empty():
		row.add_child(UI.button(tr("Send resources"), func() -> void: _open_caravans({"kind": "village", "id": ally_id})))
	_panel_body.add_child(row)


## Opens another player's village full screen, to look around in.
func _visit_village(village_id: int) -> void:
	_visit_next = village_id
	_visit_tab = "plot"
	_plot = Rules.HALL_PLOT
	_set_view("village")


## Your village as seen on the map: a summary and the way in.
func _own_village_panel(village: Dictionary) -> void:
	_panel_body.add_child(UI.label(village.name, UI.HEADING_SIZE))
	_handed_line(village)
	var hall := Rules.hall_level(village)
	var queue: Array = village.queue
	_panel_body.add_child(UI.label(tr("Hall %d · Building %d/%d · Outposts %d/%d") % [hall, queue.size(), Rules.queue_limit(Game.data, hall),
		Rules.outpost_plots(village).size(), Rules.outpost_limit(Game.data, hall)], UI.SMALL_SIZE, UI.MUTED))
	if village.get("besieged", false):
		_panel_body.add_child(UI.label(tr("Under siege: outposts produce nothing until the battle ends."), UI.SMALL_SIZE, UI.ERROR))
	if village.get("ruin") is Dictionary:
		_panel_body.add_child(UI.label(tr("In ruins: rebuild it from the village view."), UI.SMALL_SIZE, UI.ERROR))
	if village.get("refuge", false):
		_panel_body.add_child(UI.with_info(UI.label(tr("A refugee camp"), UI.SMALL_SIZE, UI.MUTED), tr("Hordes raid a refugee camp but never burn it.")))
	var village_id := int(village.id)
	_panel_body.add_child(_live_unit_chips(func() -> Dictionary:
		return Rules.garrison_at(Game.villages.get(village_id, village), Game.server_now())))
	_panel_body.add_child(UI.primary(tr("Enter village"), func() -> void: _set_view("village"), "icon/village"))
	_hero_line(village_id)


func _on_map_tapped(world_position: Vector2) -> void:
	var local := hex_map.to_local(world_position)
	var cell := hex_map.local_to_hex(local)
	# Picking where a caravan goes: a village, an outpost (its village), the
	# Holy City's vault, a shipyard or a fort.
	if _caravan_picking != 0 and _merchant_picking:
		var trade := _caravan_target_at(cell, _caravan_picking)
		# (Nobody trades in ruins, nor with themselves.)
		var there: Dictionary = Game.villages.get(int(trade.get("id", 0)), {}) if trade.get("kind") == "village" else {}
		var unfit: bool = trade.get("kind") == "village" and (there.get("ruin") != null or there.is_empty() or Game.is_mine(there))
		if not trade.get("kind") in ["vault", "village"] or unfit:
			_status.text = tr("Merchants trade with another player's village or outpost, or the Holy City.")
			return
		var home := _caravan_picking
		_caravan_picking = 0
		_merchant_picking = false
		_status.text = ""
		_merchant_target = trade
		Game.current_village_id = home
		_tab = "caravans"
		_side["caravans"] = "merchant"
		_set_view("village")
		return
	if _caravan_picking != 0:
		var target := _caravan_target_at(cell, _caravan_picking)
		if target.is_empty():
			_status.text = tr("A caravan can go to a village or outpost, the Holy City, a shipyard, or a fort.")
			return
		var from := _caravan_picking
		_caravan_picking = 0
		_status.text = ""
		_open_caravans(target, from)
		return
	# Moving an army: the hex tapped is where it goes (onto your own
	# settlement it joins the garrison only if told to).
	if _army_moving != 0:
		var army_id := _army_moving
		_army_moving = 0
		_status.text = ""
		if hex_map.has_hex(cell):
			var village := Game.village_at(cell)
			if village.is_empty():
				_army_command(army_id, "move", _with_ice(army_id, {"target": {"q": cell.x, "r": cell.y}}))
			elif Game.owner_id(village) == Game.owner_id(Game.army_by_id(army_id)):
				_army_command(army_id, "move", _with_ice(army_id, {"villageId": int(village.id), "join": _army_join}))
			else:
				_army_command(army_id, "move", _with_ice(army_id, {"villageId": int(village.id)}))
		_rebuild_panel()
		return
	# A new army's destination: back to the village's form with it.
	if _army_sending != 0:
		var from := _army_sending
		_army_sending = 0
		_status.text = ""
		if hex_map.has_hex(cell):
			_send_target = cell
		_back_to_send(from)
		return
	# Laying a road: the hex tapped is where it goes (anything else cancels).
	if _road_from != Vector2i.MAX:
		var from := _road_from
		_road_from = Vector2i.MAX
		var picked: bool = hex_map.road_targets.has(cell)
		var kind := _wall_kind
		_wall_kind = ""
		hex_map.show_road_targets([])
		_status.text = ""
		if picked:
			if kind != "":
				_build_wall(_road_village, from, cell, kind, from)
			else:
				_build_road(_road_village, from, cell)
			return
	# An army's marker: its own sheet. Armies on one spot open one after
	# another, tap by tap, until something else is tapped.
	var stack: Array = hex_map.armies_at(local, Game.server_now()) if _road_from == Vector2i.MAX else []
	if not stack.is_empty():
		var at := 0
		if stack == _army_stack:
			at = (_army_stack_at + 1) % stack.size()
		_army_stack = stack
		_army_stack_at = at
		_open_army(int(stack[at]))
		return
	_army_stack = []
	if hex_map.has_hex(cell):
		_select(cell)
	else:
		_front_edge_tapped(cell)


## Just beyond the map's edge on an active front's side, in a world of
## front maps: that front's expedition, from the village looked at.
func _front_edge_tapped(cell: Vector2i) -> void:
	var map: Variant = Game.world.get("map")
	if not Game.world.get("frontMaps", false) or not (map is Dictionary) or Game.map_radius == null:
		return
	var beyond := HexMath.distance(cell, Vector2i.ZERO) - int(Game.map_radius)
	var front := MapgenRules.front_of(cell)
	if beyond < 1 or beyond > 3 or not front in map.activeFronts:
		return
	var village: Dictionary = Game.villages.get(Game.current_village_id, {})
	if village.is_empty() or not Game.commands(village):
		var mine := Game.my_villages()
		if mine.is_empty():
			return
		village = mine[0]
	Game.current_village_id = int(village.id)
	if _raid_front != front:
		_front_route = []
		_front_cell = -1
	_raid_front = front
	_tab = "troops"
	_side["troops"] = "raid"
	_set_view("village")
	_rebuild_panel()


## A blessed item an enemy hero carries: how much harder its garrison
## fights for it, and that it is the army's to take.
func _blessed_line(champion: Dictionary) -> void:
	if champion.get("blessed") == null:
		return
	var rules: Dictionary = Game.data.enemyLands.champions.hero.blessed
	var item := String(champion.blessed)
	_panel_body.add_child(UI.with_info(UI.label(tr("Carries the blessed %s") % tr(String(Game.data.heroes.items.get(item, {}).get("name", item))), UI.SMALL_SIZE, UI.ACCENT),
		tr("Its garrison fights %d%% harder still. Slain, the hero leaves it to yours, if yours leads the army and lacks it (else to the Holy City's armory).") % roundi(float(rules.attack) * 100.0)))


## Hiring a bandit camp whole (units.json mercenaries): from your nearest
## village with a Mercenary Camp in reach, at once, a quarter dearer than
## recruiting the mercenaries.
func _hire_panel(camp: Dictionary) -> void:
	var rules: Dictionary = Game.data.units.get("mercenaries", {})
	var reach := int(rules.get("hireRange", 6))
	var offer: Dictionary = camp.hire
	_panel_body.add_child(UI.label(tr("Hire the bandits"), UI.HEADING_SIZE))
	_panel_body.add_child(UI.with_info(UI.label(MercenaryText.offer_line(Game.data, offer), UI.SMALL_SIZE),
		tr("Bandits will serve anyone who pays. Every one of them joins the garrison at once as the mercenary of their kind, for %d%% of what recruiting those mercenaries costs, and the camp is gone. Like all mercenaries they take no army slots and leave if the grain runs out. Bandits who went off with a horde are not in the camp any more.") % roundi(float(rules.get("hireFactor", 1.25)) * 100)))
	var home := MercenaryText.hiring_village(Game.my_villages(), _selected, reach)
	if home.is_empty():
		_panel_body.add_child(UI.label(tr("Needs one of your villages with a Mercenary Camp within %d hexes.") % reach, UI.SMALL_SIZE, UI.ERROR))
		return
	var village_id := int(home.id)
	var cost: Dictionary = offer.cost
	var cost_line := UI.rich()
	_panel_body.add_child(cost_line)
	var button := UI.button(tr("Hire them for %s") % String(home.name), func() -> void: _hire_camp(village_id, int(camp.id)))
	_panel_body.add_child(button)
	_tick(cost_line, func() -> String:
		var current: Dictionary = Game.villages.get(village_id, home)
		var have := Ledger.amounts_at(current.resources, Game.server_now())
		button.disabled = not Ledger.can_afford(have, cost)
		return UI.costs(cost, 30, have))


func _hire_camp(village_id: int, camp_id: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/hire-camp" % village_id, {"campId": camp_id})
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	_sync_after_command()
