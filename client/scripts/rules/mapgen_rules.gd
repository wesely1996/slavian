class_name MapgenRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## mapgen.gd (the server decides). Kept from the local engine.


## Which front a hex faces, by its angle from the centre (y grows downward).
static func front_of(cell: Vector2i) -> String:
	var angle := atan2(LandRules.pixel_y(cell), LandRules.pixel_x(cell)) * 180.0 / PI
	if angle >= -135 and angle < -45:
		return "north"
	if angle >= -45 and angle < 45:
		return "east"
	if angle >= 45 and angle < 135:
		return "south"
	return "west"


## Fractal noise in roughly [-1, 1].
static func _fbm(noise: NoiseRules, frequency: float, x: float, y: float, octaves := 4) -> float:
	var sum := 0.0
	var amplitude := 1.0
	var norm := 0.0
	var f := frequency
	for i in octaves:
		sum += noise.noise(x * f, y * f) * amplitude
		norm += amplitude
		amplitude *= 0.5
		f *= 2
	return sum / norm
