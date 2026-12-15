---
name: modular-kits-and-attachments
description: Design grid-snapped modular 3D level kits and Blender Attachment conventions (_Att, snap sockets) for instanced MeshPart performance in Roblox Studio.
category: assets-3d
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Attachment
  - MeshPart
  - Model
  - Model.PrimaryPart
  - Model.PivotTo
  - WeldConstraint
tags:
  - modular
  - attachments
  - kit
  - snapping
  - blender
  - instancing
  - level-design
  - sockets
  - weldconstraint
---

# Modular 3D Kits & Blender `Attachment` Conventions

## Baseline & Support

- **Status:** `live` across Roblox Studio's 3D Importer and Engine runtime.
- **Why It Matters:** Cloning a small set of modular `MeshPart` kit pieces (sharing the same `MeshId` + `SurfaceAppearance`) lets Roblox's renderer **hardware-instance** geometry and dramatically cuts memory and draw calls compared to importing one giant unique map mesh.

## Modern Pattern vs. Legacy

| Need | Modern Modular Pattern (`DO`) | Legacy / Heavy (`DO NOT`) |
| :--- | :--- | :--- |
| Level architecture | Small kit of grid-snapped `MeshPart`s (4, 8, 12, or 16 studs) reused via cloning/instancing | Exporting an entire room/city as one monolithic 200k-tri mesh |
| Socket / snap / accessory points from Blender | Empty or small marker objects ending in `_Att` so the 3D Importer creates real `Attachment` instances automatically | Manually eyeballing `CFrame` offsets in Luau for every weapon grip, turret mount, or wall socket |
| Rigid assembly of multi-part kits | `WeldConstraint` (`Part0`, `Part1`) or `Anchored = true` on static world modules | Legacy `Weld` with manual `C0`/`C1` math or deprecated `MakeJoints()` |
| Aligning modules in code | Align via `Attachment.WorldCFrame` + `model:PivotTo(...)` | Computing fragile bounding-box offsets from `GetExtentsSize()` |

- **MANDATORY:** Model modular pieces on a consistent stud grid (e.g., wall width = 8 or 16 studs, floor thickness = 1 or 2 studs, wall height = 12 or 16 studs) with pivots placed on clean grid corners or edge centers — never arbitrary floating origins!
- **DO:** Use Roblox's official Blender attachment naming conventions when exporting rigged assets, weapons, or snap sockets:
  - Append **`_Att`** to Blender marker mesh/empty names (e.g., `Muzzle_Att`, `SocketNorth_Att`, `Grip_Att`, `Hat_Att`, `RightGrip_Att`, `BodyBack_Att`) so Studio's 3D Importer auto-generates `Attachment` children (yielding Studio names like `HatAttachment` / `RightGripAttachment` / `BodyBackAttachment`).
- **DO:** Reuse identical `MeshPart` assets (`Clone()`) for repeating pillars, tiles, railings, and trims so the engine batches them into instanced draw calls and downloads the mesh once.
- **DO:** Set `Model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic` on interactive modular prefabs (doors, chests, turrets) so sockets and sub-parts stream in together.
- **DO NOT:** Mix negative scale flips (`Scale X = -1` in Blender) to mirror left/right modular pieces — negative scales invert normals/windings and break collisions; apply scale and recalculate normals (`Shift+N`) instead.

## Core Implementation

```luau
--!strict
-- Snap a modular room/prop Model so its entry Attachment aligns flush with a target Attachment socket.

local function snapModelToSocket(
	moduleModel: Model,
	moduleEntryAttachment: Attachment,
	targetSocket: Attachment
): ()
	-- Rotate 180 degrees around Y if sockets face outward along +Z/-Z so entrances mate cleanly.
	local targetWorld = targetSocket.WorldCFrame * CFrame.Angles(0, math.pi, 0)
	local modelPivot = moduleModel:GetPivot()
	local entryRelativeToPivot = modelPivot:ToObjectSpace(moduleEntryAttachment.WorldCFrame)
	local newPivot = targetWorld * entryRelativeToPivot:Inverse()
	moduleModel:PivotTo(newPivot)
end

local function weldModelToPrimary(model: Model): ()
	local primary = model.PrimaryPart
	if primary == nil then
		return
	end
	for _, descendant in model:GetDescendants() do
		if descendant:IsA("BasePart") and descendant ~= primary then
			local weld = Instance.new("WeldConstraint")
			weld.Part0 = primary
			weld.Part1 = descendant
			weld.Parent = primary
		end
	end
end

return {
	snapModelToSocket = snapModelToSocket,
	weldModelToPrimary = weldModelToPrimary,
}
```

## Common AI Anti-Patterns

- **Using `Model:SetPrimaryPartCFrame()`:** Deprecated and accumulates floating-point drift on snapped modular levels. Always use `Model:PivotTo()`.
- **Using legacy `Weld` or `ManualWeld` instead of `WeldConstraint`:** `WeldConstraint` locks current relative positions automatically without manual `C0`/`C1` calculations.
- **Giving every identical modular wall a unique `MeshId` or unique `SurfaceAppearance`:** Prevents GPU instancing and multiplies memory usage across large maps.

## Audit Checklist

- [ ] Modular kit dimensions snap cleanly to a fixed stud grid (e.g., 4/8/16 studs) with clean Blender origins.
- [ ] Repeating geometry clones shared `MeshPart` assets for GPU instancing.
- [ ] Blender sockets/grips end with `_Att` so the 3D Importer auto-generates `Attachment` instances.
- [ ] Runtime snapping uses `Attachment.WorldCFrame` + `Model:PivotTo()`, and rigid parts use `WeldConstraint`.
