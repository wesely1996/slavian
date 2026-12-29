extends Node
## Live updates for the current world over WebSocket. Reconnects with
## backoff; after every (re)connect listeners should refetch the world,
## since updates may have been missed while disconnected.

signal connection_changed(connected: bool)
signal village_updated(village: Dictionary)
signal world_updated(world: Dictionary)
signal waves_updated(world_id: int, waves: Array, leaders: Variant)
signal scouting_updated(world_id: int, missions: Array)
signal battles_updated(world_id: int, battles: Array)
signal raids_updated(world_id: int, raids: Array)
signal caravans_updated(world_id: int, caravans: Array, vault: Dictionary, bounties: Array)
signal expeditions_updated(world_id: int, expeditions: Array)
signal research_updated(world_id: int, research: Array, queue: Array, embers: Variant)
signal heroes_updated(world_id: int, heroes: Array)
signal generals_updated(world_id: int, generals: Array)
signal orders_updated(world_id: int, orders: Array)
signal inbox_updated(world_id: int, notifications: Array, unread: int)
signal chat_received(world_id: int, message: Dictionary)
signal armies_updated(world_id: int, armies: Array)
signal forts_updated(world_id: int, forts: Array)
signal army_groups_updated(world_id: int, groups: Array)

const RETRY_MIN_SEC := 1.0
## Room for one whole message: a running world's view outgrows the
## WebSocket's 64 KiB default, and a message past it closes the connection
## (1009, message too big), losing every update sent with it.
const INBOUND_BUFFER_BYTES := 32 * 1024 * 1024
const RETRY_MAX_SEC := 30.0

var connected := false

var _socket: WebSocketPeer
var _subscribe_sent := false
var _world_id := 0
var _retry_in := 0.0
var _backoff := RETRY_MIN_SEC
## A heartbeat: a ping every PING_SEC while connected; with nothing heard
## for SILENCE_SEC the connection is dead whatever it says (a phone's radio
## slept, a proxy dropped it), and it is opened afresh.
const PING_SEC := 20.0
const SILENCE_SEC := 50.0
var _since_ping := 0.0
var _since_heard := 0.0
## When the app last went to the background (ticks; 0: never).
var _away_since := 0


func watch(world_id: int) -> void:
	stop()
	_world_id = world_id
	_open()


func stop() -> void:
	_world_id = 0
	if _socket:
		_socket.close()
		_socket = null
	_set_connected(false)


func _open() -> void:
	_socket = WebSocketPeer.new()
	_socket.inbound_buffer_size = INBOUND_BUFFER_BYTES
	_subscribe_sent = false
	_since_ping = 0.0
	_since_heard = 0.0
	_socket.handshake_headers = PackedStringArray(["Authorization: Bearer " + Session.token])
	if _socket.connect_to_url(Session.live_url()) != OK:
		_socket = null
		_schedule_retry()


func _process(delta: float) -> void:
	if _world_id == 0:
		return
	if _socket == null:
		_retry_in -= delta
		if _retry_in <= 0.0:
			_open()
		return

	_socket.poll()
	match _socket.get_ready_state():
		WebSocketPeer.STATE_OPEN:
			if not _subscribe_sent:
				_subscribe_sent = true
				_backoff = RETRY_MIN_SEC
				_socket.send_text(JSON.stringify({"type": "subscribe", "worldId": _world_id}))
			while _socket.get_available_packet_count() > 0:
				_since_heard = 0.0
				_handle(_socket.get_packet().get_string_from_utf8())
			_since_ping += delta
			_since_heard += delta
			if _since_ping >= PING_SEC:
				_since_ping = 0.0
				_socket.send_text(JSON.stringify({"type": "ping"}))
			if _since_heard >= SILENCE_SEC:
				watch(_world_id)
		WebSocketPeer.STATE_CLOSED:
			_socket = null
			_set_connected(false)
			_schedule_retry()


func _handle(text: String) -> void:
	var message: Variant = JSON.parse_string(text)
	if not message is Dictionary:
		return
	if message.has("serverTime"):
		Game.note_server_time(message.serverTime)
	match message.get("type", ""):
		"subscribed":
			_set_connected(true)
		"village":
			village_updated.emit(message.village)
		"world":
			world_updated.emit(message.world)
		"waves":
			waves_updated.emit(int(message.worldId), message.waves, message.get("leaders"))
		"scouting":
			scouting_updated.emit(int(message.worldId), message.missions)
		"battles":
			battles_updated.emit(int(message.worldId), message.battles)
		"raids":
			raids_updated.emit(int(message.worldId), message.raids)
		"armies":
			armies_updated.emit(int(message.worldId), message.armies)
			forts_updated.emit(int(message.worldId), message.get("forts", []))
			army_groups_updated.emit(int(message.worldId), message.get("armyGroups", []))
		"notifications":
			inbox_updated.emit(int(message.worldId), message.notifications, int(message.unread))
		"chat":
			chat_received.emit(int(message.worldId), message.message)
		"orders":
			orders_updated.emit(int(message.worldId), message.orders)
		"heroes":
			heroes_updated.emit(int(message.worldId), message.heroes)
		"generals":
			generals_updated.emit(int(message.worldId), message.generals)
		"research":
			research_updated.emit(int(message.worldId), message.research, message.get("researchQueue", []) if message.get("researchQueue") is Array else [], message.get("researchEmbers"))
		"expeditions":
			expeditions_updated.emit(int(message.worldId), message.expeditions)
		"caravans":
			caravans_updated.emit(int(message.worldId), message.caravans, message.vault, message.get("bounties", []) if message.get("bounties") is Array else [])
		"pong":
			pass
		"error":
			push_warning("Live: %s" % message.get("message", ""))


## Back from the background: a phone that slept may have dropped the
## connection without either end noticing (it still reads as open, and
## nothing more arrives). Connect afresh; once subscribed, the screens read
## the world again for what they missed.
func _notification(what: int) -> void:
	if what in [NOTIFICATION_APPLICATION_RESUMED, NOTIFICATION_APPLICATION_FOCUS_IN]:
		# Away a moment (a system dialog): nothing to fear.
		var away := Time.get_ticks_msec() - _away_since if _away_since > 0 else 0
		_away_since = 0
		if _world_id > 0 and away >= 3000:
			watch(_world_id)
	if what in [NOTIFICATION_APPLICATION_PAUSED, NOTIFICATION_APPLICATION_FOCUS_OUT] and _away_since == 0:
		_away_since = Time.get_ticks_msec()


func _schedule_retry() -> void:
	_retry_in = _backoff
	_backoff = minf(_backoff * 2.0, RETRY_MAX_SEC)


func _set_connected(value: bool) -> void:
	if connected != value:
		connected = value
		connection_changed.emit(value)
