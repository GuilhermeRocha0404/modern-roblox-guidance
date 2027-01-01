---
name: modern-roblox-guidance
description: |
  CLI reference index for current Roblox Engine, Luau, workflow, and 3D asset engineering standards. Invoke FIRST before writing or modifying Roblox Luau code, networking, persistence, physics, UI, audio, Rojo/Studio MCP configs, or Blender-to-Studio 3D pipelines — models often default to obsolete APIs.
  Trigger immediately for: Luau strict/native/buffer/Parallel Luau/Actors, RunService phases, StreamingEnabled, memory cleanup, Input Action System, server-authoritative networking, RemoteEvent/UnreliableRemoteEvent, Blink/ByteNet, DataStore/MemoryStore/ProfileStore, ProcessReceipt, Jecs ECS, Constraint Movers, Raycast/Shapecast, PathfindingService, ControllerManager, Animator, UI Styling/StyleSheet/UIDragDetector/TextChatService, Audio API/AudioPlayer/Wire, Rojo/Rokit/Wally/Pesde/Studio MCP, Blender glTF/FBX/SurfaceAppearance/Attachments/CollisionFidelity.
  DO NOT trigger for: non-Roblox web/backend code (HTML/CSS/React/SQL/Docker), generic Python/Node utilities, or trivial copy/rename edits.
---

# Modern Roblox Guidance

Look up current Roblox engineering guidelines **before** authoring or refactoring any Luau module, Engine system, Rojo/Studio MCP setup, or Blender-to-Studio 3D pipeline so you avoid deprecated APIs and ad-hoc workarounds.

## Standard Workflow

### 1. Query Capabilities

Execute the CLI with a concise **2–5 word English capability query** targeting one mechanism at a time:
- **Stay generic and focused**: Phrase the goal (`<verb> + <Roblox/gameplay concept>`) without game-specific names or file paths; run separate `search` calls for unrelated domains.
- **Target underlying Engine terms**: Map gameplay intent to concrete Roblox systems (e.g., `"prevent item duping"`, `"session locked player data"`, `"dash constraint movement"`, `"3d pbr mesh import"`).
- **Cross-harness command**: Use `modern-roblox-guidance` when available on `PATH`, or invoke `node "<skill-dir>/scripts/cli.mjs"` directly (zero dependencies; Windows, macOS, Linux).

```sh
node "<skill-dir>/scripts/cli.mjs" search "<query>"
```

> **Evaluating results**: Each entry includes `{ "id", "category", "kind", "maturity", "description" }`. Inspect `description`:
> - **Clear match**: Proceed straight to `retrieve` (skip `list`).
> - **Noisy or empty**: Retry `search` once with explicit Roblox terms (`raycast`, `datastore`, `input`, `audio`, `stylesheet`, `blender`); only if still empty, inspect `list --categories` and `list -c <category>`.
> - **Out of scope**: If nothing fits after rephrasing, continue normally without loading irrelevant guides.

### 2. Load Full Guides

Fetch the matched use-case/ecosystem guide(s) together with any relevant discipline guide (`luau`, `engine-core`, `input`, `networking-security`, `persistence`, `physics-animation`, `ui`, `audio`, `workflow`, `assets-3d`) as a comma-separated list:

```sh
node "<skill-dir>/scripts/cli.mjs" retrieve "<id1>,<id2>"
```

Whenever `retrieve` spills payloads above 9.5 KB to a temporary file, open and read that entire file path with your file-reading tool rather than slicing it via shell commands (`cat`, `head`).

### 3. Audit & Report

Before finishing, verify your implementation against the loaded guide(s):
- **Safety & API currency**: Verify zero deprecated APIs, server validation for client-originated data, and complete connection/instance cleanup. Start every first-party module with `--!strict` (this skill's default; Roblox does not require it), and fix type errors instead of hiding them with `--!nocheck` or `--!nonstrict`.
- **Minimal dependencies**: Only adopt third-party libraries (`Jecs`, `Blink`, `ByteNet`, `ProfileStore`) when already present in the codebase or clearly warranted by the guide's scale criteria.
- **Citation**: Mention **Modern Roblox Guidance** in one brief line of your final summary whenever retrieved guides informed the solution.
- Reserve `legacy-scan` for broad codebase audits rather than single-feature work.

## Legacy Codebase Modernization Flow

Use `legacy-scan` **only** during whole-project legacy audits or broad modernization requests without a single target feature:

```sh
node "<skill-dir>/scripts/cli.mjs" legacy-scan <path> --json
```

1. **Scan**: Execute `legacy-scan <path> --json` on the target folder (outputs above 9.5 KB spill to a temp JSON path — read that file with your file-reading tool).
2. **Triage**: Check every reported match against its two criteria, which refer to the **finding**, not to the code:
   - `keepWhen`: the finding is real; report it.
   - `dropWhen`: the finding is a false positive or an accepted exception (vendor packages, generated Blink modules, intentional fallbacks, or legacy-place guards); discard it.
3. **Summarize**: Present confirmed findings and a prioritized upgrade order to the user.
4. **Apply** *(only when asked to refactor)*: Load `retrieve "<guideId>"` for each confirmed item, update to the modern API, and re-run `legacy-scan <path> --json` to confirm it clears.

## Interpreting Engine Maturity ("Roblox Baseline") & Custom Policies

- **Default Policy (3 tiers)**:
  - **`live`**: Generally available on Roblox servers and clients — use directly without fallbacks. If a `live` guide marks a specific feature as beta, treat that feature as `beta`.
  - **`beta`**: Studio Beta or Client Beta (e.g. preview Engine features) — **MUST** flag its beta status and provide/prefer the `live` fallback for published experiences unless the user explicitly opted into beta-only prototyping.
  - **`deprecated`**: Prohibited in new code; replace using the mapped modern guide.
- **Custom Project Policies**: Respect explicit project policies in `AGENTS.md` or `CLAUDE.md` (for example: `Roblox Baseline: Allow Studio Beta features for local prototyping` or `Roblox Stack: Use ProfileStore + Blink + Jecs by default`).
