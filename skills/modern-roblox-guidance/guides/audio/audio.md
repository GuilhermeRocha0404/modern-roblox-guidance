---
name: audio
description: Choose between Roblox's modern node-based Audio API and legacy Sound instances, and structure clean audio routing and acoustic simulation.
category: audio
kind: discipline
maturity: live
last-verified: 2027-01-01
roblox-apis:
  - AudioPlayer
  - AudioPlayer.Ended
  - AudioEmitter
  - AudioListener
  - AudioDeviceOutput
  - AudioFader
  - Wire
  - Wire.Connected
  - SoundService
  - SoundService.DefaultListenerLocation
  - SoundService.AcousticSimulationEnabled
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
- **Legacy status:** `Sound`, `SoundGroup`, and `SoundEffect` are discouraged, not deprecated. Use the Audio API for new audio and keep working `Sound` code unless asked to migrate it, but `Sound` gets no acoustic simulation.
- **Related Guide:** Retrieve `spatial-audio-graph` for full `AudioPlayer` → effects → `AudioEmitter` → `AudioListener` → `AudioDeviceOutput` routing code.

## Modern Pattern vs. Legacy

| Need | Modern Audio API (`DO`) | Legacy (`DO NOT` for new systems) |
| :--- | :--- | :--- |
| Sound playback & asset streaming | `AudioPlayer` routed through `Wire`; one player can feed many emitters | Standalone `Sound`, duplicated for each speaker |
| Bus mixing & volume sliders (Master/SFX/Music) | `AudioFader` buses connected via `Wire` | `SoundGroup` hierarchies |
| 3D spatial sound & acoustic simulation | `AudioEmitter` (on a part, attachment, or other parent with a world position) + `AudioListener` (on Camera/Character) | `Sound` parented directly to a `BasePart` without modular routing |
| Audio effects (reverb, EQ, distortion, chorus) | `AudioReverb`, `AudioEqualizer`, `AudioFilter`, `AudioDistortion`, `AudioChorus` wired in series/parallel; the order changes the result | Legacy `SoundEffect` instances (`ReverbSoundEffect`, `EqualizerSoundEffect`) |
| Voice | `AudioDeviceInput`, with `VoiceChatService.UseAudioApi` set to `Enabled` in Studio (not writable from game scripts) | Voice without audio objects to route or control |

- **MANDATORY:** Every `AudioPlayer` needs a complete `Wire` path to an `AudioDeviceOutput` (directly for 2D/UI/music, or through `AudioEmitter` → `AudioListener` → `AudioDeviceOutput` for 3D spatial sound) — an unwired `AudioPlayer` is not heard. To debug a path, check each `Wire.Connected`: it is `false` when an instance or pin is missing or the wiring forms a cycle.
- **DO:** *Recommendation:* create centralized client-side `AudioFader` buses (`MusicBus`, `SfxBus`, `UiBus` → `MasterBus` → `AudioDeviceOutput`) so player settings sliders adjust volume cleanly in one place.
- **DO:** Set `SoundService.AcousticSimulationEnabled` (default `false`) when you want occlusion, diffraction, and reverb with `AudioEmitter` + `AudioListener`; the emitter's and listener's own `AcousticSimulationEnabled` must also be `true` (their default).
- **MANDATORY:** 3D sound needs a listener. Choose one with `SoundService.DefaultListenerLocation` in Studio's Properties window; its write access is limited to plugins and Open Cloud, so don't assign it from game scripts:
  - `Camera` or `Character`: the engine creates the `AudioListener`, its `Wire`, and an `AudioDeviceOutput`. That listener is wired straight to the output, so your `MasterBus` does not control 3D sound.
  - `None`: create **one** client `AudioListener` yourself. *Recommendation:* wire it to `SfxBus` so the Master and SFX sliders also cover 3D sound (see `spatial-audio-graph`).
  - `Default` (the default value): the docs only describe a listener for the default voice setup with the audio API. Don't rely on it otherwise; pick one of the values above.
- **DO NOT:** Create an `AudioDeviceOutput` + `AudioListener` pair for every sound effect, or add a manual listener while the engine's own listener exists: listeners in the same `AudioInteractionGroup` hear the same emitters, and every listener wired to an output is heard, so 3D audio doubles.
- **Default voice:** With `UseAudioApi` set to `Enabled`, the default voice setup also creates an `AudioListener` on the camera. The docs don't say whether `None` suppresses it, so check for a second listener when combining voice with a manual one. Turning off `VoiceChatService.EnableDefaultVoice` in Studio disables that setup.
- **Server vs. client:** `AudioPlayer:Play()` and `Stop()` replicate from server to client. An `AudioDeviceOutput` with no `Player` set is heard by everyone; the buses below are created on the client, one set per player. Under Server Authority, don't trigger sounds inside `BindToSimulation` (see `server-authority`).
- **Asset permissions:** A restricted audio asset is not audible at runtime until the experience has permission to use it; the Output window shows a clickable error. Audio you import starts out usable only by you.

## Core Implementation

```luau
--!strict
-- Client audio buses: UiBus / MusicBus / SfxBus (AudioFader) -> MasterBus -> one AudioDeviceOutput.
-- 2D: wire an AudioPlayer to a bus. 3D: wire the client's AudioListener to SfxBus (see spatial-audio-graph).

local SoundService = game:GetService("SoundService")

export type AudioBuses = {
	master: AudioFader,
	ui: AudioFader,
	music: AudioFader,
	sfx: AudioFader,
	output: AudioDeviceOutput,
}

local activeRoot: Folder? = nil
local activeBuses: AudioBuses? = nil

local function wireNodes(source: Instance, target: Instance, parent: Instance): Wire
	local wire = Instance.new("Wire")
	wire.SourceInstance = source
	wire.TargetInstance = target
	wire.Parent = parent
	return wire
end

local function createBus(name: string, volume: number, target: Instance, parent: Instance): AudioFader
	local bus = Instance.new("AudioFader")
	bus.Name = name
	bus.Volume = volume
	wireNodes(bus, target, bus)
	bus.Parent = parent
	return bus
end

local function isComplete(buses: AudioBuses): boolean
	local nodes: { Instance } = { buses.output, buses.master, buses.ui, buses.music, buses.sfx }
	for _, node in nodes do
		if not node:IsDescendantOf(SoundService) then
			return false
		end
	end
	return true
end

-- Safe to call again: returns the existing buses, or rebuilds them if any was destroyed.
-- After a rebuild, rewire 2D players and the 3D listener to the new buses and reapply saved volumes.
local function createClientAudioBuses(): AudioBuses
	if activeBuses and isComplete(activeBuses) then
		return activeBuses
	end
	if activeRoot then
		activeRoot:Destroy()
	end

	local root = Instance.new("Folder")
	root.Name = "ClientAudioGraph"

	local output = Instance.new("AudioDeviceOutput")
	output.Name = "DeviceOutput"
	output.Parent = root

	local master = createBus("MasterBus", 1, output, root)
	local buses: AudioBuses = {
		master = master,
		ui = createBus("UiBus", 0.85, master, root),
		music = createBus("MusicBus", 0.6, master, root),
		sfx = createBus("SfxBus", 1, master, root),
		output = output,
	}

	root.Parent = SoundService
	activeRoot = root
	activeBuses = buses
	return buses
end

return {
	createClientAudioBuses = createClientAudioBuses,
	wireNodes = wireNodes,
}
```

## Common AI Anti-Patterns

- **Calling `audioPlayer:Play()` without wiring it to `AudioDeviceOutput`:** Nothing is heard.
- **Spawning a new `AudioListener` and `AudioDeviceOutput` per sound:** The same emitter is heard once per listener, and the extra nodes pile up unless you destroy them. *Recommendation:* keep a single listener/output pair per client.
- **Destroying an `AudioPlayer` immediately after `:Play()`:** The player is gone before playback completes. Destroy one-shot nodes when it does complete, with `audioPlayer.Ended:Once(...)`.
- **Cleaning up only on `Ended`:** It does not fire when `Looping` is `true` or when the audio is stopped early, and destroying the player disconnects its handlers. *Recommendation:* add a timeout and an explicit cleanup path (see `spatial-audio-graph`).
- **Synchronizing players with `SoundService:GetMixerTime()`:** It starts at an arbitrary value and can differ between machines. Use it only to schedule `Play(atTime)` / `Stop(atTime)` on one client.

## Audit Checklist

- [ ] *Recommendation:* client scripts create a single `AudioDeviceOutput` + `AudioFader` bus hierarchy; with `None`, the manual 3D listener feeds it.
- [ ] `DefaultListenerLocation` is set in Studio: `Camera`/`Character`, or `None` with one manual listener.
- [ ] Every `AudioPlayer` is wired to either a 2D bus (`AudioFader`), an `AudioDeviceOutput`, or a 3D `AudioEmitter`.
- [ ] One-shot `AudioPlayer` and `Wire` nodes clean up on `Ended`. *Recommendation:* also on early stop, teardown, and timeout.
- [ ] *Recommendation:* no new systems mix legacy `SoundGroup` / `SoundEffect` graphs with the modern Audio API.

## Sources

- [Audio](https://create.roblox.com/docs/audio), [audio objects](https://create.roblox.com/docs/audio/objects), [audio effects](https://create.roblox.com/docs/audio/effects), [audio assets](https://create.roblox.com/docs/audio/assets), [Add 2D audio](https://create.roblox.com/docs/tutorials/use-case-tutorials/audio/add-2D-audio)
- [`SoundService`](https://create.roblox.com/docs/reference/engine/classes/SoundService), [`ListenerLocation`](https://create.roblox.com/docs/reference/engine/enums/ListenerLocation), [`AudioPlayer`](https://create.roblox.com/docs/reference/engine/classes/AudioPlayer), [`AudioDeviceOutput`](https://create.roblox.com/docs/reference/engine/classes/AudioDeviceOutput), [`AudioFader`](https://create.roblox.com/docs/reference/engine/classes/AudioFader), [`Wire`](https://create.roblox.com/docs/reference/engine/classes/Wire), [`VoiceChatService`](https://create.roblox.com/docs/reference/engine/classes/VoiceChatService)
- [`SecurityCapability`](https://create.roblox.com/docs/reference/engine/enums/SecurityCapability) (`PluginOrOpenCloud`) and the [official API dump](https://setup.rbxcdn.com/version-0f7d2691d8c34f57-Full-API-Dump.json) (write access and default values, Studio 0.751)
- [Asset privacy](https://create.roblox.com/docs/projects/assets/privacy), [Roblox best-practices index](https://github.com/Roblox/creator-docs/blob/main/content/en-us/best-practices/best-practices.json) (`audio-api` entry: status of `Sound`)
