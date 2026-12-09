class_name SeasonText
## The season (data/seasons.json; server sim/seasons.ts): one game day
## each. A world at normal speed made on its host's clock (clockUtcOffset)
## turns them at that clock's midnight, its first spring never shorter than
## a day (started after midnight: the rest of that day and the next, the
## long spring); a faster world, or one from before the clock, a game day
## from the run's start.

const ORDER := ["spring", "summer", "autumn", "winter"]


## A game day's length in seconds.
static func day_length(data: Dictionary, world: Dictionary) -> float:
	return float(data.seasons.dayHours) * 3600.0 / maxf(0.001, float(world.get("speed", 1)))


## Whether the world's days are the host's: at normal speed, made with its clock.
static func on_host_clock(world: Dictionary) -> bool:
	return world.get("clockUtcOffset") != null and float(world.get("speed", 1)) == 1.0


## When the run's first game day began (unix seconds): the host's midnight
## before the start, or the start itself in a world not on the host's clock.
static func day_zero(data: Dictionary, world: Dictionary, start: float) -> float:
	if not on_host_clock(world):
		return start
	return start - fposmod(start + float(world.clockUtcOffset) * 60.0, day_length(data, world))


## {season, endsAt (unix seconds)} for `world` at `now` (unix seconds);
## {} before the run starts.
static func at(data: Dictionary, world: Dictionary, now: float) -> Dictionary:
	if world.get("startedAt") == null or not data.has("seasons"):
		return {}
	var start := TimeUtil.parse_iso(String(world.startedAt))
	var length := day_length(data, world)
	var zero := day_zero(data, world, start)
	# The long spring: a short first day and the next are both day 0.
	var extra := 1 if on_host_clock(world) and zero < start else 0
	var day := maxi(0, floori((now - zero) / length) - extra)
	var order: Array = data.seasons.order
	return {"season": String(order[day % order.size()]), "endsAt": zero + (day + extra + 1) * length}


## How long the season lasts yet, "HH:mm" (at x1 it runs out at the host's
## midnight); "" while there is more than a game day of it left (the long
## spring's first day).
static func time_left(data: Dictionary, world: Dictionary, now: float) -> String:
	var s := at(data, world, now)
	if s.is_empty():
		return ""
	var left := maxf(0.0, float(s.endsAt) - now)
	if left > day_length(data, world):
		return ""
	var minutes := floori(left / 60.0)
	return "%02d:%02d" % [minutes / 60, minutes % 60]


static func name_of(data: Dictionary, season: String) -> String:
	return UI.t(String(data.seasons.seasons[season].name))


static func description(data: Dictionary, season: String) -> String:
	return UI.t(String(data.seasons.seasons[season].description))


## "Summer · 09:27": the season and how long it lasts yet (the long spring
## without it until its last day).
static func line(data: Dictionary, world: Dictionary, now: float) -> String:
	var s := at(data, world, now)
	if s.is_empty():
		return ""
	var left := time_left(data, world, now)
	return name_of(data, s.season) if left == "" else "%s · %s" % [name_of(data, s.season), left]


## The season's description and when the next comes.
static func tooltip(data: Dictionary, world: Dictionary, now: float) -> String:
	var s := at(data, world, now)
	if s.is_empty():
		return ""
	var order: Array = data.seasons.order
	var next := String(order[(order.find(s.season) + 1) % order.size()])
	return "%s\n%s" % [description(data, s.season), UI.t("%s in %s") % [name_of(data, next), TimeUtil.format_duration(maxf(0.0, float(s.endsAt) - now))]]
