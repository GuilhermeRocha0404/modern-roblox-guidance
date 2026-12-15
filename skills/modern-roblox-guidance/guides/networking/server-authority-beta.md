---
name: server-authority-beta
description: Build and test Roblox's native Server Authority physics prediction and rollback model while respecting its Client Beta constraints.
category: networking
kind: use-case
maturity: beta
roblox-apis:
  - RunService.BindToSimulation
  - Workspace.StreamingEnabled
  - InputAction
tags:
  - server-authority
  - beta
  - prediction
  - rollback
  - resimulation
  - anticheat
  - physics
  - fixed-simulation
---

# Engine Server Authority (Client Beta)

## Baseline & Support

- **Status:** `beta` (**Client Beta** — publishable for testing/beta experiences, though still subject to engine changes prior to general availability).
- **MANDATORY Fallback Policy:** For standard **live production games** unless the project explicitly opts into the Server Authority Client Beta, use the live `networking-security` validation model (server-side hit/distance checks + `LinearVelocity` / `ControllerManager`). When opting into Server Authority today, test in a private or dedicated experience beta before rolling out to a main production place.

## Modern Pattern vs. Legacy

| Concept | Server Authority Beta (`DO` in Client Beta experiences) | Traditional Live Model (`DO` for standard live games) |
| :--- | :--- | :--- |
| Movement/physics truth | Server simulates all character & world physics; client predicts + rolls back | Client owns character physics (`NetworkOwner`), server validates speed/teleport bounds |
| Shared deterministic step | `RunService:BindToSimulation(fn)` running identically on client and server | Separate client input/prediction + server verification |
| Input transport | Built on **Input Action System** (`PlayerScriptsUseInputActionSystem`) | `InputAction` + explicit `RemoteEvent` intent |
| Predictive spawning | Instance Stitching (deterministic GUIDs so client prediction merges with server instance) | Local cosmetic VFX + authoritative server spawn |

## Required Client Beta Configuration

To enable Server Authority in Studio Properties (and Client Beta publishes), set `Workspace.AuthorityMode` to `Enum.AuthorityMode.Server` in Studio. Setting `AuthorityMode` to `Server` automatically enables the required engine stack:
- `NextGenerationReplication`
- `PlayerScriptsUseInputActionSystem`
- `SignalBehavior` (`Deferred`)
- `UseFixedSimulation`
- `Workspace.StreamingEnabled`

## Strict Rules Inside `RunService:BindToSimulation`

- **MANDATORY:** Only read or mutate Engine API members tagged with **Simulation Access** inside `BindToSimulation` callbacks (for example, `BasePart.AssemblyLinearVelocity` has Simulation Access).
- **MANDATORY:** Never yield inside a `BindToSimulation` callback — no `task.wait()`, no `WaitForChild()`, no async service calls. Every step must finish synchronously within the tick.
- **MANDATORY:** Never mutate `GuiObject` / UI trees or trigger one-shot cosmetic VFX inside simulation steps (rollbacks re-run simulation callbacks multiple times per frame). Read state in `RenderStepped` (`PreRender`) to update UI and visuals.
- **DO:** Use short deterministic wind-up / fuse windows on sudden high-impact events (explosions, dashes) so client and server converge cleanly without jarring visual snaps.
- **DO NOT:** Use `math.random()` with unseeded global state inside predicted simulation logic — use deterministic `Random.new(seed)` derived from tick/entity state.

## Core Implementation

```luau
--!strict
-- Shared deterministic simulation hook (Client Beta).
-- Never yield, touch UI, or call non-Simulation-Access APIs inside BindToSimulation.

local RunService = game:GetService("RunService")

local GRAVITY_BOOST = 20

local function attachSimulationStep(targetPart: BasePart, shouldBoost: () -> boolean): RBXScriptConnection
	return RunService:BindToSimulation(function(deltaTime: number)
		if targetPart.Parent == nil then
			return
		end
		if shouldBoost() then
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

- **Enabling Server Authority on a main live place without beta opt-in:** Client Beta APIs and physics tuning can still shift before GA; validate in a dedicated test/beta experience first, or stick to `networking-security` for live defaults.
- **Triggering sounds, particles, or UI updates directly inside `BindToSimulation`:** Rollback resimulation will replay the same tick multiple times, causing stuttering audio and duplicated effects — drive visuals from `RenderStepped` (`PreRender`) instead.
- **Calling non-Simulation-Access APIs or yielding inside simulation steps:** Breaks determinism and violates `BindToSimulation` access restrictions.

## Audit Checklist

- [ ] Project explicitly opted into the Server Authority Client Beta (otherwise use `networking-security` live fallback).
- [ ] `BindToSimulation` callbacks are 100% synchronous (no yielding), deterministic, and only touch Simulation-Access members.
- [ ] Zero UI or one-shot VFX mutations occur inside simulation rollback callbacks (handled in `RenderStepped`/`PreRender`).
- [ ] `Workspace.AuthorityMode` is set to `Server` in Studio (enabling `StreamingEnabled`, `Deferred` signals, `UseFixedSimulation`, `NextGenerationReplication`, and IAS).
