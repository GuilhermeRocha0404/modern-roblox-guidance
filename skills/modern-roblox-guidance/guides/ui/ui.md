---
name: ui
description: Build responsive, accessible, cross-platform Roblox interfaces with ScreenInsets, UIFlexItem, AutomaticSize, UIDragDetector, TextChatService, and safe CanvasGroup usage.
category: ui
kind: discipline
maturity: live
last-verified: 2027-01-01
roblox-apis:
  - ScreenGui
  - ScreenGui.ScreenInsets
  - UIListLayout
  - UIFlexItem
  - UIDragDetector
  - TextChatService
  - CanvasGroup
  - GuiService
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
  - accessibility
---

# Modern Roblox UI Discipline

## Baseline & Support

- **Status:** `live`. The drag input works on desktop, mobile, and console inputs (`UIDragDetector` is fully released since December 3, 2025).
- **Related Guides:** Retrieve `ui-styling-sheets` for CSS-like theming with `StyleSheet`, `StyleRule`, `StyleDerive`, and `StyleLink`, and `input-action-system` for on-screen buttons that trigger gameplay actions.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Full-screen / notch-safe HUD | `ScreenGui.ScreenInsets`, one value per kind of content (see below) | `IgnoreGuiInset = true` plus hardcoded top bar offsets in pixels |
| Responsive flex rows/columns | `UIListLayout` + child `UIFlexItem` (`FlexMode = Fill / Grow / Shrink / Custom`), or `HorizontalFlex` / `VerticalFlex` to flex every item equally | Recomputing `UDim2` pixel widths in Luau on every viewport resize |
| Content-sized elements | `AutomaticSize` (`ScrollingFrame`: `AutomaticCanvasSize`) | Measuring text and resizing by script |
| Draggable sliders, windows, dials | `UIDragDetector` (`DragStyle`, `BoundingUI`, `DragContinue`) | Manual `MouseButton1Down` + `UserInputService.InputChanged` math |
| In-experience chat & bubbles | `TextChatService` (`TextChannel`, `TextSource`, client-only `DisplayBubble`) | The deprecated legacy chat: `Enum.ChatVersion.LegacyChatService`, the `Chat` service (including `Chat:Chat()`), and old code that looks for `DefaultChatSystemChatEvents` (*Recommendation*) |
| Group opacity / fade transitions | `CanvasGroup` (*Recommendation:* sparingly, for small panels) | Permanent full-screen or nested `CanvasGroup`s |

The `DO NOT` column is a *Recommendation*, except where an API is described as deprecated.

### Screen insets

- **`CoreUISafeInsets`** (default): clear of the top bar buttons and device cutouts. Use it for interactive or important UI.
- **`TopbarSafeInsets`**: the free space inside the top bar, between its controls and the right edge of the device safe area. Its size changes at runtime.
- **`DeviceSafeInsets`**: clear of device cutouts only; the Roblox top bar can still cover the UI. `IgnoreGuiInset = true` just switches `CoreUISafeInsets` to this value.
- **`None`**: **not** notch-safe. Use it only for non-interactive content such as background images.
- To measure instead of guessing, use `GuiService:GetInsetArea()` (a `Rect` **relative to the `CoreUISafeInsets` area**, so its corner can be negative) or `GuiService.TopbarInset` (listen for changes).

### Rules

- **MANDATORY:** Do not build on legacy chat. Roblox deprecated it, set April 30, 2025 for its removal, and started auto-migrating experiences to `TextChatService` in May 2025. New experiences can only use `TextChatService`, and all player-to-player chat must go through it.
- **DO:** Split chat code by side. `DisplayBubble()`, `TextChannel:SendAsync()`, `DisplaySystemMessage()` (not filtered automatically), `OnIncomingMessage`, `OnBubbleAdded`, and `OnChatWindowAdded` are client-only; `ShouldDeliverCallback` belongs on the server. Chat callbacks must not yield. *Recommendation:* trigger server-driven NPC bubbles on clients via `RemoteEvent`.
- **Platform-integrated chat:** opt-in today, **required for all games starting in May 2027**. With it on, custom chat windows must use `TextChannelWindow`, chat commands must use `TextChatCommand`, preset phrases must use Quick Words instead of `SendAsync()`, and message text reads as `""` in code. Design new chat for it now.
- **MANDATORY:** For persistent HUDs, menus, and shops, set `ScreenGui.ResetOnSpawn = false` **and** keep the `ScreenGui` a **direct** child of `StarterGui`. Inside a `Folder` it is still destroyed and cloned again on every respawn, along with its UI state and connections.
- **DO:** Use `UIDragDetector` for interactive UI controls (volume sliders, movable panels); it makes the object draggable with all inputs (mouse, touch, gamepad). Its events usually belong in client code. In Studio it does not work while the Select, Move, Scale, or Rotate tool (or certain plugins and the UI editor tools) is active.
- **Dragging inside layouts:** a `UIListLayout` overrides or influences the `Position` of its items. *Recommendation:* do not make a direct item draggable; drag a child of the item, as the slider below does.
- *Recommendation:* Combine `UIAspectRatioConstraint`, `UISizeConstraint`, and `UIFlexItem` so layouts adapt across 16:9 desktop, ultrawide, and notched phones. Size and aspect ratio constraints **override** the layout. Flex has a slight performance cost, so apply it where it has a purpose.
- **`AutomaticSize`:** `Size` becomes the **minimum** size, and the element grows with its content, including larger text preferences.
- **`CanvasGroup` facts:** it renders descendants to a texture that uses extra memory. Quality and total memory are limited by the client's `QualityLevel`; over the cap it renders as a **blank** texture. Keep its size static, because a new size needs a new texture. It always clips descendants. They are only flattened when the ancestor `ScreenGui` (or other `LayerCollector`) uses `ZIndexBehavior = Sibling`.
- *Recommendation:* Do not nest `CanvasGroup`s or keep an entire HUD in one. A full-screen `CanvasGroup` is fine for a short fade; the official reduced-motion sample uses one.
- **Several screens:** use one `ScreenGui` per screen, layered with `DisplayOrder`. With `Enabled = false` it does not render, process input, or update.

### Accessibility

Players set these preferences in the Roblox settings, and the UI should respect each one. Read them from `GuiService` and listen with `GetPropertyChangedSignal()`.

- **`PreferredTextSize`:** the engine scales text by itself, but **not** text with `TextScaled`, and never beyond a `UITextSizeConstraint`. Leave room with `AutomaticSize` or `TextWrapped`.
- **`PreferredTransparency`:** multiply each element's original `BackgroundTransparency` by it (`0` means fully opaque).
- **`ReducedMotionEnabled`:** set tween time to `0`, or replace movement with a fade. For style transitions, see `ui-styling-sheets`.
- Use enough contrast between text and background, and never convey something only by color or only by sound.

## Core Implementation

```luau
--!strict
-- Client only. Responsive volume slider: UIFlexItem sizes the track, UIDragDetector moves the knob.
-- Parent it to a container inside a ScreenGui. Each call creates a new slider; destroy the old one first.
-- onChanged runs many times per drag (apply the volume); onCommitted runs once when it ends (save or send it).

local KNOB_SCALE = 0.1 -- Knob width as a fraction of the track, so the value survives a resize.
local MAX_KNOB_SCALE = 1 - KNOB_SCALE

local function createVolumeSlider(
	parent: GuiObject,
	labelText: string,
	initialValue: number,
	onChanged: (number) -> (),
	onCommitted: (number) -> ()
): Frame
	local row = Instance.new("Frame")
	row.Name = "VolumeRow"
	row.Size = UDim2.new(1, 0, 0, 24)
	row.AutomaticSize = Enum.AutomaticSize.Y -- Grows with the player's preferred text size.
	row.BackgroundTransparency = 1

	local layout = Instance.new("UIListLayout")
	layout.FillDirection = Enum.FillDirection.Horizontal
	layout.VerticalAlignment = Enum.VerticalAlignment.Center
	layout.SortOrder = Enum.SortOrder.LayoutOrder
	layout.Padding = UDim.new(0, 8)
	layout.Parent = row

	local label = Instance.new("TextLabel")
	label.Name = "Label"
	label.Text = labelText
	label.TextColor3 = Color3.fromRGB(240, 244, 248)
	label.BackgroundColor3 = Color3.fromRGB(40, 44, 52)
	label.Size = UDim2.new(0.4, 0, 0, 24) -- Fixed share, so long or large text never squeezes out the track.
	label.AutomaticSize = Enum.AutomaticSize.Y
	label.TextWrapped = true
	label.LayoutOrder = 1
	label.Parent = row

	local track = Instance.new("Frame")
	track.Name = "VolumeTrack"
	track.Size = UDim2.fromOffset(0, 24)
	track.BackgroundColor3 = Color3.fromRGB(40, 44, 52)
	track.LayoutOrder = 2
	track.Parent = row

	local flex = Instance.new("UIFlexItem")
	flex.FlexMode = Enum.UIFlexMode.Fill -- Takes the width the label leaves free.
	flex.Parent = track

	-- NaN fails every comparison, so math.clamp would let it through.
	local startValue = if initialValue == initialValue then math.clamp(initialValue, 0, 1) else 0

	local knob = Instance.new("Frame")
	knob.Name = "Knob"
	knob.Size = UDim2.fromScale(KNOB_SCALE, 1)
	knob.Position = UDim2.fromScale(startValue * MAX_KNOB_SCALE, 0)
	knob.BackgroundColor3 = Color3.fromRGB(240, 244, 248)
	knob.Parent = track

	local detector = Instance.new("UIDragDetector")
	detector.DragStyle = Enum.UIDragDetectorDragStyle.TranslateLine
	detector.DragAxis = Vector2.new(1, 0)
	detector.ResponseStyle = Enum.UIDragDetectorResponseStyle.Scale -- The default, Offset, keeps pixels.
	detector.BoundingUI = track
	detector.BoundingBehavior = Enum.UIDragDetectorBoundingBehavior.EntireObject
	detector.Parent = knob

	local lastValue = startValue
	local function readValue(): number
		local value = knob.Position.X.Scale / MAX_KNOB_SCALE
		if math.isfinite(value) then
			lastValue = math.clamp(value, 0, 1)
		end
		return lastValue
	end
	detector.DragContinue:Connect(function()
		onChanged(readValue())
	end)
	detector.DragEnd:Connect(function()
		local value = readValue()
		onChanged(value)
		onCommitted(value)
	end)

	row.Parent = parent
	return row
end

return {
	createVolumeSlider = createVolumeSlider,
}
```

*Recommendation:* save the value or send it to the server in `onCommitted`, not on every `onChanged`.

## Common AI Anti-Patterns

- **Using `MouseButton1Click` without gamepad/touch consideration:** it is documented only for mouse clicks. Use `GuiButton.Activated`, which fires for desktop clicks, mobile taps, and console gamepad selection; `SecondaryActivated` covers right-click and long press.
- **Forgetting `ResetOnSpawn = false`, or putting the `ScreenGui` in a folder:** the UI is destroyed and cloned again on every respawn. Code outside it keeps references to the destroyed copy, and adds duplicate listeners if it reconnects to long-lived objects without disconnecting.
- **Wrapping full-screen UI inside a permanent `CanvasGroup`:** uses texture memory, and can lower quality or render blank over the client's memory cap.

## Audit Checklist

- [ ] UI buttons listen to `.Activated` instead of `.MouseButton1Click`. On-screen buttons for gameplay actions bind through `InputBinding.UIButton` (see `input-action-system`).
- [ ] Persistent `ScreenGui`s set `ResetOnSpawn = false`, are direct children of `StarterGui`, and set explicit `ScreenInsets` (`None` only for non-interactive content).
- [ ] Chat integrations use `TextChatService` exclusively (zero `LegacyChatService` references).
- [ ] Layouts use `UIListLayout` + `UIFlexItem` and `UIDragDetector` instead of manual resize/drag loops.
- [ ] Text size, transparency, and reduced motion preferences are respected.

## Sources

- [On-screen containers](https://create.roblox.com/docs/ui/on-screen-containers), [list and flex layouts](https://create.roblox.com/docs/ui/list-flex-layouts), [size modifiers](https://create.roblox.com/docs/ui/size-modifiers), [UI drag detectors](https://create.roblox.com/docs/ui/ui-drag-detectors), [buttons](https://create.roblox.com/docs/ui/buttons), [UI animation](https://create.roblox.com/docs/ui/animation), [accessibility](https://create.roblox.com/docs/production/publishing/accessibility)
- [Text chat](https://create.roblox.com/docs/chat/in-experience-text-chat), [bubble chat](https://create.roblox.com/docs/chat/bubble-chat), [platform-integrated chat](https://create.roblox.com/docs/chat/platform-integrated-chat), [chat guidelines](https://create.roblox.com/docs/chat/guidelines)
- Classes: [`ScreenGui`](https://create.roblox.com/docs/reference/engine/classes/ScreenGui), [`CanvasGroup`](https://create.roblox.com/docs/reference/engine/classes/CanvasGroup), [`GuiButton`](https://create.roblox.com/docs/reference/engine/classes/GuiButton), [`GuiService`](https://create.roblox.com/docs/reference/engine/classes/GuiService), [`TextChatService`](https://create.roblox.com/docs/reference/engine/classes/TextChatService), [`Chat`](https://create.roblox.com/docs/reference/engine/classes/Chat)
- Announcements: [legacy chat removal](https://devforum.roblox.com/t/3237100), [legacy chat auto-migration](https://devforum.roblox.com/t/3376880), [`UIDragDetector` release](https://devforum.roblox.com/t/3109263)
