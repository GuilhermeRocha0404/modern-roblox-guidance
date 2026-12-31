---
name: pathfinding-navigation
description: Build reliable NPC navigation with PathfindingService CreatePath, ComputeAsync, Path.Blocked, PathfindingModifier, and PathfindingLink without per-frame recompute spikes.
category: physics
kind: use-case
maturity: live
last-verified: 2026-12-31
roblox-apis: [PathfindingService, PathfindingService.CreatePath, Path, Path.ComputeAsync, Path.GetWaypoints, Path.Blocked, PathfindingModifier, PathfindingLink]
tags: [pathfinding, npc, enemy, ai, navmesh, navigation, pathfindingmodifier, pathfindinglink, waypoints]
---

# Modern NPC Pathfinding & Navigation

## Baseline & Support

- **Status:** `live` on server and client. A client pathfinder only sees streamed-in geometry and may route through obstacles that exist on the server; computing a path to an object that isn't streamed in can fail, so consider targeting a part in a persistent model after `Workspace.PersistentLoaded` fires.
- **Limits:** the straight-line distance from start to finish must not exceed 3,000 studs, and a computation can fail earlier by exceeding 20,000 nodes. It also fails when the agent parameters can't be satisfied, can return `NoPath` when a point is inside a solid object, and ignores waypoints beyond ±65,536 studs on Y.
- **Why It Matters:** `ComputeRawPathAsync` / `ComputeSmoothPathAsync` are deprecated and `FindPathAsync` is superseded by `CreatePath` + `ComputeAsync`. The MicroProfiler docs advise reducing the number and world extents of `ComputeAsync` calls, which naive AI-generated loops make every frame.

## Modern Pattern vs. Legacy

| Need | Modern Pattern (`DO`) | Legacy / Anti-Pattern (`DO NOT`) |
| :--- | :--- | :--- |
| Computing routes | `PathfindingService:CreatePath(agentParams)` + `pcall(path.ComputeAsync, path, start, goal)` | `FindPathAsync`, `ComputeRawPathAsync`, `ComputeSmoothPathAsync` |
| Area avoidance / hazard cost | `PathfindingModifier` (`Label`, `PassThrough`) in an anchored part with `CanCollide = false`, + `Costs` table in `CreatePath` keyed by `Label` or `Enum.Material` name (default `1`, `math.huge` = non-traversable). `PassThrough` only routes through the obstacle; opening it is up to you | Invisible wall hacks or hardcoding obstacle coordinates |
| Gaps, doors, teleports, ladders | `PathfindingLink` (`Attachment0`, `Attachment1`, `Label`; `IsBidirectional` defaults to `true`) + `Enum.PathWaypointAction.Custom`; the waypoint carries the link's `Label`, which can also be a `Costs` key | Hoping random `Humanoid.Jump = true` clears every gap |
| Dynamic obstacles / chasing | Connect `path.Blocked` and throttle recomputation. *Recommendation:* 0.25–0.5s cooldown, or when the target moves more than 4–6 studs | Recomputing `ComputeAsync` inside `RunService.Heartbeat` every frame |

- **MANDATORY:** Always wrap `path:ComputeAsync(start, goal)` in `pcall` and verify `path.Status == Enum.PathStatus.Success` before reading `path:GetWaypoints()`. *Recommendation:* compute while the NPC is on the ground; in the air, the pathfinder tries to determine an appropriate start position itself.
- **Recommendation:** For server-controlled NPCs, call `HumanoidRootPart:SetNetworkOwner(nil)` on the server so ownership doesn't pass to a nearby player's client, which could then teleport the NPC. The docs advise doing this conservatively because it may cause jittery physics interactions for clients. Anchored parts always belong to the server and their ownership can't be changed.
- **DO:** Tune the agent parameters to the NPC rig: `AgentRadius` (integer, default `2`; minimum separation from obstacles), `AgentHeight` (integer, `5`; lower spaces are non-traversable), `AgentCanJump` (`true`), `AgentCanClimb` (`false`; `TrussPart`s), `WaypointSpacing` (`4`; `math.huge` = no intermediate waypoints), and `Costs`. This keeps large bosses from being routed through spaces too small for them.
- **DO:** Handle `Enum.PathWaypointAction.Jump` and `Enum.PathWaypointAction.Custom` (from `PathfindingLink`) explicitly when iterating waypoints. Always disconnect `path.Blocked` / `MoveToFinished` and call `path:Destroy()` when replacing, cancelling, or finishing a path, or on NPC death, so `Path` instances and connections don't leak.
- **DO NOT:** Yield on `humanoid.MoveToFinished:Wait()` without a timeout or cancellation guard. `Humanoid:MoveTo` times out after 8 seconds and fires it with `reached = false`, but `Destroy()` disconnects all of the NPC's connections, so don't count on that event after it is destroyed. The official docs call `Humanoid:Move()` from waypoint to waypoint the best way, and their sample uses it; `MoveTo` is used here for brevity.

## Core Implementation

```luau
--!strict
-- Cancellable NPC path follower. It never retries. Recommendation: on "failed" (which includes unreachable goals
-- and errors, such as an invalid config), wait 0.25-0.5s, call followPath again, and limit the number of attempts.
-- Don't retry on "cancelled": cancelPath() or a newer followPath() ended the run, or the NPC died or left Workspace.
local PathfindingService = game:GetService("PathfindingService")

export type AgentConfig = {
	AgentRadius: number,
	AgentHeight: number,
	AgentCanJump: boolean,
	AgentCanClimb: boolean,
	WaypointSpacing: number?,
	Costs: { [string]: number }?,
}
export type Outcome = "reached" | "failed" | "cancelled"

-- One run per humanoid: MoveToFinished doesn't say which MoveTo call it belongs to.
local activeRuns: { [Humanoid]: ((outcome: Outcome, keepMoving: boolean?) -> ())? } = {}

local function computeSafeWaypoints(startPos: Vector3, goalPos: Vector3, config: AgentConfig): (Path?, { PathWaypoint })
	local path: Path? = nil
	local ok, err = pcall(function()
		local newPath = PathfindingService:CreatePath(config :: any)
		path = newPath
		newPath:ComputeAsync(startPos, goalPos)
	end)
	if ok and path ~= nil and path.Status == Enum.PathStatus.Success then
		return path, path:GetWaypoints()
	end
	if not ok then
		warn(`Path error: {tostring(err)}`)
	end
	if path ~= nil then
		path:Destroy()
	end
	return nil, {}
end

local function cancelPath(humanoid: Humanoid, keepMoving: boolean?): ()
	local finishRun = activeRuns[humanoid]
	if finishRun ~= nil then
		finishRun("cancelled", keepMoving)
	end
end

-- Call it while the NPC is on the ground. Yields while the path is computed; cancelPath() also works during that time.
-- Calls made from inside a "cancelled" callback are ignored: their onFinished never runs.
local function followPath(
	humanoid: Humanoid,
	rootPart: BasePart,
	goalPos: Vector3,
	config: AgentConfig,
	onFinished: (outcome: Outcome) -> (),
	-- Traverses a PathfindingLink. May yield, with no timeout here: stop moving the NPC once isCancelled() is true.
	-- Return true when the link was traversed.
	onCustomAction: ((waypoint: PathWaypoint, isCancelled: () -> boolean) -> boolean)?
): ()
	cancelPath(humanoid, true) -- the NPC keeps walking while the new path is computed
	if activeRuns[humanoid] ~= nil then
		return -- called from inside a "cancelled" callback
	end
	local finished, traversing = false, false
	local connections: { RBXScriptConnection } = {} -- all released in finish()
	local timeoutThread: thread? = nil
	local path: Path? = nil
	local function cancelTimeout(): ()
		if timeoutThread ~= nil and coroutine.status(timeoutThread) == "suspended" then
			pcall(task.cancel, timeoutThread)
		end
	end
	local function isAlive(): boolean
		return humanoid.Health > 0 and humanoid:IsDescendantOf(workspace)
	end
	local function finish(outcome: Outcome, keepMoving: boolean?): ()
		if finished then
			return
		end
		finished = true
		if not isAlive() then
			outcome = "cancelled" -- a dead or removed NPC must not be retried
		end
		cancelTimeout() -- also drops the pending segment timer
		for _, connection in connections do
			connection:Disconnect()
		end
		if path ~= nil then
			path:Destroy()
		end
		if outcome ~= "reached" and not keepMoving and isAlive() then
			humanoid:Move(Vector3.zero) -- otherwise the NPC keeps walking to the last waypoint
		end
		-- While a "cancelled" callback runs, the entry stays so that followPath() calls inside it are ignored.
		activeRuns[humanoid] = if outcome == "cancelled" then finish else nil
		task.spawn(onFinished, outcome)
		if activeRuns[humanoid] == finish then
			activeRuns[humanoid] = nil
		end
	end
	activeRuns[humanoid] = finish

	local newPath, waypoints = computeSafeWaypoints(rootPart.Position, goalPos, config)
	if finished or newPath == nil or #waypoints == 0 then
		if newPath ~= nil then
			newPath:Destroy()
		end
		finish("failed") -- no-op if cancelled while computing
		return
	end
	path = newPath
	-- Skip the start position, unless it is the only waypoint or a PathfindingLink begins there.
	local currentIndex = if #waypoints == 1 or waypoints[1].Action == Enum.PathWaypointAction.Custom then 1 else 2
	local function stepToCurrentWaypoint(): ()
		if finished or not isAlive() then
			finish("cancelled")
			return
		end
		cancelTimeout()
		local wp = waypoints[currentIndex]
		if wp.Action == Enum.PathWaypointAction.Jump then
			humanoid.Jump = true
		end
		-- Recommendation: fail stuck segments after 6s, before Humanoid:MoveTo's 8-second timeout.
		timeoutThread = task.delay(6, finish, "failed" :: Outcome, false)
		humanoid:MoveTo(wp.Position)
	end
	-- Event-driven traversal: Blocked, Died, Destroying, or cancelPath() abort immediately without waiting on :Wait().
	table.insert(connections, newPath.Blocked:Connect(function(blockedIndex: number)
		if blockedIndex >= currentIndex then
			finish("failed")
		end
	end))
	local function onNpcGone(): ()
		finish("cancelled")
	end
	table.insert(connections, humanoid.Died:Connect(onNpcGone))
	table.insert(connections, humanoid.Destroying:Once(onNpcGone))
	table.insert(connections, humanoid.MoveToFinished:Connect(function(reached: boolean)
		-- Ignore MoveToFinished raised by movement inside onCustomAction.
		if finished or traversing then
			return
		end
		local reachedWaypoint = waypoints[currentIndex]
		if reached and reachedWaypoint.Action == Enum.PathWaypointAction.Custom then
			cancelTimeout()
			traversing = true
			local ok, result = pcall(onCustomAction :: any, reachedWaypoint, function(): boolean
				return finished
			end)
			if not ok then
				warn(`onCustomAction missing or failed: {tostring(result)}`)
			end
			task.wait() -- the MoveToFinished that resumed the action may reach this handler after it
			traversing = false
			reached = ok and result == true
		end
		currentIndex += 1
		if not reached or currentIndex > #waypoints then
			finish(if reached then "reached" else "failed") -- no-op if cancelled or blocked while the custom action yielded
			return
		end
		stepToCurrentWaypoint()
	end))
	stepToCurrentWaypoint()
end

return { computeSafeWaypoints = computeSafeWaypoints, followPath = followPath, cancelPath = cancelPath }
```

## Common AI Anti-Patterns

- **Computing one path per agent:** Try reusing a path for agents that start and end in similar places. When only the route changes, `ComputeAsync` can also be called again on the same `Path`; the example creates one per run so that each run can destroy its own.
- **Starting at `waypoints[1]`:** Waypoints run from path start to path end, so index 1 is where the NPC was when the path was computed. *Recommendation:* start at `waypoints[2]`, unless there is only one waypoint or the first one has a `Custom` action, so the NPC doesn't walk back to it; the official sample also skips initial waypoints less than 2 studs away horizontally.

## Audit Checklist

- [ ] Uses `PathfindingService:CreatePath` + `pcall` around `ComputeAsync` + `path.Status == Enum.PathStatus.Success`; `path.Blocked` is disconnected and `path:Destroy()` is called on failure, finish, or interruption.
- [ ] Path recalculation is throttled (never called every frame).
- [ ] Server-controlled NPCs lock ownership via `HumanoidRootPart:SetNetworkOwner(nil)`, weighed against client jitter.

## Sources

- [Pathfinding](https://create.roblox.com/docs/characters/pathfinding), [`PathfindingService`](https://create.roblox.com/docs/reference/engine/classes/PathfindingService), [`Path`](https://create.roblox.com/docs/reference/engine/classes/Path), [`PathfindingModifier`](https://create.roblox.com/docs/reference/engine/classes/PathfindingModifier), [`PathfindingLink`](https://create.roblox.com/docs/reference/engine/classes/PathfindingLink), [`PathWaypoint`](https://create.roblox.com/docs/reference/engine/datatypes/PathWaypoint), [`Humanoid`](https://create.roblox.com/docs/reference/engine/classes/Humanoid), [`Instance`](https://create.roblox.com/docs/reference/engine/classes/Instance), [Network ownership](https://create.roblox.com/docs/physics/network-ownership), [Streaming techniques](https://create.roblox.com/docs/workspace/streaming/techniques), [MicroProfiler tags](https://create.roblox.com/docs/performance-optimization/microprofiler/tag-table)
