---
name: buffers-and-native-codegen
description: Pack compact binary payloads with the Luau buffer library and apply --!native selectively to CPU-bound numeric hot paths.
category: luau
kind: use-case
maturity: live
last-verified: 2026-12-15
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

- **Status:** `live` (`buffer` on client and server; `--!native` executes natively on **Roblox servers, Studio, and Android clients**, falling back transparently to the Luau VM on Windows, macOS, iOS, and console clients).
- **Rule of Thumb:** Profile with the MicroProfiler before adding `--!native`. Use `buffer` for compact network payloads, voxel grids, and binary serialization.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Compact network/voxel data | `buffer.create(bytes)` + `buffer.writeu16` / `buffer.writef32` | Sending nested dictionary tables with string keys over remotes |
| CPU-bound math loops | `--!native` (or `@native` per function) on pure numeric/buffer functions | Slapping `--!native` on every script including UI/Instance glue code |
| Fixed-size binary arrays | Typed offsets into a single `buffer` | Thousands of small `{ x = ..., y = ... }` Luau tables |

- **MANDATORY:** Validate `buffer.len(buf)` on the server before calling any `buffer.read*` offset on client-supplied buffers — out-of-bounds reads throw runtime errors.
- **DO:** Prefer the per-function `@native` attribute (when targeting a single hot function) or a dedicated pure-math `--!native` module rather than marking entire gameplay scripts `--!native`.
- **DO:** Annotate numeric parameters and locals (`number`, `vector`, `buffer`) in `--!native` functions so the native compiler emits unboxed machine instructions.
- **DO NOT:** Put `--!native` on scripts dominated by Roblox API calls (`Instance.new`, `Raycast`, property reads) or dynamic polymorphism — VM-to-native transitions can make them *slower* and increase memory footprint.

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

local PACKET_BYTES = 16 -- u16 entityId + 3x f32 position + u16 quantized yaw

local PacketCodec = {}

function PacketCodec.encode(packet: SnapshotPacket): buffer
	local buf = buffer.create(PACKET_BYTES)
	buffer.writeu16(buf, 0, math.clamp(math.floor(packet.entityId), 0, 65535))
	buffer.writef32(buf, 2, packet.posX)
	buffer.writef32(buf, 6, packet.posY)
	buffer.writef32(buf, 10, packet.posZ)

	local normalizedYaw = ((packet.yawDeg % 360) + 360) % 360
	local quantizedYaw = math.floor((normalizedYaw / 360) * 65535 + 0.5)
	buffer.writeu16(buf, 14, quantizedYaw)
	return buf
end

function PacketCodec.decode(buf: buffer): SnapshotPacket?
	if buffer.len(buf) ~= PACKET_BYTES then
		return nil
	end

	local posX = buffer.readf32(buf, 2)
	local posY = buffer.readf32(buf, 6)
	local posZ = buffer.readf32(buf, 10)
	-- Reject NaN or infinite floats from untrusted senders.
	if posX ~= posX or posY ~= posY or posZ ~= posZ then
		return nil
	end
	if math.abs(posX) == math.huge or math.abs(posY) == math.huge or math.abs(posZ) == math.huge then
		return nil
	end

	return {
		entityId = buffer.readu16(buf, 0),
		posX = posX,
		posY = posY,
		posZ = posZ,
		yawDeg = (buffer.readu16(buf, 14) / 65535) * 360,
	}
end

return PacketCodec
```

## Common AI Anti-Patterns

- **Forgetting `NaN` / `inf` validation on decoded floats:** `buffer.readf32` can decode `NaN` or `math.huge` sent by exploiters, silently poisoning physics or DataStores (`x ~= x` catches `NaN`).
- **Reading past `buffer.len(buf)`:** Always assert exact or minimum byte length before reading dynamic-length packets.
- **Adding `--!native` everywhere blindly:** Increases compilation time and code memory with zero benefit on Instance/UI glue scripts.

## Audit Checklist

- [ ] Every `buffer.read*` on untrusted input checks `buffer.len(buf)` first.
- [ ] Decoded floats check for `NaN` (`x ~= x`) and infinity before use.
- [ ] `--!native` is isolated to pure numeric, vector, or buffer-heavy modules with strict type annotations.
- [ ] Byte offsets are defined via constants, with zero overlapping writes.
