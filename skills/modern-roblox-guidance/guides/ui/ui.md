---
name: ui
description: Build responsive, cross-platform Roblox interfaces with ScreenInsets, UIFlexItem, UIDragDetector, TextChatService, and safe CanvasGroup usage.
category: ui
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - ScreenGui
  - ScreenGui.ScreenInsets
  - UIListLayout
  - UIFlexItem
  - UIDragDetector
  - TextChatService
  - CanvasGroup
tags:
  - ui
  - gui
  - responsive
  - safearea
  - flex
  - drag
  - slider
  - chat
  - textchatservice
  - canvasgroup
---

# Modern Roblox UI Discipline

## Baseline & Support

- **Status:** `live` across desktop, mobile, and console.
- **Related Guide:** Retrieve `ui-styling-sheets` for CSS-like theming with `StyleSheet`, `StyleRule`, `StyleDerive`, and `StyleLink`.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Removed (`DO NOT`) |
| :--- | :--- | :--- |
| Full-screen / notch-safe HUD | `ScreenGui.ScreenInsets` (`CoreUISafeInsets`, `DeviceSafeInsets`, `TopbarSafeInsets`, `None`) | Hardcoding `IgnoreGuiInset = true` with magic 36px top offsets |
| Responsive flex rows/columns | `UIListLayout` + child `UIFlexItem` (`FlexMode = Fill / Grow / Shrink`) | Recomputing `UDim2` pixel widths in Lua on every viewport resize |
| Draggable sliders, windows, dials | `UIDragDetector` (`DragStyle`, `BoundingUI`, `DragContinue`) | Manual `MouseButton1Down` + `UserInputService.InputChanged` math |
| In-experience chat & bubbles | `TextChatService` (`TextChannel`, `TextSource`, client-only `DisplayBubble`) | `LegacyChatService` & `DefaultChatSystemChatEvents` (removed!), `Chat:Chat()` (legacy/deprecated) |
| Group opacity / fade transitions | `CanvasGroup` (used sparingly for small panels) | Nesting full-screen `CanvasGroup`s (severe VRAM & resolution degradation!) |

- **MANDATORY:** Never target `LegacyChatService` or `DefaultChatSystemChatEvents` — Roblox removed legacy chat in favor of `TextChatService`. *(Note: `TextChatService:DisplayBubble()` is client-only; trigger server-driven NPC bubbles on clients via `RemoteEvent`.)*
- **MANDATORY:** Set `ScreenGui.ResetOnSpawn = false` for persistent HUDs, menus, and shops so UI state and connections are not destroyed on every character respawn.
- **DO:** Use `UIDragDetector` for interactive UI controls (volume sliders, movable panels) — it handles mouse, touch, and gamepad automatically.
- **DO:** Use `UIAspectRatioConstraint`, `UISizeConstraint`, and `UIFlexItem` so layouts adapt cleanly across 16:9 desktop, ultrawide, and notched phones.
- **DO NOT:** Nest `CanvasGroup` instances or wrap an entire 4K HUD in one `CanvasGroup`; each `CanvasGroup` allocates an offscreen render texture that blurs or drops rendering under memory pressure. Its descendants are only flattened when the ancestor `ScreenGui` (or other `LayerCollector`) uses `ZIndexBehavior = Sibling`.

## Core Implementation

```luau
--!strict
-- Responsive draggable volume slider using UIDragDetector + UIFlexItem + ScreenInsets.

local function createVolumeSlider(parent: Instance, onChanged: (number) -> ()): Frame
	local track = Instance.new("Frame")
	track.Name = "VolumeTrack"
	track.Size = UDim2.fromOffset(220, 24)
	track.BackgroundColor3 = Color3.fromRGB(40, 44, 52)

	local knob = Instance.new("Frame")
	knob.Name = "Knob"
	knob.Size = UDim2.fromOffset(24, 24)
	knob.BackgroundColor3 = Color3.fromRGB(240, 244, 248)
	knob.Parent = track

	local detector = Instance.new("UIDragDetector")
	detector.DragStyle = Enum.UIDragDetectorDragStyle.TranslateLine
	detector.DragAxis = Vector2.new(1, 0)
	detector.BoundingUI = track
	detector.BoundingBehavior = Enum.UIDragDetectorBoundingBehavior.EntireObject
	detector.Parent = knob

	detector.DragContinue:Connect(function()
		local usableWidth = math.max(1, track.AbsoluteSize.X - knob.AbsoluteSize.X)
		local normalized = math.clamp((knob.AbsolutePosition.X - track.AbsolutePosition.X) / usableWidth, 0, 1)
		onChanged(normalized)
	end)

	track.Parent = parent
	return track
end

return {
	createVolumeSlider = createVolumeSlider,
}
```

## Common AI Anti-Patterns

- **Using `MouseButton1Click` without gamepad/touch consideration:** Works for basic buttons, but use `GuiButton.Activated` so desktop clicks, mobile taps, and console gamepad selection all fire consistently.
- **Forgetting `ResetOnSpawn = false`:** Causes HUD controllers to lose references or duplicate listeners after the player dies once.
- **Wrapping full-screen UI inside `CanvasGroup`:** Causes blurry text on mobile and wastes GPU memory.

## Audit Checklist

- [ ] Buttons listen to `.Activated` instead of `.MouseButton1Click` for cross-platform parity.
- [ ] Persistent `ScreenGui`s set `ResetOnSpawn = false` and explicit `ScreenInsets`.
- [ ] Chat integrations use `TextChatService` exclusively (zero `LegacyChatService` references).
- [ ] Layouts use `UIListLayout` + `UIFlexItem` and `UIDragDetector` instead of manual resize/drag loops.
