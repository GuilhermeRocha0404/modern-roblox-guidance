---
name: memory-and-connection-cleanup
description: Prevent memory leaks by cleaning up RBXScriptConnections, threads, and player state using Instance.Destroying, Once, and scoped janitor/trove lifecycles.
category: engine
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Instance.Destroying
  - Instance.Destroy
  - RBXScriptSignal.Once
  - RBXScriptConnection.Disconnect
  - Players.PlayerRemoving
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
- **Why It Matters:** Long-running Roblox servers accumulate leaked `RBXScriptConnection`s, strong references to `Player` / `Character` objects, and orphaned `task.delay` threads until server memory climbs and crashes the instance.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| One-shot event listener | `signal:Once(fn)` | Manual `:Connect` + self-disconnect variable |
| Reacting to Instance destruction | `instance.Destroying:Once(cleanup)` (or `CollectionService:GetInstanceRemovedSignal` for client `StreamingEnabled` objects, since stream-out does NOT fire `Destroying`) | `AncestryChanged` (fires on reparenting too, not only destruction) |
| Grouping cleanup for an entity/UI | Lightweight scoped `Cleanup` / Trove helper | Scattered connection variables forgotten on early return |
| Per-player server caches | Clear `cache[player] = nil` inside `Players.PlayerRemoving` | Storing `[Player]` keys forever (prevents GC of the entire player tree) |

- **MANDATORY:** Every `:Connect()` to a long-lived service (`RunService`, `Players`, `UserInputService`, `CollectionService`) created for a short-lived object (character, UI panel, tool, streamed model) MUST be disconnected when that object ends.
- **MANDATORY:** Remove `Player` keys from every server table inside `Players.PlayerRemoving` — keeping a strong reference to a departed `Player` pins its `PlayerGui`, `Backpack`, and `Character` references in memory.
- **DO:** Call `instance:Destroy()` instead of `instance.Parent = nil` when permanently disposing of an Instance; setting `.Parent = nil` does NOT fire `Destroying` or disconnect internal connections.
- **DO:** Know `Workspace.PlayerCharacterDestroyBehavior` (set in Studio): when enabled, the engine calls `Destroy()` on a replaced character and on the `Player` object when the player leaves. Your own tables keyed by `Player` still need clearing.
- **DO NOT:** Rely on `weak` tables (`__mode = "k"`) as a substitute for explicit cleanup on `RBXScriptConnection` closures — closures capturing the key keep it strongly reachable.

## Core Implementation

```luau
--!strict

export type CleanupTask = RBXScriptConnection | Instance | thread | () -> ()

export type Scope = {
	_tasks: { CleanupTask },
	add: <T>(self: Scope, item: T & CleanupTask) -> T,
	clean: (self: Scope) -> (),
}

local Scope = {}
Scope.__index = Scope

function Scope.new(): Scope
	local self = {
		_tasks = {} :: { CleanupTask },
	}
	return setmetatable(self, Scope) :: any
end

function Scope.add<T>(self: Scope, item: T & CleanupTask): T
	table.insert(self._tasks, item)
	return item
end

function Scope.clean(self: Scope): ()
	for index = #self._tasks, 1, -1 do
		local item = self._tasks[index]
		self._tasks[index] = nil
		if typeof(item) == "RBXScriptConnection" then
			item:Disconnect()
		elseif typeof(item) == "Instance" then
			item:Destroy()
		elseif typeof(item) == "thread" then
			if item ~= coroutine.running() and coroutine.status(item) == "suspended" then
				pcall(task.cancel, item)
			end
		elseif typeof(item) == "function" then
			item()
		end
	end
end

return Scope
```

## Common AI Anti-Patterns

- **Using `instance.Parent = nil` to "delete" objects:** Leaves connections alive and never triggers `Destroying`. Always call `:Destroy()`.
- **Connecting inside `CharacterAdded` without disconnecting on `CharacterRemoving` / `Destroying`:** Every respawn stacks another live `Heartbeat` or `PreRender` listener.
- **Holding strong references to destroyed or streamed-out `BasePart`s in global registries:** Always prune maps on `Destroying`, and for client-side `Workspace` objects under `StreamingEnabled`, also clean up via `CollectionService:GetInstanceRemovedSignal` because stream-out parents objects to `nil` without firing `Destroying`.

## Audit Checklist

- [ ] Every listener on long-lived services has a matching `:Disconnect()` path.
- [ ] One-off listeners use `:Once(...)`.
- [ ] Server tables keyed by `Player` or `UserId` are cleared on `Players.PlayerRemoving`.
- [ ] Disposed Instances call `:Destroy()`, never `.Parent = nil`.
