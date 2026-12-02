class_name LocalMercy
extends RefCounted
## Mokosh's mercy for the local engine (sim/mercy.ts, scheduler/mercy.ts):
## a catch-up blessing for one player who joins a run under way or is left
## with no village standing, stronger and longer the older the run.

const DAY_MS := 24 * 3600000

const NOTICES := {
	"joined": "You came late to the fight, and Mokosh watches over you: for {hours} game hours your villages produce {production}% more and build and train {speed}% faster.",
	"homeless": "Your villages are ashes, and Mokosh watches over you: for {hours} game hours your villages produce {production}% more and build and train {speed}% faster.",
}


## mercyFor: {power, hours} for a player blessed at `at`.
static func mercy_for(data: Dictionary, world: Dictionary, at: int) -> Dictionary:
	var m: Dictionary = data.events.blessings.mercy
	var days := 0
	if world.get("startedAt") != null:
		days = maxi(0, floori(float(at - int(world.startedAt)) * float(world.speed) / DAY_MS))
	return {"power": minf(float(m.maxPower), float(m.basePower) + float(m.powerPerDay) * days),
		"hours": minf(float(m.maxHours), float(m.baseHours) + float(m.hoursPerDay) * days)}


## mercyBonuses: each effect times the power (none without one).
static func mercy_bonuses(data: Dictionary, power: Variant) -> Dictionary:
	if power == null or float(power) == 0.0:
		return {}
	var out := {}
	var effects: Dictionary = data.events.blessings.mercy.effects
	for key in effects:
		out[key] = float(effects[key]) * float(power)
	return out


## grantMercy: blesses the player from `at`; already blessed, the stronger
## power and the later end are kept.
static func grant(server: LocalServer, world: Dictionary, account_id: int, reason: String, at: int, changed: Array) -> void:
	var member := server.member_of(world, account_id)
	if member.is_empty():
		return
	var fresh := mercy_for(server.data, world, at)
	if float(fresh.power) <= 0.0:
		return
	var ends := LocalTime.ms(at + float(fresh.hours) * 3600000.0 / float(world.speed))
	var active: bool = member.get("mercyUntil") != null and int(member.mercyUntil) > at
	var until: int = int(member.mercyUntil) if active and int(member.mercyUntil) > ends else ends
	var power := maxf(float(fresh.power), float(member.get("mercyPower", 0.0)) if active else 0.0)
	member.mercyUntil = until
	member.mercyPower = power
	server.schedule(world, until, "mercy_end", {"accountId": account_id, "until": until})
	server.refresh_bonuses(world, account_id, at, changed)
	var effects: Dictionary = server.data.events.blessings.mercy.effects
	LocalInbox.tell(server, world, account_id, {"kind": "event", "tier": "push", "title": "Mokosh's mercy", "body": NOTICES[reason],
		"vars": {"hours": roundi(float(until - at) * float(world.speed) / 3600000.0), "production": roundi(float(effects.get("production.all", 0)) * power * 100.0),
			"speed": roundi(-float(effects.get("buildTime", 0)) * power * 100.0)}}, at)
	changed.append(["world"])


## mercy_end: the mercy passes (unless it was lengthened since).
static func on_mercy_end(server: LocalServer, world: Dictionary, event: Dictionary, changed: Array) -> void:
	var account_id := int(event.payload.accountId)
	var member := server.member_of(world, account_id)
	if member.is_empty() or member.get("mercyUntil") == null or int(member.mercyUntil) != int(event.payload.until):
		return
	member.mercyUntil = null
	member.mercyPower = null
	server.refresh_bonuses(world, account_id, int(event.dueAt), changed)
	LocalInbox.tell(server, world, account_id, {"kind": "event", "tier": "digest", "title": "Mokosh's mercy has passed", "body": "Your villages stand on their own again.", "vars": {}}, int(event.dueAt))
	changed.append(["world"])
