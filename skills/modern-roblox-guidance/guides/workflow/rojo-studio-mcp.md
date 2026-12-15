---
name: rojo-studio-mcp
description: Configure Rojo (default.project.json) alongside Roblox Studio's native built-in MCP Server without dual-write sync conflicts.
category: workflow
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis: []
tags:
  - rojo
  - mcp
  - studio
  - default.project.json
  - sync
  - playtest
  - console
  - studio-rust-mcp-server
---

# Rojo + Roblox Studio Native MCP Workflow

## Baseline & Support

- **Status:** `live` (`Rojo` 7.x + Roblox Studio's native built-in MCP Server).
- **Deprecation Warning:** The older GitHub repository `Roblox/studio-rust-mcp-server` is **deprecated** — always enable Roblox Studio's **built-in MCP Server** directly inside Studio (`Assistant` → `Manage MCP Servers`).

## Modern Pattern vs. Legacy

| Responsibility | Source of Truth (`DO`) | Conflict / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| `.luau` scripts & modules | **Local filesystem** edited by AI/IDE, streamed one-way into Studio via `rojo serve` | Editing Rojo-managed scripts inside Studio via MCP (Rojo overwrites Studio edits on next sync!) |
| Playtesting, console logs, scene inspection, 3D hierarchy edits | **Roblox Studio native MCP Server** (`start_stop_play`, `get_console_output`, inspecting `Workspace` parts/assets) | Guessing runtime errors without reading Studio console output |
| Map geometry, lighting, imported 3D meshes | **Studio `.rbxl` / `.rbxm` / Packages** (not overwritten by Rojo unless mapped with `$path`) | Mapping a folder with `$path` that also holds Studio-authored assets without `"$ignoreUnknownInstances": true` (Rojo deletes unknown Studio children by default on `$path` nodes!) |

- **MANDATORY:** Understand Rojo's `$ignoreUnknownInstances` default: nodes **with `$path`** default to `false` (Rojo deletes any Studio-only child not on disk), whereas structural service nodes **without `$path`** (like `Workspace` below) default to `true`. Always set `"$ignoreUnknownInstances": true` on any `$path`-mapped folder that coexists with Studio-created assets — and keeping it explicitly on top-level services acts as a clear safety guard.
- **MANDATORY:** Maintain a strict **single-writer rule**: edit code files on disk (synced by Rojo) and use Studio MCP for **read-only inspection, playtesting, console capture, and Studio-owned 3D/Lighting/Asset tweaks**. Never edit a Rojo-synced script through MCP while `rojo serve` is running.
- **DO:** Use Rojo's `.luau` naming conventions:
  - `init.server.luau` / `*.server.luau` → `Script`
  - `init.client.luau` / `*.client.luau` → `LocalScript`
  - `init.luau` / `*.luau` → `ModuleScript`
- **DO:** Run `rojo build --output build.rbxlx` in CI or locally to validate that `default.project.json` builds with zero broken paths.

## Core Implementation

### Safe `default.project.json` (Preserves Studio Maps & 3D Assets)

```json
{
  "name": "my-roblox-game",
  "tree": {
    "$className": "DataModel",
    "ReplicatedStorage": {
      "$className": "ReplicatedStorage",
      "$ignoreUnknownInstances": true,
      "Shared": {
        "$path": "src/shared"
      },
      "Packages": {
        "$path": "Packages"
      }
    },
    "ServerScriptService": {
      "$className": "ServerScriptService",
      "$ignoreUnknownInstances": true,
      "Server": {
        "$path": "src/server"
      },
      "ServerPackages": {
        "$path": "ServerPackages"
      }
    },
    "StarterPlayer": {
      "$className": "StarterPlayer",
      "$ignoreUnknownInstances": true,
      "StarterPlayerScripts": {
        "$className": "StarterPlayerScripts",
        "$ignoreUnknownInstances": true,
        "Client": {
          "$path": "src/client"
        }
      }
    },
    "Workspace": {
      "$className": "Workspace",
      "$ignoreUnknownInstances": true
    }
  }
}
```

### AI Agent Loop with Rojo + Studio MCP

1. Edit `.luau` files on disk → `rojo serve` updates Studio immediately.
2. Run `luau-lsp analyze` and `selene` locally before touching Studio.
3. Trigger playtest via Studio MCP → inspect `get_console_output` for runtime errors.
4. Patch `.luau` files on disk (not via MCP script write) → re-verify.

## Common AI Anti-Patterns

- **Recommending `Roblox/studio-rust-mcp-server`:** Deprecated; direct users to Studio's built-in MCP Server (`Assistant` → `Manage MCP Servers`).
- **Writing scripts via MCP when Rojo owns them:** Creates silent desync where disk and Studio diverge, and the next Rojo sync destroys the MCP edit.
- **Mapping a `$path` node over a Studio-populated folder without `"$ignoreUnknownInstances": true`:** Nodes with `$path` default to `$ignoreUnknownInstances: false`, so Rojo deletes any hand-placed Studio assets inside that folder on sync. (Nodes without `$path`, such as an unmapped `Workspace` container, default to `true`.)

## Audit Checklist

- [ ] Any `$path` node coexisting with Studio-authored assets explicitly sets `"$ignoreUnknownInstances": true` (and `Workspace` is not mapped with `$path` unless intended).
- [ ] Single-writer boundary is respected: disk/Rojo owns `.luau`, Studio MCP owns inspection/playtest/3D scene checks.
- [ ] Studio MCP uses Roblox Studio's built-in server (zero references to deprecated `studio-rust-mcp-server`).
- [ ] `rojo build` succeeds cleanly.
