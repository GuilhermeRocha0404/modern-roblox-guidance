---
name: physics-animation
description: Use modern Roblox physics and animation APIs (Animator, string CollisionGroups, SetNetworkOwner, and Assembly velocities) instead of deprecated Humanoid and BodyMover patterns.
category: physics
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Animator
  - Animator.LoadAnimation
  - AnimationController
  - PhysicsService
  - PhysicsService.RegisterCollisionGroup
  - PhysicsService.IsCollisionGroupRegistered
  - PhysicsService.CollisionGroupSetCollidable
  - BasePart.CollisionGroup
  - BasePart.SetNetworkOwner
  - BasePart.ApplyImpulse
tags:
  - physics
  - animation
  - animator
  - collisiongroup
  - networkowner
  - impulse
  - assembly
---

# Modern Roblox Physics & Animation

## Baseline & Support

- **Status:** `live` across all Roblox experiences.
- **Related Guides:** Retrieve `constraint-movers` (replacing `BodyVelocity`/`BodyGyro`), `spatial-queries-shapecast` (replacing `Ray.new`/`Region3`), `pathfinding-navigation` (NPC navigation), or `character-controller-manager` (physics character controllers).

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Deprecated (`DO NOT`) |
| :--- | :--- | :--- |
| Loading animations | `Animator:LoadAnimation(animation)` (child of `Humanoid` or `AnimationController`) | `Humanoid:LoadAnimation()` or `AnimationController:LoadAnimation()` |
| Collision filtering | `PhysicsService:RegisterCollisionGroup("Name")` + `part.CollisionGroup = "Name"` | `CreateCollisionGroup`, `SetPartCollisionGroup`, numeric `CollisionGroupId` |
| Reading / setting velocity | `part.AssemblyLinearVelocity`, `part.AssemblyAngularVelocity`, `part:ApplyImpulse(v)` | `part.Velocity`, `part.RotVelocity` (deprecated) |
| Instant knockback / jump impulse | `part:ApplyImpulse(direction * part.AssemblyMass * speed)` | Spawning temporary `BodyVelocity` objects |
| Moving assemblies cleanly | `model:PivotTo(cframe)` | `model:SetPrimaryPartCFrame(cframe)` (deprecated, causes floating-point drift) |

- **MANDATORY:** Always load `AnimationTrack`s through an `Animator` instance — create the `Animator` on the **server** so animations played on that rig replicate cleanly across clients.
- **MANDATORY:** Cache `AnimationTrack`s on the rig instead of calling `animator:LoadAnimation(anim)` repeatedly on every attack or swing (Roblox enforces a track limit per Animator and leaks memory when tracks accumulate).
- **DO:** Call `part:SetNetworkOwner(nil)` on server-authoritative projectiles, traps, and NPCs so exploiters cannot hijack their physics when walking nearby.
- **DO NOT:** Mutate `CFrame` every frame on unanchored physics objects expecting realistic collisions; use Constraint Movers (`constraint-movers`) or `ApplyImpulse`.

## Core Implementation

```luau
--!strict
-- Register string-based collision groups and safely load/cache an AnimationTrack via Animator.

local PhysicsService = game:GetService("PhysicsService")

local trackCache: { [Animator]: { [string]: AnimationTrack } } = {}

local function registerGroupIfMissing(groupName: string): ()
	if not PhysicsService:IsCollisionGroupRegistered(groupName) then
		PhysicsService:RegisterCollisionGroup(groupName)
	end
end

local function configureCollisionGroups(): ()
	registerGroupIfMissing("Players")
	registerGroupIfMissing("Projectiles")
	PhysicsService:CollisionGroupSetCollidable("Players", "Players", false)
end

local function loadCachedTrack(humanoid: Humanoid, animationId: string): AnimationTrack?
	local animator = humanoid:FindFirstChildOfClass("Animator")
	if animator == nil then
		return nil
	end

	local byId = trackCache[animator]
	if byId == nil then
		byId = {}
		trackCache[animator] = byId
		animator.Destroying:Once(function()
			trackCache[animator] = nil
		end)
	end

	local existing = byId[animationId]
	if existing ~= nil then
		return existing
	end

	local animation = Instance.new("Animation")
	animation.AnimationId = animationId
	local track = animator:LoadAnimation(animation)
	animation:Destroy()
	byId[animationId] = track
	return track
end

-- Must run on the assembly's network owner (server for SetNetworkOwner(nil) NPCs/props,
-- or the owning client via RemoteEvent for player-owned characters).
local function applyKnockback(rootPart: BasePart, direction: Vector3, launchSpeed: number): ()
	if rootPart.Anchored or direction.Magnitude < 1e-4 then
		return
	end
	local impulse = direction.Unit * rootPart.AssemblyMass * launchSpeed
	rootPart:ApplyImpulse(impulse)
end

return {
	configureCollisionGroups = configureCollisionGroups,
	loadCachedTrack = loadCachedTrack,
	applyKnockback = applyKnockback,
}
```

## Common AI Anti-Patterns

- **Calling `Humanoid:LoadAnimation()`:** Deprecated; always resolve `Humanoid:FindFirstChildOfClass("Animator")`.
- **Creating a new `Animation` + `LoadAnimation()` inside every click event:** Quickly hits Roblox's active track cap and degrades rig animation performance.
- **Leaving unanchored NPCs with automatic network ownership:** When a player runs next to an NPC, Roblox hands physics ownership to that client, letting exploiters teleport or freeze enemies. Lock NPCs to `SetNetworkOwner(nil)` on the server.
- **Calling `BasePart:ApplyImpulse` from the wrong network owner:** `ApplyImpulse` only affects unanchored assemblies simulated by the caller — call it on the server for `SetNetworkOwner(nil)` NPCs/props, or trigger it on the owning client via `RemoteEvent` for player characters.
- **Using `SetPrimaryPartCFrame`:** Deprecated and accumulates floating-point drift across repeated calls; always use `Model:PivotTo(cframe)`.

## Audit Checklist

- [ ] Animations load exclusively through `Animator:LoadAnimation()` and tracks are cached.
- [ ] Collision groups use string `BasePart.CollisionGroup` + `RegisterCollisionGroup`.
- [ ] Zero references to deprecated `Body*` movers, `.Velocity`, `.RotVelocity`, or `SetPrimaryPartCFrame`.
- [ ] Server-controlled physics assemblies lock ownership via `SetNetworkOwner(nil)`.
