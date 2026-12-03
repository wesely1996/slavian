class_name MapLines
## The shapes of the map's lines (HexMap): rivers and roads winding between
## their ends, joined into runs, their sharp bends rounded, so each can be
## drawn as one band in one draw.

## Points along a meander, from end to end.
const MEANDER_STEPS := 12


## A line from `a` to `b` that winds a little either side, the same way
## every time and from either end (seeded by its two ends), and meets them
## exactly, so the stretches before and after join up: an arch, an S-bend
## and a ripple of seeded sizes, all nothing at the ends.
static func meander(a: Vector2, b: Vector2, amplitude: float) -> PackedVector2Array:
	var first := a
	var last := b
	var flipped := a.x > b.x or (is_equal_approx(a.x, b.x) and a.y > b.y)
	if flipped:
		first = b
		last = a
	var h := hash(Vector4i(roundi(first.x), roundi(first.y), roundi(last.x), roundi(last.y)))
	var arch := float(h % 201 - 100) / 100.0
	var bend := float((h >> 8) % 201 - 100) / 100.0
	var ripple := float((h >> 16) % 201 - 100) / 100.0
	var along := last - first
	var across := Vector2(-along.y, along.x).normalized()
	var points := PackedVector2Array()
	for i in MEANDER_STEPS + 1:
		var t := float(i) / MEANDER_STEPS
		var off := amplitude * (0.7 * arch * sin(PI * t) + 0.5 * bend * sin(TAU * t) + 0.2 * ripple * sin(3.0 * PI * t))
		points.append(first + along * t + across * off)
	if flipped:
		points.reverse()
	return points


## Lines joined into as few as can be, wherever one ends where another
## begins or ends (within half a pixel).
static func chain(lines: Array) -> Array:
	var key := func(p: Vector2) -> Vector2i: return Vector2i(roundi(p.x * 2.0), roundi(p.y * 2.0))
	var at := {}
	for i in lines.size():
		for p in [lines[i][0], lines[i][lines[i].size() - 1]]:
			var k: Vector2i = key.call(p)
			var list: Array = at.get(k, [])
			list.append(i)
			at[k] = list
	var used := PackedByteArray()
	used.resize(lines.size())
	var out := []
	for i in lines.size():
		if used[i]:
			continue
		used[i] = 1
		var line: PackedVector2Array = lines[i].duplicate()
		# On from its end, then (turned round) on from its start.
		for pass_ in 2:
			while true:
				var tail: Vector2i = key.call(line[line.size() - 1])
				var next := -1
				for j in at.get(tail, []):
					if not used[j]:
						next = j
						break
				if next < 0:
					break
				used[next] = 1
				var more: PackedVector2Array = lines[next].duplicate()
				if key.call(more[0]) != tail:
					more.reverse()
				more.remove_at(0)
				line.append_array(more)
			line.reverse()
		out.append(line)
	return out


## A line of points moved `by` to its left all along (each point along the
## mean of the two stretches at it), for lines that run beside it.
static func offset(points: PackedVector2Array, by: float) -> PackedVector2Array:
	var out := PackedVector2Array()
	out.resize(points.size())
	for i in points.size():
		var before: Vector2 = points[maxi(0, i - 1)]
		var after: Vector2 = points[mini(points.size() - 1, i + 1)]
		var dir := (after - before).normalized()
		out[i] = points[i] + Vector2(-dir.y, dir.x) * by
	return out


## A band's two ends, rounded off with a disc each so it runs into the
## stretches before and after it.
static func ends(points: PackedVector2Array) -> PackedVector2Array:
	return PackedVector2Array([points[0], points[points.size() - 1]]) if points.size() > 1 else points


## A line with every sharp bend (a hex corner a river turns, a mountain's
## switchbacks) rounded off along a short curve, so a band `width` wide
## drawn along it turns smoothly instead of in a point. The gentle bends of
## a meander are left as they are.
static func rounded(points: PackedVector2Array, width: float) -> PackedVector2Array:
	if points.size() < 3:
		return points
	var out := PackedVector2Array([points[0]])
	for i in range(1, points.size() - 1):
		var p: Vector2 = points[i]
		var into: Vector2 = p - points[i - 1]
		var onward: Vector2 = points[i + 1] - p
		if into.length() < 0.01 or onward.length() < 0.01 or absf(into.angle_to(onward)) <= SHARP_BEND:
			out.append(p)
			continue
		var r := minf(width * 0.5, minf(into.length(), onward.length()) * 0.45)
		var start := p - into.normalized() * r
		var end := p + onward.normalized() * r
		for k in ROUNDING_STEPS + 1:
			var t := float(k) / ROUNDING_STEPS
			out.append(start.lerp(p, t).lerp(p.lerp(end, t), t))
	out.append(points[points.size() - 1])
	return out


## A turn sharper than this (radians) is rounded off, in this many steps.
const SHARP_BEND := 0.35
const ROUNDING_STEPS := 6
