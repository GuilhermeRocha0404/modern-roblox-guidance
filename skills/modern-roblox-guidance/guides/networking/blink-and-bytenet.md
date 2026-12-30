---
name: blink-and-bytenet
description: Use schema-driven buffer networking with Blink (.blink IDL) or pure-Luau ByteNet/ByteNetMax for high-throughput, type-safe Roblox remotes.
category: networking
kind: ecosystem
maturity: live
last-verified: 2026-12-30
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
  - **DO NOT add a networking framework** for tiny experiences with only 2–3 infrequent `RemoteEvent`s — native `RemoteEvent` + manual validation (`networking-security`) is simpler.

## Choosing Between Blink and ByteNet / ByteNetMax

| Criterion | **Blink** (`1Axen/blink`) | **ByteNet / ByteNetMax** |
| :--- | :--- | :--- |
| Schema definition | `.blink` IDL file compiled to generated Luau | Pure Luau `ModuleScript` (zero build step) |
| Performance & bandwidth | Pre-compiled buffer code. In Blink's own benchmark (Blink `0.17.1` vs ByteNet `0.4.3`) it reaches more FPS; bandwidth is about the same | Runtime buffer serialization. ByteNetMax is not part of that benchmark |
| Built-in security & rate limits | Native IDL type bounds (`u8(1..100)`); no built-in event rate limiter — enforce rate limits on server | **ByteNetMax only:** per-client byte budget on inbound buffers (`MAX_BUFFER_SIZE`, default 8192 per buffer and per second). **ByteNet:** no byte budget. Both need your own server rate limits |
| Request / Response | Events + Functions in IDL | Packets (ByteNet) + Queries (`ByteNetMax`) |
| Tooling requirement | Blink CLI (via Rokit/Pesde) or Studio plugin | Wally; ByteNetMax is also on the Creator Store, ByteNet as a release `.rbxm` |

- **MANDATORY:** Even when the schema fixes packet *types* (and, in Blink, declared *ranges*), the server MUST still validate **gameplay authorization and rate limits** (cooldowns, distance, ownership, alive state, currency balance) — Blink does not include native event `Rate`/`Burst` directives.
- **MANDATORY (ByteNet / ByteNetMax):** Require the shared namespace `ModuleScript` on **both** the server (at startup, before players interact) and the client — failing to initialize namespaces in sync on both sides causes invalid packet ID errors.
- **DO:** Never hand-edit generated files (Blink heads them with `This file is not meant to be edited`) — edit the `.blink` schema and recompile.
- **DO:** Prefer `SingleAsync` / `ManyAsync` in Blink. A yield or error in a `SingleSync` / `ManySync` listener can cause undefined, game-breaking behaviour; use sync only when performance is critical.
- **DO:** Use `type: Unreliable` (Blink) or `reliabilityType = "unreliable"` (ByteNet) for transient high-frequency updates like aim vectors or cosmetic effects. Blink unreliable events have a 1000-byte maximum.
- **MANDATORY (ByteNetMax):** Set a custom budget with `SetAttribute("MAX_BUFFER_SIZE", n)` on the module **before** the first `require`.
- **DO NOT:** Serialize entire player inventories on every single item change — send compact delta packets (`slotIndex: u8`, `itemId: u16`, `delta: i16`).

## Exact Wally Packages

- **ByteNetMax (preferred pure-Luau option):** `ByteNetMax = "elitriare/bytenet-max@0.2.7"`, the version in the author's README. Do **not** pick `1.0.0`: despite the higher number it was the first publish (November 2024). Same-named packages under other Wally scopes are third-party republications, not the author's releases.
- **ByteNet (original):** published as `ffrostflame/bytenet` (`0.4.6`). The repository's main branch (`ffrostfall/ByteNet`) contains a different, unpublished API (`define_packet`, `t.uint8`, no namespaces) — do not write code from it for the published package.

## Core Implementation

### Option A: Blink IDL Schema (`.blink` — compiled to Luau via Blink CLI)

Written for stable Blink `0.18.x`; the `1.0.0` line is still pre-release.

```blink
option ClientOutput = "src/shared/net/Client.luau"
option ServerOutput = "src/shared/net/Server.luau"

event UseAbility {
    from: Client,
    type: Reliable,
    call: SingleAsync,
    data: struct {
        AbilityId: u8(1..32),
        AimDirection: vector,
    }
}
```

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

Sending and listening (same shape in ByteNet and ByteNetMax): on the server the `Player` is the **second** argument.

```luau
--!strict

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local CombatNet = require(ReplicatedStorage.Shared.CombatNet)

-- Server
CombatNet.packets.useAbility.listen(function(data, player)
	-- Validate ownership, cooldown and range here, then reply to the sender.
	CombatNet.packets.useAbility.sendTo(data, player :: Player) -- typed `Player?`, always set on the server
end)

-- Client (LocalScript): CombatNet.packets.useAbility.send({ abilityId = 1, aimDirection = direction })
```

## Common AI Anti-Patterns

- **Assuming Blink/ByteNet replaces server game-rule checks:** A schema does NOT stop a player firing `useAbility` 100 times per second or through a wall.
- **Trusting ByteNet / ByteNetMax values as bounded:** their schemas set no maximum for strings, arrays or numbers, so check sizes and ranges on the server. `inst` accepts any class and can arrive `nil`; `unknown` is not checked at all.
- **Hand-editing Blink's generated `.luau` files:** Next compile overwrites manual edits; keep business logic in separate server/client modules that require the generated net module.
- **Using `float64` / full strings for IDs sent every tick:** Map string item/ability names to `u8` or `u16` enum/registry IDs for compact packets.

## Audit Checklist

- [ ] Choice between Blink (compiled IDL) and ByteNet/ByteNetMax (pure Luau) matches the project's tooling appetite.
- [ ] Transient high-frequency packets use unreliable delivery.
- [ ] Server handlers still enforce authorization, cooldowns, and range checks beyond schema validation.
- [ ] Generated Blink files are never edited manually.
- [ ] Blink listeners that can yield or error use an async `Call` mode.
- [ ] `wally.toml` names the author's scope and version (`elitriare/bytenet-max`, `ffrostflame/bytenet`).

## Sources

- Blink [events](https://1axen.github.io/blink/language/5-events), [installation](https://1axen.github.io/blink/getting-started/1-installation) and [benchmarks](https://github.com/1Axen/blink/blob/main/benchmark/Benchmarks.md)
- [ByteNet Max security and limits](https://elitriare.github.io/ByteNet-Max/guides/security/) and [repository](https://github.com/Elitriare/ByteNet-Max)
- [ByteNet repository](https://github.com/ffrostfall/ByteNet) (published API: tag `v0.4.3` docs; `0.4.6` in `CHANGELOG.md`)
