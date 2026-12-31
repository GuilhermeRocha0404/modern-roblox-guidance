---
name: parallel-luau-actors
description: Offload heavy CPU work across cores using Actor, ConnectParallel, task.desynchronize, task.synchronize, SharedTable, and SharedTableRegistry.
category: luau
kind: use-case
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - Actor
  - Actor.SendMessage
  - Actor.BindToMessageParallel
  - RBXScriptSignal.ConnectParallel
  - SharedTableRegistry
  - SharedTableRegistry.GetSharedTable
  - SharedTableRegistry.SetSharedTable
  - RunService.Heartbeat
  - RunService.BindToSimulationParallel
  - RunService.BindToAnimationParallel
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
- **Rule of Thumb:** Use Parallel Luau **only** for CPU-heavy, data-parallel workloads (procedural terrain/noise, raycast validation, NPC logic, expensive computation that does not need the data model). *Recommendation:* measure before and after moving a small script to parallel. Long computations can still block other scripts and cause lag in parallel, so split them up.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Parallel execution boundary | Place worker `Script`/`LocalScript` under an `Actor` | Calling `task.desynchronize()` outside an `Actor` (throws runtime error) |
| Parallel event handling | `signal:ConnectParallel(fn)` (for example, `RunService.Heartbeat:ConnectParallel(fn)` every frame) or `actor:BindToMessageParallel(topic, fn)` | Serial `:Connect()` followed by repeated desync/sync churn every line |
| Fixed-frequency parallel simulation or animation step | `RunService:BindToSimulationParallel(fn)` or `RunService:BindToAnimationParallel(fn)`, registered in serial from under an `Actor` | Using them for general parallel work: they have the restrictions of `BindToSimulation` / `BindToAnimation` on unsynchronized properties and methods |
| Cross-actor shared state | `SharedTable` registered via `SharedTableRegistry`, or sent in an `Actor:SendMessage` | Copying huge nested tables through `BindableEvent` or `Actor:SendMessage` every frame (both copy tables) |
| Mutating Instances | Compute in parallel, call `task.synchronize()`, then batch writes | Writing `BasePart.CFrame` or an Instance's `Parent` while desynchronized (the engine can detect and prevent unsafe access) |

- **MANDATORY:** Scripts that call `task.desynchronize()` or `:ConnectParallel()` MUST descend from an `Actor`. A `ModuleScript` stored elsewhere may also call `task.desynchronize()` / `task.synchronize()` if a script under an `Actor` required it, but `script:GetActor()` returns `nil` inside that module.
- **MANDATORY:** Check the thread safety tag of every API member used in parallel: **Unsafe** cannot be read, written, or called; **Read Parallel** can only be read; **Local Safe** can be used within the same `Actor`, but other Actors can only read it (and cannot call it); **Safe** can be used freely. A member with no tag is Unsafe.
- **MANDATORY:** Do not write instance properties (`BasePart`, `Humanoid`, `GuiObject`) or `Parent` during the parallel phase unless the tag allows it; collect results locally or in a `SharedTable`, call `task.synchronize()`, and apply batched mutations in serial.
- **DO:** Divide code into Actors by logic unit; more Actors allow better load balancing, even on devices with fewer cores. For raycast validation, for example, the docs call 64 or more reasonable instead of just 4. Do not split connected logic or create too many: they become hard to maintain.
- **DO:** Expect scripts under the same `Actor` to run sequentially with each other; only different Actors run in parallel. In most situations, do not nest an `Actor` inside another.
- **DO:** Call `require()` in serial, before desynchronizing: it cannot be used in the parallel phase. Each `Actor` runs in its own Luau VM with its own copy of every module, so module-level state is not shared.
- **MANDATORY:** `SharedTable` keys must be strings or nonnegative integers below 2^32, and values must be booleans, numbers, vectors, strings, nested `SharedTable`s, or a serializable data type.
- **MANDATORY:** Use `SharedTable.increment` (existing number keys) or `SharedTable.update` for read-modify-write. Reading a value and then assigning it is not atomic. The `update` function may be called more than once.

## Core Implementation

```luau
--!strict
-- Worker script parented directly under an Actor instance.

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
	-- Entries stay until something sets the key to nil. Here each chunkId is written once,
	-- so whichever script uses the result can clear it afterwards.
	sharedResults[chunkId] = sum / math.max(1, samples)

	-- Switch back to serial ONLY if DataModel mutation is required.
	task.synchronize()
	actor:SetAttribute("LastChunk", chunkId)
end)
```

Coordinator server script, outside any `Actor`. `ChunkWorker` is the script above, stored as a child with `Enabled = false`:

```luau
--!strict

local WORKER_COUNT = 32

local template = script:WaitForChild("ChunkWorker") :: Script
local workers: { Actor } = {}

for _ = 1, WORKER_COUNT do
	local actor = Instance.new("Actor")
	local worker = template:Clone()
	worker.Enabled = true
	worker.Parent = actor
	actor.Parent = script
	table.insert(workers, actor)
end

-- As in the official terrain sample, send from task.defer after parenting the Actors.
task.defer(function()
	for index = 1, 100 do
		local worker = workers[(index - 1) % #workers + 1]
		worker:SendMessage("ComputeChunk", `chunk-{index}`, 42, 256)
	end
end)
```

## Common AI Anti-Patterns

- **Too few or too many Actors:** A handful of Actors limits load balancing, while splitting connected logic across many makes them hard to maintain. The docs also describe Actors replacing the top-level instance of 3D entities such as NPCs.
- **Ping-ponging `task.desynchronize()` / `task.synchronize()` inside a loop:** Each switch to the other phase suspends the script until the next parallel or serial execution phase (a call already in that phase returns immediately). Compute the full batch first, then synchronize once.
- **Sending functions in messages:** `Actor:SendMessage` arguments are passed by copy across Luau VMs (a `SharedTable` is the exception: its data is not copied), and functions cannot be passed.
- **Calling `SharedTableRegistry:GetSharedTable` expecting `nil`:** `GetSharedTable(name)` creates and registers an empty `SharedTable` if none exists; check `SharedTable.size` or store an initialization key if needed.

## Audit Checklist

- [ ] Every parallel entry script verifies `script:GetActor() ~= nil` (modules stored outside the `Actor` get `nil`).
- [ ] DataModel mutations happen after `task.synchronize()`, and every API used in parallel has a thread safety tag that allows it.
- [ ] Actors follow logic units, and there are not so many that they are hard to maintain.
- [ ] Cross-actor state uses `SharedTable` or `Actor:SendMessage` (which copies ordinary tables), storing only documented key and value types in `SharedTable`.

## Sources

- [Parallel Luau](https://create.roblox.com/docs/scripting/multithreading) (thread safety, Actor count, terrain and raycast samples)
- [`Actor`](https://create.roblox.com/docs/reference/engine/classes/Actor), [`task`](https://create.roblox.com/docs/reference/engine/libraries/task), and [`RBXScriptSignal`](https://create.roblox.com/docs/reference/engine/datatypes/RBXScriptSignal)
- [`SharedTable`](https://create.roblox.com/docs/reference/engine/datatypes/SharedTable) and [`SharedTableRegistry`](https://create.roblox.com/docs/reference/engine/classes/SharedTableRegistry)
- [`RunService`](https://create.roblox.com/docs/reference/engine/classes/RunService) (parallel bindings), [`Instance`](https://create.roblox.com/docs/reference/engine/classes/Instance) (`GetActor`), and [bindable events](https://create.roblox.com/docs/scripting/events/bindable) (table copies)
