---
name: networking-security
description: Enforce server-authoritative zero-trust validation, rate limiting, and safe RemoteEvent/UnreliableRemoteEvent usage to prevent Roblox exploits.
category: networking
kind: discipline
maturity: live
last-verified: 2026-12-31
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
| High-frequency transient updates (aim, VFX, footsteps) | `UnreliableRemoteEvent` (lost messages are not resent, later ones don't wait for them, and messages that wait too long on a congested network can be dropped; they can arrive out of order, so add a sequence number or timestamp when order matters) | Flooding reliable `RemoteEvent` every frame |
| Server requesting info from client | Server keeps authoritative state. *Recommendation:* if client feedback is needed, use two `RemoteEvent`s with a server timeout | `RemoteFunction:InvokeClient()` (*Recommendation:* avoid; malicious client can hang server thread forever) |
| Type & value checking | Validate `typeof()`, finite numbers (`math.isfinite(x)`), integer bounds, ownership, and line-of-sight/distance | Trusting Luau type annotations on `OnServerEvent` (they don't validate what the client sends) |

- **MANDATORY:** Treat **every argument** arriving at `OnServerEvent` as `unknown` at runtime — exploiters bypass local scripts and send arbitrary types, `NaN`, `math.huge`, negative quantities, oversized or malformed tables, or tables posing as an `Instance`.
- **MANDATORY:** Rate-limit every `OnServerEvent` per `Player` (token bucket or cooldown timestamp) and clear the player's entry on `Players.PlayerRemoving`. The engine's own client-to-server throttle (about 500 requests per second per client, shared among all remote events of the same type) is not a substitute: excess `RemoteEvent` messages are processed later, not dropped (excess `UnreliableRemoteEvent` messages are dropped).
- **DO:** Use `UnreliableRemoteEvent` for ephemeral high-frequency data (camera look direction, non-critical VFX) with payloads under the engine's **1000-byte** hard cap (larger ones are dropped; Studio logs how many bytes they went over). *Recommendation:* keep well under the cap, because the engine encodes and compresses some types, such as buffers, which makes the final size hard to verify before firing.
- *Recommendation:* do not call `RemoteFunction:InvokeClient()` from the server. An exploiter can override `OnClientInvoke` to never return (the server yields forever) or to throw (the server throws too), and the call also errors if the client disconnects while it is being invoked.

### Other Client-Controlled Input

- **`Instance` arguments:** Check `typeof(item) == "Instance"`, then the class and the expected location, e.g. `item:IsDescendantOf(itemDataFolder)`. A table with the same field names can mimic an object.
- **`CFrame` / `Vector3` arguments:** Check that every component of a `CFrame` is finite (`cframe:GetComponents()`). *Recommendation:* do the same for `X`, `Y`, and `Z` of a `Vector3`.
- **`ProximityPrompt`, `ClickDetector`, `DragDetector`:** Exploiters can trigger their events from any distance, at any time, so validate distance, state, and rate on the server as for remotes. Only `ProximityPrompt.Triggered` has a server-side distance check, and an exploiter can bypass it by taking network ownership of an unanchored parent part. `ClickDetector` events have no server checks at all; for `DragDetector` dragging events the server checks only `Enabled` and `PermissionPolicy`.
- **Relaying to other clients:** Validate and rate-limit before `FireClient()` / `FireAllClients()`; the server must be a gatekeeper, not a relay.
- **Strings saved to a data store:** Cap the length and reject invalid UTF-8 (`utf8.len()` returns `nil`).
- **No handler connected yet:** `RemoteEvent` messages queue, up to a limit, until a handler connects; `UnreliableRemoteEvent` messages are discarded.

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
	if not math.isfinite(rawQuantity) then -- rejects NaN and +/-inf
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

local buyRemote = ReplicatedStorage:WaitForChild("BuyItemRemote") :: RemoteEvent
buyRemote.OnServerEvent:Connect(handleBuyRequest)

return {
	handleBuyRequest = handleBuyRequest,
}
```

To allow short bursts instead of a fixed interval, use the official [token bucket module](https://create.roblox.com/docs/scripting/security/client-server-boundary#token-bucket-example).

## Common AI Anti-Patterns

- **Assuming `--!strict` protects `OnServerEvent` parameters:** Luau type annotations don't validate what the client sends; an exploiter can pass `nil`, `NaN`, `-99999`, or a 100 KB string to a parameter annotated `number`.
- **Passing `price` or `damage` from client to server:** Always look up prices, cooldowns, and weapon stats from server-side tables by ID.
- **Rejecting out-of-range numbers without checking `NaN`:** `if amount < 0 or amount > MAX then return end` lets `NaN` through, because both comparisons are false. Reject non-finite values first with `math.isfinite()`.
- **Leaving client-side anti-cheat as the only defense:** Client scripts can be disabled or hooked; client checks are only for UX responsiveness, never security.

## Audit Checklist

- [ ] Every `OnServerEvent` validates `typeof`, finiteness (`math.isfinite`), integer/range bounds, and ownership.
- [ ] All remotes enforce per-player rate limits cleaned up on `Players.PlayerRemoving`.
- [ ] Zero `RemoteFunction:InvokeClient()` calls anywhere on the server (*Recommendation*).
- [ ] High-frequency ephemeral updates use `UnreliableRemoteEvent` rather than reliable `RemoteEvent`.
- [ ] `Instance` arguments and `ProximityPrompt` / `ClickDetector` / `DragDetector` events are validated on the server too.

## Sources

- [Remote events and callbacks](https://create.roblox.com/docs/scripting/events/remote)
- [Securing the client-server boundary](https://create.roblox.com/docs/scripting/security/client-server-boundary), [Security tactics](https://create.roblox.com/docs/scripting/security/security-tactics), [Defensive design](https://create.roblox.com/docs/scripting/security/defensive-design) and [Server-side detection](https://create.roblox.com/docs/scripting/security/server-side-detection)
- [`RemoteEvent`](https://create.roblox.com/docs/reference/engine/classes/RemoteEvent), [`UnreliableRemoteEvent`](https://create.roblox.com/docs/reference/engine/classes/UnreliableRemoteEvent), [`RemoteFunction`](https://create.roblox.com/docs/reference/engine/classes/RemoteFunction) and [`math.isfinite`](https://create.roblox.com/docs/reference/engine/libraries/math#isfinite)
- Per-component `CFrame` check: [Server authority, VR AvatarGestures sample](https://create.roblox.com/docs/projects/server-authority#vr-avatargestures)
