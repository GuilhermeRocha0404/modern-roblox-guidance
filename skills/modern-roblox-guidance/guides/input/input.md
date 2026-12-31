---
name: input
description: Choose the right modern Roblox input mechanism across keyboard, mouse, gamepad, and touch (Input Action System, ProximityPrompt, UIDragDetector, or UserInputService).
category: input
kind: discipline
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - InputContext
  - InputAction
  - InputBinding
  - ProximityPrompt
  - UIDragDetector
  - UserInputService
  - UserInputService.PreferredInput
  - DragDetector
tags:
  - input
  - controls
  - keybind
  - gamepad
  - touch
  - mobile
  - cross-platform
  - proximityprompt
---

# Modern Roblox Input Architecture

## Baseline & Support

- **Status:** `live` across desktop, mobile, and console.
- **Related Guide:** Retrieve `input-action-system` for concrete `InputContext` / `InputAction` / `InputBinding` implementation and for all context rules (`Enabled`, `Priority`, `Sink`). This guide only picks the tool.
- **Future of the older APIs:** `ContextActionService:BindAction()` and its related binding methods aren't recommended for new work and are planned for deprecation. `UserInputService` is not being retired, but Roblox encourages moving action mapping and bindings from it to IAS.

## Decision Matrix (Pick the Native Primitive)

| Interaction Need | Modern Native Choice (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Gameplay actions (sprint, jump, attack, dodge, aim) | **Input Action System** (`InputContext`, `InputAction`, `InputBinding`) | Hardcoding `Enum.KeyCode` inside `UserInputService.InputBegan` or `ContextActionService` |
| World object interaction (open door, pick up item, talk to NPC) | `ProximityPrompt` | Custom distance polling loop + BillboardGui + manual key listener |
| Draggable UI (sliders, inventory drag, movable windows) | `UIDragDetector` | Manual `MouseButton1Down` + `InputChanged` screen math |
| Draggable 3D objects (doors, drawers) | `DragDetector` | Same manual math in world space |
| Camera/look delta | IAS binding with `KeyCode.MouseDelta` / `TouchDelta` | Reading `UserInputService` deltas for each device |
| Low-level device inspection (pointer lock, gamepad detection, raw mouse delta) | `UserInputService`: `MouseBehavior` (lock), `PreferredInput` (primary device, including gamepad), `GetLastInputType()` (exact last input type), `GetMouseDelta()` (`0` unless the mouse is locked) | `Player:GetMouse()`: a legacy object (its events such as `Button1Down` included), whose `KeyDown` / `KeyUp` events are also deprecated |

The `DO NOT` column is a *Recommendation*, except where an API is described as legacy or deprecated.

- *Recommendation:* Separate *action intent* ("Sprint", "PrimaryAttack", "OpenInventory") from *physical hardware keys* so keyboard, gamepad, and touch stay in sync without duplicating gameplay code.
- **DO:** In `UserInputService.InputBegan`, return early when the second parameter, `gameProcessedEvent`, is `true`: the engine already acted on that input (generally UI processing).
- *Recommendation:* In `InputEnded`, always clear held state, even when `gameProcessedEvent` is `true`; otherwise a key released over UI can stay "held". Clear it on `WindowFocusReleased` too, because `InputEnded` only fires while the Roblox window is in focus. The official sample ignores processed input in both events, but it only prints the input.
- **DO:** Group mutually exclusive control modes (e.g., `GameplayContext`, `VehicleContext`, `MenuContext`) into separate `InputContext` containers and toggle `.Enabled` (*Recommendation:* instead of maintaining boolean state flags). See `input-action-system` for when `Sink` fits better.
- **DO NOT:** Use `Player:GetMouse()` for new input code — `Mouse` is a legacy object superseded by newer input APIs, and its `KeyDown`/`KeyUp` events are deprecated. It still functions on touch and gamepad, but the docs point to other APIs for explicit cross-platform behavior.
- **DO NOT:** Use events like `UserInputService.InputBegan` in the core simulation of a Server Authority game; use IAS (see `server-authority`).
- **Key hints:** use `InputActionLabel` (Studio beta) or `InputAction.PreferredBinding`.
- **Many `ProximityPrompt`s:** `ProximityPromptService` handles the events of all prompts in one place.
- **DO:** Validate `DragDetector` events on the server as well (see `networking-security`).

## Core Implementation

```luau
--!strict
-- World interaction using native ProximityPrompt with server-side alive, distance, and rate validation.

local Players = game:GetService("Players")

-- Example values. The interval limits spam; it does not prove HoldDuration was respected (clients can bypass it).
local MIN_TRIGGER_INTERVAL = 0.5
local DISTANCE_TOLERANCE = 4

local function attachInteractPrompt(targetPart: BasePart, actionText: string, onTrigger: (Player) -> ()): ProximityPrompt
	local prompt = Instance.new("ProximityPrompt")
	prompt.ActionText = actionText
	prompt.ObjectText = targetPart.Name
	prompt.HoldDuration = 0.25
	prompt.MaxActivationDistance = 10
	-- Clients can change this property locally; check line of sight on the server if it matters.
	prompt.RequiresLineOfSight = true
	prompt.Parent = targetPart

	local lastTriggeredAt: { [Player]: number } = {}
	local removingConn = Players.PlayerRemoving:Connect(function(player: Player)
		lastTriggeredAt[player] = nil
	end)
	prompt.Destroying:Once(function()
		removingConn:Disconnect()
		table.clear(lastTriggeredAt)
	end)

	prompt.Triggered:Connect(function(player: Player)
		-- Clients can fire prompt events even when Enabled is false on the server.
		if not prompt.Enabled or player.Parent ~= Players then
			return
		end

		local now = os.clock()
		local prev = lastTriggeredAt[player]
		if prev ~= nil and (now - prev) < MIN_TRIGGER_INTERVAL then
			return
		end
		lastTriggeredAt[player] = now

		local character = player.Character
		local humanoid = if character then character:FindFirstChildOfClass("Humanoid") else nil
		local root = if character then character:FindFirstChild("HumanoidRootPart") else nil
		if humanoid == nil or humanoid.Health <= 0 or root == nil or not root:IsA("BasePart") then
			return
		end
		-- Extra check: Triggered already has a server-side distance check. "not (a <= b)" also rejects NaN.
		-- Anchor targetPart: an exploiter can take ownership of an unanchored part and move it to their character.
		local distance = (root.Position - targetPart.Position).Magnitude
		if not (distance <= prompt.MaxActivationDistance + DISTANCE_TOLERANCE) then
			return
		end
		onTrigger(player)
	end)

	return prompt
end

return {
	attachInteractPrompt = attachInteractPrompt,
}
```

## Common AI Anti-Patterns

- **Building keyboard-only controls:** Hardcoding `Enum.KeyCode.E` or `Enum.KeyCode.LeftShift` breaks mobile and console players.
- **Ignoring `gameProcessedEvent` in `UserInputService`:** Typing in chat or a focused `TextBox` can accidentally fire gameplay abilities bound to keys such as `E` or `Space`.
- **Trusting `ProximityPrompt.Triggered` blindly on the server:** Always verify player character existence, alive state, reasonable distance, `Enabled` (if you ever turn the prompt off), and trigger rate server-side.

## Audit Checklist

- [ ] Gameplay actions use Input Action System (`InputContext`/`InputAction`/`InputBinding`) instead of hardcoded keys or `Player:GetMouse()`.
- [ ] World interactions use `ProximityPrompt` with server-side validation, on anchored parts for critical actions.
- [ ] `InputEnded` handlers always clear held state, and so does `WindowFocusReleased` (*Recommendation*).
- [ ] UI dragging uses `UIDragDetector` (3D: `DragDetector`) instead of custom pointer loops.
- [ ] Every action supports keyboard/mouse, gamepad, and touch (or UI button binding).

## Sources

- [Input](https://create.roblox.com/docs/input), [Input Action System](https://create.roblox.com/docs/input/input-action-system), [mouse and keyboard](https://create.roblox.com/docs/input/mouse-and-keyboard), [cross-platform design](https://create.roblox.com/docs/projects/cross-platform)
- [`UserInputService`](https://create.roblox.com/docs/reference/engine/classes/UserInputService), [`ContextActionService`](https://create.roblox.com/docs/reference/engine/classes/ContextActionService), [`Mouse`](https://create.roblox.com/docs/reference/engine/classes/Mouse)
- [Proximity prompts](https://create.roblox.com/docs/ui/proximity-prompts), [UI drag detectors](https://create.roblox.com/docs/ui/ui-drag-detectors), [3D drag detectors](https://create.roblox.com/docs/ui/3D-drag-detectors)
- [Securing client-triggered instances](https://create.roblox.com/docs/scripting/security/client-server-boundary#securing-client-triggered-instances)
- [Server authority: input actions](https://create.roblox.com/docs/projects/server-authority#input-actions)
- [IAS client beta announcement](https://devforum.roblox.com/t/3890979) (plans for `UserInputService` and `ContextActionService`)
