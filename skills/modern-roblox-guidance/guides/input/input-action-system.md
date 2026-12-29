---
name: input-action-system
description: Map cross-platform keyboard, gamepad, and touch controls to abstract gameplay actions using InputContext, InputAction, and InputBinding.
category: input
kind: use-case
maturity: live
last-verified: 2026-12-29
roblox-apis:
  - InputContext
  - InputContext.Sink
  - InputAction
  - InputBinding
  - InputAction.Pressed
  - InputAction.Released
  - InputAction.StateChanged
  - InputAction.GetState
tags:
  - ias
  - input-action-system
  - inputcontext
  - inputaction
  - inputbinding
  - contextactionservice
  - keybind
  - controls
---

# Input Action System (IAS)

## Baseline & Support

- **Status:** `live` (**Full Release / GA**, June 2026; converted default player scripts and Input Action Manager also shipped in 2026).
- **Fallback Policy:** For legacy places that have not migrated default character scripts yet, keep existing `ContextActionService` wrappers isolated behind an adapter module so you can swap to IAS without touching gameplay systems.

## Modern Pattern vs. Legacy

| Concept | Input Action System (`DO`) | Legacy (`DO NOT`) |
| :--- | :--- | :--- |
| Control scheme grouping | `InputContext` (toggle `.Enabled`, `.Priority`, and `.Sink` for menus) | Manual `BindAction` / `UnbindAction` bookkeeping |
| Abstract gameplay intent | `InputAction` with typed `.Type` (`Bool`, `Direction1D`, `Direction2D`, `Direction3D`, `ViewportPosition`, `CFrame`) | String action names passed to `ContextActionService` |
| Hardware mapping | Multiple child `InputBinding` instances (Keyboard, Gamepad, `UIButton`) per `InputAction` | Separate `UserInputService` and mobile button scripts |
| Reading state | `action.Pressed`, `action.Released`, `action.StateChanged`, `action:GetState()` | Tracking custom `keysDown[KeyCode]` dictionaries |

- **MANDATORY:** Define one `InputContext` per gameplay mode (`GameplayContext`, `VehicleContext`, `MenuContext`), set `.Priority` cleanly, and set **`InputContext.Sink = true`** on higher-priority modal/menu contexts. `Sink = true` only stops bound inputs from being processed by `InputAction`s in contexts of **lower** `Priority`; contexts with the **same** `Priority` still receive the input.
- **DO:** For camera/look controls, bind `Enum.KeyCode.MouseDelta` and `Enum.KeyCode.TouchDelta` on an `InputBinding`. Both report values in **pixels**, so set `InputBinding.Scale` (the official tutorial uses `0.01`) to convert them to a usable range.
- **DO:** Attach at least a keyboard `InputBinding` and a gamepad `InputBinding` (plus a `UIButton` binding for touch where relevant) under each `InputAction`.
- **DO:** Read continuous input (`Direction1D` / `Direction2D`) via `action:GetState()` inside `PreRender` or `PreSimulation` and discrete edges via `action.Pressed` / `action.Released`.
- **DO NOT:** Hardcode hardware `KeyCode` checks inside gameplay logic when the action is already represented by an `InputAction`.

## Core Implementation

```luau
--!strict
-- Client script: build a cross-platform Sprint InputAction inside a Gameplay InputContext.

local Players = game:GetService("Players")

local localPlayer = Players.LocalPlayer
assert(localPlayer ~= nil, "Input Action System must run on the client")

local function createGameplayInputs(parent: Instance): (InputContext, InputAction)
	local context = Instance.new("InputContext")
	context.Name = "GameplayContext"
	context.Enabled = true
	context.Priority = 100
	context.Sink = false

	local sprintAction = Instance.new("InputAction")
	sprintAction.Name = "Sprint"
	sprintAction.Type = Enum.InputActionType.Bool
	sprintAction.Parent = context

	local keyboardBinding = Instance.new("InputBinding")
	keyboardBinding.Name = "KeyboardSprint"
	keyboardBinding.KeyCode = Enum.KeyCode.LeftShift
	keyboardBinding.Parent = sprintAction

	local gamepadBinding = Instance.new("InputBinding")
	gamepadBinding.Name = "GamepadSprint"
	gamepadBinding.KeyCode = Enum.KeyCode.ButtonL3
	gamepadBinding.Parent = sprintAction

	context.Parent = parent
	return context, sprintAction
end

local playerGui = localPlayer:WaitForChild("PlayerGui")
local gameplayContext, sprintAction = createGameplayInputs(playerGui)

local isSprinting = false

sprintAction.Pressed:Connect(function()
	isSprinting = true
end)

sprintAction.Released:Connect(function()
	isSprinting = false
end)

local function createMenuContext(parent: Instance): InputContext
	-- Higher Priority + Sink = true prevents bound inputs from falling through to GameplayContext.
	local menuContext = Instance.new("InputContext")
	menuContext.Name = "MenuContext"
	menuContext.Enabled = false
	menuContext.Priority = 200
	menuContext.Sink = true
	menuContext.Parent = parent
	return menuContext
end

local function setGameplayInputEnabled(enabled: boolean): ()
	gameplayContext.Enabled = enabled
	if not enabled then
		isSprinting = false
	end
end

return {
	isSprinting = function(): boolean
		return isSprinting
	end,
	createMenuContext = createMenuContext,
	setGameplayInputEnabled = setGameplayInputEnabled,
}
```

## Common AI Anti-Patterns

- **Creating `InputContext` on the server and mutating it per player:** `InputContext` evaluation is client-local; create or clone client input contexts locally (or store template definitions in `ReplicatedStorage` and enable/bind locally).
- **Forgetting to reset held state when disabling a context:** When switching to a menu (`context.Enabled = false`), clear local held flags (like `isSprinting = false`) so the character does not stay stuck sprinting.
- **Polling `UserInputService:IsKeyDown` alongside IAS:** Defeats rebinding and breaks gamepad/touch parity. Use `sprintAction:GetState()` instead.

## Audit Checklist

- [ ] Actions are grouped into logical `InputContext` instances with explicit `.Priority` (and `.Sink = true` on modal/menu contexts that must block gameplay controls).
- [ ] Every gameplay `InputAction` includes keyboard + gamepad (and touch `UIButton` if needed) `InputBinding`s.
- [ ] Held state resets cleanly whenever an `InputContext` is disabled.
- [ ] Zero raw `KeyCode` branching inside gameplay handlers.
