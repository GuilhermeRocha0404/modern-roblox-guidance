---
name: parallel-luau-actors
description: Offload heavy CPU work across cores using Actor, ConnectParallel, task.desynchronize, task.synchronize, SharedTable, and SharedTableRegistry.
category: luau
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Actor
  - Actor.SendMessage
  - Actor.BindToMessageParallel
  - RBXScriptSignal.ConnectParallel
  - SharedTableRegistry
  - SharedTableRegistry.GetSharedTable
  - SharedTableRegistry.SetSharedTable
  - RunService.Heartbeat
tags:
  - multithreading
  - parallel
  - actor
  - desynchronize
  - synchronize
  - sharedtable
  - cpu
  - worker
---

# Parallel Luau & Actors

## Baseline & Support

- **Status:** `live` on Roblox client and server.
- **Rule of Thumb:** Use Parallel Luau **only** for CPU-heavy, data-parallel workloads (procedural terrain/noise, spatial batch raycasts, boids/AI evaluation, heavy math). Small scripts run slower in parallel due to actor scheduling and synchronization overhead.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Parallel execution boundary | Place worker `Script`/`LocalScript` under an `Actor` | Calling `task.desynchronize()` outside an `Actor` (throws runtime error) |
| Parallel event handling | `signal:ConnectParallel(fn)` or `actor:BindToMessageParallel(topic, fn)` | Serial `:Connect()` followed by repeated desync/sync churn every line |
| Cross-actor shared state | `SharedTable` registered via `SharedTableRegistry` | Copying huge nested tables through `BindableEvent` every frame |
| Mutating Instances | Compute in parallel, call `task.synchronize()`, then batch writes | Writing `BasePart.CFrame` or creating Instances while desynchronized (throws error) |

- **MANDATORY:** Scripts that call `task.desynchronize()` or `:ConnectParallel()` MUST descend from an `Actor`.
- **MANDATORY:** Never mutate the DataModel (`BasePart`, `Humanoid`, `GuiObject`, `Instance.new`) during the parallel phase; collect results locally or in a `SharedTable`, call `task.synchronize()`, and apply batched mutations in serial.
- **DO:** Pool a fixed number of `Actor` workers (e.g., 4–8) rather than creating one `Actor` per enemy or projectile — each `Actor` owns an isolated Luau VM with memory overhead.
- **DO NOT:** Share functions, Instances, Luau `buffer`s, or arbitrary metatables inside `SharedTable` (only primitives, strings, vectors, and nested `SharedTable`s are allowed; `buffer` values throw a runtime error in `SharedTable` — pass buffers via `Actor:SendMessage` or serialize into primitives/strings).

## Core Implementation

```luau
--!strict
-- Worker script parented directly under an Actor instance.

local RunService = game:GetService("RunService")
local SharedTableRegistry = game:GetService("SharedTableRegistry")

local actor = script:GetActor()
assert(actor ~= nil, "Parallel worker script must be a descendant of an Actor")

local sharedResults = SharedTableRegistry:GetSharedTable("TerrainChunks")

actor:BindToMessageParallel("ComputeChunk", function(chunkId: string, seed: number, samples: number)
	-- Already executing in the parallel phase (no DataModel writes allowed here).
	local sum = 0
	for i = 1, samples do
		sum += math.noise(i * 0.05, seed * 0.1, 0)
	end

	-- Atomic write visible to other actors without copying tables.
	sharedResults[chunkId] = sum / math.max(1, samples)

	-- Switch back to serial ONLY if DataModel mutation is required.
	task.synchronize()
	actor:SetAttribute("LastChunk", chunkId)
end)

local heartbeatConn = RunService.Heartbeat:ConnectParallel(function(_dt: number)
	-- Lightweight parallel telemetry example; keep work batched.
	local _count = SharedTable.size(sharedResults)
end)

actor.Destroying:Once(function()
	heartbeatConn:Disconnect()
end)
```

## Common AI Anti-Patterns

- **Spawning hundreds of Actors:** Creating an `Actor` per NPC wastes tens of megabytes of VM memory; shard entities across a small fixed worker pool instead.
- **Ping-ponging `task.desynchronize()` / `task.synchronize()` inside a loop:** Each phase switch yields until the next engine synchronization point. Compute the full batch first, then synchronize once.
- **Calling `SharedTableRegistry:GetSharedTable` expecting `nil`:** `GetSharedTable(name)` creates and registers an empty `SharedTable` if none exists; check `SharedTable.size` or store an initialization key if needed.

## Audit Checklist

- [ ] Every parallel script verifies `script:GetActor() ~= nil`.
- [ ] All DataModel mutations happen strictly after `task.synchronize()`.
- [ ] Worker count is bounded to a small pool (not 1 Actor per entity).
- [ ] Cross-actor state uses `SharedTable` or `Actor:SendMessage`, with zero unsupported Instance references inside `SharedTable`.
