---
name: luau
description: Write strict, allocation-conscious modern Luau using --!strict, the task library, generalized iteration, and accurate clocks without legacy globals.
category: luau
kind: discipline
maturity: live
last-verified: 2026-12-31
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

- **Status:** `live`
- **Scope:** General Luau language features, scheduler primitives, type discipline, and allocation hygiene. For multithreading retrieve `parallel-luau-actors`; for binary packing and `--!native` retrieve `buffers-and-native-codegen`.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Deprecated (`DO NOT`) |
| :--- | :--- | :--- |
| Type checking | *Recommendation:* `--!strict` at line 1 + explicit exported types | *Recommendation:* avoid untyped files and `--!nocheck` |
| Scheduling | `task.wait`, `task.spawn`, `task.delay`, `task.defer`, `task.cancel` | `wait()`, `spawn()`, `delay()` |
| Iteration | Generalized iteration: `for key, value in tbl do` (default) | Unneeded `pairs(tbl)` / `ipairs(tbl)` (neither is deprecated; keep them for code that must also run on vanilla Lua, and keep `ipairs` when intentionally stopping at `nil` holes or iterating the array prefix of a mixed table) |
| Timestamps / deltas | `os.clock()` (deltas/profiling), `workspace:GetServerTimeNow()` (synced), `DateTime.now()` (wall time from the device clock, which users can change), `time()` (seconds the game instance has been running) | `elapsedTime()` (deprecated); `tick()` (not officially deprecated, but unreliable); `os.time()` in new work (use `DateTime`) |
| Protected calls | `pcall` / `xpcall` (the protected function can yield in Luau; the `xpcall` error handler cannot yield or error) | `ypcall` |
| Array allocation | `table.create(count)` for known sizes; `table.clear(tbl)` to reuse | Growing arrays repeatedly or allocating throwaway tables per frame |
| String formatting | String interpolation `` `HP: {hp}/{maxHp}` `` or `string.format` | *Recommendation:* avoid repeated `..` concatenation inside hot loops |

- *Recommendation:* put `--!strict` on line 1 of every first-party `.luau` module.
- **New type solver:** Generally released in November 2025 and the default for `--!nocheck` and `--!nonstrict` scripts; at that point strict-mode projects could opt in. `Workspace.UseNewLuauTypeSolver` (not scriptable) controls which solver is active; its `Default` value follows the current engine-wide rollout state.
- **MANDATORY:** Use `task.wait(duration)` instead of `wait()`; `wait()` is deprecated and throttled: it waits at least 29 ms, and can wait longer under throttling.
- **DO:** Narrow nullable values with early guards (`if not value then return end`) so Luau refines the type without `:: any` casts.
- **DO:** Use `const` instead of `local` for a variable or function that must not be reassigned. `const` does not freeze a table's contents; use `table.freeze()` for that (the freeze is shallow: nested tables stay writable).
- *Recommendation:* do not use `while task.wait() do` or `while wait() do` as an infinite loop condition; bind to events or write an explicit `while isRunning do` condition with `task.wait(interval)` inside the body.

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

-- Call this periodically: entries stay in the table until they are pruned.
function CooldownTracker.pruneExpired(self: CooldownTracker): ()
	local now = os.clock()
	for userId, readyAt in self._nextAllowed do
		if now >= readyAt then
			self._nextAllowed[userId] = nil -- Safe: clears only the current entry.
		end
	end
end

return CooldownTracker
```

## Common AI Anti-Patterns

- **Casting away type errors with `:: any`:** *Recommendation:* it hides real nil-dereference bugs; prefer narrowing (`if typeof(x) == "number"`) or explicit union/optional types.
- **Using `tick()` for server-client synchronization:** `tick()` reads the local device clock, can be off by up to one second, and returns inconsistent results across time zones and operating systems. Use `workspace:GetServerTimeNow()` for synchronized gameplay timestamps (under Server Authority, `time()` is also synchronized between client and server). On the client it is an approximation of server time whose value never decreases, and it errors if the client is not connected.
- **Trusting `GetServerTimeNow()` for timed rewards:** It is not suitable for them, because it is not secure compared with tracking the timer on the server; keep reward timers server-side.
- **Mutating a table's keys during iteration:** You may modify or clear the **current** entry. Modifying entries for other keys has unspecified behavior (except that non-`nil` items inserted at `#t+1` of a gap-free array are visited, in order). *Recommendation:* collect changes to other keys in a separate (preallocated) list and apply them after the loop.
- **Spawning unbounded `task.delay` timers without cancellation:** *Recommendation:* store the returned `thread` and call `task.cancel(thread)` on state teardown so stale callbacks never fire. `task.cancel` errors on a thread that cannot be cancelled, such as the currently executing thread or one that has resumed another coroutine.

## Audit Checklist

- [ ] (*Recommendation*) File begins with `--!strict` and contains no unnecessary `:: any` escapes.
- [ ] Zero calls to `wait`, `spawn`, `delay`, `tick`, `ypcall`, `elapsedTime`, `os.time` (in new work), or redundant `pairs` (prefer generalized iteration; use `ipairs` only when stopping at `nil` holes is intentional; code that must also run on vanilla Lua may keep both).
- [ ] Hot loops avoid per-frame table/closure allocations (the compiler may cache closures that have no upvalues, or only immutable ones declared at module scope) and (*Recommendation*) string concatenation.
- [ ] (*Recommendation*) All scheduled `task.delay` / `task.spawn` threads have clear lifetime or `task.cancel` cleanup.

## Sources

- [Luau syntax](https://luau.org/syntax/) and [performance](https://luau.org/performance/)
- [Variables and `const`](https://create.roblox.com/docs/luau/variables)
- [Type checking](https://create.roblox.com/docs/luau/type-checking), [type refinements](https://luau.org/types/type-refinements/), and the [new type solver](https://create.roblox.com/docs/learn/more/luau)
- [`DateTime`](https://create.roblox.com/docs/reference/engine/datatypes/DateTime) and [`table`](https://create.roblox.com/docs/reference/engine/libraries/table)
- [`pcall` / `xpcall` reference](https://create.roblox.com/docs/reference/engine/globals/LuaGlobals) and [Luau library](https://luau.org/library/) (what can yield)
- [Roblox globals](https://create.roblox.com/docs/reference/engine/globals/RobloxGlobals), [`os`](https://create.roblox.com/docs/reference/engine/libraries/os), [`task`](https://create.roblox.com/docs/reference/engine/libraries/task)
- [`Workspace:GetServerTimeNow`](https://create.roblox.com/docs/reference/engine/classes/Workspace#GetServerTimeNow)
