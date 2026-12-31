---
name: buffers-and-native-codegen
description: Pack compact binary payloads with the Luau buffer library and apply --!native selectively to CPU-bound numeric hot paths.
category: luau
kind: use-case
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - RemoteEvent
tags:
  - buffer
  - native
  - codegen
  - binary
  - serialization
  - optimization
  - performance
---

# Luau Buffers & `--!native` Codegen

## Baseline & Support

- **Status:** `live`. Native code generation is only supported for **server-side scripts and client-side scripts on Android devices** (more devices may be supported in the future). It changes only performance: scripts behave the same with or without it.
- **Rule of Thumb:** Measure functions with and without native compilation in the Script Profiler before keeping `--!native`; functions running natively show `<native>`. Use `buffer` for compact data and binary serialization.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Compact network data | `buffer.create(bytes)` + `buffer.writeu16` / `buffer.writef32` | *Recommendation:* avoid sending nested dictionary tables with string keys over remotes |
| CPU-bound math loops | `--!native` (or `@native` per function) on pure numeric/buffer functions | Slapping `--!native` on every script including UI/Instance glue code |
| Fixed-size binary arrays | Typed offsets into a single `buffer` | *Recommendation:* avoid thousands of small `{ x = ..., y = ... }` Luau tables |

- **MANDATORY:** On the server, check `typeof(payload) == "buffer"` and then `buffer.len(payload)` before any `buffer.read*` on client-supplied data. Exploiters can send any argument type, `buffer.len` errors on a non-buffer, and out-of-bounds reads throw runtime errors.
- **DO:** Keep integers inside the range of the target type. An out-of-range write does not error: it keeps only the least significant bits (`buffer.writeu16` stores 70000 as 4464).
- **DO:** Account for copies. A buffer passed through Roblox APIs, including events, arrives as a copy, and the same buffer object cannot be used from multiple `Actor` scripts.
- **Format:** Buffers have a fixed size (limit 1 GiB) and use little-endian encoding. Data stores can serialize them. `UnreliableRemoteEvent` drops payloads larger than 1000 bytes.
- **DO:** Prefer the per-function `@native` attribute (when targeting a single hot function) or a dedicated pure-math `--!native` module rather than marking entire gameplay scripts `--!native`. `@native` does not apply to functions defined inside the annotated function; mark those separately.
- **DO:** Annotate function arguments, especially `Vector3`. Without the annotation, `v.X` is assumed to be a table access and runs slower.
- **DO NOT:** Put `--!native` on scripts dominated by Roblox API calls (`Instance.new`, `Raycast`, property reads) or that pass varying types to the same function. Native code helps most with numerical computation and few calls to Roblox APIs, type mispredictions add checks that slow execution, and compiled code costs compilation time and memory.
- **Can fall back to interpreted execution or de-optimize:** `getfenv()` / `setfenv()`, built-ins such as `math.asin()` with non-numeric arguments, arguments that do not match their annotated type, and breakpoints (which disable native execution of that function).
- **Limits:** 64K instructions per code block, 32K internal blocks per function, 1 million instructions per script, and a total native code size limit per game. Past the total limit, the remaining code runs non-natively. Run `debug.dumpcodesize()` in the Studio Command Bar (Server view) to see usage.

## Core Implementation

```luau
--!strict
--!native

export type SnapshotPacket = {
	entityId: number,
	posX: number,
	posY: number,
	posZ: number,
	yawDeg: number,
}

local PACKET_BYTES = 16
local OFFSET_ENTITY_ID = 0 -- u16
local OFFSET_POS_X = 2 -- f32
local OFFSET_POS_Y = 6 -- f32
local OFFSET_POS_Z = 10 -- f32
local OFFSET_YAW = 14 -- u16, quantized
local YAW_STEPS = 65536

local PacketCodec = {}

function PacketCodec.encode(packet: SnapshotPacket): buffer
	local id = packet.entityId
	-- Also rejects NaN. Clamping would silently point at another entity.
	assert(id >= 0 and id <= 65535 and id == math.floor(id), "entityId must be an integer in [0, 65535]")
	-- NaN and infinity convert to integers in a platform-specific way.
	assert(math.isfinite(packet.yawDeg), "yawDeg must be finite")

	local buf = buffer.create(PACKET_BYTES)
	buffer.writeu16(buf, OFFSET_ENTITY_ID, id)
	-- decode() rejects positions that are not finite as f32.
	buffer.writef32(buf, OFFSET_POS_X, packet.posX)
	buffer.writef32(buf, OFFSET_POS_Y, packet.posY)
	buffer.writef32(buf, OFFSET_POS_Z, packet.posZ)

	-- The final modulo wraps 360 degrees back to 0.
	local quantizedYaw = math.floor((packet.yawDeg % 360) / 360 * YAW_STEPS + 0.5) % YAW_STEPS
	buffer.writeu16(buf, OFFSET_YAW, quantizedYaw)
	return buf
end

-- `payload` is unknown because a client can send any type.
function PacketCodec.decode(payload: unknown): SnapshotPacket?
	if typeof(payload) ~= "buffer" or buffer.len(payload) ~= PACKET_BYTES then
		return nil
	end

	local posX = buffer.readf32(payload, OFFSET_POS_X)
	local posY = buffer.readf32(payload, OFFSET_POS_Y)
	local posZ = buffer.readf32(payload, OFFSET_POS_Z)
	-- Reject NaN or infinite floats from untrusted senders.
	if not (math.isfinite(posX) and math.isfinite(posY) and math.isfinite(posZ)) then
		return nil
	end

	return {
		entityId = buffer.readu16(payload, OFFSET_ENTITY_ID),
		posX = posX,
		posY = posY,
		posZ = posZ,
		yawDeg = buffer.readu16(payload, OFFSET_YAW) / YAW_STEPS * 360,
	}
end

return PacketCodec
```

## Common AI Anti-Patterns

- **Forgetting `NaN` / `inf` validation on decoded floats:** `buffer.readf32` can decode `NaN` or `math.huge` sent by exploiters, which defeats range checks (`<`, `>`, and `==` comparisons with `NaN` are always false) and should not be stored in data stores. Reject both with `math.isfinite(x)`.
- **Reading past `buffer.len(buf)`:** Always check the type and the exact or minimum byte length before reading dynamic-length packets.
- **Adding `--!native` everywhere blindly:** Increases compilation time (which can slow server startup) and memory, and uses up the game's native code limit, with little to gain on Instance/UI glue scripts.

## Audit Checklist

- [ ] Every `buffer.read*` on untrusted input checks `typeof(payload) == "buffer"` and `buffer.len(payload)` first.
- [ ] Decoded floats pass `math.isfinite` before use.
- [ ] Integers are validated against the target type's range before writing.
- [ ] `--!native` is isolated to pure numeric, vector, or buffer-heavy modules with strict type annotations.
- [ ] Byte offsets are defined via constants, with zero overlapping writes.

## Sources

- [Native code generation](https://create.roblox.com/docs/luau/native-code-gen) and [Luau attributes](https://luau.org/attributes/) (`@native`)
- [`buffer`](https://create.roblox.com/docs/reference/engine/libraries/buffer) and [Luau library](https://luau.org/library/) (out-of-range writes)
- [Client-server boundary](https://create.roblox.com/docs/scripting/security/client-server-boundary) (`NaN`, `math.isfinite`) and [remote events](https://create.roblox.com/docs/scripting/events/remote)
- [`UnreliableRemoteEvent`](https://create.roblox.com/docs/reference/engine/classes/UnreliableRemoteEvent) and [data store serialization](https://create.roblox.com/docs/cloud-services/data-stores/versioning-listing-and-caching)
