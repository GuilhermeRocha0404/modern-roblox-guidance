---
name: ui-styling-sheets
description: Theme and style Roblox UI declaratively using StyleSheet, StyleRule, StyleLink, StyleDerive, and design tokens instead of repetitive property loops.
category: ui
kind: use-case
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - StyleSheet
  - StyleRule
  - StyleRule.SetPropertyTransition
  - StyleQuery
  - StyleLink
  - StyleDerive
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

- **Status:** `live` across Roblox clients and Studio (Full Release Jan 2026, with `StyleQuery` reaching Full Release in May 2026 and Styling Transitions on July 27, 2026).
- **Why It Matters:** Styling UI imperatively in Luau scatters colors, fonts, and corner radii across dozens of scripts. `StyleSheet` gives Roblox an engine-level CSS cascade with token themes and automatic hover/press states.

## Modern Pattern vs. Legacy

| Need | Modern UI Styling (`DO`) | Legacy Imperative UI (`DO NOT`) |
| :--- | :--- | :--- |
| Consistent button/card themes | `StyleSheet` + `StyleRule` selectors (`TextButton`, `.PrimaryButton`) + `StyleLink` | Copying `BackgroundColor3` and `FontFace` into every button creation script |
| Hover / Press visual states & transitions | State selectors in `StyleRule.Selector` (`:Hover`, `:Press`) + `StyleRule:SetPropertyTransition` (`TweenInfo`) | Connecting `MouseEnter` / `MouseLeave` tweens on every individual button |
| Responsive layout & input rules | `StyleQuery` (`@ViewportDisplaySizeSmall`, `@PreferredInputGamepad`, or `SetCondition`) | Polling `Camera.ViewportSize` or `UserInputService` in every UI script |
| Shared `UICorner` / `UIStroke` | Modifier pseudo-selectors (`::UICorner`, `::UIStroke`) | Manually instantiating `UICorner` and `UIStroke` under every single frame |
| Light/Dark or seasonal themes | Base `StyleSheet` + theme sheet connected via `StyleDerive` + tokens (`$AccentColor`) | Walking `GetDescendants()` to repaint every GuiObject on theme switch |

- **MANDATORY:** Attach a `StyleLink` (with `StyleLink.StyleSheet = sheet`) as a direct child of the target `ScreenGui` or container `Frame` — defining a `StyleSheet` in `ReplicatedStorage` alone does nothing until linked.
- **DO:** Use `CollectionService` tags (`.PrimaryButton`, `.Card`, `.Danger`) for reusable semantic classes in `StyleRule.Selector` instead of matching fragile instance names (`#Button1`).
- **DO:** Store palette and spacing tokens as attributes on the base `StyleSheet` (e.g., `sheet:SetAttribute("PrimaryColor", Color3.fromRGB(...))`) and reference them in `StyleRule` properties via `"$PrimaryColor"`.
- **DO NOT:** Mix imperative property mutations on the exact same properties owned by a `StyleRule` without understanding priority — local instance properties override style rules unless cleared or managed via tags/states.

## Core Implementation

```luau
--!strict
-- Build a reusable StyleSheet with design tokens, tag selectors, :Hover state, and ::UICorner.

local CollectionService = game:GetService("CollectionService")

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
	primaryRule:SetPropertyTransition(
		"BackgroundColor3",
		TweenInfo.new(0.2, Enum.EasingStyle.Cubic, Enum.EasingDirection.Out)
	)
	primaryRule.Parent = sheet

	local hoverRule = Instance.new("StyleRule")
	hoverRule.Name = "PrimaryButtonHover"
	hoverRule.Selector = ".PrimaryButton:Hover"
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

	sheet.Parent = parent
	return sheet
end

local function attachStyleToGui(screenGui: ScreenGui, sheet: StyleSheet, button: TextButton): StyleLink
	CollectionService:AddTag(button, "PrimaryButton")
	-- Only one StyleLink should bind a given UI tree branch; reuse an existing link if present.
	local existing = screenGui:FindFirstChildOfClass("StyleLink")
	if existing ~= nil then
		existing.StyleSheet = sheet
		return existing
	end
	local link = Instance.new("StyleLink")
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

- **Forgetting `StyleLink`:** Creating a `StyleSheet` without parenting a `StyleLink` under the `ScreenGui` silently applies zero styles.
- **Forgetting `AutoButtonColor = false` when styling `:Hover` / `:Press`:** Default Roblox button darkening conflicts visually with custom state styles.
- **Using fragile `#Name` selectors everywhere:** Prefer semantic `.TagName` selectors via `CollectionService` so renaming an element does not break styling.

## Audit Checklist

- [ ] A `StyleLink` binds the `StyleSheet` to the target `ScreenGui` or root container.
- [ ] Reusable styles target semantic `.Tag` selectors rather than hardcoded `#Name` selectors.
- [ ] Theme colors/tokens live on the base `StyleSheet` (and swap via `StyleDerive` if multi-theme).
- [ ] Styled buttons set `AutoButtonColor = false` when using `:Hover` / `:Press` rules (using `StyleRule:SetPropertyTransition` for smooth state transitions and `StyleQuery` for responsive rules).
