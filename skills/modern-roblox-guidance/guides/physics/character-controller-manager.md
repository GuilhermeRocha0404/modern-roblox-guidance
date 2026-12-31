---
name: character-controller-manager
description: Build custom physics-driven character movement using ControllerManager, GroundController, AirController, and ControllerPartSensor when default Humanoid physics falls short.
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - ControllerManager
  - GroundController
  - AirController
  - ClimbController
  - SwimController
  - ControllerPartSensor
  - Humanoid
  - Humanoid.EvaluateStateMachine
tags:
  - controllermanager
  - groundcontroller
  - aircontroller
  - swimcontroller
  - climbcontroller
  - controllerpartsensor
  - character
  - movement
  - physics
  - parkour
---

# Physics Character Controllers (`ControllerManager`)

## Baseline & Support

- **Status:** `live` across Roblox client and server.
- **Also available:** the [Character Controller Library](https://create.roblox.com/docs/characters/character-controller-library) (CCL), a modular framework, built on `ControllerManager`, for character movement and abilities through attributes and Luau scripts. It was [released for live experiences](https://devforum.roblox.com/t/4565267) in April 2026; since September 2026 its docs ask you to enable the *AvatarAbilities Character Controller Library* beta feature in Studio, and since November 2026 they say the CCL is in beta. It is opt-in through Studio's Avatar Settings: **Movement** tab > **Motion System** > **Classic Movement** (the **High-Fidelity** option there is a Studio Beta).
- **When to use vs. stick with the default `Humanoid`** (*Recommendation*):
  - **DO stick with standard `Humanoid`** for typical games where default walking/jumping feels great: it needs no extra physics wiring, and it updates its own states, which drive the default animations.
  - **DO use `ControllerManager`** when you need physical momentum (including when leaving a moving platform), custom ground friction (ice/mud), parkour air control, custom rigs/creatures without a `Humanoid`, or movement that works alongside physics constraints.

## Modern Pattern vs. Legacy

*Recommendation:* prefer the middle column when you have chosen `ControllerManager`.

| Need | `ControllerManager` Pattern (`DO`) | Workaround It Replaces (`DO NOT`) |
| :--- | :--- | :--- |
| Ground traction, slopes & moving platforms | `GroundController` + `ControllerPartSensor` (`SearchDistance`, `SensorMode = Floor`) | Setting `Humanoid.WalkSpeed` + `BodyVelocity` every frame |
| Air momentum & mid-air steering | `AirController` (`MaintainLinearMomentum`, `MoveMaxForce`) | Overwriting the velocity of a default `Humanoid` in the air |
| Switching movement modes | Swap `ControllerManager.ActiveController` (`GroundController` ↔ `AirController` ↔ `SwimController` ↔ `ClimbController`) | Turning `Humanoid` states off with `SetStateEnabled` |
| Jumping with physics momentum | `rootPart:ApplyImpulse(Vector3.new(0, rootPart.AssemblyMass * jumpSpeed, 0))` | Spawning temporary `BodyForce` upward boosts |

- **MANDATORY:** Set `ControllerManager.RootPart` to the character's `HumanoidRootPart` (or custom rig root) and bind `ControllerManager.GroundSensor` to a `ControllerPartSensor` parented to the root part.
- **MANDATORY:** Set the sensor's `SearchDistance` (it defaults to `0`) greater than `GroundController.GroundOffset` (default `1`). Otherwise the sensor loses the ground, the controller's forces stop, and the part bounces as gravity and the controller take turns.
- **MANDATORY:** If keeping a `Humanoid` alongside `ControllerManager` (for health, animations, and clothing), set `Humanoid.EvaluateStateMachine = false`, which disables the Humanoid's internal physics and state machine so that only `ControllerManager` moves the character. With it off:
  - The Humanoid no longer changes state by itself. Call `Humanoid:ChangeState()` when you switch controllers so the default animations play. Call it from the side that has network ownership of the character; the state doesn't replicate automatically.
  - Clothing, accessories, and other Humanoid rendering keep working.
  - The Humanoid no longer alters the collision state of the character's parts.
  - `Humanoid.MoveDirection` still updates from the player scripts, so you can feed it to `MovingDirection`, as the official sample does.
- **DO:** Drive `ControllerManager.MovingDirection` (magnitude 0 to 1, multiplied by `BaseMoveSpeed`) and `ControllerManager.FacingDirection` before the physics step. *Recommendation:* use `RunService.PreSimulation`, and take input from `Humanoid.MoveDirection` or an `InputAction`, not hardcoded keys.
- **DO NOT:** Expect `ControllerManager` to pick a controller on its own. Your script must inspect `GroundSensor.SensedPart` and explicitly swap `ActiveController` between `GroundController` and `AirController`. Setting `ActiveController` to `nil` disables the physics controller.
- **Climbing:** `ClimbController` has no effect unless `ControllerManager.ClimbSensor` is detecting a surface, typically through a `ControllerPartSensor` with `SensorMode = Ladder`.
- **Custom setups:** `UpdateType = Manual` on a sensor lets your script write its outputs. `ControllerManager.UpDirection` changes the up vector, but `Floor` mode always senses along world down, so a custom up direction also needs your own sensing.
- **Server Authority:** run this logic inside `RunService:BindToSimulation()` instead of `PreSimulation`, and keep state such as the jump lock below in attributes. See `server-authority`.

## Core Implementation

```luau
--!strict
-- ControllerManager rig with GroundController, AirController, floor sensor, and a jump.
-- Create and drive the rig from the same script (e.g. a server-owned NPC). For player characters, the official
-- sample creates the instances in a server script and drives them from a LocalScript in the character.
-- Recommendation: numeric values here are starting points; tune them in Studio.

local JUMP_LOCK_SECONDS = 0.2

export type ControllerRig = {
	manager: ControllerManager,
	groundController: GroundController,
	airController: AirController,
	groundSensor: ControllerPartSensor,
	jumpStartedAt: number?,
}

-- For an R15 Humanoid, pass Humanoid.HipHeight after the character has loaded; earlier it may not be computed yet.
-- On R6, HipHeight is only a relative offset, not the full distance to the ground.
local function attachControllerManager(character: Model, rootPart: BasePart, hipHeight: number): ControllerRig
	local humanoid = character:FindFirstChildOfClass("Humanoid")
	if humanoid ~= nil then
		-- Disable the Humanoid's own physics and state machine; ControllerManager takes over.
		humanoid.EvaluateStateMachine = false
	end

	local groundSensor = Instance.new("ControllerPartSensor")
	groundSensor.Name = "GroundSensor"
	groundSensor.SensorMode = Enum.SensorMode.Floor
	groundSensor.SearchDistance = hipHeight + 0.5 -- must exceed GroundOffset
	groundSensor.Parent = rootPart

	local manager = Instance.new("ControllerManager")
	manager.RootPart = rootPart
	manager.GroundSensor = groundSensor
	manager.BaseMoveSpeed = 16
	manager.BaseTurnSpeed = 10
	-- The default is world +Z, which would turn an idle character away from its spawn direction.
	manager.FacingDirection = rootPart.CFrame.LookVector

	local groundController = Instance.new("GroundController")
	groundController.GroundOffset = hipHeight
	groundController.Friction = 2.0
	groundController.Parent = manager

	local airController = Instance.new("AirController")
	airController.MaintainLinearMomentum = true
	airController.MoveMaxForce = 400
	airController.Parent = manager

	manager.ActiveController = groundController
	manager.Parent = character

	return {
		manager = manager,
		groundController = groundController,
		airController = airController,
		groundSensor = groundSensor,
		jumpStartedAt = nil,
	}
end

local function updateControllerState(rig: ControllerRig, moveDir: Vector3, facingDir: Vector3): ()
	local grounded = rig.groundSensor.SensedPart ~= nil
	local jumpStartedAt = rig.jumpStartedAt
	if jumpStartedAt ~= nil then
		if grounded and time() - jumpStartedAt < JUMP_LOCK_SECONDS then
			-- The sensor still reaches the floor just after takeoff; stay in the air.
			grounded = false
		else
			rig.jumpStartedAt = nil
		end
	end

	rig.manager.ActiveController = if grounded then rig.groundController else rig.airController
	rig.manager.MovingDirection = if moveDir.Magnitude > 1 then moveDir.Unit else moveDir
	if facingDir.Magnitude > 1e-4 then
		rig.manager.FacingDirection = facingDir.Unit
	end
end

-- Returns false unless the GroundController is really active, so a repeated press cannot double jump.
local function jump(rig: ControllerRig, jumpSpeed: number): boolean
	local rootPart = rig.manager.RootPart
	if rootPart == nil or rig.manager.ActiveController ~= rig.groundController or not rig.groundController.Active then
		return false
	end
	-- An anchored assembly has infinite mass; AssemblyRootPart is nil outside Workspace.
	local assemblyRoot = rootPart.AssemblyRootPart
	if assemblyRoot == nil or assemblyRoot.Anchored then
		return false
	end
	rig.jumpStartedAt = time()
	rig.manager.ActiveController = rig.airController
	rootPart:ApplyImpulse(Vector3.new(0, rootPart.AssemblyMass * jumpSpeed, 0))
	return true
end

return {
	attachControllerManager = attachControllerManager,
	updateControllerState = updateControllerState,
	jump = jump,
}
```

## Common AI Anti-Patterns

- **Leaving `Humanoid.EvaluateStateMachine = true` alongside `ControllerManager`:** The Humanoid keeps applying its own forces to the same character. The official sample turns it off.
- **Using `ControllerManager` on a simple tycoon/obby** (*Recommendation*): Over-engineers movement when default `Humanoid` is cleaner and faster to ship.
- **Setting `GroundSensor.SearchDistance` at or below `GroundController.GroundOffset`:** The sensor loses the floor and the part bounces. The official sample uses `GroundOffset + 0.5`.
- **Jumping without a lock:** `SensedPart` can still be set right after the impulse, so a plain grounded check switches straight back to `GroundController`.

## Audit Checklist

- [ ] `ControllerManager` is used because custom physics/momentum/non-humanoid control is actually needed.
- [ ] `Humanoid.EvaluateStateMachine = false` is set whenever a `Humanoid` coexists with `ControllerManager`, and `ChangeState()` is called if default animations are needed.
- [ ] `GroundSensor.SearchDistance` is greater than `GroundController.GroundOffset`.
- [ ] `FacingDirection` is initialized from the root part, and `MovingDirection` stays within magnitude 1.
- [ ] Script explicitly updates `ActiveController` between `GroundController` and `AirController` (and `Climb`/`Swim` if used).

## Sources

- [`ControllerManager`](https://create.roblox.com/docs/reference/engine/classes/ControllerManager), [`GroundController`](https://create.roblox.com/docs/reference/engine/classes/GroundController), [`AirController`](https://create.roblox.com/docs/reference/engine/classes/AirController), [`ClimbController`](https://create.roblox.com/docs/reference/engine/classes/ClimbController)
- [`ControllerPartSensor`](https://create.roblox.com/docs/reference/engine/classes/ControllerPartSensor), [`SensorBase`](https://create.roblox.com/docs/reference/engine/classes/SensorBase), [`Humanoid.EvaluateStateMachine`](https://create.roblox.com/docs/reference/engine/classes/Humanoid#EvaluateStateMachine)
- [Releasing Character Physics Controllers](https://devforum.roblox.com/t/2623426) (official announcement and sample scripts, 2023)
- [Character controllers setup guide](https://github.com/Roblox/creator-docs/blob/a21b3dcc376aa9a7c1b1adde2a4d6895053ef8b9/content/en-us/physics/character-controllers.md) (last version before its removal in April 2026; source of the `SearchDistance` rule)
- [Character Controller Library](https://create.roblox.com/docs/characters/character-controller-library) and its [release announcement](https://devforum.roblox.com/t/4565267)
- Default values: Roblox's `Full-API-Dump.json`, Studio 0.751
