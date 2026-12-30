---
name: spatial-queries-shapecast
description: Perform hitscan, melee sweeps, and area overlap detection with Workspace Raycast, Blockcast, Spherecast, Shapecast, and OverlapParams instead of deprecated Ray.new and Region3.
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Workspace.Raycast
  - Workspace.Blockcast
  - Workspace.Spherecast
  - Workspace.Shapecast
  - Workspace.GetPartBoundsInBox
  - Workspace.GetPartBoundsInRadius
  - Workspace.GetPartsInPart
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

- **Status:** `live` across Roblox client and server.
- **Why It Matters:** `Ray.new()`, `Workspace:FindPartOnRay*`, and `Workspace:FindPartsInRegion3*` are deprecated and slower than Roblox's modern spatial query APIs.

## Modern Pattern vs. Legacy

| Need | Modern Spatial Query (`DO`) | Legacy / Deprecated (`DO NOT`) |
| :--- | :--- | :--- |
| Point/laser hitscan | `workspace:Raycast(origin, direction, raycastParams)` | `Ray.new()` + `FindPartOnRay*` |
| Wide projectile / melee sweep | `workspace:Spherecast(origin, radius, dir, params)` or `Blockcast(cframe, size, dir, params)` | Firing 9 separate raycasts in a grid |
| Custom-part sweep | `workspace:Shapecast(part, direction, raycastParams)` | Polling `BasePart.Touched` (unreliable at high speed!) |
| Instant AoE / explosion hitbox | `workspace:GetPartBoundsInRadius(center, radius, overlapParams)` | `Region3.new` + `FindPartsInRegion3` or spawning invisible `Touched` spheres |
| Oriented box overlap | `workspace:GetPartBoundsInBox(cframe, size, overlapParams)` | Axis-aligned `Region3` (cannot rotate!) |

- **MANDATORY:** Reuse `RaycastParams` and `OverlapParams` objects when firing frequent queries (update `.FilterDescendantsInstances` only when needed) instead of allocating new params inside inner loops.
- **MANDATORY:** Remember that `direction` in `Raycast` / `Spherecast` / `Blockcast` is a **displacement vector whose length is the max distance** (e.g., `unitDir * 120`), NOT a unit vector with a separate distance argument. Engine limits: `Raycast` direction up to 15,000 studs; `Blockcast`, `Spherecast`, and `Shapecast` up to 1024 studs; `Spherecast` radius up to 256; `Blockcast` size up to 512.
- **DO:** Set `params.RespectCanCollide = true` (or specify `params.CollisionGroup`) to ignore decorative triggers and non-collidable VFX parts cleanly.
- **DO:** Cap `overlapParams.MaxParts` on large AoE queries to prevent worst-case frame spikes in dense scenes.
- **DO NOT:** Rely on `BasePart.Touched` for authoritative melee/projectile hitboxes — `Touched` depends on physics contact stepping, misses fast objects, and fires inconsistently on anchored parts.

## Core Implementation

```luau
--!strict
-- Melee sphere sweep + AoE radius query using modern Workspace spatial queries.

local function sweepMeleeTargets(
	origin: Vector3,
	direction: Vector3,
	range: number,
	radius: number,
	ignoreList: { Instance }
): RaycastResult?
	if direction.Magnitude < 1e-4 then
		return nil
	end
	local params = RaycastParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = ignoreList
	params.RespectCanCollide = true

	return workspace:Spherecast(origin, radius, direction.Unit * range, params)
end

local function findHumanoidsInRadius(center: Vector3, radius: number, ignoreList: { Instance }): { Humanoid }
	local params = OverlapParams.new()
	params.FilterType = Enum.RaycastFilterType.Exclude
	params.FilterDescendantsInstances = ignoreList
	params.MaxParts = 64

	local parts = workspace:GetPartBoundsInRadius(center, radius, params)
	local seen: { [Humanoid]: boolean } = {}
	local results: { Humanoid } = {}

	for _, part in parts do
		local model = part:FindFirstAncestorOfClass("Model")
		local humanoid = if model then model:FindFirstChildOfClass("Humanoid") else nil
		if humanoid ~= nil and humanoid.Health > 0 and not seen[humanoid] then
			seen[humanoid] = true
			table.insert(results, humanoid)
		end
	end

	return results
end

return {
	sweepMeleeTargets = sweepMeleeTargets,
	findHumanoidsInRadius = findHumanoidsInRadius,
}
```

## Common AI Anti-Patterns

- **Passing a unit vector without multiplying by distance:** `workspace:Raycast(origin, lookVector, params)` only checks 1 stud ahead! Multiply by range (`lookVector * maxDistance`).
- **Using `Raycast` / `Spherecast` from inside a target part:** Queries ignore hits that already overlap the starting origin — step the origin slightly back or run a quick `GetPartBoundsInRadius` for point-blank checks.
- **Deduplicating hit characters incorrectly:** Multiple limbs (`LeftArm`, `Torso`, `Head`) return from `GetPartBoundsInRadius`; always deduplicate by `Humanoid` / character `Model` so one explosion does not deal 6x damage.

## Audit Checklist

- [ ] Zero `Ray.new`, `FindPartOnRay*`, or `FindPartsInRegion3*` calls.
- [ ] Direction vectors are scaled to the intended max distance.
- [ ] Overlap hitboxes deduplicate by `Humanoid` / `Model` and cap `OverlapParams.MaxParts`.
- [ ] Filter lists exclude the attacker's character and non-collidable VFX appropriately.
