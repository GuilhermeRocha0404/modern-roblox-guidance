---
name: spatial-audio-graph
description: Build 3D spatialized audio and dynamic effect graphs using AudioPlayer, AudioEmitter, AudioListener, AudioDeviceOutput, AudioReverb, and Wire.
category: audio
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - AudioPlayer
  - AudioPlayer.Play
  - AudioPlayer.Ended
  - AudioEmitter
  - AudioEmitter.DistanceAttenuationMode
  - AudioListener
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

- **Status:** `live` across Roblox clients and Studio.
- **Architecture:** `AudioPlayer` (source) → optional FX (`AudioReverb` / `AudioEqualizer` / `AudioFader`) → `AudioEmitter` (3D speaker parented to `BasePart` or `Attachment`) ⟶ 3D space ⟶ `AudioListener` (virtual mic on `CurrentCamera` or character) → `AudioDeviceOutput`.

## Modern Pattern vs. Legacy

| Step | Modern Audio Graph (`DO`) | Legacy (`DO NOT`) |
| :--- | :--- | :--- |
| 3D sound emitter | `AudioEmitter` parented to a `BasePart` or `Attachment` with custom distance attenuation | Legacy `Sound` parented to a Part |
| Listener placement | Single client `AudioListener` on `workspace.CurrentCamera` wired to `AudioDeviceOutput` | Implicit undocumented camera hearing with no routing control |
| Shared interaction groups | Set `AudioInteractionGroup` on emitters/listeners for radio/team/underwater channels | Manually muting dozens of `Sound`s in a loop |
| One-shot 3D SFX | Create `AudioPlayer` + `Wire` into a reusable `AudioEmitter` (or clean up on `Ended`) | Leaving destroyed/stopped `Sound` instances piled inside `Workspace` |

- **MANDATORY:** Parent `AudioEmitter` to a `BasePart`, `Attachment`, or `Camera` — an `AudioEmitter` parented to a `Folder` has no 3D world position!
- **MANDATORY:** Either rely on Roblox's automatic default listener (`SoundService.DefaultListenerLocation`) or explicitly set `SoundService.DefaultListenerLocation = Enum.ListenerLocation.None` before creating a manual `AudioListener` → `AudioDeviceOutput` graph (otherwise both listeners run simultaneously and double 3D audio).
- **DO:** Connect `audioPlayer.Ended:Once(...)` **and** provide an explicit stop/cleanup path (plus timeout/parent teardown) when destroying temporary one-shot `AudioPlayer` / `AudioEmitter` nodes — `AudioPlayer.Ended` does **not** fire if the audio is stopped before playback completes (observe `audioPlayer:GetPropertyChangedSignal("IsPlaying")` for that).
- **DO:** Configure `AudioEmitter.DistanceAttenuationMode` (`Enum.DistanceAttenuationMode.Inverse`, `InverseTapered`, `Linear`, `LinearSquared`, or `Custom`; default `Custom`). The non-`Custom` modes use `DistanceAttenuationBounds` (min/max distance) and ignore the custom curve; `AudioEmitter:SetDistanceAttenuation(curve)` applies only in `Custom` mode, which uses an inverse rolloff when no curve is set.
- **DO NOT:** Re-create `AudioListener` every time `workspace.CurrentCamera` changes without cleaning up the previous listener.

## Core Implementation

```luau
--!strict
-- Client helper: initialize a single Camera AudioListener and play one-shot 3D SFX through AudioEmitter.

local SoundService = game:GetService("SoundService")

local function attachCameraListener(camera: Camera): (AudioListener, AudioDeviceOutput)
	-- Disable the engine's auto-created default listener so manual routing never doubles 3D audio.
	SoundService.DefaultListenerLocation = Enum.ListenerLocation.None

	local existing = camera:FindFirstChild("MainAudioListener")
	if existing ~= nil and existing:IsA("AudioListener") then
		local out = SoundService:FindFirstChild("SpatialDeviceOutput")
		if out ~= nil and out:IsA("AudioDeviceOutput") then
			return existing, out
		end
	end

	local output = Instance.new("AudioDeviceOutput")
	output.Name = "SpatialDeviceOutput"
	output.Parent = SoundService

	local listener = Instance.new("AudioListener")
	listener.Name = "MainAudioListener"
	listener.Parent = camera

	local wire = Instance.new("Wire")
	wire.SourceInstance = listener
	wire.TargetInstance = output
	wire.Parent = listener

	return listener, output
end

local function playSpatialOneShot(targetPart: BasePart, assetId: string, volume: number): (AudioPlayer, () -> ())
	local emitter = Instance.new("AudioEmitter")
	emitter.Name = "OneShotEmitter"
	emitter.Parent = targetPart

	local fader = Instance.new("AudioFader")
	fader.Volume = volume
	fader.Parent = emitter

	local player = Instance.new("AudioPlayer")
	player.Asset = assetId
	player.Looping = false
	player.Parent = emitter

	local wireToFader = Instance.new("Wire")
	wireToFader.SourceInstance = player
	wireToFader.TargetInstance = fader
	wireToFader.Parent = emitter

	local wireToEmitter = Instance.new("Wire")
	wireToEmitter.SourceInstance = fader
	wireToEmitter.TargetInstance = emitter
	wireToEmitter.Parent = emitter

	local cleaned = false
	local function stopAndCleanup(): ()
		if cleaned then
			return
		end
		cleaned = true
		player:Stop()
		emitter:Destroy()
	end

	-- Ended does NOT fire on manual :Stop(); callers interrupting early call stopAndCleanup().
	player.Ended:Once(stopAndCleanup)
	targetPart.Destroying:Once(stopAndCleanup)

	player:Play()
	return player, stopAndCleanup
end

return {
	attachCameraListener = attachCameraListener,
	playSpatialOneShot = playSpatialOneShot,
}
```

## Common AI Anti-Patterns

- **Assigning `audioPlayer.Looped = true` instead of `audioPlayer.Looping = true`:** On `AudioPlayer`, `.Looped` is an `RBXScriptSignal` event (not a boolean!); the boolean property is `.Looping`.
- **Assigning `audioPlayer.AssetId = "..."` or `audioPlayer.SoundId = "..."`:** `AudioPlayer.AssetId` is deprecated and `SoundId` is legacy `Sound` only; set `audioPlayer.Asset = "rbxassetid://..."` (or `AudioContent`).
- **Parenting `AudioEmitter` to `ReplicatedStorage` or `Folder`:** With the default `PositionType` (`Parent`), the emitter is silent unless its direct parent is an `Attachment`, `Camera`, or `PVInstance`.

## Audit Checklist

- [ ] Uses `AudioPlayer.Asset` (or `AudioContent`) and `AudioPlayer.Looping` (not `SoundId`, deprecated `AssetId`, or `Looped = true`).
- [ ] `AudioEmitter` is parented directly to an `Attachment`, `Camera`, or `PVInstance` (e.g. a `BasePart`).
- [ ] Client maintains a single `AudioListener` → `AudioDeviceOutput` path (`SoundService.DefaultListenerLocation = Enum.ListenerLocation.None` whenever using a manual listener).
- [ ] Temporary SFX nodes clean up on `player.Ended:Once(...)` AND on early stop/teardown (since `Ended` does not fire on `:Stop()`).
