class_name EnemyLandRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## enemy_lands.gd (the server decides). Kept from the local engine.

static var _cache := {}


## Rings the enemy lands reach past the edge.
static func rings(data: Dictionary) -> int:
	var sum := 0
	for b in data.enemyLands.bands:
		sum += int(b.rings)
	return sum


## 0 inside the map's radius, 1.. beyond it, -1 past the last band.
static func band_of(data: Dictionary, cell: Vector2i, radius: int) -> int:
	var past := HexMath.distance(cell, Vector2i.ZERO) - radius
	if past <= 0:
		return 0
	var bands: Array = data.enemyLands.bands
	for i in bands.size():
		past -= int(bands[i].rings)
		if past <= 0:
			return i + 1
	return -1


## [{cell, terrain, front, band}], ring by ring outward.
static func lands(data: Dictionary, seed_value: int, radius: int, fronts: Array) -> Array:
	var cache_key := "%d:%d:%s" % [seed_value, radius, ",".join(PackedStringArray(fronts))]
	if _cache.has(cache_key):
		return _cache[cache_key]
	var rng := RngRules.new((seed_value ^ 0x3e7a11d5) & 0xffffffff)
	var noise := NoiseRules.new(rng.callable())
	var out: Array = []
	var depth := rings(data)
	for d in range(radius + 1, radius + depth + 1):
		for cell in HexMath.ring(Vector2i.ZERO, d):
			var front := MapgenRules.front_of(cell)
			if not front in fronts:
				continue
			var band := band_of(data, cell, radius)
			var seam := false
			for n in HexMath.neighbors(cell):
				if HexMath.distance(n, Vector2i.ZERO) > radius:
					var other := MapgenRules.front_of(n)
					if other != front and other in fronts:
						seam = true
						break
			var terrain := String(data.enemyLands.seam)
			if not seam:
				var front_lands: Dictionary = data.enemyLands.fronts[front]
				var v := MapgenRules._fbm(noise, 0.08, LandRules.pixel_x(cell), LandRules.pixel_y(cell)) + float(front_lands.shift) * (band - 1)
				var palette: Array = front_lands.palette
				terrain = String(palette[palette.size() - 1].terrain)
				for entry in palette:
					if v < float(entry.upTo):
						terrain = String(entry.terrain)
						break
			out.append({"cell": cell, "terrain": terrain, "front": front, "band": band})
	if _cache.size() > 16:
		_cache.clear()
	_cache[cache_key] = out
	return out
