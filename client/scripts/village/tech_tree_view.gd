class_name TechTreeView
extends Control
## One branch of the group's tech tree (data/research.json), drawn top-down
## like a strategy game's: a band for every Academy level, the techs as
## cards under what they need, lines from each requirement to what it
## opens. A card shows the tech's icon and name, a tick once known, a bar
## while it is gathered for or studied, its Svarog's Ember slots (filled as
## Embers are given), the player's goal (a banner) and the steps on the way
## to it (numbers), and how many teammates aim at it. A card that can't be
## begun yet (its Academy level, scroll or bridge stages) is faint. Tap a
## card to pick it. Its height grows with the branch: scroll it.

signal tech_tapped(tech: String)

const CARD_H := 132.0
const ROW_GAP := 40.0
const BAND_H := 30.0
const SIDE := 12.0
const GAP := 10.0
const PER_ROW := 3
const PAPER := Color("#efe3c4")
const PAPER_DARK := Color("#d8c59a")
const INK := UiTheme.INK
const LINE := Color("#8a7a62")
const KNOWN := UiTheme.MALACHITE
const WORKING := UiTheme.WHEAT
const GOAL := UiTheme.MADDER
const TEAM := Color("#3f7fd6")
const EMBER := Color("#e8642c")

## What the tree shows, set by show_tree.
var data: Dictionary = {}
var branch := ""
## {tech: true} known; the tech under way ({} none); the player's path to
## their goal (in order, goal last); teammates' goals {tech: [names]};
## Embers given {tech: n}; what can't be begun yet {tech: true}.
var done: Dictionary = {}
var current: Dictionary = {}
var my_path: Array = []
var team_goals: Dictionary = {}
var embers: Dictionary = {}
var locked: Dictionary = {}
var selected := ""
var clock: Callable = func() -> float: return Time.get_unix_time_from_system()

var _layout: Dictionary = {}
var _press := Vector2.INF


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_PASS
	resized.connect(_relayout)


func show_tree(game_data: Dictionary, branch_id: String, state: Dictionary) -> void:
	data = game_data
	branch = branch_id
	done = state.get("done", {})
	current = state.get("current", {})
	my_path = state.get("path", [])
	team_goals = state.get("team", {})
	embers = state.get("embers", {})
	locked = state.get("locked", {})
	selected = String(state.get("selected", ""))
	_layout = ResearchRules.tree_layout(data, branch, PER_ROW)
	_relayout()


func _relayout() -> void:
	var rows := int(_layout.get("rows", 0))
	# (Room under the last row, so it scrolls clear of the sheet.)
	custom_minimum_size.y = rows * (CARD_H + ROW_GAP + BAND_H) + ROW_GAP + CARD_H
	# (At least the view's own height: its parchment fills it.)
	var holder := get_parent() as Control
	if holder != null:
		custom_minimum_size.y = maxf(custom_minimum_size.y, holder.size.y)
	queue_redraw()


## Where a tech's card is drawn.
func card_rect(tech: String) -> Rect2:
	var at: Vector2i = _layout.get("at", {}).get(tech, Vector2i(-1, -1))
	if at.x < 0:
		return Rect2()
	var w := (size.x - SIDE * 2.0 - GAP * (PER_ROW - 1)) / PER_ROW
	var x := SIDE + at.x * (w + GAP)
	var y := ROW_GAP * 0.5 + at.y * (CARD_H + ROW_GAP + BAND_H) + BAND_H
	return Rect2(x, y, w, CARD_H)


func _gui_input(event: InputEvent) -> void:
	# A tap (not a drag of the scroll) picks the card under it.
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_LEFT:
		if event.pressed:
			_press = event.position
		elif _press != Vector2.INF and event.position.distance_to(_press) < 12.0:
			for tech in _layout.get("at", {}):
				if card_rect(tech).has_point(event.position):
					tech_tapped.emit(tech)
					accept_event()
					break
			_press = Vector2.INF


func _draw() -> void:
	# The tree on its parchment, the whole height of the view.
	draw_rect(Rect2(Vector2.ZERO, size), Color("#e6d6b0"))
	if data.is_empty():
		return
	var techs: Dictionary = data.research.techs
	var font := get_theme_default_font()
	var at: Dictionary = _layout.get("at", {})
	# Lines from what each tech needs (in this branch) to it.
	var on_path := {}
	for tech in my_path:
		on_path[tech] = true
	for tech in at:
		for required in techs[tech].requires:
			if not at.has(required):
				continue
			var from := card_rect(required)
			var to := card_rect(tech)
			var a := Vector2(from.get_center().x, from.end.y)
			var b := Vector2(to.get_center().x, to.position.y)
			var mid := (a.y + b.y) * 0.5 if b.y > a.y else a.y + ROW_GAP * 0.5
			var color := KNOWN if done.has(required) and done.has(tech) else (GOAL if on_path.has(tech) else LINE)
			var width := 3.0 if on_path.has(tech) else 2.0
			draw_polyline(PackedVector2Array([a, Vector2(a.x, mid), Vector2(b.x, mid), b]), color, width, true)
	for tech in at:
		_draw_card(tech, techs[tech], font, on_path)
	# The Academy level of each band, once per level, over the lines.
	var levels: Array = _layout.get("levels", [])
	var last := -1
	for row in levels.size():
		var level := int(levels[row])
		var y := ROW_GAP * 0.5 + row * (CARD_H + ROW_GAP + BAND_H)
		if level != last:
			draw_line(Vector2(SIDE, y + BAND_H * 0.5), Vector2(size.x - SIDE, y + BAND_H * 0.5), Color(LINE, 0.35), 1.0)
			var label := UI.t("Academy %d") % level
			var fs := UI.scaled(18)
			var w := font.get_string_size(label, HORIZONTAL_ALIGNMENT_LEFT, -1, fs).x + 18.0
			draw_rect(Rect2(size.x * 0.5 - w * 0.5, y + 2, w, BAND_H - 4), PAPER_DARK)
			draw_string(font, Vector2(size.x * 0.5 - w * 0.5 + 9, y + BAND_H - 9), label, HORIZONTAL_ALIGNMENT_LEFT, -1, fs, UiTheme.INK)
		last = level


func _draw_card(tech: String, def: Dictionary, font: Font, on_path: Dictionary) -> void:
	var r := card_rect(tech)
	var known := done.has(tech)
	var faint := locked.has(tech) and not known
	var fill := Color("#dcead9") if known else PAPER
	if faint:
		fill = Color(PAPER, 0.55)
	# Card and its frame: the goal in madder, a step on the way to it a thinner madder, the picked one gold.
	draw_rect(r, fill)
	var frame := Color(LINE, 0.8)
	var frame_w := 1.5
	if on_path.has(tech):
		frame = GOAL
		frame_w = 2.5 if my_path.back() == tech else 1.5
	if not current.is_empty() and current.tech == tech:
		frame = WORKING
		frame_w = 3.0
	draw_rect(r, frame, false, frame_w)
	if tech == selected:
		draw_rect(r.grow(3.0), UiTheme.GOLD, false, 2.0)
	# Its icon and name.
	var icon := ResearchText.icon(def, String(def.branch))
	var icon_size := 44.0
	var tex := Art.texture(icon)
	if tex != null:
		draw_texture_rect(tex, Rect2(r.position + Vector2(6, 6), Vector2(icon_size, icon_size)), false, Color(1, 1, 1, 0.5 if faint else 1.0))
	var name := UI.t(String(def.name))
	var fs := UI.scaled(UI.SMALL_SIZE - 2)
	draw_multiline_string(font, r.position + Vector2(7, icon_size + 8 + fs), name, HORIZONTAL_ALIGNMENT_LEFT, r.size.x - 12, fs, 2, Color(INK, 0.5 if faint else 1.0))
	# Known: a tick. Under way: a bar of what is gathered, or of the study.
	if known:
		draw_string(font, r.position + Vector2(r.size.x - 26, 28), "✓", HORIZONTAL_ALIGNMENT_LEFT, -1, UI.scaled(26), KNOWN)
	elif not current.is_empty() and current.tech == tech:
		var share := ResearchRules.paid_share(current) if current.status == "funding" else _study_share()
		var bar := Rect2(r.position + Vector2(6, r.size.y - 7), Vector2(r.size.x - 12, 4))
		draw_rect(bar, Color(INK, 0.2))
		draw_rect(Rect2(bar.position, Vector2(bar.size.x * clampf(share, 0.0, 1.0), bar.size.y)), WORKING if current.status == "funding" else KNOWN)
	elif faint:
		_draw_lock(r.position + Vector2(r.size.x - 14, 16))
	# The goal's banner, or the step's number on the way to it.
	var step := my_path.find(tech)
	if step >= 0 and not known:
		var badge := r.position + Vector2(r.size.x - 13, 13)
		if step == my_path.size() - 1:
			_draw_banner(badge + Vector2(0, -7), GOAL)
		else:
			draw_circle(badge, 12.0, GOAL)
			var n := str(step + 1)
			var nfs := UI.scaled(16)
			draw_string(font, badge + Vector2(-font.get_string_size(n, HORIZONTAL_ALIGNMENT_LEFT, -1, nfs).x * 0.5, nfs * 0.35), n, HORIZONTAL_ALIGNMENT_LEFT, -1, nfs, Color.WHITE)
	# Teammates aiming at it: a blue badge with how many.
	var team: Array = team_goals.get(tech, [])
	if not team.is_empty() and not known:
		var at := r.position + Vector2(icon_size + 18, 16)
		draw_circle(at, 11.0, TEAM)
		var t := str(team.size())
		var tfs := UI.scaled(15)
		draw_string(font, at + Vector2(-font.get_string_size(t, HORIZONTAL_ALIGNMENT_LEFT, -1, tfs).x * 0.5, tfs * 0.35), t, HORIZONTAL_ALIGNMENT_LEFT, -1, tfs, Color.WHITE)
	# Its Svarog's Ember slots: filled as they are given.
	var wanted := int(def.get("embers", 0)) if def.get("embers") != null else 0
	if wanted > 0 and not known:
		var given := int(embers.get(tech, 0))
		for i in wanted:
			var c := r.position + Vector2(r.size.x - 15 - i * 20, r.size.y - 16)
			draw_circle(c, 8.0, Color(INK, 0.25))
			if i < given:
				draw_circle(c, 7.0, EMBER)
				draw_circle(c + Vector2(0, -1.5), 3.0, Color("#ffd88a"))
			else:
				draw_arc(c, 7.0, 0.0, TAU, 20, Color(EMBER, 0.9), 1.6, true)


## A small padlock: what can't be begun yet.
func _draw_lock(at: Vector2) -> void:
	draw_arc(at + Vector2(0, -3), 4.0, PI, TAU, 10, UiTheme.MUTED, 1.6, true)
	draw_rect(Rect2(at + Vector2(-5, -2), Vector2(10, 8)), UiTheme.MUTED)


func _draw_banner(top: Vector2, color: Color) -> void:
	draw_line(top, top + Vector2(0, 18), INK, 2.0)
	draw_colored_polygon(PackedVector2Array([top, top + Vector2(12, 0), top + Vector2(8, 5), top + Vector2(12, 10), top + Vector2(0, 10)]), color)


## How far the tech under study is (0..1).
func _study_share() -> float:
	if current.is_empty() or current.get("completesAt") == null or current.get("startedAt") == null:
		return 0.0
	var start := TimeUtil.parse_iso(String(current.startedAt))
	var end := TimeUtil.parse_iso(String(current.completesAt))
	return 1.0 if end <= start else (clock.call() - start) / (end - start)
