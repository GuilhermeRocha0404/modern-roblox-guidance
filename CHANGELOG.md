# Changelog

All notable changes to **Modern Roblox Guidance** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2026-12-15

### Changed
- Updated `server-authority-beta` from Client Beta to Full Release (`maturity: live`, July 2026 GA), documenting `Player:GetCameraState()`, Attribute-backed rollback state, `RunService:SetPredictionMode()`, `RunService:GetPredictionStatus()`, and `Workspace.AuthorityMode` / `BasePart:SetNetworkOwner()` behavior while preserving the `server-authority-beta` guide ID for `1.x` SemVer compatibility.
- Updated `networking-security`, `SKILL.md`, and `README.md` to reflect Server Authority's `live` status.

## [1.0.1] - 2026-12-15

### Changed
- Rewrote instructional phrasing in `skills/modern-roblox-guidance/SKILL.md` for clean-room originality (preserving all triggers, CLI commands, and 9.5 KB spill behavior).
- Added explicit **Acknowledgments & Disclaimers** (non-affiliation with Roblox Corporation or Google) to `README.md`.

## [1.0.0] - 2026-12-15

### Added
- **29 progressive-disclosure guides across 10 categories** (`luau`, `engine`, `input`, `networking`, `persistence`, `physics`, `ui`, `audio`, `workflow`, `assets-3d`) with `live` / `beta` / `deprecated` Roblox Baseline metadata.
- **Zero-dependency Node.js CLI** (`skills/modern-roblox-guidance/scripts/cli.mjs`) with `search`, `retrieve`, `list`, `legacy-scan`, `--version` / `-v`, and `legacy-scan --fail-on-findings` for CI enforcement.
- **Deterministic `legacy-scan` engine** with lexical Luau comment/string masking, 20 legacy/security rules, and `keepWhen` / `dropWhen` false-positive rubrics.
- **Automated validation & CI pipeline** (`validate.yml`):
  - `npm test` covering CLI, search relevance, token budget, and `legacy-scan` fixtures.
  - `npm run validate:apis` auditing frontmatter, prose, and code assignments against official `API-Dump.json` and `globalTypes.d.luau`.
  - `npm run validate:luau` compiling all 26 modern Luau guide snippets with `luau-lsp analyze` (`--!strict`) and `selene`.
  - Monthly scheduled & manual `npm run validate:upstream` checking snippets against live `jecs.luau`, `ProfileStore.luau`, and `ByteNet-Max/src/types.luau`, plus `lychee` link-rot checks.
