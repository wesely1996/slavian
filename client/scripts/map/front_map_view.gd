class_name FrontMapView
extends Control
## A front's map beyond the edge (server/src/sim/frontMap.ts), inked on
## parchment like an old campaign map: rows going up from our edge at the
## bottom to the enemy's seat at the top, the places on the roads as pen
## drawings, the roads dotted, the land between them drawn in (woods,
## hills, mountains, marsh, a river) from the map's own seed, so the same
## map always looks the same. The route planned is dashed in red ink, the
## part marched drawn solid; the places it can go on to next are lit.
##
## Everything inked comes from one sheet (art ui/front_ink, made by
## tools/art/front_ink.py), so the paper, the river, the ink and the
## lettering are a handful of draw calls.

signal cell_tapped(cell: int)

## Each piece's cell on the ink sheet (tools/art/front_ink.py LAYOUT).
const INK := {
	"camp": Vector2i(0, 0), "watch": Vector2i(1, 0), "fort": Vector2i(2, 0), "town": Vector2i(3, 0),
	"muster": Vector2i(4, 0), "seat": Vector2i(5, 0), "lair": Vector2i(6, 0), "ruin": Vector2i(7, 0),
	"open": Vector2i(0, 1), "fog": Vector2i(1, 1), "fire": Vector2i(2, 1), "ring": Vector2i(3, 1),
	"flag": Vector2i(4, 1), "patrol": Vector2i(5, 1), "ford": Vector2i(6, 1), "dot": Vector2i(7, 1),
	"mountain": Vector2i(0, 2), "peaks": Vector2i(1, 2), "hill": Vector2i(2, 2), "tree": Vector2i(3, 2),
	"pine": Vector2i(4, 2), "forest": Vector2i(5, 2), "marsh": Vector2i(6, 2), "rocks": Vector2i(7, 2),
	"grass": Vector2i(0, 3), "lake": Vector2i(1, 3), "mound": Vector2i(2, 3), "bones": Vector2i(3, 3),
	"deadtree": Vector2i(4, 3), "pines": Vector2i(5, 3), "compass": Vector2i(6, 3),
	"birch": Vector2i(0, 4), "field": Vector2i(1, 4), "stones": Vector2i(2, 4), "reeds": Vector2i(3, 4),
	"hills": Vector2i(4, 4), "cross": Vector2i(5, 4),
}
const SHEET_CELL := 64.0
const SHEET_COLS := 8.0
## The land each front's maps are drawn with, by how high the ground is
## (the map's own noise): woods, open land, hills, heights.
const LANDS := {
	"north": [["pines", "pine", "forest", "deadtree", "pines"], ["marsh", "grass", "bones", "reeds"], ["hill", "rocks", "hills"], ["mountain", "peaks"]],
	"east": [["tree", "birch", "grass"], ["grass", "field", "mound", "stones", "grass"], ["hills", "hill", "mound"], ["rocks", "hills", "mound"]],
	"south": [["tree", "forest", "birch"], ["field", "grass", "stones"], ["hills", "hill", "rocks"], ["mountain", "peaks", "rocks"]],
	"west": [["forest", "tree", "birch", "pines"], ["marsh", "reeds", "field", "grass"], ["hill", "hills", "tree"], ["rocks", "mountain", "hills"]],
}
const INK_COLOR := Color("#3a2716")
const RED_INK := Color("#8e2a1c")
const BLUE_INK := Color("#2c4a7a")
const WATER_INK := Color("#2f5d7c")
const PAPER := Color("#e9d9b6")
const ROW_HEIGHT := 64.0
const EDGE_HEIGHT := 40.0
const TOP := 26.0
const MARGIN := 22.0
## The key under the map: each piece and its name.
const LEGEND_PIECES := ["camp", "watch", "fort", "town", "lair", "muster", "seat", "open", "fog", "patrol", "ford", "fire"]
const LEGEND_NAMES := ["War camp", "Watch post", "Border fort", "Town", "Lair", "Muster ground", "Seat", "Open land", "Unknown", "Patrol", "Ford", "Sacked"] # tr

## The server's fogged map: {front, number, lanes, rows, cells, paths, patrols}.
var map: Dictionary = {}:
	set(value):
		map = value
		_fit()
		_laid_for = Vector2.ZERO
		queue_redraw()
## Cell ids, in marching order.
var route: Array = []:
	set(value):
		route = _ints(value)
		queue_redraw()
## The route's step the army last reached (-1: at the edge; -2: no army, a plan).
var reached := -2:
	set(value):
		reached = value
		queue_redraw()
var sacked: Array = []:
	set(value):
		sacked = _ints(value)
		queue_redraw()
var selected := -1:
	set(value):
		selected = value
		queue_redraw()
## The places a tap would add to the route: lit (FrontMapRules.next_cells).
var choices: Array = []:
	set(value):
		choices = _ints(value)
		queue_redraw()
var _press := Vector2.INF
## Laid out for this size: each cell's centre, each road's curve, the land.
var _laid_for := Vector2.ZERO
var _centers: Dictionary = {}
var _curves: Dictionary = {}
var _land: Array = []
var _river := PackedVector2Array()
static var _vignette: GradientTexture2D = null


static func _ints(values: Array) -> Array:
	return values.map(func(v: Variant) -> int: return int(v))


## The height a map of `rows` rows is drawn at.
static func height_for(rows: int) -> float:
	return TOP + rows * ROW_HEIGHT + EDGE_HEIGHT


func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_PASS
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	texture_repeat = CanvasItem.TEXTURE_REPEAT_ENABLED
	resized.connect(queue_redraw)
	_fit()


func _fit() -> void:
	custom_minimum_size = Vector2(0, height_for(int(map.get("rows", 0))))


## A number from 0 to 1 for `a` and `b`, the same for the same map.
func _rand(a: int, b: int) -> float:
	var h := (a * 374761393 + b * 668265263 + _seed() * 2246822519) & 0xffffffff
	h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
	h ^= h >> 16
	return float(h & 0xffff) / 65535.0


func _seed() -> int:
	return (String(map.get("front", "")).hash() ^ (int(map.get("number", 0)) * 7919)) & 0x7fffffff


func _lane_width() -> float:
	return (size.x - MARGIN - 8.0) / maxi(int(map.get("lanes", 1)), 1)


## A cell's centre: its lane across, its row up from the edge, nudged a
## little off the grid (the same nudge every time) so it reads as drawn.
func cell_center(cell: Dictionary) -> Vector2:
	var id := int(cell.id)
	if _laid_for == size and _centers.has(id):
		return _centers[id]
	var rows := int(map.get("rows", 0))
	var lane_w := _lane_width()
	var at := Vector2(MARGIN + (float(cell.lane) + 0.5) * lane_w, TOP + (rows - 1 - int(cell.row) + 0.5) * ROW_HEIGHT)
	if int(cell.row) == rows - 1:
		return at
	return at + Vector2((_rand(id, 1) - 0.5) * minf(lane_w * 0.24, 16.0), (_rand(id, 2) - 0.5) * 18.0)


## The cell under a point, or -1.
func cell_at(point: Vector2) -> int:
	var best := -1
	var best_d := ROW_HEIGHT * 0.5
	for cell in map.get("cells", []):
		if cell.get("off", false):
			continue
		var d := cell_center(cell).distance_to(point)
		if d < best_d:
			best_d = d
			best = int(cell.id)
	return best


func _gui_input(event: InputEvent) -> void:
	if not (event is InputEventMouseButton) or event.button_index != MOUSE_BUTTON_LEFT:
		return
	if event.pressed:
		_press = event.position
	elif _press != Vector2.INF and _press.distance_to(event.position) < 12.0:
		_press = Vector2.INF
		var cell := cell_at(event.position)
		if cell >= 0:
			cell_tapped.emit(cell)
			accept_event()


## Where everything goes, worked out once for each size.
func _lay_out() -> void:
	if _laid_for == size:
		return
	_laid_for = Vector2.ZERO
	_centers.clear()
	for cell in map.cells:
		_centers[int(cell.id)] = cell_center(cell)
	_laid_for = size
	# Each road a gentle curve, bowed the same way every time.
	_curves.clear()
	for p in map.paths:
		var a: Vector2 = _centers[int(p.a)]
		var b: Vector2 = _centers[int(p.b)]
		var normal := (b - a).orthogonal().normalized()
		_curves[_key(int(p.a), int(p.b))] = [a, (a + b) / 2.0 + normal * (_rand(int(p.a) * 97 + int(p.b), 3) - 0.5) * 14.0, b]
	_lay_river()
	_lay_land()


static func _key(a: int, b: int) -> int:
	return mini(a, b) * 4096 + maxi(a, b)


func _bezier(curve: Array, t: float) -> Vector2:
	var u := 1.0 - t
	return curve[0] * u * u + curve[1] * 2.0 * u * t + curve[2] * t * t


## A river down one of the gaps between the lanes, on most maps.
func _lay_river() -> void:
	_river = PackedVector2Array()
	var lanes := int(map.lanes)
	if lanes < 2 or _rand(11, 11) < 0.35:
		return
	var gap := 1 + int(_rand(12, 12) * (lanes - 1)) % (lanes - 1)
	var x0 := MARGIN + gap * _lane_width()
	var phase := _rand(13, 13) * TAU
	var bottom := TOP + int(map.rows) * ROW_HEIGHT + EDGE_HEIGHT * 0.4
	var y := TOP + ROW_HEIGHT * 1.2
	while y <= bottom:
		_river.append(Vector2(x0 + sin(y / 37.0 + phase) * 6.0 + sin(y / 13.0 + phase * 2.0) * 1.5, y))
		y += 6.0


## The land between the roads: a piece every so often wherever there is
## room, which kind by the lay of the land (a smooth noise of the map's
## own), the front's own woods and heights.
func _lay_land() -> void:
	_land.clear()
	var lands: Array = LANDS.get(String(map.front), LANDS.west)
	# What the land must keep clear of: the places, the roads, the river.
	var busy := {}
	var mark := func(point: Vector2, reach: float) -> void:
		for gx in range(floori((point.x - reach) / 8.0), floori((point.x + reach) / 8.0) + 1):
			for gy in range(floori((point.y - reach) / 8.0), floori((point.y + reach) / 8.0) + 1):
				if Vector2(gx * 8.0 + 4.0, gy * 8.0 + 4.0).distance_to(point) <= reach + 4.0:
					busy[Vector2i(gx, gy)] = true
	for cell in map.cells:
		if not cell.get("off", false):
			mark.call(_centers[int(cell.id)], 40.0 if str(cell.get("kind")) == "seat" else 27.0)
	for curve in _curves.values():
		for i in 12:
			mark.call(_bezier(curve, i / 11.0), 10.0)
	for i in range(0, _river.size(), 2):
		mark.call(_river[i], 9.0)
	var bottom := TOP + int(map.rows) * ROW_HEIGHT
	# A compass rose in a top corner the seat leaves free.
	var rose := Vector2(MARGIN + 34.0, TOP + 30.0)
	if _rand(14, 14) < 0.5:
		rose.x = size.x - 42.0
	_land.append(["compass", rose, 56.0, 0.8])
	mark.call(rose, 30.0)
	var step := 22.0
	var y := TOP + 6.0
	var row := 0
	while y < bottom - 6.0:
		var x := MARGIN + 6.0 + (step / 2.0 if row % 2 else 0.0)
		while x < size.x - 12.0:
			var jitter := Vector2(_rand(int(x), int(y) + 1) - 0.5, _rand(int(y), int(x) + 2) - 0.5) * 10.0
			var at := Vector2(x, y) + jitter
			var key := Vector2i(floori(at.x / 8.0), floori(at.y / 8.0))
			var height := _noise(at / 90.0)
			var band := clampi(int(height * 4.0), 0, 3)
			var thin := 0.15 if band == 1 else 0.5
			if not busy.has(key) and _rand(int(at.x * 3.0), int(at.y * 3.0)) < thin:
				var kinds: Array = lands[band]
				var kind: String = kinds[int(_rand(int(at.y), int(at.x)) * kinds.size()) % kinds.size()]
				var big := kind in ["mountain", "peaks", "forest", "pines", "lake"]
				var piece := (30.0 if big else 22.0) + _rand(int(at.x) + 5, int(at.y)) * 6.0
				_land.append([kind, at, piece, 0.62])
				mark.call(at, piece * 0.35)
			x += step
		y += step * 0.8
		row += 1
	# Lower pieces in front of higher ones.
	_land.sort_custom(func(a: Array, b: Array) -> bool: return a[1].y < b[1].y)


## Smooth noise of the map's own, 0 to 1.
func _noise(p: Vector2) -> float:
	var i := Vector2i(floori(p.x), floori(p.y))
	var f := p - Vector2(i)
	f = f * f * (Vector2(3, 3) - f * 2.0)
	var a := _rand(i.x * 31 + i.y, 21)
	var b := _rand((i.x + 1) * 31 + i.y, 21)
	var c := _rand(i.x * 31 + i.y + 1, 21)
	var d := _rand((i.x + 1) * 31 + i.y + 1, 21)
	return lerpf(lerpf(a, b, f.x), lerpf(c, d, f.x), f.y)


## One piece of the ink sheet, `width` wide, centred on `at`.
func _ink(sheet: Texture2D, piece: String, at: Vector2, width: float, color := Color.WHITE, tint := false) -> void:
	var cell: Vector2i = INK[piece]
	var scale := sheet.get_width() / (SHEET_COLS * SHEET_CELL)
	var span := 2.0 if piece == "compass" else 1.0
	var source := Rect2(Vector2(cell) * SHEET_CELL * scale, Vector2(span, span) * SHEET_CELL * scale)
	var modulate := color if tint else Color(1, 1, 1, color.a)
	draw_texture_rect_region(sheet, Rect2(at - Vector2(width, width) / 2.0, Vector2(width, width)), source, modulate)


func _dot(sheet: Texture2D, at: Vector2, radius: float, color: Color) -> void:
	_ink(sheet, "dot", at, radius * 2.2, color, true)


static func _vignette_texture() -> GradientTexture2D:
	if _vignette == null:
		var gradient := Gradient.new()
		gradient.set_color(0, Color(0.4, 0.25, 0.08, 0.0))
		gradient.set_color(1, Color(0.4, 0.25, 0.08, 0.38))
		gradient.add_point(0.6, Color(0.4, 0.25, 0.08, 0.04))
		_vignette = GradientTexture2D.new()
		_vignette.gradient = gradient
		_vignette.fill = GradientTexture2D.FILL_RADIAL
		_vignette.fill_from = Vector2(0.5, 0.5)
		_vignette.fill_to = Vector2(1.05, 1.05)
		_vignette.width = 128
		_vignette.height = 128
	return _vignette


## Drawn in passes so the renderer can batch them: the paper, the river,
## then every piece of ink from the one sheet, then the lettering.
func _draw() -> void:
	if map.is_empty() or size.x <= MARGIN + 8.0:
		return
	_lay_out()
	var rows := int(map.rows)
	var paper := Art.texture("ui/parchment")
	var area := Rect2(Vector2.ZERO, size)
	if paper != null:
		draw_texture_rect(paper, area, true)
	else:
		draw_rect(area, PAPER)
	draw_texture_rect(_vignette_texture(), area, false)
	draw_rect(area.grow(-3.0), Color(INK_COLOR, 0.8), false, 2.0)
	if not _river.is_empty():
		draw_polyline(_river, Color(WATER_INK, 0.55), 2.6)
	var sheet := Art.texture("ui/front_ink")
	if sheet == null:
		return
	for piece in _land:
		_ink(sheet, piece[0], piece[1], piece[2], Color(1, 1, 1, piece[3]))
	_draw_bands(sheet, rows)
	_draw_roads(sheet)
	_draw_places(sheet)
	_draw_lettering(rows)


## A dotted border where each band of the map begins.
func _draw_bands(sheet: Texture2D, rows: int) -> void:
	var cells: Array = map.cells
	var lanes := int(map.lanes)
	for row in range(rows - 1):
		if int(cells[row * lanes].band) != int(cells[(row + 1) * lanes].band):
			var y := TOP + (rows - 1 - row) * ROW_HEIGHT
			var x := MARGIN
			var i := 0
			while x < size.x - 8.0:
				_dot(sheet, Vector2(x, y), 1.6 if i % 3 == 0 else 0.9, Color(INK_COLOR, 0.4))
				x += 5.0
				i += 1


func _draw_roads(sheet: Texture2D) -> void:
	var cells: Array = map.cells
	var on_route := {}
	for i in range(1, route.size()):
		on_route[_key(route[i - 1], route[i])] = i
	for p in map.paths:
		var a := int(p.a)
		var b := int(p.b)
		var curve: Array = _curves[_key(a, b)]
		var step: int = on_route.get(_key(a, b), -1)
		if step > 0:
			_dotted(sheet, curve, _reach(cells[a]), _reach(cells[b]), step <= reached)
		else:
			var seen: bool = p.get("hours") != null
			_dotted_road(sheet, curve, _reach(cells[a]), _reach(cells[b]), Color(INK_COLOR, 0.75 if seen else 0.3), 1.5 if seen else 1.2)
	# Our edge: a palisade along the bottom.
	var edge := TOP + int(map.rows) * ROW_HEIGHT + 8.0
	var x := MARGIN
	while x < size.x - 10.0:
		_dot(sheet, Vector2(x, edge + 4.0), 1.3, Color(INK_COLOR, 0.8))
		if int(x - MARGIN) % 8 == 0:
			for k in 3:
				_dot(sheet, Vector2(x, edge + 1.0 - k * 2.0), 1.2, Color(INK_COLOR, 0.8))
		x += 2.0
	# From our edge into the first row.
	for cell in cells:
		if int(cell.row) != 0 or cell.get("off", false):
			continue
		var at: Vector2 = _centers[int(cell.id)]
		var curve := [Vector2(at.x, edge), Vector2(at.x, (edge + at.y) / 2.0), at]
		if not route.is_empty() and int(cell.id) == route[0]:
			_dotted(sheet, curve, 0.0, _reach(cell), reached >= 0)
		else:
			_dotted_road(sheet, curve, 0.0, _reach(cell), Color(INK_COLOR, 0.6), 1.4)
	# A ford's ripples and a patrol's crossed swords on their roads.
	var paths: Array = map.paths
	for i in paths.size():
		var p: Dictionary = paths[i]
		var mid := _bezier(_curves[_key(int(p.a), int(p.b))], 0.5)
		if p.get("ford", false):
			_dot(sheet, mid, 12.0, Color(PAPER, 0.9))
			_ink(sheet, "ford", mid, 22.0)
		if not FrontMapRules.patrol_on(map, i).is_empty():
			_dot(sheet, mid, 12.0, Color(PAPER, 0.9))
			_ink(sheet, "patrol", mid, 22.0)


## How far from a place's centre its road starts.
func _reach(cell: Dictionary) -> float:
	if cell.get("off", false):
		return 0.0
	if not cell.get("known", false):
		return 15.0
	var kind: Variant = cell.get("kind")
	return 9.0 if kind == null else (34.0 if String(kind) == "seat" else 23.0)


func _dotted_road(sheet: Texture2D, curve: Array, from: float, to: float, color: Color, radius: float) -> void:
	var length: float = curve[0].distance_to(curve[2])
	var n := maxi(int(length / 7.0), 1)
	for i in n:
		var t := (i + 0.5) / n
		if t * length < from or (1.0 - t) * length < to:
			continue
		_dot(sheet, _bezier(curve, t), radius, color)


## A stretch of the route: dashed red ink ahead, solid ink where marched.
func _dotted(sheet: Texture2D, curve: Array, from: float, to: float, marched: bool) -> void:
	var length: float = curve[0].distance_to(curve[2])
	var n := maxi(int(length / 2.5), 1)
	for i in n:
		var t := (i + 0.5) / n
		if t * length < from or (1.0 - t) * length < to:
			continue
		if not marched and i % 5 >= 3:
			continue
		_dot(sheet, _bezier(curve, t), 2.2, INK_COLOR if marched else RED_INK)


func _draw_places(sheet: Texture2D) -> void:
	var front := String(map.front)
	var gone_list: Array = []
	for cell in map.cells:
		if cell.get("off", false):
			continue
		var id := int(cell.id)
		var at: Vector2 = _centers[id]
		var kind: Variant = cell.get("kind")
		var seat := kind != null and String(kind) == "seat"
		var size_ := 72.0 if seat else 46.0
		if id in choices:
			_dot(sheet, at, size_ * 0.62, Color(RED_INK, 0.2))
		if not cell.get("known", false):
			_ink(sheet, "fog", at, 30.0, Color(1, 1, 1, 0.6))
		elif kind == null:
			_ink(sheet, "open", at, 26.0)
		else:
			_dot(sheet, at, size_ * 0.45, Color(PAPER, 0.7))
			var gone: bool = cell.get("ruin", false) or id in sacked
			var piece := "ruin" if cell.get("ruin", false) else String(kind)
			if front == "north" and piece == "seat":
				piece = "lair"
			_ink(sheet, piece, at - Vector2(0, 2), size_ * (1.12 if id in choices else 1.0), Color(1, 1, 1, 0.5 if gone else 1.0))
			if gone:
				gone_list.append(at)
		var ring := size_ + 10.0 if cell.get("known", false) and kind != null else 38.0
		if id in choices:
			_ink(sheet, "ring", at, ring, Color(RED_INK, 0.45), true)
		var index := route.find(id)
		if index >= 0:
			_ink(sheet, "ring", at, ring, INK_COLOR if index <= reached else Color(RED_INK, 0.9), true)
		if id == selected:
			_ink(sheet, "ring", at, ring + 8.0, BLUE_INK, true)
	for at in gone_list:
		_ink(sheet, "fire", at + Vector2(10, -12), 22.0)
	# The army: its banner where it got to.
	if not route.is_empty() and reached >= -1:
		var at: Vector2 = Vector2(_centers[route[0]].x, TOP + int(map.rows) * ROW_HEIGHT + 10.0) if reached < 0 else _centers[route[mini(reached, route.size() - 1)]]
		_ink(sheet, "flag", at + Vector2(12, -16), 30.0, UiTheme.MALACHITE, true)


func _draw_lettering(rows: int) -> void:
	var font := get_theme_default_font()
	var cells: Array = map.cells
	var lanes := int(map.lanes)
	var small := int(10 * UiTheme.text_scale)
	# The bands' names up the margin, as an old map letters its regions.
	var start := 0
	for row in range(rows):
		var band := int(cells[row * lanes].band)
		if row + 1 < rows and int(cells[(row + 1) * lanes].band) == band:
			continue
		var name := FrontMapText.band_name(band).to_upper()
		var mid := TOP + (rows - (start + row + 1) / 2.0) * ROW_HEIGHT
		var width := font.get_string_size(name, HORIZONTAL_ALIGNMENT_LEFT, -1, small).x
		draw_set_transform(Vector2(MARGIN * 0.5 + small * 0.35, mid + width / 2.0), -PI / 2.0)
		draw_string(font, Vector2.ZERO, name, HORIZONTAL_ALIGNMENT_LEFT, -1, small, Color(INK_COLOR, 0.7))
		draw_set_transform(Vector2.ZERO)
		start = row + 1
	var edge_name := tr("Our edge").to_upper()
	var edge_w := font.get_string_size(edge_name, HORIZONTAL_ALIGNMENT_LEFT, -1, small).x
	draw_string(font, Vector2((size.x - edge_w) / 2.0, TOP + rows * ROW_HEIGHT + EDGE_HEIGHT - 10.0), edge_name, HORIZONTAL_ALIGNMENT_LEFT, -1, small, Color(INK_COLOR, 0.75))
	# Each place's level at its foot.
	var level_size := int(9 * UiTheme.text_scale)
	for cell in cells:
		if cell.get("off", false) or not cell.get("known", false) or cell.get("kind") == null or cell.get("ruin", false):
			continue
		var level := int(cell.get("level", 1))
		var text := str(level)
		var at: Vector2 = _centers[int(cell.id)]
		var corner := Vector2(30.0, 30.0) if String(cell.kind) == "seat" else Vector2(19.0, 18.0)
		draw_string(font, at + corner, text, HORIZONTAL_ALIGNMENT_LEFT, -1, level_size, RED_INK)


## A key to the map, as a row of its pieces with their names.
static func legend(front: String) -> Control:
	var flow := HFlowContainer.new()
	flow.add_theme_constant_override("h_separation", 10)
	var sheet := Art.texture("ui/front_ink")
	if sheet == null:
		return flow
	var scale := sheet.get_width() / (SHEET_COLS * SHEET_CELL)
	for i in LEGEND_PIECES.size():
		var entry: Array = [LEGEND_PIECES[i], LEGEND_NAMES[i]]
		# The North's places are all lairs; the others have none.
		if (entry[0] == "lair") != (front == "north") and entry[0] in ["camp", "watch", "fort", "town", "lair"]:
			continue
		var row := HBoxContainer.new()
		row.add_theme_constant_override("separation", 3)
		var icon := TextureRect.new()
		var atlas := AtlasTexture.new()
		atlas.atlas = sheet
		atlas.region = Rect2(Vector2(INK[entry[0]]) * SHEET_CELL * scale, Vector2(SHEET_CELL, SHEET_CELL) * scale)
		icon.texture = atlas
		icon.custom_minimum_size = Vector2(30, 30)
		icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
		icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
		row.add_child(icon)
		var label := Label.new()
		label.text = TranslationServer.translate(entry[1])
		label.add_theme_font_size_override("font_size", UI.SMALL_SIZE)
		row.add_child(label)
		flow.add_child(row)
	return flow
