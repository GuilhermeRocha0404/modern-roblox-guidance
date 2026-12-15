---
name: input
description: Choose the right modern Roblox input mechanism across keyboard, mouse, gamepad, and touch (Input Action System, ProximityPrompt, UIDragDetector, or UserInputService).
category: input
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - InputContext
  - InputAction
  - InputBinding
  - ProximityPrompt
  - UIDragDetector
  - UserInputService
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
- **Related Guide:** Retrieve `input-action-system` for concrete `InputContext` / `InputAction` / `InputBinding` implementation.

## Decision Matrix (Pick the Native Primitive)

| Interaction Need | Modern Native Choice (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Gameplay actions (sprint, jump, attack, dodge, aim) | **Input Action System** (`InputContext`, `InputAction`, `InputBinding`) | Hardcoding `Enum.KeyCode` inside `UserInputService.InputBegan` or `ContextActionService` |
| World object interaction (open door, pick up item, talk to NPC) | `ProximityPrompt` | Custom distance polling loop + BillboardGui + manual key listener |
| Draggable UI (sliders, inventory drag, movable windows) | `UIDragDetector` | Manual `MouseButton1Down` + `InputChanged` screen math |
| Low-level device inspection (pointer lock, gamepad detection, raw mouse delta) | `UserInputService` (`GetLastInputType`, `MouseBehavior`) | `Player:GetMouse()` (`Mouse.KeyDown`, `Mouse.Button1Down` are legacy) |

- **MANDATORY:** Separate *action intent* ("Sprint", "PrimaryAttack", "OpenInventory") from *physical hardware keys* so keyboard, gamepad, and touch stay in sync without duplicating gameplay code.
- **MANDATORY:** On `UserInputService.InputBegan` / `InputEnded`, always respect the second parameter `gameProcessedEvent` — ignore inputs already consumed by chat or focused `TextBox`es.
- **DO:** Group mutually exclusive control modes (e.g., `GameplayContext`, `VehicleContext`, `MenuContext`) into separate `InputContext` containers and toggle `.Enabled` instead of maintaining brittle boolean state flags.
- **DO NOT:** Use `Player:GetMouse()` for new input code — it lacks gamepad/touch parity and uses deprecated events (`KeyDown`/`KeyUp`).

## Core Implementation

```luau
--!strict
-- World interaction using native ProximityPrompt with server-side alive, distance, and rate validation.

local Players = game:GetService("Players")

local MIN_TRIGGER_INTERVAL = 0.5

local function attachInteractPrompt(targetPart: BasePart, actionText: string, onTrigger: (Player) -> ()): ProximityPrompt
	local prompt = Instance.new("ProximityPrompt")
	prompt.ActionText = actionText
	prompt.ObjectText = targetPart.Name
	prompt.HoldDuration = 0.25
	prompt.MaxActivationDistance = 10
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
		if player.Parent ~= Players then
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
		-- Server sanity check against remote trigger exploits.
		if (root.Position - targetPart.Position).Magnitude > prompt.MaxActivationDistance + 4 then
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

- **Building keyboard-only controls:** Hardcoding `Enum.KeyCode.E` or `Enum.KeyCode.LeftShift` breaks mobile and console players (over half of Roblox's audience).
- **Ignoring `gameProcessedEvent` in `UserInputService`:** Pressing `E` or `Space` while typing in chat accidentally fires gameplay abilities.
- **Trusting `ProximityPrompt.Triggered` blindly on the server:** Always verify player character existence, alive state, and reasonable distance server-side.

## Audit Checklist

- [ ] Gameplay actions use Input Action System (`InputContext`/`InputAction`/`InputBinding`) instead of hardcoded keys or `Player:GetMouse()`.
- [ ] World interactions use `ProximityPrompt` with server-side validation.
- [ ] UI dragging uses `UIDragDetector` instead of custom pointer loops.
- [ ] Every action supports keyboard/mouse, gamepad, and touch (or UI button binding).
