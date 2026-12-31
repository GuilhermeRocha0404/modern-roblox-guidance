---
name: input-action-system
description: Map cross-platform keyboard, gamepad, and touch controls to abstract gameplay actions using InputContext, InputAction, and InputBinding.
category: input
kind: use-case
maturity: live
last-verified: 2026-12-31
roblox-apis:
  - InputContext
  - InputContext.Sink
  - InputAction
  - InputBinding
  - InputBinding.UIButton
  - InputBinding.Fire
  - InputAction.Pressed
  - InputAction.Released
  - InputAction.StateChanged
  - InputAction.GetState
  - InputAction.PreferredBinding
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

- **Status:** `live` (**Full Release / GA**, June 2026). The default player scripts converted to IAS (June 2026) and the Input Action Manager editor (October 2026) also shipped in 2026.
- **Default player scripts:** `Workspace.PlayerScriptsUseInputActionSystem` switches Roblox's built-in player scripts to IAS. Your own actions can use IAS either way, but Server Authority requires it enabled, and the official tutorial recommends setting it to `Enabled`. Check its value in Studio; `Default` follows the engine-wide rollout, so it doesn't tell you the state. Don't assume a default: the [June 11, 2026 announcement](https://devforum.roblox.com/t/4678416) starts with `Disabled` (opt-in), plans `Enabled` by default for early 2027, and plans to remove the property in mid 2027, while the current docs page already calls `Enabled` the default. With the old player scripts, actions bound to `Thumbstick1`, `ButtonA`, `ButtonR2`, or Shift may be sunk by the default character controls.
- **Fallback Policy:** `ContextActionService:BindAction()` and its related binding methods aren't recommended for new work and are planned for deprecation. *Recommendation:* keep them only where the code already relies on them, and isolate those existing wrappers behind an adapter module so you can swap to IAS without touching gameplay systems.

## Modern Pattern vs. Legacy

| Concept | Input Action System (`DO`) | Legacy (`DO NOT`) |
| :--- | :--- | :--- |
| Control scheme grouping | `InputContext` (toggle `.Enabled`; set `.Priority` and `.Sink`) | Manual `BindAction` / `UnbindAction` bookkeeping |
| Abstract gameplay intent | `InputAction` with typed `.Type` (`Bool`, `Direction1D`, `Direction2D`, `Direction3D`, `ViewportPosition`) | String action names passed to `ContextActionService` |
| Hardware mapping | Multiple child `InputBinding` instances (Keyboard, Gamepad, `UIButton`) per `InputAction` | Separate `UserInputService` and mobile button scripts |
| Reading state | `action.Pressed`, `action.Released` (both `Bool` only), `action.StateChanged`, `action:GetState()` | Tracking custom `keysDown[KeyCode]` dictionaries |

The `DO NOT` column is a *Recommendation*.

`Enum.InputActionType` also has a `CFrame` item in the API, but the documentation doesn't describe it; don't rely on it.

### Contexts: `Enabled` or `Sink`

- *Recommendation:* define one `InputContext` per gameplay mode (`GameplayContext`, `VehicleContext`, `MenuContext`). Nested contexts have no effect, and an action with no `InputContext` ancestor goes to a default context.
- **To turn a whole mode off** (e.g. your gameplay actions while a menu is open), set that context's `Enabled = false`. This affects only the actions in that context; Roblox's default movement and camera controls are separate. If a key is held at that moment, a final "end" signal fires for its action.
- **To block only specific inputs**, set `Sink = true` on a context with higher `Priority`. It consumes only the `KeyCode`s bound **in that context**: a sinking menu context with no bindings blocks nothing. Contexts with **lower** `Priority` don't receive those inputs; contexts with the **same** `Priority` still do.
- The official tutorial uses `Priority = 2000` so a context sinks its inputs before the default `PlayerScripts` contexts process them.

### Where contexts live

- **Without Server Authority:** keep them in a `Folder` named `Inputs` in `ReplicatedStorage` (the documented recommendation) and toggle them from client code.
- **With Server Authority** (`Workspace.AuthorityMode = Server`): each `InputContext` must be a descendant of its `Player`. One documented approach is a server script that clones the `Inputs` folder into each `Player`. Inputs are sent to the server, and `BindToSimulation` callbacks read the actions on both client and server; sanity-check the values. See the `server-authority` guide.

### Actions and bindings

- **DO:** Give each `InputAction` a keyboard/mouse, a gamepad, **and** a touch `InputBinding` (for `Bool` actions, touch usually through `UIButton`, which only connects to boolean actions). The Input Action Manager (Studio: **Window > Input > Input Action Manager**) warns about missing and duplicate bindings.
- **DO:** Use a separate `InputBinding` per source. If one binding has both a `KeyCode` and a `UIButton` (or composite directions), only the `KeyCode` is used.
- **DO:** For camera/look controls, bind `Enum.KeyCode.MouseDelta` and `Enum.KeyCode.TouchDelta` in a `Direction2D` action. Both return a velocity in **pixels per second**, so set `InputBinding.Scale` (the official tutorial uses `0.01`) to convert them to a usable range, and multiply by delta time.
- **DO:** Poll continuous input (`Direction1D` / `Direction2D`) with `action:GetState()` each frame and multiply by delta time: `StateChanged` fires once per change, so a thumbstick held at a fixed angle fires only once. *Recommendation:* poll in `PreRender` or `PreSimulation` (under Server Authority, in `BindToSimulation`). Use `action.Pressed` / `action.Released` for discrete edges; under Server Authority, read the action in `BindToSimulation` and compare it with the previous frame's input stored in an attribute.
- **DO:** Trigger input from code with `InputBinding:Fire(state)` on a binding whose `Type` is `Enum.InputBindingType.Scriptable`; `InputAction:Fire()` is deprecated. It errors on `Automatic` bindings and is silently ignored if the action or its context is disabled.
- **DO:** Show the current key with `InputAction.PreferredBinding`, or with the no-code `InputActionLabel` (still a Studio beta).
- **DO NOT** (*Recommendation*): hardcode hardware `KeyCode` checks inside gameplay logic when the action is already represented by an `InputAction`.
- Tuning (thresholds, modifiers, `ClampMagnitudeToOne`, `ResponseCurve`): see [`InputBinding`](https://create.roblox.com/docs/reference/engine/classes/InputBinding).

## Core Implementation

```luau
--!strict
-- ModuleScript required by a client script: cross-platform Sprint action plus a menu that suspends it.
-- Keep it in ReplicatedStorage, not in a ScreenGui that resets on spawn (each copy would create its contexts again).
-- For places without Server Authority; with it, contexts must live under each Player (see above).

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

assert(RunService:IsClient(), "This input module must run on the client")

-- Folder created in Studio.
local inputsFolder = ReplicatedStorage:WaitForChild("Inputs")

local function createContext(name: string, priority: number, sink: boolean, enabled: boolean): InputContext
	local context = Instance.new("InputContext")
	context.Name = name
	context.Priority = priority
	context.Sink = sink
	context.Enabled = enabled
	context.Parent = inputsFolder
	return context
end

local function addBinding(action: InputAction, name: string, keyCode: Enum.KeyCode?): InputBinding
	local binding = Instance.new("InputBinding")
	binding.Name = name
	if keyCode then
		binding.KeyCode = keyCode
	end
	binding.Parent = action
	return binding
end

-- Returns the action and its touch binding, whose UIButton is set later.
local function createBoolAction(
	context: InputContext,
	name: string,
	keyboardKey: Enum.KeyCode,
	gamepadKey: Enum.KeyCode
): (InputAction, InputBinding)
	local action = Instance.new("InputAction")
	action.Name = name
	action.Type = Enum.InputActionType.Bool
	addBinding(action, "KeyboardBinding", keyboardKey)
	addBinding(action, "GamepadBinding", gamepadKey)
	local touchBinding = addBinding(action, "TouchBinding")
	action.Parent = context
	return action, touchBinding
end

-- Created once, when the module is first required; afterwards only Enabled changes.
local gameplayContext = createContext("GameplayContext", 1000, false, true)
local sprintAction, sprintTouch =
	createBoolAction(gameplayContext, "Sprint", Enum.KeyCode.LeftShift, Enum.KeyCode.ButtonY)

-- Sink = true keeps X and ButtonB (the keys bound here) from reaching lower-priority contexts.
local menuContext = createContext("MenuContext", 2000, true, false)
local closeMenuAction, closeMenuTouch =
	createBoolAction(menuContext, "CloseMenu", Enum.KeyCode.X, Enum.KeyCode.ButtonB)

local function setGameplayInputEnabled(enabled: boolean): ()
	-- Enabled = false turns off every action in this context, whatever keys the menu binds.
	-- Roblox's default movement and camera controls are separate and are not affected.
	gameplayContext.Enabled = enabled
end

local function setMenuOpen(open: boolean): ()
	setGameplayInputEnabled(not open)
	menuContext.Enabled = open
end

closeMenuAction.Pressed:Connect(function()
	setMenuOpen(false)
end)

return {
	-- Read the action instead of keeping a separate flag that can get out of sync.
	isSprinting = function(): boolean
		return sprintAction:GetState() == true
	end,
	setMenuOpen = setMenuOpen,
	setGameplayInputEnabled = setGameplayInputEnabled,
	-- Call again if the ScreenGui is recreated (e.g. ResetOnSpawn).
	setTouchButtons = function(sprintButton: GuiButton, closeMenuButton: GuiButton): ()
		sprintTouch.UIButton = sprintButton
		closeMenuTouch.UIButton = closeMenuButton
	end,
}
```

`LeftShift` also toggles mouse lock when `StarterPlayer.EnableMouseLockOption` is on (the default), and with the old player scripts the default controls may sink Shift (see Baseline).

## Common AI Anti-Patterns

- **Creating contexts in the wrong place for the authority model:** with Server Authority, every `InputContext` must be a descendant of its `Player`; without it, the documented place is `ReplicatedStorage` (see "Where contexts live").
- **Expecting `Sink` to block all gameplay:** it blocks only the `KeyCode`s bound in the sinking context; disable the gameplay context instead.
- **Mirroring held state in a flag:** disabling a context already fires the final "end" signal, so a flag driven by `Released` is redundant. Read `action:GetState()`. *Recommendation:* reset by hand only state that doesn't come from the action, so the character does not stay stuck sprinting.
- **Polling `UserInputService:IsKeyDown` alongside IAS:** it only reports keyboard keys. *Recommendation:* use `sprintAction:GetState()` instead, which keeps rebinding and gamepad/touch parity.

## Audit Checklist

- [ ] Actions are grouped into logical `InputContext` instances with explicit `.Priority`; a mode that must stop entirely is disabled, and `.Sink = true` contexts bind the `KeyCode`s they must block.
- [ ] Every gameplay `InputAction` has keyboard/mouse, gamepad, and touch `InputBinding`s, one source per binding.
- [ ] Held state is read with `GetState()`; any other held state resets when an `InputContext` is disabled.
- [ ] Zero raw `KeyCode` branching inside gameplay handlers (*Recommendation*).
- [ ] With Server Authority, contexts live under each `Player`.

## Sources

- [Input Action System](https://create.roblox.com/docs/input/input-action-system) and [cross-platform design](https://create.roblox.com/docs/projects/cross-platform)
- [`InputContext`](https://create.roblox.com/docs/reference/engine/classes/InputContext), [`InputAction`](https://create.roblox.com/docs/reference/engine/classes/InputAction), [`InputBinding`](https://create.roblox.com/docs/reference/engine/classes/InputBinding), [`InputActionType`](https://create.roblox.com/docs/reference/engine/enums/InputActionType), [`KeyCode`](https://create.roblox.com/docs/reference/engine/enums/KeyCode)
- [`ContextActionService`](https://create.roblox.com/docs/reference/engine/classes/ContextActionService) and [default bindings](https://create.roblox.com/docs/input#default-bindings)
- [Server authority: input actions](https://create.roblox.com/docs/projects/server-authority#input-actions), [`Workspace`](https://create.roblox.com/docs/reference/engine/classes/Workspace), [`RolloutState`](https://create.roblox.com/docs/reference/engine/enums/RolloutState), [`StarterPlayer`](https://create.roblox.com/docs/reference/engine/classes/StarterPlayer), [`UserInputService`](https://create.roblox.com/docs/reference/engine/classes/UserInputService)
- Announcements: [IAS client beta and updates](https://devforum.roblox.com/t/3890979), [IAS full release](https://devforum.roblox.com/t/4678416), [Input Action Manager](https://devforum.roblox.com/t/4965021)
