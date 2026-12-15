---
name: workflow
description: Set up a modern AI-assisted Roblox development workflow using local .luau files, Git, Rokit, Wally/Pesde, Rojo, luau-lsp, and Selene.
category: workflow
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis: []
tags:
  - workflow
  - git
  - rokit
  - wally
  - pesde
  - rojo
  - selene
  - luau-lsp
  - stylua
  - vibe-coding
---

# Modern Roblox Vibe-Coding & External Workflow

## Baseline & Support

- **Status:** `live` industry-standard Roblox external toolchain.
- **Related Guide:** Retrieve `rojo-studio-mcp` for exact `default.project.json` layout and pairing Rojo with Roblox Studio's built-in MCP Server without sync conflicts.

## Modern Pattern vs. Legacy

| Layer | Modern Toolchain (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Source of truth for code | Local filesystem `.luau` files tracked in Git, synced via **Rojo** | Editing scripts exclusively inside binary `.rbxl` files |
| CLI binary manager | **Rokit** (`rokit.toml`) | **Aftman** or **Foreman** (superseded) or global unpinned binaries |
| Package manager | **Wally** (`wally.toml`) or **Pesde** (`pesde.toml`) | Copying minified library source manually into `ReplicatedStorage` |
| File extensions | `.luau`, `init.luau`, `.server.luau`, `.client.luau` | `.lua` (legacy extension, misses Luau tooling defaults) |
| Static verification | `luau-lsp analyze` (`--!strict`) + `selene` + `stylua` | Relying solely on Studio runtime errors after playtesting |
| Studio AI bridge | **Roblox Studio native built-in MCP Server** | Deprecated `Roblox/studio-rust-mcp-server` repository |

- **MANDATORY:** Keep `.luau` source code in Git and exclude binary `.rbxl` / `.rbxlx` working files (or store map assets separately in `.rbxm` / cloud packages) so pull requests and AI diffs stay clean and reviewable.
- **MANDATORY:** Pin every CLI tool (`rojo`, `luau-lsp`, `selene`, `stylua`, `wally` / `pesde`, optional `blink`) inside `rokit.toml` so developers, CI, and AI agents run identical tool versions.
- **DO:** Structure `src/` cleanly into `src/server/`, `src/client/`, and `src/shared/` matching `ServerScriptService`, `StarterPlayerScripts`, and `ReplicatedStorage`.
- **DO:** Run `luau-lsp analyze` (with official `globalTypes.d.luau`) and `selene` before considering an AI-generated feature complete.
- **DO NOT:** Commit generated `Packages/`, `ServerPackages/`, or `.cache/` directories into Git unless explicitly required for an offline environment.

## Core Implementation

### Recommended `rokit.toml`

> Run `rokit add <owner/repo>` to pin the latest releases (and add optional tools like `pesde` or `blink` if your project uses them).

```toml
[tools]
rojo = "rojo-rbx/rojo@7.7.1"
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
├── selene.toml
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

## Common AI Anti-Patterns

- **Recommending Aftman or Foreman for new projects:** Rokit is the active successor with faster installs and better cross-platform support.
- **Creating `.lua` files instead of `.luau`:** Many modern Luau linters, LSP rules, and editor configs expect `.luau`.
- **Hardcoding `require(script.Parent.Parent.Parent...)` fragile relative chains when a `ReplicatedStorage/Shared` / `Packages` path or Luau `.luaurc` alias is cleaner:** Use consistent module roots and `.luaurc` aliases.

## Audit Checklist

- [ ] All first-party scripts live as `.luau` files in Git under `src/server`, `src/client`, `src/shared`.
- [ ] Toolchain versions are pinned in `rokit.toml`.
- [ ] `luau-lsp analyze` and `selene` pass with zero errors on `src/`.
- [ ] `.rbxl` working files and `Packages/` are ignored in `.gitignore`.
