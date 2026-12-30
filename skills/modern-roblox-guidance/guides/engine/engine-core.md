---
name: engine-core
description: Structure Roblox scripts around modern RunService phases, Deferred signals, CollectionService tags, Attributes, and safe Instance creation.
category: engine
kind: discipline
maturity: live
last-verified: 2026-12-30
roblox-apis:
  - RunService
  - RunService.PreRender
  - RunService.PreAnimation
  - RunService.PreSimulation
  - RunService.PostSimulation
  - RunService.Heartbeat
  - RunService.BindToRenderStep
  - RunService.BindToSimulation
  - CollectionService
  - CollectionService.GetTagged
  - CollectionService.GetInstanceAddedSignal
  - CollectionService.GetInstanceRemovedSignal
  - CollectionService.CreateCollection
  - Instance.GetAttribute
  - Instance.SetAttribute
  - Instance.GetAttributeChangedSignal
tags:
  - runservice
  - prerender
  - presimulation
  - postsimulation
  - heartbeat
  - collectionservice
  - attributes
  - deferred
  - instance
---

# Modern Roblox Engine Core

## Baseline & Support

- **Status:** `live` across Roblox client and server.
- **Related Guides:** Retrieve `streaming-enabled-models` for `Workspace.StreamingEnabled` handling, `memory-and-connection-cleanup` for leak-proof connection/Instance teardown, and `server-authority` for `RunService:BindToSimulation()` and predicted state.

## Modern Pattern vs. Legacy

`RenderStepped` and `Stepped` are superseded (use the replacements for new work) but not tagged `Deprecated`. Global `wait()` is deprecated and throttled; `task.wait()` replaces it.

| Need | Modern Pattern (`DO`) | Legacy / Discouraged (`DO NOT`) |
| :--- | :--- | :--- |
| Frame render hook (client only) | `RunService.PreRender` (or `BindToRenderStep` when priority matters) | `RunService.RenderStepped` |
| Adjust animation objects (speed, priority) before they are stepped | `RunService.PreAnimation` | — |
| Custom `Motor6D.Transform` changes | `RunService.PreSimulation` | `PreAnimation` (an `Animator` usually overwrites `Transform` right after it) |
| Pre-physics forces and velocities | `RunService.PreSimulation` | `RunService.Stepped` |
| Post-physics reaction | `RunService.PostSimulation` | Relying on `Stepped` for post-step results |
| End-of-frame logic that must run every frame | `RunService.Heartbeat` | `while wait() do` |
| Periodic logic that doesn't need every frame | An event, or a loop with `task.wait(interval)` | `while wait() do` |
| Simulation at a fixed frequency, independent of frame rate | `RunService:BindToSimulation()` (requires `Workspace.UseFixedSimulation`; unsynchronized properties and methods error inside it) | — |
| Shared object behaviors | `CollectionService` tags + `Instance:GetAttribute` / `SetAttribute` | Cloning dozens of identical `Script`s into every lava/door part |
| Creating Instances | Set all properties first, assign `.Parent` last | `Instance.new("Part", parent)` 2-arg overload |
| Signal timing | Set `Workspace.SignalBehavior` to `Deferred` in Studio Properties (`NotScriptable`: scripts cannot set it) | Relying on synchronous `Immediate` re-entrant side effects |

- *Recommendation:* fetch every service via `game:GetService("ServiceName")` at the top of the file, in a variable with the service's name, instead of indexing `game.Players` and similar. `GetService` creates the service if it does not exist yet and works for services with unusual names (`RunService` is named `Run Service`). The Workspace is an exception: `workspace`, `game.Workspace`, and `game:GetService("Workspace")` are all valid; lowercase `game.workspace` is deprecated.
- **DO:** Tag repeated objects with `CollectionService` and run one central controller, backed by a `ModuleScript`. Scripts copied into each part are independent copies.
- **DO:** Assign `.Parent` last instead of passing the second `parent` argument to `Instance.new(className, parent)`. Once an object is parented, the engine listens to its property changes for replication, rendering, and physics, so later assignments cost more and replicate separately. Parenting parts to a `Model` that has no parent yet is fine, since the model has not replicated.
- *Recommendation:* use `Attributes` (`SetAttribute` / `GetAttribute` / `GetAttributeChangedSignal`) on the object itself instead of `StringValue`, `IntValue`, `BoolValue`, or `Folder` + `NumberValue` trees for lightweight metadata. For data shared by many objects, or tables and functions, use a `ModuleScript`.
- **`deltaTime`:** `Heartbeat` and `PreRender` pass the real time since the previous frame. `PreSimulation` and `PostSimulation` pass the time physics is stepped, not accounting for physics throttling, which may deviate from real time in Studio edit mode or at very low frame rates.
- **Periodic work:** `Heartbeat` is commonly used for periodic tasks such as health regeneration, but the performance docs advise using `RunService` events sparingly and running most other code in other events or in a less frequent loop.

## Deferred Signals

- `SignalBehavior.Default` is currently equivalent to `Immediate` and will eventually switch to `Deferred`; template places are already set to `Deferred`.
- **DO:** Write event handlers assuming `Deferred` behavior: they run at the next resumption point, after the change that triggered them, not synchronously. Don't fire an event and read its handler's result on the next line.
- **DO:** Re-check state inside callbacks. `instance.Parent == nil` means the instance is out of the hierarchy, not necessarily destroyed (streaming out also parents to `nil`), and a non-`nil` parent can itself be outside the game. Use `instance:IsDescendantOf(game)` to test whether it is in the `DataModel`.
- `connection:Disconnect()` drops pending handler invocations. Other ways of disconnecting, such as `instance:Destroy()`, still run the handlers of events already pending. Use `signal:Once()` when you only need the first event.

## Tags & Attributes

- All tags on an instance replicate together: when the server adds or removes any tag, tags added locally by a client on that instance are overwritten.
- Attribute types: `string`, `boolean`, `number`, `UDim`, `UDim2`, `BrickColor`, `Color3`, `Vector2`, `Vector3`, `CFrame`, `NumberSequence`, `ColorSequence`, `NumberRange`, `Rect`, `Font`. Setting an unsupported type errors; setting `nil` removes the attribute.
- Attribute names: up to 100 characters, alphanumeric plus `.`, `-`, `/`, and `_`; they cannot start with `RBX`. Server authority has stricter replication limits (see `server-authority`).
- `CollectionService:CreateCollection(query, root)` returns a live `Collection` (`root` defaults to `Workspace`) that runs your callbacks as instances start and stop matching:
  - `OnAdded` and `OnRemoved` fire when an instance joins and leaves; assigning `OnAdded` also fires it for current members.
  - Event, property, and attribute callbacks (such as `OnTouched` or `OnAttributeChanged.X`) are connected to each member and disconnected when it leaves.
  - `RunService` callbacks (such as `OnPreSimulation`) use one connection per event, call the function for every member, and cannot yield.
  - Each callback can be assigned only once. The collection keeps running until `Destroy()` is called or its root is destroyed.

## Core Implementation

Client script (`LocalScript`, or `Script` with `RunContext` set to `Client`) for a visual spin on anchored parts. `SpinSpeed` is in radians per second. It uses `PreSimulation` because the docs advise against the render step unless work must happen right before rendering.

For unanchored parts, prefer an `AngularVelocity` constraint over setting the velocity directly (see `constraint-movers`).

*Recommendation:* don't run this on the server, where every `CFrame` write would have to replicate.

```luau
--!strict

local CollectionService = game:GetService("CollectionService")
local RunService = game:GetService("RunService")

local SPIN_TAG = "SpinningPart"
local DEFAULT_SPEED = 1.5

type SpinState = { speed: number, connection: RBXScriptConnection }

local activeParts: { [BasePart]: SpinState } = {}

local function readSpeed(part: BasePart): number
	local speed = part:GetAttribute("SpinSpeed")
	return if typeof(speed) == "number" then speed else DEFAULT_SPEED
end

local function trackPart(instance: Instance): ()
	if not instance:IsA("BasePart") or activeParts[instance] then
		return
	end
	local part: BasePart = instance
	local connection = part:GetAttributeChangedSignal("SpinSpeed"):Connect(function()
		local state = activeParts[part]
		if state then
			state.speed = readSpeed(part)
		end
	end)
	activeParts[part] = { speed = readSpeed(part), connection = connection }
end

-- Fires when the tag is removed and when the part leaves the DataModel (including stream-out).
local function untrackPart(instance: Instance): ()
	if not instance:IsA("BasePart") then
		return
	end
	local state = activeParts[instance]
	if state then
		state.connection:Disconnect()
		activeParts[instance] = nil
	end
end

CollectionService:GetInstanceAddedSignal(SPIN_TAG):Connect(trackPart)
CollectionService:GetInstanceRemovedSignal(SPIN_TAG):Connect(untrackPart)

for _, instance in CollectionService:GetTagged(SPIN_TAG) do
	trackPart(instance)
end

RunService.PreSimulation:Connect(function(deltaTime: number)
	for part, state in activeParts do
		if part.Anchored then
			part.CFrame *= CFrame.Angles(0, state.speed * deltaTime, 0)
		end
	end
end)
```

## Common AI Anti-Patterns

- **Running heavy work inside `PreRender`:** The engine cannot start rendering the frame until the code finishes. Reserve `PreRender` for camera and frame-locked visual updates; move simulation/gameplay to `PreSimulation`, `PostSimulation`, or `Heartbeat`. Changing the event alone is not enough, since the work still repeats every frame: run it less often, split it across frames with `task.wait()`, or use Parallel Luau (see `parallel-luau-actors`) if it doesn't need the data model.

## Audit Checklist

- [ ] Services obtained via `game:GetService(...)` (or `workspace`); no deprecated `game.workspace`.
- [ ] Zero 2-argument `Instance.new(className, parent)` calls; `.Parent` is assigned last.
- [ ] Modern `RunService` phase matches the work (`PreRender`, `PreAnimation`, `PreSimulation`, `PostSimulation`, `Heartbeat`), and only work that needs every frame runs on it.
- [ ] Event handlers are correct under `Deferred` signals.
- [ ] Repeated world behaviors use `CollectionService` + Attributes instead of per-instance scripts, and clean up on `GetInstanceRemovedSignal` (or `OnRemoved`).

## Sources

- [`RunService` reference](https://create.roblox.com/docs/reference/engine/classes/RunService), [Task scheduler](https://create.roblox.com/docs/performance-optimization/microprofiler/task-scheduler), and [`Workspace.UseFixedSimulation`](https://create.roblox.com/docs/reference/engine/classes/Workspace#UseFixedSimulation)
- [Script computation](https://create.roblox.com/docs/performance-optimization/improve#script-computation)
- [Deferred engine events](https://create.roblox.com/docs/scripting/events/deferred) and [streaming](https://create.roblox.com/docs/workspace/streaming)
- [`CollectionService`](https://create.roblox.com/docs/reference/engine/classes/CollectionService), [`Collection`](https://create.roblox.com/docs/reference/engine/datatypes/Collection), and [Reuse behavior across instances](https://create.roblox.com/docs/onboarding/developers#reuse-behavior-across-instances)
- [`Instance` class](https://create.roblox.com/docs/reference/engine/classes/Instance) and [`Instance.new`](https://create.roblox.com/docs/reference/engine/datatypes/Instance)
- [Instance attributes](https://create.roblox.com/docs/studio/properties#instance-attributes) and [Module data sharing](https://create.roblox.com/docs/scripting/module#data-sharing)
- [Services](https://create.roblox.com/docs/scripting/services), [`GetService`](https://create.roblox.com/docs/reference/engine/classes/ServiceProvider#GetService), [Workspace access in scripts](https://create.roblox.com/docs/workspace#workspace-access-in-scripts), and [`DataModel`](https://create.roblox.com/docs/reference/engine/classes/DataModel)
- [Roblox globals (`wait`)](https://create.roblox.com/docs/reference/engine/globals/RobloxGlobals#wait) and [`task`](https://create.roblox.com/docs/reference/engine/libraries/task)
- [`Motor6D.Transform`](https://create.roblox.com/docs/reference/engine/classes/Motor6D#Transform), [Assemblies](https://create.roblox.com/docs/physics/assemblies), and [`AngularVelocity`](https://create.roblox.com/docs/reference/engine/classes/AngularVelocity)
