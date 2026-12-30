---
name: networking-security
description: Enforce server-authoritative zero-trust validation, rate limiting, and safe RemoteEvent/UnreliableRemoteEvent usage to prevent Roblox exploits.
category: networking
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - RemoteEvent
  - RemoteEvent.OnServerEvent
  - UnreliableRemoteEvent
  - UnreliableRemoteEvent.OnServerEvent
  - Players.PlayerRemoving
tags:
  - networking
  - security
  - anticheat
  - exploit
  - validation
  - remote
  - remoteevent
  - unreliableremoteevent
  - ratelimit
---

# Server-Authoritative Networking & Security

## Baseline & Support

- **Status:** `live` across all Roblox experiences.
- **Related Guides:** Retrieve `blink-and-bytenet` for schema-compiled buffer networking or `server-authority` for Roblox's native Server Authority physics prediction and rollback architecture (`live`).

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Insecure (`DO NOT`) |
| :--- | :--- | :--- |
| Gameplay actions from client | Client sends **intent** (target/action ID); server computes damage, cost, cooldown, and outcome | Client sends `damageAmount`, `newGold`, or `canBuy = true` |
| High-frequency transient updates (aim, VFX, footsteps) | `UnreliableRemoteEvent` (drops stale packets instead of backing up the reliable ordered UDP / RakNet queue) | Flooding reliable `RemoteEvent` every frame |
| Server requesting info from client | Server keeps authoritative state; if client feedback is needed use two `RemoteEvent`s with server timeout | `RemoteFunction:InvokeClient()` (malicious client can hang server thread forever) |
| Type & value checking | Validate `typeof()`, finite numbers (`x == x` and `math.abs(x) ~= math.huge`), integer bounds, ownership, and line-of-sight/distance | Trusting Luau type annotations on `OnServerEvent` (types are erased at runtime!) |

- **MANDATORY:** Treat **every argument** arriving at `OnServerEvent` as `unknown` at runtime — exploiters bypass local scripts and send arbitrary types, `NaN`, `math.huge`, negative quantities, or cyclic/oversized tables.
- **MANDATORY:** Rate-limit every `OnServerEvent` per `Player` (token bucket or cooldown timestamp) and clear the player's entry on `Players.PlayerRemoving`. The engine's own client-to-server throttle (about 500 requests per second per client, shared among all remote events of the same type) is not a substitute.
- **DO:** Use `UnreliableRemoteEvent` for ephemeral high-frequency data (camera look direction, non-critical VFX) with payloads kept well under the engine's **1000-byte** hard cap (packets > 1000 bytes are silently dropped).
- **DO NOT:** Ever call `RemoteFunction:InvokeClient()` from the server — an exploiter can override `OnClientInvoke` to yield indefinitely or throw errors.

## Core Implementation

```luau
--!strict
-- Server-side zero-trust RemoteEvent handler with strict runtime validation and rate limiting.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local SHOP_PRICES: { [string]: number } = {
	HealthPotion = 50,
	IronSword = 250,
}

local MAX_QTY = 10
local MIN_INTERVAL_SECONDS = 0.25

local lastRequestAt: { [Player]: number } = {}

Players.PlayerRemoving:Connect(function(player: Player)
	lastRequestAt[player] = nil
end)

local function handleBuyRequest(player: Player, rawItemId: unknown, rawQuantity: unknown): ()
	-- 0. Guard against deferred callbacks running after PlayerRemoving (prevents map leak)
	if player.Parent ~= Players then
		return
	end

	-- 1. Rate limit per player
	local now = os.clock()
	local prev = lastRequestAt[player]
	if prev ~= nil and (now - prev) < MIN_INTERVAL_SECONDS then
		return
	end
	lastRequestAt[player] = now

	-- 2. Strict runtime type & domain validation (never trust client numbers)
	if typeof(rawItemId) ~= "string" or typeof(rawQuantity) ~= "number" then
		return
	end
	if rawQuantity ~= rawQuantity or math.abs(rawQuantity) == math.huge then
		return
	end
	local quantity = math.floor(rawQuantity)
	if quantity ~= rawQuantity or quantity < 1 or quantity > MAX_QTY then
		return
	end

	-- 3. Server-authoritative price lookup
	local unitPrice = SHOP_PRICES[rawItemId]
	if unitPrice == nil then
		return
	end

	local _totalCost = unitPrice * quantity
	-- Deduct from server-side currency and grant item here.
end

local buyRemote = ReplicatedStorage:FindFirstChild("BuyItemRemote")
if buyRemote ~= nil and buyRemote:IsA("RemoteEvent") then
	buyRemote.OnServerEvent:Connect(handleBuyRequest)
end

return {
	handleBuyRequest = handleBuyRequest,
}
```

## Common AI Anti-Patterns

- **Assuming `--!strict` protects `OnServerEvent` parameters:** Luau type annotations are compile-time only; an exploiter can pass `nil`, `NaN`, `-99999`, or a 100 KB string to a parameter annotated `number`.
- **Passing `price` or `damage` from client to server:** Always look up prices, cooldowns, and weapon stats from server-side tables by ID.
- **Validating `amount > 0` without checking `NaN`:** `NaN` fails comparisons silently in subtle branches; always verify `x == x` and `math.abs(x) ~= math.huge`.
- **Leaving client-side anti-cheat as the only defense:** Client scripts can be disabled or hooked; client checks are only for UX responsiveness, never security.

## Audit Checklist

- [ ] Every `OnServerEvent` validates `typeof`, finiteness (`x == x`, not `math.huge`), integer/range bounds, and ownership.
- [ ] All remotes enforce per-player rate limits cleaned up on `Players.PlayerRemoving`.
- [ ] Zero `RemoteFunction:InvokeClient()` calls anywhere on the server.
- [ ] High-frequency ephemeral updates use `UnreliableRemoteEvent` rather than reliable `RemoteEvent`.
