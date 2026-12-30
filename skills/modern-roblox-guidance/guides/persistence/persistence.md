---
name: persistence
description: Persist player and world data safely with DataStoreService UpdateAsync, MemoryStoreService, schema versioning, BindToClose, and GDPR compliance.
category: persistence
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - DataStoreService
  - DataStoreService.GetDataStore
  - DataStore.UpdateAsync
  - DataStoreSetOptions
  - MemoryStoreService
  - DataModel.BindToClose
  - RunService.IsStudio
tags:
  - datastore
  - memorystore
  - persistence
  - save
  - updateasync
  - setasync
  - bindtoclose
  - gdpr
  - session-locking
---

# Modern Roblox Data Persistence

## Baseline & Support

- **Status:** `live` on Roblox servers (server-only; never accessible from client scripts).
- **Related Guides:** For player profiles with built-in session locking, retrieve `profilestore-session-locking`. For Robux Developer Products, retrieve `marketplace-process-receipt`.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Dangerous (`DO NOT`) |
| :--- | :--- | :--- |
| Saving mutable player/game state | `DataStore:UpdateAsync(key, transformFn)` with atomic read-modify-write | `DataStore:SetAsync(key, data)` (blindly overwrites newer writes from another server!) |
| Cross-server ephemeral state (queues, matchmaking, trade locks) | `MemoryStoreService` (`SortedMap`, `HashMap`, `Queue`) with TTL | Polling `DataStoreService` every few seconds (throttles and corrupts budget) |
| Server shutdown flush | `game:BindToClose(flushAll)` saving active sessions concurrently | Relying only on `PlayerRemoving` (shutdown can terminate before saves finish) |
| GDPR / Right-to-Erasure | Pass `{ player.UserId }` as the 3rd arg to `SetAsync`/`IncrementAsync`, or as the 2nd return value of `UpdateAsync`'s transform callback (`DataStoreSetOptions` is for custom metadata only) | Saving player data without associating `UserId` metadata |
| Schema evolution | Include `schemaVersion: number` and migrate forward inside `UpdateAsync` | Breaking existing player tables when adding new fields |

- **MANDATORY:** Always wrap every `DataStoreService` and `MemoryStoreService` call in `pcall` with bounded exponential backoff retries — network calls fail intermittently in production.
- **MANDATORY:** Never save data if initial load failed (`loadSucceeded == false`); saving default starter data over a failed load permanently wipes a player's progress.
- **DO:** Budget for the experience-level limits, in requests per minute for standard data stores: read `300 + CCU × 40`, write `300 + CCU × 20`, list `300 + CCU × 2`, remove `300 + CCU × 40`. `UpdateAsync` consumes both read and write budgets, and game servers share them with Open Cloud. Latest-version storage is capped at `500 MB + 1 MB × lifetime users` ([limits](https://create.roblox.com/docs/cloud-services/data-stores/error-codes-and-limits)).
- **DO:** Size MemoryStore usage to its game-wide memory quota of `64 KB + 1.2 KB × users`; give entries a TTL so they are evicted.
- **DO:** Use `UpdateAsync` return signature `return newData, userIds, metadata` so Roblox tags every key with the player's `UserId` for GDPR compliance.
- **DO NOT:** Save on every coin pickup or stat tick — batch changes in server memory and save on an interval (e.g., 3–5 minutes), on `PlayerRemoving`, on critical transactions (purchases/trades), and in `BindToClose`.

## Core Implementation

```luau
--!strict
-- Native DataStoreService atomic save using UpdateAsync + retry + GDPR UserIds.

local DataStoreService = game:GetService("DataStoreService")
local RunService = game:GetService("RunService")

export type PlayerRecord = {
	schemaVersion: number,
	coins: number,
	xp: number,
	appliedTransactions: { [string]: boolean },
	transactionOrder: { string },
}

local CURRENT_SCHEMA_VERSION = 1
local MAX_RETRIES = 3
local MAX_STORED_TRANSACTIONS = 100

local playerStore = DataStoreService:GetDataStore("PlayerData_v1")
local inFlightSaves = 0

local function reconcile(raw: any): PlayerRecord
	local base: PlayerRecord = {
		schemaVersion = CURRENT_SCHEMA_VERSION,
		coins = 0,
		xp = 0,
		appliedTransactions = {},
		transactionOrder = {},
	}
	if typeof(raw) == "table" then
		if typeof(raw.coins) == "number" then
			base.coins = raw.coins
		end
		if typeof(raw.xp) == "number" then
			base.xp = raw.xp
		end
		if typeof(raw.appliedTransactions) == "table" then
			base.appliedTransactions = raw.appliedTransactions
		end
		if typeof(raw.transactionOrder) == "table" then
			base.transactionOrder = raw.transactionOrder
		end
	end
	return base
end

local function recordTransactionBounded(record: PlayerRecord, transactionId: string): ()
	record.appliedTransactions[transactionId] = true
	table.insert(record.transactionOrder, transactionId)
	while #record.transactionOrder > MAX_STORED_TRANSACTIONS do
		local oldest = table.remove(record.transactionOrder, 1)
		if oldest ~= nil then
			record.appliedTransactions[oldest] = nil
		end
	end
end

local function savePlayerDelta(
	userId: number,
	transactionId: string,
	coinsDelta: number,
	xpDelta: number
): boolean
	local key = `User_{userId}`
	inFlightSaves += 1
	local succeeded = false

	for attempt = 1, MAX_RETRIES do
		local ok, err = pcall(function()
			playerStore:UpdateAsync(key, function(oldValue: any, keyInfo: DataStoreKeyInfo?): (any, { number }?, { [string]: any }?)
				local record = reconcile(oldValue)
				if record.appliedTransactions[transactionId] == true then
					-- Already committed on a prior attempt whose response timed out; abort safely.
					return nil, nil, nil
				end
				record.coins = math.max(0, record.coins + coinsDelta)
				record.xp = math.max(0, record.xp + xpDelta)
				recordTransactionBounded(record, transactionId)
				local metadata = if keyInfo ~= nil then keyInfo:GetMetadata() else nil
				return record, { userId }, metadata
			end)
		end)
		if ok then
			succeeded = true
			break
		end
		warn(`UpdateAsync attempt {attempt} failed for {key}: {tostring(err)}`)
		if attempt < MAX_RETRIES then
			-- Bounded exponential backoff with jitter.
			task.wait((2 ^ (attempt - 1)) + math.random() * 0.5)
		end
	end

	inFlightSaves -= 1
	return succeeded
end

game:BindToClose(function()
	local maxWaitSeconds = if RunService:IsStudio() then 2 else 25
	local deadline = os.clock() + maxWaitSeconds
	while inFlightSaves > 0 and os.clock() < deadline do
		task.wait(0.1)
	end
end)

return {
	savePlayerDelta = savePlayerDelta,
}
```

## Common AI Anti-Patterns

- **Saving default profile after `GetAsync` fails:** If Roblox DataStores have a brief outage, kicking the player or entering read-only mode prevents wiping years of progress.
- **Calling `SetAsync` inside `PlayerRemoving` without session locking:** When a player server-hops fast, the old server's `SetAsync` can finish *after* the new server loads, causing item duplication (duping) or rollback.
- **Storing `Vector3`, `CFrame`, `Color3`, or `Instance` directly in DataStores:** Stored strings must be valid UTF-8; convert engine datatypes to plain tables first (for example `Vector3` to `{ x, y, z }`).

## Audit Checklist

- [ ] Mutable DataStore writes use `UpdateAsync` (or ProfileStore), never blind `SetAsync`.
- [ ] Failed initial loads NEVER overwrite stored data on disconnect.
- [ ] Every DataStore call is wrapped in `pcall` with bounded retries and associates `{ player.UserId }`.
- [ ] `game:BindToClose` flushes active saves cleanly without blocking Studio unnecessarily.
