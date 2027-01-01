---
name: spatial-audio-graph
description: Build 3D spatialized audio and dynamic effect graphs using AudioPlayer, AudioEmitter, AudioListener, AudioDeviceOutput, AudioReverb, and Wire.
category: audio
kind: use-case
maturity: live
last-verified: 2027-01-01
roblox-apis:
  - AudioPlayer
  - AudioPlayer.Play
  - AudioPlayer.Ended
  - AudioPlayer.Volume
  - AudioEmitter
  - AudioEmitter.DistanceAttenuationMode
  - AudioEmitter.SetDistanceAttenuation
  - AudioListener
  - AudioListener.PositionInstance
  - AudioDeviceOutput
  - AudioReverb
  - AudioFader
  - Wire
  - SoundService.DefaultListenerLocation
tags:
  - spatial-audio
  - audioemitter
  - audiolistener
  - audioplayer
  - audioreverb
  - wire
  - 3d-sound
  - occlusion
---

# 3D Spatial Audio Graphs

## Baseline & Support

- **Status:** `live` across Roblox client and server. The helpers below run on the client.
- **Architecture:** `AudioPlayer` (source) → optional FX (`AudioReverb` / `AudioEqualizer` / `AudioFader`) → `AudioEmitter` (3D speaker parented to `BasePart` or `Attachment`) ⟶ 3D space ⟶ `AudioListener` (virtual mic on `CurrentCamera` or character) → optional FX or bus (applies to everything the listener hears) → `AudioDeviceOutput`.
- **Studio setup:** 3D sound needs a listener. Set `SoundService.DefaultListenerLocation` in the Properties window; its write access is limited to plugins and Open Cloud, so don't assign it from game scripts. `Camera` or `Character` make the engine create the listener. `None` is for the manual listener below. For `Default`, the docs only describe a listener for the default voice setup with the audio API, so don't rely on it otherwise.
- **Related Guide:** Retrieve `audio` for the client buses, occlusion and other acoustic simulation, and asset permissions (an asset the experience can't use is not audible).

## Modern Pattern vs. Legacy

| Step | Modern Audio Graph (`DO`) | Legacy (`DO NOT` for new systems; discouraged, not deprecated) |
| :--- | :--- | :--- |
| 3D sound emitter | `AudioEmitter` parented to a `BasePart` or `Attachment` with custom distance attenuation | Legacy `Sound` parented to a Part |
| Listener placement | Single client `AudioListener` following `workspace.CurrentCamera`, wired to a bus or `AudioDeviceOutput` | `SoundService:SetListener()` / `ListenerType` (camera by default), which only affect `Sound` |
| Shared interaction groups | Set the same `AudioInteractionGroup` on emitters and the listeners that should hear them. *Recommendation:* use it for radio or team channels | Manually muting dozens of `Sound`s in a loop |
| One-shot 3D SFX | Create `AudioPlayer` + `Wire` + `AudioEmitter` and clean them up. *Recommendation:* reuse an emitter for repeated sounds | Leaving destroyed/stopped `Sound` instances piled inside `Workspace` |

- **MANDATORY:** Give every `AudioEmitter` a 3D position: parent it to an `Attachment`, `Camera`, or `PVInstance` (such as a `BasePart` or `Model`), or set `PositionType` to `Enum.EmitterPositionType.Instance` and point `PositionInstance` at one. An emitter parented to a `Folder` with the default `PositionType` (`Parent`) is silent. `AudioListener` follows the same rule.
- **MANDATORY:** Use the engine's listener (`Camera` or `Character`) or a manual one (`None`), never both in the same `AudioInteractionGroup`: both hear the same emitters and both are heard, so 3D audio doubles. For a second listener from default voice chat, see `audio`.
- **DO:** Connect `audioPlayer.Ended:Once(...)` to destroy temporary one-shot `AudioPlayer` / `AudioEmitter` nodes. *Recommendation:* also provide an explicit stop/cleanup path plus a timeout and parent teardown. `AudioPlayer.Ended` does **not** fire if the audio is stopped before playback completes or if `Looping` is `true`, and the docs don't say whether it fires when an asset fails to load. For early stops the reference suggests `audioPlayer:GetPropertyChangedSignal("IsPlaying")`, but the 2D audio tutorial reports that it did not fire on `true` → `false`, so don't rely on it alone.
- **DO:** Expect stream-out: an `AudioPlayer` under a 3D object stops when that object streams out, and the object is parented to `nil`, not destroyed, so `Destroying` does not fire. For ambient audio that must persist, parent the emitter to a persistent model or a non-streaming container.
- **DO:** Configure `AudioEmitter.DistanceAttenuationMode` (`Enum.DistanceAttenuationMode.Inverse`, `InverseTapered`, `Linear`, `LinearSquared`, or `Custom`; default `Custom`). The non-`Custom` modes use `DistanceAttenuationBounds` (min/max distance, default 4 to 10000 studs) and ignore the custom curve; `AudioEmitter:SetDistanceAttenuation(curve)` applies only in `Custom` mode, which uses an inverse rolloff when no curve is set (the reference also calls it the inverse-square law).
  - `Inverse` is `minDistance / distance`. `InverseTapered` follows it but tapers to silence at the maximum distance.
  - `curve` maps distance to volume, for example `{ [0] = 1, [20] = 0.8, [40] = 0.4, [80] = 0 }`: distances ≥ 0, volumes 0–1, up to 400 pairs, linear in between. Past the last point its volume continues forever, so end the curve at `0` if the sound must go silent.
- **DO:** Give an emitter with a non-empty `AudioInteractionGroup` a manual listener in that group: the engine's listener is created with the empty group. Each listener has one group, so hearing both the default group and a channel takes one listener per group.
- **DO NOT:** Re-create `AudioListener` every time `workspace.CurrentCamera` changes without cleaning up the previous listener and output. *Recommendation:* keep one listener outside the camera and update its `PositionInstance`, as below.
- **DO NOT:** Rely on `AutoPlay` for replicated players: it does not apply to an `AudioPlayer` generated through replication. Call `Play()`.

## Core Implementation

```luau
--!strict
-- Client helpers: one AudioListener that follows the current camera, plus one-shot 3D SFX.
-- Studio setup first: set SoundService.DefaultListenerLocation to None in the Properties window.

local SoundService = game:GetService("SoundService")
local Workspace = game:GetService("Workspace")

local activeListener: AudioListener? = nil
local activeWire: Wire? = nil

local function wireNodes(source: Instance, target: Instance, parent: Instance): Wire
	local wire = Instance.new("Wire")
	wire.SourceInstance = source
	wire.TargetInstance = target
	wire.Parent = parent
	return wire
end

-- target: a bus such as createClientAudioBuses().sfx from the audio guide, or the client's AudioDeviceOutput.
-- Calling it again rewires the existing listener to the new target, or rebuilds a destroyed one.
local function startCameraListener(target: AudioFader | AudioDeviceOutput): AudioListener
	if activeListener and activeWire and activeListener.Parent and activeWire.Parent then
		activeWire.TargetInstance = target
		return activeListener
	end
	if activeListener then
		activeListener:Destroy()
	end

	-- The listener lives outside the camera, so replacing the camera does not destroy it.
	local listener = Instance.new("AudioListener")
	listener.Name = "MainAudioListener"
	listener.PositionType = Enum.ListenerPositionType.Instance
	listener.PositionInstance = Workspace.CurrentCamera
	activeListener = listener
	activeWire = wireNodes(listener, target, listener)
	listener.Parent = SoundService

	local cameraConnection = Workspace:GetPropertyChangedSignal("CurrentCamera"):Connect(function()
		listener.PositionInstance = Workspace.CurrentCamera
	end)
	listener.Destroying:Once(function()
		cameraConnection:Disconnect()
	end)
	return listener
end

-- maxDuration: seconds from this call until forced cleanup, for when Ended does not or may not fire (stop,
-- failed load, stream-out). It includes the time the asset takes to load, so use the clip length plus a
-- loading margin; too short cuts the sound off. Errors unless it is positive and finite.
-- Returns a cleanup function that stops the sound early and is safe to call more than once.
local function playSpatialOneShot(targetPart: BasePart, assetId: string, volume: number, maxDuration: number): () -> ()
	assert(maxDuration > 0 and maxDuration < math.huge, "maxDuration must be a positive, finite number")

	local emitter = Instance.new("AudioEmitter")
	emitter.Name = "OneShotEmitter"

	local player = Instance.new("AudioPlayer")
	player.Asset = assetId
	player.Volume = volume
	player.Parent = emitter

	-- To add an effect, parent it to the emitter and wire it in between:
	-- wireNodes(player, reverb, emitter); wireNodes(reverb, emitter, emitter)
	wireNodes(player, emitter, emitter)
	emitter.Parent = targetPart

	local connections: { RBXScriptConnection } = {}
	local timeoutThread: thread? = nil
	local cleaned = false

	local function stopAndCleanup(): ()
		if cleaned then
			return
		end
		cleaned = true
		for _, connection in connections do
			connection:Disconnect()
		end
		-- When the timeout itself runs this, its thread is not suspended and must not be cancelled.
		if timeoutThread and coroutine.status(timeoutThread) == "suspended" then
			task.cancel(timeoutThread)
		end
		player:Stop()
		emitter:Destroy()
	end

	-- Ended does NOT fire on manual :Stop(); callers interrupting early call the returned function.
	table.insert(connections, player.Ended:Once(stopAndCleanup))
	table.insert(connections, targetPart.Destroying:Once(stopAndCleanup))
	timeoutThread = task.delay(maxDuration, stopAndCleanup)

	player:Play()
	return stopAndCleanup
end

return {
	startCameraListener = startCameraListener,
	playSpatialOneShot = playSpatialOneShot,
}
```

## Common AI Anti-Patterns

- **Assigning `audioPlayer.Looped = true` instead of `audioPlayer.Looping = true`:** On `AudioPlayer`, `.Looped` is an `RBXScriptSignal` event (not a boolean!); the boolean property is `.Looping`.
- **Assigning `audioPlayer.AssetId = "..."` or `audioPlayer.SoundId = "..."`:** `AudioPlayer.AssetId` is deprecated and `SoundId` is legacy `Sound` only; set `audioPlayer.Asset = "rbxassetid://..."` (or `AudioContent`).
- **Parenting `AudioEmitter` to `ReplicatedStorage` or `Folder`:** With the default `PositionType` (`Parent`), the emitter is silent unless its direct parent is an `Attachment`, `Camera`, or `PVInstance`.
- **Connecting `targetPart.Destroying` per sound without disconnecting it:** On a long-lived part, every finished sound leaves one more connection holding its instances.
- **Giving the 3D listener its own `AudioDeviceOutput` next to the client buses:** The Master slider then does not affect 3D sound. *Recommendation:* wire the listener to a bus.

## Audit Checklist

- [ ] Uses `AudioPlayer.Asset` (or `AudioContent`) and `AudioPlayer.Looping` (not `SoundId`, deprecated `AssetId`, or `Looped = true`).
- [ ] `AudioEmitter` is parented directly to an `Attachment`, `Camera`, or `PVInstance` (e.g. a `BasePart`), or uses `PositionInstance`.
- [ ] Client maintains one `AudioListener` per interaction group it needs to hear, wired to an `AudioDeviceOutput` (*Recommendation:* through a bus) (`DefaultListenerLocation` set to `None` in Studio whenever using a manual listener).
- [ ] Temporary SFX nodes clean up on `player.Ended:Once(...)` AND (*Recommendation*) on early stop/teardown and timeout (since `Ended` does not fire on `:Stop()`), and disconnect what they connected.

## Sources

- [Audio objects](https://create.roblox.com/docs/audio/objects), [audio effects](https://create.roblox.com/docs/audio/effects), [Add 3D audio](https://create.roblox.com/docs/tutorials/use-case-tutorials/audio/add-3D-audio), [Add 2D audio](https://create.roblox.com/docs/tutorials/use-case-tutorials/audio/add-2D-audio) (`IsPlaying` caveat)
- [`AudioEmitter`](https://create.roblox.com/docs/reference/engine/classes/AudioEmitter), [`AudioListener`](https://create.roblox.com/docs/reference/engine/classes/AudioListener), [`AudioPlayer`](https://create.roblox.com/docs/reference/engine/classes/AudioPlayer), [`AudioDeviceOutput`](https://create.roblox.com/docs/reference/engine/classes/AudioDeviceOutput), [`SoundService`](https://create.roblox.com/docs/reference/engine/classes/SoundService), [`Workspace.CurrentCamera`](https://create.roblox.com/docs/reference/engine/classes/Workspace#CurrentCamera)
- [`DistanceAttenuationMode`](https://create.roblox.com/docs/reference/engine/enums/DistanceAttenuationMode), [`ListenerLocation`](https://create.roblox.com/docs/reference/engine/enums/ListenerLocation), [`SecurityCapability`](https://create.roblox.com/docs/reference/engine/enums/SecurityCapability) (`PluginOrOpenCloud`)
- [Instance streaming](https://create.roblox.com/docs/workspace/streaming), [streaming techniques](https://create.roblox.com/docs/workspace/streaming/techniques)
