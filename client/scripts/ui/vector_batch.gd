class_name VectorBatch
extends RefCounted
## Flat shapes (convex polygons, discs, bands of a ring) gathered into one
## list of coloured triangles and drawn in a single draw call, in the order
## they were added. Drawing each with its own canvas call costs a draw call
## apiece, which a phone feels when a screen has hundreds of them.
##
## Discs and rings can take a `feather`: a band that fades to clear outside
## their edge, to soften it as anti-aliasing would.

var points := PackedVector2Array()
var colors := PackedColorArray()
var indices := PackedInt32Array()


## A convex polygon, its points in order round it, one colour each or one
## for all.
func polygon(shape: PackedVector2Array, tint: PackedColorArray) -> void:
	var base := points.size()
	for i in shape.size():
		points.append(shape[i])
		colors.append(tint[i] if tint.size() > 1 else tint[0])
	for i in range(1, shape.size() - 1):
		indices.append_array([base, base + i, base + i + 1])


func rect(area: Rect2, tint: Color) -> void:
	polygon(PackedVector2Array([area.position, Vector2(area.end.x, area.position.y), area.end, Vector2(area.position.x, area.end.y)]), PackedColorArray([tint]))


## A disc; `segments` 0 picks enough for its size.
func circle(center: Vector2, radius: float, tint: Color, feather := 0.0, segments := 0) -> void:
	var n := segments if segments > 0 else clampi(int(radius * 1.5), 12, 64)
	var base := points.size()
	points.append(center)
	colors.append(tint)
	for i in n:
		points.append(center + Vector2.from_angle(TAU * i / n) * radius)
		colors.append(tint)
	for i in n:
		indices.append_array([base, base + 1 + i, base + 1 + (i + 1) % n])
	if feather > 0.0:
		_band(center, radius, radius + feather, 0.0, TAU, n, tint, tint, true)


## A band of a ring from `inner` to `outer` radius, from angle `from` to
## `to`, its colour running from `start` to `end` along it.
func arc_band(center: Vector2, inner: float, outer: float, from: float, to: float, segments: int, start: Color, end: Color, feather := 0.0) -> void:
	var base := points.size()
	for i in segments + 1:
		var t := float(i) / segments
		var dir := Vector2.from_angle(lerpf(from, to, t))
		var tint := start.lerp(end, t)
		points.append(center + dir * inner)
		points.append(center + dir * outer)
		colors.append(tint)
		colors.append(tint)
	for i in segments:
		var k := base + i * 2
		indices.append_array([k, k + 1, k + 3, k, k + 3, k + 2])
	if feather > 0.0:
		_band(center, outer, outer + feather, from, to, segments, start, end, false)
		_band(center, inner - feather, inner, from, to, segments, start, end, false, true)


## A band between two radii fading to clear: outwards, or (`fade_in`)
## inwards. `closed`: all the way round.
func _band(center: Vector2, inner: float, outer: float, from: float, to: float, segments: int, start: Color, end: Color, closed: bool, fade_in := false) -> void:
	var base := points.size()
	var count := segments if closed else segments + 1
	for i in count:
		var t := float(i) / segments
		var dir := Vector2.from_angle(lerpf(from, to, t))
		var tint := start.lerp(end, t)
		points.append(center + dir * inner)
		points.append(center + dir * outer)
		colors.append(Color(tint, 0.0) if fade_in else tint)
		colors.append(tint if fade_in else Color(tint, 0.0))
	for i in segments:
		var k := base + i * 2
		var n := base + ((i + 1) % count) * 2
		indices.append_array([k, k + 1, n + 1, k, n + 1, n])


func is_empty() -> bool:
	return indices.is_empty()


## Draws it all onto `item` in one call.
func draw(item: RID) -> void:
	if indices.is_empty():
		return
	RenderingServer.canvas_item_add_triangle_array(item, indices, points, colors)
