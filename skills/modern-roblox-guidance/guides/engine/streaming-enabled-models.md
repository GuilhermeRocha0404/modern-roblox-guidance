---
name: streaming-enabled-models
description: Write StreamingEnabled-safe client code using ModelStreamingMode (Atomic, Persistent, PersistentPerPlayer) and streaming lifecycle events.
category: engine
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Workspace.StreamingEnabled
  - Model.ModelStreamingMode
  - Model.AddPersistentPlayer
  - Model.RemovePersistentPlayer
  - CollectionService.GetInstanceAddedSignal
  - CollectionService.GetInstanceRemovedSignal
  - Player.RequestStreamAroundAsync
tags:
  - streaming
  - streamingenabled
  - atomic
  - persistent
  - waitforchild
  - replication
  - memory
---

# StreamingEnabled-Safe Models & Client Code

## Baseline & Support

- **Status:** `live` (`Workspace.StreamingEnabled` is enabled by default in new Roblox places and required for Server Authority).
- **Rule of Thumb:** Assume ANY `Workspace` instance can stream in late or stream out at any moment on the client unless its ancestor model is explicitly marked `Persistent`.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Interactive prop / vehicle / NPC model | `Model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic` | Scattering `WaitForChild()` chains across every child part |
| Critical global landmark/hub | `Model.ModelStreamingMode = Enum.ModelStreamingMode.Persistent` (sparingly) | Disabling `StreamingEnabled` for the entire game |
| Player-specific persistent object (owned vehicle/plot) | `ModelStreamingMode.PersistentPerPlayer` + `model:AddPersistentPlayer(player)` | Marking every player's plot `Persistent` for all players |
| Teleporting a player across the map | `player:RequestStreamAroundAsync(targetPos)` before placing character | Teleporting into unloaded void and falling through the floor |
| Client scripts discovering world objects | `CollectionService:GetInstanceAddedSignal` + `GetInstanceRemovedSignal` | Indexing `workspace.Map.Shop.Door` at startup |

- **MANDATORY:** Never index deep `workspace.*` hierarchies directly on client startup; bind to `CollectionService` added/removed signals so objects initialize when streamed in and clean up when streamed out.
- **DO:** Use `Enum.ModelStreamingMode.Atomic` for logical gameplay models (chests, turrets, doors, vehicles) so all descendants arrive together and scripts do not suffer partial-load `nil` crashes.
- **DO:** Reserve `Persistent` strictly for small, always-referenced global structures — persistent models never stream out and permanently consume client RAM.
- **DO NOT:** Pass an `Instance` living in `Workspace` over a `RemoteEvent` to a client and assume it is non-`nil` on arrival — if the region is streamed out, Roblox delivers `nil`. Pass a stable ID or ensure `PersistentPerPlayer` / `RequestStreamAroundAsync` first.

## Core Implementation

```luau
--!strict
-- Server helper: safely prepare a player-owned vehicle and stream the destination before teleporting.

local function assignOwnedVehicle(player: Player, vehicleModel: Model, spawnPosition: Vector3): ()
	vehicleModel.ModelStreamingMode = Enum.ModelStreamingMode.PersistentPerPlayer
	vehicleModel:AddPersistentPlayer(player)

	-- Pre-stream geometry around the destination before moving the player's character.
	-- Note: RequestStreamAroundAsync resumes silently on timeout (ok stays true);
	-- pcall only guards against invocation errors and does not guarantee full load.
	local ok, err = pcall(function()
		player:RequestStreamAroundAsync(spawnPosition, 5)
	end)
	if not ok then
		warn(`RequestStreamAroundAsync failed for {player.Name}: {tostring(err)}`)
	end

	vehicleModel:PivotTo(CFrame.new(spawnPosition))
end

local function releaseOwnedVehicle(player: Player, vehicleModel: Model): ()
	vehicleModel:RemovePersistentPlayer(player)
end

return {
	assignOwnedVehicle = assignOwnedVehicle,
	releaseOwnedVehicle = releaseOwnedVehicle,
}
```

## Common AI Anti-Patterns

- **Infinite `WaitForChild()` hangs on streamed-out objects:** Calling `workspace:WaitForChild("BossArena")` without a timeout or streaming awareness hangs client scripts forever when the player spawns far away.
- **Leaking client state on stream-out:** When an `Atomic` model streams out, `GetInstanceRemovedSignal` fires — if the client keeps strong references in a table, memory leaks and duplicate connections stack up on re-entry.
- **Marking the entire map `Persistent`:** Defeats `StreamingEnabled`, spikes mobile RAM, and causes crashes on low-end devices.

## Audit Checklist

- [ ] Client code uses `CollectionService` added/removed hooks instead of startup `workspace.*` indexing.
- [ ] Logical interactive models use `ModelStreamingMode.Atomic`.
- [ ] `Persistent` is restricted to minimal global objects; player-owned objects use `PersistentPerPlayer`.
- [ ] Long-distance teleports call `player:RequestStreamAroundAsync(position)` before moving characters.
