---
name: profilestore-session-locking
description: Implement session-locked player persistence that prevents item duping, using MadStudioRoblox/ProfileStore (StartSessionAsync, EndSession, OnSessionEnd) instead of legacy ProfileService.
category: persistence
kind: ecosystem
maturity: live
last-verified: 2026-12-31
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
- **Install:** `lm-loleris/profilestore` on Wally (`1.0.3`, `server` realm), or the module from the Roblox library linked in the project README. Wally's link module only does `return require(...)`, so it does not re-export types and `ProfileStore.Profile<T>` is an unknown type to the type checker (the code still runs). *Recommendation:* after each `wally install`, run [`wally-package-types`](https://github.com/JohnnyMorganz/wally-package-types), which adds the exports.
- **When to Use:** *Recommendation:* use it whenever a game stores player currencies, inventories, trading, or progression where item duplication (duping) or server-hop race conditions would hurt the economy. It is not designed for leaderboards or any kind of global state.
- **Migrating from `ProfileService`:** `ProfileStore` loads the same data from the same keys. `ProfileService` may fail to load those profiles again once `MessageAsync` is used, so test with Studio API access before publishing.
- **DO NOT:** Point `ProfileStore.New` at a DataStore whose keys hold data in any other format (such as your own `UpdateAsync` records). Starting a session replaces that data with the template, and the only signs are a warning and the `ProfileStore.OnOverwrite` signal. *Recommendation:* use a new store name and copy the old values in on first load.

## Modern Pattern vs. Legacy (`ProfileStore` vs. `ProfileService`)

| Operation | **ProfileStore** (`DO`) | Legacy `ProfileService` (`DO NOT` in new projects) |
| :--- | :--- | :--- |
| Create store | `ProfileStore.New(storeName, template)` | `ProfileService.GetProfileStore(...)` |
| Start session | `store:StartSessionAsync(key, { Cancel = fn })` | `store:LoadProfileAsync(key)` |
| End session & flush | `profile:EndSession()` | `profile:Release()` |
| Session stolen / ended | `profile.OnSessionEnd:Connect(fn)` | `profile:ListenToRelease(fn)` |
| Auto-save & handoff | 300s default auto-save; `MessagingService` speeds up lock handoff (a conflict with no answer is taken over after about 45s: a first retry at 5s, then 40s more; a lock with no update for over 630s is taken over at once) | 30s default auto-save (higher DataStore pressure) |

- **MANDATORY:** Always pass a `Cancel` callback to `StartSessionAsync` returning `player.Parent ~= Players` so loading aborts cleanly if the player leaves mid-load. Passing `Cancel` **disables** the default 120s session start timeout: your callback decides when to give up. The call can still return `nil` (cancelled, server shutting down, or another request for the same session), so always handle `nil`. *(In the repository source, the Luau type of `StartSessionAsync` lists only `Steal`; `Cancel` is documented and supported.)*
- **MANDATORY:** Immediately after `StartSessionAsync` returns, re-check `player.Parent == Players`. If the player left while yielding, call `profile:EndSession()` immediately. Otherwise the session stays active and auto-saving on this server, and starting the same key again here raises an `already loaded in this session` error.
- **MANDATORY:** Call `profile:AddUserId(player.UserId)` on every loaded session. The library offers it for GDPR compliance, but it does not configure automated deletion: for that, also define a right-to-be-forgotten template that matches your key pattern (`User_{UserId}` in this example; see `persistence`).
- **DO:** Call `profile:Reconcile()` when you rely on the template to fill new keys into older profiles (optional in the library).
- **MANDATORY:** `Profile.Data` changes are only guaranteed to save while `profile:IsActive()` is `true`, and that guarantee ends at any yield. Check it again after yielding, before changing data. For a trade, check both profiles, then change both without yielding in between.
- **DO:** Apply last-moment changes in `profile.OnLastSave`, not `OnSessionEnd`. `OnLastSave` does not fire when the session is stolen and may never fire if the server crashes, so nothing critical may depend on it.
- **DO:** Keep `Profile.Data` DataStore-serializable: no `Instance`, `Vector3`, `CFrame` or other userdata, no `NaN`, no cyclic tables, no mixed string and number keys, no gapped number indexes.
- **DO:** Test with `PlayerStore.Mock` in Studio. With Studio API access enabled, the normal store writes to **live keys**. In `1.0.3`, `.Mock:StartSessionAsync` ignores `Cancel` and `Steal`, so there the re-check after loading is the only guard against a player who left.
- **DO NOT:** Pass `Steal = true` to load player data. It bypasses the session lock that prevents duping.
- **DO:** Connect `profile.OnSessionEnd` to clear the server's active profile map and kick the player if they are still in the server (prevents split-brain edits after a session lock moves elsewhere). `ProfileStore` already registers its own `game:BindToClose` handler internally (`IsClosing`).
- **DO:** When combining `ProfileStore` with Developer Product monetization (`marketplace-process-receipt`), keep currency and the purchase ids (`PurchaseIdCache`) inside `profile.Data` as the single source of truth, and return `Processed` only when the `PurchaseId` is present in `profile.LastSavedData`. `profile.OnAfterSave` only tells you when to check: it also fires after a call that saved nothing because another server owns the session. `recordPurchaseAsync` below does this, and limits the stored ids so the key stays far from the 4 MB limit.
- **DO:** Keep `profile:Save()` for critical moments such as purchases. Each call costs one `UpdateAsync`.
- *Recommendation:* If your saved profiles already have a `ProcessedReceipts` map, copy its ids into `PurchaseIdCache` before handling receipts. The map kept no order, so if it holds more than `MAX_STORED_PURCHASES` ids, the first trim may drop recent ones. Do not insert list items into the map: a table with mixed keys cannot be saved.
- **DO:** Read another player's data with `store:GetAsync(key)`, which starts no session. To deliver something critical to a player who may be offline (such as a paid gift), use `store:MessageAsync(key, message)` and receive it with `profile:MessageHandler(fn)`, calling `processed()` once handled.
- *Recommendation:* Log `ProfileStore.OnError` and tell players about `ProfileStore.OnCriticalToggle`. With `Cancel`, `StartSessionAsync` keeps retrying through an outage for as long as the player stays.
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
	PurchaseIdCache = {} :: { string }, -- Oldest first.
}
local MAX_STORED_PURCHASES = 200 -- Same limit as `marketplace-process-receipt`.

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

-- Grants a Developer Product once. Return `Processed` from the receipt handler only if this is true.
-- `grant` must not yield. If it errors, changes it already made stay, so validate first, change data last.
local function recordPurchaseAsync(
	profile: ProfileStore.Profile<PlayerData>,
	purchaseId: string,
	grant: (data: PlayerData) -> ()
): boolean
	if not profile:IsActive() then
		return false
	end

	if profile.Data.PurchaseIdCache == nil then
		profile.Data.PurchaseIdCache = {} -- Profile saved before this field existed.
	end
	local cache = profile.Data.PurchaseIdCache
	if table.find(cache, purchaseId) == nil then
		local ok, err = pcall(grant, profile.Data)
		if not ok then
			warn(`Purchase {purchaseId} not granted: {err}`)
			return false
		end
		table.insert(cache, purchaseId)
		while #cache > MAX_STORED_PURCHASES do
			table.remove(cache, 1)
		end
	end

	local function isSaved(): boolean
		local saved = profile.LastSavedData.PurchaseIdCache
		return saved ~= nil and table.find(saved, purchaseId) ~= nil
	end
	while not isSaved() do
		if not profile:IsActive() then
			return false -- If the final save worked, the next delivery finds the id and grants nothing.
		end
		profile:Save()
		local deadline = os.clock() + 10
		repeat
			task.wait()
		until isSaved() or not profile:IsActive() or os.clock() > deadline
	end
	return true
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
	recordPurchaseAsync = recordPurchaseAsync,
}
```

## Common AI Anti-Patterns

- **Forgetting the `for _, player in Players:GetPlayers()` loop:** In Studio or slow server startup, players can join before `PlayerAdded` connects; always handle already-present players.
- **Not calling `profile:EndSession()` when `player.Parent ~= Players` after yield:** Leaves a session active for a player who is gone, with continued DataStore requests.
- **Mutating `profile.Data` after `OnSessionEnd` fires:** Always clear `activeProfiles[player] = nil` inside `OnSessionEnd` so gameplay systems stop mutating released data.

## Audit Checklist

- [ ] Uses `ProfileStore.New`, `StartSessionAsync`, `EndSession`, and `OnSessionEnd` (not legacy `ProfileService` names).
- [ ] `Cancel` option checks `player.Parent ~= Players`, and post-load re-checks `player.Parent == Players`.
- [ ] Calls `profile:AddUserId(player.UserId)`, and `profile:Reconcile()` if the template gains keys; a right-to-be-forgotten template matches the key pattern.
- [ ] The store name is not shared with data saved in another format.
- [ ] Receipts return `Processed` only when the `PurchaseId` is in `LastSavedData`, and the stored ids are limited.
- [ ] Data changes after a yield re-check `profile:IsActive()`; stored values are DataStore-serializable.
- [ ] Studio testing uses `.Mock` or a separate place, and normal loading never passes `Steal`.
- [ ] Loops over `Players:GetPlayers()` at boot in addition to connecting `Players.PlayerAdded`.

## Sources

- [MadStudioRoblox/ProfileStore](https://github.com/MadStudioRoblox/ProfileStore): `ProfileStore.luau`, `docs/api.md`, `docs/tutorial/`, `docs/troubleshooting/`, `docs/devproducts/`, `docs/datause/` (checked at `1.0.3`).
- [MadStudioRoblox/ProfileService](https://github.com/MadStudioRoblox/ProfileService): legacy names and support notice.
- [Wally link modules](https://github.com/UpliftGames/wally/blob/main/src/installation.rs) (no type re-exports).
- Roblox Creator Docs: [right to be forgotten](https://create.roblox.com/docs/cloud-services/data-stores/right-to-be-forgotten), [data store limits](https://create.roblox.com/docs/cloud-services/data-stores/error-codes-and-limits), `Players.PlayerAdded`.
