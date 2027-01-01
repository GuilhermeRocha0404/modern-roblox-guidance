---
name: workflow
description: Set up a modern AI-assisted Roblox development workflow using local .luau files, Git, Rokit, Wally/Pesde, Rojo or Script Sync, luau-lsp, Selene, and StyLua.
category: workflow
kind: discipline
maturity: live
last-verified: 2027-01-01
roblox-apis: []
tags:
  - workflow
  - git
  - rokit
  - wally
  - pesde
  - rojo
  - script-sync
  - selene
  - luau-lsp
  - stylua
  - vibe-coding
---

# Modern Roblox Vibe-Coding & External Workflow

## Baseline & Support

- **Status:** `live`. Roblox's docs call Rojo "the most common tool for syncing files with Studio". They also say that the community tools they cover (Rojo, Rokit, Wally, `selene`, `stylua`, `luau-lsp`) are not maintained by Roblox, can change or stop working at any time, and are not a strict recommendation.
- **Related Guide:** Retrieve `rojo-studio-mcp` for exact `default.project.json` layout and pairing Rojo with Roblox Studio's built-in MCP Server without sync conflicts.

## Choose a Workflow

Roblox's advice is to start with the simplest workflow that meets your needs.

| Workflow | Source of truth | Good fit for |
| :--- | :--- | :--- |
| **Studio-native** (Script Sync) | The place on Roblox; Script Sync copies scripts to files in both directions, so you can track them in Git | Fewer than five creators on a single-place game |
| **Partially managed** (Rojo) | Git for code; the place for models, terrain, and UI | Several programmers, or multi-place games |
| **Fully managed** (Rojo) | Git for everything; CI builds and publishes the places | Teams that need review and history for every instance and asset |

- **Script Sync** is built into Studio; if it is missing, turn it on in **File → Beta Features**. The rest of this guide covers the Rojo workflows.
- *Recommendation:* do not manage the same scripts with Rojo and Script Sync at the same time.
- **File names differ:** `name.client.luau` becomes a `LocalScript` in Rojo (by default), but a `Script` with `Client` `RunContext` in Script Sync, where a `LocalScript` is `name.local.luau`. `name.server.luau` is a `Script` in both, with `Legacy` `RunContext` in Rojo (by default) and `Server` in Script Sync.

## Modern Pattern vs. Legacy

| Layer | Modern Toolchain (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Source of truth for code | Local filesystem `.luau` files tracked in Git, synced via **Rojo** (or Script Sync, see above) | Editing scripts exclusively inside binary `.rbxl` files |
| CLI binary manager | **Rokit** (`rokit.toml`) | **Aftman** (archived, no longer maintained) or global unpinned binaries |
| Package manager | **Wally** (`wally.toml`) or **Pesde** (`pesde.toml`) | Copying library source manually into `ReplicatedStorage` |
| File extensions | `.luau`, `init.luau`, `.server.luau`, `.client.luau` | `.lua` for new files (the tools here still accept it) |
| Static verification | `luau-lsp analyze` (`--!strict`) + `selene` + `stylua` | Relying solely on Studio runtime errors after playtesting |
| Studio AI bridge | **Roblox Studio native built-in MCP Server** | Archived `Roblox/studio-rust-mcp-server` repository |

- **DO:** Keep `.luau` source code in Git and exclude `.rbxl` / `.rbxlx` working files. Store map assets in `.rbxm` files or Roblox packages. *Recommendation:* this keeps pull requests and AI diffs clean and reviewable.
- **DO:** Pin every CLI tool you use (`rojo`, `luau-lsp`, `selene`, `stylua`, `wally`, optional `blink` and `wally-package-types`) inside `rokit.toml` so developers, CI, and AI agents run identical tool versions.
- **Pesde is the exception:** its published docs advise against installing it with Rokit or Aftman. Download the binary from its GitHub Releases and run `pesde self-install`, then set the compatible version range under `[engines]` in `pesde.toml`, such as `pesde = "^0.7.6"`. Check the README of the version you use, because the one on the main branch already accepts toolchain managers.
- **DO:** Structure `src/` cleanly into `src/server/`, `src/client/`, and `src/shared/` matching `ServerScriptService`, `StarterPlayerScripts`, and `ReplicatedStorage`.
- **DO:** Commit `wally.lock`; it gives everyone the exact same version of every package.
- *Recommendation:* run `luau-lsp analyze` and `selene` (commands below) before considering an AI-generated feature complete.
- *Recommendation:* do not commit generated `Packages/`, `ServerPackages/`, `sourcemap.json`, or `globalTypes.d.luau` into Git unless explicitly required for an offline environment. Run `wally install` after each clone and in CI.

## Core Implementation

### Recommended `rokit.toml`

> Run `rokit init` to create the file, then `rokit add <owner/repo>` to pin the latest stable release of a tool (such as optional `blink`). After a clone, `rokit install` installs the pinned versions.

```toml
[tools]
rojo = "rojo-rbx/rojo@7.8.1"
wally = "UpliftGames/wally@0.3.2"
luau-lsp = "JohnnyMorganz/luau-lsp@1.71.0"
selene = "Kampfkarren/selene@0.33.0"
stylua = "JohnnyMorganz/StyLua@2.7.0"
```

### Recommended Repository Layout

```text
my-roblox-game/
├── rokit.toml
├── wally.toml              # or pesde.toml
├── wally.lock              # committed
├── selene.toml             # std = "roblox"
├── stylua.toml
├── default.project.json    # Rojo tree mapping
└── src/
    ├── server/             # -> ServerScriptService.Server
    │   └── init.server.luau
    ├── client/             # -> StarterPlayer.StarterPlayerScripts.Client
    │   └── init.client.luau
    └── shared/             # -> ReplicatedStorage.Shared
        └── Config.luau
```

The `src/` folders and their mapping match what `rojo init` creates. Roblox's own advice for client code is different: one `Script` with `Client` `RunContext` in `ReplicatedStorage`, and `LocalScript`s used sparingly.

### Verification Commands

`luau-lsp analyze` does not download Roblox types. Get the definitions file that the `luau-lsp` project publishes, once per version, and keep it out of Git (*Recommendation*). In Windows PowerShell 5.1, type `curl.exe`, because `curl` is an alias of another command:

```bash
curl -fL -o globalTypes.d.luau https://raw.githubusercontent.com/JohnnyMorganz/luau-lsp/1.71.0/scripts/globalTypes.d.luau
```

```bash
wally install
rojo sourcemap default.project.json --output sourcemap.json
luau-lsp analyze --definitions:@roblox=globalTypes.d.luau --sourcemap=sourcemap.json src
selene src
stylua --check src
```

- Without the sourcemap, `luau-lsp` cannot resolve requires that go through services, such as the `Config` module in `ReplicatedStorage`.
- `selene.toml` needs `std = "roblox"`; without it, `selene` reports Roblox globals as undefined. It generates that library on first use, which needs internet access, also in CI.
- `selene` also exits with an error when there are only warnings, unless you pass `--allow-warnings`.
- Wally's links do not re-export types. *Recommendation:* after each `wally install`, generate the sourcemap and run [`wally-package-types`](https://github.com/JohnnyMorganz/wally-package-types) (add it with `rokit add JohnnyMorganz/wally-package-types`) on each package folder: `wally-package-types --sourcemap sourcemap.json Packages/`.

### Require Aliases

Since an announcement of 2026-12-07, Roblox supports custom `require` aliases in the DataModel. Define them in a `ModuleScript` named `.config`; with Rojo, that is a `.config.luau` file. This one is `src/shared/.config.luau`:

```luau
return {
	luau = {
		aliases = {
			Util = "./Util",
		},
	},
}
```

- Scripts under that folder can then call `require("@Util/Signal")`. Paths are relative to where `.config` lives, and the closest `.config` up the tree wins.
- `.luaurc` is **not** supported inside the DataModel, and Rojo does not sync it. `@self/` and `@game/` work without any configuration.
- Rojo `7.8.1` and `luau-lsp` `1.71.0` handled `.config.luau` when checked; aliases were not run in Roblox Studio for this guide.

## Common AI Anti-Patterns

- **Recommending Aftman for new projects:** It is archived, and its README says it is no longer maintained. **Foreman** is still active and maintained by Roblox, but Rokit's README describes it as angled towards internal uses at Roblox. *Recommendation:* use Rokit for new projects. It also reads existing `aftman.toml` and `foreman.toml` files, and its README claims faster installs and more consistent cross-platform behavior.
- **Creating `.lua` files instead of `.luau`:** `rojo init` and Roblox's docs use `.luau`. `.lua` files still work in Rojo, `luau-lsp`, `selene`, and `stylua`, and Wally still generates `.lua` links, so existing files do not need a migration.
- **Defining aliases in `.luaurc`:** They do not work in Roblox; use `.config` (see above).
- **Hardcoding `require(script.Parent.Parent.Parent...)` fragile relative chains when a `ReplicatedStorage/Shared` / `Packages` path or an alias is cleaner:** Use consistent module roots and `.config` aliases.

## Audit Checklist

- [ ] All first-party scripts live as `.luau` files in Git under `src/server`, `src/client`, `src/shared`.
- [ ] Toolchain versions are pinned in `rokit.toml` (Pesde under `[engines]` in `pesde.toml`).
- [ ] `luau-lsp analyze` (with definitions and sourcemap) and `selene` (with `std = "roblox"`) pass with zero errors on `src/`.
- [ ] `.rbxl` / `.rbxlx` working files, `Packages/`, `ServerPackages/`, `sourcemap.json`, and `globalTypes.d.luau` are ignored in `.gitignore`; `wally.lock` is committed.
- [ ] CI runs `wally install` before the sourcemap and the build.
- [ ] No `.luaurc` aliases in code that runs in Roblox.

## Sources

- Roblox Creator Docs: [Compare file-based workflows](https://create.roblox.com/docs/projects/file-based-workflows), [Third-party tools](https://create.roblox.com/docs/projects/external-tools), [Rojo](https://create.roblox.com/docs/projects/rojo), [Partially managed Rojo](https://create.roblox.com/docs/projects/rojo/partially-managed), [Script Sync](https://create.roblox.com/docs/scripting/sync), [Build with a coding harness](https://create.roblox.com/docs/ai/coding-harness), [Script types and locations](https://create.roblox.com/docs/scripting/locations), [`require`](https://create.roblox.com/docs/reference/engine/globals/LuaGlobals#require).
- Roblox staff announcement: [Require-by-String Aliases Now Available](https://devforum.roblox.com/t/5022154) (2026-12-07).
- Tool managers: [Rokit](https://github.com/rojo-rbx/rokit), [Aftman](https://github.com/LPGhatguy/aftman), [Foreman](https://github.com/Roblox/foreman) (checked 2027-01-01).
- Packages: [Wally](https://github.com/UpliftGames/wally) (`README.md`, `src/installation.rs`), [Pesde installation](https://docs.pesde.dev/installation/) and [manifest](https://docs.pesde.dev/reference/manifest/), [wally-package-types](https://github.com/JohnnyMorganz/wally-package-types).
- Analysis: [luau-lsp](https://github.com/JohnnyMorganz/luau-lsp), [Selene Roblox guide](https://github.com/Kampfkarren/selene/blob/0.33.0/docs/src/roblox.md), [StyLua](https://github.com/JohnnyMorganz/StyLua).
- [Rojo](https://github.com/rojo-rbx/rojo): `src/snapshot_middleware/mod.rs`, `assets/project-templates/place/` (checked at `7.8.1`).
