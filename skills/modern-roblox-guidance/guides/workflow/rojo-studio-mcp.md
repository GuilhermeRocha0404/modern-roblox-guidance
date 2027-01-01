---
name: rojo-studio-mcp
description: Configure Rojo (default.project.json) alongside Roblox Studio's native built-in MCP Server without dual-write sync conflicts.
category: workflow
kind: use-case
maturity: live
last-verified: 2027-01-01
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
- **Archived server:** The older GitHub repository `Roblox/studio-rust-mcp-server` is archived and no longer actively developed. Roblox recommends the **built-in MCP Server** instead.
- **Enable the MCP Server:** In Studio, open **Assistant** → **…** → **Manage MCP Servers**, and turn on **Enable Studio as MCP server**. Then connect your client with **Quick connect**, a JSON configuration, or a CLI command; a green indicator confirms the connection.
- **Security:** MCP clients can read and modify content in any place you can open in Studio, not only the open one. Only connect clients you trust.
- **Connect Rojo:** Run `rojo plugin install` once, and again after you change the Rojo version (different versions can break the sync). Then start `rojo serve`, and click **Connect** in the Studio plugin. By default, the plugin shows the differences and asks for confirmation the first time you connect a project in a session. *Recommendation:* check that list for unexpected removals.

## Modern Pattern vs. Legacy

| Responsibility | Source of Truth (`DO`) | Conflict / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| `.luau` scripts & modules | **Local filesystem** edited by AI/IDE, streamed into Studio via `rojo serve` (one-way by default) | Editing Rojo-managed scripts inside Studio via MCP (Rojo overwrites Studio edits!) |
| Playtesting, console logs, scene inspection, 3D hierarchy edits | **Roblox Studio native MCP Server** (`start_stop_play`, `get_console_output`, `inspect_instance` on `Workspace` parts/assets) | Guessing runtime errors without reading Studio console output |
| Map geometry, lighting, imported 3D meshes | **Studio `.rbxl` / `.rbxm` / Packages** (not overwritten by Rojo unless the project file declares them with `$path`, `$properties`, or child nodes) | Mapping a folder with `$path` that also holds Studio-authored assets without `"$ignoreUnknownInstances": true` (Rojo deletes unknown Studio children by default on `$path` nodes!) |

- **DO:** Understand Rojo's `$ignoreUnknownInstances` default: nodes **with `$path`** default to `false` (Rojo deletes any Studio-only child not on disk), whereas structural service nodes **without `$path`** (like `Workspace` below) default to `true`. Set `"$ignoreUnknownInstances": true` on any `$path`-mapped folder that coexists with Studio-created assets. *Recommendation:* keep it explicit on top-level services as a clear safety guard.
- **It protects direct children only.** Each subfolder of a `$path` folder has its own value, which is `false`, so Rojo still deletes Studio assets placed inside it. Add an `init.meta.json` with `{ "ignoreUnknownInstances": true }` to that subfolder, or keep Studio assets in a separate folder without `$path`, such as the `Content` folder in Roblox's partially managed example.
- **It has a cost:** Rojo calls it "a large hammer". If you delete a file while Rojo is not running, its old instance can stay in the place.
- **DO NOT:** Edit a Rojo-managed script in Studio, by hand or through MCP. Rojo replaces the edit when that file next changes on disk or when the plugin reconnects.
- *Recommendation:* keep a strict **single-writer rule**: edit code files on disk (synced by Rojo) and use Studio MCP for **read-only inspection, playtesting, console capture, and Studio-owned 3D/Lighting/Asset tweaks**.
  - **Not for Rojo-managed scripts:** `multi_edit` edits and creates scripts, and `execute_luau` runs any Luau code, so do not change those scripts with either.
  - **For inspection:** `script_read`, `script_grep`, `search_game_tree`, `inspect_instance`, `get_studio_state`, and `screen_capture`.
  - The archived server's `run_code`, `insert_model`, and `get_studio_mode` are not in the built-in server; look at `execute_luau`, `insert_asset`, and `get_studio_state`.
- **Studio to disk:** The plugin's **Two-Way Sync** setting is off by default and marked unstable; *Recommendation:* leave it off. To import Studio content once, use `rojo syncback` (Rojo 7.7+) on a clean branch, because it can delete or rewrite repository files.
- **DO:** Use Rojo's `.luau` naming conventions. An `init.*` file turns its parent folder into the script:
  - `init.server.luau` / `*.server.luau` → `Script`
  - `init.client.luau` / `*.client.luau` → `LocalScript`
  - `init.luau` / `*.luau` → `ModuleScript`
- **`emitLegacyScripts`:** The mapping above is the default (`true`). With `false`, client files become `Script`s with `Client` `RunContext`. Do not keep those in `StarterPlayerScripts`, where both the original and the copy run; map them to `ReplicatedStorage`.
- **Live sync limits:** `rojo serve` cannot set some properties, such as Terrain and CSG data, `MeshPart.MeshId`, and `HttpService.HttpEnabled`. `rojo build` writes the place file directly and does not have the plugin's limits.
- **DO:** Set `servePlaceIds` in the project file so that Rojo only syncs to the places you list. The plugin refuses to connect to any other place, so also list each personal development place.
- **DO:** Run `rojo build --output build.rbxlx` in CI or locally to validate that `default.project.json` builds with zero broken required paths. It does not check `require` calls or missing optional paths.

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
        "$path": { "optional": "Packages" }
      }
    },
    "ServerScriptService": {
      "$className": "ServerScriptService",
      "$ignoreUnknownInstances": true,
      "Server": {
        "$path": "src/server"
      },
      "ServerPackages": {
        "$path": { "optional": "ServerPackages" }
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

- **Why the package paths are optional:** They are not in Git, and `wally install` creates only the folders of the realms you use. With a plain `"$path": "Packages"`, `rojo build` and `rojo sourcemap` fail while the folder is missing.
- **CI must run `wally install` before `rojo build`:** With optional paths, the build also passes without the packages.
- **Restart `rojo serve` if a package folder appears later:** In Rojo `7.8.1`, an optional folder created while the server was running was not picked up until a restart (observed).
- **Server package that uses a shared dependency:** If a server dependency also needs a package that ends up in `Packages`, such as one in your `[dependencies]`, `wally install` fails until `wally.toml` has:

```toml
[place]
shared-packages = "game.ReplicatedStorage.Packages"
```

### AI Agent Loop with Rojo + Studio MCP

1. Edit `.luau` files on disk → `rojo serve` updates Studio automatically while the plugin is connected.
2. Run `luau-lsp analyze` and `selene` locally before touching Studio (*Recommendation*; commands in `workflow`).
3. Trigger playtest via Studio MCP → inspect `get_console_output` for runtime errors. Every tool call takes a `studio_id`; get it from `list_roblox_studios`.
4. Patch `.luau` files on disk (not via MCP script write) → re-verify.

## Common AI Anti-Patterns

- **Recommending `Roblox/studio-rust-mcp-server`:** Archived; direct users to Studio's built-in MCP Server (**Assistant** → **…** → **Manage MCP Servers** → **Enable Studio as MCP server**).
- **Writing scripts via MCP when Rojo owns them:** Creates silent desync where disk and Studio diverge, and Rojo destroys the MCP edit when that file next changes or the plugin reconnects.
- **Mapping a `$path` node over a Studio-populated folder without `"$ignoreUnknownInstances": true`:** Nodes with `$path` default to `$ignoreUnknownInstances: false`, so Rojo deletes any hand-placed Studio assets inside that folder on sync. (Nodes without `$path`, such as an unmapped `Workspace` container, default to `true`.)

## Audit Checklist

- [ ] Any `$path` node coexisting with Studio-authored assets explicitly sets `"$ignoreUnknownInstances": true`, and so does each subfolder that holds them (and `Workspace` is not mapped with `$path` unless intended).
- [ ] Single-writer boundary is respected: disk/Rojo owns `.luau`, Studio MCP owns inspection/playtest/3D scene checks.
- [ ] Studio MCP uses Roblox Studio's built-in server (zero references to archived `studio-rust-mcp-server`).
- [ ] `rojo build` succeeds cleanly, and CI runs `wally install` first.

## Sources

- Roblox Creator Docs: [Studio MCP server](https://create.roblox.com/docs/studio/mcp), [Rojo](https://create.roblox.com/docs/projects/rojo), [Partially managed](https://create.roblox.com/docs/projects/rojo/partially-managed), [Fully managed](https://create.roblox.com/docs/projects/rojo/fully-managed), [Syncback](https://create.roblox.com/docs/projects/rojo/syncback), [Script types and locations](https://create.roblox.com/docs/scripting/locations).
- Rojo docs: [project format](https://rojo.space/docs/v7/project-format/), [sync details](https://rojo.space/docs/v7/sync-details/).
- [rojo-rbx/rojo](https://github.com/rojo-rbx/rojo): `src/project.rs`, `src/snapshot_middleware/`, `plugin/src/Reconciler/diff.lua`, `plugin/src/ServeSession.lua`, `plugin/src/Settings.lua` (checked at `7.8.1`).
- [Roblox/studio-rust-mcp-server](https://github.com/Roblox/studio-rust-mcp-server) (archived).
- [Wally `src/installation.rs`](https://github.com/UpliftGames/wally/blob/main/src/installation.rs) (package folders and `[place]`).
