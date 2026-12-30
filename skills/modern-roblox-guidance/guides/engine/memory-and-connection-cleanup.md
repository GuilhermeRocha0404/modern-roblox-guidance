---
name: memory-and-connection-cleanup
description: Prevent memory leaks by cleaning up RBXScriptConnections, threads, and player state using Instance.Destroying, Once, and scoped janitor/trove lifecycles.
category: engine
kind: use-case
maturity: live
last-verified: 2026-12-30
roblox-apis:
  - Instance.Destroying
  - Instance.Destroy
  - RBXScriptSignal.Once
  - RBXScriptConnection.Disconnect
  - Players.PlayerRemoving
  - Player.CharacterRemoving
  - Workspace.PlayerCharacterDestroyBehavior
tags:
  - memory
  - leak
  - cleanup
  - connection
  - disconnect
  - destroying
  - trove
  - maid
  - gc
---

# Memory & Connection Cleanup

## Baseline & Support

- **Status:** `live` across Roblox client and server.
- **Why It Matters:** Servers can stay online for many days, so leaks add up there. Common sources are `RBXScriptConnection`s that are never disconnected and tables that keep `Player` / `Character` objects. A server that runs out of memory shuts down.
- **Where to look:** In the Developer Console, a growing `LuaHeap` suggests a leak, a steadily growing `InstanceCount` suggests references to instances that are never released, and `PlaceScriptMemory` breaks memory down by script.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| One-shot event listener | `signal:Once(fn)` | Manual `:Connect` + self-disconnect variable |
| Reacting to Instance destruction | `instance.Destroying:Once(cleanup)` | `AncestryChanged` (fires on reparenting too, not only destruction) |
| Reacting to stream-out on the client | `CollectionService:GetInstanceRemovedSignal(tag)` | `Destroying` (it fires on `Destroy()`; stream-out only parents to `nil`) |
| Grouping cleanup for an entity/UI | *Recommendation:* a scoped cleanup helper (below, or a community library such as Trove) | Scattered connection variables forgotten on early return |
| Per-player server caches | Clear `cache[player] = nil` inside `Players.PlayerRemoving` | Storing `[Player]` keys forever |
| Departed players and replaced characters | Enable `Workspace.PlayerCharacterDestroyBehavior` in Studio, or destroy them manually | Assuming the engine always destroys them |

- **MANDATORY:** Every `:Connect()` to a long-lived service (`RunService`, `Players`, `UserInputService`, `CollectionService`) created for a short-lived object (character, UI panel, tool, streamed model) MUST be disconnected when that object ends. An active connection keeps its callback, and every value the callback references, out of garbage collection.
- **MANDATORY:** Remove `Player` keys from every server table inside `Players.PlayerRemoving`. Otherwise the table grows with every player who joins, each entry keeps a reference to a departed `Player`, and code that iterates over the table gets slower.
- **DO:** Handle departed players explicitly. Per the performance docs, the engine doesn't automatically destroy the `Player` object and character model after a user leaves, so connections to them keep consuming memory. With `Workspace.PlayerCharacterDestroyBehavior` set to `Enabled` (Studio only, not scriptable), the engine calls `Destroy()` on a replaced character and on the `Player` that leaves. Your own tables keyed by `Player` still need clearing.
- **DO:** Call `instance:Destroy()` instead of `instance.Parent = nil` when permanently disposing of an Instance; setting `.Parent = nil` does NOT fire `Destroying` or disconnect its connections. Use `.Parent = nil` only to remove an object temporarily.
- **DO:** Clear variables and table entries that reference a destroyed instance (or its descendants). A destroyed instance is only released once no reference to it remains.
- **DO:** Account for `Deferred` signals in `Destroying` handlers: they run after the instance was destroyed, not before. A script connected to its own `Destroying` event is destroyed first, so its callback never runs.
- *Recommendation:* cancel pending `task.delay` threads you no longer need with `task.cancel()`; until they fire, they hold whatever their callback references.
- **DO NOT:** Rely on `weak` tables (`__mode = "k"`) as a substitute for explicit cleanup on `RBXScriptConnection` closures — closures capturing the key keep it strongly reachable. Don't use a weak table to track whether an `Instance` still exists either: Luau can collect the reference while the instance is alive.

## Core Implementation

A single-use scope. Tasks run in reverse order, an error in one task doesn't stop the others, and anything added after `clean()` is cleaned immediately (for example, when an async call finishes late).

```luau
--!strict
-- Usage:
--   local scope = Scope.new()
--   scope:add(RunService.Heartbeat:Connect(onHeartbeat))
--   scope:add(task.delay(10, onTimeout))
--   panel.Destroying:Once(function() scope:clean() end)

export type CleanupTask = RBXScriptConnection | Instance | thread | () -> ()

export type Scope = {
	_tasks: { CleanupTask },
	_cleaned: boolean,
	add: <T>(self: Scope, item: T & CleanupTask) -> T,
	clean: (self: Scope) -> (),
}

local Scope = {}
Scope.__index = Scope

local function cleanupItem(item: CleanupTask): ()
	if typeof(item) == "RBXScriptConnection" then
		item:Disconnect()
	elseif typeof(item) == "Instance" then
		item:Destroy()
	elseif typeof(item) == "thread" then
		-- The running thread, or one that resumed another coroutine, may not be cancellable:
		-- it is skipped and keeps running.
		if item ~= coroutine.running() and coroutine.status(item) == "suspended" then
			task.cancel(item)
		end
	elseif typeof(item) == "function" then
		item()
	end
end

local function runCleanup(item: CleanupTask): ()
	local ok, err = pcall(cleanupItem, item)
	if not ok then
		warn(`Cleanup task failed: {tostring(err)}`)
	end
end

function Scope.new(): Scope
	local self = {
		_tasks = {} :: { CleanupTask },
		_cleaned = false,
	}
	return setmetatable(self, Scope) :: any
end

function Scope.add<T>(self: Scope, item: T & CleanupTask): T
	if self._cleaned then
		runCleanup(item)
	else
		table.insert(self._tasks, item)
	end
	return item
end

function Scope.clean(self: Scope): ()
	self._cleaned = true
	for index = #self._tasks, 1, -1 do
		local item = self._tasks[index]
		self._tasks[index] = nil
		runCleanup(item)
	end
end

return Scope
```

Manual alternative to `PlayerCharacterDestroyBehavior` (server script):

```luau
--!strict

local Players = game:GetService("Players")

local joinTimes: { [Player]: number } = {}

local function onPlayerAdded(player: Player): ()
	joinTimes[player] = os.clock()
	player.CharacterRemoving:Connect(function(character: Model)
		task.defer(character.Destroy, character)
	end)
end

Players.PlayerAdded:Connect(onPlayerAdded)
for _, player in Players:GetPlayers() do
	onPlayerAdded(player)
end

Players.PlayerRemoving:Connect(function(player: Player)
	joinTimes[player] = nil
	-- Destroying the player also disconnects its CharacterRemoving connection.
	task.defer(player.Destroy, player)
end)
```

## Common AI Anti-Patterns

- **Using `instance.Parent = nil` to "delete" objects:** Leaves connections alive and never triggers `Destroying`. Call `:Destroy()`.
- **Connecting inside `CharacterAdded` without disconnecting on `CharacterRemoving` / `Destroying`:** Every respawn stacks another live `Heartbeat` or `PreRender` listener.
- **Holding strong references to destroyed or streamed-out `BasePart`s in global registries:** Prune maps on `Destroying`, and for client-side `Workspace` objects under `StreamingEnabled`, also clean up via `CollectionService:GetInstanceRemovedSignal` on a tag (see `streaming-enabled-models`).

## Audit Checklist

- [ ] Every listener on long-lived services has a matching `:Disconnect()` path.
- [ ] One-off listeners use `:Once(...)`.
- [ ] Server tables keyed by `Player` or `UserId` are cleared on `Players.PlayerRemoving`.
- [ ] Departed `Player` objects and old characters are destroyed (`PlayerCharacterDestroyBehavior` or manually).
- [ ] Permanently disposed Instances call `:Destroy()`, never `.Parent = nil`, and references to them are cleared.

## Sources

- [Script memory usage](https://create.roblox.com/docs/performance-optimization/improve#script-memory-usage) and [server crashes chart](https://create.roblox.com/docs/production/analytics/crashes)
- [`Instance`](https://create.roblox.com/docs/reference/engine/classes/Instance) (`Destroy`, `Destroying`, `AncestryChanged`, `Parent`) and [Deferred engine events](https://create.roblox.com/docs/scripting/events/deferred)
- [`RBXScriptSignal`](https://create.roblox.com/docs/reference/engine/datatypes/RBXScriptSignal), [`task`](https://create.roblox.com/docs/reference/engine/libraries/task), and [`coroutine`](https://create.roblox.com/docs/reference/engine/libraries/coroutine)
- [`PlayerCharacterDestroyBehavior`](https://create.roblox.com/docs/reference/engine/enums/PlayerCharacterDestroyBehavior)
- [`CollectionService:GetInstanceRemovedSignal`](https://create.roblox.com/docs/reference/engine/classes/CollectionService#GetInstanceRemovedSignal)
- [Metatables: weak tables](https://create.roblox.com/docs/luau/metatables) and [streaming out](https://create.roblox.com/docs/workspace/streaming#stream-out)
