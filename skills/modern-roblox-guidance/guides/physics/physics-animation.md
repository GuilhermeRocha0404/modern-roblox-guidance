---
name: physics-animation
description: Use modern Roblox physics and animation APIs (Animator, string CollisionGroups, SetNetworkOwner, and Assembly velocities) instead of deprecated Humanoid and BodyMover patterns.
category: physics
kind: discipline
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - Animator
  - Animator.LoadAnimation
  - Animator.GetTrackByAnimationId
  - AnimationController
  - WorldRoot.RegisterCollisionGroup
  - WorldRoot.IsCollisionGroupRegistered
  - WorldRoot.CollisionGroupSetCollidable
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
- **Related Guides:** Retrieve `constraint-movers` (replacing `BodyVelocity`/`BodyGyro`), `spatial-queries-shapecast` (replacing `FindPartOnRay*`/`FindPartsInRegion3*`), `pathfinding-navigation` (NPC navigation), or `character-controller-manager` (physics character controllers).
- **Server Authority:** the network ownership and track caching advice below is for the traditional model. With `Workspace.AuthorityMode = Server`, clients can't own physics and tracks must not be cached; follow `server-authority`.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Deprecated (`DO NOT`) |
| :--- | :--- | :--- |
| Loading animations | `Animator:LoadAnimation(animation)` (child of `Humanoid` or `AnimationController`) | `Humanoid:LoadAnimation()` or `AnimationController:LoadAnimation()` (on both classes, `GetPlayingAnimationTracks()` and `AnimationPlayed` are deprecated too) |
| Collision filtering | `workspace:RegisterCollisionGroup("Name")` + `part.CollisionGroup = "Name"` (or a `NoCollisionConstraint` for one pair of parts) | `PhysicsService` (deprecated in favor of `WorldRoot`), `CreateCollisionGroup`, `SetPartCollisionGroup`, numeric `CollisionGroupId` |
| Reading / setting velocity | `part.AssemblyLinearVelocity`, `part.AssemblyAngularVelocity`, `part:ApplyImpulse(v)`, `part:ApplyAngularImpulse(v)` (prefer an impulse or a mover for changes; setting velocity directly may lead to unrealistic motion) | `part.Velocity`, `part.RotVelocity` (deprecated) |
| Instant knockback / jump impulse | `part:ApplyImpulse(direction * part.AssemblyMass * speed)` | Spawning temporary `BodyVelocity` objects (deprecated class) |
| Moving models cleanly | `model:PivotTo(cframe)` (repeated calls don't accumulate floating-point drift between parts) | `model:SetPrimaryPartCFrame(cframe)` (deprecated, superseded by `PivotTo`) |

- **MANDATORY:** Always load `AnimationTrack`s through an `Animator` instance. Create the `Animator` on the **server**; tracks loaded on an `Animator` created locally don't replicate. For a player's own character, animations started on that player's client replicate to everyone; for any other rig, load and start them on the server.
- **MANDATORY:** Don't call `animator:LoadAnimation(anim)` repeatedly on every attack or swing: every call creates a new `AnimationTrack`, which can impact performance if overused. In the traditional model, cache the tracks on the rig or look up one already loaded with `Animator:GetTrackByAnimationId()`. Under Server Authority, don't cache track references across frames: call `GetTrackByAnimationId()` each time and load only if it returns `nil`. The `Animator` must be in `Workspace` before `LoadAnimation()` is called, or it throws.
- **DO:** Register collision groups at edit time in Studio's Collision Groups editor when you can, because registering has a cost that grows with the number of parts. In scripts, do it on the server and in a single script, so no group is used before it exists. The limit is 32 groups per world, and `"Default"` is reserved.
- **DO** (*Recommendation*): Call `part:SetNetworkOwner(nil)` on gameplay-critical projectiles, traps, and NPCs that clients should not be able to manipulate. The docs advise doing so conservatively, since it may make physics interactions jittery for clients. It is a server-side call and can't be used on anchored parts; `CanSetNetworkOwnership()` tells you whether it would error.
- **DO NOT** (*Recommendation*): Mutate `CFrame` every frame on unanchored physics objects expecting realistic collisions; use Constraint Movers (`constraint-movers`) or `ApplyImpulse`.

## Core Implementation

```luau
--!strict
-- Set up string-based collision groups, load/cache an AnimationTrack via Animator, and apply knockback.

-- Traditional model only: under Server Authority, use Animator:GetTrackByAnimationId() instead of a cache.
local trackCache: { [Animator]: { [string]: AnimationTrack } } = {}

local function registerGroupIfMissing(groupName: string): ()
	if not workspace:IsCollisionGroupRegistered(groupName) then
		workspace:RegisterCollisionGroup(groupName)
	end
end

-- Server only.
local function configureCollisionGroups(): ()
	registerGroupIfMissing("Players")
	registerGroupIfMissing("Projectiles")
	workspace:CollisionGroupSetCollidable("Players", "Players", false)
	workspace:CollisionGroupSetCollidable("Projectiles", "Projectiles", false)
end

-- Assigns current and future parts. Disconnect the result if the model stops using the group.
local function assignCollisionGroup(model: Model, groupName: string): RBXScriptConnection
	local function assign(descendant: Instance): ()
		if descendant:IsA("BasePart") then
			descendant.CollisionGroup = groupName
		end
	end
	for _, descendant in model:GetDescendants() do
		assign(descendant)
	end
	return model.DescendantAdded:Connect(assign)
end

local function loadCachedTrack(humanoid: Humanoid, animationId: string): AnimationTrack?
	local animator = humanoid:FindFirstChildOfClass("Animator")
	if animator == nil or not animator:IsDescendantOf(workspace) then
		return nil
	end

	local byId = trackCache[animator]
	if byId == nil then
		byId = {}
		trackCache[animator] = byId
		-- Fires only if the character is destroyed, which is not always automatic:
		-- see memory-and-connection-cleanup (PlayerCharacterDestroyBehavior).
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
	byId[animationId] = track
	return track
end

-- For a server-owned part, call this on the server; a client call has no effect.
-- Recommendation: for player characters, trigger it on the owning client via RemoteEvent.
local function applyKnockback(rootPart: BasePart, direction: Vector3, launchSpeed: number): ()
	-- One anchored part anchors the whole assembly and makes AssemblyMass infinite.
	local assemblyRoot = rootPart.AssemblyRootPart
	if assemblyRoot == nil or assemblyRoot.Anchored then
		return
	end
	local magnitude = direction.Magnitude
	if not math.isfinite(magnitude) or magnitude < 1e-4 then
		return
	end
	local impulse = direction.Unit * rootPart.AssemblyMass * launchSpeed
	rootPart:ApplyImpulse(impulse)
end

return {
	configureCollisionGroups = configureCollisionGroups,
	assignCollisionGroup = assignCollisionGroup,
	loadCachedTrack = loadCachedTrack,
	applyKnockback = applyKnockback,
}
```

## Common AI Anti-Patterns

- **Calling `Humanoid:LoadAnimation()`:** Deprecated; always resolve `Humanoid:FindFirstChildOfClass("Animator")`.
- **Creating a new `Animation` + `LoadAnimation()` inside every click event:** Each call creates a new `AnimationTrack` and may impact performance if overused.
- **Leaving gameplay-critical unanchored NPCs with automatic network ownership:** Parts close to a player's character are more likely to become owned by that client, and Roblox can't verify physics calculated by a client, so an exploiter can teleport them or move them through walls. A client can also fire `Touched` events on parts it owns. *Recommendation:* use `SetNetworkOwner(nil)` on the server, within the limits above.
- **Calling `BasePart:ApplyImpulse` from the wrong side:** If the server owns the part, call it from a server script; a client call has no effect. If a client owns the part through **automatic** ownership, either a client or a server script can call it. The same applies to setting `AssemblyLinearVelocity`. The docs don't cover ownership assigned with `SetNetworkOwner(player)`; *Recommendation:* in that case, and for player characters, trigger it on the owning client via `RemoteEvent`.
- **Using `SetPrimaryPartCFrame`:** Deprecated; use `Model:PivotTo(cframe)`, which caches part offsets so repeated calls don't accumulate floating-point drift.

## Audit Checklist

- [ ] Animations load exclusively through `Animator:LoadAnimation()` and tracks are reused: cached in the traditional model, looked up with `GetTrackByAnimationId()` under Server Authority.
- [ ] Collision groups use string `BasePart.CollisionGroup` + `RegisterCollisionGroup`, are registered in one place, and are actually assigned to parts.
- [ ] Zero references to deprecated `Body*` movers, `.Velocity`, `.RotVelocity`, or `SetPrimaryPartCFrame`.
- [ ] Gameplay-critical, unanchored assemblies that clients must not manipulate use `SetNetworkOwner(nil)` on the server (*Recommendation*).

## Sources

- [`Animator`](https://create.roblox.com/docs/reference/engine/classes/Animator), [`AnimationController`](https://create.roblox.com/docs/reference/engine/classes/AnimationController), [Use animations](https://create.roblox.com/docs/animation/using), [track caching under Server Authority](https://create.roblox.com/docs/projects/server-authority/techniques#avoid-track-caching)
- [Collisions](https://create.roblox.com/docs/workspace/collisions), [`WorldRoot`](https://create.roblox.com/docs/reference/engine/classes/WorldRoot), [`PhysicsService`](https://create.roblox.com/docs/reference/engine/classes/PhysicsService)
- [Network ownership](https://create.roblox.com/docs/physics/network-ownership), [`BasePart`](https://create.roblox.com/docs/reference/engine/classes/BasePart), [Assemblies](https://create.roblox.com/docs/physics/assemblies)
- [`PVInstance:PivotTo`](https://create.roblox.com/docs/reference/engine/classes/PVInstance#PivotTo), [`Model` reference](https://create.roblox.com/docs/reference/engine/classes/Model#SetPrimaryPartCFrame)
