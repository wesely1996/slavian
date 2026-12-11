extends "res://scripts/screens/game_screen_logistics.gd"
## The in-world screen, the hero's part: its sheet, skills, gear and quests.

## Where your hero is, seen from a village, with the way to its panel.
func _hero_line(village_id: int) -> void:
	var hero := Game.my_hero()
	if hero.is_empty():
		return
	var row := UI.hbox()
	var text := UI.label("", UI.SMALL_SIZE, UI.MUTED)
	text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(text)
	var open := UI.button(tr("Hero"), func() -> void:
		_panel_mode = "hero"
		_rebuild_panel())
	open.custom_minimum_size.x = 120
	row.add_child(open)
	_panel_body.add_child(row)
	_tick(text, func() -> String: return HeroText.whereabouts(hero, village_id, Game.village_name(hero.villageId), Game.server_now()))


## Your hero: level, skills, gear and journeys.
func _hero_panel() -> void:
	var hero := Game.my_hero()
	if hero.is_empty():
		return
	var top := UI.hbox()
	var title := UI.label(tr("%s  Lv %d") % [hero.name, int(hero.level)], UI.HEADING_SIZE)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	top.add_child(title)
	_panel_body.add_child(top)
	var kind: Variant = hero.get("kind")
	var face := "hero/%s" % kind if kind != null and Art.has("hero/%s" % kind) else "ui/hero"
	_side_tabs("hero", [["about", face, tr("Your hero"), _hero_about.bind(hero)],
		["quests", "site/kurgan", tr("Quests"), _quest_section.bind(hero)],
		["stats", "icon/troops", tr("Stats"), _hero_stats.bind(hero)],
		["skills", "icon/research", tr("Skills"), _hero_skills.bind(hero)],
		["gear", "resource/iron", tr("Gear"), _hero_gear.bind(hero)],
		["journey", "icon/map", tr("Send to"), _hero_journey.bind(hero)]])


## Who it is: the portrait, the roster hero's strengths and traits, where
## it is and how far to the next level.
func _hero_about(hero: Dictionary) -> void:
	var kind: Variant = hero.get("kind")
	if not HeroText.roster(Game.data, kind).is_empty():
		var card := UI.hbox(14)
		var face := HeroText.portrait(kind, 104.0)
		face.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
		card.add_child(face)
		var about := UI.vbox(4)
		about.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		about.add_child(UI.label(tr(HeroText.roster(Game.data, kind).title), 0, UI.ACCENT))
		about.add_child(UI.label(tr("In all your villages: %s") % HeroText.effects(HeroText.roster(Game.data, kind).effects), UI.SMALL_SIZE))
		for line in HeroText.roster_traits(Game.data, kind):
			about.add_child(UI.label(line, UI.SMALL_SIZE, UI.MUTED))
		card.add_child(about)
		_panel_body.add_child(card)
	var status := UI.label("", UI.SMALL_SIZE)
	_panel_body.add_child(status)
	_tick(status, func() -> String: return HeroText.whereabouts(hero, -1, Game.village_name(hero.villageId), Game.server_now()))
	var xp_text := tr("XP %d / %d") % [int(hero.xp), int(hero.xpToNext)] if hero.xpToNext != null else tr("Highest level")
	_panel_body.add_child(UI.with_info(UI.label(xp_text, UI.SMALL_SIZE, UI.MUTED), tr("XP comes from enemies slain while leading a garrison.")))
	if hero.xpToNext != null:
		var xp_bar := _gauge(UI.ACCENT)
		xp_bar.value = clampf(float(hero.xp) / maxf(1.0, float(hero.xpToNext)), 0.0, 1.0)
		_panel_body.add_child(xp_bar)
	if int(hero.skillPoints) > 0:
		var spend := UI.primary(tr_n("Spend %d skill point", "Spend %d skill points", int(hero.skillPoints)) % int(hero.skillPoints), func() -> void:
			_side["hero"] = "skills"
			_scroll.scroll_vertical = 0
			_rebuild_panel(), "icon/research")
		_panel_body.add_child(spend)
	var effects := HeroText.effects(hero.bonuses)
	if effects != "":
		_panel_body.add_child(UI.label(tr("Adds to the troops it leads: %s") % effects, UI.SMALL_SIZE, UI.MUTED))
	var realm := HeroText.effects(hero.get("realmBonuses", {}))
	if realm != "":
		_panel_body.add_child(UI.label(tr("Adds in all your lands: %s") % realm, UI.SMALL_SIZE, UI.MUTED))


## What the hero adds, and from where: its own gifts (in all your
## villages), its skills and its gear (where it stands), and the total.
func _hero_stats(hero: Dictionary) -> void:
	_panel_body.add_child(UI.with_info(UI.label(tr("Stats"), UI.HEADING_SIZE),
		tr("Its own gifts and its realm skills count in all your villages and armies; what its battle skills and gear add counts only where it stands, and for the army it leads.")))
	var xp_text := tr("XP %d / %d") % [int(hero.xp), int(hero.xpToNext)] if hero.xpToNext != null else tr("Highest level")
	_panel_body.add_child(UI.label(tr("Level %d · %s") % [int(hero.level), xp_text], UI.SMALL_SIZE, UI.MUTED))
	_panel_body.add_child(_champion_line("hero", int(hero.level)))
	for line in HeroText.base_stats(Game.data, hero, float(Game.world.speed)):
		_panel_body.add_child(UI.label(line, UI.SMALL_SIZE))
	var parts := HeroText.breakdown(Game.data, hero)
	if parts.is_empty():
		_panel_body.add_child(UI.label(tr("No bonuses yet."), UI.SMALL_SIZE, UI.MUTED))
		return
	var grid := GridContainer.new()
	grid.columns = 5
	grid.add_theme_constant_override("h_separation", 12)
	grid.add_theme_constant_override("v_separation", 6)
	for heading in [tr("Bonus"), tr("Own"), tr("Skills"), tr("Gear"), tr("Total")]:
		var head := UI.label(heading, UI.SMALL_SIZE, UI.MUTED)
		head.autowrap_mode = TextServer.AUTOWRAP_OFF
		head.horizontal_alignment = HORIZONTAL_ALIGNMENT_LEFT if heading == tr("Bonus") else HORIZONTAL_ALIGNMENT_RIGHT
		grid.add_child(head)
	for key in parts:
		var name := UI.label(HeroText.effect_name(key), UI.SMALL_SIZE)
		name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		grid.add_child(name)
		for column in 4:
			var value: float = parts[key][column]
			var cell := UI.label(HeroText.percent(value), UI.SMALL_SIZE,
				UiTheme.INK if column < 3 or is_zero_approx(value) else (UI.GOOD if HeroText.helps(key, value) else UI.ERROR))
			cell.autowrap_mode = TextServer.AUTOWRAP_OFF
			cell.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
			grid.add_child(cell)
	_panel_body.add_child(grid)


## The skill tree, a branch to a page on a phone.
func _hero_skills(hero: Dictionary) -> void:
	var data: Dictionary = Game.data.heroes
	_hero_legend(hero)
	var skill_word := tr_n("skill point", "skill points", int(hero.skillPoints))
	_panel_body.add_child(UI.label(tr("%d %s to spend") % [int(hero.skillPoints), skill_word], UI.SMALL_SIZE, UI.MUTED))
	_paged("hero skills", data.branches.keys(), 1, func(branch: String) -> void:
		_panel_body.add_child(UI.label(tr(data.branches[branch]), UI.HEADING_SIZE))
		for skill in data.skills:
			var def: Dictionary = data.skills[skill]
			if def.branch != branch:
				continue
			var rank := int(hero.skills.get(skill, 0))
			var card := UI.card(10)
			var row := UI.hbox()
			card.add_child(row)
			var info := UI.vbox(2)
			info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			var head := UI.hbox(10)
			var name := UI.label(tr(def.name))
			name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			head.add_child(name)
			# Battle skills count for the troops it leads; realm skills everywhere.
			var realm: bool = def.get("scope", "battle") == "realm"
			var scope := UI.label(tr("Realm") if realm else tr("Battle"), UI.SMALL_SIZE - 2, UI.GOOD if realm else UI.ACCENT)
			scope.tooltip_text = tr("Counts for all your villages and armies") if realm else tr("Counts for the army or garrison the hero leads")
			head.add_child(scope)
			# Its ranks as pips: filled for those learned.
			var pips := UI.label("●".repeat(rank) + "○".repeat(maxi(0, int(def.maxRank) - rank)), UI.SMALL_SIZE, UI.ACCENT if rank > 0 else UI.MUTED)
			pips.autowrap_mode = TextServer.AUTOWRAP_OFF
			pips.tooltip_text = tr("%d of %d") % [rank, int(def.maxRank)]
			head.add_child(pips)
			info.add_child(head)
			info.add_child(UI.label(tr(def.description), UI.SMALL_SIZE, UI.MUTED))
			row.add_child(info)
			if rank < int(def.maxRank) and int(hero.skillPoints) > 0:
				var learn := UI.primary("+", func() -> void: _hero_action("skills", {"skill": skill}))
				learn.custom_minimum_size.x = 80
				learn.size_flags_vertical = Control.SIZE_SHRINK_CENTER
				row.add_child(learn)
			_panel_body.add_child(card))


## The hero's apotheosis (data/heroes.json legends): the legend it became,
## or at the highest level the three to choose from, once.
func _hero_legend(hero: Dictionary) -> void:
	var legends: Dictionary = Game.data.heroes.get("legends", {})
	var chosen: Variant = hero.get("legend")
	if chosen != null and legends.has(chosen):
		var def: Dictionary = legends[chosen]
		_panel_body.add_child(UI.with_info(UI.label(tr("A legend: %s") % tr(def.name), UI.HEADING_SIZE, UI.ACCENT), tr(def.description)))
		_panel_body.add_child(UI.label(HeroText.effects(def.effects), UI.SMALL_SIZE, UI.GOOD))
		return
	if int(hero.level) < int(Game.data.heroes.maxLevel):
		return
	_panel_body.add_child(UI.with_info(UI.label(tr("Become a legend"), UI.HEADING_SIZE, UI.ACCENT), tr("At the highest level the hero becomes one of the legends of the old songs, once and for good.")))
	for legend in legends:
		var def: Dictionary = legends[legend]
		var card := UI.card(10)
		var row := UI.hbox()
		card.add_child(row)
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		info.add_child(UI.label(tr(def.name)))
		info.add_child(UI.label(tr(def.description), UI.SMALL_SIZE, UI.MUTED))
		row.add_child(info)
		var pick := UI.primary(tr("Choose"), func() -> void: _hero_action("legend", {"legend": legend}))
		pick.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(pick)
		_panel_body.add_child(card)


## What the hero wears, and what it carries to wear.
func _hero_gear(hero: Dictionary) -> void:
	var data: Dictionary = Game.data.heroes
	_panel_body.add_child(UI.label(tr("Gear"), UI.HEADING_SIZE))
	# What it wears: a card for each slot, two abreast.
	var slots := GridContainer.new()
	slots.columns = 2
	slots.add_theme_constant_override("h_separation", 8)
	slots.add_theme_constant_override("v_separation", 8)
	for slot in data.slots:
		var item: Variant = hero.gear.get(slot)
		var card := UI.card(8)
		card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var worn := UI.vbox(2)
		card.add_child(worn)
		worn.add_child(UI.label(tr(String(slot).capitalize()), UI.SMALL_SIZE - 2, UI.MUTED))
		worn.add_child(UI.label(tr(data.items[item].name) if item != null else tr("Empty"), UI.SMALL_SIZE, UiTheme.INK if item != null else UI.MUTED))
		if item != null:
			worn.add_child(UI.label(HeroText.effects(data.items[item].effects), UI.SMALL_SIZE - 2, UI.GOOD))
			var off := UI.button(tr("Take off"), func() -> void: _hero_action("unequip", {"slot": slot}))
			off.add_theme_font_size_override("font_size", UI.SMALL_SIZE)
			off.custom_minimum_size.y = 52
			worn.add_child(off)
		slots.add_child(card)
	_panel_body.add_child(slots)
	# Sets: what wearing all of one adds, and how much of it is worn.
	var wearing: Array = hero.gear.values()
	for set_id in data.get("sets", {}):
		var set_def: Dictionary = data.sets[set_id]
		var have: int = set_def.items.filter(func(it: String) -> bool: return it in wearing).size()
		if have > 0:
			_panel_body.add_child(UI.label(tr("%s set (%d of %d worn): %s") % [tr(set_def.get("name", set_id)), have, set_def.items.size(), HeroText.effects(set_def.effects)],
				UI.SMALL_SIZE, UI.GOOD if have == set_def.items.size() else UI.MUTED))
	if hero.inventory.is_empty():
		_panel_body.add_child(UI.with_info(UI.label(tr("No gear yet."), UI.SMALL_SIZE, UI.MUTED), tr("Beaten hordes sometimes leave gear behind for a hero who fought them.")))
	_paged("hero gear", hero.inventory, 4 if _roomy() else 2, func(item: String) -> void:
		var def: Dictionary = data.items[item]
		var card := UI.card(8)
		var row := UI.hbox()
		card.add_child(row)
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		info.add_child(UI.label(tr("%s (%s)") % [tr(def.name), def.slot]))
		info.add_child(UI.label(HeroText.effects(def.effects), UI.SMALL_SIZE, UI.MUTED))
		row.add_child(info)
		var wear := UI.primary(tr("Wear"), func() -> void: _hero_action("equip", {"item": item}))
		wear.custom_minimum_size.x = 120
		wear.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(wear)
		_panel_body.add_child(card))


## Send the hero to another of your villages, or rename it.
func _hero_journey(hero: Dictionary) -> void:
	var mine := Game.my_villages().filter(func(v: Dictionary) -> bool:
		return Game.is_mine(v) and (hero.villageId == null or int(hero.villageId) != int(v.id)))
	_panel_body.add_child(UI.label(tr("Send to"), UI.HEADING_SIZE))
	if mine.is_empty():
		_panel_body.add_child(UI.label(tr("Found another village to send the hero there."), UI.SMALL_SIZE, UI.MUTED))
	_paged("hero journey", mine, 6 if _roomy() else 3, func(village: Dictionary) -> void:
		var target := int(village.id)
		var go := UI.button(village.name, func() -> void: _hero_action("move", {"villageId": target}), Art.settlement_id(Rules.hall_level(village)))
		go.disabled = hero.status != "home"
		_panel_body.add_child(go))
	_panel_body.add_child(UI.label(tr("Name"), UI.HEADING_SIZE))
	var key := "hero:%d" % int(hero.accountId)
	var name_edit := _draft_field(key, tr("New name"), hero.name)
	_panel_body.add_child(name_edit)
	var rename := func(_text := "") -> void:
		if await _hero_action("rename", {"name": name_edit.text.strip_edges()}):
			_drafts.erase(key)
	name_edit.text_submitted.connect(rename)
	_panel_body.add_child(UI.button(tr("Rename"), rename))


## The quests the hero is offered, or the one it is on.
func _quest_section(hero: Dictionary) -> void:
	_panel_body.add_child(UI.with_info(UI.label(tr("Quests"), UI.HEADING_SIZE), tr("Two kinds: quests the hero rides out on alone, and quests it takes the army it leads on. New ones every few hours.")))
	var kinds: Dictionary = Game.data.get("quests", {}).get("kinds", {})
	if hero.status == "questing" and hero.get("quest") is Dictionary:
		var quest: Dictionary = hero.quest
		_panel_body.add_child(UI.label(tr(kinds.get(String(quest.kind), {}).get("name", "")), 0, UI.ACCENT))
		_panel_body.add_child(UI.label(HeroText.quest_description(Game.data, quest, _site_name(quest.get("siteId"))), UI.SMALL_SIZE, UI.MUTED))
		var back := UI.label("", UI.SMALL_SIZE)
		_panel_body.add_child(back)
		_tick(back, func() -> String: return tr("Back in %s") % TimeUtil.format_duration(TimeUtil.parse_iso(String(quest.returnsAt)) - Game.server_now()))
		# Called off: it turns for home where it is, and brings nothing back.
		if quest.get("cancelled", false) == true:
			_panel_body.add_child(UI.label(tr("Called off: coming home empty-handed."), UI.SMALL_SIZE, UI.MUTED))
		else:
			_panel_body.add_child(UI.with_info(UI.button(tr("Call off the quest"), func() -> void: _hero_action("quest/cancel", {})),
				tr("The hero turns for home where it is (as far back as it went, or from the place itself) and brings nothing back. Once on the way home, it can't be called off.")))
		return
	# The army quest it leads its army on: where, and how long it stands.
	if hero.get("armyQuest") is Dictionary:
		var on: Dictionary = hero.armyQuest
		_panel_body.add_child(UI.label(tr(HeroText.quest_def(Game.data, on).get("name", "")), 0, UI.ACCENT))
		_panel_body.add_child(UI.label(HeroText.quest_description(Game.data, on), UI.SMALL_SIZE, UI.MUTED))
		var left := UI.label("", UI.SMALL_SIZE)
		_panel_body.add_child(left)
		if on.get("endsAt") != null:
			_tick(left, func() -> String: return tr("At (%d, %d), gone in %s") % [int(on.q), int(on.r), TimeUtil.format_duration(TimeUtil.parse_iso(String(on.endsAt)) - Game.server_now())])
		var cell := Vector2i(int(on.q), int(on.r))
		_panel_body.add_child(UI.button(tr("Show on the map"), func() -> void: _go_to(cell), "icon/map"))
		return
	var offers: Array = hero.get("offers", [])
	var alone := offers.filter(func(o: Dictionary) -> bool: return not o.get("army", false))
	var with_army := offers.filter(func(o: Dictionary) -> bool: return o.get("army", false))
	var leading: bool = hero.status == "with_army"
	# Alone: at home, or leaving the army it leads for it.
	_panel_body.add_child(UI.with_info(UI.label(tr("Hero alone"), 0, UI.ACCENT),
		tr("The hero rides out on its own. The more likely a quest is to fail, the more it pays: 1.2 times for every 10% of risk. Failed, the hero comes home wounded with part of the reward.")))
	if alone.is_empty():
		_panel_body.add_child(UI.label(tr("No quests while the hero is away or wounded."), UI.SMALL_SIZE, UI.MUTED))
	else:
		if leading:
			_panel_body.add_child(UI.label(tr("Setting out alone, the hero leaves the army it leads."), UI.SMALL_SIZE, UI.MUTED))
		_paged("quests", alone, 3 if _roomy() else 1, func(offer: Dictionary) -> void: _quest_offer_card(hero, offer))
	# With the army it leads: sized to that army.
	_panel_body.add_child(UI.with_info(UI.label(tr("Hero army"), 0, UI.ACCENT),
		tr("Leading an army, the hero can take it on harder quests sized to that army: their place rises near the army, seen only by you, and the army marches on it at once. Clear it in time for XP and the spoils.")))
	if with_army.is_empty():
		var why := tr("Army quests come while the army the hero leads stands still.") if leading else tr("Send the hero to lead an army to be offered army quests.")
		_panel_body.add_child(UI.label(why, UI.SMALL_SIZE, UI.MUTED))
	else:
		_paged("army quests", with_army, 3 if _roomy() else 1, func(offer: Dictionary) -> void: _quest_offer_card(hero, offer))


## One quest on offer, with the button to take it.
func _quest_offer_card(hero: Dictionary, offer: Dictionary) -> void:
	var army: bool = offer.get("army", false)
	var row := UI.hbox()
	var info := UI.vbox(2)
	info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	info.add_child(UI.label(tr(HeroText.quest_def(Game.data, offer).get("name", ""))))
	info.add_child(UI.label(HeroText.quest_description(Game.data, offer, _site_name(offer.get("siteId"))), UI.SMALL_SIZE, UI.MUTED))
	info.add_child(UI.label(HeroText.quest_terms(offer, float(Game.world.get("speed", 1))), UI.SMALL_SIZE))
	row.add_child(info)
	var go := UI.primary(tr("Lead the army") if army else tr("Set out"), func() -> void: _hero_action("quest", {"offer": String(offer.id)}))
	go.disabled = hero.status != "with_army" if army else not (hero.status in ["home", "with_army"])
	go.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	row.add_child(go)
	var card := UI.card(10)
	card.add_child(row)
	_panel_body.add_child(card)


## One of your generals: its level, skills (a combat tree) and gear, worn
## from the hero's pack.
func _general_panel() -> void:
	var found := Game.my_generals().filter(func(g: Dictionary) -> bool: return int(g.id) == _general_id)
	if found.is_empty():
		_panel_mode = "village"
		_rebuild_panel()
		return
	var general: Dictionary = found[0]
	var top := UI.hbox()
	var title := UI.label(tr("%s  Lv %d") % [general.name, int(general.level)], UI.HEADING_SIZE)
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	top.add_child(title)
	_panel_body.add_child(top)
	_side_tabs("general", [["about", "ui/hero", tr("General"), _general_about.bind(general)],
		["skills", "icon/research", tr("Skills"), _general_skills.bind(general)],
		["gear", "resource/iron", tr("Gear"), _general_gear.bind(general)]])


func _general_about(general: Dictionary) -> void:
	var xp_text := tr("XP %d / %d") % [int(general.xp), int(general.xpToNext)] if general.get("xpToNext") != null else tr("Highest level")
	_panel_body.add_child(UI.with_info(UI.label(xp_text, UI.SMALL_SIZE, UI.MUTED), tr("XP comes from enemies slain in its battles; each level brings a skill point.")))
	_panel_body.add_child(_champion_line("general", int(general.level)))
	var trait_: Variant = general.get("trait")
	if trait_ is Dictionary:
		_panel_body.add_child(UI.label(tr("%s: %s (%s)") % [tr(trait_.name), tr(trait_.description), HeroText.effects(trait_.effects)], UI.SMALL_SIZE, UI.MUTED))
	var where := UI.label("", UI.SMALL_SIZE)
	_panel_body.add_child(where)
	var place := Game.village_name(general.villageId)
	_tick(where, func() -> String: return GeneralText.whereabouts(general, place, Game.server_now()))
	var effects := GeneralText.bonuses(general)
	if effects != "":
		_panel_body.add_child(UI.label(tr("Adds to the troops it leads: %s") % effects, UI.SMALL_SIZE, UI.GOOD))


func _general_skills(general: Dictionary) -> void:
	var data: Dictionary = Game.data.heroes.generals
	var points := int(general.get("skillPoints", 0))
	_panel_body.add_child(UI.with_info(UI.label(tr("%d %s to spend") % [points, tr_n("skill point", "skill points", points)], UI.SMALL_SIZE, UI.MUTED),
		tr("A general's skills count only for the troops it leads.")))
	var ranks: Dictionary = general.get("skills", {})
	_paged("general skills", data.get("branches", {}).keys(), 1, func(branch: String) -> void:
		_panel_body.add_child(UI.label(tr(data.branches[branch]), UI.HEADING_SIZE))
		for skill in data.get("skills", {}):
			var def: Dictionary = data.skills[skill]
			if def.branch != branch:
				continue
			var rank := int(ranks.get(skill, 0))
			var card := UI.card(10)
			var row := UI.hbox()
			card.add_child(row)
			var info := UI.vbox(2)
			info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			var head := UI.hbox(10)
			var name := UI.label(tr(def.name))
			name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
			head.add_child(name)
			var pips := UI.label("●".repeat(rank) + "○".repeat(maxi(0, int(def.maxRank) - rank)), UI.SMALL_SIZE, UI.ACCENT if rank > 0 else UI.MUTED)
			pips.autowrap_mode = TextServer.AUTOWRAP_OFF
			head.add_child(pips)
			info.add_child(head)
			info.add_child(UI.label(tr(def.description), UI.SMALL_SIZE, UI.MUTED))
			row.add_child(info)
			if rank < int(def.maxRank) and points > 0:
				var learn := UI.primary("+", func() -> void: _general_action("skills", {"skill": skill}))
				learn.custom_minimum_size.x = 80
				learn.size_flags_vertical = Control.SIZE_SHRINK_CENTER
				row.add_child(learn)
			_panel_body.add_child(card))


func _general_gear(general: Dictionary) -> void:
	var data: Dictionary = Game.data.heroes
	var gear: Dictionary = general.get("gear", {})
	_panel_body.add_child(UI.with_info(UI.label(tr("Gear"), UI.HEADING_SIZE), tr("A general wears gear from your hero's pack; what it takes off, or wore when it falls, goes back to the pack.")))
	var slots := GridContainer.new()
	slots.columns = 2
	slots.add_theme_constant_override("h_separation", 8)
	slots.add_theme_constant_override("v_separation", 8)
	for slot in data.slots:
		var item: Variant = gear.get(slot)
		var card := UI.card(8)
		card.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		var worn := UI.vbox(2)
		card.add_child(worn)
		worn.add_child(UI.label(tr(String(slot).capitalize()), UI.SMALL_SIZE - 2, UI.MUTED))
		worn.add_child(UI.label(tr(data.items[item].name) if item != null else tr("Empty"), UI.SMALL_SIZE, UiTheme.INK if item != null else UI.MUTED))
		if item != null:
			worn.add_child(UI.label(HeroText.effects(data.items[item].effects), UI.SMALL_SIZE - 2, UI.GOOD))
			var off := UI.button(tr("Take off"), func() -> void: _general_action("unequip", {"slot": slot}))
			off.add_theme_font_size_override("font_size", UI.SMALL_SIZE)
			off.custom_minimum_size.y = 52
			worn.add_child(off)
		slots.add_child(card)
	_panel_body.add_child(slots)
	var pack: Array = Game.my_hero().get("inventory", [])
	if pack.is_empty():
		_panel_body.add_child(UI.label(tr("Your hero's pack is empty."), UI.SMALL_SIZE, UI.MUTED))
	_paged("general gear", pack, 4 if _roomy() else 2, func(item: String) -> void:
		var def: Dictionary = data.items[item]
		var card := UI.card(8)
		var row := UI.hbox()
		card.add_child(row)
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		info.add_child(UI.label(tr("%s (%s)") % [tr(def.name), def.slot]))
		info.add_child(UI.label(HeroText.effects(def.effects), UI.SMALL_SIZE, UI.MUTED))
		row.add_child(info)
		var wear := UI.primary(tr("Wear"), func() -> void: _general_action("equip", {"item": item}))
		wear.custom_minimum_size.x = 120
		wear.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(wear)
		_panel_body.add_child(card))


## A change to the open general; the live updates bring the hero's pack.
func _general_action(action: String, body: Dictionary) -> void:
	_status.text = ""
	var response := await Api.post_json("/v1/generals/%d/%s" % [_general_id, action], body)
	if not response.ok:
		_status.text = response.error
		return
	Game.note_server_time(response.data.serverTime)
	var updated: Dictionary = response.data.general
	Game.set_generals(Game.world_id(), Game.generals.map(func(g: Dictionary) -> Dictionary: return updated if int(g.id) == int(updated.id) else g))
	_sync_after_command()


## True when the server took it.
func _hero_action(action: String, body: Dictionary) -> bool:
	_status.text = ""
	var response := await Api.post_json("/v1/worlds/%d/hero/%s" % [Game.world_id(), action], body)
	if not response.ok:
		_status.text = response.error
		return false
	Game.note_server_time(response.data.serverTime)
	var updated: Dictionary = response.data.hero
	var heroes := Game.heroes.filter(func(h: Dictionary) -> bool: return int(h.accountId) != int(updated.accountId))
	heroes.append(updated)
	Game.set_heroes(Game.world_id(), heroes)
	return true


## A bridge quest's ruin or lair: its name and what the quest asks.
func _quest_place_line(quest: Variant) -> void:
	# A hero's army quest ("hero:<account>:<kind>"): whose, and what.
	if quest is String and String(quest).begins_with("hero:"):
		var parts := String(quest).split(":")
		var def: Dictionary = Game.data.get("quests", {}).get("army", {}).get("kinds", {}).get(parts[2] if parts.size() > 2 else "", {})
		if not def.is_empty():
			var whose := ""
			for h in Game.heroes:
				if str(h.accountId) == parts[1]:
					whose = String(h.name)
			_panel_body.add_child(UI.with_info(UI.label(tr(String(def.name)), UI.HEADING_SIZE, UiTheme.GOLD),
				(tr("%s's quest with the army.") % whose + " " if whose != "" else "") + tr(String(def.description))))
		return
	if quest == null or not Game.data.bridge.questPlaces.has(String(quest)):
		return
	var place: Dictionary = Game.data.bridge.questPlaces[String(quest)]
	var asks: Dictionary = Game.data.bridge.quests.get(String(quest), {})
	_panel_body.add_child(UI.with_info(UI.label(tr(String(place.name)), UI.HEADING_SIZE, UiTheme.GOLD), tr(String(asks.get("description", "")))))


## The Holy City's God Forge: three pieces of gear from the hero's pack
## (not worn, not blessed) and a Svarog's Ember for the blessed item picked.
func _god_forge_section() -> void:
	var rules: Dictionary = Game.data.heroes.get("godForge", {})
	if rules.is_empty() or Game.world.get("status") != "running":
		return
	var hero := Game.my_hero()
	if hero.is_empty():
		return
	var sacrifice := int(rules.sacrifice)
	var embers := int(rules.embers)
	var items: Dictionary = Game.data.heroes.items
	_panel_body.add_child(UI.with_info(UI.label(tr("God Forge"), UI.HEADING_SIZE),
		tr("Give %d pieces of gear from your hero's pack (not worn, not blessed) and %d Svarog's Ember to the gods' fire for a blessed item of your choice.") % [sacrifice, embers]))
	var pack: Array = hero.get("inventory", [])
	var fodder := pack.filter(func(item: String) -> bool: return not items.get(item, {}).get("blessed", false))
	_forge_items = _forge_items.filter(func(item: String) -> bool: return item in fodder)
	if fodder.size() < sacrifice:
		_panel_body.add_child(UI.label(tr("Your hero's pack needs %d pieces of gear that aren't blessed (it has %d).") % [sacrifice, fodder.size()], UI.SMALL_SIZE, UI.MUTED))
		return
	_panel_body.add_child(UI.label(tr("Into the fire (%d of %d):") % [_forge_items.size(), sacrifice], UI.SMALL_SIZE, UI.MUTED))
	for i in fodder.size():
		var item: String = fodder[i]
		var pick := CheckBox.new()
		pick.text = tr(String(items.get(item, {}).get("name", item)))
		pick.add_theme_font_size_override("font_size", UI.SMALL_SIZE)
		pick.button_pressed = _forge_items.count(item) > fodder.slice(0, i).count(item)
		pick.disabled = not pick.button_pressed and _forge_items.size() >= sacrifice
		var chosen := item
		pick.toggled.connect(func(on: bool) -> void:
			if on:
				_forge_items.append(chosen)
			else:
				_forge_items.erase(chosen)
			_rebuild_panel())
		_panel_body.add_child(pick)
	var owned: Array = pack + hero.get("gear", {}).values()
	var ready := _forge_items.size() == sacrifice and Game.my_embers() >= embers
	for blessed in items:
		if not items[blessed].get("blessed", false):
			continue
		var def: Dictionary = items[blessed]
		var row := UI.hbox()
		var info := UI.vbox(2)
		info.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		info.add_child(UI.label(tr(String(def.name)), 0, UI.ACCENT))
		info.add_child(UI.label(HeroText.effects(def.get("effects", {})), UI.SMALL_SIZE))
		row.add_child(info)
		var has: bool = blessed in owned
		var go := UI.primary(tr("Owned") if has else tr("Forge"), func() -> void:
			if await _hero_action("god-forge", {"items": _forge_items.duplicate(), "blessed": blessed}):
				_forge_items.clear()
				Sound.effect("coins")
				_toast(tr("The gods' fire gave the %s") % tr(String(def.name)))
				_sync_after_command()
				_rebuild_panel())
		go.disabled = has or not ready
		go.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		row.add_child(go)
		var card := UI.card(10)
		card.add_child(row)
		_panel_body.add_child(card)
	if Game.my_embers() < embers:
		_panel_body.add_child(UI.label(tr("Needs %d Svarog's Ember.") % embers, UI.SMALL_SIZE, UI.ERROR))
