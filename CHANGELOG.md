# Changelog

All notable changes to **Modern Roblox Guidance** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.5] - 2027-01-01

### Fixed
- **Audio (`audio`, `spatial-audio-graph`):** `SoundService.DefaultListenerLocation` is set in Studio, not from game scripts. The manual 3D listener feeds `SfxBus`, so the Master and SFX volumes also cover 3D sound and there is one `AudioDeviceOutput`. `startCameraListener` can be called again with another target, and `playSpatialOneShot` takes a `maxDuration` and always cleans up.
- **PBR (`surface-appearance-pbr`):** A slow, older request can no longer replace a newer look; the helper returns `"applied"`, `"failed"`, `"superseded"`, or `"removed"`. Marked `AlphaMode.Opaque` as beta and corrected texture sizes, which now follow the object's size in studs.
- **3D assets (`assets-3d`, `modular-kits-and-attachments`):** Corrected the scale workflow (1 Blender unit = 1 stud) and how multi-material glTF files are split. `_Att` conversion must be checked in the Importer, because some specifications limit it to meshes with caging data. Repeating `weldModelToPrimary` no longer duplicates welds when the `PrimaryPart` changes.
- **UI (`ui`):** Legacy chat is described as deprecated, with Roblox's dates. Corrected what each `ScreenInsets` value avoids and when `ResetOnSpawn = false` works. The slider keeps its value on resize, rejects invalid numbers, and has an `onCommitted` callback.
- **UI styling (`ui-styling-sheets`):** A property modified on the instance beats every rule. `attachStyleToGui` validates before changing anything and refuses to replace another linked sheet.
- **Workflow (`workflow`, `rojo-studio-mcp`):** The example Rojo project builds without the package folders, through optional paths. Require aliases use `.config` instead of `.luaurc`, which Roblox does not support. Corrected the status of Aftman and Foreman, the Pesde installation, and the verification commands.
- **`legacy-scan` and README:** Legacy chat is described as deprecated, not removed, and the old Studio MCP server as archived.
- **`legacy-scan` messages:** `PromptProductPurchaseFinished` is no longer called deprecated, `Stepped` maps only to `PreSimulation`, and the `tick()`, `pairs()`/`ipairs()`, collision group, and `InvokeClient` texts now match the guides.
- **`legacy-scan` detection:** Finds `BindAction` and `Chat:Chat()` called through `GetService` or another variable name, `LoadAnimation` on other `Humanoid` variables and on `AnimationController`, and code inside interpolated strings. Movers mentioned in a trailing comment are no longer reported, and copies of the project in `.claude/worktrees` are skipped.
- **`legacy-missing-strict`:** Also reports `--!nocheck` and `--!nonstrict`, skips `.config.luau`, and reads every comment before the first line of code instead of only three lines.
- **`search`:** Generic words such as "player" no longer bring unrelated guides, and "gamepass" finds the purchase guide.
- **`SKILL.md` description:** Shortened to fit the 1024-character limit of the Agent Skills specification.
- **`SKILL.md` and README:** Defined `keepWhen` and `dropWhen`, explained beta features inside `live` guides, stated that `--!strict` is this skill's default and not a Roblox requirement, corrected what `legacy-scan` and `validate:apis` cover, and added the Gemini CLI skill folders.

### Added
- Accessibility preferences, platform-integrated chat (required for all games starting in May 2027), style precedence, theme sheets, and built-in style queries.
- Script Sync and a comparison of the three file-based workflows, `servePlaceIds`, `rojo syncback`, and Wally shared dependencies.
- `legacy-scan` rules for `Model:SetPrimaryPartCFrame`, `MakeJoints`, and `BasePart.Velocity` / `RotVelocity`, for a total of 23.
- Audio interaction groups, distance attenuation, default voice, and asset permissions.
- Instancing conditions, packages, runtime mesh creation, and tangent export.
- `validate:apis` rejects example code that assigns properties limited to plugins and Open Cloud (`PluginOrOpenCloud`).
- Tests for `validate:drift`, and a monthly CI report of official reference pages that changed since each guide was verified.

### Changed
- `validate:drift` sends its requests in parallel, lists only guides with changes, and no longer reports APIs that a guide cites only as sources or as old code.
- Statements without an official source in these nine guides were removed or marked as *Recommendation*.
- The freshness test no longer depends on how old the guides are.
- **Audit status:** The nine 3D asset, audio, UI, and workflow guides completed the full source audit with an independent review, so all 29 guides are now audited. Examples are not tested in Roblox Studio.

## [1.1.4] - 2026-12-31

### Fixed
- **ProfileStore purchases (`profilestore-session-locking`, `marketplace-process-receipt`):** A purchase is confirmed only when its `PurchaseId` is in `profile.LastSavedData`; `OnAfterSave` also fires when another server took the session and nothing was saved. The guide now includes `recordPurchaseAsync` with a bounded, ordered `PurchaseIdCache`, which replaces the unbounded `ProcessedReceipts` map.
- **Jecs (`jecs-ecs-architecture`):** `spawnProjectile` rejects a deleted owner, which could silently attach the projectile to itself or to another entity. Corrected which changes are safe inside a query loop, and the per-frame query is now cached.
- **Parallel Luau (`parallel-luau-actors`):** Replaced the 4–8 `Actor` limit, which contradicted the docs, with the official guidance. Corrected thread safety rules, `ModuleScript` use, and which messages are copied.
- **Buffers and native code (`buffers-and-native-codegen`):** The codec rejects non-buffer payloads and invalid entity ids instead of throwing or clamping. Corrected `--!native` platforms and slowdown causes.
- **ByteNet and Blink (`blink-and-bytenet`):** Corrected the ByteNet `0.4.6` namespace shape and where `MAX_BUFFER_SIZE` must be set with Wally. The guide now asks for Blink `0.18.9` or newer, because older versions let `NaN` bypass declared ranges.
- **Networking (`networking-security`, `server-authority`):** Use `math.isfinite`, corrected `UnreliableRemoteEvent` delivery rules, and documented `RunService.Rollback` as the exception to storing simulation state in attributes.
- **Pathfinding (`pathfinding-navigation`):** The follower allows one run per `Humanoid`, can be cancelled while the path is computed, reports `"reached"`, `"failed"`, or `"cancelled"`, stops the NPC when a run fails, and handles `CreatePath` errors and single-waypoint paths.
- **Spatial queries (`spatial-queries-shapecast`):** `Ray` is no longer called deprecated. The melee sweep dropped `RespectCanCollide`, which skipped arms and legs, and `MaxParts = 64`, which could drop targets. Filters now use `ExcludeInstances` and `IncludeInstances`.
- **Input (`input-action-system`, `input`):** Corrected where `InputContext`s live with and without Server Authority, and what `Sink` blocks; the example menu now really suspends gameplay input. `MouseDelta` and `TouchDelta` are velocities in pixels per second. The `ProximityPrompt` example rejects `NaN` positions and disabled prompts.
- **Physics and animation (`physics-animation`):** Corrected which side can call `ApplyImpulse`, limited `AnimationTrack` caching to the traditional model, and the collision group example now assigns its groups.
- **Constraint movers (`constraint-movers`):** Documented that `AngularVelocity.MaxTorque` defaults to `0`, other defaults, and when force limits apply. The dash rejects invalid directions and anchored parts.
- **Character controllers (`character-controller-manager`):** Set the initial `FacingDirection` and added a jump that is not cancelled by the ground sensor.
- **`legacy-scan`:** Detects `FindPartsInRegion3WithWhiteList`, which a wrong letter case let through, and no longer calls `FindPathAsync` deprecated; the docs call it superseded.
- **Luau (`luau`):** `pruneExpired` clears the current entry directly, as the guide allows.

### Added
- Warning that `ProfileStore` replaces data saved in another format, plus offline messages, trades, and outage signals.
- Native codegen limits, `SharedTable` atomic updates, an `Actor` coordinator example, and the new type solver status.
- Validation of `Instance`, `CFrame`, `ProximityPrompt`, `ClickDetector`, and `DragDetector` input; ByteNet per-frame unreliable batching.
- Jecs query reuse rules (an uncached query object can be looped over only once) and a note that Wally links do not re-export the `ProfileStore` and Jecs types.
- Agent parameter defaults, pathfinding failure cases, spatial query thread safety and size limits, touch bindings, `InputBinding:Fire`, and the status of the Character Controller Library.
- Official sources listed in the seven movement, spatial, and input guides.
- `roblox-math.yml`, so Selene accepts `math.isfinite`, and missing Jecs and ProfileStore members in the snippet validator stubs.

### Changed
- Statements without an official source were removed or marked as *Recommendation*, including `--!strict`, avoiding `InvokeClient`, and `SetNetworkOwner(nil)` for NPCs, which now carries the official caveats.
- **Audit status:** The eight Luau, networking, ProfileStore, and Jecs guides and the seven movement, spatial, and input guides completed the full source audit with an independent review, for a total of 20. The other 9 guides are still pending it. Examples are not tested in Roblox Studio.

## [1.1.3] - 2026-12-30

### Fixed
- **Persistence (`persistence`):** The save example no longer lets a purchase succeed without enough coins, keeps fields it does not know, and refuses malformed or newer-schema records. Saves are ordered per key. Corrected `IncrementAsync` options, serialization failures, and versioning rules.
- **Purchases (`marketplace-process-receipt`):** Receipts and currency now live in the player's own data key, transient save failures are retried, and the balance is refreshed when a successful write loses its response. Pass ownership is no longer cached, and permanent pass rewards require `GetPassOwnershipAsync`.
- **Engine (`engine-core`, `memory-and-connection-cleanup`, `streaming-enabled-models`):** Corrected `RunService` phases, Deferred signal behavior, departed-player cleanup, and streaming guarantees; the cleanup `Scope` is now error-safe.
- **ProfileStore (`profilestore-session-locking`):** Corrected session start (`Cancel` disables the start timeout) and cleanup when `EndSession` is missed.
- **Networking (`blink-and-bytenet`, `server-authority`):** Repaired the Blink and ByteNet examples, limited the byte budget to ByteNetMax, pinned the authors' Wally packages, and corrected `Tool` support and `GetCameraState` scope.
- **Luau (`luau`, `parallel-luau-actors`):** Corrected iteration, clock, protected call, and `SharedTable` guidance.
- **Other guides:** Corrected audio and PBR claims, and moved collision groups to `WorldRoot`.

### Added
- Pass free trials, receipt delivery rules, right-to-be-forgotten, data store limits, and Jecs `DontFragment` and wildcard limits.
- `validate:drift` reports cited APIs that creator-docs marks as deprecated.
- `AGENTS.md` with the guide audit workflow.

### Changed
- Statements without an official source were removed or marked as *Recommendation*.
- **Audit status:** `engine-core`, `memory-and-connection-cleanup`, `streaming-enabled-models`, `persistence`, and `marketplace-process-receipt` completed the full source audit with an independent review. The other 24 guides are still pending it. Examples are not tested in Roblox Studio.

## [1.1.2] - 2026-12-29

### Fixed
- **`InputContext.Sink` semantics (`input-action-system`):** Corrected the `MANDATORY` rule to match the official `InputContext.Sink` reference: `Sink = true` only stops processing in contexts of **lower** `Priority`; contexts with the **same** `Priority` still receive the input.

### Added
- **`MouseDelta` / `TouchDelta` bindings (`input-action-system`):** Documented that both `Enum.KeyCode` values report pixels, so `InputBinding.Scale` (official tutorial uses `0.01`) is needed for camera/look controls.

### Changed
- `input-action-system` `last-verified` bumped to `2026-12-29`; the freshness test's pinned reference clock moved to `2026-12-29` (synthetic boundary cases keep `2026-12-15`).
## [1.1.1] - 2026-12-15

### Fixed
- **Freshness & Coherence Guardrails (`check-freshness.mjs`, `cli.test.mjs`):** Updated `COHERENCE_BETA_PROSE_RE` to detect bold Markdown `**Status:** \`beta\``, enforced `VALID_MATURITIES`, pinned `npm test`'s synthetic clock so PR CI stays time-invariant past 180 days (while `npm run validate:freshness` continues enforcing wall-clock SLAs on monthly CI), and expanded boundary/negative freshness tests.
- **`ByteNetMax` Default `MAX_BUFFER_SIZE` (`blink-and-bytenet`):** Corrected back to **`8192` bytes/s** (configurable via attribute) matching upstream `Elitriare/ByteNet-Max` (`src/process/server.luau`).
- **CLI Contract & Parsing (`cli.mjs`):** Enforced exit code `1` whenever any requested `retrieve` ID is missing, validated `--limit`, `--category`, and unknown flags across `search`/`retrieve`/`list`/`legacy-scan`, supported inline YAML `[a, b]` arrays in `parseFrontmatter()`, and excluded lifecycle stop tokens (`beta`/`preview`/`experimental`) from alias tokenization in `search`.
- **Documentation Alignment (`README.md`, `server-authority.md`):** Replaced the stale *Server Authority* `beta` example in `README.md` with generic preview phrasing and prioritized `PreRender` (`RenderStepped`) wording in `server-authority.md`.

## [1.1.0] - 2026-12-15

### Added
- **Canonical Alias Resolution (`cli.mjs`):** Guides can declare `aliases` in frontmatter so renamed IDs resolve seamlessly in `search` and `retrieve` without duplicating catalog entries (`29` guides total). Using a deprecated alias emits a `[deprecated]` warning to `stderr` while keeping `stdout` clean and exit code `0`.
- **Freshness SLA & Coherence Guardrails (`validate:freshness`):** Added `last-verified: YYYY-MM-DD` across all 29 guides plus `scripts/validate/check-freshness.mjs` (enforcing `<= 60` days for `beta` and `<= 180` days for `live` in monthly CI, plus metadata/prose coherence checks).

### Changed
- **Opaque Canonical ID for Server Authority:** Renamed `server-authority-beta` → `server-authority` (`aliases: ["server-authority-beta"]`), retaining `server-authority-beta` for 2 `MINOR` releases (`1.1.x` and `1.2.x`) before scheduled removal in `v1.3.0`. Updated `networking-security`, `README.md`, and `tests/cli.test.mjs`.
- **Primary-Source 2026 Content Audit across all 29 guides:**
  - `input-action-system`: updated baseline note to reflect June 2026 Full Release (GA) and October 2026 Input Action Manager release.
  - `blink-and-bytenet`: edited ByteNetMax default `MAX_BUFFER_SIZE` note (subsequently restored to upstream `8192` bytes/s in `v1.1.1`).
  - `spatial-audio-graph`: corrected `AudioEmitter` default roll-off to inverse-square and documented `Enum.DistanceAttenuationMode` + `DistanceAttenuationBounds`.
  - `ui-styling-sheets`: added May 2026 Full Release features (`StyleRule:SetPropertyTransition`, `StyleQuery` / `@ViewportDisplaySizeSmall`, `@PreferredInputGamepad`).
  - `assets-3d`: updated 3D Importer menu path (`File` / `Home -> Import`), Full Release glTF/GLB rigged/animation support, and clarifying auto-decimation vs. manual Blender triangle budgets.
  - `surface-appearance-pbr`: documented live 2026 Emissive PBR maps (`EmissiveMaskContent`, `EmissiveStrength`, `EmissiveTint`, and `EmissiveMask` in `CreateSurfaceAppearanceAsync`) alongside runtime writeability distinctions.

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
