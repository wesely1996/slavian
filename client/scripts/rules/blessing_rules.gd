class_name BlessingRules
extends RefCounted
## Rules the screens use to show what the server will do, as its
## cmd_blessings.gd (the server decides). Kept from the local engine.


static func has(world: Dictionary, god: String) -> bool:
	return world.get("blessings", {}).get(god) != null


## db/worlds.ts blessingCount.
static func count(world: Dictionary) -> int:
	return (1 if has(world, "water") else 0) + (1 if has(world, "forge") else 0)


## lastingHatred: what every horde of `front` takes for good.
static func lasting_hatred(data: Dictionary, world: Dictionary, front: String) -> float:
	return count(world) * float(data.events.blessings.northHatred) if front == "north" else 0.0
