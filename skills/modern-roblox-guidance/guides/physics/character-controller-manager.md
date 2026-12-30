---
name: character-controller-manager
description: Build custom physics-driven character movement using ControllerManager, GroundController, AirController, and ControllerPartSensor when default Humanoid physics falls short.
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - ControllerManager
  - GroundController
  - AirController
  - ClimbController
  - SwimController
  - ControllerPartSensor
  - Humanoid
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
- **Also available (beta):** the [Character Controller Library](https://create.roblox.com/docs/characters/character-controller-library) (CCL), a modular framework for character movement and abilities through attributes and Luau scripts. It is opt-in through Studio's Avatar Settings.
- **When to Use vs. Stick with Default `Humanoid`:**
  - **DO stick with standard `Humanoid`** for typical games where default walking/jumping feels great — it requires zero extra physics wiring and works with all standard accessories/animations out of the box.
  - **DO use `ControllerManager`** when you need true physics momentum, custom friction (ice/mud), moving-platform adhesion, parkour air-control, custom non-humanoid rigs/creatures, or clean integration with physics constraints.

## Modern Pattern vs. Legacy

| Need | Modern `ControllerManager` Pattern (`DO`) | Legacy Workaround (`DO NOT`) |
| :--- | :--- | :--- |
| Ground traction, slope & moving platforms | `GroundController` + `ControllerPartSensor` (`SearchDistance`, `SensorMode = Floor`) | Hacking `Humanoid.WalkSpeed` + `BodyVelocity` every frame |
| Air momentum & mid-air steering | `AirController` (`MaintainLinearMomentum`, `MoveMaxForce`) | Fighting default `Humanoid` air-braking with custom velocity overwrites |
| Switching movement modes | Swap `ControllerManager.ActiveController` (`GroundController` ↔ `AirController` ↔ `SwimController` ↔ `ClimbController`) | Disabling `Humanoid` states with brittle `SetStateEnabled` hacks |
| Jumping with physics momentum | `rootPart:ApplyImpulse(Vector3.new(0, rootPart.AssemblyMass * jumpSpeed, 0))` | Spawning temporary `BodyForce` upward boosts |

- **MANDATORY:** Set `ControllerManager.RootPart` to the character's `HumanoidRootPart` (or custom rig root) and bind `ControllerManager.GroundSensor` to a `ControllerPartSensor` parented to the root part.
- **MANDATORY:** If keeping a `Humanoid` alongside `ControllerManager` (for health, animations, and clothing), set `Humanoid.EvaluateStateMachine = false` so the legacy Humanoid physics solver does not fight `ControllerManager`!
- **DO:** Drive `ControllerManager.MovingDirection` and `ControllerManager.FacingDirection` in `RunService.PreSimulation` from abstracted input (`InputAction`), not hardcoded keys.
- **DO NOT:** Expect `ControllerManager` to auto-switch `ActiveController` on its own — `ControllerManager` never switches controllers automatically; your script must inspect `GroundSensor.SensedPart` (with `SearchDistance` configured to reach the floor) and explicitly swap `ActiveController` between `GroundController` and `AirController`.

## Core Implementation

```luau
--!strict
-- Attach a physics-driven ControllerManager rig with GroundController, AirController, and Floor Sensor.

export type ControllerRig = {
	manager: ControllerManager,
	groundController: GroundController,
	airController: AirController,
	groundSensor: ControllerPartSensor,
}

local function attachControllerManager(character: Model, rootPart: BasePart, hipHeight: number): ControllerRig
	local humanoid = character:FindFirstChildOfClass("Humanoid")
	if humanoid ~= nil then
		-- Prevent the legacy Humanoid physics state machine from fighting ControllerManager.
		humanoid.EvaluateStateMachine = false
	end

	local groundSensor = Instance.new("ControllerPartSensor")
	groundSensor.Name = "GroundSensor"
	groundSensor.SensorMode = Enum.SensorMode.Floor
	groundSensor.SearchDistance = hipHeight + 1.2
	groundSensor.Parent = rootPart

	local manager = Instance.new("ControllerManager")
	manager.RootPart = rootPart
	manager.GroundSensor = groundSensor
	manager.BaseMoveSpeed = 16
	manager.BaseTurnSpeed = 10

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
	}
end

local function updateControllerState(rig: ControllerRig, moveDir: Vector3, facingDir: Vector3): ()
	local grounded = rig.groundSensor.SensedPart ~= nil
	rig.manager.ActiveController = if grounded then rig.groundController else rig.airController
	rig.manager.MovingDirection = moveDir
	if facingDir.Magnitude > 1e-4 then
		rig.manager.FacingDirection = facingDir.Unit
	end
end

return {
	attachControllerManager = attachControllerManager,
	updateControllerState = updateControllerState,
}
```

## Common AI Anti-Patterns

- **Leaving `Humanoid.EvaluateStateMachine = true` alongside `ControllerManager`:** Causes jittering, doubled forces, and broken jumping as two physics controllers battle over the same `HumanoidRootPart`.
- **Using `ControllerManager` on a simple tycoon/obby:** Over-engineers movement when default `Humanoid` is cleaner and faster to ship.
- **Setting `GroundSensor.SearchDistance` shorter than `GroundController.GroundOffset`:** As a practical rule of thumb, keep `SearchDistance` slightly larger than `GroundOffset` so floor contact is detected reliably instead of trapping the character in `AirController`.

## Audit Checklist

- [ ] `ControllerManager` is used because custom physics/momentum/non-humanoid control is actually needed.
- [ ] `Humanoid.EvaluateStateMachine = false` is set whenever a `Humanoid` coexists with `ControllerManager`.
- [ ] `GroundSensor.SearchDistance` is tuned larger than `GroundController.GroundOffset` to reliably detect the floor.
- [ ] Script explicitly updates `ActiveController` between `GroundController` and `AirController` (and `Climb`/`Swim` if used).
