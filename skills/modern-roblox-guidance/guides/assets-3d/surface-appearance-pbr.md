---
name: surface-appearance-pbr
description: Author and configure metalness-roughness PBR textures from Blender into Roblox SurfaceAppearance (ColorMap, OpenGL NormalMap, RoughnessMap, MetalnessMap).
category: assets-3d
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - AssetService.CreateSurfaceAppearanceAsync
  - SurfaceAppearance
  - SurfaceAppearance.AlphaMode
  - SurfaceAppearance.EmissiveStrength
  - SurfaceAppearance.EmissiveTint
  - MeshPart
  - MaterialVariant
tags:
  - surfaceappearance
  - pbr
  - textures
  - normalmap
  - roughness
  - metalness
  - colormap
  - blender
  - materialvariant
---

# PBR Materials & `SurfaceAppearance` (Blender → Studio)

## Baseline & Support

- **Status:** `live` across Roblox Studio and clients.
- **Workflow:** Roblox uses a **Metalness-Roughness** PBR pipeline with **OpenGL tangent-space normal maps (`Y+`, MikkTSpace)** — identical to Blender's default Principled BSDF!

## Modern Pattern vs. Legacy

| Need | Modern PBR Pattern (`DO`) | Legacy / Broken (`DO NOT`) |
| :--- | :--- | :--- |
| Hero prop / character unique PBR maps | `SurfaceAppearance` child under `MeshPart` (`ColorMap`, `NormalMap`, `RoughnessMap`, `MetalnessMap`, `EmissiveMaskContent`) | Baking lighting into flat `MeshPart.TextureID` |
| Tiling world surfaces (stone, wood, brick, metal across many parts) | `MaterialVariant` under `MaterialService` (reuses one tiling PBR set across hundreds of parts) | Duplicating `SurfaceAppearance` + unique 1024px textures on every wall |
| Transparency / cutouts (leaves, fences, glass) | `SurfaceAppearance.AlphaMode`: `Transparency` (alpha cutouts), `Overlay` (reveals `MeshPart.Color`), `TintMask` (alpha limits where `SurfaceAppearance.Color` tints), or `Opaque` (ignores alpha) | Relying on `BasePart.Transparency` alone when you need alpha-masked foliage |

- **MANDATORY:** Remember **1 `SurfaceAppearance` per `MeshPart`**. If a Blender prop has two distinct PBR texture sets (e.g., wood handle + iron blade with separate UVs), either pack both into one shared texture atlas **or** split into two mesh objects before export.
- **MANDATORY:** Export **OpenGL (`Y+`)** normal maps from Blender/Substance — DirectX (`Y-`) normal maps invert lighting/bevels inside Roblox Studio (flip the green channel if converting from DirectX!).
- **DO:** Keep texture resolutions right-sized (Roblox supports uploads up to **4096×4096** for general PBR maps, with tighter caps on Marketplace avatar items): treat `1024×1024` for hero assets/atlases, `512×512` for medium props, and `256×256` for small clutter as recommended mobile/VRAM performance budgets.
- **DO:** Prefer `MaterialVariant` (in `MaterialService`) for repeating architectural surfaces (brick, plaster, planks, concrete) so `StudsPerTile` scales cleanly without UV stretching across modular walls.
- **DO NOT:** Upload redundant solid-white or solid-black `MetalnessMap` / `RoughnessMap` images for purely dielectric non-metal props when a small shared map or `MaterialVariant` achieves the same look at a fraction of VRAM.

## Map-by-Map Specification (Blender → Roblox)

| `SurfaceAppearance` Property | Color Space in Blender | Channel / Format Rules |
| :--- | :--- | :--- |
| `ColorMap` | sRGB | Albedo only (no baked directional shadows); alpha channel used when `AlphaMode` is `Overlay`, `Transparency`, or `TintMask` |
| `NormalMap` | Non-Color | Tangent-space OpenGL (`+X Right, +Y Up, +Z Out`, MikkTSpace) |
| `RoughnessMap` | Non-Color (grayscale) | `0` (black) = mirror smooth, `1` (white) = fully rough matte |
| `MetalnessMap` | Non-Color (grayscale) | `0` (black) = dielectric (wood, stone, cloth), `1` (white) = bare metal |
| `EmissiveMaskContent` | Non-Color (grayscale / red channel) | `0` (black) = non-emissive, `1` (white) = full emission modulated by `EmissiveStrength` and `EmissiveTint` |

## Core Implementation

```luau
--!strict
-- Runtime helper to create and attach a SurfaceAppearance cleanly on a MeshPart.
-- *Map (*MapContent) texture properties require PluginSecurity to assign in live scripts;
-- use AssetService:CreateSurfaceAppearanceAsync (yields) or clone pre-built templates from
-- ReplicatedStorage. Color, EmissiveStrength and EmissiveTint are runtime-writable directly.

local AssetService = game:GetService("AssetService")

export type PbrAssetSet = {
	colorMap: string,
	normalMap: string?,
	roughnessMap: string?,
	metalnessMap: string?,
	emissiveMask: string?,
	emissiveStrength: number?,
	emissiveTint: Color3?,
	alphaMode: Enum.AlphaMode?,
}

local function applySurfaceAppearanceAsync(meshPart: MeshPart, assets: PbrAssetSet): SurfaceAppearance?
	local contentMaps: { [string]: Content } = {
		ColorMap = Content.fromUri(assets.colorMap),
	}
	if assets.normalMap ~= nil then
		contentMaps.NormalMap = Content.fromUri(assets.normalMap)
	end
	if assets.roughnessMap ~= nil then
		contentMaps.RoughnessMap = Content.fromUri(assets.roughnessMap)
	end
	if assets.metalnessMap ~= nil then
		contentMaps.MetalnessMap = Content.fromUri(assets.metalnessMap)
	end
	if assets.emissiveMask ~= nil then
		contentMaps.EmissiveMask = Content.fromUri(assets.emissiveMask)
	end

	local ok, result = pcall(function(): SurfaceAppearance
		return AssetService:CreateSurfaceAppearanceAsync(contentMaps)
	end)
	if not ok or typeof(result) ~= "Instance" or not result:IsA("SurfaceAppearance") then
		warn(`CreateSurfaceAppearanceAsync failed: {tostring(result)}`)
		return nil
	end

	local existing = meshPart:FindFirstChildOfClass("SurfaceAppearance")
	if existing ~= nil then
		existing:Destroy()
	end

	result.AlphaMode = assets.alphaMode or Enum.AlphaMode.Overlay
	if assets.emissiveStrength ~= nil then
		result.EmissiveStrength = assets.emissiveStrength
	end
	if assets.emissiveTint ~= nil then
		result.EmissiveTint = assets.emissiveTint
	end
	result.Parent = meshPart
	return result
end

return {
	applySurfaceAppearanceAsync = applySurfaceAppearanceAsync,
}
```

## Common AI Anti-Patterns

- **Assigning `SurfaceAppearance.ColorMap`, `NormalMap`, `RoughnessMap`, `MetalnessMap`, or `*Content` maps in a live script:** Those map properties are write-protected under **`PluginSecurity`** (`ColorMapContent`..`EmissiveMaskContent` are readable at runtime, not writable) — writing them from a `Script` or `LocalScript` throws a runtime security error even on a newly created `Instance.new("SurfaceAppearance")`! At runtime, call `AssetService:CreateSurfaceAppearanceAsync` with `Content.fromUri(...)` / `EditableImage`s (including `EmissiveMask`) or clone pre-authored `SurfaceAppearance` templates from `ReplicatedStorage`, and animate `Color`, `EmissiveStrength`, or `EmissiveTint` directly (`Security: None`). Maps passed to `CreateSurfaceAppearanceAsync` cannot be swapped after creation, and `EditableImage`s don't replicate from server to client (a server-assigned one shows a checkerboard on clients).
- **Exporting DirectX normal maps (`Y-`):** Makes embossed grooves look inverted under Roblox directional lighting.
- **Using `SurfaceAppearance` with `AlphaMode = Transparency` on solid opaque props:** Triggers alpha-sorting overhead and sorting artifacts; keep `AlphaMode = Overlay` (default) for opaque assets.

## Audit Checklist

- [ ] Normal maps are OpenGL (`Y+`, MikkTSpace), Non-Color baked.
- [ ] Albedo (`ColorMap`) contains zero baked directional lighting; textures fit your mobile/VRAM budget (recommended `<= 1024×1024`, platform upload max `4096×4096`).
- [ ] Runtime scripts create/swap PBR materials via `AssetService:CreateSurfaceAppearanceAsync` or cloned templates (never direct `PluginSecurity` map property assignment).
- [ ] Each `MeshPart` has at most 1 PBR material/atlas; repeating architectural surfaces use `MaterialVariant`.
- [ ] `AlphaMode = Transparency` is used only on genuinely alpha-masked/translucent meshes.
