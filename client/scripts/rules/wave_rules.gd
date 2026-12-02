class_name WaveRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## sim_waves.gd (the server decides). Kept from the local engine.

const MASK := 0xffffffff


## JavaScript's Math.round: halves go up.
static func js_round(x: float) -> int:
	return int(floor(x + 0.5))


static func rng_for(seed_value: int, index: int, salt: int) -> RngRules:
	return RngRules.new((seed_value ^ RngRules.imul(index + 1, 0x9e3779b1) ^ salt) & MASK)


## How far on the hordes setting out at `at` are (sim/waves.ts waveLevel):
## one level for every usual gap since the first was due.
static func wave_level(data: Dictionary, started_at: int, world_speed: float, at: int) -> int:
	var hours := (float(at - started_at) * world_speed) / TimeRules.MS_PER_HOUR - float(data.waves.graceHours)
	var mean := (float(data.waves.intervalHours[0]) + float(data.waves.intervalHours[1])) / 2.0
	return maxi(0, js_round(hours / mean))


## The units a wave of `index` draws from, with their weights: a tier joins
## from tiers.minWave, and each tier unlocked after a unit's own halves (by
## tiers.fade) how common it is.
static func wave_units(data: Dictionary, front: String, index: int, player_count := 1) -> Array:
	var tiers: Dictionary = data.enemies.tiers
	var unlocked := 0
	for wave in tiers.minWave:
		if int(wave) <= index:
			unlocked += 1
	var out: Array = []
	var defs: Dictionary = data.enemies.fronts[front].units
	for id in defs:
		var def: Dictionary = defs[id]
		var tier := int(def.get("tier", 0)) if def.get("tier") != null else 0
		var from := int(tiers.minWave[tier - 1]) if tier > 0 else int(def.get("minWave", 0))
		# Engines built on site (weight 0) never set out with a wave.
		if float(def.weight) <= 0 or from > index or int(def.get("minPlayers", 1) if def.get("minPlayers") != null else 1) > player_count:
			continue
		out.append([id, float(def.weight) * pow(float(tiers.fade), unlocked - tier) if tier > 0 else float(def.weight)])
	return out


## Splits the size between the front's units by weight, the rest at random.
## `level`: the troops it draws from (wave_units), when not its index.
static func compose_wave(data: Dictionary, front: String, index: int, size: int, seed_value: int, player_count := 1, level := -1) -> Dictionary:
	var units := wave_units(data, front, index if level < 0 else level, player_count)
	var total_weight := 0.0
	for u in units:
		total_weight += u[1]
	var composition := {}
	var assigned := 0
	for u in units:
		var count := floori((size * u[1]) / total_weight)
		if count > 0:
			composition[u[0]] = count
		assigned += count
	var rng := rng_for(seed_value, index, 0xc0)
	while assigned < size:
		var roll := rng.next() * total_weight
		var picked: String = units[-1][0]
		for u in units:
			roll -= u[1]
			if roll < 0:
				picked = u[0]
				break
		composition[picked] = int(composition.get(picked, 0)) + 1
		assigned += 1
	return composition
