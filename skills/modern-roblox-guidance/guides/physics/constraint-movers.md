---
name: constraint-movers
description: Replace deprecated BodyMovers (BodyVelocity, BodyPosition, BodyGyro, BodyForce) with modern Attachment-based Constraint Movers (LinearVelocity, AlignPosition, AlignOrientation, VectorForce).
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - Attachment
  - LinearVelocity
  - AlignPosition
  - AlignOrientation
  - VectorForce
  - AngularVelocity
  - AngularVelocity.MaxTorque
  - LineForce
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
- **Why It Matters:** All legacy `Body*` classes (`BodyVelocity`, `BodyPosition`, `BodyGyro`, `BodyForce`, `BodyThrust`, `BodyAngularVelocity`) and `RocketPropulsion` are deprecated. Modern Constraint Movers work with `Attachment`s, so you can choose the frame of reference.

## Modern Pattern vs. Legacy

| Legacy Deprecated Class (`DO NOT`) | Modern Constraint Mover (`DO`) | Example Uses |
| :--- | :--- | :--- |
| `BodyVelocity` | `LinearVelocity` (`Attachment0`) | Dashes, slides, constant-speed projectiles, elevators |
| `BodyPosition` | `AlignPosition` (`Mode = OneAttachment` or `TwoAttachment`) | Floating pets, magnetic pull, hover targets |
| `BodyGyro` | `AlignOrientation` (`Mode = OneAttachment` or `TwoAttachment`) | Facing targets, stabilizing vehicles/drones |
| `BodyForce` / `BodyThrust` | `VectorForce` (`RelativeTo = Attachment0 / World`) | Thrusters, gravity cancellation, wind zones |
| `BodyAngularVelocity` | `AngularVelocity` (`MaxTorque` set) | Spinning turbines, rolling balls |
| `RocketPropulsion` | `LineForce` (follow target) + `AlignOrientation` (face target) | Guided missiles |

If the old mover used a different force per axis, set `ForceLimitMode = PerAxis` on `LinearVelocity` or `AlignPosition` with `MaxAxesForce` (or `MaxPlanarAxesForce` for `LinearVelocity` in `Plane` mode). For the per-axis torque of `BodyGyro`, combine multiple `AlignOrientation` constraints. For constant torque, use `Torque`.

- **MANDATORY:** Every Constraint Mover requires a valid `Attachment0` parented to the target `BasePart` (such as `HumanoidRootPart.RootAttachment` or a dedicated `Attachment`); a `Bone` also works. `LineForce` requires `Attachment1` too.
- **MANDATORY:** Set `AngularVelocity.MaxTorque`. It defaults to `0`, and it is the maximum torque the constraint can apply.
- **MANDATORY:** `AlignPosition` and `AlignOrientation` default to `Mode = TwoAttachment`, which also needs `Attachment1`; set `Mode = OneAttachment` to drive toward `Position` / `CFrame` with only `Attachment0`.
- **DO:** Use `VelocityConstraintMode = Enum.VelocityConstraintMode.Plane` (or `Line`) on `LinearVelocity` for horizontal dashes so the constraint leaves the vertical axis free and gravity keeps acting on it.
- **DO:** Check the other defaults: `LinearVelocity` uses `Vector` mode, `MaxForce = 1000`, and `SecondaryTangentAxis = (0, 1, 0)`, so an unconfigured `Plane` is vertical (XY). `AlignPosition.MaxForce` and `AlignOrientation.MaxTorque` are `10000`. `RelativeTo` is `World` for `LinearVelocity` and `AngularVelocity`, but `Attachment0` for `VectorForce`.
- **DO** (*Recommendation*): Set a finite `MaxForce` / `MaxTorque` instead of `math.huge`. The docs say that with `LinearVelocity.ForceLimitsEnabled` off, the solver "will always apply a force that is large enough to achieve the target velocity"; an infinite limit gives up the cap in the same way. The limit only counts under these conditions, all of them defaults: `LinearVelocity` needs `ForceLimitsEnabled = true` and `ForceLimitMode = Magnitude`; `AlignPosition` needs `RigidityEnabled = false` and `ForceLimitMode = Magnitude`; `AlignOrientation` needs `RigidityEnabled = false`. `VectorForce` has no limit property.
- **DO** (*Recommendation*): Clean up temporary dash/mover constraints via `:Destroy()` and cancel pending `task.delay` cleanup threads if a new dash interrupts the previous one.
- **DO** (*Recommendation*): Run a player's dash on the client that owns the character, since the network owner simulates it. Roblox can't verify physics calculated by a client, so check the cooldown and the resulting movement on the server.
- **Off-center forces:** `AlignPosition` and `VectorForce` push at the attachment by default, which can also add torque; enable `ApplyAtCenterOfMass` to avoid it.
- **When you don't need a mover:** if you only need *initial* velocity, set `BasePart.AssemblyLinearVelocity` directly.
- **Server Authority:** the example below is for the traditional model. There, clients can't own physics, `Destroy()` errors inside the simulation, and timers should use `time()` and attributes. See `server-authority`.

## Core Implementation

```luau
--!strict
-- Horizontal dash using LinearVelocity in Plane mode so gravity continues acting on Y.
-- Call the returned function before starting another dash; otherwise both movers stay active.

-- Recommendation: starting point. MaxForce = mass * acceleration, so this caps acceleration at 1200 studs/s^2.
local MAX_DASH_ACCELERATION = 1200

local function startHorizontalDash(rootPart: BasePart, direction: Vector3, speed: number, durationSeconds: number): () -> ()
	local flatDir = Vector3.new(direction.X, 0, direction.Z)
	local magnitude = flatDir.Magnitude
	-- isfinite also rejects NaN, which would pass a plain "<" check.
	if not math.isfinite(magnitude) or magnitude < 1e-4 then
		return function() end
	end
	flatDir = flatDir.Unit

	-- An anchored assembly has infinite mass; AssemblyRootPart is nil outside Workspace.
	local assemblyRoot = rootPart.AssemblyRootPart
	if assemblyRoot == nil or assemblyRoot.Anchored then
		return function() end
	end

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
	linearVelocity.MaxForce = rootPart.AssemblyMass * MAX_DASH_ACCELERATION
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

- **Using `Vector` mode for a ground dash:** It constrains all three velocity components, so a `VectorVelocity` with `Y = 0` holds vertical velocity at `0` and the character floats horizontally off ledges. Use `Plane` mode on XZ instead.
- **Forgetting to set `Attachment0`:** The Constraint Mover has no part to act on. Check `Constraint.Active` when debugging.
- **Leaving `AngularVelocity.MaxTorque` at its default of `0`:** The constraint has no torque available to reach the target.
- **Setting `AngularVelocity.RelativeTo = Attachment0`:** The docs say it "makes no physical sense and will lead to unpredictable behaviors". Use `World` or `Attachment1`.
- **Setting `MaxForce = math.huge` on character movers** (*Recommendation*): Removes the cap on the force used to reach the target. Scale `MaxForce` from `rootPart.AssemblyMass`.

## Audit Checklist

- [ ] Zero `BodyVelocity`, `BodyPosition`, `BodyGyro`, `BodyForce`, `BodyThrust`, `BodyAngularVelocity`, or `RocketPropulsion` instances anywhere.
- [ ] Every mover references a valid `Attachment0`; `AlignPosition` / `AlignOrientation` set `Mode` (plus `Attachment1` in `TwoAttachment`), `LineForce` sets `Attachment1`, and `LinearVelocity` / `VectorForce` / `AngularVelocity` set `RelativeTo` (`World` or `Attachment1` for `AngularVelocity`).
- [ ] `AngularVelocity.MaxTorque` is set.
- [ ] `MaxForce` / `MaxTorque` is bounded proportionally to `AssemblyMass` (*Recommendation*), and no property that bypasses the limit is on.
- [ ] Temporary constraints and attachments are destroyed on completion or interruption.

## Sources

- [Mover constraints](https://create.roblox.com/docs/physics/mover-constraints) and its [legacy mover conversion](https://create.roblox.com/docs/physics/mover-constraints#legacy-mover-conversion) notes
- [`LinearVelocity`](https://create.roblox.com/docs/reference/engine/classes/LinearVelocity), [`VelocityConstraintMode`](https://create.roblox.com/docs/reference/engine/enums/VelocityConstraintMode), [`AngularVelocity`](https://create.roblox.com/docs/reference/engine/classes/AngularVelocity), [`VectorForce`](https://create.roblox.com/docs/reference/engine/classes/VectorForce)
- [`AlignPosition`](https://create.roblox.com/docs/reference/engine/classes/AlignPosition), [`AlignOrientation`](https://create.roblox.com/docs/reference/engine/classes/AlignOrientation), [`Constraint`](https://create.roblox.com/docs/reference/engine/classes/Constraint)
- [Network ownership](https://create.roblox.com/docs/physics/network-ownership), [Assemblies](https://create.roblox.com/docs/physics/assemblies), [Roblox units](https://create.roblox.com/docs/physics/units)
- Default values not stated on those pages: Roblox's `Full-API-Dump.json`, Studio 0.751
