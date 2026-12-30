---
name: assets-3d
description: Export 3D assets cleanly from Blender to Roblox Studio using glTF/GLB or FBX with correct scale, axes, triangle budgets, and CollisionFidelity.
category: assets-3d
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - MeshPart
  - MeshPart.CollisionFidelity
  - MeshPart.RenderFidelity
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

- **Status:** `live` via Roblox Studio's 3D Importer (`File` → `Import` / `Home` → `Import`).
- **Related Guides:** Retrieve `surface-appearance-pbr` for metalness-roughness PBR maps and `modular-kits-and-attachments` for snapping, `_Att` naming conventions, and modular environments.

## Modern Pattern vs. Legacy

| Aspect | Modern Standard (`DO`) | Common Mistake (`DO NOT`) |
| :--- | :--- | :--- |
| Primary export format (props, modular kits, rigs & animations) | **glTF Binary (`.glb`)** — Full Release support for static meshes, PBR textures, skinning, rigs, and animations at native metric scale | Exporting unconfigured `.fbx` at 100x scale |
| Alternative rig / animation format | **`.fbx`** when a Blender/DCC rig pipeline requires it, with `Apply Scalings = FBX Unit Scale`, `Forward = -Z / Z Forward` per Studio preview, `Up = Y Up`, and `Ctrl+A → Apply Scale` | Leaving unapplied non-uniform object scales `(2.5, 1, 0.4)` in Blender |
| Mesh geometry budget | Stay strictly under **20,000 triangles** per individual `MeshPart` (<= 4,000 for rigid avatar accessories) | Exporting 80k-tri sculpts — Studio's 3D Importer auto-simplifies over-limit meshes, which degrades silhouette, edge flow, and UVs unless you decimate/split in Blender |
| Collision budgeting | Match `CollisionFidelity` to object role (`Box`, `Hull`, `Default`, `Tunable`, `PreciseConvexDecomposition` only when hollow) | Setting `PreciseConvexDecomposition` on every background rock/tree |

- **MANDATORY:** Before exporting from Blender, run **Object → Apply → All Transforms (or Rotation & Scale)** (`Ctrl+A`), ensure normals face outward (`Shift+N`), remove loose vertices/zero-area faces, and keep meshes watertight (no zero-thickness planes unless `DoubleSided = true` is explicitly required for foliage/cloth).
- **MANDATORY:** Split multi-material Blender objects into separate mesh objects before export — each Roblox `MeshPart` supports **only one** texture set / `SurfaceAppearance`.
- **DO:** Treat **1 Blender meter ≈ 3.57 Roblox studs** (1 stud = 0.28 m) or configure Blender's Scene Unit Scale deliberately (`0.28` meters per unit for 1:1 stud modeling) so character doors, stairs, and props match Roblox avatar proportions.
- **DO:** Use `CollisionFidelity` deliberately:
  - **`Box`:** Small props, clutter, walls/floors approximated by boxes (cheapest physics).
  - **`Hull`:** Convex props (crates, rocks, pillars, furniture) with no walk-inside cavities.
  - **`Default` / `Tunable` (`CollisionPrecision` 0..1):** Mid-complexity walkable assets where balance between accuracy and physics cost matters.
  - **`PreciseConvexDecomposition`:** Strictly reserved for concave walkable interiors, arches, or doorways that cannot be assembled from simpler invisible box colliders.
- **DO:** Disable `CanCollide`, `CanTouch`, and `CanQuery` on purely decorative high-detail `MeshPart`s (foliage, trim, cables) and wrap complex interiors with simple invisible `Part` box colliders when performance is critical.
- **DO:** Account for the import hierarchy: `.fbx` places each `MeshPart` directly under the top-level `Model`, while `.gltf`/`.glb` adds a child `Model` per mesh with one `MeshPart` per primitive ([Importer](https://create.roblox.com/docs/studio/importer)).

## Blender Pre-Export Checklist

1. **Scale & Origin:** `Ctrl+A` → Apply Scale & Rotation; place object origin at a clean snap point (bottom-center for props, corner/grid for modular walls).
2. **Scale Target:** Verify height against a Roblox R15 reference rig.
3. **Topology:** <= 20,000 tris per mesh; outward normals; non-overlapping UVs within `[0, 1]` for PBR baking.
4. **Materials:** Max 1 PBR material per mesh object; use Principled BSDF (Base Color, Metallic, Roughness, Normal).
5. **Export:**
   - **`.glb` (recommended default):** Format `glTF Binary (.glb)`, Include `Selected Objects`, `+Y Up` enabled, Apply Modifiers enabled.
   - **`.fbx` (rigs/animations):** `Apply Scalings = FBX Unit Scale`, `Up = Y Up`, `Add Leaf Bones = OFF`, `Bake Animation` only when exporting animations.

## Common AI Anti-Patterns

- **Recommending `PreciseConvexDecomposition` globally:** Explodes server/client physics memory and broadphase cost. For complex buildings/arches, set visual `MeshPart` to `CanCollide = false` + `CollisionFidelity = Box` and use invisible primitive `Part` colliders.
- **Leaving `CanTouch = true` and `CanQuery = true` on thousands of decorative meshes:** Wastes spatial query and physics overhead on props that never need raycasts or touch events.
- **Ignoring the 20,000-triangle `MeshPart` cap:** Relying on Studio's 3D Importer to auto-decimate over-limit meshes produces messy topology, broken UVs, and shading artifacts — decimate, retopologize, or split into sub-meshes in Blender prior to export.

## Audit Checklist

- [ ] Transforms (`Rotation` & `Scale`) applied in Blender before export; zero negative scales.
- [ ] Every individual mesh is <= 20,000 triangles and uses at most 1 material.
- [ ] Decorative props set `CanCollide = false`, `CanTouch = false`, `CanQuery = false`, `CollisionFidelity = Box`.
- [ ] `RenderFidelity` is set to `Automatic` (or `Performance`) on environment meshes for LOD scaling.
