---
name: profilestore-session-locking
description: Implement dupe-proof, session-locked player persistence using MadStudioRoblox/ProfileStore (StartSessionAsync, EndSession, OnSessionEnd) instead of legacy ProfileService.
category: persistence
kind: ecosystem
maturity: live
last-verified: 2026-12-30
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

- **Status:** `live` community ecosystem module ([`MadStudioRoblox/ProfileStore`](https://github.com/MadStudioRoblox/ProfileStore) by loleris, the successor to `ProfileService`, which is no longer supported). Server only.
- **Install:** `lm-loleris/profilestore` on Wally (`1.0.3`, `server` realm), or the module from the Roblox library linked in the project README.
- **When to Use:** Recommended whenever a game stores player currencies, inventories, trading, or progression where item duplication (duping) or server-hop race conditions would hurt the economy.
- **Migrating from `ProfileService`:** `ProfileStore` loads the same data from the same keys. `ProfileService` may fail to load those profiles again once `MessageAsync` is used, so test with Studio API access before publishing.

## Modern Pattern vs. Legacy (`ProfileStore` vs. `ProfileService`)

| Operation | **ProfileStore** (`DO`) | Legacy `ProfileService` (`DO NOT` in new projects) |
| :--- | :--- | :--- |
| Create store | `ProfileStore.New(storeName, template)` | `ProfileService.GetProfileStore(...)` |
| Start session | `store:StartSessionAsync(key, { Cancel = fn })` | `store:LoadProfileAsync(key)` |
| End session & flush | `profile:EndSession()` | `profile:Release()` |
| Session stolen / ended | `profile.OnSessionEnd:Connect(fn)` | `profile:ListenToRelease(fn)` |
| Auto-save & handoff | 300s default auto-save; `MessagingService` speeds up lock handoff (a conflict with no answer is taken over after about 40s) | 30s default auto-save (higher DataStore pressure) |

- **MANDATORY:** Always pass a `Cancel` callback to `StartSessionAsync` returning `player.Parent ~= Players` so loading aborts cleanly if the player leaves mid-load. Passing `Cancel` **disables** the default 120s session start timeout: your callback decides when to give up. The call can still return `nil` (cancelled, server shutting down, or another request for the same session), so always handle `nil`. *(In the repository source, the Luau type of `StartSessionAsync` lists only `Steal`; `Cancel` is documented and supported.)*
- **MANDATORY:** Immediately after `StartSessionAsync` returns, re-check `player.Parent == Players`. If the player left while yielding, call `profile:EndSession()` immediately. Otherwise the session stays active and auto-saving on this server, and starting the same key again here raises an `already loaded in this session` error.
- **MANDATORY:** Call `profile:AddUserId(player.UserId)` on every loaded session (GDPR compliance).
- **DO:** Call `profile:Reconcile()` when you rely on the template to fill new keys into older profiles (optional in the library).
- **MANDATORY:** `Profile.Data` changes are only guaranteed to save while `profile:IsActive()` is `true`, and that guarantee ends at any yield. Check it again after yielding, before changing data.
- **DO:** Apply last-moment changes in `profile.OnLastSave`, not `OnSessionEnd`. `OnLastSave` does not fire when the session is stolen and may never fire if the server crashes, so nothing critical may depend on it.
- **DO:** Keep `Profile.Data` DataStore-serializable: no `Instance`, `Vector3`, `CFrame` or other userdata, no `NaN`, no cyclic tables, no mixed string and number keys, no gapped number indexes.
- **DO:** Test with `PlayerStore.Mock` in Studio. With Studio API access enabled, the normal store writes to **live keys**.
- **DO NOT:** Pass `Steal = true` to load player data. It bypasses the session lock that prevents duping.
- **DO:** Connect `profile.OnSessionEnd` to clear the server's active profile map and kick the player if they are still in the server (prevents split-brain edits after a session lock moves elsewhere). `ProfileStore` already registers its own `game:BindToClose` handler internally (`IsClosing`).
- **DO:** When combining `ProfileStore` with Developer Product monetization (`marketplace-process-receipt`), keep currency and `ProcessedReceipts` inside `profile.Data` as the single source of truth and return `Processed` only after `profile.OnAfterSave` / `profile.LastSavedData` confirms durability.
- **DO NOT:** Mix legacy `ProfileService` method names (`LoadProfileAsync`, `Release`, `ListenToRelease`) with `ProfileStore`.

## Core Implementation

```luau
--!strict

local Players = game:GetService("Players")
local ServerScriptService = game:GetService("ServerScriptService")

local ProfileStore = require(ServerScriptService.ServerPackages.ProfileStore)

local PROFILE_TEMPLATE = {
	Coins = 100,
	Level = 1,
	Inventory = {} :: { [string]: number },
	ProcessedReceipts = {} :: { [string]: boolean },
}

export type PlayerData = typeof(PROFILE_TEMPLATE)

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
			player:Kick("Your data session ended. Please rejoin.")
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
- **Not calling `profile:EndSession()` when `player.Parent ~= Players` after yield:** Leaves a session active for a player who is gone, with continued DataStore requests.
- **Mutating `profile.Data` after `OnSessionEnd` fires:** Always clear `activeProfiles[player] = nil` inside `OnSessionEnd` so gameplay systems stop mutating released data.

## Audit Checklist

- [ ] Uses `ProfileStore.New`, `StartSessionAsync`, `EndSession`, and `OnSessionEnd` (not legacy `ProfileService` names).
- [ ] `Cancel` option checks `player.Parent ~= Players`, and post-load re-checks `player.Parent == Players`.
- [ ] Calls `profile:AddUserId(player.UserId)`, and `profile:Reconcile()` if the template gains keys.
- [ ] Data changes after a yield re-check `profile:IsActive()`; stored values are DataStore-serializable.
- [ ] Studio testing uses `.Mock` or a separate place, and normal loading never passes `Steal`.
- [ ] Loops over `Players:GetPlayers()` at boot in addition to connecting `Players.PlayerAdded`.

## Sources

- [MadStudioRoblox/ProfileStore](https://github.com/MadStudioRoblox/ProfileStore): `ProfileStore.luau`, `docs/api.md`, `docs/tutorial/`, `docs/troubleshooting/`, `docs/devproducts/` (checked at `1.0.3`).
- [MadStudioRoblox/ProfileService](https://github.com/MadStudioRoblox/ProfileService): legacy names and support notice.
