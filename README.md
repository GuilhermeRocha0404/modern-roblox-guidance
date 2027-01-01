# Modern Roblox Guidance

Progressive-disclosure technical guidance, zero-dependency CLI retrieval, and a deterministic legacy code scanner for **modern Roblox & Luau game development** — modeled directly on Google's [Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance).

Designed for AI coding agents (**Antigravity**, **Claude Code**, **Codex**, **OpenCode**, **Gemini CLI**) so they stay current with Roblox Engine APIs, `--!strict` Luau, server-authoritative security, modern physics/UI/audio, Rojo + Studio MCP workflows, and Blender-to-Studio 3D pipelines — **without bloating the context window**.

---

## Why This Exists

AI coding agents frequently default to obsolete Roblox patterns from older training data (`wait()`, `BodyVelocity`, `FindPartOnRay`, `Humanoid:LoadAnimation`, `LegacyChatService`, `ProfileService`, `SetAsync` without session locking, `PromptProductPurchaseFinished` for Robux grants, or the archived `Roblox/studio-rust-mcp-server`).

**Modern Roblox Guidance** solves this with:

- **Ultra-light entry point:** `SKILL.md` is ~70 lines. Guides are loaded **on demand** via `search` → `retrieve`.
- **Platform-first, ecosystem-aware:** Core discipline and use-case guides teach native Roblox Engine & Luau APIs; community ecosystem recipes (**Jecs**, **Blink/ByteNet**, **ProfileStore**) live in isolated guides with clear "when to use vs. skip" criteria.
- **3-tier "Roblox Baseline" maturity policy:**
  - `live` — Stable in production; use directly.
  - `beta` — Studio/Client Beta (e.g., upcoming Engine preview features); flagged explicitly with a `live` fallback unless the project overrides policy.
  - `deprecated` — Prohibited in new code. `legacy-scan` catches common cases, not every deprecated API.
- **Deterministic `legacy-scan` with `keepWhen` / `dropWhen`:** Masks Luau comments and string literals lexically before scanning 23 legacy/security rules, returning rubrics that say when to keep or discard each finding. Names inside quotes are matched only where a rule needs them, such as `Instance.new("BodyVelocity")`.
- **Objective external verification:** Each guide's API list, the API references recognized in its text, and the property assignments in its examples are audited against the official `API-Dump.json`, and every modern Luau code block across all 29 guides is compiled with `luau-lsp analyze` (`--!strict` against `globalTypes.d.luau`) and linted with `selene`.

---

## Cross-Harness Installation & Usage

Everything needed to run the skill is **self-contained inside `skills/modern-roblox-guidance/`** (zero npm runtime dependencies, Node.js >= 18).

### Antigravity / Plugin
Copy the plugin bundle (`plugin.json`, `README.md`, `policies/`, `skills/`) into a **real directory** at `~/.gemini/config/plugins/modern-roblox-guidance-plugin/` (note: on Windows, use a real directory copy rather than a directory junction/symlink so Antigravity's plugin loader discovers it), or copy `skills/modern-roblox-guidance/` into `~/.gemini/config/skills/modern-roblox-guidance/`.

### Claude Code / Codex / OpenCode / Gemini CLI / Agent Skills Spec
Install directly from GitHub via Vercel's [Agent Skills](https://github.com/vercel-labs/skills) CLI:
```sh
npx skills add GuilhermeRocha0404/modern-roblox-guidance
```

Or copy/symlink `skills/modern-roblox-guidance/` manually into your harness's skills folder:
- **Claude Code:** `.claude/skills/modern-roblox-guidance/`
- **Codex / Agent Skills:** `.agents/skills/modern-roblox-guidance/`
- **OpenCode:** `.opencode/skills/modern-roblox-guidance/`
- **Gemini CLI:** `.gemini/skills/modern-roblox-guidance/` or `.agents/skills/modern-roblox-guidance/`

Optional global CLI binary (from repo root):
```sh
npm link
modern-roblox-guidance --version
modern-roblox-guidance search "prevent item duping"
```

Or run directly with Node (works identically on Windows PowerShell, macOS, and Linux):
```sh
node skills/modern-roblox-guidance/scripts/cli.mjs search "dash constraint movement"
node skills/modern-roblox-guidance/scripts/cli.mjs retrieve "constraint-movers,physics-animation"
node skills/modern-roblox-guidance/scripts/cli.mjs list --categories
node skills/modern-roblox-guidance/scripts/cli.mjs legacy-scan ./src --json
node skills/modern-roblox-guidance/scripts/cli.mjs legacy-scan ./src --fail-on-findings
```

---

## Guide Catalog (29 Guides · 10 Categories)

| Category | Guides |
| :--- | :--- |
| **`luau`** (3) | `luau` *(discipline)*, `parallel-luau-actors`, `buffers-and-native-codegen` |
| **`engine`** (4) | `engine-core` *(discipline)*, `streaming-enabled-models`, `memory-and-connection-cleanup`, `jecs-ecs-architecture` *(ecosystem)* |
| **`input`** (2) | `input` *(discipline)*, `input-action-system` |
| **`networking`** (3) | `networking-security` *(discipline)*, `server-authority`, `blink-and-bytenet` *(ecosystem)* |
| **`persistence`** (3) | `persistence` *(discipline)*, `profilestore-session-locking` *(ecosystem)*, `marketplace-process-receipt` |
| **`physics`** (5) | `physics-animation` *(discipline)*, `constraint-movers`, `spatial-queries-shapecast`, `pathfinding-navigation`, `character-controller-manager` |
| **`ui`** (2) | `ui` *(discipline)*, `ui-styling-sheets` |
| **`audio`** (2) | `audio` *(discipline)*, `spatial-audio-graph` |
| **`workflow`** (2) | `workflow` *(discipline)*, `rojo-studio-mcp` |
| **`assets-3d`** (3) | `assets-3d` *(discipline)*, `surface-appearance-pbr`, `modular-kits-and-attachments` |

---

## Validation & Quality Gates

```sh
# 1. Run CLI, search relevance, token budget, legacy-scan, and doc drift tests
npm test

# 2. Fetch latest official Roblox API-Dump.json & globalTypes.d.luau into .cache/roblox/
npm run fetch:roblox

# 3. Audit the APIs listed, referenced, and assigned in all 29 guides against official API-Dump.json
npm run validate:apis

# 4. Extract all modern Luau snippets and verify with luau-lsp (--!strict) + selene
npm run validate:luau

# 5. Enforce freshness SLA (60d beta / 180d live) and maturity coherence
npm run validate:freshness

# 6. Report (without failing) official reference pages changed since each guide was verified
npm run validate:drift
```

> Requires [Rokit](https://github.com/rojo-rbx/rokit) (`rokit install`) for local `luau-lsp` and `selene` validation.

## Public API & SemVer Contract (`v1.1.5`)

Following [Semantic Versioning](https://semver.org/), the `1.x` series guarantees backward compatibility for:
- **CLI subcommands & flags:** `search` (`--limit`, `--category`/`-c`), `retrieve` (`--inline`), `list` (`--categories`, `--category`/`-c`), `legacy-scan` (`--json`, `--inline`, `--fail-on-findings`), and `--version` / `-v`.
- **JSON schemas:** `{ id, category, kind, maturity, description }` in `search`/`list`; `{ version, scannedFiles, findingCount, findings }` in `legacy-scan --json`; and the `{ spilledToFile, bytes, ... }` envelope when output exceeds `9.5 KB` without `--inline`.
- **Exit codes:** `0` on success, `1` on invalid usage/unknown guide IDs or when `legacy-scan --fail-on-findings` detects findings.
- **Guide IDs & Canonical Aliases:** All 29 guide IDs remain stable across `1.x` releases (new guides may be added in `1.x` minor releases). When a guide graduates out of beta and its canonical ID is cleaned up in a `MINOR` release (such as `server-authority-beta` → `server-authority` in `v1.1.0`), the legacy ID remains functional as a deprecated alias for **2 `MINOR` releases** (`1.1.x` and `1.2.x`, emitting a `[deprecated]` warning on `stderr` while preserving exit code `0` and clean `stdout`) before scheduled removal in `v1.3.0`.

## Acknowledgments & Disclaimers

- **Independent Community Project:** **Modern Roblox Guidance** is an independent open-source project under the [MIT License](LICENSE). It is **not** affiliated with, sponsored by, or endorsed by **Roblox Corporation** or **Google**.
- **Architectural Inspiration:** Its progressive-disclosure skill architecture was inspired by Google's [Modern Web Guidance](https://github.com/GoogleChrome/modern-web-guidance) (Apache-2.0); all CLI code, legacy scanner rules, and Luau/Roblox guides in this repository were written independently for Roblox.
- **Third-Party Tools & Libraries:** Validation scripts and ecosystem guides reference community projects (such as Jecs, ProfileStore, ByteNetMax, Blink, Rojo, Rokit, Selene, and `luau-lsp`) without bundling or redistributing their source files in this repository.

## Changelog & License

- [CHANGELOG.md](CHANGELOG.md)
- [MIT](LICENSE)
