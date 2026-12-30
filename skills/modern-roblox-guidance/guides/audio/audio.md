---
name: audio
description: Choose between Roblox's modern node-based Audio API and legacy Sound instances, and structure clean audio routing and acoustic simulation.
category: audio
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - AudioPlayer
  - AudioEmitter
  - AudioListener
  - AudioDeviceOutput
  - AudioFader
  - Wire
  - SoundService
  - SoundService.DefaultListenerLocation
tags:
  - audio
  - sound
  - music
  - spatial
  - wire
  - acoustics
  - fader
---

# Modern Roblox Audio Discipline

## Baseline & Support

- **Status:** `live` across Roblox client and server.
- **Related Guide:** Retrieve `spatial-audio-graph` for full `AudioPlayer` → effects → `AudioEmitter` → `AudioListener` → `AudioDeviceOutput` routing code.

## Modern Pattern vs. Legacy

| Need | Modern Audio API (`DO`) | Legacy (`DO NOT` for new systems) |
| :--- | :--- | :--- |
| Sound playback & asset streaming | `AudioPlayer` routed through `Wire` | Standalone `Sound` with duplicated properties |
| Bus mixing & volume sliders (Master/SFX/Music) | `AudioFader` buses connected via `Wire` | `SoundGroup` hierarchies |
| 3D spatial sound & acoustic simulation | `AudioEmitter` (on part/attachment) + `AudioListener` (on Camera/Character) | `Sound` parented directly to a `BasePart` without modular routing |
| Audio effects (reverb, EQ, distortion, voice) | `AudioReverb`, `AudioEqualizer`, `AudioFilter`, `AudioChorus` wired in series/parallel | Legacy `SoundEffect` instances (`ReverbSoundEffect`, `EqualizerSoundEffect`) |

- **MANDATORY:** Every `AudioPlayer` needs a complete `Wire` path to an `AudioDeviceOutput` (directly for 2D/UI/music, or through `AudioEmitter` → `AudioListener` → `AudioDeviceOutput` for 3D spatial sound) — an unwired `AudioPlayer` plays completely silently!
- **DO:** Create centralized client-side `AudioFader` buses (`MusicBus`, `SfxBus`, `UiBus` → `MasterBus` → `AudioDeviceOutput`) so player settings sliders adjust volume cleanly in one place.
- **DO:** Set `SoundService.AcousticSimulationEnabled` when you want realistic room occlusion, diffraction, and reverb with `AudioEmitter` + `AudioListener`; the emitter's and listener's own `AcousticSimulationEnabled` must also be `true`.
- **DO NOT:** Create duplicate `AudioDeviceOutput` + `AudioListener` pairs for every sound effect — either rely on Roblox's built-in default listener (`SoundService.DefaultListenerLocation`) OR set `SoundService.DefaultListenerLocation = Enum.ListenerLocation.None` before creating **one** manual client `AudioListener` wired to **one** `AudioDeviceOutput` (leaving the default listener enabled while adding a manual one doubles 3D audio!).

## Core Implementation

```luau
--!strict
-- Client 2D audio bus setup: AudioPlayer -> UiBus (AudioFader) -> MasterBus -> AudioDeviceOutput.

local SoundService = game:GetService("SoundService")

export type AudioBuses = {
	master: AudioFader,
	ui: AudioFader,
	music: AudioFader,
	output: AudioDeviceOutput,
}

local function wireNodes(source: Instance, target: Instance, parent: Instance): Wire
	local wire = Instance.new("Wire")
	wire.SourceInstance = source
	wire.TargetInstance = target
	wire.Parent = parent
	return wire
end

local function createClientAudioBuses(): AudioBuses
	local root = Instance.new("Folder")
	root.Name = "ClientAudioGraph"

	local output = Instance.new("AudioDeviceOutput")
	output.Name = "DeviceOutput"
	output.Parent = root

	local master = Instance.new("AudioFader")
	master.Name = "MasterBus"
	master.Volume = 1
	master.Parent = root

	local uiBus = Instance.new("AudioFader")
	uiBus.Name = "UiBus"
	uiBus.Volume = 0.85
	uiBus.Parent = root

	local musicBus = Instance.new("AudioFader")
	musicBus.Name = "MusicBus"
	musicBus.Volume = 0.6
	musicBus.Parent = root

	wireNodes(master, output, master)
	wireNodes(uiBus, master, uiBus)
	wireNodes(musicBus, master, musicBus)

	root.Parent = SoundService

	return {
		master = master,
		ui = uiBus,
		music = musicBus,
		output = output,
	}
end

return {
	createClientAudioBuses = createClientAudioBuses,
	wireNodes = wireNodes,
}
```

## Common AI Anti-Patterns

- **Calling `audioPlayer:Play()` without wiring it to `AudioDeviceOutput`:** Produces zero sound and zero error messages.
- **Spawning a new `AudioListener` and `AudioDeviceOutput` per sound:** Causes doubled/clipping audio and memory leaks. Keep a single listener/output pair per client.
- **Destroying an `AudioPlayer` immediately after `:Play()`:** Cuts off the sound instantaneously; listen to `audioPlayer.Ended:Once(...)` before destroying one-shot nodes.

## Audit Checklist

- [ ] Client initializes a single `AudioDeviceOutput` + `AudioFader` bus hierarchy.
- [ ] Every `AudioPlayer` is wired to either a 2D bus (`AudioFader`) or a 3D `AudioEmitter`.
- [ ] One-shot `AudioPlayer` and `Wire` nodes clean up cleanly on `Ended`.
- [ ] No new systems mix legacy `SoundGroup` / `SoundEffect` graphs with the modern Audio API.
