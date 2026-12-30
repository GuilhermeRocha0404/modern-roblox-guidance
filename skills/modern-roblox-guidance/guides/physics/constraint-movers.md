---
name: constraint-movers
description: Replace deprecated BodyMovers (BodyVelocity, BodyPosition, BodyGyro, BodyForce) with modern Attachment-based Constraint Movers (LinearVelocity, AlignPosition, AlignOrientation, VectorForce).
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Attachment
  - LinearVelocity
  - AlignPosition
  - AlignOrientation
  - VectorForce
  - AngularVelocity
tags:
  - linearvelocity
  - alignposition
  - alignorientation
  - vectorforce
  - angularvelocity
  - bodyvelocity
  - bodygyro
  - bodyposition
  - dash
  - mover
---

# Modern Constraint Movers

## Baseline & Support

- **Status:** `live` across all Roblox experiences.
- **Why It Matters:** All legacy `Body*` classes (`BodyVelocity`, `BodyPosition`, `BodyGyro`, `BodyForce`, `BodyThrust`, `BodyAngularVelocity`, `RocketPropulsion`) are deprecated. Modern Constraint Movers integrate accurately with adaptive physics stepping and `Attachment` frames.

## Modern Pattern vs. Legacy

| Legacy Deprecated Class (`DO NOT`) | Modern Constraint Mover (`DO`) | Typical Gameplay Use |
| :--- | :--- | :--- |
| `BodyVelocity` | `LinearVelocity` (`Attachment0`) | Dashes, slides, constant-speed projectiles, elevators |
| `BodyPosition` | `AlignPosition` (`Mode = OneAttachment` or `TwoAttachment`) | Floating pets, magnetic pull, hover targets |
| `BodyGyro` | `AlignOrientation` (`Mode = OneAttachment` or `TwoAttachment`) | Facing targets, stabilizing vehicles/drones |
| `BodyForce` / `BodyThrust` | `VectorForce` (`RelativeTo = Attachment0 / World`) | Thrusters, gravity cancellation, wind zones |
| `BodyAngularVelocity` | `AngularVelocity` | Spinning turbines, rolling balls |

- **MANDATORY:** Every Constraint Mover requires a valid `Attachment0` parented to the target `BasePart` (such as `HumanoidRootPart.RootAttachment` or a dedicated `Attachment`).
- **MANDATORY:** `AlignPosition` and `AlignOrientation` default to `Mode = TwoAttachment`, which also needs `Attachment1`; set `Mode = OneAttachment` to drive toward `Position` / `CFrame` with only `Attachment0`.
- **DO:** Use `VelocityConstraintMode = Enum.VelocityConstraintMode.Plane` (or `Line`) on `LinearVelocity` for horizontal dashes so vertical gravity still behaves naturally instead of freezing the player in mid-air.
- **DO:** Set finite `MaxForce` / `MaxTorque` rather than blindly using `math.huge`, which can fling characters through thin walls on collision.
- **DO:** Clean up temporary dash/mover constraints cleanly via `:Destroy()` and cancel pending `task.delay` cleanup threads if a new dash interrupts the previous one.

## Core Implementation

```luau
--!strict
-- Horizontal dash using LinearVelocity in Plane mode so gravity continues acting on Y.

local function startHorizontalDash(rootPart: BasePart, direction: Vector3, speed: number, durationSeconds: number): () -> ()
	local flatDir = Vector3.new(direction.X, 0, direction.Z)
	if flatDir.Magnitude < 1e-4 then
		return function() end
	end
	flatDir = flatDir.Unit

	local attachment = Instance.new("Attachment")
	attachment.Name = "DashAttachment"
	attachment.Parent = rootPart

	local linearVelocity = Instance.new("LinearVelocity")
	linearVelocity.Name = "DashVelocity"
	linearVelocity.Attachment0 = attachment
	linearVelocity.RelativeTo = Enum.ActuatorRelativeTo.World
	linearVelocity.VelocityConstraintMode = Enum.VelocityConstraintMode.Plane
	linearVelocity.PrimaryTangentAxis = Vector3.new(1, 0, 0)
	linearVelocity.SecondaryTangentAxis = Vector3.new(0, 0, 1)
	linearVelocity.PlaneVelocity = Vector2.new(flatDir.X * speed, flatDir.Z * speed)
	linearVelocity.MaxForce = rootPart.AssemblyMass * 1200
	linearVelocity.Parent = rootPart

	local cleaned = false
	local function cleanup(): ()
		if cleaned then
			return
		end
		cleaned = true
		linearVelocity:Destroy()
		attachment:Destroy()
	end

	local timer = task.delay(durationSeconds, cleanup)
	return function()
		if coroutine.status(timer) == "suspended" then
			task.cancel(timer)
		end
		cleanup()
	end
end

return {
	startHorizontalDash = startHorizontalDash,
}
```

## Common AI Anti-Patterns

- **Using `Vector` mode for a ground dash:** Locks the Y velocity to `0`, making characters float horizontally off cliffs like Wile E. Coyote. Use `Plane` mode on XZ instead.
- **Forgetting to set `Attachment0`:** The Constraint Mover silently does nothing without `Attachment0`.
- **Setting `MaxForce = math.huge` on character movers:** Causes violent physics explosions when colliding with corners or other players. Scale `MaxForce` from `rootPart.AssemblyMass`.

## Audit Checklist

- [ ] Zero `BodyVelocity`, `BodyPosition`, `BodyGyro`, `BodyForce`, or `BodyThrust` instances anywhere.
- [ ] Every mover references a valid `Attachment0`; `AlignPosition` / `AlignOrientation` set `Mode` (plus `Attachment1` in `TwoAttachment`), and `LinearVelocity` / `VectorForce` / `AngularVelocity` set `RelativeTo`.
- [ ] `MaxForce` / `MaxTorque` is bounded proportionally to `AssemblyMass`.
- [ ] Temporary constraints and attachments are destroyed on completion or interruption.
