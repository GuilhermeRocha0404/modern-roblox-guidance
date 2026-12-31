---
name: blink-and-bytenet
description: Use schema-driven buffer networking with Blink (.blink IDL) or pure-Luau ByteNet/ByteNetMax for high-throughput, type-safe Roblox remotes.
category: networking
kind: ecosystem
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - RemoteEvent
  - UnreliableRemoteEvent
tags:
  - blink
  - bytenet
  - bytenetmax
  - idl
  - networking
  - buffer
  - serialization
  - bandwidth
  - packet
---

# Blink & ByteNet / ByteNetMax Networking (Ecosystem Recipe)

## Baseline & Support

- **Status:** `live` community ecosystem tools (`1Axen/blink`, `ffrostfall/ByteNet`, `Elitriare/ByteNet-Max`).
- **When to Use vs. Skip:**
  - **DO use Blink or ByteNet/ByteNetMax** when your game sends frequent structured packets (combat snapshots, inventory diffs, replication streams) and you want automatic binary `buffer` serialization from a declared schema and minimal bandwidth. Only Blink lets the schema declare value bounds.
  - *Recommendation:* **do not add a networking framework** for tiny experiences with only 2–3 infrequent `RemoteEvent`s — native `RemoteEvent` + manual validation (`networking-security`) is simpler.

## Choosing Between Blink and ByteNet / ByteNetMax

| Criterion | **Blink** (`1Axen/blink`) | **ByteNet / ByteNetMax** |
| :--- | :--- | :--- |
| Schema definition | `.blink` IDL file compiled to generated Luau | Pure Luau `ModuleScript` (zero build step) |
| Performance & bandwidth | Pre-compiled buffer code. In Blink's own benchmark (Blink `0.17.1` vs ByteNet `0.4.3`) it reaches more FPS; bandwidth is about the same | Runtime buffer serialization. ByteNetMax is not part of that benchmark |
| Built-in security & rate limits | Native IDL type bounds (`u8(1..100)`); no built-in event rate limiter — enforce rate limits on server | **ByteNetMax only:** per-client byte budget on inbound buffers (`MAX_BUFFER_SIZE`, default 8192 per buffer and per second). **ByteNet:** no byte budget. Both need your own server rate limits |
| Request / Response | Events + Functions in IDL | Packets (ByteNet) + Queries (`ByteNetMax`) |
| Tooling requirement | Blink CLI (via Rokit/Pesde) or Studio plugin | Wally; ByteNetMax is also on the Creator Store, ByteNet as a release `.rbxm` (newest is `0.4.3`, without the CFrame fix of `0.4.6`) |

- **MANDATORY:** Even when the schema fixes packet *types* (and, in Blink, declared *ranges*), the server MUST still validate **gameplay authorization and rate limits** (cooldowns, distance, ownership, alive state, currency balance) — Blink does not include native event `Rate`/`Burst` directives.
- **MANDATORY (ByteNet / ByteNetMax):** Require the shared namespace `ModuleScript` on **both** the server and the client. The server must initialize first (at startup, before players interact), because the client reads the packet, struct, and (ByteNetMax) query mappings it publishes — failing to initialize namespaces in sync on both sides causes invalid packet ID errors.
- **DO:** Never hand-edit generated files (Blink heads them with `This file is not meant to be edited`) — edit the `.blink` schema and recompile.
- **DO:** Prefer `SingleAsync` / `ManyAsync` in Blink. A yield or error in a `SingleSync` / `ManySync` listener can cause undefined, game-breaking behaviour; use sync only when performance is critical.
- **DO:** Use `type: Unreliable` (Blink) or `reliabilityType = "unreliable"` (ByteNet) for transient high-frequency updates like aim vectors or cosmetic effects. Blink sends each unreliable event separately, with a 1000-byte maximum. ByteNet and ByteNetMax add up all unreliable packets queued in a frame into one send per recipient (`sendToAll` has its own shared send), and that whole send is subject to the engine's 1000-byte limit.
- **MANDATORY (ByteNetMax):** Set a custom budget with `SetAttribute("MAX_BUFFER_SIZE", n)` on the library's own module **before** the first `require`. With Wally, the `ByteNetMax` module in the `Packages` folder is only a link containing `return require(script.Parent._Index["elitriare_bytenet-max@0.2.7"]["bytenet-max"])`. The library reads the attribute from that inner module, so set it there, not on the link.
- *Recommendation:* do not serialize entire player inventories on every single item change — send compact delta packets (`slotIndex: u8`, `itemId: u16`, `delta: i16`).
- **Malformed buffers:** In ByteNet and ByteNetMax, an unknown packet ID, or a buffer that ends before a number, vector or string, raises an error in the library's reader. That packet and the ones after it in the same buffer never reach a listener; valid packets before it were already delivered. `inst` and `unknown` can arrive `nil` instead of raising an error.
- **Packet count (ByteNet / ByteNetMax):** Packet IDs are written as one byte from a counter that starts at 1 and is shared by all namespaces, so only 255 distinct IDs exist.

## Exact Wally Packages

- **ByteNetMax (preferred pure-Luau option):** `ByteNetMax = "elitriare/bytenet-max@0.2.7"`, the version in the author's README. Do **not** pick `1.0.0`: despite the higher number it was the first publish (November 2024). The author's README points to `elitriare/bytenet-max`; other scopes aren't referenced there.
- **ByteNet (original):** published as `ffrostflame/bytenet` (`0.4.6`). The repository's main branch (`ffrostfall/ByteNet`) contains a different, unpublished API (`define_packet`, `t.uint8`, no namespaces) — do not write code from it for the published package.

## Core Implementation

### Option A: Blink IDL Schema (`.blink` — compiled to Luau via Blink CLI)

Use Blink `0.18.9` or newer in the stable line. Older versions compile this schema but let `NaN` bypass the declared ranges of floats and vectors. The `1.0.0` line is still pre-release.

```blink
option ClientOutput = "src/shared/net/Client.luau"
option ServerOutput = "src/shared/net/Server.luau"

event UseAbility {
    from: Client,
    type: Reliable,
    call: SingleAsync,
    data: struct {
        AbilityId: u8(1..32),
        AimDirection: vector(0..1.01),
    }
}
```

The range on a `vector` bounds its magnitude and also rejects `NaN` and infinity; a bare `vector` accepts them. *Recommendation:* leave a small margin above `1`, because rounding can put a unit vector slightly over it. Blink also has a `Polling` call mode, read with `Event.Iter()`.

Using the generated modules: in Blink the `Player` is the **first** argument on the server, the opposite of ByteNet.

```luau
--!strict

-- Server
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Net = require(ReplicatedStorage.Shared.net.Server)

Net.UseAbility.On(function(Player, Value)
	-- Validate ownership, cooldown and range here.
end)

-- Client (LocalScript), requiring the generated Client module:
-- Net.UseAbility.Fire({ AbilityId = 1, AimDirection = direction })
-- For `from: Server` events the server calls Net.EventName.Fire(Player, value).
```

### Option B: Pure Luau Namespace (`ByteNetMax` — no external compiler)

> Require this shared module on the server at startup AND on the client so both sides register matching packet IDs.

```luau
--!strict

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ByteNet = require(ReplicatedStorage.Packages.ByteNetMax)

local CombatNet = ByteNet.defineNamespace("Combat", function()
	return {
		packets = {
			useAbility = ByteNet.definePacket({
				reliabilityType = "reliable" :: ("reliable" | "unreliable")?,
				value = ByteNet.struct({
					abilityId = ByteNet.uint8,
					aimDirection = ByteNet.vec3,
				}),
			}),
			aimPreview = ByteNet.definePacket({
				reliabilityType = "unreliable" :: ("reliable" | "unreliable")?,
				value = ByteNet.struct({
					direction = ByteNet.vec3,
				}),
			}),
		},
	}
end)

return CombatNet
```

Sending and listening: on the server the `Player` is the **second** argument. `send`, `sendTo`, and `listen` take the same arguments in ByteNet, with two differences. `listen` returns a disconnect function only in ByteNetMax. The namespace shape also differs: ByteNet `0.4.6` has no `packets` table. Return the packets directly from the `defineNamespace` callback and use `CombatNet.useAbility` instead of `CombatNet.packets.useAbility`.

```luau
--!strict

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local CombatNet = require(ReplicatedStorage.Shared.CombatNet)

-- Server
CombatNet.packets.useAbility.listen(function(data, player)
	-- The schema doesn't reject NaN or infinity.
	local aim = data.aimDirection
	if not (math.isfinite(aim.X) and math.isfinite(aim.Y) and math.isfinite(aim.Z)) then
		return
	end
	-- Validate ownership, cooldown and range here, then reply to the sender.
	CombatNet.packets.useAbility.sendTo(data, player :: Player) -- typed `Player?`, always set on the server
end)

-- Client (LocalScript): CombatNet.packets.useAbility.send({ abilityId = 1, aimDirection = direction })
```

ByteNetMax queries (`defineQuery` with `request` and `response`) are client-to-server only; the server stops waiting for a listener after 10 seconds. See [Queries](https://elitriare.github.io/ByteNet-Max/guides/queries/).

## Common AI Anti-Patterns

- **Assuming Blink/ByteNet replaces server game-rule checks:** A schema does NOT stop a player firing `useAbility` 100 times per second or through a wall.
- **Trusting ByteNet / ByteNetMax values as bounded:** their schemas set no maximum for strings, arrays or numbers and let `NaN` and infinity through in floats and vectors, so check sizes, ranges and finiteness on the server. `inst` accepts any class and can arrive `nil`; `unknown` is not checked at all.
- **Hand-editing Blink's generated `.luau` files:** Next compile overwrites manual edits; keep business logic in separate server/client modules that require the generated net module.
- **Using `float64` / full strings for IDs sent every tick:** *Recommendation:* map string item/ability names to `u8` or `u16` enum/registry IDs for compact packets.

## Audit Checklist

- [ ] Choice between Blink (compiled IDL) and ByteNet/ByteNetMax (pure Luau) matches the project's tooling appetite.
- [ ] Transient high-frequency packets use unreliable delivery.
- [ ] Server handlers still enforce authorization, cooldowns, and range checks beyond schema validation.
- [ ] Float and vector values are checked for `NaN` and infinity (Blink `0.18.9`+ ranges, or server checks in ByteNet/ByteNetMax).
- [ ] Generated Blink files are never edited manually.
- [ ] Blink listeners that can yield or error use an async `Call` mode.
- [ ] `wally.toml` names the author's scope and version (`elitriare/bytenet-max`, `ffrostflame/bytenet`).

## Sources

- Blink [events](https://1axen.github.io/blink/language/5-events), [types and ranges](https://1axen.github.io/blink/language/4-types), [`NaN` range fix](https://github.com/1Axen/blink/commit/9aa318d30bddeeebc01e8a7f77180a3f3cd59e75), [installation](https://1axen.github.io/blink/getting-started/1-installation) and [benchmarks](https://github.com/1Axen/blink/blob/main/benchmark/Benchmarks.md)
- [ByteNet Max security and limits](https://elitriare.github.io/ByteNet-Max/guides/security/), [initialization](https://elitriare.github.io/ByteNet-Max/getting-started/initialization/), [reliability and batching](https://elitriare.github.io/ByteNet-Max/guides/reliability/) and [repository](https://github.com/Elitriare/ByteNet-Max)
- [ByteNet repository](https://github.com/ffrostfall/ByteNet) (published API: tag `v0.4.3` docs; `0.4.6` in `CHANGELOG.md`)
- [Wally link modules](https://github.com/UpliftGames/wally/blob/main/src/installation.rs) and [`UnreliableRemoteEvent` limit](https://create.roblox.com/docs/reference/engine/classes/UnreliableRemoteEvent)
