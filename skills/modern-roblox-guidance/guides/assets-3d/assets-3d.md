---
name: assets-3d
description: Export 3D assets cleanly from Blender to Roblox Studio using glTF/GLB or FBX with correct scale, axes, triangle budgets, and CollisionFidelity.
category: assets-3d
kind: discipline
maturity: live
last-verified: 2027-01-01
roblox-apis:
  - AssetService.CreateMeshPartAsync
  - MeshPart
  - MeshPart.ApplyMesh
  - MeshPart.CollisionFidelity
  - MeshPart.DoubleSided
  - MeshPart.RenderFidelity
  - Model.LevelOfDetail
  - SurfaceAppearance
tags:
  - blender
  - gltf
  - glb
  - fbx
  - import
  - 3d
  - mesh
  - meshpart
  - collisionfidelity
  - triangles
---

# Blender → Roblox Studio 3D Asset Pipeline

## Baseline & Support

- **Status:** `live` via Roblox Studio's Importer, also called the 3D Importer (`File` → `Import` / `Home` → `Import`).
- **Related Guides:** Retrieve `surface-appearance-pbr` for metalness-roughness PBR maps and `modular-kits-and-attachments` for snapping, `_Att` naming conventions, and modular environments.

## Modern Pattern vs. Legacy

| Aspect | Modern Standard (`DO`) | Common Mistake (`DO NOT`) |
| :--- | :--- | :--- |
| Scale | Model with **1 Blender unit = 1 stud** and import with `Scale Unit = Stud` (see [Scale](#scale)) | Modeling in meters and importing with the default `Stud` unit: 2 meters become 2 studs |
| Primary export format (props, modular kits, rigs & animations) | *Recommendation:* **glTF Binary (`.glb`)**. Static meshes, PBR textures, skinning, rigs, and animations are fully released, and it needs none of the FBX scaling settings | Exporting `.fbx` with Blender's default settings, which often imports at an unexpectedly large scale |
| Alternative format | **`.fbx`** when a Blender/DCC rig or animation pipeline requires it, with `Apply Scalings = FBX Unit Scale`, `Forward = Z Forward`, `Up = Y Up`. Roblox's general export settings page recommends `.fbx` to use all of Studio's 3D import features, including rig and influence data | *Recommendation:* don't leave unapplied non-uniform object scales such as `(2.5, 1, 0.4)` in Blender |
| Mesh geometry budget | At most **20,000 triangles** per individual mesh (4,000 for rigid avatar accessories) and 2,048 studs per dimension | Exporting 80k-tri sculpts: Studio automatically decimates over-limit meshes to fit, so reduce or split them yourself to control the result |
| Collision budgeting | Match `CollisionFidelity` to object role (`Box`, `Hull`, `Default`, `Tunable`; `PreciseConvexDecomposition` only when hollow) | Setting `PreciseConvexDecomposition` on every background rock/tree |

- **MANDATORY:** Keep geometry watertight, without exposed holes or backfaces, and give it volume: meshes can't have 0 thickness. Roblox also documents planar "card" meshes for foliage, hair, and cloth: use `MeshPart.DoubleSided = true` only for those, since the engine renders their polygons twice.
- **MANDATORY:** One material per mesh, so each `MeshPart` uses **only one** texture set / `SurfaceAppearance`. Split a multi-material object by material.
  - In glTF, each primitive imports as its own `MeshPart`, and Blender treats each material slot as the equivalent of one primitive, so a multi-material `.glb` object arrives as several `MeshPart`s.
  - *Recommendation:* still split it in Blender when you need to control each piece's name and pivot.
- ***Recommendation:*** Before exporting, run **Object → Apply → Rotation & Scale** (`Ctrl+A`), make normals face outward (`Shift+N` in Edit Mode), and remove loose vertices and zero-area faces (**Mesh → Clean Up**). Roblox requires frozen transforms for bones, and avatar bodies also need translation frozen and pivots at `(0, 0, 0)`.
- **DO NOT:** Use **Apply → All Transforms** on a piece whose origin you placed on purpose. Applying location moves the origin to the world origin. It is safe only when the piece's intended pivot already sits at `(0, 0, 0)`.
- **DO:** Check both pivots on import. By default, `Use Imported Pivot` keeps each child object's own pivot, while `Set Pivot to Scene Origin` puts the whole `Model`'s pivot at the file's scene origin. *Recommendation:* export each modular piece with its snap point at `(0, 0, 0)`, so both pivots match and `Model:PivotTo` uses the point you chose.
- **DO:** Use `CollisionFidelity` deliberately (from cheapest to most expensive: `Box`, `Hull`, `Default`, `PreciseConvexDecomposition`). The object examples are *Recommendations*:
  - **`Box`:** Small or non-interactive objects, such as clutter and walls/floors approximated by boxes (lowest memory overhead).
  - **`Hull`:** Convex props without deep cavities (crates, rocks, pillars, furniture).
  - **`Default`:** Approximate shape that supports concavity, for complex objects with semi-detailed interaction. It may be inaccurate around holes and doorways.
  - **`Tunable`:** Set `CollisionPrecision` from `0` (cheapest) to `1` (most precise). The engine picks the default from the mesh's size.
  - **`PreciseConvexDecomposition`:** Reserve it for concave walkable interiors, arches, or doorways that cannot be assembled from simpler invisible box colliders. Even this option is not a 1:1 match of the visual mesh.
- **DO:** Set `CollisionFidelity`, `CollisionPrecision`, and `RenderFidelity` in Studio or from a plugin; live scripts can't change them on an existing `MeshPart`. At runtime, `AssetService:CreateMeshPartAsync(content, options)` (yields, throws on failure) creates a part with the chosen fidelities, and `MeshPart:ApplyMesh` copies the mesh, its fidelities, and its texture (`TextureContent`) from another `MeshPart`.
- **DO:** Disable `CanCollide`, `CanTouch`, and `CanQuery` on purely decorative `MeshPart`s (foliage, trim, cables). For large, very complex objects, build custom collisions from simple invisible `Part` boxes.
- **DO:** Account for the import hierarchy: `.fbx` places each `MeshPart` directly under the top-level `Model`, while `.gltf`/`.glb` adds a child `Model` per mesh with one `MeshPart` per primitive. `Import Only As Model` (on by default) imports everything as a single asset; `Merge Meshes` (off by default) produces one `MeshPart` instead of a `Model`.

## Scale

1. In Blender, set **Scene → Units → Unit System** to `None` and treat one unit as one stud.
2. In the Importer, keep **File Geometry → Scale Unit** at `Stud` (the default), which applies no conversion.
3. If a file was authored in real units, choose the matching `Scale Unit` (`Meter`, `CM`, `MM`, `Foot`, `Inch`) so the Importer converts it to studs.

- For proportions, 1 stud equals 28 cm in Roblox's physical units (1 m ≈ 3.57 studs). Use this to size doors, stairs, and props against the avatar; the Importer does not apply it while `Scale Unit` is `Stud`.
- **DO NOT:** Rely on Blender's `Unit Scale` as a stud conversion. Blender documents it as affecting only the values shown in its interface. Roblox does list a `Unit Scale` of `.01` as an alternative workaround for FBX size, but warns that it can cause other Blender issues.

## Blender Pre-Export Checklist

1. **Scale & Origin (*Recommendation*):** `Ctrl+A` → Rotation & Scale; place the object origin at a clean snap point (bottom-center for props, corner/grid for modular walls).
2. **Scale Target (*Recommendation*):** Verify height against a Roblox R15 reference rig.
3. **Topology:** <= 20,000 tris per mesh; outward normals; a single UV set inside the `[0, 1]` space. Overlapping UVs are allowed. *Recommendation:* overlap them to reuse texture space, and avoid overlaps only in the layout you bake to.
4. **Materials:** Max 1 PBR material per mesh; use Principled BSDF (Base Color, Metallic, Roughness, Normal).
5. **Tangents:** If the mesh uses a normal map, export tangent data (`Tangents` in glTF, `Tangent Space` in FBX). Roblox expects imported meshes to include it.
6. **Rigs:** At most 4 bones per vertex, no influences on the root bone, and a single animation track per file.
7. **Export:**
   - **`.glb`:** Format `glTF Binary (.glb)`, Include `Selected Objects`, `+Y Up` enabled. *Recommendation:* enable Apply Modifiers.
   - **`.fbx`:** `Selected Objects`, `Apply Scalings = FBX Unit Scale`, `Forward = Z Forward`, `Up = Y Up`, `Path Mode = Copy` with `Embed Textures` on, `Add Leaf Bones = OFF`, `Bake Animation` only when exporting animations.

To update an asset you already imported, use **Reimport** instead of importing again. It matches meshes by path and name, so keep names stable, and it preserves `CollisionFidelity` and `RenderFidelity`.

## Common AI Anti-Patterns

- **Recommending `PreciseConvexDecomposition` globally:** It has the most expensive performance cost, and `Default` and precise modes use significantly more memory than `Box` and `Hull`. For complex buildings/arches, set the visual `MeshPart` to `CanCollide = false` + `CollisionFidelity = Box` and use invisible primitive `Part` colliders. The collision geometry stays in memory even with collisions off, which is why the fidelity still matters.
- **Leaving `CanTouch = true` and `CanQuery = true` on thousands of decorative meshes:** Wastes spatial query and physics overhead on props that never need raycasts or touch events.
- **Ignoring the 20,000-triangle cap:** Studio decimates the mesh without your control. *Recommendation:* expect changes to silhouette, UVs, and shading, and decimate, retopologize, or split into sub-meshes in Blender before exporting.
- **Assigning `meshPart.CollisionFidelity` in a live script:** Not available at runtime; see `CreateMeshPartAsync` above.

## Audit Checklist

- [ ] One Blender unit equals one stud, and `Scale Unit` matches how the file was authored.
- [ ] `Rotation` & `Scale` applied in Blender before export without moving the intended origin; zero negative scales (*Recommendation*; negative scale can invert shading).
- [ ] Every individual mesh is watertight, <= 20,000 triangles, <= 2,048 studs per dimension, and uses at most 1 material.
- [ ] Decorative props set `CanCollide = false`, `CanTouch = false`, `CanQuery = false`, `CollisionFidelity = Box`.
- [ ] `RenderFidelity` is set to `Automatic` (or `Performance`) on environment meshes for LOD scaling. With instance streaming, consider `Model.LevelOfDetail = SLIM` for distant models.

## Sources

- [Importer](https://create.roblox.com/docs/studio/importer), [Reimport](https://create.roblox.com/docs/art/modeling/reimport), [`MeshScaleUnit`](https://create.roblox.com/docs/reference/engine/enums/MeshScaleUnit), [glTF full release announcement](https://devforum.roblox.com/t/3d-importer-gltf-file-support-full-release/2584034)
- [General specifications](https://create.roblox.com/docs/art/modeling/specifications), [Export settings](https://create.roblox.com/docs/art/modeling/export-requirements), [Blender](https://create.roblox.com/docs/art/blender), [Blender and Maya texture settings](https://create.roblox.com/docs/art/modeling/assign-textures), [Texture specifications](https://create.roblox.com/docs/art/modeling/texture-specifications)
- [Onboarding for artists](https://create.roblox.com/docs/onboarding/artists), [Roblox units](https://create.roblox.com/docs/physics/units), [Building architecture](https://create.roblox.com/docs/resources/beyond-the-dark/building-architecture), [Rigid accessory specifications](https://create.roblox.com/docs/avatar/rigid-accessories/specifications), [Character body specifications](https://create.roblox.com/docs/avatar/character-bodies/specifications)
- [Meshes](https://create.roblox.com/docs/parts/meshes), [Collisions](https://create.roblox.com/docs/workspace/collisions), [Assemble an asset library](https://create.roblox.com/docs/tutorials/curriculums/environmental-art/assemble-an-asset-library), [Improve performance](https://create.roblox.com/docs/performance-optimization/improve)
- [`MeshPart`](https://create.roblox.com/docs/reference/engine/classes/MeshPart), [`TriangleMeshPart`](https://create.roblox.com/docs/reference/engine/classes/TriangleMeshPart), [`SurfaceAppearance`](https://create.roblox.com/docs/reference/engine/classes/SurfaceAppearance), [`AssetService:CreateMeshPartAsync`](https://create.roblox.com/docs/reference/engine/classes/AssetService#CreateMeshPartAsync)
- Blender manual: [Apply](https://docs.blender.org/manual/en/latest/scene_layout/object/editing/apply.html), [Scene units](https://docs.blender.org/manual/en/latest/scene_layout/scene/properties.html), [Normals](https://docs.blender.org/manual/en/latest/modeling/meshes/editing/mesh/normals.html), [Clean Up](https://docs.blender.org/manual/en/latest/modeling/meshes/editing/mesh/cleanup.html), [glTF 2.0](https://docs.blender.org/manual/en/latest/addons/scene_gltf2.html), [FBX](https://docs.blender.org/manual/en/latest/files/import_export/fbx_legacy.html)
