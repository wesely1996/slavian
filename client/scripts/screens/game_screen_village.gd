extends "res://scripts/screens/game_screen_map.gd"
## The in-world screen, the village's part: its plots and buildings, the
## build queue, the market and its bounty board, research.

func _on_plot_tapped(plot: String) -> void:
	_plot = plot
	_tab = "village"
	_side["buildings"] = "plot"
	_panel_mode = "hex"
	_rebuild_panel()


func _research_section(village: Dictionary) -> void:
	_academy_tab(village)


## What the group studies now (and what it still needs sent), and the
## group's lore scrolls.
func _academy_tab(village: Dictionary) -> void:
	var village_id := int(village.id)
	var academy := int(village.levels.get("academy", 0))
	var group := ResearchRules.group(Game.research)
	var current: Dictionary = group.current
	var techs: Dictionary = Game.data.research.techs
	_panel_body.add_child(UI.wide_button(tr("Open the tech tree"), _open_tech_tree, "icon/research"))
	_panel_body.add_child(UI.with_info(UI.label(tr("Academy Lv %d · the group knows %d of %d techs") % [academy, group.done.size(), techs.size()], UI.SMALL_SIZE, UI.MUTED),
		tr("Research is the group's: every tech helps every village of every member, one tech at a time. Each of you picks a goal in the tech tree; the scholars take up the tech most of your goals need first, so goals that share a road are reached sooner together. Each tech takes research from the group's Academies, then its resources: from the share of production each of you gives, and whatever you send by hand. A tech that takes Svarog's Embers waits until they are given; give them ahead in the tree.")))
	_research_goal_summary()
	_research_share_row()
	# Research comes in from every member's Academies; every tech takes some.
	var points := UI.label("", UI.SMALL_SIZE)
	_panel_body.add_child(points)
	_tick(points, func() -> String:
		var pool := Game.group_research()
		return tr("The group's research: %d (+%d per hour from every Academy)") % [floori(pool.points), roundi(TimeUtil.per_real_hour(pool.perHour))])
	if current.is_empty():
		_panel_body.add_child(UI.label(tr("Nothing being researched: pick a goal in the tech tree.") if academy >= 1 else tr("Build an Academy to begin research for the group."), UI.SMALL_SIZE, UI.MUTED))
	else:
		var tech_name: String = tr(techs.get(current.tech, {}).get("name", current.tech))
		var starter := Game.member_name(int(current.accountId))
		if current.status == "funding":
			_panel_body.add_child(UI.label(tr("Gathering for %s (begun by %s)") % [tech_name, starter], UI.SMALL_SIZE, UI.ACCENT))
			var bar := _gauge(UI.GOOD)
			bar.value = ResearchRules.paid_share(current)
			_panel_body.add_child(bar)
			var left := ResearchRules.still_needed(current)
			_panel_body.add_child(UI.rich(tr("Still needed: %s") % UI.costs(left)))
			_donors_section(current.get("donors", {}))
			if _fund_pickers(village, String(current.tech), left):
				_panel_body.add_child(UI.button(tr("Send from %s") % village.name, func() -> void: _fund_research(village_id, _fund_amounts.duplicate()), "icon/coin"))
			else:
				_panel_body.add_child(UI.label(tr("%s has none of what it still needs.") % village.name, UI.SMALL_SIZE, UI.MUTED))
		else:
			var done_at := TimeUtil.parse_iso(current.completesAt)
			var line := UI.label("", UI.SMALL_SIZE)
			_panel_body.add_child(line)
			_tick(line, func() -> String: return tr("Researching %s · %s") % [tech_name, TimeUtil.format_duration(done_at - Game.server_now())])
	_research_queue_list()
	if Game.lore.is_empty():
		return
	_panel_body.add_child(UI.label(tr("Lore scrolls of the group"), UI.HEADING_SIZE))
	_paged("lore", Game.lore, 5 if _roomy() else 2, func(entry: Dictionary) -> void:
		var def: Dictionary = Game.data.lore.scrolls.get(entry.scroll, {})
		var finder := Game.member_name(int(entry.accountId)) if entry.get("accountId") != null else "?"
		_panel_body.add_child(UI.label(tr("%s (found by %s)") % [tr(def.get("name", entry.scroll)), finder]))
		_panel_body.add_child(UI.label(SiteText.scroll_effect(Game.data, entry.scroll), UI.SMALL_SIZE, UI.MUTED)))


## The techs waiting behind the one under way, each with a button to take
## it off (for whoever queued it: their village gets it all back).
func _research_queue_list() -> void:
	if Game.research_queue.is_empty():
		return
	_panel_body.add_child(UI.label(tr("Waiting in the queue (%d/%d)") % [Game.research_queue.size(), int(Game.data.research.queueMax)], UI.HEADING_SIZE))
	var me := Game.my_account_id()
	for i in Game.research_queue.size():
		var entry: Dictionary = Game.research_queue[i]
		var row := UI.hbox(8)
		var label := UI.label(tr("%d. %s (queued by %s)") % [i + 1, tr(Game.data.research.techs.get(entry.tech, {}).get("name", entry.tech)), Game.member_name(int(entry.accountId))], UI.SMALL_SIZE)
		label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(label)
		if int(entry.accountId) == me:
			var entry_id := int(entry.id)
			row.add_child(UI.button(tr("Take off"), func() -> void: _cancel_queued_research(entry_id)))
		_panel_body.add_child(row)


func _cancel_queued_research(entry_id: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/worlds/%d/research-queue/cancel" % Game.world_id(), {"entry": entry_id})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("done")
	Game.note_server_time(response.data.serverTime)
	Game.set_research(Game.world_id(), Game.research, response.data.researchQueue)
	_rebuild_panel()


## How much of each resource the research still needs to send from
## `village`: typed in or stepped, up to what it holds and what is still
## needed (all of that, until changed). Whether it has any to send.
func _fund_pickers(village: Dictionary, tech: String, left: Dictionary) -> bool:
	var chosen_for := "%d:%s" % [int(village.id), tech]
	if _fund_for != chosen_for:
		_fund_for = chosen_for
		_fund_amounts = {}
		for kind in Ledger.KINDS:
			_drafts.erase("fund:%s" % kind)
	var have := Ledger.amounts_at(village.resources, Game.server_now())
	var any := false
	for kind in Ledger.KINDS:
		if int(left.get(kind, 0)) <= 0:
			_fund_amounts.erase(kind)
			continue
		var most := mini(floori(float(have.get(kind, 0))), int(left[kind]))
		var value := clampi(int(_fund_amounts.get(kind, most)), 0, most)
		_fund_amounts[kind] = value
		any = any or most > 0
		var row := UI.hbox(8)
		row.add_child(UI.icon("resource/%s" % kind, 40))
		row.add_child(_number_field("fund:%s" % kind, value, 0, most, func(n: int) -> void: _fund_amounts[kind] = n))
		var of := UI.label(tr("of %d") % most, UI.SMALL_SIZE, UI.MUTED)
		of.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(of)
		var all := UI.button(tr("All"), func() -> void:
			_fund_amounts[kind] = most
			_drafts.erase("fund:%s" % kind)
			_rebuild_panel())
		all.focus_mode = Control.FOCUS_NONE
		row.add_child(all)
		_panel_body.add_child(row)
	return any


func _fund_research(village_id: int, amounts: Dictionary) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/research/fund" % village_id, {"amounts": amounts})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("done")
	# What is still needed now: all of it again, until changed.
	_fund_for = ""
	_fund_amounts = {}
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


## The town's name between arrows that step through the player's towns (and
## those they look after), with a pen to rename it.
func _town_switcher(village: Dictionary) -> void:
	var mine := Game.my_villages()
	var index := 0
	for i in mine.size():
		if int(mine[i].id) == int(village.id):
			index = i
	var step := func(by: int) -> void:
		Game.current_village_id = int(mine[posmod(index + by, mine.size())].id)
		_plot = Rules.HALL_PLOT
		_renaming = false
		_rebuild_panel()
	# One village and no pen out: its name is on the top band already.
	if mine.size() < 2 and not _renaming:
		if not Game.is_mine(village):
			_panel_body.add_child(UI.label(tr("Looking after it for %s") % Game.member_name(int(village.ownerAccountId)), UI.SMALL_SIZE, UI.MUTED))
		return
	var row := UI.hbox(8)
	var back := UI.button("◀", step.bind(-1))
	back.tooltip_text = tr("Previous town")
	back.disabled = mine.size() < 2
	row.add_child(back)
	back.custom_minimum_size.x = 56.0
	if _renaming:
		var key := "town:%d" % int(village.id)
		var fresh := not _drafts.has(key)
		var field := _draft_field(key, tr("Town name"), village.name)
		field.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var save := func(_text := "") -> void: _rename(int(village.id), field.text)
		field.text_submitted.connect(save)
		row.add_child(field)
		row.add_child(UI.primary(tr("Save"), save))
		# Opening the pen selects the old name to type over; a rebuild while
		# typing keeps the text and the caret instead (_draft_field).
		if fresh:
			_drafts[key] = {"text": village.name, "caret": village.name.length()}
			field.call_deferred("grab_focus")
			field.call_deferred("select_all")
	else:
		var title := UI.label(village.name, UI.HEADING_SIZE)
		title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		title.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
		title.autowrap_mode = TextServer.AUTOWRAP_OFF
		title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
		title.custom_minimum_size.x = 60.0
		title.tooltip_text = tr("Town %d of %d") % [index + 1, mine.size()]
		row.add_child(title)
		if Game.is_mine(village):
			var pen := UI.button("✎", func() -> void:
				_renaming = true
				_rebuild_panel())
			pen.tooltip_text = tr("Rename the town")
			pen.custom_minimum_size.x = 56.0
			row.add_child(pen)
	var forward := UI.button("▶", step.bind(1))
	forward.tooltip_text = tr("Next town")
	forward.disabled = mine.size() < 2
	forward.custom_minimum_size.x = 56.0
	row.add_child(forward)
	_panel_body.add_child(row)
	if not Game.is_mine(village):
		_panel_body.add_child(UI.label(tr("Looking after it for %s") % Game.member_name(int(village.ownerAccountId)), UI.SMALL_SIZE, UI.MUTED))


func _rename(village_id: int, name: String) -> void:
	_status.text = ""
	if name.strip_edges().is_empty():
		_renaming = false
		_drafts.erase("town:%d" % village_id)
		_rebuild_panel()
		return
	var response := await Api.post_json("/v1/villages/%d/rename" % village_id, {"name": name.strip_edges()})
	if not response.ok:
		_status.text = response.error
		return
	_renaming = false
	_drafts.erase("town:%d" % village_id)
	Game.update_village(response.data.village)
	_rebuild_panel()


func _village_panel() -> void:
	if _visiting != 0:
		_visit_panel(Game.villages.get(_visiting, {}))
		return
	var village := _my_village()
	if village.is_empty():
		return
	_village_view.show_village(Game.data, village, _plot)
	_town_switcher(village)
	if village.get("ruin") is Dictionary:
		_ruin_section(village)
		return
	var tabs := [["village", tr("Buildings")], ["troops", tr("Troops")], ["caravans", tr("Caravans")], ["research", tr("Research")]]
	_panel_body.add_child(UI.tabs(tabs, _tab, func(key: String) -> void:
		_tab = key
		_scroll.scroll_vertical = 0
		_rebuild_panel()))
	if _tab == "troops":
		_troops_section(village)
	elif _tab == "caravans":
		_caravans_section(village)
	elif _tab == "research":
		_research_section(village)
	else:
		_side_tabs("buildings", [["plot", "icon/build", tr("The picked plot"), _plot_section.bind(village)],
			["queue", "icon/clock", tr("Build queue"), _queue_section.bind(village)],
			["outposts", "map/outpost", tr("Outposts"), _outposts_section.bind(village)]], VILLAGE_TOP)


## Another player's village, to look around in: its picture, what stands on
## the picked plot and what is being built, its troops and walls. Nothing
## here can be changed.
func _visit_panel(village: Dictionary) -> void:
	var top := UI.hbox(8)
	top.add_child(UI.button(tr("Map"), func() -> void:
		_plot = Rules.HALL_PLOT
		_set_view("map"), "icon/map"))
	var title := UI.label(String(village.get("name", tr("A village"))), UI.HEADING_SIZE)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	title.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	top.add_child(title)
	_panel_body.add_child(top)
	if village.is_empty():
		_panel_body.add_child(UI.label(tr("This village is gone."), UI.SMALL_SIZE, UI.MUTED))
		return
	_village_view.show_village(Game.data, village, _plot)
	if village.get("ownerAccountId") != null:
		_panel_body.add_child(UI.label(tr("%s's village · Hall %d · looking around") % [Game.member_name(int(village.ownerAccountId)), Rules.hall_level(village)], UI.SMALL_SIZE, UI.MUTED))
	if village.get("ruin") is Dictionary:
		_panel_body.add_child(UI.label(tr("%s lies in ruins") % village.name, UI.SMALL_SIZE, UI.ERROR))
		return
	if village.get("besieged", false):
		_panel_body.add_child(UI.label(tr("Under siege: a battle is being fought here."), UI.SMALL_SIZE, UI.ERROR))
	_panel_body.add_child(UI.tabs([["plot", tr("Buildings")], ["troops", tr("Troops")]], _visit_tab, func(key: String) -> void:
		_visit_tab = key
		_scroll.scroll_vertical = 0
		_rebuild_panel()))
	if _visit_tab == "troops":
		_visit_troops(village)
		return
	# The picked plot (tap one on the picture), then what is being built.
	if not village.get("plots", {}).has(_plot):
		_plot = Rules.HALL_PLOT
	var holds: Dictionary = village.plots.get(_plot, {})
	var building: Variant = holds.get("building")
	if building == null:
		_panel_body.add_child(UI.label(tr("Empty wall slot") if Rules.is_tower_slot(_plot) else tr("Empty slot"), UI.HEADING_SIZE))
	else:
		var level := int(holds.get("level", 0))
		var def := _building_def(String(building))
		_panel_body.add_child(UI.with_info(UI.label(tr("%s, level %d") % [tr(def.name), level]), tr(String(def.get("description", "")))))
		var gives := BuildingInfo.gives(Game.data, String(building), level, float(Game.world.speed))
		if gives != "":
			var gives_label := UI.label(gives, UI.SMALL_SIZE, UI.MUTED)
			gives_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
			_panel_body.add_child(gives_label)
	_queue_section(village)


## A visited village's garrison, its hero, how it fights, and the armies
## standing there.
func _visit_troops(village: Dictionary) -> void:
	var village_id := int(village.id)
	_panel_body.add_child(UI.label(tr("At home"), UI.SMALL_SIZE, UI.MUTED))
	_panel_body.add_child(_live_unit_chips(func() -> Dictionary: return Rules.garrison_at(Game.villages.get(village_id, village), Game.server_now())))
	var their_hero := Game.hero_at(village_id)
	if not their_hero.is_empty():
		_panel_body.add_child(UI.label(tr("Hero %s (Lv %d) leads the garrison") % [their_hero.name, int(their_hero.level)], UI.SMALL_SIZE, UI.MUTED))
	var stance: Dictionary = Game.data.battle.stances.get(String(village.get("stance", "balanced")), {})
	_panel_body.add_child(UI.label(tr("Stance when attacked: %s") % tr(String(stance.get("name", village.get("stance", "")))) + (tr(" · to the last man") if village.get("lastStand", false) else ""), UI.SMALL_SIZE, UI.MUTED))
	var walls := int(village.get("levels", {}).get("wall", 0))
	_panel_body.add_child(UI.label(WallText.wall_effect(Game.data, walls) if walls > 0 else tr("No walls yet: a horde walks straight in."), UI.SMALL_SIZE, UI.MUTED))
	var guards := Game.armies.filter(func(a: Dictionary) -> bool:
		return a.get("targetVillageId") != null and int(a.targetVillageId) == village_id and a.status in ["stationed", "engaged"])
	if not guards.is_empty():
		_panel_body.add_child(UI.label(tr("Armies standing here"), UI.SMALL_SIZE, UI.MUTED))
	for army in guards:
		var from := Game.village_name(army.homeVillageId)
		var men := 0
		for unit in army.units:
			men += int(army.units[unit])
		_panel_body.add_child(UI.label(tr("From %s: %d troops") % [from, men], UI.SMALL_SIZE))


## A razed village: what rebuilding it costs, or how long until it stands.
func _ruin_section(village: Dictionary) -> void:
	var ruin: Dictionary = village.ruin
	var village_id := int(village.id)
	_panel_body.add_child(UI.label(tr("%s lies in ruins") % village.name, UI.HEADING_SIZE))
	if ruin.get("rebuildingUntil") != null:
		var line := UI.label("", UI.SMALL_SIZE, UI.MUTED)
		_panel_body.add_child(line)
		var until := TimeUtil.parse_iso(ruin.rebuildingUntil)
		_tick(line, func() -> String: return tr("Rebuilding · stands again in %s") % TimeUtil.format_duration(until - Game.server_now()))
		return
	# With no village of theirs standing, a player rebuilds one for free.
	var free := HordeText.rebuilds_free(Game.villages.values(), int(village.get("ownerAccountId", -1)))
	_panel_body.add_child(UI.with_info(UI.label(tr("Burned down by a horde"), UI.SMALL_SIZE, UI.MUTED), tr("A horde burned it down. Rebuild everything as it stood, at %d%% of what it cost. With no village of yours standing, one is rebuilt for free, over %s game hours.") % [roundi(float(Game.data.horde.ruins.rebuildCostShare) * 100.0), String.num(float(Game.data.horde.ruins.homelessRebuildHours), 1)]))
	var cost := {"wood": 0, "stone": 0, "grain": 0, "iron": 0} if free else HordeText.rebuild_cost(Game.data, ruin.plots)
	var seconds := float(Game.data.horde.ruins.homelessRebuildHours if free else Game.data.horde.ruins.rebuildHours) * 3600.0 / float(Game.world.speed)
	var row := UI.hbox()
	var cost_line := UI.rich()
	cost_line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(cost_line)
	var button := UI.button(tr("Rebuild"), func() -> void: _rebuild_village(village_id))
	button.custom_minimum_size.x = 160
	row.add_child(button)
	_panel_body.add_child(row)
	_tick(cost_line, func() -> String:
		var current: Dictionary = Game.villages.get(village_id, village)
		var have := Ledger.amounts_at(current.resources, Game.server_now())
		button.disabled = not Ledger.can_afford(have, cost)
		if free:
			return tr("Free · %s") % TimeUtil.format_duration(seconds)
		return tr("%s · %s") % [UI.costs(cost, 30, have), TimeUtil.format_duration(seconds)])


func _rebuild_village(village_id: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/rebuild" % village_id, {})
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


func _queue_section(village: Dictionary) -> void:
	var queue: Array = village.queue
	var limit := Rules.queue_limit(Game.data, Rules.hall_level(village))
	_panel_body.add_child(UI.label(tr("Build queue (%d/%d)") % [queue.size(), limit], UI.SMALL_SIZE, UI.MUTED))
	if queue.is_empty():
		_panel_body.add_child(UI.label(tr("Nothing under construction."), UI.SMALL_SIZE, UI.MUTED))
	# A build can be called off for most of what it cost (more with a
	# higher Elder's Hall); later levels of the same plot go with it.
	var rule: Dictionary = Game.data.buildings.village.get("cancelRefund", {"base": 0.8, "perHallLevel": 0.02})
	var share := roundi(minf(1.0, float(rule.base) + float(rule.perHallLevel) * maxi(0, Rules.hall_level(village) - 1)) * 100.0)
	var village_id := int(village.id)
	for item in queue:
		var done_at := TimeUtil.parse_iso(item.completesAt)
		var text := tr("%s → Lv %d") % [tr(_building_def(item.building).name), int(item.targetLevel)]
		var row := UI.hbox(8)
		var line := UI.label()
		line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(line)
		_tick(line, func() -> String:
			var left := done_at - Game.server_now()
			return tr("%s   %s") % [text, TimeUtil.format_duration(left) if left > 0 else tr("finishing…")])
		if Game.commands(village):
			var plot := String(item.plot)
			var level := int(item.targetLevel)
			var cancel := UI.button(tr("Cancel"), func() -> void: _cancel_build(village_id, plot, level))
			cancel.tooltip_text = tr("Call it off: %d%% of what it cost comes back.") % share
			row.add_child(cancel)
		_panel_body.add_child(row)


func _cancel_build(village_id: int, plot: String, level: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/build/cancel" % village_id, {"plot": plot, "targetLevel": level})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


func _outposts_section(village: Dictionary) -> void:
	var plots := Rules.outpost_plots(village)
	var limit := Rules.outpost_limit(Game.data, Rules.hall_level(village))
	_panel_body.add_child(UI.label(tr("Outposts (%d/%d)") % [plots.size(), limit], UI.SMALL_SIZE, UI.MUTED))
	if village.get("besieged", false):
		_panel_body.add_child(UI.label(tr("Under siege: outposts produce nothing until the battle ends."), UI.SMALL_SIZE, UI.ERROR))
	if plots.is_empty():
		_panel_body.add_child(UI.with_info(UI.label(tr("None yet: tap a hex near the village"), UI.SMALL_SIZE, UI.MUTED), tr("None yet. Tap a forest, plains, hills, mountain or lake hex within %d of the village on the map to claim one.") % int(Game.data.buildings.village.outpostRange)))
	var speed := float(Game.world.speed)
	_paged("outposts", plots, 6 if _roomy() else 3, func(plot: String) -> void:
		var holds: Dictionary = village.plots[plot]
		var cell := Rules.outpost_hex(plot)
		var level := int(holds.level)
		var terrain: String = holds.get("terrain", "")
		var row := UI.hbox()
		var text := UI.label(tr("%s (%d, %d)  %s") % [tr(Rules.outpost_kind(Game.data, terrain).name), cell.x, cell.y,
			tr("Lv %d · %s") % [level, _yield_text(Rules.outpost_yield(Game.data, terrain, level, speed))] if level > 0 else tr("Lv 0")], UI.SMALL_SIZE)
		text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(text)
		var show_button := UI.button(tr("Show"), func() -> void:
			_set_view("map")
			camera.position = hex_map.hex_to_local(cell)
			_select(cell))
		show_button.custom_minimum_size.x = 120
		row.add_child(show_button)
		_panel_body.add_child(row))


## The picked plot: what stands there and what it would cost to upgrade, or
## for an empty slot, the buildings that could go there.
func _plot_section(village: Dictionary) -> void:
	if not village.plots.has(_plot):
		_plot = Rules.HALL_PLOT
	var holds: Dictionary = village.plots[_plot]
	var planned := Rules.planned_plot(village, _plot)
	var on_walls := Rules.is_tower_slot(_plot)
	if Rules.is_locked(Game.data, village, _plot):
		if on_walls:
			_panel_body.add_child(UI.label(tr("Wall slot"), UI.HEADING_SIZE))
			_panel_body.add_child(UI.label(tr("Raise the walls to level %d to build a tower here.") % Rules.tower_unlock_level(Game.data, Rules.plot_index(_plot)), UI.SMALL_SIZE, UI.MUTED))
			return
		_panel_body.add_child(UI.label(tr("Locked slot"), UI.HEADING_SIZE))
		var needed := Rules.slot_unlock_level(Game.data, Rules.plot_index(_plot))
		_panel_body.add_child(UI.label(tr("Upgrade the Elder's Hall to level %d to build here.") % needed, UI.SMALL_SIZE, UI.MUTED))
		return
	if planned.building == null:
		_panel_body.add_child(UI.label(tr("Empty wall slot") if on_walls else tr("Empty slot"), UI.HEADING_SIZE))
		var options := Rules.constructible(Game.data, village, "tower" if on_walls else "center", Game.village_site(village))
		if options.is_empty():
			_panel_body.add_child(UI.label(tr("Every tower already stands on these walls.") if on_walls else tr("Every building already stands in this village."), UI.SMALL_SIZE, UI.MUTED))
		# What can stand here, a card each: picture, name, price, Build.
		var grid := UI.vbox(8)
		var page := UI.paged(options, int(_pages.get("plot options", 0)), 5 if _roomy() else 3, func(at: int) -> void:
			_pages["plot options"] = at
			_scroll.scroll_vertical = 0
			_rebuild_panel())
		for building in page[0]:
			grid.add_child(_building_choice(village, building, on_walls))
		_panel_body.add_child(grid)
		if page[1].get_child_count() > 0:
			_panel_body.add_child(page[1])
		return

	var building: String = planned.building
	var def := _building_def(building)
	var level := int(holds.level)
	var title := tr("%s  Lv %d") % [tr(def.name), level]
	if level >= int(def.maxLevel):
		title += tr("  (max)")
	elif int(planned.level) > level:
		title += tr("  (→ %d queued)") % int(planned.level)
	_panel_body.add_child(UI.with_card(UI.label(title, UI.HEADING_SIZE), _building_card(village, building, level)))
	var effect := _effect_text(village, building, level)
	if effect != "":
		_panel_body.add_child(UI.label(effect, UI.SMALL_SIZE, UI.MUTED))
	var target := int(planned.level) + 1
	if target <= int(def.maxLevel):
		_build_row(village, _plot, building, target, (tr("Build") if level == 0 and int(planned.level) == 0 else tr("Upgrade")) + tr(" → Lv %d") % target, "", false)
	if building == Rules.HALL and Game.is_mine(village) and not _renaming and Game.my_villages().size() < 2:
		var pen := UI.button(tr("Rename"), func() -> void:
			_renaming = true
			_rebuild_panel())
		pen.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
		_panel_body.add_child(pen)
	if building == "market" and level > 0:
		_market_section(village, level)
	if building == "heroes_hall" and level > 0:
		_generals_section(village)
	if building == "blacksmith" and level > 0:
		_smithy_section(village, level)
	if building == GarrisonRules.GARRISON and level > 0:
		_garrison_section(village)
	if def.get("deities") != null and level > 0:
		_shrine_section(village, holds, def, level)
	_demolish_row(village, building, level)
	if building == Rules.HALL:
		_abandon_row(village)


## The Blacksmith (data/smithing.json): what is being forged, and a unit's
## lines (attack, defense, health, speed), each with its level, the next
## level's cost and time, and a button to forge it.
func _smithy_section(village: Dictionary, level: int) -> void:
	var village_id := int(village.id)
	var rules: Dictionary = Game.data.smithing
	var member := Game.my_member()
	var smithing: Dictionary = member.get("smithing", {}) if member.get("smithing") is Dictionary else {}
	var work: Variant = member.get("smithWork")
	_panel_body.add_child(UI.with_info(UI.label(tr("Forging"), UI.HEADING_SIZE),
		tr("The Blacksmith improves one kind of unit at a time: each line has %d levels of +%d%%, for all your villages and armies. Level 2 needs a Blacksmith of level %d, level 3 one of level %d. A higher Blacksmith forges faster, and each other Blacksmith of yours makes every improvement %d%% quicker still. While it works, up to %d more improvements can wait in a queue, paid when queued; one taken off gets its cost back.") % [
			int(rules.levels), roundi(float(rules.perLevel) * 100.0), int(rules.smithyLevels[1]), int(rules.smithyLevels[2]), roundi((1.0 - float(rules.otherSmithy)) * 100.0), int(rules.queueMax)]))
	# The forge god's blessing, or how to earn it.
	var forge_rules: Dictionary = Game.data.events.blessings
	if Game.world.get("blessings", {}).get("forge") != null:
		_panel_body.add_child(UI.label(tr("Blessed by the forge god: forging costs %d%% and takes %d%% as long, for everyone.") % [
			roundi(float(forge_rules.forge.costFactor) * 100.0), roundi(float(forge_rules.forge.timeFactor) * 100.0)], UI.SMALL_SIZE, UI.GOOD))
	else:
		_panel_body.add_child(UI.with_info(UI.label(tr("The forge god watches"), UI.SMALL_SIZE, UI.MUTED),
			tr("Forge any unit to the last level of every line and the forge god blesses the world: forging costs %d%% and takes %d%% as long, for everyone. The North hates you +%d%% the more for good.") % [
				roundi(float(forge_rules.forge.costFactor) * 100.0), roundi(float(forge_rules.forge.timeFactor) * 100.0), roundi(float(forge_rules.northHatred) * 100.0)]))
	if work is Dictionary:
		var done_at := TimeUtil.parse_iso(work.completesAt)
		var busy := UI.label("", UI.SMALL_SIZE, UI.ACCENT)
		_panel_body.add_child(busy)
		var what := tr("%s, %s %d") % [tr(Game.data.units.units.get(work.unit, {}).get("name", work.unit)), tr(rules.lines[work.line].name), int(work.level)]
		_tick(busy, func() -> String: return tr("Forging %s · %s") % [what, TimeUtil.format_duration(done_at - Game.server_now())])
	var queue: Array = member.get("smithQueue", []) if member.get("smithQueue") is Array else []
	for i in queue.size():
		var job: Dictionary = queue[i]
		var row := UI.hbox(8)
		var label := UI.label(tr("%d. %s, %s %d") % [i + 1, tr(Game.data.units.units.get(job.unit, {}).get("name", job.unit)), tr(rules.lines[job.line].name), int(job.level)], UI.SMALL_SIZE)
		label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(label)
		var index := i
		row.add_child(UI.button(tr("Take off"), func() -> void: _cancel_smithing(index)))
		_panel_body.add_child(row)
	var queue_full := queue.size() >= int(rules.queueMax)
	var clan: Variant = member.get("clan")
	var units: Array = Game.data.units.units.keys().filter(func(u: String) -> bool:
		var def: Dictionary = Game.data.units.units[u]
		return (def.get("clan") == null or def.get("clan") == clan) and not SmithingRules.smith_lines(Game.data, u).is_empty())
	if not _smith_unit in units:
		_smith_unit = units[0]
	var picker := UI.options(units.map(func(u: String) -> String: return tr(Game.data.units.units[u].name)), units.find(_smith_unit))
	picker.item_selected.connect(func(i: int) -> void:
		_smith_unit = units[i]
		_rebuild_panel())
	_panel_body.add_child(picker)
	var unit := _smith_unit
	var def: Dictionary = Game.data.units.units[unit]
	var effects: Dictionary = _building_def("blacksmith").get("effects", {})
	var factor := maxf(0.1, 1.0 + float(village.get("bonuses", {}).get("smithTime", 0.0)) + float(effects.get("smithTime", 0.0)) * level)
	# Each other Blacksmith of the player's forges alongside.
	var others := Game.my_villages().filter(func(v: Dictionary) -> bool: return int(v.id) != village_id and v.get("ruin") == null and int(v.get("levels", {}).get("blacksmith", 0)) >= 1).size()
	factor *= pow(float(rules.otherSmithy), others)
	# What its blows carry already (battle.json afflictions).
	for own in def.get("inflicts", []):
		_panel_body.add_child(UI.label(tr("Its blows set the foe burning already") if own == "burn" else tr("Its blows poison already"), UI.SMALL_SIZE, UI.MUTED))
	for line in SmithingRules.smith_lines(Game.data, unit):
		var have_level := int(smithing.get(unit, {}).get(line, 0))
		# The next level counts those being forged or queued.
		var next := have_level + 1
		for job in ([work] if work is Dictionary else []) + queue:
			if job.unit == unit and job.line == line:
				next = maxi(next, int(job.level) + 1)
		var levels := SmithingRules.line_levels(Game.data, line)
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var share := roundi(have_level * float(rules.perLevel) * 100.0)
		var heading := tr(rules.lines[line].name)
		if SmithingRules.is_affliction(line):
			heading = ("✓ " if have_level > 0 else "") + heading
		else:
			heading = tr("%s  %d/%d") % [heading, have_level, levels] + (tr(" (+%d%%)") % share if share > 0 else "")
		info.add_child(UI.label(heading))
		var row := UI.hbox(8)
		row.add_child(info)
		_panel_body.add_child(row)
		if SmithingRules.is_affliction(line) or next > levels:
			info.add_child(UI.label(tr(rules.lines[line].description), UI.SMALL_SIZE, UI.MUTED))
		if next > levels:
			continue
		var needs := SmithingRules.smithy_level_for(Game.data, line, next)
		if level < needs:
			info.add_child(UI.label(tr("Level %d needs a Blacksmith of level %d") % [next, needs] if levels > 1 else tr("Needs a Blacksmith of level %d") % needs, UI.SMALL_SIZE, UI.MUTED))
			continue
		var blessed: bool = Game.world.get("blessings", {}).get("forge") != null
		var cost := SmithingRules.smith_cost(Game.data, unit, line, next, blessed)
		var hours := SmithingRules.smith_hours(Game.data, unit, line, next, blessed)
		var seconds := hours * 3600.0 * factor / float(Game.world.speed)
		var cost_line := UI.rich("")
		info.add_child(cost_line)
		var forge := UI.button(tr("Queue") if work != null else tr("Forge"), func() -> void: _start_smithing(village_id, unit, line), "icon/build")
		forge.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(forge)
		_tick(cost_line, func() -> String:
			var home: Dictionary = Game.villages.get(village_id, village)
			var have := Ledger.amounts_at(home.resources, Game.server_now())
			forge.disabled = (work != null and queue_full) or not Ledger.can_afford(have, cost)
			var text := tr("%s · %s") % [UI.costs(cost, 30, have), TimeUtil.format_duration(seconds)]
			if next > have_level + 1:
				text = tr("Level %d · %s") % [next, text]
			return tr("%s  (the queue is full)") % text if work != null and queue_full else text)


func _start_smithing(village_id: int, unit: String, line: String) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/smith" % village_id, {"unit": unit, "line": line})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("done")
	Game.note_server_time(response.data.serverTime)
	var member := Game.my_member()
	if not member.is_empty():
		if response.data.smithWork != null:
			member.smithWork = response.data.smithWork
		if response.data.get("smithQueued") != null:
			var queue: Array = member.get("smithQueue", []) if member.get("smithQueue") is Array else []
			member.smithQueue = queue + [response.data.smithQueued]
	Game.update_village(response.data.village)
	_rebuild_panel()


func _cancel_smithing(index: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/worlds/%d/smith-queue/cancel" % Game.world_id(), {"index": index})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("done")
	Game.note_server_time(response.data.serverTime)
	var member := Game.my_member()
	if not member.is_empty():
		member.smithQueue = response.data.smithQueue
	_rebuild_panel()


## The Shrine's god: picked (a card each, what it gives at this level);
## once chosen, its blessing on all the player's villages, and the other
## gods to turn to, for Embers.
func _shrine_section(village: Dictionary, holds: Dictionary, def: Dictionary, level: int) -> void:
	var village_id := int(village.id)
	var gods: Dictionary = def.deities
	var chosen: Variant = holds.get("deity")
	var blessed: bool = chosen != null and gods.has(chosen)
	if blessed:
		var god: Dictionary = gods[chosen]
		_panel_body.add_child(UI.label(tr("Blessed by %s") % tr(god.name), UI.HEADING_SIZE))
		_panel_body.add_child(UI.label(tr(god.description), UI.SMALL_SIZE, UI.MUTED))
		var now_text := _god_effects(god.effects, level)
		var next_text := _god_effects(god.effects, level + 1) if level < int(def.maxLevel) else ""
		_panel_body.add_child(UI.label(tr("All your villages: %s") % now_text + (tr(" · at level %d: %s") % [level + 1, next_text] if next_text != "" else ""), UI.SMALL_SIZE, UI.ACCENT))
	if not Game.commands(village):
		return
	var cost := int(def.get("switchEmbers", 0)) if blessed else 0
	var heading := tr("Turn to another god") if blessed else tr("Choose its god")
	var why := tr("Its blessing reaches all your villages and grows with every level of the Shrine. Turning to another god later takes %d Svarog's Ember.") % int(def.get("switchEmbers", 0))
	_panel_body.add_child(UI.with_info(UI.label(heading, UI.SMALL_SIZE, UI.MUTED) if blessed else UI.label(heading, UI.HEADING_SIZE), why))
	for id in gods:
		if blessed and String(id) == String(chosen):
			continue
		var god: Dictionary = gods[id]
		var card := UI.card(6)
		var row := UI.hbox(10)
		card.add_child(row)
		var box := UI.vbox(2)
		box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(box)
		box.add_child(UI.label(tr(god.name)))
		box.add_child(UI.label(tr(god.description), UI.SMALL_SIZE, UI.MUTED))
		box.add_child(UI.label(tr("Now: %s · per level: %s") % [_god_effects(god.effects, level), _god_effects(god.effects, 1)], UI.SMALL_SIZE, UI.ACCENT))
		var deity := String(id)
		var pick: Button
		if cost > 0:
			var group := Game.my_embers()
			var price := UI.rich()
			price.text = UI.embers(cost, 22, group)
			price.fit_content = true
			price.autowrap_mode = TextServer.AUTOWRAP_OFF
			box.add_child(price)
			pick = UI.button(tr("Turn to"), func() -> void: _pick_deity(village_id, deity))
			pick.disabled = group < cost
		else:
			pick = UI.primary(tr("Choose"), func() -> void: _pick_deity(village_id, deity))
		pick.custom_minimum_size.x = 120
		pick.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(pick)
		_panel_body.add_child(card)


## "+4% production": a god's effects at a Shrine's `level`.
func _god_effects(effects: Dictionary, level: int) -> String:
	var scaled := {}
	for key in effects:
		scaled[key] = float(effects[key]) * level
	return HeroText.effects(scaled)


func _pick_deity(village_id: int, deity: String) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/deity" % village_id, {"deity": deity})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("done")
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)
	_sync_after_command()


## One building that can go up on the picked plot, as a card: its picture
## and name (tap the i for its sheet), what it costs and how long it takes,
## and Build; or what it still needs.
func _building_choice(village: Dictionary, building: String, on_walls: bool) -> Control:
	var village_id := int(village.id)
	var plot := _plot
	var def := _building_def(building)
	var card := UI.card(8)
	var row := UI.hbox(10)
	card.add_child(row)
	var art := Art.building_id(building, 1)
	if Art.has(art):
		row.add_child(UI.icon(art, 64))
	var box := UI.vbox(2)
	box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(box)
	box.add_child(UI.label(tr(def.name)))
	if on_walls:
		box.add_child(UI.label(WallText.tower_effect(Game.data, building, 0, float(Game.world.speed)), UI.SMALL_SIZE - 2, UI.MUTED))
	row.add_child(UI.info_card(_building_card(village, building, 0)))
	var missing := Rules.missing_requirement(Game.data, village, building)
	if not missing.is_empty():
		box.add_child(UI.label(tr("Needs %s level %d") % [tr(_building_def(missing[0]).name), missing[1]], UI.SMALL_SIZE, UI.ERROR))
		return card
	var hall := Rules.hall_level(village)
	var queue_full: bool = village.queue.size() >= Rules.queue_limit(Game.data, hall)
	var cost := Rules.level_cost(def, 1)
	var time := TimeUtil.format_duration(Rules.build_seconds(def, 1, float(Game.world.speed), Rules.hall_speedup(Game.data, hall) * ResearchRules.time_factor(village.get("bonuses", {}), "buildTime")))
	var cost_line := UI.rich()
	box.add_child(cost_line)
	# Can't be paid for (or queued) yet: an order to build it once it can.
	var later := UI.button(tr("Build when affordable"), func() -> void: _build_when_affordable(village_id, plot, building))
	later.visible = false
	later.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	box.add_child(later)
	var button := UI.primary(tr("Build"), func() -> void: _queue_build(village_id, plot, building))
	button.custom_minimum_size.x = 120
	button.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(button)
	var embers := int(def.get("embers", 0)) if def.get("embers") != null else 0
	_tick(cost_line, func() -> String:
		var home: Dictionary = Game.villages.get(village_id, village)
		var have := Ledger.amounts_at(home.resources, Game.server_now())
		var group := Game.my_embers()
		button.disabled = queue_full or not Ledger.can_afford(have, cost) or group < embers
		later.visible = button.disabled and group >= embers and not _build_waiting(home, plot)
		var price := UI.costs(cost, 22, have) + ("  " + UI.embers(embers, 22, group) if embers > 0 else "")
		return tr("%s · %s") % [price, time] + (tr("  (queue full)") if queue_full else ""))
	return card


func _market_section(village: Dictionary, level: int) -> void:
	var village_id := int(village.id)
	var connected := Rules.road_connected(Game.world, Game.roads, village)
	var market: Dictionary = Game.data.buildings.village.market
	var rate := Rules.market_rate(Game.data, level, connected, float(village.get("bonuses", {}).get("marketRate", 0.0)))
	_panel_body.add_child(UI.with_info(UI.label(tr("Trade"), UI.HEADING_SIZE),
		tr("Each other village joined to this one by roads (yours, or an ally's) makes trade %d%% better; no trade is ever better than %d%%.") % [
			roundi(float(market.perConnectedCity) * 100.0), roundi(float(market.maxRate) * 100.0)]))
	if connected > 0:
		_panel_body.add_child(UI.label(tr_n("%d village joined by roads: +%d%%", "%d villages joined by roads: +%d%%", connected) % [connected, roundi(connected * float(market.perConnectedCity) * 100.0)], UI.SMALL_SIZE, UI.GOOD))
	var kinds: Array = Ledger.KINDS
	var row := UI.hbox(8)
	var give := UI.options(kinds.map(func(kind: String) -> String: return UI.resource_name(kind)), kinds.find(_trade.give))
	give.item_selected.connect(func(i: int) -> void:
		_trade.give = kinds[i]
		_rebuild_panel())
	row.add_child(give)
	row.add_child(_number_field("trade:amount", int(_trade.amount), 1, 999999, func(n: int) -> void: _trade.amount = n))
	row.add_child(UI.label(tr("for"), UI.SMALL_SIZE))
	var get_ := UI.options(kinds.map(func(kind: String) -> String: return UI.resource_name(kind)), kinds.find(_trade.get))
	get_.item_selected.connect(func(i: int) -> void:
		_trade.get = kinds[i]
		_rebuild_panel())
	row.add_child(get_)
	_panel_body.add_child(row)
	var deal := UI.hbox(8)
	var summary := UI.label("", UI.SMALL_SIZE, UI.MUTED)
	summary.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	deal.add_child(summary)
	var button := UI.primary(tr("Trade"), func() -> void: _market_trade(village_id))
	deal.add_child(button)
	_panel_body.add_child(deal)
	_tick(summary, func() -> String:
		var got := floori(int(_trade.amount) * rate)
		var home: Dictionary = Game.villages.get(village_id, village)
		var have := float(Ledger.amounts_at(home.resources, Game.server_now()).get(_trade.give, 0))
		button.disabled = _trade.give == _trade.get or got < 1 or have < int(_trade.amount)
		return tr("You get %d %s (%d%% of what you give)") % [got, UI.resource_name(_trade.get), roundi(rate * 100.0)])

	# The bounty board trades between players: single player has none.
	if not Game.is_solo():
		_bounty_board(village, level)

	var hero := Game.my_hero()
	var spare: Array = hero.get("inventory", [])
	_panel_body.add_child(UI.label(tr("Sell spare gear"), UI.HEADING_SIZE))
	if spare.is_empty():
		_panel_body.add_child(UI.label(tr("Your hero carries no spare gear. Gear they wear must be taken off first."), UI.SMALL_SIZE, UI.MUTED))
		return
	var price: Dictionary = Game.data.buildings.village.market.gearValue
	for item in spare:
		var line := UI.hbox(8)
		var name := UI.label(tr(Game.data.heroes.items.get(item, {}).get("name", item)))
		name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		line.add_child(name)
		line.add_child(UI.button(tr("Sell"), func() -> void: _market_sell(village_id, item)))
		_panel_body.add_child(line)
	var worth := UI.rich()
	worth.text = tr("Each piece fetches %s") % UI.costs(price)
	_panel_body.add_child(worth)


## The Market's bounty board: every open bounty (yours to call off, others'
## to take from this village), and a new one put together in two steps.
func _bounty_board(village: Dictionary, level: int) -> void:
	var data := Game.data
	var village_id := int(village.id)
	var share := roundi(float(data.buildings.village.market.bounties.feeShare) * 100.0)
	var slots := Rules.bounty_slots(data, level)
	var most := Rules.bounty_most(data, level)
	var mine_here := Game.bounties.filter(func(b: Dictionary) -> bool: return int(b.villageId) == village_id)
	_panel_body.add_child(UI.with_info(UI.label(tr("Bounty board"), UI.HEADING_SIZE),
		tr("Offer resources, or gear from your hero's pack, for others; another player takes your bounty at once. What you offer, and a %d%% fee on the resources, leave your stores (and the pack) when you post it; when it is taken you get what you asked for, less %d%%. Called off, what you offered comes back; the fee does not.") % [share, share]))
	_panel_body.add_child(UI.label(tr("%d of %d open here · at most %d a side") % [mine_here.size(), slots, most], UI.SMALL_SIZE, UI.MUTED))
	for bounty in Game.bounties:
		var row := UI.hbox(8)
		var mine: bool = bounty.ownerAccountId != null and int(bounty.ownerAccountId) == Game.my_account_id()
		var words := UI.rich()
		words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var who := tr("Yours, from %s") % Game.village_name(int(bounty.villageId)) if mine else Game.village_name(int(bounty.villageId))
		words.text = tr("%s: offers %s for %s") % [who, _bounty_offer_text(bounty.offer, bounty.get("items", [])), UI.costs(_nonzero(bounty.want), 22)]
		row.add_child(words)
		var bounty_id := int(bounty.id)
		if mine:
			row.add_child(UI.button(tr("Call off"), func() -> void: _bounty_command("/v1/bounties/%d/cancel" % bounty_id, {})))
		else:
			var take := UI.button(tr("Take"), func() -> void: _bounty_command("/v1/bounties/%d/take" % bounty_id, {"villageId": village_id}))
			# Gear your hero already has can't be taken twice.
			var hero := Game.my_hero()
			var owned: Array = hero.get("inventory", []) + hero.get("gear", {}).values()
			var twice: bool = bounty.get("items", []).any(func(item: String) -> bool: return item in owned)
			take.disabled = twice or not Ledger.can_afford(Ledger.amounts_at(village.resources, Game.server_now()), bounty.want)
			if twice:
				take.tooltip_text = tr("Your hero has that gear already")
			row.add_child(take)
		_panel_body.add_child(row)
	if Game.bounties.is_empty():
		_panel_body.add_child(UI.label(tr("No bounties on the board."), UI.SMALL_SIZE, UI.MUTED))
	if mine_here.size() >= slots:
		return
	# A new bounty: first what you give, then what you want for it.
	var step := clampi(int(_bounty.step), 1, 3)
	var side: String = "offer" if step == 1 else "want"
	_panel_body.add_child(UI.label(tr("Post a bounty"), UI.HEADING_SIZE))
	_steps_row([tr("You give"), tr("You want"), tr("Confirm")], step, func(to: int) -> void:
		_bounty.step = to
		_rebuild_panel())
	for kind in Ledger.KINDS:
		# The last step only sums it up.
		if step == 3:
			continue
		# A resource you give can't also be one you want.
		if step == 2 and int(_bounty.offer[kind]) > 0:
			continue
		var row := UI.hbox(8)
		row.add_child(UI.icon("resource/%s" % kind, 36))
		var name := UI.label(UI.resource_name(kind), UI.SMALL_SIZE)
		name.custom_minimum_size.x = 90
		row.add_child(name)
		row.add_child(_number_field("bounty:%s:%s" % [side, kind], int(_bounty[side][kind]), 0, most, func(n: int) -> void: _bounty[side][kind] = n))
		_panel_body.add_child(row)
	# Gear from the hero's pack can be offered too (not what it wears).
	var pack: Array = Game.my_hero().get("inventory", [])
	if step == 1 and not pack.is_empty():
		_panel_body.add_child(UI.label(tr("Gear from your hero's pack"), UI.SMALL_SIZE, UI.MUTED))
		var counts := {}
		for item in pack:
			counts[item] = int(counts.get(item, 0)) + 1
		for item in counts:
			var def: Dictionary = data.heroes.items.get(item, {})
			var pick := CheckBox.new()
			pick.text = tr(String(def.get("name", item)))
			pick.add_theme_font_size_override("font_size", UI.SMALL_SIZE)
			pick.button_pressed = item in _bounty.items
			var chosen: String = item
			pick.toggled.connect(func(on: bool) -> void:
				if on and not chosen in _bounty.items:
					_bounty.items.append(chosen)
				elif not on:
					_bounty.items.erase(chosen)
				_rebuild_panel())
			_panel_body.add_child(UI.with_info(pick, HeroText.effects(def.get("effects", {}))))
	var total_line := UI.rich()
	_panel_body.add_child(total_line)
	var buttons := UI.hbox(8)
	if step > 1:
		buttons.add_child(UI.button(tr("Back"), func() -> void:
			_bounty.step = step - 1
			_rebuild_panel()))
	var go := UI.primary(tr("Next") if step < 3 else tr("Post bounty"), func() -> void:
		if step < 3:
			_bounty.step = step + 1
			_rebuild_panel()
		else:
			_post_bounty(village_id))
	go.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	buttons.add_child(go)
	_panel_body.add_child(buttons)
	# The total payment (what you give and the fee), and what you get, as typed.
	_tick(total_line, func() -> String:
		var offer: Dictionary = _bounty.offer
		var want: Dictionary = _bounty.want
		var fee := Rules.bounty_fee(data, offer)
		var pay := {}
		for kind in Ledger.KINDS:
			pay[kind] = int(offer[kind]) + int(fee[kind])
		var home: Dictionary = Game.villages.get(village_id, village)
		var afford := Ledger.can_afford(Ledger.amounts_at(home.resources, Game.server_now()), pay)
		var gives := _sum(offer)
		var wants := _sum(want)
		var items: Array = _bounty.items
		var text := tr("You pay %s (%s and a %d%% fee)") % [UI.costs(_nonzero(pay), 22), UI.costs(_nonzero(offer), 22), share] if gives > 0 else (tr("Type what you give.") if items.is_empty() else "")
		if not items.is_empty():
			text += ("\n" if text != "" else "") + tr("Gear offered: %s") % _gear_names(items)
		if gives > 0 and not afford:
			text += "\n" + tr("Not enough in the stores to cover it.")
		if step >= 2:
			text += "\n" + (tr("You get %s when it is taken") % UI.costs(_nonzero(Rules.bounty_return(data, want)), 22) if wants > 0 else tr("Type what you want for it."))
			go.disabled = (gives == 0 and items.is_empty()) or wants == 0 or not afford or gives > most or wants > most
		else:
			go.disabled = (gives == 0 and items.is_empty()) or not afford or gives > most
		return text)


## What a bounty offers: its resources and its gear.
func _bounty_offer_text(offer: Dictionary, items: Array) -> String:
	var parts := PackedStringArray()
	if _sum(offer) > 0:
		parts.append(UI.costs(_nonzero(offer), 22))
	if not items.is_empty():
		parts.append(_gear_names(items))
	return tr(" and ").join(parts)


func _post_bounty(village_id: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/bounties" % village_id, {"offer": _bounty.offer.duplicate(), "want": _bounty.want.duplicate(), "items": _bounty.items.duplicate()})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("coins")
	_bounty = {"step": 1, "offer": {"wood": 0, "stone": 0, "grain": 0, "iron": 0}, "want": {"wood": 0, "stone": 0, "grain": 0, "iron": 0}, "items": []}
	_forget_drafts(["bounty:"])
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)
	_refetch_world()


func _bounty_command(path: String, body: Dictionary) -> void:
	_status.text = ""
	var response := await Api.post_json(path, body)
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("coins")
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)
	_refetch_world()


func _market_trade(village_id: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/market/trade" % village_id, {"give": _trade.give, "get": _trade.get, "amount": int(_trade.amount)})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("coins")
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


func _market_sell(village_id: int, item: String) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/market/sell" % village_id, {"item": item})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("coins")
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


func _demolish_row(village: Dictionary, building: String, level: int) -> void:
	var def := _building_def(building)
	if level <= 0 or building == Rules.HALL or not def.get("kind") in ["center", "tower"]:
		return
	if village.queue.any(func(item: Dictionary) -> bool: return item.get("plot", "") == _plot):
		return
	var village_id := int(village.id)
	var plot := _plot
	var armed := _demolish_armed == "%d:%s" % [village_id, plot]
	var button := UI.button(tr("Sure? Tear it down") if armed else tr("Tear down"), func() -> void:
		if _demolish_armed != "%d:%s" % [village_id, plot]:
			_demolish_armed = "%d:%s" % [village_id, plot]
			_rebuild_panel()
			return
		_demolish_armed = ""
		_demolish(village_id, plot))
	button.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	_panel_body.add_child(button)
	if armed:
		var refund := Rules.refund(Game.data, building, level, float(Game.data.buildings.village.demolishRefund))
		var text := UI.rich()
		text.text = tr("Tap again to tear down the %s. You get back %s, as far as the stores hold it.") % [tr(def.name), UI.costs(refund)]
		_panel_body.add_child(text)


func _demolish(village_id: int, plot: String) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/demolish" % village_id, {"plot": plot})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("build")
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


func _abandon_row(village: Dictionary) -> void:
	var village_id := int(village.id)
	if village.get("refuge", false) or Game.my_villages().size() < 2:
		return
	var armed := _abandon_armed == village_id
	var button := UI.button(tr("Sure? Abandon %s") % village.name if armed else tr("Abandon this village"), func() -> void:
		if _abandon_armed != village_id:
			_abandon_armed = village_id
			_rebuild_panel()
			return
		_abandon_armed = 0
		_abandon(village_id), "icon/quit")
	button.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	_panel_body.add_child(button)
	if armed:
		var refund := Rules.village_refund(Game.data, village, float(Game.data.buildings.village.abandonRefund))
		var text := UI.rich()
		text.text = tr("Tap again to give it up for good. %s of what was built goes to the Holy City vault; its troops and your hero there move to your nearest village; what it has stored is lost. It must be quiet: no builds, training, caravans or armies under way.") % UI.costs(refund)
		_panel_body.add_child(text)


func _abandon(village_id: int) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/abandon" % village_id)
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("done")
	Game.set_world(response.data)
	var mine := Game.my_villages()
	if not mine.is_empty():
		Game.current_village_id = int(mine[0].id)
	_plot = Rules.HALL_PLOT
	_rebuild_panel()


## One "build `building` to `target` on `plot`" row with its cost, time
## and button.
func _build_row(village: Dictionary, plot: String, building: String, target: int, verb: String, note := "", named := true) -> void:
	var village_id := int(village.id)
	var def := _building_def(building)
	var hall := Rules.hall_level(village)
	var queue_full: bool = village.queue.size() >= Rules.queue_limit(Game.data, hall)
	var cost := Rules.level_cost(def, target)
	var seconds := Rules.build_seconds(def, target, float(Game.world.speed), Rules.hall_speedup(Game.data, hall) * ResearchRules.time_factor(village.get("bonuses", {}), "buildTime"))

	# The building's own sheet has its name on top: there the price stands
	# over one wide button. In a list, the name leads each row.
	var row: BoxContainer = UI.hbox() if named else UI.vbox(8)
	var info := UI.vbox(2)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	if named:
		info.add_child(UI.with_card(UI.label(tr("%s → Lv %d") % [tr(def.name), target]), _building_card(village, building, target - 1)))
	if note != "":
		info.add_child(UI.label(note, UI.SMALL_SIZE, UI.MUTED))
	var cost_line := UI.rich()
	info.add_child(cost_line)
	# Past the level research allows (sim/unlocks.ts): it says which.
	var capped := target > UnlockRules.level_cap(village.get("bonuses", {}))
	if capped:
		info.add_child(UI.label(tr("Level %d needs %s (research)") % [target, tr(UnlockRules.level_tech(Game.data, target))], UI.SMALL_SIZE, UI.ERROR))
	# Can't be paid for (or queued) yet: an order to build it once it can.
	var later := UI.button(tr("Build when affordable"), func() -> void: _build_when_affordable(village_id, plot, building))
	later.visible = false
	later.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	info.add_child(later)
	row.add_child(info)
	var button := UI.primary(verb, func() -> void: _queue_build(village_id, plot, building))
	button.custom_minimum_size.x = 160
	row.add_child(button)
	_panel_body.add_child(row)
	var time := TimeUtil.format_duration(seconds)
	var embers := int(def.get("embers", 0)) if def.get("embers") != null else 0
	_tick(cost_line, func() -> String:
		var home: Dictionary = Game.villages.get(village_id, village)
		var have := Ledger.amounts_at(home.resources, Game.server_now())
		var group := Game.my_embers()
		button.disabled = capped or queue_full or not Ledger.can_afford(have, cost) or group < embers
		later.visible = button.disabled and not capped and group >= embers and not _build_waiting(home, plot)
		var price := UI.costs(cost, 30, have) + ("  " + UI.embers(embers, 30, group) if embers > 0 else "")
		return tr("%s · %s") % [price, time] + (tr("  (queue full)") if queue_full else ""))


## What a building does at its level, and at the next one (nothing about a
## next level once it stands at its last).
func _effect_text(village: Dictionary, building: String, level: int) -> String:
	var def := _building_def(building)
	var speed := float(Game.world.speed)
	var top := level >= int(def.maxLevel)
	if def.has("production"):
		var resource: String = def.production.resource
		var now := roundi(TimeUtil.per_real_hour(Rules.field_production(def, level, speed)))
		if top:
			return tr("%s +%d/h") % [UI.resource_name(resource), now]
		return tr("%s +%d/h → +%d/h") % [UI.resource_name(resource), now, roundi(TimeUtil.per_real_hour(Rules.field_production(def, level + 1, speed)))]
	if building == "heroes_hall":
		var text := GeneralText.hall_gives(Game.data, level)
		return text.left(1).to_upper() + text.substr(1) + (tr("; level %d: %s") % [level + 1, GeneralText.hall_gives(Game.data, level + 1)] if level < int(def.maxLevel) else "")
	if building == Rules.HALL:
		var total := int(Game.data.buildings.village.centerSlots)
		var text := tr("Slots %d/%d · queue %d") % [Rules.unlocked_slots(Game.data, level), total, Rules.queue_limit(Game.data, level)]
		if level < int(def.maxLevel):
			text += "\n" + tr("Lv %d: slots %d · queue %d · builds %d%% faster") % [level + 1,
				Rules.unlocked_slots(Game.data, level + 1), Rules.queue_limit(Game.data, level + 1),
				roundi((1.0 - Rules.hall_speedup(Game.data, level + 1)) * 100.0)]
		return text
	if def.get("kind") == "wall":
		return WallText.wall_effect(Game.data, level)
	if def.get("kind") == "tower":
		return WallText.tower_effect(Game.data, building, level, float(Game.world.speed))
	if def.has("capacityGrowth"):
		var base := float(Game.data.buildings.village.baseCapacity)
		var total := roundi(float(village.get("resources", {}).get("capacity", {}).get("wood", base)))
		return tr("Holds %d of each resource above the base; the village keeps %d in all") % [roundi(base * (pow(float(def.capacityGrowth), level) - 1.0)), total]
	if def.has("grainCapacityGrowth"):
		var base_grain := float(Game.data.buildings.village.baseCapacity)
		var grain_total := roundi(float(village.get("resources", {}).get("capacity", {}).get("grain", base_grain)))
		return tr("Holds %d grain above the base; the village keeps %d grain in all") % [roundi(base_grain * (pow(float(def.grainCapacityGrowth), level) - 1.0)), grain_total]
	if def.has("research"):
		var research: Dictionary = def.research
		var per_hour := func(l: int) -> int: return roundi(TimeUtil.per_real_hour(float(research.basePerHour) * pow(float(research.growth), l - 1) * speed)) if l > 0 else 0
		if top:
			return tr("Research +%d/h") % per_hour.call(level)
		return tr("Research +%d/h now, +%d/h at level %d") % [per_hour.call(level), per_hour.call(level + 1), level + 1]
	if building == "market":
		if top:
			return tr("Trades at %d%%") % roundi(Rules.market_rate(Game.data, level) * 100.0)
		return tr("Trades at %d%% now, %d%% at level %d") % [roundi(Rules.market_rate(Game.data, level) * 100.0), roundi(Rules.market_rate(Game.data, level + 1) * 100.0), level + 1]
	if building == GarrisonRules.GARRISON:
		var now_count := _units_total(GarrisonRules.militia_at(Game.data, level))
		if top:
			return tr("Keeps %d militia") % now_count
		return tr("Keeps %d militia now, %d at level %d") % [now_count, _units_total(GarrisonRules.militia_at(Game.data, level + 1)), level + 1]
	if def.get("defenders") is Dictionary:
		var only := func(l: int) -> Dictionary:
			var all := GarrisonRules.defenders_wanted(Game.data, {GarrisonRules.GARRISON: 1, building: l})
			var out := {}
			for unit in def.defenders:
				out[unit] = int(all.get(unit, 0))
			return out
		if top:
			return tr("Keeps %s") % ArmyText.units_text(only.call(level), Game.data.units.units)
		return tr("Keeps %s now, %s at level %d") % [ArmyText.units_text(only.call(level), Game.data.units.units) if level > 0 else tr("none"), ArmyText.units_text(only.call(level + 1), Game.data.units.units), level + 1]
	var effects: Dictionary = def.get("effects", {}) if def.get("effects") != null else {}
	for key in ["garrison.attack", "garrison.defense", "garrison.muster"]:
		if effects.has(key):
			var what: String = {"garrison.attack": tr("Those defending the village strike %d%% harder"), "garrison.defense": tr("The Garrison's defenders turn %d%% more aside"), "garrison.muster": tr("%d%% more of the fallen muster back each hour")}[key]
			var now_pct := roundi(float(effects[key]) * level * 100.0)
			if top:
				return what % now_pct
			return (what % now_pct) + tr(" (%d%% at level %d)") % [roundi(float(effects[key]) * (level + 1) * 100.0), level + 1]
	if effects.has("hospital"):
		return tr("%d%% of the garrison's fallen get up again when it holds the village") % roundi(float(effects.hospital) * level * 100.0)
	for key in effects:
		if String(key).begins_with("production."):
			var kind := String(key).trim_prefix("production.")
			if top:
				return tr("%s +%d%%") % [UI.resource_name(kind), roundi(float(effects[key]) * level * 100.0)]
			return tr("%s +%d%% now, +%d%% at level %d") % [UI.resource_name(kind), roundi(float(effects[key]) * level * 100.0), roundi(float(effects[key]) * (level + 1) * 100.0), level + 1]
	return ""


## Whether a build-when-affordable order already waits for this plot.
func _build_waiting(village: Dictionary, plot: String) -> bool:
	return Game.orders_of(int(village.id), "build").any(func(o: Dictionary) -> bool: return o.get("plot") == plot)


## An order to build it once the village can pay and its queue has room.
func _build_when_affordable(village_id: int, plot: String, building: String) -> void:
	_status.text = ""
	var spec := {"kind": "build", "plot": plot}
	if building != "":
		spec.building = building
	var response := await Api.post_json("/v1/villages/%d/orders" % village_id, spec)
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	_toast(tr("It will be built once it can be paid for"))
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)
	_sync_after_command()


func _queue_build(village_id: int, plot: String, building: String) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/villages/%d/build" % village_id, {"plot": plot, "building": building})
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("build")
	_toast(tr("%s queued") % tr(_building_def(building).name) if building != "" else tr("Queued"))
	Game.note_server_time(response.data.serverTime)
	Game.update_village(response.data.village)


# --- The tech tree ------------------------------------------------------------


## Opens the group's tech tree full screen, on the branch of the player's goal.
func _open_tech_tree() -> void:
	var goal: Variant = Game.my_member().get("researchGoal")
	if goal != null and Game.data.research.techs.has(goal):
		_tree_branch = String(Game.data.research.techs[goal].branch)
	_tree_tech = ""
	_set_view("research")


## The tree's state for this player (ResearchText.tree_state).
func _tree_state() -> Dictionary:
	var academy := 0
	for village in Game.villages.values():
		if village.get("ownerAccountId") != null and village.get("ruin") == null:
			academy = maxi(academy, int(village.get("levels", {}).get("academy", 0)))
	return ResearchText.tree_state(Game.data, Game.research, Game.research_goals(), Game.my_account_id(), Game.research_embers, academy, Game.scrolls(), int(Game.bridge.get("stage", 0)))


## The tech tree's sheet: back to the village, the branches, and the picked
## tech (or, with none picked, the player's goal and share).
func _research_screen_panel() -> void:
	var top := UI.hbox(8)
	top.add_child(UI.button(tr("Village"), func() -> void:
		_tree_tech = ""
		_set_view("village"), "icon/village"))
	var title := UI.label(tr("Tech tree"), UI.HEADING_SIZE)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	top.add_child(title)
	_panel_body.add_child(top)
	var branches: Array = []
	for branch in Game.data.research.branches:
		branches.append([branch, tr(Game.data.research.branches[branch])])
	_panel_body.add_child(UI.tabs(branches, _tree_branch, func(key: String) -> void:
		_tree_branch = key
		_tree_tech = ""
		_tree_scroll.scroll_vertical = 0
		_rebuild_panel()))
	var state := _tree_state()
	state["selected"] = _tree_tech
	_tech_tree.show_tree(Game.data, _tree_branch, state)
	if _tree_tech == "" or not Game.data.research.techs.has(_tree_tech):
		_research_goal_summary()
		_research_share_row()
		_panel_body.add_child(UI.label(tr("Tap a tech to see it, make it your goal or give it Svarog's Embers."), UI.SMALL_SIZE, UI.MUTED))
		return
	_tech_details(_tree_tech, state)


## One tech: what it does, what it needs and costs, who aims at it, its
## Embers, and the goal button.
func _tech_details(tech: String, state: Dictionary) -> void:
	var def: Dictionary = Game.data.research.techs[tech]
	var known: bool = state.done.has(tech)
	var current: Dictionary = state.current
	_panel_body.add_child(UI.label(("✓ " if known else "") + tr(def.name), UI.HEADING_SIZE))
	_panel_body.add_child(UI.label(tr(def.description), UI.SMALL_SIZE))
	if known:
		_panel_body.add_child(UI.label(tr("The group knows it."), UI.SMALL_SIZE, UI.GOOD))
		return
	if not current.is_empty() and current.tech == tech:
		_panel_body.add_child(UI.label(tr("Being gathered for: see the Academy") if current.status == "funding" else tr("Being researched"), UI.SMALL_SIZE, UI.ACCENT))
	# What it needs, and what it costs.
	var needs := PackedStringArray()
	for required in def.requires:
		needs.append(("✓ " if state.done.has(required) else "") + tr(Game.data.research.techs[required].name))
	var lines := PackedStringArray([tr("Academy %d") % int(def.academyLevel)])
	if not needs.is_empty():
		lines.append(tr("needs %s") % ", ".join(needs))
	var scroll: Variant = def.get("requiresScroll")
	if scroll != null:
		lines.append(tr("needs the %s scroll") % tr(Game.data.lore.scrolls.get(scroll, {}).get("name", scroll)))
	if def.get("bridgeStages") != null:
		lines.append(tr("opens with %d bridge stages") % int(def.bridgeStages))
	_panel_body.add_child(UI.label(" · ".join(lines), UI.SMALL_SIZE, UI.MUTED))
	var players: int = Game.world.get("members", []).size()
	_panel_body.add_child(UI.rich(tr("%s · %d research · %s") % [UI.costs(def.cost), ResearchRules.research_cost(Game.data, tech, maxi(1, players)), TimeUtil.format_duration(float(def.seconds) / float(Game.world.speed))]))
	# Who aims at it.
	var team: Array = state.team.get(tech, [])
	if not team.is_empty():
		_panel_body.add_child(UI.label(tr("The goal of %s too") % ", ".join(team), UI.SMALL_SIZE, HexMap.ALLY_COLOR))
	# Its Svarog's Embers: given ahead into its slots.
	var wanted := int(def.get("embers", 0)) if def.get("embers") != null else 0
	if wanted > 0:
		var given := int(state.embers.get(tech, 0))
		var row := UI.hbox(8)
		var words := UI.label(tr("Svarog's Embers given: %d of %d") % [given, wanted], UI.SMALL_SIZE)
		words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(UI.icon("resource/ember", 32))
		row.add_child(words)
		if given < wanted:
			var give := UI.button(tr("Give one (you have %d)") % Game.my_embers(), func() -> void: _give_research_ember(tech), "resource/ember")
			give.disabled = Game.my_embers() < 1
			row.add_child(give)
		_panel_body.add_child(row)
	# The goal: this, or another.
	var mine: String = state.goal
	if mine == tech:
		var path: Array = state.path
		_panel_body.add_child(UI.label(tr("Your goal: %d techs on the way") % path.size(), UI.SMALL_SIZE, UiTheme.MADDER))
		_panel_body.add_child(UI.button(tr("Clear my goal"), func() -> void: _set_research_goal(null)))
	else:
		var steps := ResearchRules.path(Game.data, tech, state.done).size()
		_panel_body.add_child(UI.primary(tr("Make it my goal (%d techs on the way)") % steps, func() -> void: _set_research_goal(tech), "icon/research"))


## The player's goal, and the road to it.
func _research_goal_summary() -> void:
	var state := _tree_state()
	var mine: String = state.goal
	if mine == "":
		_panel_body.add_child(UI.label(tr("You have no research goal: pick one in the tech tree."), UI.SMALL_SIZE, UI.MUTED))
		return
	var path: Array = state.path
	var names := PackedStringArray()
	for tech in path:
		names.append(tr(Game.data.research.techs[tech].name))
	_panel_body.add_child(UI.label(tr("Your goal: %s") % tr(Game.data.research.techs[mine].name), UI.SMALL_SIZE, UiTheme.MADDER))
	if not names.is_empty():
		_panel_body.add_child(UI.label(tr("On the way: %s") % ", ".join(names), UI.SMALL_SIZE, UI.MUTED))


## The share of the player's production given to research.
func _research_share_row() -> void:
	var rules: Dictionary = Game.data.research.get("share", {"max": 50, "step": 5})
	var labels: Array = []
	var step := int(rules.step)
	for v in range(0, int(rules.max) + 1, step):
		labels.append("%d%%" % v)
	var share := int(Game.my_member().get("researchShare", 0))
	var row := UI.hbox(8)
	var words := UI.with_info(UI.label(tr("Production given to research"), UI.SMALL_SIZE),
		tr("That share of what every village of yours makes, of every resource, goes to what the tech under way still needs, every game hour: never more than it needs."))
	words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(words)
	var pick := UI.options(labels, share / step)
	pick.item_selected.connect(func(i: int) -> void: _set_research_share(i * step))
	row.add_child(pick)
	_panel_body.add_child(row)


func _set_research_goal(tech: Variant) -> void:
	await _research_call(HTTPClient.METHOD_PUT, "goal", {"tech": tech})


func _set_research_share(share: int) -> void:
	await _research_call(HTTPClient.METHOD_PUT, "share", {"share": share})


func _give_research_ember(tech: String) -> void:
	await _research_call(HTTPClient.METHOD_POST, "embers", {"tech": tech})


func _research_call(method: int, what: String, body: Dictionary) -> void:
	_status.text = ""
	var response := await Api.request(method, "/v1/worlds/%d/research/%s" % [Game.world_id(), what], body)
	if not response.ok:
		_status.text = response.error
		Sound.effect("error")
		return
	Sound.effect("done")
	Game.set_world(response.data)
	_rebuild_panel()


func _units_total(units: Dictionary) -> int:
	var n := 0
	for unit in units:
		n += int(units[unit])
	return n


## The Garrison (buildings.json garrison): its defenders now and in full,
## how they muster, and its modules, each with its own level.
func _garrison_section(village: Dictionary) -> void:
	var rules: Dictionary = Game.data.buildings.garrison
	var levels: Dictionary = village.get("levels", {})
	var wanted := GarrisonRules.defenders_wanted(Game.data, levels)
	var have: Dictionary = village.get("defenders", {}) if village.get("defenders") is Dictionary else {}
	_panel_body.add_child(UI.with_info(UI.label(tr("Defenders: %d / %d") % [_units_total(have), _units_total(wanted)], UI.HEADING_SIZE),
		tr("The Garrison's defenders never leave the village and take no army slots. They fight its battles beside its garrison, in the defensive stance, and break with it. While the village has grain, %d of the fallen come back every game hour (%d%% of the full number, at least one); each defender eats %s grain an hour. Militia are the weakest troops there are: slingers reach only the enemy's front line.") % [
			GarrisonRules.muster_count(Game.data, wanted, levels), roundi(float(rules.musterShare) * 100.0), str(rules.upkeepPerDefender)]))
	_panel_body.add_child(UI.label(ArmyText.units_text(have, Game.data.units.units) if _units_total(have) > 0 else tr("None yet: they muster hour by hour."), UI.SMALL_SIZE, UI.MUTED))
	_panel_body.add_child(UI.label(tr("Modules"), UI.HEADING_SIZE))
	for module in GarrisonRules.modules(Game.data):
		var plot := GarrisonRules.module_plot(module)
		var def := _building_def(module)
		var at := int(village.plots.get(plot, {}).get("level", 0))
		var planned := maxi(at, int(Rules.planned_plot(village, plot).level))
		var effect := _effect_text(village, module, at)
		if planned >= int(def.maxLevel):
			_panel_body.add_child(UI.label(tr("%s  Lv %d  (max)") % [tr(def.name), at], UI.SMALL_SIZE))
			if effect != "":
				_panel_body.add_child(UI.label(effect, UI.SMALL_SIZE, UI.MUTED))
			continue
		_build_row(village, plot, module, planned + 1, tr("Build") if planned == 0 else tr("Upgrade"), effect)
