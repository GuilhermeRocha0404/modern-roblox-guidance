---
name: server-authority
aliases:
  - server-authority-beta
description: Build and test Roblox's native Server Authority physics prediction, rollback, and deterministic simulation model.
category: networking
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - RunService.BindToSimulation
  - RunService.SetPredictionMode
  - RunService.GetPredictionStatus
  - Player.GetCameraState
  - Workspace.AuthorityMode
  - Workspace.StreamingEnabled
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
| Gameplay state across rollbacks | Store mutable simulation state in Instance **Attributes** (`GetAttribute`/`SetAttribute`) | Plain Luau tables or local script upvalues (not tracked by engine rollback!) |
| Replicated camera state | `player:GetCameraState()`: `CFrame` is synchronized with input; `FieldOfView` and `ViewportSize` are not | Legacy camera `InputAction` / `CameraAction` inside `CameraContext` (removed/unsynced in Full Release) |
| Tools & Backpack equip | Built-in Server Authority `Backpack` / `StarterPack` equip flow | Direct client `Tool` reparenting into `Character` |
| Input transport | Built on **Input Action System** (`PlayerScriptsUseInputActionSystem`) | Legacy `UserInputService` + manual `RemoteEvent` state sync |

## Required Engine Configuration

Set `Workspace.AuthorityMode` to `Enum.AuthorityMode.Server` in Studio Properties. Setting `AuthorityMode` to `Server` automatically enables the required engine stack:
- `NextGenerationReplication`
- `PlayerScriptsUseInputActionSystem`
- `SignalBehavior` (`Deferred`)
- `UseFixedSimulation`
- `Workspace.StreamingEnabled`

Under `Enum.AuthorityMode.Server`, clients cannot hold network ownership of instances (`BasePart:SetNetworkOwner()` does not grant client authority). Use `RunService:SetPredictionMode(context, Enum.PredictionMode)` on the client (`Automatic`, `On`, or `Off`) and `RunService:GetPredictionStatus(context)` (`Enum.PredictionStatus.Authoritative`, `Predicted`, or `None`) to scope per-instance prediction.

## Strict Rules Inside `RunService:BindToSimulation`

- **MANDATORY:** Store all mutable simulation state (cooldowns, boost timers, ammo, custom flags) in **Attributes** on predicted instances — plain Luau tables and local variables are invisible to engine rollback and cause persistent mispredictions.
- **MANDATORY:** Stay within the attribute replication limits: an attribute replicates only if it is among the first 64 on its instance, its name has at most 50 characters and, for strings, its value has at most 50 characters ([Attribute limits](https://create.roblox.com/docs/projects/server-authority#attribute-limits)).
- **MANDATORY:** Only read or mutate Engine API members tagged with **Simulation Access** inside `BindToSimulation` callbacks (for example, `BasePart.AssemblyLinearVelocity` and Attributes on predicted instances).
- **MANDATORY:** Never yield inside a `BindToSimulation` callback — no `task.wait()`, no `WaitForChild()`, no async service calls. Every step must finish synchronously within the tick.
- **MANDATORY:** Never mutate `GuiObject` / UI trees or trigger one-shot cosmetic VFX inside simulation steps (rollbacks re-run simulation callbacks multiple times per frame). Read state in `PreRender` (`RenderStepped`) to update UI and visuals.
- **DO:** Use `RunService:GetPredictionStatus(context)` to skip `Enum.PredictionStatus.None` instances and `player:GetCameraState()` for server-authoritative look/aim direction. Only its `CFrame` is synchronized with other inputs; `FieldOfView` and `ViewportSize` use standard client-to-server replication and may update at a different cadence.
- **DO NOT:** Use `math.random()` with unseeded global state inside predicted simulation logic — use deterministic `Random.new(seed)` derived from tick/entity state.

## Core Implementation

```luau
--!strict
-- Shared deterministic simulation hook under Workspace.AuthorityMode = Enum.AuthorityMode.Server.
-- State lives in Attributes so engine rollback/resimulation tracks it accurately.

local RunService = game:GetService("RunService")

local GRAVITY_BOOST = 20

local function attachSimulationStep(targetPart: BasePart): RBXScriptConnection
	return RunService:BindToSimulation(function(deltaTime: number)
		if targetPart.Parent == nil then
			return
		end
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

- **Storing simulation state in plain Luau tables or upvalues:** Rollback cannot rewind plain Luau memory, causing client/server desync and rubber-banding — store rollback-tracked state in **Attributes**.
- **Using deprecated `CameraContext.CameraAction` for camera sync:** Removed in the July 2026 Full Release; use `player:GetCameraState()` on client (`LocalPlayer`) or server (`Player`). Source: [Full Release announcement](https://devforum.roblox.com/t/full-release-ship-fair-and-competitive-games-with-server-authority/4727993).
- **Calling `BasePart:SetNetworkOwner()` under Server Authority:** Clients cannot own physics under `Enum.AuthorityMode.Server`; control local prediction with `RunService:SetPredictionMode()` instead.
- **Triggering sounds, particles, or UI updates directly inside `BindToSimulation`:** Rollback resimulation will replay the same tick multiple times, causing stuttering audio and duplicated effects — drive visuals from `PreRender` (`RenderStepped`) instead.

## Audit Checklist

- [ ] `Workspace.AuthorityMode` is set to `Enum.AuthorityMode.Server` (enabling `StreamingEnabled`, `Deferred` signals, `UseFixedSimulation`, `NextGenerationReplication`, and IAS).
- [ ] All mutable rollback state uses Instance **Attributes** (zero plain Luau table state inside `BindToSimulation`) and stay within the limits (first 64 per instance, names and string values up to 50 characters).
- [ ] `BindToSimulation` callbacks are 100% synchronous (no yielding), deterministic, check `GetPredictionStatus`, and only touch Simulation-Access members.
- [ ] Camera reads use `player:GetCameraState()` (no legacy `CameraAction`) and tool equips avoid direct client `Tool` reparenting.
- [ ] Zero UI or one-shot VFX mutations occur inside simulation rollback callbacks (handled in `PreRender`/`RenderStepped`).
