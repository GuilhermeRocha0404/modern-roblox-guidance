---
name: profilestore-session-locking
description: Implement dupe-proof, session-locked player persistence using MadStudioRoblox/ProfileStore (StartSessionAsync, EndSession, OnSessionEnd) instead of legacy ProfileService.
category: persistence
kind: ecosystem
maturity: live
roblox-apis:
  - Players
  - Players.PlayerAdded
  - Players.PlayerRemoving
tags:
  - profilestore
  - profileservice
  - session-locking
  - duping
  - persistence
  - datastore
  - player-data
---

# ProfileStore Session-Locked Persistence (Ecosystem Recipe)

## Baseline & Support

- **Status:** `live` community ecosystem module (`MadStudioRoblox/ProfileStore` by loleris — direct modern successor to `ProfileService`).
- **When to Use:** Recommended whenever a game stores player currencies, inventories, trading, or progression where item duplication (duping) or server-hop race conditions would hurt the economy.

## Modern Pattern vs. Legacy (`ProfileStore` vs. `ProfileService`)

| Operation | **ProfileStore** (`DO`) | Legacy `ProfileService` (`DO NOT` in new projects) |
| :--- | :--- | :--- |
| Create store | `ProfileStore.New(storeName, template)` | `ProfileService.GetProfileStore(...)` |
| Start session | `store:StartSessionAsync(key, { Cancel = fn })` | `store:LoadProfileAsync(key)` |
| End session & flush | `profile:EndSession()` | `profile:Release()` |
| Session stolen / ended | `profile.OnSessionEnd:Connect(fn)` | `profile:ListenToRelease(fn)` |
| Auto-save & handoff | 300s default auto-save + instant `MessagingService` lock handoff | 30s polling loops (higher DataStore pressure) |

- **MANDATORY:** Always pass a `Cancel` callback to `StartSessionAsync` returning `player.Parent ~= Players` so loading aborts cleanly if the player leaves mid-load. *(Note: `StartSessionAsync` can also return `nil` on server shutdown or after `START_SESSION_TIMEOUT` of 120s — always handle `nil` cleanly. In some `ProfileStore.luau` releases, the module's inline parameter type omits `Cancel` from the annotation even though it is supported at runtime; type-check against your pinned version.)*
- **MANDATORY:** Immediately after `StartSessionAsync` returns, re-check `player.Parent == Players`. If the player left while yielding, call `profile:EndSession()` immediately — otherwise the session lock stays orphaned!
- **MANDATORY:** Call `profile:AddUserId(player.UserId)` (GDPR compliance) and `profile:Reconcile()` (fills new template keys into older profiles) on every loaded session.
- **DO:** Connect `profile.OnSessionEnd` to clear the server's active profile map and kick the player if they are still in the server (prevents split-brain edits after a session lock moves elsewhere). `ProfileStore` already registers its own `game:BindToClose` handler internally (`IsClosing`).
- **DO:** When combining `ProfileStore` with Developer Product monetization (`marketplace-process-receipt`), keep currency and `ProcessedReceipts` inside `profile.Data` as the single source of truth and return `Processed` only after `profile.OnAfterSave` / `profile.LastSavedData` confirms durability.
- **DO NOT:** Mix legacy `ProfileService` method names (`LoadProfileAsync`, `Release`, `ListenToRelease`) with `ProfileStore`.

## Core Implementation

```luau
--!strict

local Players = game:GetService("Players")
local ServerScriptService = game:GetService("ServerScriptService")

local ProfileStore = require(ServerScriptService.ServerPackages.ProfileStore)

export type PlayerData = {
	Coins: number,
	Level: number,
	Inventory: { [string]: number },
	ProcessedReceipts: { [string]: boolean },
}

local PROFILE_TEMPLATE: PlayerData = {
	Coins = 100,
	Level = 1,
	Inventory = {},
	ProcessedReceipts = {},
}

local PlayerStore = ProfileStore.New("PlayerStore_v1", PROFILE_TEMPLATE)
local activeProfiles: { [Player]: ProfileStore.Profile<PlayerData> } = {}

local function onPlayerAdded(player: Player): ()
	local profile = PlayerStore:StartSessionAsync(`User_{player.UserId}`, {
		Cancel = function(): boolean
			return player.Parent ~= Players
		end,
	})

	if profile == nil then
		player:Kick("Unable to load your save data. Please rejoin.")
		return
	end

	profile:AddUserId(player.UserId)
	profile:Reconcile()

	profile.OnSessionEnd:Connect(function()
		activeProfiles[player] = nil
		if player.Parent == Players then
			player:Kick("Your data session ended because it was loaded on another server.")
		end
	end)

	if player.Parent == Players then
		activeProfiles[player] = profile
	else
		-- Player left while StartSessionAsync was yielding.
		profile:EndSession()
	end
end

local function onPlayerRemoving(player: Player): ()
	local profile = activeProfiles[player]
	if profile ~= nil then
		profile:EndSession()
	end
end

for _, player in Players:GetPlayers() do
	task.spawn(onPlayerAdded, player)
end

Players.PlayerAdded:Connect(onPlayerAdded)
Players.PlayerRemoving:Connect(onPlayerRemoving)

return {
	getProfile = function(player: Player): ProfileStore.Profile<PlayerData>?
		return activeProfiles[player]
	end,
}
```

## Common AI Anti-Patterns

- **Forgetting the `for _, player in Players:GetPlayers()` loop:** In Studio or slow server startup, players can join before `PlayerAdded` connects; always handle already-present players.
- **Not calling `profile:EndSession()` when `player.Parent ~= Players` after yield:** Leaves the player's session locked until timeout.
- **Mutating `profile.Data` after `OnSessionEnd` fires:** Always clear `activeProfiles[player] = nil` inside `OnSessionEnd` so gameplay systems stop mutating released data.

## Audit Checklist

- [ ] Uses `ProfileStore.New`, `StartSessionAsync`, `EndSession`, and `OnSessionEnd` (not legacy `ProfileService` names).
- [ ] `Cancel` option checks `player.Parent ~= Players`, and post-load re-checks `player.Parent == Players`.
- [ ] Calls both `profile:AddUserId(player.UserId)` and `profile:Reconcile()`.
- [ ] Loops over `Players:GetPlayers()` at boot in addition to connecting `Players.PlayerAdded`.
