---
name: luau
description: Write strict, allocation-conscious modern Luau using --!strict, the task library, generalized iteration, and accurate clocks without legacy globals.
category: luau
kind: discipline
maturity: live
last-verified: 2026-12-15
roblox-apis:
  - Workspace.GetServerTimeNow
tags:
  - strict
  - types
  - task
  - wait
  - spawn
  - delay
  - tick
  - pairs
  - ipairs
  - performance
  - new-type-solver
---

# Modern Luau Discipline

## Baseline & Support

- **Status:** `live` (all Roblox clients and servers).
- **Scope:** General Luau language features, scheduler primitives, type discipline, and allocation hygiene. For multithreading retrieve `parallel-luau-actors`; for binary packing and `--!native` retrieve `buffers-and-native-codegen`.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Deprecated (`DO NOT`) |
| :--- | :--- | :--- |
| Type checking | `--!strict` at line 1 + explicit exported types | Untyped files or `--!nocheck` |
| Scheduling | `task.wait`, `task.spawn`, `task.delay`, `task.defer`, `task.cancel` | `wait()`, `spawn()`, `delay()` |
| Iteration | Generalized iteration: `for key, value in tbl do` (default) | `pairs(tbl)`; or unneeded `ipairs(tbl)` (not deprecated — keep `ipairs` only when intentionally stopping at `nil` holes or iterating the array prefix of a mixed table) |
| Timestamps / deltas | `os.clock()` (deltas/profiling), `workspace:GetServerTimeNow()` (synced), `DateTime.now()` (wall time) | `tick()`, `elapsedTime()` |
| Protected calls | `pcall` / `xpcall` (yield-safe in Luau) | `ypcall` |
| Array allocation | `table.create(count)` for known sizes; `table.clear(tbl)` to reuse | Growing arrays repeatedly or allocating throwaway tables per frame |
| String formatting | String interpolation `` `HP: {hp}/{maxHp}` `` or `string.format` | Repeated `..` concatenation inside hot loops |

- **MANDATORY:** Put `--!strict` on line 1 of every first-party `.luau` module.
- **MANDATORY:** Use `task.wait(duration)` instead of `wait()`; `wait()` runs on a throttled 30 Hz legacy queue and silently delays resumption under load.
- **DO:** Narrow nullable values with early guards (`if not value then return end`) so Luau's New Type Solver refines types cleanly without `:: any` casts.
- **DO NOT:** Use `while task.wait() do` or `while wait() do` as an infinite loop condition; bind to events or write an explicit `while isRunning do` condition with `task.wait(interval)` inside the body.

## Core Implementation

```luau
--!strict

type CooldownTrackerData = {
	_nextAllowed: { [number]: number },
}

local CooldownTracker = {}
CooldownTracker.__index = CooldownTracker

export type CooldownTracker = typeof(setmetatable({} :: CooldownTrackerData, CooldownTracker))

function CooldownTracker.new(): CooldownTracker
	local self: CooldownTrackerData = {
		_nextAllowed = {},
	}
	return setmetatable(self, CooldownTracker)
end

function CooldownTracker.tryConsume(self: CooldownTracker, userId: number, cooldownSeconds: number): boolean
	local now = os.clock()
	local readyAt = self._nextAllowed[userId]
	if readyAt ~= nil and now < readyAt then
		return false
	end
	self._nextAllowed[userId] = now + cooldownSeconds
	return true
end

function CooldownTracker.pruneExpired(self: CooldownTracker): ()
	local now = os.clock()
	local expired = table.create(8) :: { number }
	for userId, readyAt in self._nextAllowed do
		if now >= readyAt then
			table.insert(expired, userId)
		end
	end
	for _, userId in expired do
		self._nextAllowed[userId] = nil
	end
end

return CooldownTracker
```

## Common AI Anti-Patterns

- **Casting away type errors with `:: any`:** Hides real nil-dereference bugs; prefer narrowing (`if typeof(x) == "number"`) or explicit union/optional types.
- **Using `tick()` for server-client synchronization:** `tick()` reflects the device's local timezone and drifts between client and server. Always use `workspace:GetServerTimeNow()` for synchronized gameplay timestamps.
- **Mutating a table's keys by inserting during iteration:** Collect keys to mutate or delete into a preallocated list, or only clear existing keys safely.
- **Spawning unbounded `task.delay` timers without cancellation:** Store the returned `thread` and call `task.cancel(thread)` on state teardown so stale callbacks never fire.

## Audit Checklist

- [ ] File begins with `--!strict` and contains no unnecessary `:: any` escapes.
- [ ] Zero calls to `wait`, `spawn`, `delay`, `tick`, `ypcall`, `elapsedTime`, or redundant `pairs` (prefer generalized iteration; use `ipairs` only when stopping at `nil` holes is intentional).
- [ ] Hot loops avoid per-frame table/closure allocations and string concatenation.
- [ ] All scheduled `task.delay` / `task.spawn` threads have clear lifetime or `task.cancel` cleanup.
