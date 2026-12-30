---
name: server-authority
aliases:
  - server-authority-beta
description: Build and test Roblox's native Server Authority physics prediction, rollback, and deterministic simulation model.
category: networking
kind: use-case
maturity: live
last-verified: 2026-12-30
roblox-apis:
  - RunService.BindToSimulation
  - RunService.SetPredictionMode
  - RunService.GetPredictionStatus
  - RunService.PostSimulation
  - Player.GetCameraState
  - Workspace.AuthorityMode
  - Workspace.StreamingEnabled
  - Workspace.ReplicationFrequency
  - Animator.GetTrackByAnimationId
  - InputAction
  - BasePart.SetNetworkOwner
tags:
  - server-authority
  - prediction
  - rollback
  - resimulation
  - anticheat
  - physics
  - fixed-simulation
---

# Engine Server Authority

## Baseline & Support

- **Status:** `live` (Full Release shipped July 2026 across all Roblox experiences; deprecated alias `server-authority-beta` resolves here through `v1.2.x` and is scheduled for removal in `v1.3.0`).
- **When to use:** Use Server Authority (`Workspace.AuthorityMode = Enum.AuthorityMode.Server`) for competitive, physics-driven, or exploit-sensitive movement/vehicles where the server must own simulation truth while clients predict locally and roll back on misprediction. Pair with `networking-security` for non-physics RPCs/economy intents.

## Modern Pattern vs. Legacy

| Concept | Server Authority (`DO` when `AuthorityMode == Server`) | Traditional / Legacy Model (`DO NOT` mix) |
| :--- | :--- | :--- |
| Movement/physics truth | Server simulates all character & world physics; client predicts + rolls back | Client owns character physics (`BasePart:SetNetworkOwner()`), server validates speed/teleport bounds |
| Shared deterministic step | `RunService:BindToSimulation(fn)` running identically on client and server | Separate ad-hoc client prediction + server verification |
| Gameplay state across rollbacks | Store simulation state in Instance **Attributes** (`GetAttribute`/`SetAttribute`) | Plain Luau tables or script upvalues for state that affects the simulation |
| Replicated camera state | `player:GetCameraState()`: `CFrame` is synchronized with input; `FieldOfView` and `ViewportSize` are not | Legacy camera `InputAction` / `CameraAction` inside `CameraContext` (removed/unsynced in Full Release) |
| Equippable items | Clone and weld a `Model` to the character inside the simulation; track "equipped" in an attribute | `Tool` equip through `Humanoid:EquipTool()` / `UnequipTools()` (no Simulation Access; `Tool`s are not fully supported yet) |
| Input transport | Built on **Input Action System** (`PlayerScriptsUseInputActionSystem`) | Legacy `UserInputService` + manual `RemoteEvent` state sync |

## Required Engine Configuration

Set `Workspace.AuthorityMode` to `Enum.AuthorityMode.Server` in Studio Properties. Setting `AuthorityMode` to `Server` automatically enables the required engine stack:
- `NextGenerationReplication`
- `PlayerScriptsUseInputActionSystem`
- `SignalBehavior` (`Deferred`)
- `UseFixedSimulation`
- `Workspace.StreamingEnabled`

Under `Enum.AuthorityMode.Server`, clients cannot hold network ownership of instances (`BasePart:SetNetworkOwner()` does not grant client authority). Use `RunService:SetPredictionMode(context, Enum.PredictionMode)` on the client (`Automatic`, `On`, or `Off`) and `RunService:GetPredictionStatus(context)` (`Enum.PredictionStatus.Authoritative`, `Predicted`, or `None`) to scope per-instance prediction.

**Prediction scope.** By default Roblox predicts Simulation Access properties near the local character. Automatic prediction covers whole physics assemblies: parts connected by welds, joints, or constraints, their parent `Model`, and any `Humanoid` in it. A model parented to the character but not physically connected is a separate assembly. Other players' inputs are not forwarded to clients by default; if the simulation needs them (e.g. another car's throttle), have the server write them to attributes.

**Replication rate (optional).** With `NextGenerationReplication` enabled, `Workspace.ReplicationFrequency` sets the maximum rate at which the server sends state updates (`Automatic` by default, or `Low`, `Medium`, `High`). The server reads it at startup, so a change applies to the next server session.

**VR.** `VRService.AvatarGestures` is not supported; set it to `false`. If you need tracked head/hands, send them yourself through an `UnreliableRemoteEvent` and validate every update on the server.

## Setup: Shared Simulation and Inputs

- Put core logic in `RunService:BindToSimulation()` inside a `ModuleScript` that is initialized on **both** the client and the server.
- Use the Input Action System for every input that affects the simulation (not `UserInputService.InputBegan`), and sanity-check the values before using them.
- Each `InputContext` must be a descendant of its `Player` so the engine knows who owns it. One approach: keep them in a `ReplicatedStorage` folder and have a server script clone it into each `Player`.

## Strict Rules Inside `RunService:BindToSimulation`

- **MANDATORY:** Store game data that affects the simulation (health, ammo, inventory, cooldowns, custom rules) in **Attributes** on predicted instances. Attributes are the primary way to synchronize custom data: a client/server mismatch triggers rollback and resimulation. Write those attributes only from inside `BindToSimulation`.
- **MANDATORY:** Stay within the attribute replication limits: an attribute replicates only if it is among the first 64 on its instance, its name has at most 50 characters and, for strings, its value has at most 50 characters ([Attribute limits](https://create.roblox.com/docs/projects/server-authority#attribute-limits)).
- **MANDATORY:** Only read or mutate Engine API members tagged with **Simulation Access** inside `BindToSimulation` callbacks (for example, `BasePart.AssemblyLinearVelocity` and Attributes on predicted instances).
- *Recommendation:* do not yield inside a `BindToSimulation` callback (no `task.wait()`, `WaitForChild()`, or async service calls); resolve instances before binding.
- **MANDATORY:** Never mutate `GuiObject` / UI trees or trigger one-shot cosmetic VFX inside simulation steps (resimulation re-runs the callbacks). Read state in `PreRender` (`RenderStepped`) to update UI and visuals.
- **DO:** Use `RunService:GetPredictionStatus(context)` to skip `Enum.PredictionStatus.None` instances and `player:GetCameraState()` for server-authoritative look/aim direction. Only its `CFrame` is synchronized with other inputs; `FieldOfView` and `ViewportSize` use standard client-to-server replication and may update at a different cadence.
- **DO:** Use `time()` for time-based logic. Under Server Authority it is synchronized and rewinds on resimulation; `tick()`, `os.time()`, and `os.clock()` are not and do not.
- **DO NOT:** Call `Destroy()` or change the `Parent` of an instance already in the `DataModel` inside the simulation (both error). Record the intent in an attribute and remove it outside, e.g. in a server `RunService.PostSimulation` connection.
- **DO:** Create instances with `Instance.new()`, `Clone()`, or `Instance.fromExisting()` from the shared `ModuleScript` so client and server copies are merged (the source of a `Clone()` or `fromExisting()` must already be replicated to both). Set other properties before parenting, and parent into the `DataModel` in that same frame.
- **DO:** Control gameplay-affecting animations inside the simulation. Don't cache `AnimationTrack` references across frames; get the live track with `Animator:GetTrackByAnimationId()` and load it only if that returns `nil`.
- **DO NOT:** Rely on `RemoteEvent`s arriving in order with property and attribute updates.

## Core Implementation

```luau
--!strict
-- Shared deterministic simulation hook under Workspace.AuthorityMode = Enum.AuthorityMode.Server.
-- State lives in Attributes so engine rollback/resimulation tracks it accurately.

local RunService = game:GetService("RunService")

local GRAVITY_BOOST = 20

-- Require this ModuleScript on both client and server. Disconnect the returned
-- connection outside the simulation when the part is removed.
local function attachSimulationStep(targetPart: BasePart): RBXScriptConnection
	return RunService:BindToSimulation(function(deltaTime: number)
		if RunService:GetPredictionStatus(targetPart) == Enum.PredictionStatus.None then
			return
		end
		if targetPart:GetAttribute("BoostActive") == true then
			local vel = targetPart.AssemblyLinearVelocity
			targetPart.AssemblyLinearVelocity = Vector3.new(vel.X, vel.Y + GRAVITY_BOOST * deltaTime, vel.Z)
		end
	end)
end

return {
	attachSimulationStep = attachSimulationStep,
}
```

## Common AI Anti-Patterns

- **Storing simulation state in plain Luau tables or upvalues:** Attributes are how custom data is synchronized. *Recommendation:* assume state kept only in Luau memory can diverge between client and server.
- **Using deprecated `CameraContext.CameraAction` for camera sync:** Removed in the July 2026 Full Release; use `player:GetCameraState()` on client (`LocalPlayer`) or server (`Player`). Source: [Full Release announcement](https://devforum.roblox.com/t/full-release-ship-fair-and-competitive-games-with-server-authority/4727993).
- **Calling `BasePart:SetNetworkOwner()` under Server Authority:** Clients cannot own physics under `Enum.AuthorityMode.Server`; control local prediction with `RunService:SetPredictionMode()` instead.
- **Triggering sounds, particles, or UI updates directly inside `BindToSimulation`:** The client's simulation is only a prediction and is re-run on rollback, so effects may belong to events that never happen on the server. Drive visuals from `PreRender` (`RenderStepped`) by reading simulation state, and be able to undo or hide mispredicted effects.
- **Equipping `Tool`s as in a traditional game:** `Tool`s are not fully supported yet; use a welded `Model` plus an attribute.

## Audit Checklist

- [ ] `Workspace.AuthorityMode` is set to `Enum.AuthorityMode.Server` (enabling `StreamingEnabled`, `Deferred` signals, `UseFixedSimulation`, `NextGenerationReplication`, and IAS).
- [ ] State that affects the simulation uses **Attributes**, written on predicted instances only from inside `BindToSimulation`, within the limits (first 64 per instance, names and string values up to 50 characters).
- [ ] `BindToSimulation` callbacks run the same logic on client and server, don't yield (*Recommendation*), check `GetPredictionStatus`, use `time()`, only touch Simulation Access members, and never destroy or reparent live instances.
- [ ] Camera reads use `player:GetCameraState()` (no legacy `CameraAction`); equippable items don't depend on `Tool` equip.
- [ ] Inputs use the Input Action System, live under the `Player`, and are sanity-checked.
- [ ] Zero UI or one-shot VFX mutations occur inside simulation rollback callbacks (handled in `PreRender`/`RenderStepped`).

## Sources

- [Server authority model](https://create.roblox.com/docs/projects/server-authority)
- [Server authority techniques](https://create.roblox.com/docs/projects/server-authority/techniques)
- [`Workspace` reference](https://create.roblox.com/docs/reference/engine/classes/Workspace) and [`Player:GetCameraState`](https://create.roblox.com/docs/reference/engine/classes/Player#GetCameraState)
