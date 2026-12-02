class_name Ribbon
extends StyleBox
## A madder ribbon (the threat line, docs/art-style.md): a banner with
## swallowtail ends folded behind it, gold threads along its edges, lit
## from above. `lift` lightens it under the finger.

const MADDER := Color("#8e2620")
const FOLD := Color("#5c1712")
const THREAD := Color("#e0b252")

## How far the folded tails reach out at each end, and their notch.
var tail := 22.0
var lift := 0.0


func _init(lift_ := 0.0) -> void:
	lift = lift_
	content_margin_left = tail + 18.0
	content_margin_right = tail + 14.0
	content_margin_top = 8.0
	content_margin_bottom = 8.0


func _draw(to: RID, rect: Rect2) -> void:
	var rs := RenderingServer
	var y0 := rect.position.y
	var y1 := rect.end.y
	var h := rect.size.y
	var x0 := rect.position.x
	var x1 := rect.end.x
	# The tails behind the banner, a little lower, notched.
	var drop := h * 0.12
	var left_tail := PackedVector2Array([Vector2(x0, y0 + drop), Vector2(x0 + tail + 6, y0 + drop), Vector2(x0 + tail + 6, y1 + drop), Vector2(x0, y1 + drop), Vector2(x0 + tail * 0.55, (y0 + y1) * 0.5 + drop)])
	var right_tail := PackedVector2Array([Vector2(x1, y0 + drop), Vector2(x1, y0 + drop), Vector2(x1 - tail * 0.55, (y0 + y1) * 0.5 + drop), Vector2(x1, y1 + drop), Vector2(x1 - tail - 6, y1 + drop), Vector2(x1 - tail - 6, y0 + drop)])
	rs.canvas_item_add_polygon(to, left_tail, PackedColorArray([FOLD]))
	rs.canvas_item_add_polygon(to, right_tail, PackedColorArray([FOLD]))
	# The fold where each tail turns under the banner.
	rs.canvas_item_add_polygon(to, PackedVector2Array([Vector2(x0 + tail, y1), Vector2(x0 + tail + 6, y1 + drop), Vector2(x0 + tail + 6, y1)]), PackedColorArray([Color(0, 0, 0, 0.5)]))
	rs.canvas_item_add_polygon(to, PackedVector2Array([Vector2(x1 - tail, y1), Vector2(x1 - tail - 6, y1 + drop), Vector2(x1 - tail - 6, y1)]), PackedColorArray([Color(0, 0, 0, 0.5)]))
	# The banner itself: madder, lighter above, darker below.
	var face := Rect2(x0 + tail, y0, rect.size.x - tail * 2.0, h)
	var top := MADDER.lightened(0.12 + lift)
	var bottom := MADDER.darkened(0.25 - lift)
	rs.canvas_item_add_polygon(to, PackedVector2Array([face.position, Vector2(face.end.x, face.position.y), face.end, Vector2(face.position.x, face.end.y)]), PackedColorArray([top, top, bottom, bottom]))
	# Gold threads along its edges.
	for y in [face.position.y + 3.0, face.end.y - 3.0]:
		rs.canvas_item_add_line(to, Vector2(face.position.x + 2, y), Vector2(face.end.x - 2, y), Color(THREAD, 0.85), 1.5, true)
	rs.canvas_item_add_rect(to, Rect2(face.position.x, face.position.y, face.size.x, 1.5), Color(0, 0, 0, 0.35))
