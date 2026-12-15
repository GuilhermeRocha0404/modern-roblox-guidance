---
name: engine-core
description: Structure Roblox scripts around modern RunService phases, Deferred signals, CollectionService tags, Attributes, and safe Instance creation.
category: engine
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - RunService
  - RunService.PreRender
  - RunService.PreAnimation
  - RunService.PreSimulation
  - RunService.PostSimulation
  - RunService.Heartbeat
  - CollectionService
  - CollectionService.GetTagged
  - CollectionService.GetInstanceAddedSignal
  - CollectionService.GetInstanceRemovedSignal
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
- **Related Guides:** Retrieve `streaming-enabled-models` for `Workspace.StreamingEnabled` handling and `memory-and-connection-cleanup` for leak-proof connection/Instance teardown.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Deprecated (`DO NOT`) |
| :--- | :--- | :--- |
| Frame render hook (client) | `RunService.PreRender` (or `BindToRenderStep` when priority matters) | `RunService.RenderStepped` |
| Pre-animation rigging | `RunService.PreAnimation` | Guessing timing inside `RenderStepped` |
| Pre-physics forces | `RunService.PreSimulation` | `RunService.Stepped` |
| Post-physics reaction | `RunService.PostSimulation` | Relying on `Stepped` for post-step results |
| General end-of-frame logic | `RunService.Heartbeat` | Polling loops (`while wait() do`) |
| Shared object behaviors | `CollectionService` tags + `Instance:GetAttribute` / `SetAttribute` | Cloning dozens of identical `Script`s into every lava/door part |
| Creating Instances | Set all properties first, assign `.Parent` last | `Instance.new("Part", parent)` 2-arg overload |
| Signal timing | Set `Workspace.SignalBehavior` to `Deferred` in Studio Properties (`NotScriptable` at runtime) | Relying on synchronous `Immediate` re-entrant side effects |

- **MANDATORY:** Always fetch services via `game:GetService("ServiceName")` at the top of the file — never index `game.Workspace` or `game.Players` directly (except the `workspace` global).
- **MANDATORY:** Never pass the second `parent` argument to `Instance.new(className, parent)`. Parenting first triggers replication and property-changed listeners on every subsequent property assignment.
- **DO:** Use `Attributes` (`SetAttribute` / `GetAttribute` / `GetAttributeChangedSignal`) instead of `StringValue`, `IntValue`, or `BoolValue` objects for lightweight metadata.
- **DO:** Write event handlers assuming `Deferred` signal behavior: validate that an instance still exists (`instance.Parent ~= nil`) inside callbacks rather than assuming immediate synchronous execution.

## Core Implementation

```luau
--!strict

local CollectionService = game:GetService("CollectionService")
local RunService = game:GetService("RunService")

local HAZARD_TAG = "SpinningHazard"
local activeParts: { [BasePart]: number } = {}

local function trackHazard(instance: Instance): ()
	if not instance:IsA("BasePart") then
		return
	end
	local speedAttr = instance:GetAttribute("SpinSpeed")
	local speed = if typeof(speedAttr) == "number" then speedAttr else 1.5
	activeParts[instance] = speed
end

local function untrackHazard(instance: Instance): ()
	if instance:IsA("BasePart") then
		activeParts[instance] = nil
	end
end

for _, instance in CollectionService:GetTagged(HAZARD_TAG) do
	trackHazard(instance)
end

CollectionService:GetInstanceAddedSignal(HAZARD_TAG):Connect(trackHazard)
CollectionService:GetInstanceRemovedSignal(HAZARD_TAG):Connect(untrackHazard)

RunService.PreSimulation:Connect(function(deltaTime: number)
	for part, speed in activeParts do
		if part.Parent == nil then
			activeParts[part] = nil
			continue
		end
		part.CFrame *= CFrame.Angles(0, speed * deltaTime, 0)
	end
end)
```

## Common AI Anti-Patterns

- **Duplicating scripts inside world parts:** Breaks maintainability and wastes script contexts. Tag objects with `CollectionService` and run one central controller.
- **Running heavy work inside `PreRender`:** Blocks frame rendering and tanks FPS. Reserve `PreRender` strictly for camera and frame-locked visual updates; move simulation/gameplay to `PreSimulation`, `PostSimulation`, or `Heartbeat`.
- **Creating `Folder` + `NumberValue` trees for simple state:** Attributes serialize faster, use less memory, and keep the Explorer clean.

## Audit Checklist

- [ ] All services obtained via `game:GetService(...)`.
- [ ] Zero 2-argument `Instance.new(className, parent)` calls; `.Parent` is assigned last.
- [ ] Modern `RunService` phase matches the work (`PreRender`, `PreAnimation`, `PreSimulation`, `PostSimulation`, `Heartbeat`).
- [ ] Repeated world behaviors use `CollectionService` + Attributes instead of per-instance scripts.
