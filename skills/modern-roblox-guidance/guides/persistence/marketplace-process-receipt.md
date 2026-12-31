---
name: marketplace-process-receipt
description: Implement idempotent, crash-safe Robux Developer Product monetization using MarketplaceService:BindReceiptHandler (or legacy ProcessReceipt) and atomic PurchaseId persistence.
category: persistence
kind: use-case
maturity: live
last-verified: 2026-12-30
roblox-apis:
  - MarketplaceService
  - MarketplaceService.BindReceiptHandler
  - MarketplaceService.ProcessReceipt
  - MarketplaceService.UserOwnsGamePassAsync
  - MarketplaceService.GetPassOwnershipAsync
  - MarketplaceService.PromptGamePassPurchaseFinished
  - DataStoreService.GetDataStore
  - Players.GetPlayerByUserId
tags:
  - monetization
  - robux
  - marketplace
  - bindreceipthandler
  - processreceipt
  - purchase
  - devproduct
  - gamepass
  - idempotent
---

# Safe Monetization (`MarketplaceService:BindReceiptHandler`)

## Baseline & Support

- **Status:** `live` (server-side). `BindReceiptHandler` is the alternative to the legacy `ProcessReceipt` callback; selling developer products requires processing receipts with one of them.
- **Why It Matters:** Getting receipt processing wrong loses real player Robux or lets exploiters/crashes duplicate paid rewards.
- **Choosing One Source of Truth:** Store currency and its receipts in the **same key** as the rest of the player's data, so they change atomically. Do **not** split currency across a separate monetization DataStore and `ProfileStore`, or across two DataStores: that creates two diverging balances. If the game uses `ProfileStore` (see `profilestore-session-locking`), grant rewards into `profile.Data` and return `Processed` only when the `PurchaseId` is present in `profile.LastSavedData` (`profile.OnAfterSave` firing does not confirm it by itself). Use the standalone DataStore pattern below only when persisting monetization natively without `ProfileStore` (and bound the stored receipt history so the key never approaches Roblox's 4 MB value limit).

## Modern Pattern vs. Legacy

| Need | Modern Safe Pattern (`DO`) | Legacy / Broken (`DO NOT`) |
| :--- | :--- | :--- |
| Granting Developer Products | `MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handler, filter?)` returning `Enum.ReceiptDecision` (or legacy single `ProcessReceipt` fallback) | Several scripts each assigning `ProcessReceipt` |
| Confirming delivery | Save reward + `receiptInfo.PurchaseId` atomically **before** returning `Enum.ReceiptDecision.Processed` | Returning `Processed` / `PurchaseGranted` before durable save succeeds (if the server crashes a second later, the player paid Robux and received nothing) |
| Transient failure / player offline | Return `Enum.ReceiptDecision.NotProcessedYet` so Roblox redelivers on a later opportunity, such as the next purchase or rejoin | Returning `nil` or throwing an uncaught error |
| Game Pass checks | `pcall` around `UserOwnsGamePassAsync(userId, passId)` every time access matters; apply benefits at runtime | Saving or session-caching an "owns pass" flag, or granting permanent rewards from it |

- *Recommendation:* Prefer `MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handler, productIdFilter?)` for new systems (bound handlers take precedence over legacy `ProcessReceipt`, allowing modular incremental adoption). If maintaining legacy `MarketplaceService.ProcessReceipt`, assign it **exactly once** in a single central server script — multiple assignments silently overwrite earlier handlers.
- **MANDATORY:** Persist `receiptInfo.PurchaseId` atomically together with the granted reward (via `DataStore:UpdateAsync` or `ProfileStore` with the `PurchaseId` present in `LastSavedData`) **before** returning `Enum.ReceiptDecision.Processed` (or `Enum.ProductPurchaseDecision.PurchaseGranted` in legacy `ProcessReceipt`).
- **MANDATORY:** Do not let players buy while their data is missing or failed to load, because the purchase cannot be saved.
- **MANDATORY:** Make every product handler **idempotent**: if `PurchaseId` is already recorded as granted, do NOT grant the reward a second time — immediately return `Enum.ReceiptDecision.Processed`.
- **DO NOT:** Grant Developer Products inside `PromptProductPurchaseFinished` — it only says the prompt closed. The purchase can still fail in the backend, and granting there bypasses receipt redelivery.

## Receipt Delivery Rules

- **Handle every product you sell:** a receipt that matches no bound handler falls through to `ProcessReceipt`. For games that use `ProcessReceipt`, not setting the callback means receipts are auto-acknowledged and cannot be recovered. The docs do not say what happens to an unmatched receipt when only `BindReceiptHandler` is used. *Recommendation:* register a catch-all handler, as the example does.
- **Purchases from outside the game:** `Listed` products can be bought on Roblox pages and reach your handler when the buyer joins. *Recommendation:* do not require a prior in-game prompt, and return `NotProcessedYet` until the player's data is ready.
- **External listing checks:** Roblox keeps checking your `ProcessReceipt` implementation and stops showing flagged products outside the game until you mark them as fixed. The docs do not say whether `BindReceiptHandler` alone satisfies this check.
- **No timed retry:** after `NotProcessedYet`, `ProcessReceipt` runs again on the same server only if the player starts another purchase or rejoins. It has no timeout, and pending receipts arrive in no fixed order. For `BindReceiptHandler` the docs only promise redelivery on a later opportunity or the next join. *Recommendation:* with either API, retry transient save failures inside the handler.
- **Duplicates happen:** `ProcessReceipt` can process the same receipt on two servers at once (the player rejoins before the first callback returns), and a granted result can fail to be recorded and be delivered again. The atomic `PurchaseId` check covers both. *Recommendation:* assume the same for `BindReceiptHandler`.
- **One handler per product:** `BindReceiptHandler` errors if the same product ID, or a second catch-all, is already registered for that receipt type.
- **Cross-game sales:** Roblox announced that selling developer products and passes across games is disabled starting May 30, 2026, and recommends Robux transfers instead.

## Game Passes and Free Trials

Passes can offer a free trial that lasts one game session (available to players since December 2, 2026, off by default). If a system error ends the session and the player rejoins within one hour, the trial continues.

- During a trial, `UserOwnsGamePassAsync` returns `true`, and `PromptGamePassPurchaseFinished` fires with a successful purchase when the trial starts. No event fires when it ends.
- **DO NOT:** Save pass ownership or pass benefits. Apply them at runtime from a live check, since ownership can end (a trial ending, or a refund for a buyer). Sell things players keep and consume, such as currency, as Developer Products.
- **DO:** Check `UserOwnsGamePassAsync` on join, on spawn and at use (Roblox caches the result), and deny access if the call fails. A pass bought outside the game during a session can take several minutes to show up.
- **MANDATORY:** If a pass still grants something permanent (one-time bonus, saved data), first call `MarketplaceService:GetPassOwnershipAsync(player, passId)` in a `pcall` and require `.Owned`. `.Active` is also `true` during a trial.
- Listen to `PromptGamePassPurchaseFinished` in a server script; its client-side values must not drive game logic.

## Core Implementation

```luau
--!strict
-- Native DataStore Developer Product receipt handler using MarketplaceService:BindReceiptHandler.
-- If your game uses ProfileStore, store currency & receipts inside profile.Data instead and
-- return Processed only when the PurchaseId is present in LastSavedData. If the server
-- keeps an in-memory copy of this record, add the coins AND the PurchaseId there too, even when
-- the receipt was already recorded; otherwise the next save undoes the grant.

local DataStoreService = game:GetService("DataStoreService")
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

-- The same store and key that hold the rest of the player's data (see the `persistence` guide).
local playerStore = DataStoreService:GetDataStore("PlayerData_v1")
local CURRENT_SCHEMA_VERSION = 1 -- Keep equal to the `persistence` module's value.
local MAX_STORED_RECEIPTS = 200
local MAX_ATTEMPTS = 3

type MonetizationRecord = {
	coins: number,
	processedReceipts: { [string]: boolean },
	receiptOrder: { string },
}

local PRODUCT_COIN_GRANTS: { [number]: number } = {
	[123456789] = 500,
}

-- Adds missing fields and keeps every other one. Returns nil if the stored value is malformed
-- or was written by a newer schema. Once you have migrations, share one function between modules.
local function readRecord(raw: any): MonetizationRecord?
	local record: any = if raw == nil then { schemaVersion = CURRENT_SCHEMA_VERSION } else raw
	if typeof(record) ~= "table" then
		return nil
	end
	local defaults: { [string]: any } = { schemaVersion = 1, coins = 0, processedReceipts = {}, receiptOrder = {} }
	for field, default in defaults do
		if record[field] == nil then
			record[field] = default
		elseif typeof(record[field]) ~= typeof(default) then
			return nil
		end
	end
	return if record.schemaVersion > CURRENT_SCHEMA_VERSION then nil else record
end

local function recordReceiptBounded(record: MonetizationRecord, purchaseId: string): ()
	record.processedReceipts[purchaseId] = true
	table.insert(record.receiptOrder, purchaseId)
	while #record.receiptOrder > MAX_STORED_RECEIPTS do
		record.processedReceipts[table.remove(record.receiptOrder, 1) :: string] = nil
	end
end

local function handleDeveloperProduct(receiptInfo: {
	PurchaseId: string,
	PlayerId: number,
	ProductId: number,
	PlaceIdWherePurchased: number,
	CurrencySpent: number,
	CurrencyType: Enum.CurrencyType,
}): Enum.ReceiptDecision
	local player = Players:GetPlayerByUserId(receiptInfo.PlayerId)
	if player == nil then
		-- Player left before processing; Roblox will redeliver on next join.
		return Enum.ReceiptDecision.NotProcessedYet
	end

	local coinGrant = PRODUCT_COIN_GRANTS[receiptInfo.ProductId]
	if coinGrant == nil then
		warn(`No handler registered for ProductId {receiptInfo.ProductId}`)
		return Enum.ReceiptDecision.NotProcessedYet
	end

	local storeKey = `User_{receiptInfo.PlayerId}`
	local committedCoins: number? = nil
	local ok, err = false, nil :: any
	for attempt = 1, MAX_ATTEMPTS do
		ok, err = pcall(function()
			playerStore:UpdateAsync(storeKey, function(existing: any, keyInfo: DataStoreKeyInfo?): (any, { number }?, { [string]: any }?)
				committedCoins = nil -- Reset closure state: UpdateAsync can call this function more than once.
				local record = readRecord(existing)
				if record == nil then
					return nil, nil, nil -- Malformed or newer data: never overwrite it.
				end
				if record.processedReceipts[receiptInfo.PurchaseId] == true then
					-- Already durably recorded (maybe by an attempt whose response was lost): skip the write.
					committedCoins = record.coins
					return nil, nil, nil
				end

				-- Mutate ONLY the persisted record inside UpdateAsync (no player side effects here!).
				record.coins += coinGrant
				recordReceiptBounded(record, receiptInfo.PurchaseId)
				committedCoins = record.coins
				local metadata = if keyInfo ~= nil then keyInfo:GetMetadata() else nil
				return record, { receiptInfo.PlayerId }, metadata
			end)
		end)
		if ok then
			break
		elseif attempt < MAX_ATTEMPTS then
			-- Safe to repeat even if the failed write went through: PurchaseId is checked again.
			-- Grants only add coins, so order does not change the saved balance. If other code writes this
			-- key, share the `persistence` guide's per-key queue so `Coins` never shows an older balance.
			task.wait((2 ^ (attempt - 1)) + math.random() * 0.5)
		end
	end

	if ok and committedCoins ~= nil then
		-- Reflect committed state in memory only AFTER UpdateAsync durably succeeds.
		if player.Parent == Players then
			player:SetAttribute("Coins", committedCoins)
		end
		return Enum.ReceiptDecision.Processed
	end

	warn(`Receipt {receiptInfo.PurchaseId} not saved: {if ok then "malformed or newer player data" else tostring(err)}`)
	return Enum.ReceiptDecision.NotProcessedYet
end

MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handleDeveloperProduct)

return {}
```

## Common AI Anti-Patterns

- **Mutating in-memory player state or UI inside `UpdateAsync` (or forgetting to reset retry variables):** `UpdateAsync` retries its callback on contention; reset closure flags at the top of the callback, mutate only the persisted table, and sync `player` attributes/UI only *after* `UpdateAsync` commits.
- **Setting legacy `MarketplaceService.ProcessReceipt` in two different scripts (e.g., Shop + Revive):** Only the last assignment wins; all other Developer Products silently fail to fulfill, and unresolved purchases are **not** automatically refunded after escrow expires. Prefer `BindReceiptHandler` (with optional product-ID filters) or a single central dispatcher.

## Audit Checklist

- [ ] Uses `MarketplaceService:BindReceiptHandler` (or a single central `ProcessReceipt` dispatcher) with one authoritative source of truth for currency/inventory.
- [ ] `receiptInfo.PurchaseId` is checked and durably persisted (with bounded receipt history or `ProfileStore` save confirmation) before returning `Enum.ReceiptDecision.Processed`.
- [ ] Duplicate calls for the same `PurchaseId` never double-grant rewards, and `UpdateAsync` callbacks reset closure variables on every retry.
- [ ] Missing player, missing handler, or DataStore errors return `Enum.ReceiptDecision.NotProcessedYet`.
- [ ] Transient save failures are retried inside the handler, and final failures are logged.
- [ ] Zero Developer Product grants happen in `PromptProductPurchaseFinished`.
- [ ] Every product on sale has a handler, including `Listed` ones bought outside the game.
- [ ] Permanent pass rewards require `GetPassOwnershipAsync(...).Owned`; pass ownership is never saved.

## Sources

- Roblox Creator Docs: `MarketplaceService` (`ProcessReceipt`, `BindReceiptHandler`), [Developer Products](https://create.roblox.com/docs/production/monetization/developer-products), [Passes](https://create.roblox.com/docs/production/monetization/passes), [player data and purchasing sample](https://create.roblox.com/docs/cloud-services/data-stores/player-data-purchasing), [data store best practices](https://create.roblox.com/docs/cloud-services/data-stores/best-practices).
- ProfileStore docs: [Developer products](https://madstudioroblox.github.io/ProfileStore/devproducts/).
