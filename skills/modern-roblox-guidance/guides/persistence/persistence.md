---
name: persistence
description: Persist player and world data safely with DataStoreService UpdateAsync, MemoryStoreService, schema versioning, BindToClose, and GDPR compliance.
category: persistence
kind: discipline
maturity: live
last-verified: 2026-12-30
roblox-apis:
  - DataStoreService
  - DataStoreService.GetDataStore
  - DataStore.UpdateAsync
  - DataStoreSetOptions
  - DataStoreIncrementOptions
  - DataStoreGetOptions
  - DataStoreService.GetRequestBudgetForRequestType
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
| Cross-server ephemeral state (queues, matchmaking, auctions) | `MemoryStoreService` (`SortedMap`, `HashMap`, `Queue`) with TTL | Polling `DataStoreService` every few seconds (uses up the request budget and gets throttled) |
| Server shutdown flush | `game:BindToClose` starting every pending save concurrently and waiting for them | Relying only on `PlayerRemoving` (shutdown can terminate before saves finish) |
| GDPR / Right-to-Erasure | Key names containing the user ID (e.g. `User_{UserId}`) + automated RTBF deletion templates; also associate `{ player.UserId }` with each write | Keys that no template or deletion workflow can match to a user |
| Schema evolution | Include `schemaVersion: number` and migrate forward inside `UpdateAsync` | Breaking existing player tables when adding new fields |

- **MANDATORY:** Always wrap every `DataStoreService` and `MemoryStoreService` call in `pcall`, and retry transient failures with bounded exponential backoff and random jitter — network calls fail intermittently in production. Do not retry invalid requests (for example error `102 KeyNameLimit` or `105 ValueTooLarge`); they fail again.
- **MANDATORY:** Never save data if initial load failed (`loadSucceeded == false`); saving default starter data over a failed load wipes a player's progress. Let the player play with default data marked as unsaveable, tell them clearly, and block purchases, which cannot be saved.
- **DO:** Budget for the experience-level limits, in requests per minute for standard data stores: read `300 + CCU × 40`, write `300 + CCU × 20`, list `300 + CCU × 2`, remove `300 + CCU × 40`. `UpdateAsync` consumes both read and write budgets, and game servers share them with Open Cloud. Latest-version storage is capped at `500 MB + 1 MB × lifetime users` ([limits](https://create.roblox.com/docs/cloud-services/data-stores/error-codes-and-limits)).
- **DO:** Budget per server too. The defaults are `60 + players × 40` requests per minute for standard reads and for writes; read what is left with `GetRequestBudgetForRequestType`. Throttled requests wait in queues of 30 requests each (get, set, ordered get, ordered set); when a queue is full, requests fail.
- **DO:** Keep each value to at most 4,194,304 characters once serialized (measure with `HttpService:JSONEncode`), and data store names, keys and scopes at 50 characters or fewer. Per-key throughput is limited to 4 MB written and 25 MB read per minute.
- **DO:** Size MemoryStore usage to its game-wide memory quota of `64 KB + 1.2 KB × users`. Entries expire within 45 days at most: set the shortest expiration that works and delete entries you are done with, because writes that need more memory fail once the quota is full. Requests are limited to `1000 + 120 × concurrent users` request units per minute.
- **MANDATORY:** Pass user IDs and metadata on **every** write (`return newData, userIds, metadata` in `UpdateAsync`; in `SetAsync` and `IncrementAsync`, user IDs are the 3rd argument and custom metadata goes in the 4th: a `DataStoreSetOptions` for `SetAsync`, a `DataStoreIncrementOptions` for `IncrementAsync`). Omitting them loses the existing values.
- **DO:** Set up [right-to-be-forgotten](https://create.roblox.com/docs/cloud-services/data-stores/right-to-be-forgotten) templates in the Data Stores Manager. The `{UserId}` token is case-sensitive. If your key schema cannot be matched by them, use the right-to-erasure webhook with your own deletion workflow.
- **DO NOT:** Save on every coin pickup or stat tick — batch changes in server memory and save on an interval (Roblox's player data sample uses 180 seconds), on `PlayerRemoving`, on critical transactions (purchases/trades), and in `BindToClose`. Start each player's save loop after a random delay so servers do not all write at once.
- **MANDATORY:** Retry writes **in order per key**, or an older retry can overwrite newer data. A failed call can have an unknown outcome: the backend may have completed the write.
- **DO:** Keep the `UpdateAsync` callback free of yields (no `task.wait` or web calls).
- **DO:** Remember that `GetAsync` returns a value cached on the server for 4 seconds; pass a `DataStoreGetOptions` with `UseCache = false` to verify a write.
- **DO:** Test in a separate published copy of the game. With Studio API access enabled, Studio reads and writes the **same data stores** as live servers. MemoryStore data is isolated between Studio and production.
- **DO:** Take a data store snapshot (Open Cloud, once a day) before publishing a change to your save format. Only the first write to a key in each UTC hour creates a new version; later writes in that hour permanently overwrite the previous data. Versions expire 30 days after a new write overwrites them.

## Core Implementation

```luau
--!strict
-- Native DataStoreService atomic save using UpdateAsync + retry + GDPR UserIds.
-- Unknown fields are preserved, because every write replaces the whole value.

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

-- First-in, first-out queue per key, so a retrying save is never overtaken by a newer one.
local lastTicket: { [string]: number } = {}
local nowServing: { [string]: number } = {}

local function waitForTurn(key: string): number
	local ticket = lastTicket[key] or 0
	lastTicket[key] = ticket + 1
	while (nowServing[key] or 0) ~= ticket do
		task.wait()
	end
	return ticket
end

local function finishTurn(key: string, ticket: number): ()
	if lastTicket[key] == ticket + 1 then
		lastTicket[key] = nil
		nowServing[key] = nil
	else
		nowServing[key] = ticket + 1
	end
end

-- Returns nil if the stored value must not be overwritten: malformed, or written by a newer schema.
local function migrate(raw: any): PlayerRecord?
	local record: any = if raw == nil then {} else raw
	if typeof(record) ~= "table" then
		return nil
	end
	local version = if record.schemaVersion == nil then 1 else record.schemaVersion
	if typeof(version) ~= "number" or version > CURRENT_SCHEMA_VERSION then
		return nil
	end
	-- When the schema changes, upgrade one version at a time here (if version < 2 then ...).
	record.schemaVersion = CURRENT_SCHEMA_VERSION
	local defaults: { [string]: any } = { coins = 0, xp = 0, appliedTransactions = {}, transactionOrder = {} }
	for field, default in defaults do
		if record[field] == nil then
			record[field] = default
		elseif typeof(record[field]) ~= typeof(default) then
			return nil
		end
	end
	return record
end

local function recordTransactionBounded(record: PlayerRecord, transactionId: string): ()
	record.appliedTransactions[transactionId] = true
	table.insert(record.transactionOrder, transactionId)
	while #record.transactionOrder > MAX_STORED_TRANSACTIONS do
		record.appliedTransactions[table.remove(record.transactionOrder, 1) :: string] = nil
	end
end

-- Grant items only when this returns true. On "DataStoreError" the write may still have gone
-- through, so call again with the same transactionId.
local function savePlayerDelta(userId: number, transactionId: string, coinsDelta: number, xpDelta: number): (boolean, string?)
	local key = `User_{userId}`
	inFlightSaves += 1
	local succeeded = false
	local rejection: string? = nil
	local ticket = waitForTurn(key)

	for attempt = 1, MAX_RETRIES do
		local ok, err = pcall(function()
			playerStore:UpdateAsync(key, function(oldValue: any, keyInfo: DataStoreKeyInfo?): (any, { number }?, { [string]: any }?)
				rejection = nil -- The callback can run more than once.
				local record = migrate(oldValue)
				if record == nil then
					rejection = "UnsafeToOverwrite"
					return nil, nil, nil
				end
				if record.appliedTransactions[transactionId] == true then
					-- Already committed on a prior attempt whose response timed out; abort safely.
					return nil, nil, nil
				end
				if record.coins + coinsDelta < 0 then
					rejection = "InsufficientCoins"
					return nil, nil, nil
				end
				record.coins += coinsDelta
				record.xp = math.max(0, record.xp + xpDelta)
				recordTransactionBounded(record, transactionId)
				local metadata = if keyInfo ~= nil then keyInfo:GetMetadata() else nil
				return record, { userId }, metadata
			end)
		end)
		if ok then
			succeeded = rejection == nil
			break
		end
		warn(`UpdateAsync attempt {attempt} failed for {key}: {tostring(err)}`)
		if attempt < MAX_RETRIES then
			-- Bounded exponential backoff with jitter. Simplified: invalid requests are retried too.
			task.wait((2 ^ (attempt - 1)) + math.random() * 0.5)
		end
	end

	finishTurn(key, ticket)
	inFlightSaves -= 1
	return succeeded, if succeeded then nil else rejection or "DataStoreError"
end

-- Only waits for saves already started. A game that buffers data in memory must also
-- start its pending saves here. The server shuts down after 30 seconds regardless.
game:BindToClose(function()
	local deadline = os.clock() + (if RunService:IsStudio() then 2 else 25)
	while inFlightSaves > 0 and os.clock() < deadline do
		task.wait(0.1)
	end
end)

return { savePlayerDelta = savePlayerDelta }
```

## Common AI Anti-Patterns

- **Saving default profile after `GetAsync` fails:** During a brief outage this wipes years of progress. Mark the session as failed to load and never save it. Kicking the player also works, but Roblox recommends letting them play with a clear message.
- **Saving an in-memory copy without session locking:** When a player server-hops fast, the old server's save can finish *after* the new server loads, causing item duplication (duping) or rollback. Switching `SetAsync` to `UpdateAsync` does not fix this if the callback just returns the old copy.
- **Storing `Vector3`, `CFrame`, `Color3`, or `Instance` directly in DataStores:** They do not serialize: the call fails (error `104 CantStoreValue`) or the value is stored as `nil`. Convert to plain tables first (for example `Vector3` to `{ x, y, z }`). Do not store `inf`, `-inf` or `nan`, and keep strings valid UTF-8.

## Audit Checklist

- [ ] Mutable DataStore writes use `UpdateAsync` (or ProfileStore), never blind `SetAsync`.
- [ ] Failed initial loads NEVER overwrite stored data on disconnect.
- [ ] Every DataStore call is wrapped in `pcall` with bounded retries, ordered per key.
- [ ] `game:BindToClose` starts pending saves and waits for them (30 second server limit).
- [ ] Every write passes user IDs (`{ player.UserId }`) and metadata, keeps unknown fields, and refuses malformed or newer-schema records.
- [ ] Right-to-be-forgotten is covered by key templates or a webhook workflow.

## Sources

- Roblox Creator Docs, [Data stores](https://create.roblox.com/docs/cloud-services/data-stores): overview, error codes and limits, best practices, versioning and caching, right to be forgotten; [player data and purchasing sample](https://create.roblox.com/docs/cloud-services/data-stores/player-data-purchasing); [right-to-erasure webhook](https://create.roblox.com/docs/cloud/webhooks/automate-right-to-erasure); [`DataModel:BindToClose`](https://create.roblox.com/docs/reference/engine/classes/DataModel#BindToClose); [Memory stores](https://create.roblox.com/docs/cloud-services/memory-stores).
