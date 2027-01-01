---
name: modular-kits-and-attachments
description: Design grid-snapped modular 3D level kits and Blender Attachment conventions (_Att, snap sockets) for instanced MeshPart performance in Roblox Studio.
category: assets-3d
kind: use-case
maturity: live
last-verified: 2027-01-01
roblox-apis:
  - Attachment
  - Attachment.WorldCFrame
  - MeshPart
  - Model
  - Model.PrimaryPart
  - Model.PivotTo
  - Model.ModelStreamingMode
  - SurfaceAppearance.Color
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

- **Status:** `live` across Roblox Studio's Importer and Engine runtime.
- **Why It Matters:** Cloning a small set of modular `MeshPart` kit pieces lets the engine's **instancing** collapse identical meshes into a single draw call and avoids loading the same content into memory several times, compared to importing a whole map at once. Pieces with the same `MeshContent` are instanced when:
  - their `SurfaceAppearance`s are identical; or
  - without a `SurfaceAppearance`, their `TextureContent` is identical; or
  - without either, their materials are identical.
- **Related Guides:** `assets-3d` holds the export, scale (1 Blender unit = 1 stud), pivot, and triangle rules; `surface-appearance-pbr` covers texture maps.

## Modern Pattern vs. Legacy

| Need | Modern Modular Pattern (`DO`) | Legacy / Heavy (`DO NOT`) |
| :--- | :--- | :--- |
| Level architecture | Small kit of grid-snapped `MeshPart`s reused via cloning/instancing (*Recommendation:* 4, 8, 12, or 16 studs) | Importing an entire room/city at once. The Importer doesn't de-duplicate meshes, so each repeated tile becomes a separate asset, and no single mesh can exceed 20,000 triangles |
| Socket / snap points from Blender | Small marker **mesh** objects ending in `_Att`, checked in the Importer, with an `Attachment` added in Studio when none was created | Manually eyeballing `CFrame` offsets in Luau for every weapon grip, turret mount, or wall socket |
| Rigid assembly of multi-part kits | `WeldConstraint` (`Part0`, `Part1`) for parts that move together; `Anchored = true` on static world modules | `Weld` with manual `C0`/`C1` math, or the deprecated `ManualWeld` and `MakeJoints()` |
| Aligning modules in code | Align via `Attachment.WorldCFrame` + `model:PivotTo(...)` | Computing offsets from `GetExtentsSize()`, which returns only the bounding box's size, not its position |

- **DO:** Model modular pieces on one consistent stud grid, with pivots in a consistent place — never arbitrary floating origins. The grid size itself is arbitrary, but it should be the same across the project.
  - Official examples use 16, 7.5, and 5 stud grids, with the pivot at the forward-most, lower corner or at a logical snap position (balconies, awnings).
  - *Recommendation:* wall width 8 or 16 studs, floor thickness 1 or 2 studs, wall height 12 or 16 studs.
  - Make each asset's largest height and width divisible by the smallest height and width in the kit, so pieces can move and rotate in incremental distances.
- **DO:** Append **`_Att`** to marker mesh names so the Importer can create `Attachment`s: `Hat_Att` or `BodyBack_Att` (official names for avatar **bodies**, which correspond to `HatAttachment` and `BodyBackAttachment` in Studio), or your own names such as `Muzzle_Att`, `SocketNorth_Att`, and `Grip_Att`. `RightGrip_Att` is the official name on the avatar's right hand.
- **DO:** Check the result before relying on it. Roblox's general mesh pages describe the `_Att` conversion without conditions, but the character body and layered accessory specifications say it only applies to meshes with caging data. If a weapon or wall marker imports as a plain mesh, add an `Attachment` in Studio at the marker's position and delete the marker.
- **DO NOT:** Import attachments for **rigid accessories** (hats, back items): it isn't supported. Studio's [Accessory Fitting Tool](https://create.roblox.com/docs/avatar/accessory-fitting-tool) adds and configures their `Attachment`.
- **DO:** Reuse identical `MeshPart` assets (`Clone()`) for repeating pillars, tiles, railings, and trims: upload each mesh once and duplicate it, so the engine can instance the copies.
- **DO:** Convert each kit piece into a [package](https://create.roblox.com/docs/projects/assets/packages), so you can update every copy through `PackageLink.AutoUpdate` or a mass update. Modified copies are skipped.
- **DO:** Vary pieces cheaply: map several meshes to one trim sheet, and tint a shared texture with `SurfaceAppearance.Color` instead of uploading a recolored one.
- **DO:** Set `Model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic` on interactive modular prefabs (doors, chests, turrets) so their initial sockets and sub-parts stream in together (see `streaming-enabled-models`).
- **DO NOT:** Mirror left/right pieces with a negative scale (`Scale X = -1` in Blender), which can invert shading. Use the Mirror modifier, or apply the scale (Blender's `Corrective Flip Normals` option handles this) and check the normals (`Shift+N`).

## Core Implementation

```luau
--!strict
-- Snap a modular room/prop Model so its entry Attachment aligns flush with a target Attachment socket.

local WELD_FOLDER = "KitWelds"

local function snapModelToSocket(
	moduleModel: Model,
	moduleEntryAttachment: Attachment,
	targetSocket: Attachment
): ()
	assert(moduleEntryAttachment:IsDescendantOf(moduleModel), "the entry attachment must belong to the module")

	-- Rotate 180 degrees around Y so two outward-facing sockets mate face to face.
	-- This works for sockets facing along X or Z, as long as both keep Y pointing up.
	local targetWorld = targetSocket.WorldCFrame * CFrame.Angles(0, math.pi, 0)
	local modelPivot = moduleModel:GetPivot()
	local entryRelativeToPivot = modelPivot:ToObjectSpace(moduleEntryAttachment.WorldCFrame)
	local newPivot = targetWorld * entryRelativeToPivot:Inverse()
	moduleModel:PivotTo(newPivot)
end

-- Welds every part to the PrimaryPart. Safe to repeat: it rebuilds its own welds, including the ones
-- a Clone() carried over, even if the PrimaryPart changed. Call it before unanchoring the parts.
-- Do not use it on models with parts that must keep moving (Motor6D rigs, hinged doors).
local function weldModelToPrimary(model: Model): boolean
	local primary = model.PrimaryPart
	if primary == nil or not primary:IsDescendantOf(model) then
		warn(`{model:GetFullName()} has no PrimaryPart inside it; nothing was welded`)
		return false
	end

	-- The folder sits directly under the model, so a nested model keeps its own folder.
	for _, child in model:GetChildren() do
		if child.Name == WELD_FOLDER and child:IsA("Folder") then
			child:Destroy()
		end
	end

	local folder = Instance.new("Folder")
	folder.Name = WELD_FOLDER
	for _, descendant in model:GetDescendants() do
		if descendant:IsA("BasePart") and descendant ~= primary then
			local weld = Instance.new("WeldConstraint")
			weld.Part0 = primary
			weld.Part1 = descendant
			weld.Parent = folder
		end
	end
	folder.Parent = model
	return true
end

return {
	snapModelToSocket = snapModelToSocket,
	weldModelToPrimary = weldModelToPrimary,
}
```

- `PrimaryPart` is not set by default; assign it in Studio or in a script before welding.
- Move a welded assembly with `PivotTo` or `CFrame`. Setting one part's `Position` moves only that part, and the weld recalculates its offset.

## Common AI Anti-Patterns

- **Using `Model:SetPrimaryPartCFrame()`:** Deprecated and superseded by `Model:PivotTo()`, which caches part offsets so repeated calls don't accumulate floating-point drift.
- **Using `Weld` or `ManualWeld` instead of `WeldConstraint`:** `WeldConstraint` locks current relative positions automatically without manual `C0`/`C1` calculations. `ManualWeld` is deprecated; `Weld` is not, but it needs those offsets.
- **Giving every identical modular wall a unique `MeshId` or unique `SurfaceAppearance`:** Prevents instancing and multiplies memory usage across large maps.

## Audit Checklist

- [ ] Modular kit dimensions snap cleanly to one fixed stud grid, with consistent Blender origins.
- [ ] Repeating geometry clones shared `MeshPart` assets for instancing.
- [ ] Blender sockets/grips end with `_Att`, and each one was confirmed to exist as an `Attachment` in Studio after import.
- [ ] Runtime snapping uses `Attachment.WorldCFrame` + `Model:PivotTo()`, and rigid parts use `WeldConstraint`.

## Sources

- [Assemble modular environments](https://create.roblox.com/docs/tutorials/use-case-tutorials/modeling/assemble-modular-environments), [Develop polished assets](https://create.roblox.com/docs/tutorials/curriculums/environmental-art/develop-polished-assets), [Building architecture](https://create.roblox.com/docs/resources/beyond-the-dark/building-architecture), [Improve performance](https://create.roblox.com/docs/performance-optimization/improve)
- `_Att`: [Meshes](https://create.roblox.com/docs/parts/meshes), [Custom 3D assets](https://create.roblox.com/docs/art/modeling), [Character body specifications](https://create.roblox.com/docs/avatar/character-bodies/specifications#attachments), [Layered accessory specifications](https://create.roblox.com/docs/avatar/layered-accessories/specifications), [Rigid accessory specifications](https://create.roblox.com/docs/avatar/rigid-accessories/specifications)
- [`Model`](https://create.roblox.com/docs/reference/engine/classes/Model), [`PVInstance:PivotTo`](https://create.roblox.com/docs/reference/engine/classes/PVInstance#PivotTo), [`Attachment`](https://create.roblox.com/docs/reference/engine/classes/Attachment), [`ModelStreamingMode`](https://create.roblox.com/docs/reference/engine/enums/ModelStreamingMode)
- [`WeldConstraint`](https://create.roblox.com/docs/reference/engine/classes/WeldConstraint), [`Weld`](https://create.roblox.com/docs/reference/engine/classes/Weld), [`ManualWeld`](https://create.roblox.com/docs/reference/engine/classes/ManualWeld)
- [General specifications](https://create.roblox.com/docs/art/modeling/specifications), [Blender](https://create.roblox.com/docs/art/blender#mirror-modifier), Blender manual: [Apply](https://docs.blender.org/manual/en/latest/scene_layout/object/editing/apply.html), [Normals](https://docs.blender.org/manual/en/latest/modeling/meshes/editing/mesh/normals.html)
