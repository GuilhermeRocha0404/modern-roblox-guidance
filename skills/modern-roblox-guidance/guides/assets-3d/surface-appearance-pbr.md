---
name: surface-appearance-pbr
description: Author and configure metalness-roughness PBR textures from Blender into Roblox SurfaceAppearance (ColorMap, OpenGL NormalMap, RoughnessMap, MetalnessMap).
category: assets-3d
kind: use-case
maturity: live
last-verified: 2027-01-01
roblox-apis:
  - AssetService.CreateSurfaceAppearanceAsync
  - SurfaceAppearance
  - SurfaceAppearance.AlphaMode
  - SurfaceAppearance.Color
  - SurfaceAppearance.EmissiveStrength
  - SurfaceAppearance.EmissiveTint
  - SurfaceAppearance.ResampleMode
  - MeshPart
  - MaterialVariant
  - BasePart.MaterialVariant
  - Lighting.EnvironmentSpecularScale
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

- **Status:** `live` across Roblox Studio and clients. `AlphaMode.Opaque` is in beta and must be enabled in Studio.
- **Workflow:** Roblox uses a **Metalness-Roughness** PBR pipeline with **OpenGL tangent-space normal maps (`Y+`, MikkTSpace)**. Blender also uses the OpenGL convention by default, and its Principled BSDF takes the same base color, metallic, roughness, and normal inputs.
- **Related Guides:** `assets-3d` holds the export settings and the one-material-per-mesh rule.

## Modern Pattern vs. Legacy

| Need | Modern PBR Pattern (`DO`) | Legacy / Broken (`DO NOT`) |
| :--- | :--- | :--- |
| Hero prop / character unique PBR maps | `SurfaceAppearance` child under `MeshPart` (`ColorMap`, `NormalMap`, `RoughnessMap`, `MetalnessMap`, `EmissiveMaskContent`) | Baking lighting into flat `MeshPart.TextureID` |
| Tiling world surfaces (stone, wood, brick, metal across many parts) | `MaterialVariant` under `MaterialService` (reuses one tiling PBR set across hundreds of parts) | Duplicating `SurfaceAppearance` + unique 1024px textures on every wall |
| Transparency / cutouts (leaves, fences, glass) | `SurfaceAppearance.AlphaMode`: `Transparency` (alpha controls opacity), `Overlay` (default; transparent areas reveal `MeshPart.Color`), `TintMask` (alpha limits where `SurfaceAppearance.Color` tints), or `Opaque` (**beta**; ignores alpha) | Relying on `BasePart.Transparency` alone when you need alpha-masked foliage |

- **MANDATORY:** Use **1 `SurfaceAppearance` per `MeshPart`**. If a Blender prop has two distinct PBR texture sets (e.g., wood handle + iron blade with separate UVs), split it by material as described in `assets-3d`. *Recommendation:* packing both into one shared atlas also works, but Roblox favors individual textures unless the atlas is applied to batchable parts, because requesting one texture at high resolution streams in the entire atlas.
- **MANDATORY:** Use **OpenGL (`Y+`)** normal maps, whatever tool exports them. DirectX (`Y-`) maps invert the relief in Roblox Studio (flip the green channel if converting from DirectX!).
- **DO:** Export tangents with the mesh (options in `assets-3d`). Without them, a normal map may make no visible difference.
- **DO:** Keep texture resolutions right-sized. Roblox supports uploads up to **4096×4096**, with a 2048×2048 cap on Marketplace avatar assets. (The UV section of the same Roblox page still says 1024×1024, an older limit.) Memory depends on the pixel count: 1024×1024 costs four times as much as 512×512.

  | Map size | General guidance (object size in studs) | PBR budget table (asset size in units; its examples are avatar items) |
  | :--- | :--- | :--- |
  | `64×64`–`128×128` | — | 1×1×1 (jewelry, sunglasses) |
  | `256×256` | 5×5 | 2×2×2 (hair, shoes, t-shirts) |
  | `512×512` | 10×10 | 4×4×4 (jackets, pants) |
  | `1024×1024` (the PBR table's maximum) | 20×20 | 8×8×8 (full-body clothing, humanoid characters) |

  For rigid accessories, 256×256 is the maximum for maps other than albedo. Unless an image occupies a large part of the screen, it usually needs at most 512×512, and most minor images should be smaller than 256×256. *Recommendation:* as a mobile budget, keep hero assets/atlases at 1024, medium props at 512, and small clutter at 256.
- **DO:** Prefer `MaterialVariant` (in `MaterialService`) for repeating architectural surfaces (brick, plaster, planks, concrete): `StudsPerTile` sets the texture's scale for every part that uses it, and larger values make it repeat less often.
- **DO NOT:** Upload redundant solid-white or solid-black `MetalnessMap` / `RoughnessMap` images. Leave the property empty and no map is applied. *Recommendation:* if a uniform surface needs a specific roughness, use a small shared map or a `MaterialVariant`.
- **DO:** Set `Lighting.EnvironmentSpecularScale` above `0`, or metalness has no effect. For the most realistic reflections, set it and `EnvironmentDiffuseScale` to `1`, with `Ambient` and `OutdoorAmbient` at `(0, 0, 0)`.
- **DO:** Tint with `SurfaceAppearance.Color` for cheap variation. It multiplies the `ColorMap`, so near-white grayscale maps tint most strongly, and it does not affect performance.

### Choosing how `AlphaMode.Transparency` blends

| `MeshPart.Transparency` | Result | Use for |
| :--- | :--- | :--- |
| `0` | Opaque pixels render as fully opaque, with proper depth-based occlusion and effects | Hard-edged cutouts: foliage, lace, netting |
| At least `0.02` | Smoother gradients and soft edges, but not all effects are supported and occlusion may be imperfect | Dirty windows, soft-edged feathers |

## Map-by-Map Specification (Blender → Roblox)

| `SurfaceAppearance` Property | Color Space in Blender | Channel / Format Rules |
| :--- | :--- | :--- |
| `ColorMap` | sRGB (*Recommendation*) | Albedo with little to no lighting; no baked directional shadows. Baking critical self-shadowing and ambient occlusion is fine where small details don't cast reliable shadows. Alpha channel used when `AlphaMode` is `Overlay`, `Transparency`, or `TintMask` |
| `NormalMap` | Non-Color | Tangent-space OpenGL (`+X Right, +Y Up, +Z Out`, MikkTSpace) |
| `RoughnessMap` | Non-Color (grayscale) | `0` (black) = mirror smooth, `1` (white) = fully rough matte |
| `MetalnessMap` | Non-Color (grayscale) | `0` (black) = dielectric (wood, stone, cloth), `1` (white) = bare metal |
| `EmissiveMaskContent` | Non-Color (grayscale / red channel) | `0` (black) = non-emissive, `1` (white) = full emission modulated by `EmissiveStrength` and `EmissiveTint`. Marketplace items must keep `EmissiveStrength` between 0 and 40 |

Upload separate texture files as `.png`, `.jpg`, `.tga`, or `.bmp`. For pixel art, set `SurfaceAppearance.ResampleMode` to `Pixelated` and make every map the same size as the color map.

## Core Implementation

```luau
--!strict
-- Runtime helper to create and attach a SurfaceAppearance cleanly on a MeshPart.
-- *Map and *MapContent texture properties require PluginSecurity to assign in live scripts;
-- use AssetService:CreateSurfaceAppearanceAsync (yields) or clone pre-built templates from
-- ReplicatedStorage. AlphaMode, Color, ResampleMode, EmissiveStrength and EmissiveTint are
-- runtime-writable directly.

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

-- "applied":    the new SurfaceAppearance is on the part (second return value).
-- "failed":     creation failed and the part kept its previous look. The only status worth retrying.
-- "superseded": a newer call for the same part started. Do not retry: that call decides the look.
-- "removed":    the part was destroyed during the call. Do not retry.
-- If you wait before a retry, first check that this asset set is still the one you want.
export type ApplyStatus = "applied" | "failed" | "superseded" | "removed"

-- Newest pending request per part. Entries are cleared below; weak keys only cover cancelled threads.
local latestRequest: { [MeshPart]: {} } = setmetatable({}, { __mode = "k" }) :: any

local function applySurfaceAppearanceAsync(
	meshPart: MeshPart,
	assets: PbrAssetSet
): (ApplyStatus, SurfaceAppearance?)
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

	local request = {}
	latestRequest[meshPart] = request
	local removed = false
	local destroying = meshPart.Destroying:Connect(function()
		removed = true
	end)

	local ok, result = pcall(function(): SurfaceAppearance
		return AssetService:CreateSurfaceAppearanceAsync(contentMaps)
	end)
	destroying:Disconnect()
	local created = if ok and typeof(result) == "Instance" and result:IsA("SurfaceAppearance") then result else nil

	-- The call yielded, so check what changed before reporting a failure or touching the part.
	local superseded = latestRequest[meshPart] ~= request
	if not superseded then
		latestRequest[meshPart] = nil
	end
	if superseded or removed then
		if created ~= nil then
			created:Destroy()
		end
		return if removed then "removed" else "superseded", nil
	end
	if created == nil then
		warn(`CreateSurfaceAppearanceAsync failed: {tostring(result)}`)
		return "failed", nil
	end

	for _, child in meshPart:GetChildren() do
		if child:IsA("SurfaceAppearance") then
			child:Destroy()
		end
	end

	created.AlphaMode = assets.alphaMode or Enum.AlphaMode.Overlay
	if assets.emissiveStrength ~= nil then
		created.EmissiveStrength = assets.emissiveStrength
	end
	if assets.emissiveTint ~= nil then
		created.EmissiveTint = assets.emissiveTint
	end
	created.Parent = meshPart
	return "applied", created
end

return {
	applySurfaceAppearanceAsync = applySurfaceAppearanceAsync,
}
```

- If you cancel a pending call, older calls for that part still return `"superseded"`, so call the function again with the look you want.
- Streaming out parents a part to `nil` without destroying it, and client-only changes can be lost. If a `LocalScript` applies the look, apply it again when the part streams back in (see `streaming-enabled-models`).
- *Recommendation:* when many parts share one look, create the `SurfaceAppearance` once and `Clone()` it. Instancing needs identical `SurfaceAppearance`s, and the documentation doesn't say whether separately created ones count as identical.
- **`MaterialVariant` at runtime:** it only works as a descendant of `MaterialService`. Its map properties are `PluginSecurity` even to read, while `StudsPerTile`, `EmissiveStrength`, and `EmissiveTint` are writable. To apply one, set both `BasePart.Material` (its base material) and `BasePart.MaterialVariant` (its name).
- If a mesh has both, the `SurfaceAppearance` maps win, and the `MaterialVariant` still supplies the physical properties.

## Common AI Anti-Patterns

- **Assigning `SurfaceAppearance.ColorMap`, `NormalMap`, `RoughnessMap`, `MetalnessMap`, or `*Content` maps in a live script:** Those map properties are write-protected under **`PluginSecurity`**, even on a newly created `Instance.new("SurfaceAppearance")`, so a `Script` or `LocalScript` cannot assign them. `ColorMapContent`..`EmissiveMaskContent` are readable at runtime; the four older `*Map` properties are not even readable. At runtime:
  - call `AssetService:CreateSurfaceAppearanceAsync` with `Content.fromUri(...)` / `EditableImage`s (including `EmissiveMask`), or clone pre-authored `SurfaceAppearance` templates from `ReplicatedStorage`;
  - animate `Color`, `EmissiveStrength`, or `EmissiveTint` directly (`Security: None`).
- **Expecting to swap maps or replicate `EditableImage`s:** Maps passed to `CreateSurfaceAppearanceAsync` cannot be swapped after creation, and `EditableImage`s don't replicate from server to client (a server-assigned one shows a checkerboard on clients). They also use more memory, so use them only where necessary, such as when the image will be edited.
- **Exporting DirectX normal maps (`Y-`):** Makes embossed grooves look inverted under Roblox directional lighting.
- **Stacking partially transparent surfaces:** Overlapping them forces the engine to render the same pixels several times (overdraw). *Recommendation:* keep solid props on `AlphaMode = Overlay` (default) and use `Transparency` only where the alpha is needed.

## Audit Checklist

- [ ] Normal maps are OpenGL (`Y+`, MikkTSpace), Non-Color baked, and the mesh was exported with tangents.
- [ ] Albedo (`ColorMap`) contains no baked directional lighting; textures are sized to the object (recommended `<= 1024×1024`, platform upload max `4096×4096`).
- [ ] Runtime scripts create/swap PBR materials via `AssetService:CreateSurfaceAppearanceAsync` or cloned templates (never direct `PluginSecurity` map property assignment), and retry only on `"failed"`.
- [ ] Each `MeshPart` has at most 1 PBR material/atlas; repeating architectural surfaces use `MaterialVariant`.
- [ ] `AlphaMode = Transparency` is used only on genuinely alpha-masked/translucent meshes, with `MeshPart.Transparency` at `0` for hard-edged cutouts.

## Sources

- [PBR textures](https://create.roblox.com/docs/art/modeling/surface-appearance), [Texture specifications](https://create.roblox.com/docs/art/modeling/texture-specifications), [Blender and Maya texture settings](https://create.roblox.com/docs/art/modeling/assign-textures), [Onboarding for artists](https://create.roblox.com/docs/onboarding/artists), [Character body specifications](https://create.roblox.com/docs/avatar/character-bodies/specifications)
- [Materials](https://create.roblox.com/docs/parts/materials), [Meshes](https://create.roblox.com/docs/parts/meshes), [Textures and decals](https://create.roblox.com/docs/parts/textures-decals), [Improve performance](https://create.roblox.com/docs/performance-optimization/improve)
- [`SurfaceAppearance`](https://create.roblox.com/docs/reference/engine/classes/SurfaceAppearance), [`AlphaMode`](https://create.roblox.com/docs/reference/engine/enums/AlphaMode), [`MaterialVariant`](https://create.roblox.com/docs/reference/engine/classes/MaterialVariant), [`BasePart.MaterialVariant`](https://create.roblox.com/docs/reference/engine/classes/BasePart#MaterialVariant), [`AssetService:CreateSurfaceAppearanceAsync`](https://create.roblox.com/docs/reference/engine/classes/AssetService#CreateSurfaceAppearanceAsync), [`Content`](https://create.roblox.com/docs/reference/engine/datatypes/Content)
- Blender manual: [Normal Map node](https://docs.blender.org/manual/en/latest/render/shader_nodes/displacement/normal_map.html), [glTF 2.0](https://docs.blender.org/manual/en/latest/addons/scene_gltf2.html)
