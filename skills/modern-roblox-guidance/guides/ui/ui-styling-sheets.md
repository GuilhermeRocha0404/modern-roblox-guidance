---
name: ui-styling-sheets
description: Theme and style Roblox UI declaratively using StyleSheet, StyleRule, StyleLink, StyleDerive, and design tokens instead of repetitive property loops.
category: ui
kind: use-case
maturity: live
last-verified: 2027-01-01
roblox-apis:
  - StyleSheet
  - StyleRule
  - StyleRule.Priority
  - StyleRule.SetPropertyTransition
  - StyleQuery
  - StyleLink
  - StyleDerive
  - Instance.ResetPropertyToDefault
  - CollectionService.AddTag
tags:
  - stylesheet
  - stylerule
  - stylelink
  - stylederive
  - css
  - theme
  - tokens
  - styling
  - hover
---

# Modern Roblox UI Styling (`StyleSheet`)

## Baseline & Support

- **Status:** `live` across Roblox clients and Studio (Full Release on January 20, 2026, with `StyleQuery` reaching Full Release on May 11, 2026 and Styling Transitions on July 27, 2026).
- **Why It Matters:** `StyleSheet` gives Roblox an engine-level CSS cascade with token themes and automatic hover/press states, instead of colors, fonts, and corner radii scattered across scripts.
- **No-code path:** the Style Editor in Studio creates the same instances.

## Modern Pattern vs. Legacy

| Need | Modern UI Styling (`DO`) | Legacy Imperative UI (`DO NOT`) |
| :--- | :--- | :--- |
| Consistent button/card themes | `StyleSheet` + `StyleRule` selectors (`TextButton`, `.PrimaryButton`) + `StyleLink` | Copying `BackgroundColor3` and `FontFace` into every button creation script |
| Hover / Press visual states & transitions | State selectors in `StyleRule.Selector` (`:Hover`, `:Press`) + `StyleRule:SetPropertyTransition` (`TweenInfo`) | Connecting `MouseEnter` / `MouseLeave` tweens on every individual button |
| Styles per device type & input | Built-in queries (`@ViewportDisplaySizeSmall`, `@PreferredInputGamepad`) | Polling `UserInputService` or guessing the device in every UI script |
| Styles per container size in pixels | `StyleQuery` with `MinSize` / `MaxSize` / `AspectRatioRange` (`SetCondition`) | Polling `Camera.ViewportSize` in every UI script |
| Shared `UICorner` / `UIStroke` | Modifier pseudo-selectors (`::UICorner`, `::UIStroke`) | Manually instantiating `UICorner` and `UIStroke` under every single frame |
| Light/Dark or seasonal themes | One theme sheet per theme, swapped through `StyleDerive` + tokens (`$AccentColor`) | Walking `GetDescendants()` to repaint every GuiObject on theme switch |

The `DO NOT` column is a *Recommendation*.

### Linking

- **MANDATORY:** Attach a `StyleLink` (with `StyleLink.StyleSheet = sheet`) as a direct child of the target `ScreenGui` or container `Frame`: it styles the tree whose root is its parent. A `StyleSheet` in `ReplicatedStorage` does nothing until it is linked, or derived by a linked sheet.
- **One link per root:** only one `StyleSheet` applies to a tree, and with two `StyleLink`s under the same parent only one takes effect. For different looks, use tags and more rules in the same sheet.
- **MANDATORY:** Keep every linked or derived sheet in the DataModel; outside it, linking and deriving are not supported.
- **Respawn:** with `ResetOnSpawn = true`, the new copy of the `ScreenGui` comes from `StarterGui` without tags and links added at runtime. Put them in `StarterGui`, apply them again, or follow the `ResetOnSpawn` rule in `ui`.

### Which value wins

- **Local value beats every rule:** a rule only applies to a property that still has its default value. Tags, states, and `Priority` do **not** get around this. Check with `instance:IsPropertyModified(name)` and clear with `instance:ResetPropertyToDefault(name)`.
- **Studio trap:** the default is the one from `Instance.new()`. An object inserted through the Explorer can already count as modified (for example, `BackgroundColor3` of a `TextLabel`), so the rule is ignored without an error.
- **Between rules:** higher `StyleRule.Priority` wins (default `0`, from the engine's Full API dump, version 0.751). `StyleDerive.Priority` does the same between derived sheets. The API reference does not define a tie, so give an overriding rule (such as `:Hover`) a higher `Priority`, or place it above the base rule in the Style Editor.

### Selectors, tokens, and queries

- **Selectors:** `TextButton` (class), `.Tag`, `#Name`, `:State` (`Idle`, `Hover`, `Press`, `NonInteractable`), `@Query`, `::UICorner` (phantom modifier). **Combinators:** `>` child, `>>` descendant (not a space as in CSS), `,` list. Nested `StyleRule`s merge their selectors.
- *Recommendation:* Use `CollectionService` tags (`.PrimaryButton`, `.Card`, `.Danger`) for reusable semantic classes instead of matching instance names (`#Button1`), which are not unique and change on rename.
- **DO:** Store palette and spacing tokens as sheet attributes (e.g., `sheet:SetAttribute("PrimaryColor", Color3.fromRGB(...))`) and reference them in rules via `"$PrimaryColor"`.
- **Themes:** put shared tokens in a token sheet, create one theme sheet per theme with the **same** token names and a `StyleDerive` to the token sheet, and give the sheet that holds the rules a `StyleDerive` to the active theme. To switch, change `StyleDerive.StyleSheet`. Do not modify the `BaseStyleSheet` that the Style Editor generates.
- **`@ViewportDisplaySize...` is physical size** (Small: most phones, tablets, handhelds), not a pixel width. A size `StyleQuery` whose rule changes that same size can flicker. Prefer built-in queries when they are enough.
- **Silent failures:** invalid property names and invalid `StyleQuery` conditions fail without an error. Read `StyleRule.SelectorError` for selector errors, and check the compatibility page for which properties can be styled.

### Transitions

- They only run when styling changes a value (tag, state), not on layout changes. `RepeatCount` and `Reverses` of the `TweenInfo` are ignored.
- `SetPropertyTransitions()` **replaces** all transitions of the rule. `SetDefaultPropertyTransition()` covers the remaining properties, but per-property transitions perform better.
- **DO:** Respect `GuiService.ReducedMotionEnabled`; the docs do not say that transitions do it by themselves. Remove the transition with `nil`, as below. `@ReducedMotionEnabledTrue` / `@ReducedMotionEnabledFalse` select different values, and `@PreferredTextSizeLarge` (also `Medium`, `Larger`, `Largest`) adapts to text size. General rules are in `ui`.

## Core Implementation

```luau
--!strict
-- Client only. Reusable StyleSheet with design tokens, tag selectors, :Hover state, and ::UICorner.

local CollectionService = game:GetService("CollectionService")
local GuiService = game:GetService("GuiService")

local HOVER_TWEEN = TweenInfo.new(0.2, Enum.EasingStyle.Cubic, Enum.EasingDirection.Out)
local BUTTON_PROPERTIES = { "BackgroundColor3", "TextColor3", "AutoButtonColor" }

-- Call once and reuse the sheet. parent must be in the DataModel (e.g. ReplicatedStorage).
-- Single theme, so the tokens live on the sheet itself; with several themes, use theme sheets.
local function createThemeStyleSheet(parent: Instance): StyleSheet
	local sheet = Instance.new("StyleSheet")
	sheet.Name = "AppTheme"
	sheet:SetAttribute("AccentColor", Color3.fromRGB(59, 130, 246))
	sheet:SetAttribute("AccentHover", Color3.fromRGB(96, 165, 250))
	sheet:SetAttribute("TextLight", Color3.fromRGB(248, 250, 252))

	local primaryRule = Instance.new("StyleRule")
	primaryRule.Name = "PrimaryButtonRule"
	primaryRule.Selector = ".PrimaryButton"
	primaryRule:SetProperties({
		BackgroundColor3 = "$AccentColor",
		TextColor3 = "$TextLight",
		AutoButtonColor = false,
	})
	primaryRule.Parent = sheet

	local hoverRule = Instance.new("StyleRule")
	hoverRule.Name = "PrimaryButtonHover"
	hoverRule.Selector = ".PrimaryButton:Hover"
	hoverRule.Priority = 1 -- Above the base rule.
	hoverRule:SetProperties({
		BackgroundColor3 = "$AccentHover",
	})
	hoverRule.Parent = sheet

	local cornerRule = Instance.new("StyleRule")
	cornerRule.Name = "PrimaryButtonCorner"
	cornerRule.Selector = ".PrimaryButton::UICorner"
	cornerRule:SetProperties({
		CornerRadius = UDim.new(0, 8),
	})
	cornerRule.Parent = sheet

	-- Set on both rules, so it also runs when the higher-priority hover rule supplies the value.
	local function applyMotionPreference()
		local transition = if GuiService.ReducedMotionEnabled then nil else HOVER_TWEEN
		primaryRule:SetPropertyTransition("BackgroundColor3", transition)
		hoverRule:SetPropertyTransition("BackgroundColor3", transition)
	end
	applyMotionPreference()
	-- GuiService outlives the sheet, so disconnect when the sheet is destroyed.
	local motionConn = GuiService:GetPropertyChangedSignal("ReducedMotionEnabled"):Connect(applyMotionPreference)
	sheet.Destroying:Once(function()
		motionConn:Disconnect()
	end)

	sheet.Parent = parent
	return sheet
end

local function attachStyleToGui(screenGui: ScreenGui, sheet: StyleSheet, button: TextButton): StyleLink
	-- Validate first, so an error leaves the button and the link untouched.
	if not sheet:IsDescendantOf(game) then
		error("The StyleSheet must be in the DataModel before it is linked")
	end
	local existing = screenGui:FindFirstChildOfClass("StyleLink")
	local linkedSheet = if existing then existing.StyleSheet else nil
	-- A linked sheet outside the DataModel (e.g. destroyed) is unsupported, so it can be replaced.
	if linkedSheet ~= nil and linkedSheet ~= sheet and linkedSheet:IsDescendantOf(game) then
		-- Fix: parent a StyleDerive to the linked sheet, point it at yours, and pass the linked sheet here.
		error(`{screenGui:GetFullName()} already links another StyleSheet; add a StyleDerive to that sheet instead`)
	end

	-- A modified property ignores the rules, so return the styled ones to their defaults.
	for _, property in BUTTON_PROPERTIES do
		button:ResetPropertyToDefault(property)
	end
	CollectionService:AddTag(button, "PrimaryButton")

	local link = existing or Instance.new("StyleLink")
	link.StyleSheet = sheet
	link.Parent = screenGui
	return link
end

return {
	createThemeStyleSheet = createThemeStyleSheet,
	attachStyleToGui = attachStyleToGui,
}
```

## Common AI Anti-Patterns

- **Forgetting `StyleLink`:** a `StyleSheet` that is neither linked nor derived by a linked sheet silently applies zero styles.
- **Setting a styled property on the instance:** the local value wins and the rule, including `:Hover`, stops applying to it.
- **Repointing an existing `StyleLink`:** the Style Editor creates one for you; changing its `StyleSheet` drops every style of the previous sheet. Parent a `StyleDerive` to the linked sheet and point it at yours.
- **Forgetting `AutoButtonColor = false` when styling `:Hover` / `:Press`:** the default automatic color change conflicts visually with custom state styles.
- **Using `#Name` selectors everywhere (*Recommendation*):** prefer semantic `.TagName` selectors via `CollectionService` so renaming an element does not break styling.

## Audit Checklist

- [ ] One `StyleLink` binds the `StyleSheet` to the target `ScreenGui` or root container.
- [ ] Styled properties are not modified on the instances (`IsPropertyModified`).
- [ ] Reusable styles target semantic `.Tag` selectors rather than hardcoded `#Name` selectors.
- [ ] Theme tokens live on theme sheets with the same names, swapped via `StyleDerive` (single theme: on the sheet itself).
- [ ] Styled buttons set `AutoButtonColor = false` when using `:Hover` / `:Press` rules, with an explicit order between rules, `StyleRule:SetPropertyTransition` for smooth state transitions (respecting reduced motion), and `StyleQuery` or built-in queries for responsive rules.

## Sources

- [UI styling](https://create.roblox.com/docs/ui/styling), [Style Editor](https://create.roblox.com/docs/ui/styling/editor), [CSS comparisons](https://create.roblox.com/docs/ui/styling/css-comparisons), [styling compatibility](https://create.roblox.com/docs/ui/styling/compatibility), [accessibility](https://create.roblox.com/docs/production/publishing/accessibility)
- Classes: [`StyleSheet`](https://create.roblox.com/docs/reference/engine/classes/StyleSheet), [`StyleRule`](https://create.roblox.com/docs/reference/engine/classes/StyleRule), [`StyleQuery`](https://create.roblox.com/docs/reference/engine/classes/StyleQuery), [`StyleLink`](https://create.roblox.com/docs/reference/engine/classes/StyleLink), [`StyleDerive`](https://create.roblox.com/docs/reference/engine/classes/StyleDerive), [`Instance`](https://create.roblox.com/docs/reference/engine/classes/Instance)
- Announcements: [Studio beta](https://devforum.roblox.com/t/3660722) (one link per instance, DataModel only), [client beta](https://devforum.roblox.com/t/3901480) (modified properties), [full release](https://devforum.roblox.com/t/4275082), [`StyleQuery`](https://devforum.roblox.com/t/4566519), [transitions](https://devforum.roblox.com/t/4646870)
