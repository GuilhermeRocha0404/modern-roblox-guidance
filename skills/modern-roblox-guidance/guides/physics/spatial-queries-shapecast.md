---
name: spatial-queries-shapecast
description: Perform hitscan, melee sweeps, and area overlap detection with Workspace Raycast, Blockcast, Spherecast, Shapecast, and OverlapParams instead of deprecated FindPartOnRay and FindPartsInRegion3.
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - WorldRoot.Raycast
  - WorldRoot.Blockcast
  - WorldRoot.Spherecast
  - WorldRoot.Shapecast
  - WorldRoot.GetPartBoundsInBox
  - WorldRoot.GetPartBoundsInRadius
  - WorldRoot.GetPartsInPart
  - RaycastParams
  - OverlapParams
tags:
  - raycast
  - shapecast
  - blockcast
  - spherecast
  - overlap
  - hitbox
  - hitscan
  - ray
  - region3
  - spatial
---

# Modern Spatial Queries & Shapecasting

## Baseline & Support

- **Status:** `live` across Roblox client and server. With streaming enabled, client spatial queries reflect only streamed-in content, and low-detail "imposter" terrain and models are never hit; validate hits on the server.
- **Why It Matters:** `Workspace:FindPartOnRay*` and `Workspace:FindPartsInRegion3*` are deprecated. `Ray` itself is not: `Camera:ViewportPointToRay()` returns a one-stud unit `Ray`; pass its `Origin` and `Direction * maxDistance` to `Raycast`, which takes `Vector3`s instead of a `Ray`.
- **Parallel Luau:** `Raycast`, `Blockcast`, `Spherecast`, and the overlap queries are marked thread `Safe`; `Shapecast` is `Unsafe`, so call it in serial.

## Modern Pattern vs. Legacy

| Need | Modern Spatial Query (`DO`) | Legacy / Deprecated (`DO NOT`) |
| :--- | :--- | :--- |
| Point/laser hitscan | `workspace:Raycast(origin, direction, raycastParams)` | `FindPartOnRay*` |
| Wide projectile / melee sweep | `workspace:Spherecast(origin, radius, dir, params)` or `Blockcast(cframe, size, dir, params)`; each returns the first hit only | *Recommendation:* avoid firing 9 separate raycasts in a grid |
| Custom-part sweep | `workspace:Shapecast(part, direction, raycastParams)`; excludes `part` itself, optional `cframeOverride` / `sizeOverride` | Relying on `BasePart.Touched` |
| Instant AoE / explosion hitbox | `workspace:GetPartBoundsInRadius(center, radius, overlapParams)` | `Region3.new` + `FindPartsInRegion3`; *Recommendation:* also avoid spawning invisible `Touched` spheres |
| Oriented box overlap | `workspace:GetPartBoundsInBox(cframe, size, overlapParams)` | Axis-aligned `Region3` + `FindPartsInRegion3` (cannot rotate!) |
| Exact volume overlap | `workspace:GetPartsInPart(part, overlapParams)`, with `part` in the same `WorldRoot`; the two `GetPartBounds*` queries test parts' **bounding boxes**, which is cheaper but less accurate for spheres, unions, and meshes | `BasePart:GetTouchingParts()` |

- **Recommendation:** Reuse `RaycastParams` and `OverlapParams` objects when firing frequent queries (all their members can be changed) instead of allocating new params inside inner loops.
- **DO:** Filter with `ExcludeInstances` and `IncludeInstances`, which supersede `FilterDescendantsInstances` + `FilterType` for new work. They can be combined, and exclusions win. Leaving `IncludeInstances` unset (`nil`) includes everything; `{}` includes nothing.
- **MANDATORY:** Remember that `direction` in `Raycast` / `Spherecast` / `Blockcast` / `Shapecast` is a **displacement vector whose length is the max distance** (e.g., `unitDir * 120`), NOT a unit vector with a separate distance argument. Engine limits: `Raycast` direction up to 15,000 studs; `Blockcast`, `Spherecast`, and `Shapecast` up to 1024 studs; `Spherecast` radius up to 256; `Blockcast` size up to 512.
- **DO:** Ignore decorative and VFX parts with `CanQuery = false` (takes effect only when `CanCollide` is also `false`) or `params.CollisionGroup` (a `WorldModel` has its own collision groups unless `UseWorkspaceCollisionGroups` is enabled). `params.RespectCanCollide = true` skips every non-collidable part, so use it for scenery checks, not character hits: by default only a character's torso and head have `CanCollide` enabled.
- **DO:** Narrow large AoE queries with `IncludeInstances` / `ExcludeInstances` before capping `overlapParams.MaxParts` (default `0` = no limit). It limits the parts returned, which bounds the results to process in dense scenes but can drop real targets.
- **DO NOT:** Rely on `BasePart.Touched` for authoritative melee/projectile hitboxes. It fires only from physical movement, not from `CFrame` changes, and at least one of the parts must be unanchored. A client can also fire it for parts it owns, even if the server sees no contact.

## Core Implementation

```luau
--!strict
-- Melee sphere sweep + AoE radius query using modern Workspace spatial queries.
local MAX_CAST_DISTANCE = 1024 -- engine limit for Blockcast, Spherecast, and Shapecast
local MAX_SPHERECAST_RADIUS = 256

-- Reused between calls; only the exclude list changes.
local sweepParams = RaycastParams.new()
local overlapParams = OverlapParams.new()

-- Returns the first hit only, and never a part that already overlaps the starting sphere.
-- Check every client-supplied number, including each vector component, with math.isfinite first
-- (see `networking-security`): NaN passes this guard.
local function sweepMelee(origin: Vector3, direction: Vector3, range: number, radius: number, ignoreList: { Instance }): RaycastResult?
	if direction.Magnitude < 1e-4 or range <= 0 then
		return nil
	end
	sweepParams.ExcludeInstances = ignoreList
	local displacement = direction.Unit * math.min(range, MAX_CAST_DISTANCE)
	return workspace:Spherecast(origin, math.min(radius, MAX_SPHERECAST_RADIUS), displacement, sweepParams)
end

local function findHumanoid(part: BasePart): Humanoid?
	local model = part:FindFirstAncestorWhichIsA("Model") -- also matches an Actor
	while model ~= nil do
		local humanoid = model:FindFirstChildOfClass("Humanoid")
		if humanoid ~= nil then
			return humanoid
		end
		model = model:FindFirstAncestorWhichIsA("Model") -- the part was in a Model nested inside the character
	end
	return nil
end

local function findHumanoidsInRadius(center: Vector3, radius: number, ignoreList: { Instance }): { Humanoid }
	overlapParams.ExcludeInstances = ignoreList
	local seen: { [Humanoid]: boolean } = {}
	local results: { Humanoid } = {}
	for _, part in workspace:GetPartBoundsInRadius(center, radius, overlapParams) do
		local humanoid = findHumanoid(part)
		if humanoid ~= nil and humanoid.Health > 0 and not seen[humanoid] then
			seen[humanoid] = true
			table.insert(results, humanoid)
		end
	end
	return results
end

return {
	sweepMelee = sweepMelee,
	findHumanoidsInRadius = findHumanoidsInRadius,
}
```

## Common AI Anti-Patterns

- **Passing a unit vector without multiplying by distance:** `workspace:Raycast(origin, lookVector, params)` only checks 1 stud ahead! Multiply by range (`lookVector * maxDistance`).
- **Casting a shape from inside a target:** `Spherecast`, `Blockcast`, and `Shapecast` don't detect parts that initially intersect the shape. *Recommendation:* step the origin slightly back or run a quick `GetPartBoundsInRadius` for point-blank checks.
- **Deduplicating hit characters incorrectly:** Multiple body parts (`Head`, `UpperTorso`, ...) return from `GetPartBoundsInRadius`; always deduplicate by `Humanoid` / character `Model` so one explosion does not damage the same character several times.

## Audit Checklist

- [ ] Zero `FindPartOnRay*` or `FindPartsInRegion3*` calls.
- [ ] Direction vectors are scaled to the intended max distance.
- [ ] Overlap hitboxes deduplicate by `Humanoid` / `Model`, and any `OverlapParams.MaxParts` cap can't drop real targets.
- [ ] Filter lists exclude the attacker's character and non-collidable VFX appropriately.

## Sources

- [Raycasting](https://create.roblox.com/docs/workspace/raycasting), [Collisions](https://create.roblox.com/docs/workspace/collisions), [`WorldRoot`](https://create.roblox.com/docs/reference/engine/classes/WorldRoot), [`RaycastParams`](https://create.roblox.com/docs/reference/engine/datatypes/RaycastParams), [`OverlapParams`](https://create.roblox.com/docs/reference/engine/datatypes/OverlapParams), [`Ray`](https://create.roblox.com/docs/reference/engine/datatypes/Ray), [`Camera`](https://create.roblox.com/docs/reference/engine/classes/Camera)
- [`BasePart`](https://create.roblox.com/docs/reference/engine/classes/BasePart), [`Humanoid`](https://create.roblox.com/docs/reference/engine/classes/Humanoid), [Network ownership](https://create.roblox.com/docs/physics/network-ownership), [Defensive design](https://create.roblox.com/docs/scripting/security/defensive-design)
