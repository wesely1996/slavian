class_name TimeUtil
extends RefCounted
## Timestamps from the server are ISO 8601 UTC strings with milliseconds,
## e.g. "2026-10-18T11:43:21.456Z". Internally we use float unix seconds.

## How fast the game's clock runs against the player's (Game.set_time_rate):
## a solo world played at another speed than it was started with. Durations
## on the game's clock are shown in the player's time.
static var rate := 1.0


static func parse_iso(text: String) -> float:
	var date_time := text.trim_suffix("Z").split("T")
	var date := date_time[0].split("-")
	var time := date_time[1].split(":")
	var seconds := float(time[2])
	var whole := {
		"year": int(date[0]), "month": int(date[1]), "day": int(date[2]),
		"hour": int(time[0]), "minute": int(time[1]), "second": int(seconds),
	}
	return Time.get_unix_time_from_datetime_dict(whole) + (seconds - floorf(seconds))


## "45s", "12m 05s", "3h 20m", "2d 4h": `seconds` on the game's clock (a
## countdown, or game hours over the world's speed), told in the player's time.
static func format_duration(seconds: float) -> String:
	return format_real(seconds / rate)


## The same for seconds of the player's own time.
@warning_ignore("integer_division")
static func format_real(seconds: float) -> String:
	var s := maxi(0, ceili(seconds))
	if s < 60:
		return "%ds" % s
	if s < 3600:
		return "%dm %02ds" % [s / 60, s % 60]
	if s < 86400:
		return "%dh %02dm" % [s / 3600, (s % 3600) / 60]
	return "%dd %dh" % [s / 86400, (s % 86400) / 3600]


## A rate per hour on the game's clock (world speed applied), per hour of the
## player's time.
static func per_real_hour(per_hour: float) -> float:
	return per_hour * rate


## The player's time zone: seconds to add to UTC for their local time.
static func local_offset_seconds() -> float:
	return float(Time.get_time_zone_from_system().get("bias", 0)) * 60.0


## "07:30": a unix time as the player's local clock shows it.
static func local_clock(unix: float) -> String:
	return Time.get_datetime_string_from_unix_time(int(unix + local_offset_seconds()), true).substr(11, 5)


## The next time the player's local clock shows `hour`:`minute`, after `now`
## (unix seconds).
static func next_local(now: float, hour: int, minute: int) -> float:
	var local := now + local_offset_seconds()
	var day_start := floorf(local / 86400.0) * 86400.0
	var at := day_start + hour * 3600.0 + minute * 60.0
	if at <= local:
		at += 86400.0
	return at - local_offset_seconds()


## A unix time as the server writes it: "2026-10-18T11:43:00.000Z".
static func to_iso(unix: float) -> String:
	return Time.get_datetime_string_from_unix_time(int(unix)) + ".000Z"
