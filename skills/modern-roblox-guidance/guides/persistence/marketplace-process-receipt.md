---
name: marketplace-process-receipt
description: Implement idempotent, crash-safe Robux Developer Product monetization using MarketplaceService:BindReceiptHandler (or legacy ProcessReceipt) and atomic PurchaseId persistence.
category: persistence
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - MarketplaceService
  - MarketplaceService.BindReceiptHandler
  - MarketplaceService.ProcessReceipt
  - MarketplaceService.UserOwnsGamePassAsync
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

- **Status:** `live` (server-side monetization contract required by Roblox).
- **Why It Matters:** Getting receipt processing wrong loses real player Robux or lets exploiters/crashes duplicate paid rewards.
- **Choosing One Source of Truth:** Do **not** split currency across a separate monetization DataStore and `ProfileStore`. If the game uses `ProfileStore` (see `profilestore-session-locking`), grant rewards into `profile.Data` and return `Processed` only after save confirmation via `profile.OnAfterSave` / `profile.LastSavedData`. Use the standalone DataStore pattern below only when persisting monetization natively without `ProfileStore` (and bound the stored receipt history so the key never approaches Roblox's 4 MB value limit).

## Modern Pattern vs. Legacy

| Need | Modern Safe Pattern (`DO`) | Legacy / Broken (`DO NOT`) |
| :--- | :--- | :--- |
| Granting Developer Products | `MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handler, filter?)` returning `Enum.ReceiptDecision` (or legacy single `ProcessReceipt` fallback) | Granting products inside `PromptProductPurchaseFinished` (not a fulfillment signal!) |
| Confirming delivery | Save reward + `receiptInfo.PurchaseId` atomically **before** returning `Enum.ReceiptDecision.Processed` | Returning `Processed` / `PurchaseGranted` before durable save succeeds (crash loses paid item!) |
| Transient failure / player offline | Return `Enum.ReceiptDecision.NotProcessedYet` so Roblox redelivers on next purchase or rejoin | Returning `nil` or throwing an uncaught error |
| Game Pass checks | `pcall` around `MarketplaceService:UserOwnsGamePassAsync(userId, passId)` + cache + `PromptGamePassPurchaseFinished` | Unprotected `UserOwnsGamePassAsync` calls in hot loops |

- **MANDATORY:** Prefer `MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handler, productIdFilter?)` for new systems (bound handlers take precedence over legacy `ProcessReceipt`, allowing modular incremental adoption). If maintaining legacy `MarketplaceService.ProcessReceipt`, assign it **exactly once** in a single central server script — multiple assignments silently overwrite earlier handlers.
- **MANDATORY:** Persist `receiptInfo.PurchaseId` atomically together with the granted reward (via `DataStore:UpdateAsync` or `ProfileStore` + `OnAfterSave`/`LastSavedData` confirmation) **before** returning `Enum.ReceiptDecision.Processed` (or `Enum.ProductPurchaseDecision.PurchaseGranted` in legacy `ProcessReceipt`).
- **MANDATORY:** Make every product handler **idempotent**: if `PurchaseId` is already recorded as granted, do NOT grant the reward a second time — immediately return `Enum.ReceiptDecision.Processed`.
- **DO NOT:** Grant Developer Products inside `PromptProductPurchaseFinished` — it is a UI prompt signal, not a fulfillment guarantee, and bypasses Roblox's receipt retry pipeline.

## Core Implementation

```luau
--!strict
-- Native DataStore Developer Product receipt handler using MarketplaceService:BindReceiptHandler.
-- If your game uses ProfileStore, store currency & receipts inside profile.Data instead and
-- return Processed only after OnAfterSave / LastSavedData confirms the write.

local DataStoreService = game:GetService("DataStoreService")
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

local monetizationStore = DataStoreService:GetDataStore("PlayerMonetization_v1")
local MAX_STORED_RECEIPTS = 200

type MonetizationRecord = {
	coins: number,
	processedReceipts: { [string]: boolean },
	receiptOrder: { string },
}

local PRODUCT_COIN_GRANTS: { [number]: number } = {
	[123456789] = 500,
}

local function normalizeRecord(raw: any): MonetizationRecord
	local record: MonetizationRecord = {
		coins = 0,
		processedReceipts = {},
		receiptOrder = {},
	}
	if typeof(raw) == "table" then
		if typeof(raw.coins) == "number" then
			record.coins = raw.coins
		end
		if typeof(raw.processedReceipts) == "table" then
			record.processedReceipts = raw.processedReceipts
		end
		if typeof(raw.receiptOrder) == "table" then
			record.receiptOrder = raw.receiptOrder
		end
	end
	return record
end

local function recordReceiptBounded(record: MonetizationRecord, purchaseId: string): ()
	record.processedReceipts[purchaseId] = true
	table.insert(record.receiptOrder, purchaseId)
	while #record.receiptOrder > MAX_STORED_RECEIPTS do
		local oldest = table.remove(record.receiptOrder, 1)
		if oldest ~= nil then
			record.processedReceipts[oldest] = nil
		end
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
	local alreadyProcessed = false
	local committedCoins: number? = nil

	local ok = pcall(function()
		monetizationStore:UpdateAsync(storeKey, function(existing: any, keyInfo: DataStoreKeyInfo?): (any, { number }?, { [string]: any }?)
			-- Reset per-attempt closure state so UpdateAsync retries never carry stale values.
			alreadyProcessed = false
			committedCoins = nil

			local record = normalizeRecord(existing)
			if record.processedReceipts[receiptInfo.PurchaseId] == true then
				alreadyProcessed = true
				-- Abort redundant write when PurchaseId is already durably recorded.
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

	if ok and (alreadyProcessed or committedCoins ~= nil) then
		-- Reflect committed state in memory only AFTER UpdateAsync durably succeeds.
		if committedCoins ~= nil and player.Parent == Players then
			player:SetAttribute("Coins", committedCoins)
		end
		return Enum.ReceiptDecision.Processed
	end

	return Enum.ReceiptDecision.NotProcessedYet
end

MarketplaceService:BindReceiptHandler(Enum.ReceiptType.DeveloperProduct, handleDeveloperProduct)

return {}
```

## Common AI Anti-Patterns

- **Mutating in-memory player state or UI inside `UpdateAsync` (or forgetting to reset retry variables):** `UpdateAsync` retries its callback on contention; reset closure flags at the top of the callback, mutate only the persisted table, and sync `player` attributes/UI only *after* `UpdateAsync` commits.
- **Setting legacy `MarketplaceService.ProcessReceipt` in two different scripts (e.g., Shop + Revive):** Only the last assignment wins; all other Developer Products silently fail to fulfill, and unresolved purchases are **not** automatically refunded after escrow expires. Prefer `BindReceiptHandler` (with optional product-ID filters) or a single central dispatcher.
- **Splitting currency across two DataStores:** Writing Developer Product coins to a separate DataStore while `ProfileStore` owns `profile.Data.Coins` causes two diverging sources of truth.
- **Returning `Processed` / `PurchaseGranted` before DataStore save succeeds:** If the server crashes 1 second later, the player paid Robux and received nothing.
- **Using `PromptProductPurchaseFinished` to award currency:** It is not a fulfillment signal and bypasses Roblox's receipt retry pipeline.

## Audit Checklist

- [ ] Uses `MarketplaceService:BindReceiptHandler` (or a single central `ProcessReceipt` dispatcher) with one authoritative source of truth for currency/inventory.
- [ ] `receiptInfo.PurchaseId` is checked and durably persisted (with bounded receipt history or `ProfileStore` save confirmation) before returning `Enum.ReceiptDecision.Processed`.
- [ ] Duplicate calls for the same `PurchaseId` never double-grant rewards, and `UpdateAsync` callbacks reset closure variables on every retry.
- [ ] Missing player, missing handler, or DataStore errors return `Enum.ReceiptDecision.NotProcessedYet`.
- [ ] Zero Developer Product grants happen in `PromptProductPurchaseFinished`.
