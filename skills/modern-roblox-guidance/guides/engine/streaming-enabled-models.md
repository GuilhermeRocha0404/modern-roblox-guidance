---
name: streaming-enabled-models
description: Write StreamingEnabled-safe client code using ModelStreamingMode (Atomic, Persistent, PersistentPerPlayer) and streaming lifecycle events.
category: engine
kind: use-case
maturity: live
last-verified: 2026-12-30
roblox-apis:
  - Workspace.StreamingEnabled
  - Model.ModelStreamingMode
  - Model.AddPersistentPlayer
  - Model.RemovePersistentPlayer
  - CollectionService.GetInstanceAddedSignal
  - CollectionService.GetInstanceRemovedSignal
  - Player.RequestStreamAroundAsync
  - Player.AddReplicationFocus
  - Player.RemoveReplicationFocus
  - Workspace.PersistentLoaded
tags:
  - streaming
  - streamingenabled
  - atomic
  - persistent
  - waitforchild
  - replication
  - memory
---

# StreamingEnabled-Safe Models & Client Code

## Baseline & Support

- **Status:** `live` (`Workspace.StreamingEnabled` is enabled by default for new places created in Studio and required for Server Authority). It cannot be set from a script, and it only affects descendants of `Workspace`.
- **Rule of Thumb:** On the client, assume any `BasePart` or model in `Workspace`, and their descendants, can stream in late or stream out. `Persistent` models (and `PersistentPerPlayer` ones, for that player) never stream out, but still arrive after the player joins.
- **Exceptions:** Regions inside `StreamingMinRadius` never stream out. Models with no `BasePart` descendants, and instances created or cloned by client scripts, are also exempt from streaming out, unless placed under a `BasePart` or a server-created instance, respectively.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Interactive prop / vehicle / NPC model | `Model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic` | Scattering `WaitForChild()` chains across every child part |
| Critical global landmark/hub | `Model.ModelStreamingMode = Enum.ModelStreamingMode.Persistent` (sparingly) | Disabling `StreamingEnabled` for the entire game |
| Player-specific persistent object (owned vehicle/plot) | `ModelStreamingMode.PersistentPerPlayer` + `model:AddPersistentPlayer(player)` | Marking every player's plot `Persistent` for all players |
| Teleporting a player across the map | `player:RequestStreamAroundAsync(targetPos)` before moving the character | Moving into unstreamed areas (streaming pause or other undesirable behavior) |
| Area that must stay loaded until released | Server only: `player:AddReplicationFocus(part)`, then `player:RemoveReplicationFocus(part)`, on a limited basis (each focus adds server work) | Repeated `RequestStreamAroundAsync` calls (temporary effect) |
| Client scripts discovering world objects | `CollectionService:GetInstanceAddedSignal` + `GetInstanceRemovedSignal` | Indexing `workspace.Map.Shop.Door` at startup |

- **MANDATORY:** Never index deep `workspace.*` hierarchies directly on the client: it errors if any instance in the path isn't streamed in. Choose by intent:
  - Behavior attached to many objects: `CollectionService` added/removed signals, so objects initialize when streamed in and clean up when streamed out.
  - The script cannot proceed without the instance: `WaitForChild()`, with a timeout if it may never stream in.
  - The script can proceed without it: `FindFirstChild()` and a `nil` check.
- **DO:** Use `Enum.ModelStreamingMode.Atomic` for logical gameplay models (chests, turrets, doors, vehicles) so all **initial** descendants arrive together. You still need `WaitForChild()` (or a tag signal) for the model itself, and instances added to the model later are not covered by the guarantee.
- **DO:** Reserve `Persistent` for small, always-referenced global structures — persistent models never stream out and permanently occupy client memory. They arrive soon after the player joins, so wait for `Workspace.PersistentLoaded` before using them.
- **DO:** Change `ModelStreamingMode` only in Studio or in server scripts, never in a `LocalScript` (undefined behavior).
- `PersistentPerPlayer` models behave as `Atomic` for every other player. `RemovePersistentPlayer()` returns the model to `Atomic` for that player; it stays while within the target radius.
- **DO NOT:** Assume an `Instance` in `Workspace` sent over a `RemoteEvent` is present on arrival: it may not have replicated yet, or may never stream in, and using the reference then errors. `nil`-check it and skip, or send a name or path and call `WaitForChild()` with a timeout. A path alone has the same problem, and so does any ID the client must resolve to an instance. You can also call `RequestStreamAroundAsync` first (makes presence likely, not guaranteed). For a must-have, use `PersistentPerPlayer`; a newly created model can still take time to replicate.
- **DO:** Remember that client-side physics only runs in streamed areas, even for `Persistent` instances. Pre-stream the area or add a replication focus where a player-owned object must keep simulating.

## Recommended `Workspace` Settings

Set these in Studio; they cannot be set from game scripts.

| Property | Recommended value |
| :--- | :--- |
| `ModelStreamingBehavior` | `Improved` (models with parts stream in only when one of their parts is eligible) |
| `StreamOutBehavior` | `Opportunistic` (can unload beyond the target radius without memory pressure) |
| `StreamingIntegrityMode` | `PauseOutsideLoadedArea` |
| `StreamingMinRadius` / `StreamingTargetRadius` | Defaults: `64` / `1024` |
| `EnableSLIMAvatars` | `Enabled` (renders R15 avatars as lightweight stand-ins when appropriate) |

`PredictiveStreamingMode` is opt-in: it pre-streams likely areas such as respawn locations.

## Core Implementation

Server: pre-stream a destination and assign a player-owned vehicle.

```luau
--!strict

local STREAM_TIMEOUT = 5

-- If a client requested this teleport, validate the destination on the server first.
local function teleportCharacter(player: Player, destination: CFrame): boolean
	-- The request is abandoned after the timeout or if the client is low on memory,
	-- and it returns nothing: a successful pcall does not guarantee the area is loaded.
	local ok, err = pcall(function()
		player:RequestStreamAroundAsync(destination.Position, STREAM_TIMEOUT)
	end)
	if not ok then
		warn(`RequestStreamAroundAsync failed for {player.Name}: {tostring(err)}`)
	end

	-- The call yields, so read the character only now.
	local character = player.Character
	if not character or not character:IsDescendantOf(game) then
		return false
	end
	character:PivotTo(destination)
	return true
end

local function assignOwnedVehicle(player: Player, vehicleModel: Model, spawnCFrame: CFrame): ()
	vehicleModel.ModelStreamingMode = Enum.ModelStreamingMode.PersistentPerPlayer
	vehicleModel:AddPersistentPlayer(player)
	vehicleModel:PivotTo(spawnCFrame)
end

local function releaseOwnedVehicle(player: Player, vehicleModel: Model): ()
	vehicleModel:RemovePersistentPlayer(player)
end

return {
	teleportCharacter = teleportCharacter,
	assignOwnedVehicle = assignOwnedVehicle,
	releaseOwnedVehicle = releaseOwnedVehicle,
}
```

Client: attach behavior to tagged `Atomic` door models as they stream in and out.

```luau
--!strict

local CollectionService = game:GetService("CollectionService")

local DOOR_TAG = "InteractiveDoor"
local connections: { [Instance]: RBXScriptConnection } = {}

local function onDoorAdded(door: Instance): ()
	if connections[door] then
		return
	end
	-- The door model is Atomic, so its initial descendants are already present.
	local prompt = door:FindFirstChildWhichIsA("ProximityPrompt", true)
	if prompt then
		connections[door] = prompt.Triggered:Connect(function()
			print(`Opening {door.Name}`)
		end)
	end
end

local function onDoorRemoved(door: Instance): ()
	local connection = connections[door]
	if connection then
		connection:Disconnect()
		connections[door] = nil
	end
end

CollectionService:GetInstanceAddedSignal(DOOR_TAG):Connect(onDoorAdded)
CollectionService:GetInstanceRemovedSignal(DOOR_TAG):Connect(onDoorRemoved)
for _, door in CollectionService:GetTagged(DOOR_TAG) do
	onDoorAdded(door)
end
```

## Common AI Anti-Patterns

- **`WaitForChild()` without a timeout on streamed objects:** `workspace:WaitForChild("BossArena")` can yield indefinitely if the object never streams in, for example when the player stays far away.
- **Leaking client state on stream-out:** The instance is parented to `nil`, not destroyed. Tag the model and use `GetInstanceRemovedSignal` to clear table entries and connections; otherwise they stay in memory and can be duplicated on re-entry.
- **Treating added/removed signals as real spawns:** They also fire on stream in/out, and the signal alone can't tell the difference. Mark the first spawn with an attribute if effects must play once. *Recommendation:* set it on the server, since client-only changes can be lost on stream-out.
- **Trusting client-side reads of the whole world:** `GetChildren()`, raycasts, and other spatial queries only see streamed-in content, and a streamed-out part returns its last replicated, possibly stale, `Position`. Run checks that need the full world on the server.
- **Relying on local-only changes:** Client-side property changes can be lost when an instance streams out and back in.
- **Marking the entire map `Persistent`:** Persistent models are not meant to circumvent streaming; overuse permanently occupies memory and may hurt performance.

## Audit Checklist

- [ ] Client code uses `CollectionService` hooks, `WaitForChild()`, or `nil` checks instead of direct `workspace.*` indexing.
- [ ] Logical interactive models use `ModelStreamingMode.Atomic`.
- [ ] `Persistent` is restricted to minimal global objects; player-owned objects use `PersistentPerPlayer`.
- [ ] Long-distance teleports call `player:RequestStreamAroundAsync(position)` before moving characters.
- [ ] Tested with `StreamingTargetRadius` at its minimum (`64`), including teleports and returning to areas already visited.

## Sources

- [Instance streaming](https://create.roblox.com/docs/workspace/streaming) and [Techniques and conversion](https://create.roblox.com/docs/workspace/streaming/techniques)
- [`Model`](https://create.roblox.com/docs/reference/engine/classes/Model) and [`ModelStreamingMode`](https://create.roblox.com/docs/reference/engine/enums/ModelStreamingMode)
- [`CollectionService`](https://create.roblox.com/docs/reference/engine/classes/CollectionService) and [`Player:AddReplicationFocus`](https://create.roblox.com/docs/reference/engine/classes/Player#AddReplicationFocus)
- [`Player:RequestStreamAroundAsync`](https://create.roblox.com/docs/reference/engine/classes/Player#RequestStreamAroundAsync) and [`Workspace.PersistentLoaded`](https://create.roblox.com/docs/reference/engine/classes/Workspace#PersistentLoaded)
- [`Instance:WaitForChild`](https://create.roblox.com/docs/reference/engine/classes/Instance#WaitForChild), [`RemoteFunction` streaming precautions](https://create.roblox.com/docs/reference/engine/classes/RemoteFunction), and [Server authority](https://create.roblox.com/docs/projects/server-authority)
